import {
  KNOWLEDGE_ENTITY_TYPES,
  type KnowledgeEntityType,
  type PopiIntelligenceDoc,
} from "../types/intelligence.js";
import {
  VERSAO_SCHEMA_CATALOGO,
  type AcaoValidacao,
  type CatalogoPorTipo,
  type EntidadeCatalogo,
  type ValidacaoEntidade,
} from "../types/catalogo.js";
import { isGlobalAdmin, isOrgAdmin } from "../permissions.js";
import type { MembroOrganizacao, UserProfile } from "../types.js";
import { effectiveOrganizacaoId } from "./orgIsolation.js";
import {
  normalizeEntityStem,
  normalizePlainText,
  toFirestoreSafeSlug,
} from "./entityNormalization.js";

/** Risco, controle e dado só aparecem para as secretarias onde são citados (e para o admin). */
export const TIPOS_CATALOGO_RESTRITOS: readonly KnowledgeEntityType[] = ["risco", "controle", "dado"];

/** Mesmo nome em secretarias diferentes vira entidade separada (id com sufixo da secretaria). */
export const TIPOS_CATALOGO_COM_SUFIXO_SECRETARIA: readonly KnowledgeEntityType[] = [
  "setor",
  "cargo",
  "risco",
  "controle",
  "dado",
];

const MAX_POPIS_POR_ENTIDADE = 2000;
const MAX_SINONIMOS = 100;
const MAX_DEFINICAO = 1000;
const MAX_NOME = 256;
export const MAX_OBSERVACAO_VALIDACAO = 500;

export function tipoCatalogoRestrito(tipo: KnowledgeEntityType): boolean {
  return TIPOS_CATALOGO_RESTRITOS.includes(tipo);
}

export function tipoCatalogoTemSufixoSecretaria(tipo: KnowledgeEntityType): boolean {
  return TIPOS_CATALOGO_COM_SUFIXO_SECRETARIA.includes(tipo);
}

export function emptyCatalogoPorTipo(): CatalogoPorTipo {
  const out = {} as CatalogoPorTipo;
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) out[tipo] = [];
  return out;
}

/**
 * Id do documento no catálogo. É o nome normalizado e nunca muda depois de criado.
 * Procedimento usa o id do próprio POPI.
 */
export function idEntidadeCatalogo(
  tipo: KnowledgeEntityType,
  nome: string,
  secretariaId: string,
  popiId?: string
): string {
  if (tipo === "procedimento") return popiId || toFirestoreSafeSlug(nome);
  const base = normalizeEntityStem(nome, tipo);
  if (!tipoCatalogoTemSufixoSecretaria(tipo)) return base;
  return `${base}--${toFirestoreSafeSlug(secretariaId || "sem-secretaria", 40)}`;
}

/** Uma entidade encontrada na análise de um POPI, pronta para entrar no catálogo. */
export interface EntradaCatalogo {
  tipo: KnowledgeEntityType;
  id: string;
  nome: string;
  nomeNormalizado: string;
  /** Descrição sugerida pela IA (vira definição pendente). */
  definicao: string;
  popiId: string;
  secretariaId: string;
  /** Como aparece no procedimento, quando o nome usado é o do catálogo (vira sinônimo). */
  nomeNoTexto?: string;
  /** Parecida com algo que já existe: criada como pendente com aviso, sem fundir. */
  possivelDuplicataDe?: { tipo: KnowledgeEntityType; id: string; nome: string; motivo: string };
  /** Só para procedimento. */
  popi?: {
    titulo: string;
    numeroRelatorio: string;
    departamento: string;
    status: string;
    resumo: string;
    analisadoEm: string;
    hashConteudo: string;
    atualizadoEm: string;
  };
}

/**
 * Para onde vai uma entidade extraída pela IA: a do catálogo (quando a IA reaproveitou uma)
 * ou a calculada pelo nome. Procedimento extraído é ignorado: o procedimento é o próprio POPI.
 */
