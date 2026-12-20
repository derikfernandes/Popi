import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  increment,
  runTransaction,
  where,
  type Firestore,
  type Transaction,
} from "firebase/firestore";
import {
  limparVersoesNaoConfiaveis,
  marcarVersoesNaoConfiaveis,
} from "./utils/versoesCacheEstado";
import type { EntidadeCatalogo } from "./types/catalogo";
import type { RelacaoCatalogo } from "./types/relacao";
import type { MembroOrganizacao, UserProfile } from "./types";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";
import { antesEDepoisDaDefinicao, type AntesEDepoisDaDefinicao, type EscolhaDeDefinicao, type SituacaoDaDefinicaoNoDesfazer } from "./utils/definicaoNaFusao";
import {
  avisosDaFusao,
  planejarDesfazerEntidades,
  planejarDesfazerRelacoes,
  planejarFusao,
  podeDesfazerFusao,
  podeFundirEntidades,
  relacaoCitaEntidade,
  relacoesCandidatasAUniao,
  type PlanoDaFusao,
} from "./utils/fusaoEntidades";
import { chaveRef } from "./utils/relacoesCatalogo";

/**
 * Fusão e desfazer no Firestore. Fica separado de `firebaseCatalogo` para receber o banco
 * como parâmetro (os testes usam o emulador). Tudo é gravado numa transação só: ou tudo
 * acontece, ou nada.
 */

const SECRETARIAS_POR_CONSULTA = 10;

export interface AcessoDaFusao {
  perfil: UserProfile | null;
  membro: MembroOrganizacao | null;
}

export interface PedidoDeFusao extends AcessoDaFusao {
  organizacaoId: string;
  tipo: EntidadeCatalogo["tipo"];
  ficaId: string;
  duplicadoId: string;
  quem: { uid: string; nome: string };
  /** O que fazer com a definição quando as duas são diferentes. Sem isto, continua a de quem fica. */
  definicao?: EscolhaDeDefinicao | null;
}

export interface PedidoDeDesfazer extends AcessoDaFusao {
  organizacaoId: string;
  tipo: EntidadeCatalogo["tipo"];
  /** Id do documento que foi fundido (o "mesclado"). */
  duplicadoId: string;
  quem: { uid: string; nome: string };
  secretariaDoPopi?: (popiId: string) => string | undefined;
}

export interface PreviaDaFusao {
  fica: EntidadeCatalogo;
  duplicado: EntidadeCatalogo;
  sinonimosNovos: string[];
  popisNovos: number;
  secretariasNovas: string[];
  relacoes: { repontadas: number; unidas: number; arquivadas: number; total: number };
  avisos: string[];
  /** "As definições eram estas" / "Vão virar esta", com a escolha pedida. */
  definicao: AntesEDepoisDaDefinicao;
}

export type ResultadoPrevia = { ok: true; previa: PreviaDaFusao } | { ok: false; motivo: string };

export type ResultadoFusao =
  | {
      ok: true;
      fica: EntidadeCatalogo;
      duplicado: EntidadeCatalogo;
      previa: PreviaDaFusao;
      relacoesAlteradas: number;
    }
  | { ok: false; motivo: string };

export type ResultadoDesfazer =
  | { ok: true; fica: EntidadeCatalogo; restaurado: EntidadeCatalogo; relacoesAlteradas: number; relacoesIgnoradas: number; definicao: SituacaoDaDefinicaoNoDesfazer }
  | { ok: false; motivo: string };

const MENSAGEM_CONFLITO = "Esta entidade mudou enquanto você olhava. Atualize a lista e tente de novo.";
const MENSAGEM_SEM_PERMISSAO =
  "O sistema não autorizou esta fusão. Se você não é administrador da organização, só dá para fundir entidades que aparecem apenas nas suas secretarias e com poucas ligações. Peça a um administrador.";

class ErroDeFusao extends Error {}

function limpar<T>(valor: T): T {
  return JSON.parse(JSON.stringify(valor)) as T;
}

function colecaoDoTipo(bd: Firestore, organizacaoId: string, tipo: string) {
  return collection(bd, `organizacoes/${organizacaoId}/${tipo}`);
}

function colecaoDeRelacoes(bd: Firestore, organizacaoId: string) {
  return collection(bd, `organizacoes/${organizacaoId}/relacao`);
}

function ehAdmin(acesso: AcessoDaFusao): boolean {
  return isGlobalAdmin(acesso.perfil) || isOrgAdmin(acesso.membro);
}

