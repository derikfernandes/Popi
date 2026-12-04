/** Tipos de diagnóstico arquitetural (núcleo agnóstico). */

import type {
  EvidenceClassification,
  TechnicalEvidence,
  ValidationStatus,
} from "./metadata.types.js";

/** Códigos estáveis dos 13 detectores (§3.7). */
export type DiagnosticDetectorCode =
  | "TS_VS_DB_ABSENT" // campo no código sem ocorrência no banco
  | "DB_WITHOUT_CODE_USAGE" // campo no banco sem uso no código
  | "INCONSISTENT_DOC_TYPES" // tipos inconsistentes entre documentos
  | "HOMONYM_FIELDS" // nomes iguais, significados/tipos diferentes
  | "SYNONYM_FIELDS" // nomes diferentes, significado semelhante
  | "ORPHAN_REFERENCE" // referências órfãs amostrais
  | "DUPLICATE_ENTITY" // duplicidades de entidades
  | "UNDOCUMENTED_FIELD" // campos sem documentação
  | "TS_DOC_MISMATCH" // inconsistência interface TS vs documentos
  | "NOMENCLATURE_INCONSISTENCY" // inconsistências de nomenclatura
  | "CIRCULAR_DEPENDENCY" // dependências circulares
  | "MISSING_TENANT_ISOLATION" // ausência de chave de isolamento
  | "SENSITIVE_EXPOSURE_RISK"; // risco de exposição de dados sensíveis

export type DiagnosticSeverity = "critical" | "high" | "medium" | "low" | "info";

export type DiagnosticCategory =
  | "consistency"
  | "coverage"
  | "naming"
  | "security"
  | "isolation"
  | "lineage"
  | "documentation"
  | "structure";

export interface ManualIssueReview {
  validation_status: ValidationStatus;
  technical_notes?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
}

export interface DaIssueDoc {
  id: string;
  detector_code: DiagnosticDetectorCode;
  category: DiagnosticCategory;
  severity: DiagnosticSeverity;
  title: string;
  description: string;
  recommendation: string;
  potential_impacts: string[];
  affected_entity_ids: string[];
  affected_field_ids: string[];
  confidence: number;
  evidence_status: EvidenceClassification;
  evidences: TechnicalEvidence[];
  /** Cobertura amostral quando o achado depende de amostra do banco. */
  sample_caveat: string | null;
  /** Marca se a desnormalização conhecida torna o achado informativo (não erro). */
  intentional_denormalization: boolean;
  discovered_at: string;
  last_verified_at: string;
  ai_suggested: {
    enriched_description?: string;
    suggested_glossary_terms?: string[];
    confidence?: number;
    suggested_at?: string;
  } | null;
  manual: ManualIssueReview;
}

export interface DiagnosticRunSummary {
  detector_code: DiagnosticDetectorCode;
  issues_found: number;
}
