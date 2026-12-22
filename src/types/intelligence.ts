import type { POPI } from "../types";
import { ENTITY_TYPE_DEFINITIONS } from "../constants/entityTypeDefinitions.js";

export const KNOWLEDGE_ENTITY_TYPES = [
  "procedimento",
  "processo",
  "atividade",
  "setor",
  "cargo",
  "responsabilidade",
  "sistema",
  "documento",
  "legislacao",
  "dado",
  "risco",
  "controle",
  "indicador",
  "entrada_saida",
] as const;

export type KnowledgeEntityType = (typeof KNOWLEDGE_ENTITY_TYPES)[number];

export interface EntityTypeMeta {
  label: string;
  pluralLabel: string;
  color: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  description: string;
}

export const ENTITY_TYPE_META: Record<KnowledgeEntityType, EntityTypeMeta> = {
  procedimento: {
    label: "Procedimento (POPI)",
    pluralLabel: "Procedimentos",
    color: "#2563eb",
    badgeBg: "bg-blue-50",
    badgeText: "text-blue-700",
    badgeBorder: "border-blue-200",
    description: ENTITY_TYPE_DEFINITIONS.procedimento.definicao,
  },
  processo: {
    label: "Processo",
    pluralLabel: "Processos",
    color: "#1d4ed8",
    badgeBg: "bg-indigo-50",
    badgeText: "text-indigo-700",
    badgeBorder: "border-indigo-200",
    description: ENTITY_TYPE_DEFINITIONS.processo.definicao,
  },
  atividade: {
    label: "Atividade",
    pluralLabel: "Atividades",
    color: "#6366f1",
    badgeBg: "bg-violet-50",
    badgeText: "text-violet-700",
    badgeBorder: "border-violet-200",
    description: ENTITY_TYPE_DEFINITIONS.atividade.definicao,
  },
  setor: {
    label: "Setor / Departamento",
    pluralLabel: "Setores e Departamentos",
    color: "#4f46e5",
    badgeBg: "bg-indigo-50",
    badgeText: "text-indigo-800",
    badgeBorder: "border-indigo-200",
    description: ENTITY_TYPE_DEFINITIONS.setor.definicao,
  },
  cargo: {
    label: "Cargo / Função",
    pluralLabel: "Cargos e Funções",
    color: "#7c3aed",
    badgeBg: "bg-purple-50",
    badgeText: "text-purple-700",
    badgeBorder: "border-purple-200",
    description: ENTITY_TYPE_DEFINITIONS.cargo.definicao,
  },
  responsabilidade: {
    label: "Responsabilidade",
    pluralLabel: "Responsabilidades",
    color: "#9333ea",
    badgeBg: "bg-fuchsia-50",
    badgeText: "text-fuchsia-700",
    badgeBorder: "border-fuchsia-200",
    description: ENTITY_TYPE_DEFINITIONS.responsabilidade.definicao,
  },
  sistema: {
    label: "Sistema / Ferramenta",
    pluralLabel: "Sistemas e Ferramentas",
    color: "#0891b2",
    badgeBg: "bg-cyan-50",
    badgeText: "text-cyan-700",
    badgeBorder: "border-cyan-200",
    description: ENTITY_TYPE_DEFINITIONS.sistema.definicao,
  },
  documento: {
    label: "Documento / Registro",
    pluralLabel: "Documentos",
    color: "#475569",
    badgeBg: "bg-slate-100",
    badgeText: "text-slate-700",
    badgeBorder: "border-slate-200",
    description: ENTITY_TYPE_DEFINITIONS.documento.definicao,
  },
  legislacao: {
    label: "Legislação / Norma",
    pluralLabel: "Legislações e Normas",
    color: "#d97706",
    badgeBg: "bg-amber-50",
    badgeText: "text-amber-800",
    badgeBorder: "border-amber-200",
    description: ENTITY_TYPE_DEFINITIONS.legislacao.definicao,
  },
  dado: {
    label: "Dado / Informação",
    pluralLabel: "Dados e Informações",
    color: "#0284c7",
    badgeBg: "bg-sky-50",
    badgeText: "text-sky-700",
    badgeBorder: "border-sky-200",
    description: ENTITY_TYPE_DEFINITIONS.dado.definicao,
  },
  risco: {
    label: "Risco / Gargalo",
    pluralLabel: "Riscos",
    color: "#e11d48",
    badgeBg: "bg-rose-50",
    badgeText: "text-rose-700",
    badgeBorder: "border-rose-200",
    description: ENTITY_TYPE_DEFINITIONS.risco.definicao,
  },
  controle: {
    label: "Controle",
    pluralLabel: "Controles",
    color: "#059669",
    badgeBg: "bg-emerald-50",
    badgeText: "text-emerald-700",
    badgeBorder: "border-emerald-200",
    description: ENTITY_TYPE_DEFINITIONS.controle.definicao,
  },
  indicador: {
    label: "Indicador / Meta",
    pluralLabel: "Indicadores",
    color: "#0d9488",
    badgeBg: "bg-teal-50",
    badgeText: "text-teal-700",
    badgeBorder: "border-teal-200",
    description: ENTITY_TYPE_DEFINITIONS.indicador.definicao,
  },
  entrada_saida: {
    label: "Entrada / Saída",
    pluralLabel: "Entradas e Saídas",
    color: "#ea580c",
    badgeBg: "bg-orange-50",
    badgeText: "text-orange-700",
    badgeBorder: "border-orange-200",
    description: ENTITY_TYPE_DEFINITIONS.entrada_saida.definicao,
  },
};

