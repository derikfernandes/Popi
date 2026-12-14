import {
  KNOWLEDGE_RELATION_TYPES,
  type EvidenceItem,
  type KgCrossRelationDoc,
  type KnowledgeEntityType,
  type KnowledgeRelationType,
  type PopiIntelligenceDoc,
} from "../types/intelligence.js";
import type { CatalogoPorTipo, EntidadeCatalogo, AcaoValidacao } from "../types/catalogo.js";
import {
  VERSAO_SCHEMA_RELACAO,
  type GeradaPor,
  type NaturezaRelacao,
  type RefEntidade,
  type RelacaoCatalogo,
} from "../types/relacao.js";
import type { MembroOrganizacao, UserProfile } from "../types.js";
import {
  alvoDaEntidadeExtraida,
  montarValidacao,
  podeAdministrarCatalogo,
  tipoCatalogoRestrito,
} from "./catalogoEntidades.js";
import {
  buildDeterministicFirestoreId,
  buildNormalizedEntityKey,
  clampConfidence,
  normalizeEntityStem,
} from "./entityNormalization.js";

export const MAX_EVIDENCIAS_RELACAO = 8;
export const MAX_POPIS_RELACAO = 500;
const MAX_TEXTO = 600;
const MAX_SALTOS_PONTEIRO = 12;

export type IndiceCatalogo = Map<string, EntidadeCatalogo>;

export function chaveRef(ref: { tipo: string; id: string }): string {
  return `${ref.tipo}/${ref.id}`;
}

export function indexarCatalogo(catalogo: CatalogoPorTipo): IndiceCatalogo {
  const indice: IndiceCatalogo = new Map();
  for (const lista of Object.values(catalogo)) {
    for (const ent of lista || []) indice.set(chaveRef(ent), ent);
  }
  return indice;
}

/**
 * O id depende só das duas pontas e do tipo da relação. Reprocessar o POPI, validar à mão ou
 * migrar dados antigos sempre cai no mesmo documento, então a validação humana não se perde.
 */
export function idRelacao(de: { tipo: string; id: string }, tipoRelacao: string, para: { tipo: string; id: string }): string {
  return buildDeterministicFirestoreId("rel", `${chaveRef(de)}__${tipoRelacao}__${chaveRef(para)}`);
}

export function relacaoTemPontaRestrita(de: { tipo: KnowledgeEntityType }, para: { tipo: KnowledgeEntityType }): boolean {
  return tipoCatalogoRestrito(de.tipo) || tipoCatalogoRestrito(para.tipo);
}

// --- Ponteiros (fusão e reclassificação futuras) -----------------------------------------

export interface EntidadeFinal {
  entidade: EntidadeCatalogo | null;
  /** Verdadeiro quando foi preciso seguir `mesclado_em` ou `reclassificado_para`. */
  seguiuPonteiro: boolean;
}

/**
 * Segue os ponteiros "mesclado em" e "reclassificado para" até a entidade que vale hoje.
 * Protegido contra ciclos e cadeias longas. Se o destino não estiver à vista (por exemplo, não é
 * visível a quem está lendo), devolve a última entidade alcançada.
 */
export function resolverEntidadeFinal(indice: IndiceCatalogo, ref: { tipo: string; id: string }): EntidadeFinal {
  const visitadas = new Set<string>();
  let atual: { tipo: string; id: string } | null = ref;
  let ultima: EntidadeCatalogo | null = null;
  let saltos = 0;
  while (atual && saltos <= MAX_SALTOS_PONTEIRO) {
    const chave = chaveRef(atual);
    if (visitadas.has(chave)) break;
    visitadas.add(chave);
    const ent = indice.get(chave);
    if (!ent) break;
    ultima = ent;
    const proximo: { tipo: string; id: string } | null =
      ent.mesclado_em || ent.reclassificado_para || null;
    if (!proximo) break;
    atual = proximo;
    saltos++;
  }
  return { entidade: ultima, seguiuPonteiro: Boolean(ultima && chaveRef(ultima) !== chaveRef(ref)) };
}

// --- Chave do grafo e equivalências vindas do catálogo -----------------------------------

export function chaveNoDoGrafo(tipo: KnowledgeEntityType, nomeNormalizado: string): string {
  return `ent_${tipo}_${nomeNormalizado}`.slice(0, 120);
}