const CAMPOS_BUMP_FUSAO = ["catalogo_versao", "relacoes_versao"] as const;

function ehPermissaoFusao(err: unknown): boolean {
  const code = err && typeof err === "object" ? (err as { code?: string }).code : undefined;
  return code === "permission-denied";
}

function anexarBumpFusao(tx: Transaction, bd: Firestore, orgId: string): void {
  tx.set(
    doc(bd, "organizacoes", orgId, "_meta", "versoes"),
    {
      catalogo_versao: increment(1),
      relacoes_versao: increment(1),
      atualizado_em: new Date().toISOString(),
    },
    { merge: true }
  );
}

async function comBumpOuSem<T extends { ok: boolean }>(
  orgId: string,
  executar: (comBump: boolean) => Promise<T>
): Promise<T> {
  try {
    const resultado = await executar(true);
    if (resultado.ok) limparVersoesNaoConfiaveis(orgId, [...CAMPOS_BUMP_FUSAO]);
    return resultado;
  } catch (err) {
    if (err instanceof ErroDeFusao || !ehPermissaoFusao(err)) throw err;
    const resultado = await executar(false);
    if (resultado.ok) marcarVersoesNaoConfiaveis(orgId, [...CAMPOS_BUMP_FUSAO]);
    return resultado;
  }
}

function traduzirErro(err: unknown): string {
  if (err instanceof ErroDeFusao) return err.message;
  const code = err && typeof err === "object" ? (err as { code?: string }).code : undefined;
  if (code === "permission-denied") {
    console.warn("Fusão: o Firestore recusou a gravação.", err);
    return MENSAGEM_SEM_PERMISSAO;
  }
  if (code === "aborted" || code === "failed-precondition") return MENSAGEM_CONFLITO;
  throw err;
}

/** Relações (ativas ou não) que citam alguma das entidades e que a pessoa pode ler. */
async function relacoesQueCitam(
  bd: Firestore,
  organizacaoId: string,
  refs: { tipo: string; id: string }[],
  acesso: AcessoDaFusao
): Promise<Map<string, RelacaoCatalogo>> {
  const saida = new Map<string, RelacaoCatalogo>();
  const colecao = colecaoDeRelacoes(bd, organizacaoId);
  if (ehAdmin(acesso)) {
    for (const ref of refs) {
      const resposta = await getDocs(query(colecao, where("entidades", "array-contains", chaveRef(ref))));
      for (const d of resposta.docs) saida.set(d.id, d.data() as RelacaoCatalogo);
    }
    return saida;
  }
  const secretarias = (acesso.membro?.secretaria_ids || []).slice(0, SECRETARIAS_POR_CONSULTA);
  const respostas = await Promise.all(
    secretarias.map((secId) => getDocs(query(colecao, where("secretaria_ids", "array-contains", secId))))
  );
  for (const resposta of respostas) {
    for (const d of resposta.docs) {
      const rel = d.data() as RelacaoCatalogo;
      if (refs.some((ref) => relacaoCitaEntidade(rel, ref))) saida.set(d.id, rel);
    }
  }
  return saida;
}

async function lerEntidade(
  bd: Firestore,
  organizacaoId: string,
  tipo: string,
  id: string
): Promise<EntidadeCatalogo | null> {
  const snap = await getDoc(doc(colecaoDoTipo(bd, organizacaoId, tipo), id));
  if (!snap.exists()) return null;
  const dados = snap.data() as EntidadeCatalogo;
  return dados.organizacao_id === organizacaoId ? dados : null;
}

function montarPrevia(
  fica: EntidadeCatalogo,
  duplicado: EntidadeCatalogo,
  plano: Extract<PlanoDaFusao, { ok: true }>,
  escolha?: EscolhaDeDefinicao | null
): PreviaDaFusao {
  return {
    fica,
    duplicado,
    sinonimosNovos: plano.registro.sinonimos_adicionados,
    popisNovos: plano.registro.popis_adicionados.length,
    secretariasNovas: plano.registro.secretarias_adicionadas,
    relacoes: { ...plano.resumo, total: plano.resumo.repontadas + plano.resumo.unidas + plano.resumo.arquivadas },
    avisos: avisosDaFusao(fica, duplicado),
    definicao: antesEDepoisDaDefinicao(fica, duplicado, escolha),
  };
}

interface Leitura {
  fica: EntidadeCatalogo;
  duplicado: EntidadeCatalogo;
  relacoesDoDuplicado: RelacaoCatalogo[];
  candidatas: RelacaoCatalogo[];
}

