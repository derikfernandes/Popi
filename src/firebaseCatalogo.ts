import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { KNOWLEDGE_ENTITY_TYPES, type PopiIntelligenceDoc } from "./types/intelligence";
import type { AcaoValidacao, CatalogoPorTipo, EntidadeCatalogo, ValidacaoEntidade } from "./types/catalogo";
import type { MembroOrganizacao, UserProfile } from "./types";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";
import { stripUndefinedDeep } from "./firebaseIntelligenceSync";
import { sincronizarRelacoesDoPopi, type ResultadoGravacaoRelacoes } from "./firebaseRelacoes";
import {
  desfazerFusaoNoBanco,
  fundirEntidadesNoBanco,
  previaDaFusao,
  type PedidoDeDesfazer,
  type PedidoDeFusao,
  type ResultadoDesfazer,
  type ResultadoFusao,
  type ResultadoPrevia,
} from "./firebaseFusaoCore";
import {
  agruparCatalogoPorTipo,
  entradasDoPopi,
  montarValidacao,
  planejarEdicaoDefinicao,
  planejarGravacaoCatalogo,
  planejarReclassificacao,
  MAX_SALTOS_DE_REDIRECIONAMENTO,
  redirecionarEntradaReclassificada,
  tipoCatalogoRestrito,
  type EntradaCatalogo,
} from "./utils/catalogoEntidades";
import {
  decidirReuso,
  itensDoCatalogo,
  montarContextoDoCatalogo,
  type ContextoCatalogoIA,
  type FluxoCatalogo,
} from "./utils/catalogoContexto";

const SECRETARIAS_POR_CONSULTA = 10;
const GRAVACOES_EM_PARALELO = 4;

export interface ResultadoSincronizacaoCatalogo {
  criadas: number;
  atualizadas: number;
  semMudanca: number;
  falhas: number;
  /** Relações entre as entidades, gravadas depois das entidades. */
  relacoes?: ResultadoGravacaoRelacoes;
}

function caminhoCatalogo(organizacaoId: string, tipo: string): string {
  return `organizacoes/${organizacaoId}/${tipo}`;
}

interface ResultadoGravacao {
  resultado: "criada" | "atualizada" | "semMudanca";
  entidade: EntidadeCatalogo | null;
}

async function gravarEntrada(
  organizacaoId: string,
  entrada: EntradaCatalogo,
  uid: string
): Promise<ResultadoGravacao> {
  const ref = doc(db, caminhoCatalogo(organizacaoId, entrada.tipo), entrada.id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    let alvoRef = ref;
    let alvoEntrada = entrada;
    let existente = snap.exists() ? (snap.data() as EntidadeCatalogo) : null;
    for (let salto = 0; existente && salto < MAX_SALTOS_DE_REDIRECIONAMENTO; salto++) {
      const novoLugar = redirecionarEntradaReclassificada(existente, alvoEntrada);
      if (!novoLugar) break;
      alvoEntrada = novoLugar;
      alvoRef = doc(db, caminhoCatalogo(organizacaoId, novoLugar.tipo), novoLugar.id);
      const snapNovo = await tx.get(alvoRef);
      existente = snapNovo.exists() ? (snapNovo.data() as EntidadeCatalogo) : null;
    }
    const plano = planejarGravacaoCatalogo(existente, alvoEntrada, {
      organizacaoId,
      uid,
      agoraIso: new Date().toISOString(),
    });
    if (plano.acao === "criar") {
      tx.set(alvoRef, stripUndefinedDeep(plano.dados));
      return { resultado: "criada" as const, entidade: plano.dados };
    }
    if (plano.acao === "atualizar") {
      tx.update(alvoRef, stripUndefinedDeep(plano.campos));
      return {
        resultado: "atualizada" as const,
        entidade: existente ? ({ ...existente, ...plano.campos } as EntidadeCatalogo) : null,
      };
    }
    return { resultado: "semMudanca" as const, entidade: existente };
  });
}

const DOCUMENTOS_POR_LOTE = 400;

export interface AlvoCatalogo {
  tipo: EntidadeCatalogo["tipo"];
  id: string;
}

/** Validar, rejeitar ou voltar para "a validar" várias entidades de uma vez. */
export async function atualizarValidacaoDeEntidades(
  organizacaoId: string,
  alvos: AlvoCatalogo[],
  acao: AcaoValidacao,
  quem: { uid: string; nome: string },
  observacao?: string | null
): Promise<{ validacao: ValidacaoEntidade; atualizado_em: string }> {
  const agoraIso = new Date().toISOString();
  const validacao = montarValidacao(acao, quem, agoraIso, observacao);
  for (let i = 0; i < alvos.length; i += DOCUMENTOS_POR_LOTE) {
    const lote = writeBatch(db);
    for (const alvo of alvos.slice(i, i + DOCUMENTOS_POR_LOTE)) {
      lote.update(doc(db, caminhoCatalogo(organizacaoId, alvo.tipo), alvo.id), {
        validacao,
        atualizado_em: agoraIso,
        atualizado_por: quem.uid,
      });
    }
    await lote.commit();
  }
  return { validacao, atualizado_em: agoraIso };
}

