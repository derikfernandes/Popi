/** Tipos de metadados do catálogo Data Architecture (núcleo agnóstico). */

import type { DaIssueDoc } from "./diagnostics.types.js";
import type { DaDependencyDoc, DaUsageDoc } from "./lineage.types.js";
import type { DaRelationshipDoc } from "./relationships.types.js";

export type EvidenceClassification =
  | "confirmed_code"
  | "observed_db"
  | "inferred_ai"
  | "validated_manual"
  | "unverified";

export type EntityKind =
  | "domain"
  | "collection"
  | "subcollection"
  | "ts_interface"
  | "ts_type"
  | "api_route"
  | "page"
  | "component"
  | "service";

export type StructuralKind =
  | "scalar"
  | "nested_object"
  | "map"
  | "array_of_scalars"
  | "array_of_objects";

export type SensitivityClass =
  | "public"
  | "internal"
  | "personal_pii"
  | "restricted_secret";

export type UsageStatus = "active" | "deprecated" | "planned" | "under_review";

export type SourceAuthority = "official" | "derived" | "legacy_deprecated";

export type ValidationStatus = "unreviewed" | "validated" | "needs_attention";

export type CoverageMode = "complete" | "sampled" | "unknown";

export interface TechnicalEvidence {
  kind: "typescript" | "firestore_rules" | "blueprint" | "db_sample" | "api_route" | "manual";
  path?: string;
  line?: number;
  detail: string;
}

export interface ActorRef {
  uid: string;
  email?: string | null;
  display_name?: string | null;
}

export interface ManualEntityMetadata {
  friendly_name?: string | null;
  functional_description?: string | null;
  business_domain?: string | null;
  usage_status?: UsageStatus | null;
  technical_notes?: string | null;
  validation_status: ValidationStatus;
  updated_by?: string | null;
  updated_by_name?: string | null;
  updated_at?: string | null;
}

export interface ManualFieldMetadata {
  friendly_name?: string | null;
  functional_description?: string | null;
  business_domain?: string | null;
  sensitivity_class?: SensitivityClass | null;
  source_authority?: SourceAuthority | null;
  usage_status?: UsageStatus | null;
  intentional_denormalization?: boolean | null;
  technical_notes?: string | null;
  validation_status: ValidationStatus;
  updated_by?: string | null;
  updated_by_name?: string | null;
  updated_at?: string | null;
}

export interface AiSuggestedMetadata {
  friendly_name?: string;
  functional_description?: string;
  business_domain?: string;
  sensitivity_hint?: SensitivityClass;
  confidence?: number;
  suggested_at?: string;
}

export interface DiscoveredEntityMetadata {
  evidence_status: EvidenceClassification;
  evidences: TechnicalEvidence[];
  total_docs?: number | null;
  sampled_docs?: number | null;
  coverage_pct?: number | null;
  coverage_mode?: CoverageMode | null;
  declared_in_code: boolean;
  observed_in_db: boolean;
  first_seen_at: string;
  last_verified_at: string;
}

export interface DiscoveredFieldMetadata {
  declared_ts_type: string | null;
  declared_nullable: boolean | null;
  declared_optional: boolean | null;
  rules_validation: string | null;
  observed_db_types: Record<string, number>;
  observed_formats: string[];
  sampled_docs_count: number;
  present_in_docs_count: number;
  collection_total_docs: number;
  coverage_pct: number;
  coverage_mode: CoverageMode;
  evidence_status: EvidenceClassification;
  evidences: TechnicalEvidence[];
  first_seen_at: string;
  last_verified_at: string;
}

export interface DaEntityDoc {
  id: string;
  kind: EntityKind;
  name: string;
  collection_path: string | null;
  parent_entity_id: string | null;
  domain_id: string | null;
  code_path: string | null;
  discovered: DiscoveredEntityMetadata;
  ai_suggested: AiSuggestedMetadata | null;
  manual: ManualEntityMetadata;
}

export interface DaFieldDoc {
  id: string;
  entity_id: string;
  collection_path: string;
  field_path: string;
  parent_field_id: string | null;
  structural_kind: StructuralKind;
  discovered: DiscoveredFieldMetadata;
  ai_suggested: AiSuggestedMetadata | null;
  manual: ManualFieldMetadata;
}

export interface DaScanRunDoc {
  id: string;
  mode: "code_only" | "full" | "collection";
  status:
    | "running"
    | "completed"
    | "partial_budget_reached"
    | "failed"
    | "cancelled";
  triggered_by: string;
  triggered_by_email?: string | null;
  started_at: string;
  finished_at?: string | null;
  duration_ms?: number | null;
  reads_consumed: number;
  max_reads: number;
  entities_upserted: number;
  fields_upserted: number;
  relationships_upserted?: number;
  usages_upserted?: number;
  dependencies_upserted?: number;
  issues_upserted?: number;
  target_collections?: string[] | null;
  cursors_by_collection?: Record<string, string> | null;
  coverage_summary?: {
    collections_observed: number;
    collections_empty: number;
    avg_coverage_pct: number;
  } | null;
  errors?: string[] | null;
  code_manifest_sha?: string | null;
  code_manifest_generated_at?: string | null;
}

export interface GlossaryTermDoc {
  id: string;
  term: string;
  definition: string;
  domain_id?: string | null;
  aliases?: string[];
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface CatalogState {
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  /** Relacionamentos arquiteturais (Fase 2). Ausente em snapshots antigos. */
  relationships?: DaRelationshipDoc[];
  /** Usos no código (Fase 3). */
  usages?: DaUsageDoc[];
  /** Cadeias de linhagem (Fase 3). */
  dependencies?: DaDependencyDoc[];
  /** Diagnósticos arquiteturais (Fase 4). */
  issues?: DaIssueDoc[];
  /** Snapshots versionados (Fase 4B). */
  snapshots?: DaSnapshotSummary[];
  scanRuns: DaScanRunDoc[];
  glossary: GlossaryTermDoc[];
  loadedAt: string;
}

/** Snapshot versionado (payload estrutural embutido; chunks se > ~700KB). */
export interface DaSnapshotSummary {
  id: string;
  version: number;
  created_at: string;
  created_by?: string | null;
  created_by_email?: string | null;
  label?: string | null;
  metrics?: Record<string, number> | null;
  /** Diff em relação ao snapshot anterior (quando publicado). */
  diff_from_previous?: Record<string, unknown> | null;
  /** Payload estrutural compacto (sem valores de negócio). */
  payload?: unknown;
  chunked?: boolean;
}

export interface CatalogOverviewMetrics {
  collections: number;
  subcollections: number;
  fields: number;
  entities: number;
  relationships?: number;
  usages?: number;
  dependencies?: number;
  issues?: number;
  open_issues?: number;
  documented_fields_pct: number;
  last_scan_at: string | null;
  last_scan_status: DaScanRunDoc["status"] | null;
  unverified_entities: number;
  observed_only_entities: number;
}
