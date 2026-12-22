import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { KNOWLEDGE_ENTITY_TYPES, type PopiIntelligenceDoc } from "./types/intelligence";
import type { AcaoValidacao, CatalogoPorTipo, EntidadeCatalogo, ValidacaoEntidade } from "./types/catalogo";
import type { MembroOrganizacao, UserProfile } from "./types";
import type { RelacaoCatalogo } from "./types/relacao";
import { normalizeEntityStem } from "./utils/entityNormalization";
import { stripUndefinedDeep } from "./firebaseIntelligenceSync";
import {
  carregarRelacoesDaOrganizacao,
  sincronizarRelacoesDoPopi,
  type ResultadoGravacaoRelacoes,
} from "./firebaseRelacoes";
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
  emptyCatalogoPorTipo,
  entradasDoPopi,
  idEntidadeCatalogo,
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
  conferirNomeNovo,
  planejarDesfazerRenomeacao,
  planejarRenomeacao,
  type SituacaoDaValidacaoNoDesfazer,
} from "./utils/renomearEntidade";
import {
  decidirReuso,
  itensDoCatalogo,
  montarContextoDoCatalogo,
  type ContextoCatalogoIA,
  type FluxoCatalogo,
} from "./utils/catalogoContexto";
import {
  anexarBumpNaTransacao,
  anexarBumpNoBatch,
  bumpVersoesOrganizacao,
  executarEscritaComBump,
  lerVersoesOrganizacao,
} from "./firebaseMeta";
import { lerColecaoComCache, publicarDadosNoCache, type AcessoCache } from "./utils/leituraCacheada";
import { maxAtualizadoEm, mesclarPorId, subtrairSkewIso } from "./utils/leituraIncremental";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";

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
  const fatias: AlvoCatalogo[][] = [];
  for (let i = 0; i < alvos.length; i += DOCUMENTOS_POR_LOTE) {
    fatias.push(alvos.slice(i, i + DOCUMENTOS_POR_LOTE));
  }
  const gravarFatia = async (fatia: AlvoCatalogo[], comBump: boolean) => {
    const lote = writeBatch(db);
    for (const alvo of fatia) {
      lote.update(doc(db, caminhoCatalogo(organizacaoId, alvo.tipo), alvo.id), {
        validacao,
        atualizado_em: agoraIso,
        atualizado_por: quem.uid,
      });
    }
    if (comBump) anexarBumpNoBatch(lote, organizacaoId, ["catalogo_versao"]);
    await lote.commit();
  };
  if (fatias.length === 1) {
    await executarEscritaComBump({
      orgId: organizacaoId,
      campos: ["catalogo_versao"],
      comBump: () => gravarFatia(fatias[0], true),
      semBump: () => gravarFatia(fatias[0], false),
    });
  } else {
    for (const fatia of fatias) await gravarFatia(fatia, false);
    if (fatias.length > 0) await bumpVersoesOrganizacao(organizacaoId, ["catalogo_versao"]);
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
  const gravar = async (comBump: boolean) => {
    const lote = writeBatch(db);
    lote.update(ref, stripUndefinedDeep(campos));
    if (comBump) anexarBumpNoBatch(lote, organizacaoId, ["catalogo_versao"]);
    await lote.commit();
  };
  await executarEscritaComBump({
    orgId: organizacaoId,
    campos: ["catalogo_versao"],
    comBump: () => gravar(true),
    semBump: () => gravar(false),
  });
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
  const gravar = (comBump: boolean) =>
    runTransaction(db, async (tx) => {
      const [snapAntiga, snapNova] = await Promise.all([tx.get(refAntiga), tx.get(refNova)]);
      if (!snapAntiga.exists() || (snapAntiga.data() as EntidadeCatalogo).status_registro !== "ativo") {
        throw new Error("Esta entidade mudou enquanto você olhava. Atualize a lista e tente de novo.");
      }
      if (snapNova.exists()) {
        throw new Error("Já existe uma entidade com este nome no tipo escolhido. Valide ou mescle por lá.");
      }
      tx.set(refNova, stripUndefinedDeep(plano.nova));
      tx.update(refAntiga, stripUndefinedDeep(plano.camposDaAntiga));
      if (comBump) anexarBumpNaTransacao(tx, organizacaoId, ["catalogo_versao"]);
    });
  await executarEscritaComBump({
    orgId: organizacaoId,
    campos: ["catalogo_versao"],
    comBump: () => gravar(true),
    semBump: () => gravar(false),
  });
  invalidarCacheCatalogo();
}