export const KNOWLEDGE_RELATION_TYPES = [
  "DEPENDE_DE",
  "ANTECEDE",
  "EXECUTA",
  "RESPONSAVEL_POR",
  "UTILIZA",
  "GERA",
  "RECEBE",
  "REGULAMENTA",
  "FISCALIZA",
  "CONTROLA",
  "COMPARTILHA_DADOS_COM",
  "IMPACTA",
  "POSSUI_RISCO",
  "MITIGA_RISCO",
  "POSSIVEL_REDUNDANCIA",
  "POSSIVEL_CONTRADICAO",
  "RELACIONADO_A",
] as const;

export type KnowledgeRelationType = (typeof KNOWLEDGE_RELATION_TYPES)[number];

export interface RelationTypeMeta {
  label: string;
  color: string;
  group: "fluxo" | "organizacional" | "sistemas_dados" | "governanca_risco" | "alerta";
}

export const RELATION_TYPE_META: Record<KnowledgeRelationType, RelationTypeMeta> = {
  DEPENDE_DE: { label: "Depende de", color: "#2563eb", group: "fluxo" },
  ANTECEDE: { label: "Antecede", color: "#3b82f6", group: "fluxo" },
  EXECUTA: { label: "Executa", color: "#6366f1", group: "organizacional" },
  RESPONSAVEL_POR: { label: "Responsável por", color: "#4f46e5", group: "organizacional" },
  UTILIZA: { label: "Utiliza", color: "#0891b2", group: "sistemas_dados" },
  GERA: { label: "Gera", color: "#0d9488", group: "sistemas_dados" },
  RECEBE: { label: "Recebe", color: "#0284c7", group: "sistemas_dados" },
  REGULAMENTA: { label: "Regulamenta", color: "#d97706", group: "governanca_risco" },
  FISCALIZA: { label: "Fiscaliza", color: "#b45309", group: "governanca_risco" },
  CONTROLA: { label: "Controla", color: "#059669", group: "governanca_risco" },
  COMPARTILHA_DADOS_COM: { label: "Compartilha dados com", color: "#06b6d4", group: "sistemas_dados" },
  IMPACTA: { label: "Impacta", color: "#ea580c", group: "fluxo" },
  POSSUI_RISCO: { label: "Possui risco", color: "#e11d48", group: "governanca_risco" },
  MITIGA_RISCO: { label: "Mitiga risco", color: "#10b981", group: "governanca_risco" },
  POSSIVEL_REDUNDANCIA: { label: "Possível redundância", color: "#f59e0b", group: "alerta" },
  POSSIVEL_CONTRADICAO: { label: "Possível contradição", color: "#dc2626", group: "alerta" },
  RELACIONADO_A: { label: "Relacionado a", color: "#64748b", group: "fluxo" },
};

export type RelationOriginKind = "documented" | "inferred";
export type ConfidenceLevel = "alto" | "medio" | "baixo";
export type HumanValidationStatus = "pending" | "validated" | "rejected";

export interface EvidenceItem {
  popi_id: string;
  popi_report_number: string;
  popi_title: string;
  secretaria_id: string;
  secretaria_name: string;
  source_field: string;
  snippet: string;
}