export function chaveNoDoProcedimento(popiId: string): string {
  return buildNormalizedEntityKey("procedimento", "", popiId);
}

export interface EquivalenciaCatalogo {
  /** Chave do nó no grafo. */
  chave: string;
  nome: string;
  tipo: KnowledgeEntityType;
  entidade: { tipo: KnowledgeEntityType; id: string };
  apelidos: string[];
  /** Há aviso de possível duplicata ainda sem decisão. */
  revisarDuplicata: boolean;
}

/** O que o catálogo diz sobre uma menção (uma ponta guardada na análise do POPI). */
export type SituacaoDaRef =
  | { situacao: "ativa"; equivalencia: EquivalenciaCatalogo }
  /** A entidade foi arquivada, ou fundida em algo que não existe mais, ou o documento foi excluído. */
  | { situacao: "excluida" }
  /** Não dá para saber (documento fora da leitura desta pessoa ou catálogo ainda não lido). */
  | { situacao: "desconhecida" };

export interface ResolucaoDoCatalogo {
  /** "chave de entidade extraída -> entidade que vale hoje" (nome, sinônimos e entidades fundidas). */
  equivalencias: Map<string, EquivalenciaCatalogo>;
  /** Chaves de entidades que saíram do catálogo (arquivadas, fundidas num destino que sumiu). */
  excluidas: Set<string>;
  /**
   * Chaves de siglas (ou do nome sem a sigla) que servem a mais de uma entidade do mesmo tipo.
   * Não casam com nenhuma: ficam aqui para a auditoria reportar.
   */
  ambiguas: Map<string, EquivalenciaCatalogo[]>;
  /** Chaves que só casaram por sigla (ex.: "CGM" para "Controladoria Geral do Município (CGM)"). */
  porSigla: Set<string>;
  /** Segue a referência `catalogo_ref` guardada na análise, passando por fusões e mudanças de tipo. */
  resolverRef(ref: { tipo: string; id: string }): SituacaoDaRef;
}

export interface OpcoesResolucaoDoCatalogo {
  /**
   * Verdadeiro quando a leitura do catálogo daquele tipo está completa para quem vê o grafo:
   * só então um documento que não existe mais conta como excluído. Sem isso (padrão), ausência
   * não prova exclusão e a menção segue como antes.
   */
  cobreOTipo?: (tipo: KnowledgeEntityType) => boolean;
}

/**
 * Separa a sigla entre parênteses de um nome. "Controladoria Geral do Município (CGM)" devolve
 * a sigla "CGM" e o nome sem ela. Só vale sigla de verdade: 2 a 12 caracteres, sem espaço, tudo
 * em maiúsculas e com pelo menos duas letras. Texto como "(antigo)" não é sigla.
 */
export function separarSigla(texto: string): { sigla: string; semSigla: string } | null {
  for (const achado of String(texto || "").matchAll(/\(([^()]+)\)/g)) {
    const sigla = achado[1].trim();
    if (sigla.length < 2 || sigla.length > 12 || /\s/.test(sigla)) continue;
    if (sigla !== sigla.toUpperCase() || sigla === sigla.toLowerCase()) continue;
    if ((sigla.match(/\p{L}/gu) || []).length < 2) continue;
    const semSigla = String(texto)
      .replace(achado[0], " ")
      .replace(/\s+/g, " ")
      .trim();
    return { sigla, semSigla: semSigla.length >= 3 ? semSigla : "" };
  }
  return null;
}

function chavesDaEntidade(ent: EntidadeCatalogo): Set<string> {
  const chaves = new Set<string>();
  chaves.add(chaveNoDoGrafo(ent.tipo, ent.nome_normalizado || normalizeEntityStem(ent.nome, ent.tipo)));
  for (const sin of ent.sinonimos_normalizados || []) chaves.add(chaveNoDoGrafo(ent.tipo, sin));
  for (const sin of ent.sinonimos || []) chaves.add(chaveNoDoGrafo(ent.tipo, normalizeEntityStem(sin, ent.tipo)));
  const antes = ent.renomeada?.nome_normalizado_anterior;
  if (antes) chaves.add(chaveNoDoGrafo(ent.tipo, antes));
  return chaves;
}