export type ResultadoRenomear =
  | { ok: true; campos: Record<string, unknown>; voltaAValidar: boolean }
  | { ok: false; motivo: string };

export type ResultadoDesfazerRenomeacao =
  | {
      ok: true;
      campos: Record<string, unknown>;
      nomeRestaurado: string;
      validacao: SituacaoDaValidacaoNoDesfazer;
      quemValidou: string | null;
    }
  | { ok: false; motivo: string };

/** Entidades do mesmo tipo que já usam o nome (nome ou sinônimo), lidas do banco na hora de gravar. */
async function entidadesDoMesmoTipoComONome(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  nome: string
): Promise<CatalogoPorTipo> {
  const colecao = collection(db, caminhoCatalogo(organizacaoId, entidade.tipo));
  const normalizado = normalizeEntityStem(nome, entidade.tipo);
  const [porNome, porSinonimo] = await Promise.all([
    getDocs(query(colecao, where("nome_normalizado", "==", normalizado))),
    getDocs(query(colecao, where("sinonimos_normalizados", "array-contains", normalizado))),
  ]);
  const achadas = new Map<string, EntidadeCatalogo>();
  for (const d of [...porNome.docs, ...porSinonimo.docs]) achadas.set(d.id, d.data() as EntidadeCatalogo);
  return agruparCatalogoPorTipo([...achadas.values()]);
}

function motivoDaDuplicata(nome: string, existente: EntidadeCatalogo): string {
  return `Já existe "${existente.nome}" com o nome "${nome}". Em vez de renomear, funda as duas entidades.`;
}

/** Só admin: troca o nome principal. O nome antigo vira sinônimo e a entidade volta para "a validar". */
export async function renomearEntidade(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  novoNome: string,
  quem: { uid: string; nome: string }
): Promise<ResultadoRenomear> {
  const agoraIso = new Date().toISOString();
  const previa = planejarRenomeacao(entidade, novoNome, quem, agoraIso);
  if (previa.ok === false) return previa;
  const nome = previa.renomeada.nome_depois;

  const lidas = await entidadesDoMesmoTipoComONome(organizacaoId, entidade, nome);
  const conferencia = conferirNomeNovo(lidas, entidade, nome);
  if (conferencia.problema) return { ok: false, motivo: conferencia.problema };
  if (conferencia.mesmoTipo.length > 0) return { ok: false, motivo: motivoDaDuplicata(nome, conferencia.mesmoTipo[0].entidade) };

  const ref = doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id);
  const idNovo = idEntidadeCatalogo(entidade.tipo, nome, entidade.secretaria_ids[0] || "");
  const refDoEndereco = idNovo !== entidade.id ? doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), idNovo) : null;
  const gravar = (comBump: boolean) =>
    runTransaction(db, async (tx): Promise<ResultadoRenomear> => {
      const [snap, snapEndereco] = await Promise.all([tx.get(ref), refDoEndereco ? tx.get(refDoEndereco) : Promise.resolve(null)]);
      if (!snap.exists()) return { ok: false, motivo: "Esta entidade não existe mais. Atualize a lista." };
      const atual = snap.data() as EntidadeCatalogo;
      if (atual.status_registro !== "ativo" || atual.nome !== entidade.nome) {
        return { ok: false, motivo: "Esta entidade mudou enquanto você olhava. Atualize a lista e tente de novo." };
      }
      if (snapEndereco?.exists()) {
        return { ok: false, motivo: `Já existe um registro de "${(snapEndereco.data() as EntidadeCatalogo).nome}" com esse nome. Se for a mesma coisa, funda as duas.` };
      }
      const plano = planejarRenomeacao(atual, nome, quem, agoraIso);
      if (plano.ok === false) return plano;
      tx.update(ref, stripUndefinedDeep(plano.campos));
      if (comBump) anexarBumpNaTransacao(tx, organizacaoId, ["catalogo_versao"]);
      return { ok: true, campos: plano.campos, voltaAValidar: plano.voltaAValidar };
    });
  const resultado = await executarEscritaComBump({
    orgId: organizacaoId,
    campos: ["catalogo_versao"],
    comBump: () => gravar(true),
    semBump: () => gravar(false),
    gravou: (r) => r.ok,
  });
  return resultado;
}