export interface ExtractedPopiEntity {
  local_id: string;
  normalized_key: string;
  name: string;
  entity_type: KnowledgeEntityType;
  subtype?: "entrada" | "saida" | null;
  description: string;
  confidence: number;
  evidences: EvidenceItem[];
  /** Entidade do catálogo da organização que esta entidade reaproveita. */
  catalogo_ref?: { tipo: KnowledgeEntityType; id: string };
  /** Como a entidade aparece no procedimento, quando o nome foi trocado pelo do catálogo. */
  nome_no_texto?: string;
  /** Parece com algo que já existe no catálogo; criada como pendente para revisão, sem fundir. */
  possivel_duplicata_de?: { tipo: KnowledgeEntityType; id: string; nome: string; motivo: string };
}

export interface ExtractedPopiRelation {
  local_id: string;
  source_key: string;
  target_key: string;
  relation_type: KnowledgeRelationType;
  origin_kind: RelationOriginKind;
  description: string;
  justification: string;
  confidence: number;
  evidences: EvidenceItem[];
}

export interface ImprovementSignal {
  id: string;
  title: string;
  category: string;
  description: string;
  snippet: string;
}

export interface PopiIntelligenceDoc {
  popi_id: string;
  secretaria_id: string;
  secretaria_name: string;
  /** Organização do POPI. Opcional até a migração. */
  organizacao_id?: string;
  department: string;
  division: string;
  report_number: string;
  popi_title: string;
  popi_status: POPI["status"];
  source_hash: string;
  popi_updated_at: string;
  popi_version_count: number;
  analyzed_at: string;
  analyzed_by: string;
  model_used: string;
  summary_digest: string;
  embedding?: number[];
  entities: ExtractedPopiEntity[];
  relations: ExtractedPopiRelation[];
  improvement_signals: ImprovementSignal[];
}

/**
 * Formato antigo das equivalências entre entidades. O app não lê nem grava mais esta coleção;
 * o tipo fica só para o script de migração e para ler backups.
 */
export interface KgEntityResolutionDoc {
  id: string;
  canonical_key: string;
  canonical_name: string;
  entity_type: KnowledgeEntityType;
  member_normalized_keys: string[];
  aliases: string[];
  justification: string;
  confidence: number;
  needs_human_review: boolean;
  source_popi_ids: string[];
  secretaria_ids: string[];
  /** Organização. Opcional até a migração. */
  organizacao_id?: string;
  scope_key: string;
  analyzed_at: string;
}

export interface KgCrossRelationDoc {
  id: string;
  source_canonical_key: string;
  source_name: string;
  source_type: KnowledgeEntityType;
  target_canonical_key: string;
  target_name: string;
  target_type: KnowledgeEntityType;
  relation_type: KnowledgeRelationType;
  origin_kind: RelationOriginKind;
  description: string;
  justification: string;
  source_popi_ids: string[];
  secretaria_ids: string[];
  /** Organização. Opcional até a migração. */
  organizacao_id?: string;
  scope_key: string;
  evidences: EvidenceItem[];
  confidence: number;
  confidence_level: ConfidenceLevel;
  analyzed_at: string;
}

export interface KgValidationDoc {
  id: string;
  target_kind: "relation" | "diagnostic";
  target_id: string;
  status: "validated" | "rejected";
  note: string | null;
  source_popi_ids: string[];
  secretaria_ids: string[];
  /** Organização. Opcional até a migração. */
  organizacao_id?: string;
  scope_key: string;
  validated_by: string;
  validated_by_name: string;
  validated_at: string;
}

export type DiagnosticCategory =
  | "duplicidade"
  | "contradicao"
  | "dependencia_excessiva"
  | "concentracao_responsabilidade"
  | "gargalo_recorrente"
  | "ausencia_controle"
  | "risco_compartilhado"
  | "oportunidade_automacao"
  | "oportunidade_integracao"
  | "oportunidade_padronizacao"
  | "lacuna_documental"
  | "impacto_alteracao";

export type DiagnosticSeverity = "alta" | "media" | "baixa";

/** Origem do registro em `kg_diagnostics`. Registros antigos (Fase 1) não possuem o campo. */
export type DiagnosticGeneratedBy = "resolve_and_link" | "diagnostics";