export async function salvarDefinicaoDaEntidade(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  novaDefinicao: string,
  validarJunto: boolean,
  quem: { uid: string; nome: string }
): Promise<Record<string, unknown>> {
  const campos = planejarEdicaoDefinicao(entidade, novaDefinicao, validarJunto, quem, new Date().toISOString());
  const ref = doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id);
  const lote = writeBatch(db);
  lote.update(ref, stripUndefinedDeep(campos));
  await lote.commit();
  return campos;
}

/** Só admin: muda o tipo da entidade. A nova fica "a validar"; a antiga fica arquivada. */
export async function reclassificarEntidade(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  novoTipo: EntidadeCatalogo["tipo"],
  uid: string
): Promise<void> {
  const plano = planejarReclassificacao(entidade, novoTipo, uid, new Date().toISOString());
  if (plano.ok === false) throw new Error(plano.motivo);
  const refAntiga = doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id);
  const refNova = doc(db, caminhoCatalogo(organizacaoId, plano.novoTipo), plano.nova.id);
  await runTransaction(db, async (tx) => {
    const [snapAntiga, snapNova] = await Promise.all([tx.get(refAntiga), tx.get(refNova)]);
    if (!snapAntiga.exists() || (snapAntiga.data() as EntidadeCatalogo).status_registro !== "ativo") {
      throw new Error("Esta entidade mudou enquanto você olhava. Atualize a lista e tente de novo.");
    }
    if (snapNova.exists()) {
      throw new Error("Já existe uma entidade com este nome no tipo escolhido. Valide ou mescle por lá.");
    }
    tx.set(refNova, stripUndefinedDeep(plano.nova));
    tx.update(refAntiga, stripUndefinedDeep(plano.camposDaAntiga));
  });
}

/**
 * Registra no catálogo da organização as entidades de um POPI recém-analisado.
 * Nunca interrompe a análise: falhas são contadas e devolvidas, não lançadas.
 */
export interface AcessoCatalogo {
  perfil: UserProfile | null;
  membro: MembroOrganizacao | null;
}

function dadosDeAcesso(acesso: AcessoCatalogo) {
  return {
    pessoaSecretariaIds: acesso.membro?.secretaria_ids || [],
    admin: isGlobalAdmin(acesso.perfil) || isOrgAdmin(acesso.membro),
  };
}

const VALIDADE_CACHE_MS = 5 * 60 * 1000;

interface CacheCatalogo {
  chave: string;
  catalogo: CatalogoPorTipo;
  carregadoEm: number;
}

/** Cópia em memória do catálogo visível para a pessoa, usada para montar o contexto da IA. */
let cacheCatalogo: CacheCatalogo | null = null;

function chaveDoCache(organizacaoId: string, perfil: UserProfile | null): string {
  return `${organizacaoId}::${perfil?.uid || ""}`;
}

export function guardarCatalogoEmCache(organizacaoId: string, perfil: UserProfile | null, catalogo: CatalogoPorTipo): void {
  cacheCatalogo = { chave: chaveDoCache(organizacaoId, perfil), catalogo, carregadoEm: Date.now() };
}

function atualizarEntidadeNoCache(organizacaoId: string, perfil: UserProfile | null, entidade: EntidadeCatalogo): void {
  if (!cacheCatalogo || cacheCatalogo.chave !== chaveDoCache(organizacaoId, perfil)) return;
  const lista = cacheCatalogo.catalogo[entidade.tipo] || [];
  const existe = lista.some((e) => e.id === entidade.id);
  cacheCatalogo = {
    ...cacheCatalogo,
    catalogo: {
      ...cacheCatalogo.catalogo,
      [entidade.tipo]: existe ? lista.map((e) => (e.id === entidade.id ? entidade : e)) : [...lista, entidade],
    },
  };
}

/** Depois de fundir ou desfazer, a IA precisa enxergar o catálogo novo na próxima análise. */
export function invalidarCacheCatalogo(): void {
  cacheCatalogo = null;
}

export function previaFusao(pedido: PedidoDeFusao): Promise<ResultadoPrevia> {
  return previaDaFusao(db, pedido);
}