export function alvoDaEntidadeExtraida(
  intel: Pick<PopiIntelligenceDoc, "secretaria_id">,
  ent: PopiIntelligenceDoc["entities"][number]
): { tipo: KnowledgeEntityType; id: string; nome: string; refValida: boolean } | null {
  if (!KNOWLEDGE_ENTITY_TYPES.includes(ent.entity_type)) return null;
  if (ent.entity_type === "procedimento") return null;
  const nome = String(ent.name || "").trim().slice(0, MAX_NOME);
  if (!nome) return null;
  const ref = ent.catalogo_ref;
  const refValida = Boolean(
    ref && KNOWLEDGE_ENTITY_TYPES.includes(ref.tipo) && ref.tipo !== "procedimento" && typeof ref.id === "string" && ref.id
  );
  const tipo = refValida ? ref!.tipo : ent.entity_type;
  const id = refValida ? ref!.id : idEntidadeCatalogo(ent.entity_type, nome, intel.secretaria_id);
  return { tipo, id, nome, refValida };
}

/**
 * Entidades de um POPI analisado: o próprio POPI (procedimento) e as entidades extraídas.
 * Entidades do tipo procedimento extraídas pela IA são ignoradas, pois o procedimento é o POPI.
 */
export function entradasDoPopi(intel: PopiIntelligenceDoc): EntradaCatalogo[] {
  const resultado = new Map<string, EntradaCatalogo>();

  const idProcedimento = idEntidadeCatalogo("procedimento", intel.popi_title, intel.secretaria_id, intel.popi_id);
  resultado.set(`procedimento:${idProcedimento}`, {
    tipo: "procedimento",
    id: idProcedimento,
    nome: intel.popi_title.slice(0, MAX_NOME) || intel.report_number,
    nomeNormalizado: idProcedimento,
    definicao: "",
    popiId: intel.popi_id,
    secretariaId: intel.secretaria_id,
    popi: {
      titulo: intel.popi_title,
      numeroRelatorio: intel.report_number,
      departamento: intel.department,
      status: intel.popi_status,
      resumo: (intel.summary_digest || "").slice(0, MAX_DEFINICAO),
      analisadoEm: intel.analyzed_at,
      hashConteudo: intel.source_hash,
      atualizadoEm: intel.popi_updated_at,
    },
  });

  for (const ent of intel.entities || []) {
    const alvo = alvoDaEntidadeExtraida(intel, ent);
    if (!alvo) continue;
    const { tipo, id, nome, refValida } = alvo;
    const chave = `${tipo}:${id}`;
    if (resultado.has(chave)) continue;
    const noTexto = String(ent.nome_no_texto || "").trim().slice(0, MAX_NOME);
    const dup = ent.possivel_duplicata_de;
    resultado.set(chave, {
      tipo,
      id,
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: String(ent.description || "").trim().slice(0, MAX_DEFINICAO),
      popiId: intel.popi_id,
      secretariaId: intel.secretaria_id,
      ...(noTexto ? { nomeNoTexto: noTexto } : {}),
      ...(!refValida && dup && dup.id && dup.nome
        ? {
            possivelDuplicataDe: {
              tipo: dup.tipo,
              id: String(dup.id).slice(0, 120),
              nome: String(dup.nome).slice(0, MAX_NOME),
              motivo: String(dup.motivo || "").slice(0, 300),
            },
          }
        : {}),
    });
  }

  return [...resultado.values()];
}

export interface ContextoCatalogo {
  organizacaoId: string;
  uid: string;
  agoraIso: string;
  /** Quem escreveu a definição inicial. Padrão: IA; a migração marca "migracao". */
  origemDefinicao?: "ia" | "migracao";
}

function validacaoPendente(): ValidacaoEntidade {
  return {
    status: "pendente",
    validado_por_uid: null,
    validado_por_nome: null,
    validado_em: null,
    observacao: null,
    origem: null,
  };
}

/** POPI aprovado já conta como procedimento validado; os demais status ficam pendentes. */
export function validacaoDoProcedimento(statusPopi: string, atualizadoEmPopi: string): ValidacaoEntidade {
  if (statusPopi === "aprovado") {
    return {
      status: "validada",
      validado_por_uid: null,
      validado_por_nome: null,
      validado_em: atualizadoEmPopi || null,
      observacao: null,
      origem: "aprovacao_popi",
    };
  }
  return validacaoPendente();
}

function camposDoProcedimento(entrada: EntradaCatalogo) {
  const popi = entrada.popi!;
  return {
    popi_id: entrada.popiId,
    numero_relatorio: popi.numeroRelatorio,
    titulo: popi.titulo,
    departamento: popi.departamento,
    status_popi: popi.status,
    resumo: popi.resumo,
    analisado_em: popi.analisadoEm,
    hash_conteudo: popi.hashConteudo,
  };
}