export interface KgDiagnosticDoc {
  id: string;
  category: DiagnosticCategory;
  title: string;
  description: string;
  justification: string;
  probable_impacts: string[];
  recommendations: string[];
  limitations_note: string | null;
  related_entity_keys: string[];
  source_popi_ids: string[];
  secretaria_ids: string[];
  /** Organização. Opcional até a migração. */
  organizacao_id?: string;
  scope_key: string;
  evidences: EvidenceItem[];
  confidence: number;
  confidence_level: ConfidenceLevel;
  analyzed_at: string;
  /** Campos adicionados na Fase 2 (opcionais para manter compatibilidade com a Fase 1). */
  severity?: DiagnosticSeverity;
  origin_kind?: RelationOriginKind;
  generated_by?: DiagnosticGeneratedBy;
  /** Procedimento de foco quando o diagnóstico foi gerado para um único POPI. */
  focus_popi_id?: string | null;
}

export interface KgRunDoc {
  id: string;
  run_type: "single" | "batch" | "transversal" | "diagnostics";
  triggered_by: string;
  triggered_by_name: string;
  secretaria_ids: string[];
  /** Organização. Opcional até a migração. */
  organizacao_id?: string;
  scope_key: string;
  popi_ids: string[];
  entities_count: number;
  relations_count: number;
  status: "completed" | "partial" | "failed";
  started_at: string;
  finished_at: string;
  error_message: string | null;
}

export interface RelatedPopiSummary {
  id: string;
  report_number: string;
  title: string;
  secretaria_id: string;
  secretaria_name: string;
  department: string;
  division: string;
  status: POPI["status"];
}

export interface GraphNode {
  id: string;
  name: string;
  entity_type: KnowledgeEntityType;
  subtype?: "entrada" | "saida" | null;
  description: string;
  aliases: string[];
  /** Se este nó representa diretamente um POPI cadastrado. */
  popi_id: string | null;
  source_popi_ids: string[];
  related_popis: RelatedPopiSummary[];
  secretaria_ids: string[];
  secretaria_names: string[];
  departments: string[];
  evidences: EvidenceItem[];
  confidence: number;
  confidence_level: ConfidenceLevel;
  degree: number;
  shared_across_popis: boolean;
  /** Entidade do catálogo que este nó representa (null enquanto o catálogo não a registrou). */
  catalogo_ref: CatalogoRefLeve | null;
  /**
   * Validação da entidade no catálogo. Rejeitada some do grafo enquanto o filtro
   * de rejeitadas estiver desligado; o nó e as relações continuam no catálogo.
   */
  validation_status?: HumanValidationStatus;
  /** Aviso de possível duplicata no catálogo, ainda sem decisão. */
  needs_human_review: boolean;
  analyzed_at: string;
}

export interface CatalogoRefLeve {
  tipo: KnowledgeEntityType;
  id: string;
}

export interface GraphEdge {
  id: string;
  validation_target_id: string;
  /** Documento da relação no catálogo (organizacoes/{org}/relacao/{id}), quando já existe. */
  relacao_id: string | null;
  source: string;
  target: string;
  source_name: string;
  source_type: KnowledgeEntityType;
  target_name: string;
  target_type: KnowledgeEntityType;
  relation_type: KnowledgeRelationType;
  origin_kind: RelationOriginKind;
  is_cross_popi: boolean;
  description: string;
  justification: string;
  source_popi_ids: string[];
  related_popis: RelatedPopiSummary[];
  secretaria_ids: string[];
  evidences: EvidenceItem[];
  confidence: number;
  confidence_level: ConfidenceLevel;
  validation_status: HumanValidationStatus;
  validated_by_name: string | null;
  validated_at: string | null;
  validation_note: string | null;
  analyzed_at: string;
  /** Curvatura atribuída quando há múltiplas arestas entre o mesmo par de nós. */
  curvature: number;
}

export interface IntelligenceMetrics {
  analyzedProceduresCount: number;
  eligibleProceduresCount: number;
  outdatedProceduresCount: number;
  entitiesCount: number;
  connectionsCount: number;
  documentedConnectionsCount: number;
  inferredConnectionsCount: number;
  relatedSectorsCount: number;
  procedureDependenciesCount: number;
  improvementOpportunitiesCount: number;
}

export interface PopiIndexStatus {
  popi: POPI;
  eligible: boolean;
  eligibilityReason: string | null;
  state: "not_analyzed" | "up_to_date" | "outdated";
  analyzedAt: string | null;
  entitiesCount: number;
  relationsCount: number;
}

export interface AssembledKnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  nodesById: Map<string, GraphNode>;
  edgesById: Map<string, GraphEdge>;
  edgesByNodeId: Map<string, GraphEdge[]>;
  diagnostics: KgDiagnosticDoc[];
  metrics: IntelligenceMetrics;
}