/**
 * Tudo o que o grafo precisa saber do catálogo para aplicar fusões e exclusões na leitura, sem
 * reanalisar os POPIs e sem ler nada novo do banco (usa só o catálogo já carregado).
 *
 * - Entidade fundida (cadeia A -> B -> C) aponta para a que vale hoje; nome e sinônimos de todas
 *   as entidades da cadeia caem na mesma chave.
 * - Entidade arquivada sem destino, ou fundida num destino que não existe mais, vira "excluída":
 *   as menções a ela não devem virar nó solto.
 * - Nunca funde duas entidades ativas diferentes; o nome de uma entidade ativa vale mais que um
 *   sinônimo de outra.
 */
export function montarResolucaoDoCatalogo(
  catalogo: CatalogoPorTipo,
  opcoes: OpcoesResolucaoDoCatalogo = {}
): ResolucaoDoCatalogo {
  const indice = indexarCatalogo(catalogo);
  const cobreOTipo = opcoes.cobreOTipo || (() => false);
  const todas = [...indice.values()]
    .filter((e) => e.tipo !== "procedimento")
    .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.id.localeCompare(b.id));

  const cache = new Map<string, EquivalenciaCatalogo | null>();
  const equivalenciaDe = (ent: EntidadeCatalogo): EquivalenciaCatalogo | null => {
    const chaveEnt = chaveRef(ent);
    if (cache.has(chaveEnt)) return cache.get(chaveEnt)!;
    const { entidade: alvo } = resolverEntidadeFinal(indice, ent);
    let eq: EquivalenciaCatalogo | null = null;
    if (alvo && alvo.status_registro === "ativo" && alvo.tipo !== "procedimento") {
      eq = {
        chave: chaveNoDoGrafo(alvo.tipo, alvo.nome_normalizado || normalizeEntityStem(alvo.nome, alvo.tipo)),
        nome: alvo.nome,
        tipo: alvo.tipo,
        entidade: { tipo: alvo.tipo, id: alvo.id },
        apelidos: [alvo.nome, ...(alvo.sinonimos || [])],
        revisarDuplicata: alvo.validacao?.status === "pendente" && Boolean(alvo.possivel_duplicata_de),
      };
    }
    cache.set(chaveEnt, eq);
    return eq;
  };

  /** A cadeia termina numa entidade que aponta para um documento que não está à vista. */
  const cadeiaQuebrada = (ent: EntidadeCatalogo): EntidadeCatalogo | null => {
    const { entidade: ultima } = resolverEntidadeFinal(indice, ent);
    if (!ultima || ultima.status_registro === "ativo") return null;
    const proximo = ultima.mesclado_em || ultima.reclassificado_para;
    return proximo && !indice.has(chaveRef(proximo)) ? ultima : null;
  };

  /** Entidade que não vale mais e nunca vai valer: arquivada/fundida sem destino, ou destino excluído. */
  const foiExcluida = (ent: EntidadeCatalogo): boolean => {
    if (equivalenciaDe(ent)) return false;
    const quebrada = cadeiaQuebrada(ent);
    if (quebrada) {
      const destino = quebrada.mesclado_em || quebrada.reclassificado_para!;
      return cobreOTipo(destino.tipo as KnowledgeEntityType);
    }
    return true;
  };

  const equivalencias = new Map<string, EquivalenciaCatalogo>();
  for (const ent of todas) {
    if (ent.status_registro !== "ativo") continue;
    const eq = equivalenciaDe(ent);
    const chave = chaveNoDoGrafo(ent.tipo, ent.nome_normalizado || normalizeEntityStem(ent.nome, ent.tipo));
    if (eq && !equivalencias.has(chave)) equivalencias.set(chave, eq);
  }
  for (const ent of todas) {
    const eq = equivalenciaDe(ent);
    if (!eq) continue;
    for (const chave of chavesDaEntidade(ent)) {
      if (!equivalencias.has(chave)) equivalencias.set(chave, eq);
    }
  }

  const excluidas = new Set<string>();
  for (const ent of todas) {
    if (!foiExcluida(ent)) continue;
    for (const chave of chavesDaEntidade(ent)) {
      if (!equivalencias.has(chave)) excluidas.add(chave);
    }
  }

  // Siglas: só quando a chave não é nome nem sinônimo de ninguém e serve a UMA entidade do tipo.
  const porSigla = new Set<string>();
  const ambiguas = new Map<string, EquivalenciaCatalogo[]>();
  const candidatosDeSigla = new Map<string, Map<string, EquivalenciaCatalogo>>();
  const somarCandidato = (chave: string, eq: EquivalenciaCatalogo) => {
    const alvos = candidatosDeSigla.get(chave) || new Map<string, EquivalenciaCatalogo>();
    alvos.set(eq.chave, eq);
    candidatosDeSigla.set(chave, alvos);
  };
  for (const ent of todas) {
    const eq = equivalenciaDe(ent);
    if (!eq) continue;
    for (const texto of [ent.nome, ...(ent.sinonimos || [])]) {
      const achado = separarSigla(texto);
      if (!achado) continue;
      somarCandidato(chaveNoDoGrafo(ent.tipo, normalizeEntityStem(achado.sigla, ent.tipo)), eq);
      if (achado.semSigla) somarCandidato(chaveNoDoGrafo(ent.tipo, normalizeEntityStem(achado.semSigla, ent.tipo)), eq);
    }
  }
  for (const [chave, alvos] of candidatosDeSigla) {
    if (equivalencias.has(chave) || excluidas.has(chave)) continue;
    if (alvos.size === 1) {
      equivalencias.set(chave, [...alvos.values()][0]);
      porSigla.add(chave);
    } else {
      ambiguas.set(chave, [...alvos.values()]);
    }
  }

  const resolverRef = (ref: { tipo: string; id: string }): SituacaoDaRef => {
    if (ref.tipo === "procedimento") return { situacao: "desconhecida" };
    const atual = indice.get(chaveRef(ref));
    if (!atual) {
      return cobreOTipo(ref.tipo as KnowledgeEntityType) ? { situacao: "excluida" } : { situacao: "desconhecida" };
    }
    const equivalencia = equivalenciaDe(atual);
    if (equivalencia) return { situacao: "ativa", equivalencia };
    return foiExcluida(atual) ? { situacao: "excluida" } : { situacao: "desconhecida" };
  };

  return { equivalencias, excluidas, ambiguas, porSigla, resolverRef };
}