async function lerParaFusao(bd: Firestore, pedido: PedidoDeFusao): Promise<Leitura | { erro: string }> {
  const [fica, duplicado] = await Promise.all([
    lerEntidade(bd, pedido.organizacaoId, pedido.tipo, pedido.ficaId),
    lerEntidade(bd, pedido.organizacaoId, pedido.tipo, pedido.duplicadoId),
  ]);
  if (!fica || !duplicado) return { erro: MENSAGEM_CONFLITO };
  const permissao = podeFundirEntidades(pedido.perfil, pedido.membro, fica, duplicado);
  if (permissao.ok === false) return { erro: permissao.motivo };
  const todas = await relacoesQueCitam(bd, pedido.organizacaoId, [fica, duplicado], pedido);
  const lista = [...todas.values()].filter((r) => r.status_registro === "ativo");
  const relacoesDoDuplicado = lista.filter((r) => relacaoCitaEntidade(r, duplicado));
  const daFica = lista.filter((r) => relacaoCitaEntidade(r, fica) && !relacaoCitaEntidade(r, duplicado));
  return {
    fica,
    duplicado,
    relacoesDoDuplicado,
    candidatas: relacoesCandidatasAUniao(fica, duplicado, relacoesDoDuplicado, daFica),
  };
}

/** Mostra o que a fusão faria, sem gravar nada. */
export async function previaDaFusao(bd: Firestore, pedido: PedidoDeFusao): Promise<ResultadoPrevia> {
  try {
    const leitura = await lerParaFusao(bd, pedido);
    if ("erro" in leitura) return { ok: false, motivo: leitura.erro };
    const plano = planejarFusao({
      fica: leitura.fica,
      duplicado: leitura.duplicado,
      relacoesDoDuplicado: leitura.relacoesDoDuplicado,
      existentes: leitura.candidatas,
      quem: pedido.quem,
      agoraIso: new Date().toISOString(),
      definicao: pedido.definicao,
    });
    if (plano.ok === false) return { ok: false, motivo: plano.motivo };
    return { ok: true, previa: montarPrevia(leitura.fica, leitura.duplicado, plano, pedido.definicao) };
  } catch (err) {
    return { ok: false, motivo: traduzirErro(err) };
  }
}

/**
 * Funde o duplicado no documento que fica, de uma vez só: entidades e relações são relidas dentro
 * da transação e gravadas juntas.
 */
export async function fundirEntidadesNoBanco(bd: Firestore, pedido: PedidoDeFusao): Promise<ResultadoFusao> {
  try {
    const leitura = await lerParaFusao(bd, pedido);
    if ("erro" in leitura) return { ok: false, motivo: leitura.erro };

    const refFica = doc(colecaoDoTipo(bd, pedido.organizacaoId, pedido.tipo), pedido.ficaId);
    const refDuplicado = doc(colecaoDoTipo(bd, pedido.organizacaoId, pedido.tipo), pedido.duplicadoId);
    const idsDasRelacoes = [...new Set([...leitura.relacoesDoDuplicado, ...leitura.candidatas].map((r) => r.id))];
    const colecaoRel = colecaoDeRelacoes(bd, pedido.organizacaoId);

    return await comBumpOuSem(pedido.organizacaoId, (comBump) =>
      runTransaction(bd, async (tx): Promise<ResultadoFusao> => {
        const [snapFica, snapDuplicado] = await Promise.all([tx.get(refFica), tx.get(refDuplicado)]);
        const snapsRel = await Promise.all(idsDasRelacoes.map((id) => tx.get(doc(colecaoRel, id))));
        if (!snapFica.exists() || !snapDuplicado.exists()) throw new ErroDeFusao(MENSAGEM_CONFLITO);
        const fica = snapFica.data() as EntidadeCatalogo;
        const duplicado = snapDuplicado.data() as EntidadeCatalogo;
        const permissao = podeFundirEntidades(pedido.perfil, pedido.membro, fica, duplicado);
        if (permissao.ok === false) throw new ErroDeFusao(permissao.motivo);

        const frescas = snapsRel.filter((s) => s.exists()).map((s) => s.data() as RelacaoCatalogo);
        const plano = planejarFusao({
          fica,
          duplicado,
          relacoesDoDuplicado: frescas.filter((r) => relacaoCitaEntidade(r, duplicado)),
          existentes: frescas,
          quem: pedido.quem,
          agoraIso: new Date().toISOString(),
          definicao: pedido.definicao,
        });
        if (plano.ok === false) throw new ErroDeFusao(plano.motivo);

        tx.update(refFica, limpar(plano.camposDoQueFica));
        tx.update(refDuplicado, limpar(plano.camposDoDuplicado));
        for (const escrita of plano.relacoes) tx.update(doc(colecaoRel, escrita.id), limpar(escrita.campos));
        if (comBump) anexarBumpFusao(tx, bd, pedido.organizacaoId);

        return {
          ok: true,
          fica: { ...fica, ...plano.camposDoQueFica } as EntidadeCatalogo,
          duplicado: { ...duplicado, ...plano.camposDoDuplicado } as EntidadeCatalogo,
          previa: montarPrevia(fica, duplicado, plano, pedido.definicao),
          relacoesAlteradas: plano.relacoes.length,
        };
      })
    );
  } catch (err) {
    return { ok: false, motivo: traduzirErro(err) };
  }
}