/** Só admin: volta ao nome de antes, tira o sinônimo que a renomeação acrescentou e (quando possível) devolve a validação. */
export async function desfazerRenomeacaoDaEntidade(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  quem: { uid: string; nome: string }
): Promise<ResultadoDesfazerRenomeacao> {
  const agoraIso = new Date().toISOString();
  const previa = planejarDesfazerRenomeacao(entidade, quem, agoraIso);
  if (previa.ok === false) return previa;

  const lidas = await entidadesDoMesmoTipoComONome(organizacaoId, entidade, previa.nomeRestaurado);
  const conferencia = conferirNomeNovo(lidas, entidade, previa.nomeRestaurado);
  if (conferencia.mesmoTipo.length > 0) {
    return {
      ok: false,
      motivo: `Não dá para voltar: "${previa.nomeRestaurado}" agora é usado por "${conferencia.mesmoTipo[0].entidade.nome}". Funda as duas ou renomeie de outro jeito.`,
    };
  }

  const ref = doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id);
  const gravar = (comBump: boolean) =>
    runTransaction(db, async (tx): Promise<ResultadoDesfazerRenomeacao> => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return { ok: false, motivo: "Esta entidade não existe mais. Atualize a lista." };
      const plano = planejarDesfazerRenomeacao(snap.data() as EntidadeCatalogo, quem, agoraIso);
      if (plano.ok === false) return plano;
      tx.update(ref, stripUndefinedDeep(plano.campos));
      if (comBump) anexarBumpNaTransacao(tx, organizacaoId, ["catalogo_versao"]);
      return { ok: true, campos: plano.campos, nomeRestaurado: plano.nomeRestaurado, validacao: plano.validacao, quemValidou: plano.quemValidou };
    });
  const resultado = await executarEscritaComBump({
    orgId: organizacaoId,
    campos: ["catalogo_versao"],
    comBump: () => gravar(true),
    semBump: () => gravar(false),
    gravou: (r) => r.ok,
  });
  return resultado;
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

/** Lote de análise/reanálise: catálogo e relações carregados 1× e atualizados em memória. */
export interface LoteSincronizacaoCatalogo {
  organizacaoId: string;
  acesso: AcessoCatalogo;
  catalogo: CatalogoPorTipo;
  relacoes: RelacaoCatalogo[];
  mudouCatalogo: boolean;
  mudouRelacoes: boolean;
}

let loteAtivo: LoteSincronizacaoCatalogo | null = null;

function chaveDoCache(organizacaoId: string, perfil: UserProfile | null): string {
  return `${organizacaoId}::${perfil?.uid || ""}`;
}

export function guardarCatalogoEmCache(organizacaoId: string, perfil: UserProfile | null, catalogo: CatalogoPorTipo): void {
  cacheCatalogo = { chave: chaveDoCache(organizacaoId, perfil), catalogo, carregadoEm: Date.now() };
}

function aplicarEntidadeNoCatalogo(catalogo: CatalogoPorTipo, entidade: EntidadeCatalogo): CatalogoPorTipo {
  const lista = catalogo[entidade.tipo] || [];
  const existe = lista.some((e) => e.id === entidade.id);
  return {
    ...catalogo,
    [entidade.tipo]: existe ? lista.map((e) => (e.id === entidade.id ? entidade : e)) : [...lista, entidade],
  };
}

function atualizarEntidadeNoCache(organizacaoId: string, perfil: UserProfile | null, entidade: EntidadeCatalogo): void {
  if (!cacheCatalogo || cacheCatalogo.chave !== chaveDoCache(organizacaoId, perfil)) return;
  cacheCatalogo = {
    ...cacheCatalogo,
    catalogo: aplicarEntidadeNoCatalogo(cacheCatalogo.catalogo, entidade),
  };
}

/** Depois de fundir ou desfazer, a IA precisa enxergar o catálogo novo na próxima análise. */
export function invalidarCacheCatalogo(): void {
  cacheCatalogo = null;
}