/**
 * Mapa "chave de entidade extraída -> entidade do catálogo", no lugar das antigas resoluções.
 * Vale o nome principal de cada entidade e, depois, os sinônimos. Entidade mesclada ou
 * reclassificada aponta para a que vale hoje. Nunca funde duas entidades ativas diferentes.
 */
export function montarEquivalencias(catalogo: CatalogoPorTipo): Map<string, EquivalenciaCatalogo> {
  return montarResolucaoDoCatalogo(catalogo).equivalencias;
}

/** Chave do nó no grafo para uma ponta de relação, já seguindo os ponteiros. */
export function chaveDoGrafoDaRef(indice: IndiceCatalogo, ref: RefEntidade): string | null {
  if (ref.tipo === "procedimento") return chaveNoDoProcedimento(ref.id);
  const { entidade } = resolverEntidadeFinal(indice, ref);
  if (!entidade || entidade.status_registro !== "ativo" || entidade.tipo === "procedimento") return null;
  return chaveNoDoGrafo(entidade.tipo, entidade.nome_normalizado || normalizeEntityStem(entidade.nome, entidade.tipo));
}

// --- Montagem de relações ------------------------------------------------------------------

export interface ContextoRelacao {
  organizacaoId: string;
  uid: string;
  agoraIso: string;
  geradaPor: GeradaPor;
}

export interface DadosRelacao {
  de: RefEntidade;
  para: RefEntidade;
  tipoRelacao: KnowledgeRelationType;
  natureza: NaturezaRelacao;
  descricao: string;
  justificativa: string;
  confianca: number;
  evidencias: EvidenceItem[];
  entrePopis: boolean;
  popiIds: string[];
  secretariaIds: string[];
  popiOrigem?: string | null;
}

function unicos<T>(itens: T[], limite: number): T[] {
  return [...new Set(itens)].slice(0, limite);
}

function assinaturaEvidencia(ev: EvidenceItem): string {
  return `${ev.popi_id}::${ev.source_field}::${String(ev.snippet || "").trim().slice(0, 140)}`;
}

function unirEvidencias(a: EvidenceItem[], b: EvidenceItem[]): EvidenceItem[] {
  const vistas = new Set<string>();
  const saida: EvidenceItem[] = [];
  for (const ev of [...a, ...b]) {
    if (!ev || !String(ev.snippet || "").trim()) continue;
    const sig = assinaturaEvidencia(ev);
    if (vistas.has(sig)) continue;
    vistas.add(sig);
    saida.push({ ...ev, snippet: String(ev.snippet).slice(0, 320) });
    if (saida.length >= MAX_EVIDENCIAS_RELACAO) break;
  }
  return saida;
}