export async function fundirEntidades(pedido: PedidoDeFusao): Promise<ResultadoFusao> {
  const resultado = await fundirEntidadesNoBanco(db, pedido);
  if (resultado.ok) invalidarCacheCatalogo();
  return resultado;
}

export async function desfazerFusao(pedido: PedidoDeDesfazer): Promise<ResultadoDesfazer> {
  const resultado = await desfazerFusaoNoBanco(db, pedido);
  if (resultado.ok) invalidarCacheCatalogo();
  return resultado;
}

/** Catálogo para a IA. Nunca bloqueia o fluxo: se não der para ler, devolve null e a IA segue sem ele. */
async function obterCatalogoParaIA(organizacaoId: string, acesso: AcessoCatalogo): Promise<CatalogoPorTipo | null> {
  const chave = chaveDoCache(organizacaoId, acesso.perfil);
  if (cacheCatalogo && cacheCatalogo.chave === chave && Date.now() - cacheCatalogo.carregadoEm < VALIDADE_CACHE_MS) {
    return cacheCatalogo.catalogo;
  }
  try {
    const { catalogo, tiposComFalha } = await carregarCatalogoDaOrganizacao(organizacaoId, acesso.perfil, acesso.membro);
    if (tiposComFalha.length === KNOWLEDGE_ENTITY_TYPES.length) return null;
    guardarCatalogoEmCache(organizacaoId, acesso.perfil, catalogo);
    return catalogo;
  } catch (err) {
    console.warn("Catálogo: não foi possível carregar para a IA; seguindo sem ele.", err);
    return null;
  }
}

export interface PedidoContextoCatalogo {
  organizacaoId: string;
  acesso: AcessoCatalogo;
  fluxo: FluxoCatalogo;
  secretariaIds: string[];
  /** Texto do tema (respostas do POP, resumo dos procedimentos...) para ordenar por relevância. */
  texto: string;
}

/** Contexto enxuto do catálogo da organização para enviar à IA; null quando não há o que enviar. */
export async function montarContextoCatalogoParaIA(pedido: PedidoContextoCatalogo): Promise<ContextoCatalogoIA | null> {
  if (!pedido.organizacaoId) return null;
  const catalogo = await obterCatalogoParaIA(pedido.organizacaoId, pedido.acesso);
  if (!catalogo) return null;
  const contexto = montarContextoDoCatalogo(catalogo, {
    organizacaoId: pedido.organizacaoId,
    fluxo: pedido.fluxo,
    secretariaIds: pedido.secretariaIds,
    texto: pedido.texto,
    ...dadosDeAcesso(pedido.acesso),
  });
  return contexto.itens.length === 0 && contexto.rejeitadas.length === 0 ? null : contexto;
}

/**
 * Confere as entidades do POPI contra o catálogo mais recente: o que já existe é reaproveitado
 * e o que é parecido vira possível duplicata. Nada é fundido sozinho.
 */
export function reconciliarPopiComCatalogo(
  intel: PopiIntelligenceDoc,
  catalogo: CatalogoPorTipo,
  acesso: AcessoCatalogo
): PopiIntelligenceDoc {
  const { itens, rejeitadas } = itensDoCatalogo(catalogo, {
    organizacaoId: intel.organizacao_id || "",
    secretariaIds: [intel.secretaria_id],
    ...dadosDeAcesso(acesso),
  });
  if (itens.length === 0 && rejeitadas.length === 0) return intel;
  const entities = (intel.entities || []).map((ent) => {
    if (ent.catalogo_ref || ent.possivel_duplicata_de || ent.entity_type === "procedimento") return ent;
    const decisao = decidirReuso({ name: ent.name, entity_type: ent.entity_type }, itens, rejeitadas);
    if (decisao.acao === "reutilizar") {
      const mesmoNome = decisao.item.nome === ent.name;
      return {
        ...ent,
        name: decisao.item.nome,
        catalogo_ref: { tipo: decisao.item.tipo, id: decisao.item.id },
        ...(mesmoNome ? {} : { nome_no_texto: ent.name }),
      };
    }
    if (decisao.acao === "duvida") return { ...ent, possivel_duplicata_de: decisao.duplicata };
    return ent;
  });
  return { ...intel, entities };
}

let filaDeSincronizacao: Promise<unknown> = Promise.resolve();

/**
 * Grava o POPI no catálogo. As sincronizações andam uma de cada vez: cada uma enxerga o que
 * a anterior acabou de criar e, por isso, não duplica entidades parecidas entre POPIs analisados em paralelo.
 */