export function criarEntidadeCatalogo(entrada: EntradaCatalogo, ctx: ContextoCatalogo): EntidadeCatalogo {
  const base: EntidadeCatalogo = {
    id: entrada.id,
    organizacao_id: ctx.organizacaoId,
    tipo: entrada.tipo,
    nome: entrada.nome,
    nome_normalizado: entrada.nomeNormalizado,
    sinonimos: [],
    sinonimos_normalizados: [],
    definicao: entrada.definicao,
    definicao_origem: entrada.definicao ? ctx.origemDefinicao || "ia" : null,
    validacao: validacaoPendente(),
    status_registro: "ativo",
    mesclado_em: null,
    possivel_duplicata_de: entrada.possivelDuplicataDe
      ? {
          id: entrada.possivelDuplicataDe.id,
          tipo: entrada.possivelDuplicataDe.tipo,
          nome: entrada.possivelDuplicataDe.nome,
          motivo: entrada.possivelDuplicataDe.motivo,
        }
      : null,
    popi_ids: [entrada.popiId],
    total_popis: 1,
    secretaria_ids: [entrada.secretariaId],
    origem: { popi_id: entrada.popiId, criado_por: "ia" },
    criado_em: ctx.agoraIso,
    atualizado_em: ctx.agoraIso,
    atualizado_por: ctx.uid,
    ultimo_uso_em: ctx.agoraIso,
    versao_schema: VERSAO_SCHEMA_CATALOGO,
  };
  if (entrada.tipo === "procedimento" && entrada.popi) {
    return {
      ...base,
      ...camposDoProcedimento(entrada),
      definicao: "",
      definicao_origem: null,
      validacao: validacaoDoProcedimento(entrada.popi.status, entrada.popi.atualizadoEm),
    };
  }
  return base;
}

function uniao(a: string[], b: string, limite: number): string[] {
  return a.includes(b) ? a : [...a, b].slice(0, limite);
}

export type PlanoCatalogo =
  | { acao: "criar"; dados: EntidadeCatalogo }
  | { acao: "atualizar"; campos: Record<string, unknown> }
  | { acao: "nada" };

/**
 * Decide o que gravar para uma entidade já existente. Reanalisar um POPI nunca muda
 * nome, definição, tipo ou validação (exceto o procedimento, que acompanha o POPI);
 * só soma POPI, secretaria e sinônimos.
 */
export function planejarGravacaoCatalogo(
  existente: EntidadeCatalogo | null,
  entrada: EntradaCatalogo,
  ctx: ContextoCatalogo
): PlanoCatalogo {
  if (!existente) return { acao: "criar", dados: criarEntidadeCatalogo(entrada, ctx) };

  const campos: Record<string, unknown> = {};

  if (entrada.tipo === "procedimento" && entrada.popi) {
    const espelho = camposDoProcedimento(entrada);
    const validacao = validacaoDoProcedimento(entrada.popi.status, entrada.popi.atualizadoEm);
    if (existente.titulo !== espelho.titulo) {
      campos.titulo = espelho.titulo;
      campos.nome = entrada.nome;
      campos.nome_normalizado = entrada.nomeNormalizado;
    }
    if (existente.numero_relatorio !== espelho.numero_relatorio) campos.numero_relatorio = espelho.numero_relatorio;
    if (existente.departamento !== espelho.departamento) campos.departamento = espelho.departamento;
    if (existente.status_popi !== espelho.status_popi) campos.status_popi = espelho.status_popi;
    if (existente.resumo !== espelho.resumo) campos.resumo = espelho.resumo;
    if (existente.analisado_em !== espelho.analisado_em) campos.analisado_em = espelho.analisado_em;
    if (existente.hash_conteudo !== espelho.hash_conteudo) campos.hash_conteudo = espelho.hash_conteudo;
    if (existente.validacao?.status !== validacao.status) campos.validacao = validacao;
  } else {
    const variante = entrada.nomeNoTexto || entrada.nome;
    const sinonimoNorm = normalizeEntityStem(variante, entrada.tipo);
    const jaConhecido =
      normalizePlainText(variante) === normalizePlainText(existente.nome) ||
      (existente.sinonimos || []).some((s) => normalizePlainText(s) === normalizePlainText(variante));
    if (
      !jaConhecido &&
      (existente.sinonimos || []).length < MAX_SINONIMOS
    ) {
      campos.sinonimos = [...(existente.sinonimos || []), variante];
      campos.sinonimos_normalizados = uniao(existente.sinonimos_normalizados || [], sinonimoNorm, MAX_SINONIMOS);
    }
  }

  const popis = uniao(existente.popi_ids || [], entrada.popiId, MAX_POPIS_POR_ENTIDADE);
  const secretarias = uniao(existente.secretaria_ids || [], entrada.secretariaId, 50);
  const novoPopi = popis.length !== (existente.popi_ids || []).length;
  if (novoPopi) {
    campos.popi_ids = popis;
    campos.total_popis = popis.length;
  }
  if (entrada.tipo !== "procedimento" && secretarias.length !== (existente.secretaria_ids || []).length) {
    campos.secretaria_ids = secretarias;
  }

  if (Object.keys(campos).length === 0) return { acao: "nada" };

  campos.ultimo_uso_em = ctx.agoraIso;
  campos.atualizado_em = ctx.agoraIso;
  campos.atualizado_por = ctx.uid;
  return { acao: "atualizar", campos };
}