export function criarRelacao(dados: DadosRelacao, ctx: ContextoRelacao): RelacaoCatalogo | null {
  if (!KNOWLEDGE_RELATION_TYPES.includes(dados.tipoRelacao)) return null;
  if (!dados.de.id || !dados.para.id) return null;
  if (chaveRef(dados.de) === chaveRef(dados.para)) return null;
  const secretarias = unicos(dados.secretariaIds.filter(Boolean), 50);
  const popis = unicos(dados.popiIds.filter(Boolean), MAX_POPIS_RELACAO);
  if (secretarias.length === 0 || popis.length === 0) return null;
  return {
    id: idRelacao(dados.de, dados.tipoRelacao, dados.para),
    organizacao_id: ctx.organizacaoId,
    de: dados.de,
    para: dados.para,
    entidades: [chaveRef(dados.de), chaveRef(dados.para)],
    tipo_relacao: dados.tipoRelacao,
    natureza: dados.natureza,
    descricao: String(dados.descricao || "").trim().slice(0, MAX_TEXTO),
    justificativa: String(dados.justificativa || "").trim().slice(0, MAX_TEXTO),
    confianca: clampConfidence(dados.confianca, 0.75),
    evidencias: unirEvidencias(dados.evidencias || [], []),
    entre_popis: dados.entrePopis,
    restrita: relacaoTemPontaRestrita(dados.de, dados.para),
    popi_ids: popis,
    secretaria_ids: secretarias,
    validacao: montarValidacao("pendente", { uid: ctx.uid, nome: "" }, ctx.agoraIso),
    status_registro: "ativo",
    mesclado_em: null,
    origem: { popi_id: dados.popiOrigem ?? null, criado_por: ctx.uid, gerada_por: ctx.geradaPor },
    criado_em: ctx.agoraIso,
    atualizado_em: ctx.agoraIso,
    atualizado_por: ctx.uid,
    ultima_analise_em: ctx.agoraIso,
    versao_schema: VERSAO_SCHEMA_RELACAO,
  };
}

function refDoProcedimento(intel: Pick<PopiIntelligenceDoc, "popi_id" | "popi_title" | "report_number">): RefEntidade {
  return { tipo: "procedimento", id: intel.popi_id, nome: (intel.popi_title || intel.report_number || "").slice(0, 256) };
}

/** Chaves que a extração de um POPI usa para citar entidades -> ponta do catálogo. */
export function mapaDeRefsDoPopi(intel: PopiIntelligenceDoc): Map<string, RefEntidade> {
  const mapa = new Map<string, RefEntidade>();
  const proc = refDoProcedimento(intel);
  mapa.set("procedimento_atual", proc);
  mapa.set(intel.popi_id, proc);
  mapa.set(buildNormalizedEntityKey("procedimento", intel.popi_title, intel.popi_id), proc);
  for (const ent of intel.entities || []) {
    if (ent.entity_type === "procedimento") {
      if (ent.local_id) mapa.set(ent.local_id, proc);
      if (ent.normalized_key) mapa.set(ent.normalized_key, proc);
      continue;
    }
    const alvo = alvoDaEntidadeExtraida(intel, ent);
    if (!alvo) continue;
    const ref: RefEntidade = { tipo: alvo.tipo, id: alvo.id, nome: alvo.nome };
    if (ent.local_id) mapa.set(ent.local_id, ref);
    if (ent.normalized_key) mapa.set(ent.normalized_key, ref);
  }
  return mapa;
}