/** Desfaz uma fusão: o duplicado volta a existir e as relações voltam ao que eram. */
export async function desfazerFusaoNoBanco(bd: Firestore, pedido: PedidoDeDesfazer): Promise<ResultadoDesfazer> {
  try {
    const refDuplicado = doc(colecaoDoTipo(bd, pedido.organizacaoId, pedido.tipo), pedido.duplicadoId);
    const colecaoRel = colecaoDeRelacoes(bd, pedido.organizacaoId);
    const admin = ehAdmin(pedido);

    const previo = await lerEntidade(bd, pedido.organizacaoId, pedido.tipo, pedido.duplicadoId);
    if (!previo || previo.status_registro !== "mesclado" || !previo.fusao || !previo.mesclado_em) {
      return { ok: false, motivo: "Esta entidade não foi fundida." };
    }
    const refFica = doc(colecaoDoTipo(bd, pedido.organizacaoId, pedido.tipo), previo.mesclado_em.id);
    const idsDasRelacoes = [
      ...new Set(previo.fusao.relacoes.flatMap((p) => (p.acao === "absorvida" ? [p.id, p.mantida] : [p.id]))),
    ];

    return await comBumpOuSem(pedido.organizacaoId, (comBump) =>
      runTransaction(bd, async (tx): Promise<ResultadoDesfazer> => {
        const [snapDuplicado, snapFica] = await Promise.all([tx.get(refDuplicado), tx.get(refFica)]);
        const snapsRel = await Promise.all(idsDasRelacoes.map((id) => tx.get(doc(colecaoRel, id))));
        if (!snapDuplicado.exists()) throw new ErroDeFusao(MENSAGEM_CONFLITO);
        const registro = snapDuplicado.data() as EntidadeCatalogo;
        const fica = snapFica.exists() ? (snapFica.data() as EntidadeCatalogo) : null;
        const permissao = podeDesfazerFusao(pedido.perfil, pedido.membro, registro, fica);
        if (permissao.ok === false || !fica || !registro.fusao) {
          throw new ErroDeFusao(permissao.ok === false ? permissao.motivo : MENSAGEM_CONFLITO);
        }

        const agoraIso = new Date().toISOString();
        const entidades = planejarDesfazerEntidades(fica, registro, pedido.quem, agoraIso, {
          admin,
          secretariaDoPopi: pedido.secretariaDoPopi,
        });
        if (entidades.ok === false) throw new ErroDeFusao(entidades.motivo);
        const atuais = new Map(snapsRel.filter((s) => s.exists()).map((s) => [s.id, s.data() as RelacaoCatalogo]));
        const relacoes = planejarDesfazerRelacoes(registro.fusao.relacoes, atuais, pedido.quem, agoraIso, { admin });

        tx.update(refFica, limpar(entidades.camposDoQueFica));
        tx.update(refDuplicado, limpar(entidades.camposDoRegistro));
        for (const escrita of relacoes.escritas) tx.update(doc(colecaoRel, escrita.id), limpar(escrita.campos));
        if (comBump) anexarBumpFusao(tx, bd, pedido.organizacaoId);

        return {
          ok: true,
          fica: { ...fica, ...entidades.camposDoQueFica } as EntidadeCatalogo,
          restaurado: { ...registro, ...entidades.camposDoRegistro } as EntidadeCatalogo,
          relacoesAlteradas: relacoes.escritas.length,
          relacoesIgnoradas: relacoes.ignorados,
          definicao: entidades.definicao,
        };
      })
    );
  } catch (err) {
    return { ok: false, motivo: traduzirErro(err) };
  }
}