export function watermarkDoCatalogo(catalogo: CatalogoPorTipo): string | null {
  const datas: string[] = [];
  for (const lista of Object.values(catalogo)) {
    for (const e of lista || []) {
      if (e.atualizado_em) datas.push(e.atualizado_em);
    }
  }
  return maxAtualizadoEm(datas);
}

function acessoParaCache(acesso: AcessoCatalogo): AcessoCache | null {
  const uid = acesso.perfil?.uid || "";
  if (!uid) return null;
  return { uid, perfil: acesso.perfil, membro: acesso.membro };
}

/** Publica catálogo já em memória no IndexedDB + snapshot admin, na versão atual do bump. */
export async function publicarCatalogoEmCache(
  organizacaoId: string,
  acesso: AcessoCatalogo,
  catalogo: CatalogoPorTipo
): Promise<number | null> {
  const cache = acessoParaCache(acesso);
  if (!cache) return null;
  guardarCatalogoEmCache(organizacaoId, acesso.perfil, catalogo);
  const leitura = await lerVersoesOrganizacao(organizacaoId);
  if (leitura.status !== "ok" && leitura.status !== "ausente") return null;
  const versao = leitura.status === "ok" ? leitura.versoes.catalogo_versao : 0;
  await publicarDadosNoCache({
    orgId: organizacaoId,
    acesso: cache,
    tipo: "catalogo",
    versao,
    dados: { catalogo, tiposComFalha: [] as string[] },
    snapshot: "snapshot_catalogo",
    snapshotSomenteAdmin: true,
    watermark: watermarkDoCatalogo(catalogo),
  });
  return versao;
}

export async function publicarRelacoesEmCache(
  organizacaoId: string,
  acesso: AcessoCatalogo,
  relacoes: RelacaoCatalogo[]
): Promise<number | null> {
  const cache = acessoParaCache(acesso);
  if (!cache) return null;
  const leitura = await lerVersoesOrganizacao(organizacaoId);
  if (leitura.status !== "ok" && leitura.status !== "ausente") return null;
  const versao = leitura.status === "ok" ? leitura.versoes.relacoes_versao : 0;
  await publicarDadosNoCache({
    orgId: organizacaoId,
    acesso: cache,
    tipo: "relacoes",
    versao,
    dados: relacoes,
    snapshot: "snapshot_relacoes",
    snapshotSomenteAdmin: true,
    watermark: maxAtualizadoEm(relacoes.map((r) => r.atualizado_em)),
  });
  return versao;
}

/**
 * Abre um lote de sincronização: carrega catálogo e relações 1× (cache/snapshot/_meta)
 * e mantém cópias em memória até `concluirLoteSincronizacao`.
 */
export async function iniciarLoteSincronizacao(
  organizacaoId: string,
  acesso: AcessoCatalogo
): Promise<LoteSincronizacaoCatalogo> {
  const { catalogo, tiposComFalha } = await carregarCatalogoDaOrganizacao(
    organizacaoId,
    acesso.perfil,
    acesso.membro
  );
  const catalogoUsavel =
    tiposComFalha.length === KNOWLEDGE_ENTITY_TYPES.length ? emptyCatalogoPorTipo() : catalogo;
  guardarCatalogoEmCache(organizacaoId, acesso.perfil, catalogoUsavel);
  const relacoes = await carregarRelacoesDaOrganizacao(organizacaoId, acesso.perfil, acesso.membro);
  const lote: LoteSincronizacaoCatalogo = {
    organizacaoId,
    acesso,
    catalogo: catalogoUsavel,
    relacoes: [...relacoes],
    mudouCatalogo: false,
    mudouRelacoes: false,
  };
  loteAtivo = lote;
  return lote;
}

/**
 * Fecha o lote: um bump coalescido por campo, publica IndexedDB/snapshot da memória
 * e devolve os dados frescos para a UI (sem reler coleções).
 */