/** Relações que a análise de um POPI encontrou, já apontando para as entidades do catálogo. */
export function relacoesDoPopi(intel: PopiIntelligenceDoc, ctx: Omit<ContextoRelacao, "geradaPor">): RelacaoCatalogo[] {
  const refs = mapaDeRefsDoPopi(intel);
  const saida = new Map<string, RelacaoCatalogo>();
  for (const rel of intel.relations || []) {
    const de = refs.get(rel.source_key);
    const para = refs.get(rel.target_key);
    if (!de || !para) continue;
    const criada = criarRelacao(
      {
        de,
        para,
        tipoRelacao: rel.relation_type,
        natureza: rel.origin_kind === "documented" ? "documentada" : "inferida",
        descricao: rel.description,
        justificativa: rel.justification,
        confianca: rel.confidence,
        evidencias: (rel.evidences || []).filter((ev) => ev.popi_id === intel.popi_id),
        entrePopis: de.tipo === "procedimento" && para.tipo === "procedimento" && de.id !== para.id,
        popiIds: [intel.popi_id],
        secretariaIds: [intel.secretaria_id],
        popiOrigem: intel.popi_id,
      },
      { ...ctx, geradaPor: "analise_popi" }
    );
    if (!criada) continue;
    const existente = saida.get(criada.id);
    if (!existente) saida.set(criada.id, criada);
    else {
      const plano = fundirRelacao(existente, criada, ctx.agoraIso, ctx.uid);
      if (plano.acao === "atualizar") saida.set(criada.id, { ...existente, ...plano.campos } as RelacaoCatalogo);
    }
  }
  return [...saida.values()];
}

// --- Entidades fundidas ou movidas: a reanálise não recria o duplicado ------------------------

/**
 * Troca as pontas que apontam para uma entidade fundida (ou movida de tipo) pela entidade que vale
 * hoje. `resolver` devolve a ponta nova ou null quando nada mudou. Relações que viram "uma coisa
 * ligada a ela mesma" somem; as que passam a ser iguais se juntam.
 */
export function redirecionarPontasDasRelacoes(
  relacoes: RelacaoCatalogo[],
  resolver: (ref: RefEntidade) => RefEntidade | null,
  agoraIso: string,
  uid: string
): RelacaoCatalogo[] {
  const saida = new Map<string, RelacaoCatalogo>();
  for (const rel of relacoes) {
    const de = resolver(rel.de) || rel.de;
    const para = resolver(rel.para) || rel.para;
    if (chaveRef(de) === chaveRef(para)) continue;
    const mudou = chaveRef(de) !== chaveRef(rel.de) || chaveRef(para) !== chaveRef(rel.para);
    const atual: RelacaoCatalogo = mudou
      ? {
          ...rel,
          id: idRelacao(de, rel.tipo_relacao, para),
          de,
          para,
          entidades: [chaveRef(de), chaveRef(para)],
          restrita: relacaoTemPontaRestrita(de, para),
        }
      : rel;
    const ja = saida.get(atual.id);
    if (!ja) {
      saida.set(atual.id, atual);
      continue;
    }
    const plano = fundirRelacao(ja, atual, agoraIso, uid);
    if (plano.acao === "atualizar") saida.set(atual.id, { ...ja, ...plano.campos } as RelacaoCatalogo);
  }
  return [...saida.values()];
}

/** Identifica uma relação pelo que ela diz, e não pelo id (que não muda quando uma ponta é repontada). */
export function chaveDaRelacaoPeloConteudo(rel: Pick<RelacaoCatalogo, "de" | "para" | "tipo_relacao">): string {
  return `${chaveRef(rel.de)}|${rel.tipo_relacao}|${chaveRef(rel.para)}`;
}

/**
 * Relações repontadas por uma fusão mantêm o id antigo. Quando a análise gera a mesma relação
 * com o id novo, usa-se o documento que já existe, para não duplicar nem perder a validação.
 */
export function aproveitarIdsExistentes(novas: RelacaoCatalogo[], existentes: RelacaoCatalogo[]): RelacaoCatalogo[] {
  const porConteudo = new Map<string, RelacaoCatalogo>();
  for (const e of existentes) {
    if (e.status_registro !== "ativo") continue;
    const chave = chaveDaRelacaoPeloConteudo(e);
    const atual = porConteudo.get(chave);
    if (!atual || e.id === idRelacao(e.de, e.tipo_relacao, e.para)) porConteudo.set(chave, e);
  }
  return novas.map((nova) => {
    const ja = porConteudo.get(chaveDaRelacaoPeloConteudo(nova));
    return ja && ja.id !== nova.id ? { ...nova, id: ja.id } : nova;
  });
}

// --- Gravação segura (nunca apaga validação nem muda as pontas) --------------------------------

export type PlanoRelacao =
  | { acao: "criar"; dados: RelacaoCatalogo }
  | { acao: "atualizar"; campos: Record<string, unknown> }
  | { acao: "nada" };

function mesmoConjunto(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const conjunto = new Set(a);
  return b.every((x) => conjunto.has(x));
}