export function agruparCatalogoPorTipo(entidades: EntidadeCatalogo[]): CatalogoPorTipo {
  const out = emptyCatalogoPorTipo();
  for (const ent of entidades) {
    if (out[ent.tipo]) out[ent.tipo].push(ent);
  }
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    out[tipo].sort((a, b) => b.total_popis - a.total_popis || a.nome.localeCompare(b.nome, "pt-BR"));
  }
  return out;
}

export function contarPendentes(entidades: EntidadeCatalogo[]): number {
  return entidades.filter((e) => e.status_registro === "ativo" && e.validacao?.status === "pendente").length;
}

export interface RelatorioMigracaoCatalogo {
  organizacoes: Record<
    string,
    {
      popisLidos: number;
      entidades: number;
      porTipo: Record<string, number>;
      pendentes: number;
      validadas: number;
    }
  >;
  totalPopis: number;
  totalEntidades: number;
}

function aplicarPlano(existente: EntidadeCatalogo, campos: Record<string, unknown>): EntidadeCatalogo {
  return { ...existente, ...campos } as EntidadeCatalogo;
}

/**
 * Ensaio da migração: monta, só em memória, o catálogo que sairia das análises atuais.
 * Cada organização é processada separada; documento sem organização é da Prefeitura de SJC.
 */
export function planejarMigracaoCatalogo(
  analises: PopiIntelligenceDoc[],
  agoraIso: string
): { catalogoPorOrganizacao: Record<string, EntidadeCatalogo[]>; relatorio: RelatorioMigracaoCatalogo } {
  const mapas = new Map<string, Map<string, EntidadeCatalogo>>();
  const popisPorOrg = new Map<string, number>();
  const ordenadas = [...analises].sort((a, b) => a.popi_id.localeCompare(b.popi_id));

  for (const intel of ordenadas) {
    const orgId = effectiveOrganizacaoId(intel.organizacao_id);
    popisPorOrg.set(orgId, (popisPorOrg.get(orgId) || 0) + 1);
    const mapa = mapas.get(orgId) || new Map<string, EntidadeCatalogo>();
    mapas.set(orgId, mapa);
    const ctx: ContextoCatalogo = { organizacaoId: orgId, uid: "migracao", agoraIso, origemDefinicao: "migracao" };
    for (const entrada of entradasDoPopi({ ...intel, organizacao_id: orgId })) {
      const chave = `${entrada.tipo}:${entrada.id}`;
      const plano = planejarGravacaoCatalogo(mapa.get(chave) || null, entrada, ctx);
      if (plano.acao === "criar") mapa.set(chave, plano.dados);
      else if (plano.acao === "atualizar") mapa.set(chave, aplicarPlano(mapa.get(chave)!, plano.campos));
    }
  }

  const catalogoPorOrganizacao: Record<string, EntidadeCatalogo[]> = {};
  const relatorio: RelatorioMigracaoCatalogo = { organizacoes: {}, totalPopis: 0, totalEntidades: 0 };
  for (const [orgId, mapa] of mapas) {
    const lista = [...mapa.values()];
    catalogoPorOrganizacao[orgId] = lista;
    const porTipo: Record<string, number> = {};
    for (const ent of lista) porTipo[ent.tipo] = (porTipo[ent.tipo] || 0) + 1;
    relatorio.organizacoes[orgId] = {
      popisLidos: popisPorOrg.get(orgId) || 0,
      entidades: lista.length,
      porTipo,
      pendentes: contarPendentes(lista),
      validadas: lista.filter((e) => e.validacao.status === "validada").length,
    };
    relatorio.totalPopis += popisPorOrg.get(orgId) || 0;
    relatorio.totalEntidades += lista.length;
  }
  return { catalogoPorOrganizacao, relatorio };
}