export function sincronizarCatalogoDoPopi(
  intel: PopiIntelligenceDoc,
  organizacaoId: string,
  uid: string,
  acesso?: AcessoCatalogo
): Promise<ResultadoSincronizacaoCatalogo> {
  const tarefa = filaDeSincronizacao.then(() => sincronizarAgora(intel, organizacaoId, uid, acesso));
  filaDeSincronizacao = tarefa.catch(() => undefined);
  return tarefa;
}

async function sincronizarAgora(
  intelOriginal: PopiIntelligenceDoc,
  organizacaoId: string,
  uid: string,
  acesso?: AcessoCatalogo
): Promise<ResultadoSincronizacaoCatalogo> {
  const resultado: ResultadoSincronizacaoCatalogo = { criadas: 0, atualizadas: 0, semMudanca: 0, falhas: 0 };
  let intel = intelOriginal;
  if (acesso) {
    const catalogo = await obterCatalogoParaIA(organizacaoId, acesso);
    if (catalogo) intel = reconciliarPopiComCatalogo({ ...intelOriginal, organizacao_id: organizacaoId }, catalogo, acesso);
  }
  const entradas = entradasDoPopi(intel);
  const fila = [...entradas];

  const trabalhador = async () => {
    for (let entrada = fila.shift(); entrada; entrada = fila.shift()) {
      try {
        const feito = await gravarEntrada(organizacaoId, entrada, uid);
        if (feito.resultado === "criada") resultado.criadas++;
        else if (feito.resultado === "atualizada") resultado.atualizadas++;
        else resultado.semMudanca++;
        if (acesso && feito.entidade) atualizarEntidadeNoCache(organizacaoId, acesso.perfil, feito.entidade);
      } catch (err) {
        resultado.falhas++;
        console.warn(`Catálogo: não foi possível registrar ${entrada.tipo}/${entrada.id}.`, err);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(GRAVACOES_EM_PARALELO, entradas.length) }, trabalhador));
  resultado.relacoes = await sincronizarRelacoesDoPopi(intel, organizacaoId, uid);
  return resultado;
}

export interface ResultadoCarregamentoCatalogo {
  catalogo: CatalogoPorTipo;
  /** Tipos que não puderam ser lidos (por exemplo, por falta de permissão). */
  tiposComFalha: string[];
}

/**
 * Lê o catálogo visível para a pessoa. Risco, controle e dado são lidos por secretaria
 * (as regras só liberam a consulta com o filtro); os demais tipos vêm inteiros.
 */
export async function carregarCatalogoDaOrganizacao(
  organizacaoId: string,
  perfil: UserProfile | null,
  membro: MembroOrganizacao | null
): Promise<ResultadoCarregamentoCatalogo> {
  const verTudo = isGlobalAdmin(perfil) || isOrgAdmin(membro);
  const secretarias = membro?.secretaria_ids || [];
  const todas: EntidadeCatalogo[] = [];
  const tiposComFalha: string[] = [];

  await Promise.all(
    KNOWLEDGE_ENTITY_TYPES.map(async (tipo) => {
      try {
        const colecao = collection(db, caminhoCatalogo(organizacaoId, tipo));
        if (tipoCatalogoRestrito(tipo) && !verTudo) {
          const consultas = secretarias
            .slice(0, SECRETARIAS_POR_CONSULTA)
            .map((secId) => getDocs(query(colecao, where("secretaria_ids", "array-contains", secId))));
          const respostas = await Promise.all(consultas);
          for (const resposta of respostas) {
            for (const d of resposta.docs) todas.push(d.data() as EntidadeCatalogo);
          }
          return;
        }
        const resposta = await getDocs(colecao);
        for (const d of resposta.docs) todas.push(d.data() as EntidadeCatalogo);
      } catch (err) {
        tiposComFalha.push(tipo);
        console.warn(`Catálogo: não foi possível ler ${tipo}.`, err);
      }
    })
  );

  const unicas = new Map<string, EntidadeCatalogo>();
  for (const ent of todas) unicas.set(`${ent.tipo}:${ent.id}`, ent);
  return { catalogo: agruparCatalogoPorTipo([...unicas.values()]), tiposComFalha };
}

/** "São diferentes": a pessoa conferiu e as duas entidades não são a mesma coisa; o aviso some. */
export async function descartarPossivelDuplicata(
  organizacaoId: string,
  entidade: Pick<EntidadeCatalogo, "tipo" | "id">,
  uid: string
): Promise<{ possivel_duplicata_de: null; atualizado_em: string }> {
  const campos = { possivel_duplicata_de: null, atualizado_em: new Date().toISOString(), atualizado_por: uid };
  await updateDoc(doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id), campos);
  return { possivel_duplicata_de: null, atualizado_em: campos.atualizado_em };
}