/**
 * Soma o que a nova análise trouxe à relação que já existe. Não mexe nas pontas, na validação
 * humana nem no status do registro. Quem apagou um POPI da relação usa `removerPopiDaRelacao`.
 */
export function fundirRelacao(
  existente: RelacaoCatalogo,
  nova: RelacaoCatalogo,
  agoraIso: string,
  uid: string
): PlanoRelacao {
  const campos: Record<string, unknown> = {};

  const popis = unicos([...(existente.popi_ids || []), ...nova.popi_ids], MAX_POPIS_RELACAO);
  if (!mesmoConjunto(popis, existente.popi_ids || [])) campos.popi_ids = popis;

  const secretarias = unicos([...(existente.secretaria_ids || []), ...nova.secretaria_ids], 50);
  if (!mesmoConjunto(secretarias, existente.secretaria_ids || [])) campos.secretaria_ids = secretarias;

  const evidencias = unirEvidencias(existente.evidencias || [], nova.evidencias || []);
  if (
    evidencias.length !== (existente.evidencias || []).length ||
    evidencias.some((ev, i) => assinaturaEvidencia(ev) !== assinaturaEvidencia(existente.evidencias[i]))
  ) {
    campos.evidencias = evidencias;
  }

  if (nova.natureza === "documentada" && existente.natureza !== "documentada") campos.natureza = "documentada";
  if (!existente.descricao && nova.descricao) campos.descricao = nova.descricao;
  if (!existente.justificativa && nova.justificativa) campos.justificativa = nova.justificativa;
  if (nova.confianca > existente.confianca) campos.confianca = nova.confianca;
  if (nova.entre_popis && !existente.entre_popis) campos.entre_popis = true;

  if (Object.keys(campos).length === 0) return { acao: "nada" };
  campos.ultima_analise_em = agoraIso;
  campos.atualizado_em = agoraIso;
  campos.atualizado_por = uid;
  return { acao: "atualizar", campos };
}

/** O POPI foi reanalisado e não cita mais esta relação: tira o POPI e as evidências dele. */
export function removerPopiDaRelacao(
  rel: RelacaoCatalogo,
  popiId: string,
  agoraIso: string,
  uid: string
): Record<string, unknown> | null {
  if (!(rel.popi_ids || []).includes(popiId)) return null;
  return {
    popi_ids: rel.popi_ids.filter((id) => id !== popiId),
    evidencias: (rel.evidencias || []).filter((ev) => ev.popi_id !== popiId),
    atualizado_em: agoraIso,
    atualizado_por: uid,
  };
}

// --- Relações entre POPIs e relações de risco/controle/dado ---------------------------------------

/**
 * Relação com ponta restrita só vale para as secretarias onde essa ponta aparece. Reduz
 * secretarias, POPIs e evidências a esse conjunto. Devolve `null` quando nada sobra.
 */
export function restringirEscopo(
  rel: RelacaoCatalogo,
  indice: IndiceCatalogo,
  secretariaDoPopi: (popiId: string) => string | undefined
): RelacaoCatalogo | null {
  if (!rel.restrita) return rel;
  let permitidas: string[] | null = null;
  for (const ponta of [rel.de, rel.para]) {
    if (!tipoCatalogoRestrito(ponta.tipo)) continue;
    const ent = indice.get(chaveRef(ponta));
    if (!ent) return null;
    const secs = ent.secretaria_ids || [];
    permitidas = permitidas ? permitidas.filter((s) => secs.includes(s)) : [...secs];
  }
  if (!permitidas) return rel;
  const liberadas = new Set(permitidas);
  const secretarias = rel.secretaria_ids.filter((s) => liberadas.has(s));
  if (secretarias.length === 0) return null;
  const popis = rel.popi_ids.filter((id) => {
    const sec = secretariaDoPopi(id);
    return !sec || liberadas.has(sec);
  });
  if (popis.length === 0) return null;
  return {
    ...rel,
    secretaria_ids: secretarias,
    popi_ids: popis,
    evidencias: rel.evidencias.filter((ev) => !ev.secretaria_id || liberadas.has(ev.secretaria_id)),
  };
}