export interface ProjectedSubgraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  searchMatchedNodeIds: Set<string>;
  hopDistances: Map<string, number>;
}

export type PerspectiveId =
  | "geral"
  | "processos"
  | "organizacional"
  | "sistemas"
  | "riscos"
  | "eficiencia";

/** Valor de `tipo` de uma regra de mínimo de ligações que vale para todos os tipos de entidade. */
export const TIPO_TODOS = "todos" as const;

export type TipoDaRegraDeLigacoes = KnowledgeEntityType | typeof TIPO_TODOS;

/** Critério do ranking "Mais conectados" e dos hubs destacados no grafo. */
export type CriterioMaisConectados = "popis" | "ligacoes";

/** "Entidades deste tipo precisam ter pelo menos `minimo` relações ativas." */
export interface RegraMinimoLigacoes {
  tipo: TipoDaRegraDeLigacoes;
  minimo: number;
}

export interface GraphFilterState {
  /** Perspectiva de análise ativa: lente sobre a mesma base de conhecimento. */
  perspective: PerspectiveId;
  searchQuery: string;
  secretariaId: string; // "all" ou ID de secretaria
  department: string; // "all" ou nome do departamento/setor
  entityTypes: Set<KnowledgeEntityType>;
  relationTypes: Set<KnowledgeRelationType>;
  originFilter: "all" | "documented" | "inferred";
  minConfidence: "all" | "medio" | "alto";
  showRejected: boolean;
  /**
   * Regras de mínimo de ligações, uma por tipo de entidade (ou para "todos os tipos"). Entidade só aparece
   * com pelo menos o mínimo de relações ativas (não rejeitadas). Tipo sem regra não é filtrado.
   */
  regrasLigacoes: RegraMinimoLigacoes[];
  /**
   * Entidades ocultas só nesta sessão da análise do grafo. Não altera o Catálogo nem o Firestore.
   * O nó e as ligações dele saem do recorte visível em 2D e 3D.
   */
  hiddenNodeIds: Set<string>;
  /**
   * Critério do ranking e dos hubs: em quantos POPIs a entidade aparece, ou o grau de ligações.
   * Não esconde nós; só muda a ordenação e o destaque.
   */
  criterioMaisConectados: CriterioMaisConectados;
  /**
   * Quando falso (padrão), procedimentos ficam fora do ranking e dos anéis de hub.
   * Continuam visíveis no grafo.
   */
  incluirProcedimentosNoRanking: boolean;
}

export interface DiagnosticContextPopi {
  ref: string;
  popi_id: string;
  report_number: string;
  title: string;
  secretaria_id: string;
  secretaria_name: string;
  department: string;
  summary_digest: string;
  organizacao_id?: string;
}

export interface DiagnosticContextNode {
  ref: string;
  key: string;
  name: string;
  entity_type: KnowledgeEntityType;
  popi_refs: string[];
  degree: number;
  aliases: string[];
}

export interface DiagnosticContextEvidence {
  ref: string;
  popi_ref: string;
  source_field: string;
  snippet: string;
}

/** Indício estrutural calculado de forma determinística sobre o grafo visível. */
export interface DiagnosticSignal {
  ref: string;
  category: DiagnosticCategory;
  kind: string;
  summary: string;
  /** `documented` quando os fatos que sustentam o indício constam expressamente nos POPIs. */
  basis: RelationOriginKind;
  node_refs: string[];
  popi_refs: string[];
  evidence_refs: string[];
  score: number;
}

export interface DiagnosticContext {
  /** Organização única do lote (obrigatória na API). */
  organizacao_id?: string;
  /** Referência do procedimento de foco (equivale a THIS_POPI), ou null para análise geral. */
  focus_popi_ref: string | null;
  popis: DiagnosticContextPopi[];
  nodes: DiagnosticContextNode[];
  evidences: DiagnosticContextEvidence[];
  signals: DiagnosticSignal[];
  coverage: {
    analyzed_popis: number;
    eligible_popis: number;
    entities: number;
    connections: number;
  };
}

export interface DiagnosticView {
  doc: KgDiagnosticDoc;
  severity: DiagnosticSeverity;
  origin_kind: RelationOriginKind;
  validation_status: HumanValidationStatus;
  validated_by_name: string | null;
  validated_at: string | null;
  validation_note: string | null;
  related_popis: RelatedPopiSummary[];
  related_nodes: Array<{ id: string; name: string; entity_type: KnowledgeEntityType }>;
  perspectives: PerspectiveId[];
}