// --- Validação ---------------------------------------------------------------------------

export function podeAdministrarCatalogo(
  perfil: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined
): boolean {
  return isGlobalAdmin(perfil) || isOrgAdmin(membro);
}

/**
 * Admin da organização valida qualquer entidade; usuário comum valida as que aparecem em
 * POPIs das secretarias dele. Procedimento não se valida à mão (acompanha o POPI aprovado).
 */
export function podeValidarEntidadeCatalogo(
  perfil: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined,
  entidade: EntidadeCatalogo
): boolean {
  if (entidade.tipo === "procedimento") return false;
  if (entidade.status_registro !== "ativo") return false;
  if (podeAdministrarCatalogo(perfil, membro)) return true;
  if (!membro || !membro.active) return false;
  return (entidade.secretaria_ids || []).some((id) => (membro.secretaria_ids || []).includes(id));
}

export function montarValidacao(
  acao: AcaoValidacao,
  quem: { uid: string; nome: string },
  agoraIso: string,
  observacao?: string | null
): ValidacaoEntidade {
  if (acao === "pendente") {
    return { status: "pendente", validado_por_uid: null, validado_por_nome: null, validado_em: null, observacao: null, origem: null };
  }
  const texto = (observacao || "").trim().slice(0, MAX_OBSERVACAO_VALIDACAO);
  return {
    status: acao === "validar" ? "validada" : "rejeitada",
    validado_por_uid: quem.uid,
    validado_por_nome: (quem.nome || "").slice(0, MAX_NOME) || null,
    validado_em: agoraIso,
    observacao: texto || null,
    origem: "humano",
  };
}

/**
 * Editar a definição de uma entidade validada volta o status para "a validar",
 * a menos que a pessoa use "Salvar e validar".
 */
export function planejarEdicaoDefinicao(
  entidade: EntidadeCatalogo,
  novaDefinicao: string,
  validarJunto: boolean,
  quem: { uid: string; nome: string },
  agoraIso: string
): Record<string, unknown> {
  const campos: Record<string, unknown> = {
    definicao: novaDefinicao.trim().slice(0, MAX_DEFINICAO),
    definicao_origem: "humano",
    atualizado_em: agoraIso,
    atualizado_por: quem.uid,
  };
  if (validarJunto) campos.validacao = montarValidacao("validar", quem, agoraIso);
  else if (entidade.validacao?.status === "validada") campos.validacao = montarValidacao("pendente", quem, agoraIso);
  return campos;
}

/** Tipos para onde o admin pode mover a entidade (procedimento é sempre o próprio POPI). */
export function tiposDeDestinoDaReclassificacao(entidade: EntidadeCatalogo): KnowledgeEntityType[] {
  if (entidade.tipo === "procedimento") return [];
  return KNOWLEDGE_ENTITY_TYPES.filter((t) => t !== "procedimento" && t !== entidade.tipo);
}

export type PlanoReclassificacao =
  | {
      ok: true;
      novoTipo: KnowledgeEntityType;
      nova: EntidadeCatalogo;
      camposDaAntiga: Record<string, unknown>;
    }
  | { ok: false; motivo: string };

/**
 * Admin muda o tipo: a entidade ganha um documento na coleção do novo tipo (a validar de novo,
 * porque o tipo mudou) e a antiga fica arquivada apontando para a nova, para a IA não recriá-la.
 */