export function montarBuscaPorChave(catalogo: CatalogoPorTipo): Map<string, EntidadeCatalogo[]> {
  const porChave = new Map<string, EntidadeCatalogo[]>();
  const adicionar = (chave: string, ent: EntidadeCatalogo) => {
    const lista = porChave.get(chave) || [];
    if (!lista.includes(ent)) lista.push(ent);
    porChave.set(chave, lista);
  };
  for (const lista of Object.values(catalogo)) {
    for (const ent of lista || []) {
      if (ent.tipo === "procedimento" || ent.status_registro !== "ativo") continue;
      adicionar(chaveNoDoGrafo(ent.tipo, ent.nome_normalizado), ent);
      for (const sin of ent.sinonimos_normalizados || []) adicionar(chaveNoDoGrafo(ent.tipo, sin), ent);
    }
  }
  return porChave;
}

/** Procura a ponta do catálogo a partir da chave canônica que a análise transversal usa. */
export function refDaChaveDoGrafo(
  busca: Map<string, EntidadeCatalogo[]>,
  chave: string,
  tipoSugerido: KnowledgeEntityType,
  popiIds: string[],
  procedimentos: Map<string, { titulo: string }>
): RefEntidade | null {
  if (tipoSugerido === "procedimento" || chave.startsWith("ent_procedimento_")) {
    for (const popiId of popiIds) {
      if (chaveNoDoProcedimento(popiId) === chave) {
        return { tipo: "procedimento", id: popiId, nome: (procedimentos.get(popiId)?.titulo || popiId).slice(0, 256) };
      }
    }
    return null;
  }
  const candidatas = (busca.get(chave) || []).filter((e) => e.tipo === tipoSugerido);
  const lista = candidatas.length > 0 ? candidatas : busca.get(chave) || [];
  if (lista.length === 0) return null;
  const conjunto = new Set(popiIds);
  const escolhida = lista.find((e) => (e.popi_ids || []).some((id) => conjunto.has(id))) || lista[0];
  return { tipo: escolhida.tipo, id: escolhida.id, nome: escolhida.nome.slice(0, 256) };
}

export interface ContextoCruzada {
  busca: Map<string, EntidadeCatalogo[]>;
  indice: IndiceCatalogo;
  procedimentos: Map<string, { titulo: string }>;
  secretariaDoPopi: (popiId: string) => string | undefined;
}

/** Converte uma relação da análise transversal (formato antigo `kg_cross_relations`) em relação do catálogo. */
export function relacaoDeCruzada(
  cruzada: KgCrossRelationDoc,
  base: ContextoCruzada,
  ctx: ContextoRelacao
): RelacaoCatalogo | null {
  const popiIds = cruzada.source_popi_ids || [];
  const de = refDaChaveDoGrafo(base.busca, cruzada.source_canonical_key, cruzada.source_type, popiIds, base.procedimentos);
  const para = refDaChaveDoGrafo(base.busca, cruzada.target_canonical_key, cruzada.target_type, popiIds, base.procedimentos);
  if (!de || !para) return null;
  const criada = criarRelacao(
    {
      de,
      para,
      tipoRelacao: cruzada.relation_type,
      natureza: cruzada.origin_kind === "documented" ? "documentada" : "inferida",
      descricao: cruzada.description,
      justificativa: cruzada.justification,
      confianca: cruzada.confidence,
      evidencias: cruzada.evidences || [],
      entrePopis: true,
      popiIds,
      secretariaIds: cruzada.secretaria_ids || [],
      popiOrigem: null,
    },
    ctx
  );
  if (!criada) return null;
  return restringirEscopo(criada, base.indice, base.secretariaDoPopi);
}

// --- Validação --------------------------------------------------------------------------------

/** Mesmo critério das regras: admin da organização, ou membro de uma das secretarias da relação. */
export function podeValidarRelacao(
  perfil: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined,
  rel: Pick<RelacaoCatalogo, "secretaria_ids">
): boolean {
  if (podeAdministrarCatalogo(perfil, membro)) return true;
  if (!membro || !membro.active) return false;
  return (rel.secretaria_ids || []).some((id) => (membro.secretaria_ids || []).includes(id));
}

export function camposDeValidacaoDaRelacao(
  acao: AcaoValidacao,
  quem: { uid: string; nome: string },
  agoraIso: string,
  observacao?: string | null
): Record<string, unknown> {
  return {
    validacao: montarValidacao(acao, quem, agoraIso, observacao),
    atualizado_em: agoraIso,
    atualizado_por: quem.uid,
  };
}