export async function concluirLoteSincronizacao(
  lote: LoteSincronizacaoCatalogo
): Promise<{
  catalogo: CatalogoPorTipo;
  relacoes: RelacaoCatalogo[];
  catalogoVersao: number | null;
  relacoesVersao: number | null;
}> {
  try {
    const campos: Array<"catalogo_versao" | "relacoes_versao"> = [];
    if (lote.mudouCatalogo) campos.push("catalogo_versao");
    if (lote.mudouRelacoes) campos.push("relacoes_versao");
    if (campos.length > 0) {
      await bumpVersoesOrganizacao(lote.organizacaoId, campos);
    }
    let catalogoVersao: number | null = null;
    let relacoesVersao: number | null = null;
    // Sempre atualiza a memória curta da IA; IndexedDB/snapshot só se houve escrita.
    guardarCatalogoEmCache(lote.organizacaoId, lote.acesso.perfil, lote.catalogo);
    if (lote.mudouCatalogo) {
      catalogoVersao = await publicarCatalogoEmCache(lote.organizacaoId, lote.acesso, lote.catalogo);
    }
    if (lote.mudouRelacoes) {
      relacoesVersao = await publicarRelacoesEmCache(lote.organizacaoId, lote.acesso, lote.relacoes);
    }
    return {
      catalogo: lote.catalogo,
      relacoes: lote.relacoes,
      catalogoVersao,
      relacoesVersao,
    };
  } finally {
    if (loteAtivo === lote) loteAtivo = null;
  }
}

export function loteSincronizacaoAtivo(): LoteSincronizacaoCatalogo | null {
  return loteAtivo;
}

/** Só para testes: injeta o lote sem carregar Firestore. */
export function definirLoteSincronizacaoParaTeste(lote: LoteSincronizacaoCatalogo | null): void {
  loteAtivo = lote;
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
export async function obterCatalogoParaIA(organizacaoId: string, acesso: AcessoCatalogo): Promise<CatalogoPorTipo | null> {
  // Durante o lote, a IA usa o catálogo em memória (mesmo após o cache de 5 min expirar).
  if (loteAtivo && loteAtivo.organizacaoId === organizacaoId) {
    return loteAtivo.catalogo;
  }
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
  const lote =
    loteAtivo && loteAtivo.organizacaoId === organizacaoId ? loteAtivo : null;
  let intel = intelOriginal;
  if (acesso) {
    const catalogo = lote
      ? lote.catalogo
      : await obterCatalogoParaIA(organizacaoId, acesso);
    if (catalogo) {
      intel = reconciliarPopiComCatalogo({ ...intelOriginal, organizacao_id: organizacaoId }, catalogo, acesso);
    }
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
        if (feito.entidade) {
          if (lote) {
            lote.catalogo = aplicarEntidadeNoCatalogo(lote.catalogo, feito.entidade);
            if (feito.resultado !== "semMudanca") lote.mudouCatalogo = true;
          }
          if (acesso) atualizarEntidadeNoCache(organizacaoId, acesso.perfil, feito.entidade);
        }
      } catch (err) {
        resultado.falhas++;
        console.warn(`Catálogo: não foi possível registrar ${entrada.tipo}/${entrada.id}.`, err);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(GRAVACOES_EM_PARALELO, entradas.length) }, trabalhador));
  resultado.relacoes = await sincronizarRelacoesDoPopi(intel, organizacaoId, uid, {
    catalogo: lote?.catalogo,
    relacoes: lote?.relacoes,
    semBump: Boolean(lote),
    aoAtualizarLista: lote
      ? (lista) => {
          lote.relacoes = lista;
        }
      : undefined,
  });
  if (resultado.relacoes && resultado.relacoes.criadas + resultado.relacoes.atualizadas > 0 && lote) {
    lote.mudouRelacoes = true;
  }
  if (resultado.criadas + resultado.atualizadas > 0) {
    if (lote) {
      lote.mudouCatalogo = true;
      // Sem invalidarCacheCatalogo nem bump: o lote reusa a memória até o fim.
    } else {
      // Análise unitária fora de lote: bump imediato e publica memória (sem invalidar).
      await bumpVersoesOrganizacao(organizacaoId, ["catalogo_versao"]);
      if (acesso && cacheCatalogo && cacheCatalogo.chave === chaveDoCache(organizacaoId, acesso.perfil)) {
        await publicarCatalogoEmCache(organizacaoId, acesso, cacheCatalogo.catalogo);
      }
    }
  }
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
async function carregarCatalogoDireto(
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

/**
 * Delta por `atualizado_em` (índice de campo único). Só para escopo admin/coleção inteira:
 * membro com filtro de secretaria exigiria índice composto — aí o caller faz fallback completo.
 * Soft-delete/arquivamento/fusão atualizam `atualizado_em`. Não há `deleteDoc` de entidades no app.
 */
async function carregarCatalogoIncrementalAdmin(
  organizacaoId: string,
  watermark: string,
  base: CatalogoPorTipo
): Promise<ResultadoCarregamentoCatalogo> {
  const limite = subtrairSkewIso(watermark);
  const delta: EntidadeCatalogo[] = [];
  const tiposComFalha: string[] = [];
  await Promise.all(
    KNOWLEDGE_ENTITY_TYPES.map(async (tipo) => {
      try {
        const colecao = collection(db, caminhoCatalogo(organizacaoId, tipo));
        const resposta = await getDocs(query(colecao, where("atualizado_em", ">", limite)));
        for (const d of resposta.docs) delta.push(d.data() as EntidadeCatalogo);
      } catch (err) {
        tiposComFalha.push(tipo);
        console.warn(`Catálogo: incremental falhou em ${tipo}.`, err);
      }
    })
  );
  if (tiposComFalha.length > 0) {
    return { catalogo: base, tiposComFalha };
  }
  const porTipo = emptyCatalogoPorTipo();
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    porTipo[tipo] = mesclarPorId(base[tipo] || [], delta.filter((e) => e.tipo === tipo));
  }
  return { catalogo: porTipo, tiposComFalha: [] };
}

