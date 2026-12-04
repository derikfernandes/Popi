/** Tipos de linhagem, uso no código e análise de impacto (núcleo agnóstico). */

import type {
  EvidenceClassification,
  TechnicalEvidence,
} from "./metadata.types.js";

/** Operações granulares registradas em `da_usage`. */
export type UsageOperation =
  | "read"
  | "create"
  | "update"
  | "delete"
  | "query"
  | "validate"
  | "transform"
  | "render"
  | "fetch_api"
  | "authorize"
  | "unknown";

/** Estágios do ciclo de vida da informação (§3.6). */
export type LineageStage =
  | "input"
  | "ui"
  | "service"
  | "api"
  | "persistence"
  | "derivation"
  | "consumer";

export type ImpactChangeKind =
  | "alter_field"
  | "delete_field"
  | "alter_collection"
  | "delete_collection"
  | "alter_api"
  | "alter_type";

export type ImpactSeverity = "critical" | "high" | "medium" | "low" | "info";

/** Ocorrência granular de CRUD/leitura/validação/consumo no código. */
export interface DaUsageDoc {
  id: string;
  subject_id: string;
  subject_kind: "entity" | "field";
  operation: UsageOperation;
  file_path: string;
  function_name: string | null;
  symbol_name: string | null;
  line: number | null;
  api_route: string | null;
  collection_path: string | null;
  field_path: string | null;
  evidence_status: EvidenceClassification;
  evidences: TechnicalEvidence[];
  first_seen_at: string;
  last_verified_at: string;
}

/**
 * Cadeia consolidada origem → destino (ponta a ponta ou hop consolidado).
 * Persistida em `da_dependencies`.
 */
export interface DaDependencyDoc {
  id: string;
  origin_id: string;
  target_id: string;
  origin_stage: LineageStage;
  target_stage: LineageStage;
  depth: number;
  path_node_ids: string[];
  relation_summary: string;
  confidence: number;
  evidence_status: EvidenceClassification;
  evidences: TechnicalEvidence[];
  first_seen_at: string;
  last_verified_at: string;
}

export interface LineageGraphNode {
  id: string;
  label: string;
  kind: string;
  stage: LineageStage;
  evidence_status: EvidenceClassification;
  collection_path: string | null;
  code_path: string | null;
}

export interface LineageGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  depth: number;
  confidence: number;
  dashed: boolean;
}

export interface LineageGraph {
  focusId: string;
  nodes: LineageGraphNode[];
  edges: LineageGraphEdge[];
  upstreamIds: string[];
  downstreamIds: string[];
}

export interface ImpactItem {
  id: string;
  label: string;
  kind: string;
  severity: ImpactSeverity;
  hop: number;
  reason: string;
  evidence_status: EvidenceClassification;
  file_path?: string | null;
}

export interface ImpactAnalysisResult {
  subjectId: string;
  subjectLabel: string;
  changeKind: ImpactChangeKind;
  direct: ImpactItem[];
  indirect: ImpactItem[];
  usageCount: number;
  dependencyCount: number;
  severityCounts: Record<ImpactSeverity, number>;
}