export function planejarReclassificacao(
  entidade: EntidadeCatalogo,
  novoTipo: KnowledgeEntityType,
  uid: string,
  agoraIso: string
): PlanoReclassificacao {
  if (!tiposDeDestinoDaReclassificacao(entidade).includes(novoTipo)) {
    return { ok: false, motivo: "Este tipo não pode ser usado para mover esta entidade." };
  }
  if (entidade.status_registro !== "ativo") {
    return { ok: false, motivo: "Só entidades ativas podem mudar de tipo." };
  }
  const secretarias = entidade.secretaria_ids || [];
  if (tipoCatalogoTemSufixoSecretaria(novoTipo) && secretarias.length !== 1) {
    return {
      ok: false,
      motivo: "Esta entidade aparece em mais de uma secretaria. Este tipo é separado por secretaria, então ela não pode ser movida para ele.",
    };
  }
  const novoId = idEntidadeCatalogo(novoTipo, entidade.nome, secretarias[0] || "");
  const sinonimosNormalizados = Array.from(
    new Set((entidade.sinonimos || []).map((s) => normalizeEntityStem(s, novoTipo)))
  ).slice(0, MAX_SINONIMOS);
  const nova: EntidadeCatalogo = {
    ...entidade,
    id: novoId,
    tipo: novoTipo,
    nome_normalizado: normalizeEntityStem(entidade.nome, novoTipo),
    sinonimos_normalizados: sinonimosNormalizados,
    validacao: montarValidacao("pendente", { uid, nome: "" }, agoraIso),
    status_registro: "ativo",
    reclassificado_para: null,
    reclassificado_de: { tipo: entidade.tipo, id: entidade.id },
    atualizado_em: agoraIso,
    atualizado_por: uid,
  };
  return {
    ok: true,
    novoTipo,
    nova,
    camposDaAntiga: {
      status_registro: "arquivado",
      reclassificado_para: { tipo: novoTipo, id: novoId },
      atualizado_em: agoraIso,
      atualizado_por: uid,
    },
  };
}

/** Procura no catálogo a entidade que um nó do grafo representa. */
export function buscarEntidadeDoNo(
  catalogo: CatalogoPorTipo,
  no: { entity_type: KnowledgeEntityType; name: string; aliases?: string[]; popi_id?: string | null; secretaria_ids?: string[] }
): EntidadeCatalogo | null {
  const lista = catalogo[no.entity_type] || [];
  if (no.entity_type === "procedimento") {
    return lista.find((e) => e.id === no.popi_id) || null;
  }
  const chaves = new Set(
    [no.name, ...(no.aliases || [])].map((n) => normalizeEntityStem(n, no.entity_type))
  );
  const candidatas = lista.filter(
    (e) =>
      e.status_registro === "ativo" &&
      (chaves.has(e.nome_normalizado) || (e.sinonimos_normalizados || []).some((s) => chaves.has(s)))
  );
  if (candidatas.length <= 1) return candidatas[0] || null;
  const secs = no.secretaria_ids || [];
  return candidatas.find((e) => e.secretaria_ids.some((s) => secs.includes(s))) || candidatas[0];
}

export function pendentesPorTipo(catalogo: CatalogoPorTipo): Partial<Record<KnowledgeEntityType, number>> {
  const out: Partial<Record<KnowledgeEntityType, number>> = {};
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    const n = contarPendentes(catalogo[tipo] || []);
    if (n > 0) out[tipo] = n;
  }
  return out;
}

/**
 * Entre os nós que o painel do grafo já conta em cada categoria, quantos ainda estão
 * "a validar" no Catálogo. Nó sem entidade no catálogo não entra nesta conta.
 */
export function pendentesDosNosPorTipo(
  nos: readonly {
    entity_type: KnowledgeEntityType;
    name: string;
    aliases?: string[];
    popi_id?: string | null;
    secretaria_ids?: string[];
  }[],
  catalogo: CatalogoPorTipo
): Partial<Record<KnowledgeEntityType, number>> {
  const out: Partial<Record<KnowledgeEntityType, number>> = {};
  for (const no of nos) {
    const ent = buscarEntidadeDoNo(catalogo, no);
    if (!ent || ent.status_registro !== "ativo" || ent.validacao?.status !== "pendente") continue;
    out[no.entity_type] = (out[no.entity_type] || 0) + 1;
  }
  return out;
}

/**
 * Se a entidade foi movida de tipo ou fundida em outra, a IA passa a registrar o uso no novo
 * lugar e não recria a antiga (o nome dela já virou sinônimo de quem ficou).
 */
export function redirecionarEntradaReclassificada(
  existente: EntidadeCatalogo,
  entrada: EntradaCatalogo
): EntradaCatalogo | null {
  const destino =
    existente.reclassificado_para ||
    (existente.status_registro === "mesclado" ? existente.mesclado_em : null);
  if (!destino) return null;
  return { ...entrada, tipo: destino.tipo, id: destino.id };
}

/** Quantos redirecionamentos seguidos (fusão de quem já tinha sido fundido) a gravação acompanha. */
export const MAX_SALTOS_DE_REDIRECIONAMENTO = 5;