/**
 * Lê o catálogo visível para a pessoa. Risco, controle e dado são lidos por secretaria
 * (as regras só liberam a consulta com o filtro); os demais tipos vêm inteiros.
 * Reusa IndexedDB quando `_meta/versoes` bate; snapshot gzip só para admin.
 * Com versão local atrás e watermark, tenta incremental (admin) antes do reload completo.
 */
export async function carregarCatalogoDaOrganizacao(
  organizacaoId: string,
  perfil: UserProfile | null,
  membro: MembroOrganizacao | null
): Promise<ResultadoCarregamentoCatalogo> {
  const uid = perfil?.uid || "";
  if (!uid) return carregarCatalogoDireto(organizacaoId, perfil, membro);

  const verTudo = isGlobalAdmin(perfil) || isOrgAdmin(membro);
  const resultado = await lerColecaoComCache<ResultadoCarregamentoCatalogo>({
    orgId: organizacaoId,
    acesso: { uid, perfil, membro },
    tipo: "catalogo",
    campoVersao: "catalogo_versao",
    snapshot: "snapshot_catalogo",
    snapshotSomenteAdmin: true,
    carregarFirestore: () => carregarCatalogoDireto(organizacaoId, perfil, membro),
    cacheavel: (dados) => dados.tiposComFalha.length === 0,
    watermarkDe: (dados) => watermarkDoCatalogo(dados.catalogo),
    carregarIncremental: verTudo
      ? async ({ watermark, dadosLocais }) => {
          try {
            const mesclado = await carregarCatalogoIncrementalAdmin(
              organizacaoId,
              watermark,
              dadosLocais.catalogo
            );
            if (mesclado.tiposComFalha.length > 0) return { ok: false, motivo: "erro" };
            return {
              ok: true,
              dados: mesclado,
              watermark: watermarkDoCatalogo(mesclado.catalogo),
            };
          } catch {
            return { ok: false, motivo: "erro" };
          }
        }
      : async () => ({ ok: false, motivo: "inseguro" }),
  });
  return resultado.dados;
}

/** "São diferentes": a pessoa conferiu e as duas entidades não são a mesma coisa; o aviso some. */
export async function descartarPossivelDuplicata(
  organizacaoId: string,
  entidade: Pick<EntidadeCatalogo, "tipo" | "id">,
  uid: string
): Promise<{ possivel_duplicata_de: null; atualizado_em: string }> {
  const campos = { possivel_duplicata_de: null, atualizado_em: new Date().toISOString(), atualizado_por: uid };
  const gravar = async (comBump: boolean) => {
    const lote = writeBatch(db);
    lote.update(doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id), campos);
    if (comBump) anexarBumpNoBatch(lote, organizacaoId, ["catalogo_versao"]);
    await lote.commit();
  };
  await executarEscritaComBump({
    orgId: organizacaoId,
    campos: ["catalogo_versao"],
    comBump: () => gravar(true),
    semBump: () => gravar(false),
  });
  return { possivel_duplicata_de: null, atualizado_em: campos.atualizado_em };
}
