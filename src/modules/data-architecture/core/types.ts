/**
 * Modelo de dados do módulo Data Architecture (v2).
 *
 * Três camadas independentes:
 * - CodeModel: gerado no build a partir do repositório (TS + firestore.rules + blueprint).
 *   Não depende de nenhuma leitura no Firestore.
 * - CollectionObservation: forma observada no banco (amostra pequena, sem valores).
 * - ManualOverlay: curadoria humana (descrições, classificações, revisões).
 *
 * O Catalog é sempre recalculado em memória a partir dessas camadas.
 */

export const CODE_MODEL_SCHEMA_VERSION = 2;
export const OBSERVATION_SCHEMA_VERSION = 2;

export type StructuralKind = "scalar" | "object" | "map" | "array" | "array_of_objects";

export type FirestoreOp = "read" | "query" | "listen" | "count" | "create" | "set" | "update" | "delete";

export const WRITE_OPS: FirestoreOp[] = ["create", "set", "update", "delete"];
export const READ_OPS: FirestoreOp[] = ["read", "query", "listen", "count"];

export type SymbolKind =
  | "page"
  | "component"
  | "context"
  | "service"
  | "api"
  | "util"
  | "module";

export interface CodeFieldDecl {
  /** Caminho com `.` para objetos e `[]` para itens de array: `passo_a_passo[].atividade`. */
  path: string;
  type: string;
  optional: boolean;
  nullable: boolean;
  kind: StructuralKind;
}

export interface CodeTypeDecl {
  name: string;
  file: string;
  line: number;
  fields: CodeFieldDecl[];
}

export interface CodeOperation {
  /** Caminho canônico da coleção: `popis/*\/inputs`. */
  collection: string;
  op: FirestoreOp;
  doc_id: string | null;
  collection_group: boolean;
  /** Algum segmento do caminho não pôde ser resolvido estaticamente. */
  dynamic: boolean;
  file: string;
  line: number;
  symbol: string | null;
  type_name: string | null;
  where_fields: string[];
  order_fields: string[];
  written_fields: string[];
}

export interface CodeFieldUsage {
  type_name: string;
  field: string;
  access: "read" | "write";
  file: string;
  line: number;
  symbol: string | null;
}

export interface CodeSymbol {
  /** `arquivo#nome` */
  id: string;
  name: string;
  file: string;
  line: number;
  kind: SymbolKind;
}

export interface CodeCall {
  from: string;
  to: string;
}

export interface CodeApiRoute {
  method: string;
  path: string;
  file: string;
  line: number;
  symbol: string;
}

export interface CodeFetchCall {
  method: string | null;
  path: string;
  file: string;
  line: number;
  symbol: string | null;
}

export interface RulesAllow {
  ops: string[];
  condition: string;
  line: number;
}

export interface RulesMatch {
  /** Caminho como escrito, sem o prefixo /databases/{database}/documents. */
  raw_path: string;
  /** Coleção canônica (`popis/*\/inputs`) ou id do collection group. */
  collection: string;
  doc_id: string | null;
  collection_group: boolean;
  line: number;
  allows: RulesAllow[];
  helpers: string[];
  validators: string[];
}

export interface RulesValidator {
  name: string;
  line: number;
  required_fields: string[];
  field_types: Record<string, string>;
  enums: Record<string, string[]>;
  max_sizes: Record<string, number>;
}

export interface RulesModel {
  matches: RulesMatch[];
  validators: RulesValidator[];
  functions: string[];
  line_count: number;
}

export interface BlueprintProperty {
  type: string;
  format?: string | null;
  enum?: string[] | null;
}

export interface BlueprintEntity {
  name: string;
  description: string;
  properties: Record<string, BlueprintProperty>;
  required: string[];
}

export interface CodeModel {
  schema_version: number;
  generated_at: string;
  git_commit: string | null;
  files_scanned: number;
  types: CodeTypeDecl[];
  /** Tipo TS raiz associado a cada coleção (por escrita tipada ou cast de leitura). */
  collection_types: Record<string, string[]>;
  operations: CodeOperation[];
  field_usages: CodeFieldUsage[];
  symbols: CodeSymbol[];
  calls: CodeCall[];
  api_routes: CodeApiRoute[];
  fetch_calls: CodeFetchCall[];
  rules: RulesModel;
  blueprint: BlueprintEntity[];
  notes: string[];
}

// ---------------------------------------------------------------------------
// Banco (observação)

export interface ObservedField {
  path: string;
  kind: StructuralKind;
  types: Record<string, number>;
  present: number;
  formats: string[];
}

export type ObservationStatus = "ok" | "partial" | "quota_exhausted" | "error" | "empty";

export interface CollectionObservation {
  /** Caminho canônico (`popis/*\/inputs`). */
  collection: string;
  observed_at: string;
  observed_by: string | null;
  sample_limit: number;
  sampled_docs: number;
  /** null quando a contagem não foi feita/permitida. */
  total_docs: number | null;
  status: ObservationStatus;
  fields: ObservedField[];
  subcollections: string[];
  doc_ids_sample: string[];
  notes: string[];
  reads_used: number;
}

export interface ScanRunSummary {
  id: string;
  mode: "full" | "collection" | "code_only" | string;
  status: "running" | "completed" | "partial" | "paused" | "quota_exhausted" | "failed" | "cancelled" | string;
  started_at: string;
  finished_at: string | null;
  triggered_by_email: string | null;
  collections_done: string[];
  collections_failed: string[];
  reads_used: number;
  message: string | null;
  legacy: boolean;
}

// ---------------------------------------------------------------------------
// Curadoria

export type SensitivityClass = "public" | "internal" | "personal_pii" | "restricted_secret";
export type UsageStatus = "active" | "deprecated" | "planned" | "under_review";
export type ReviewStatus = "unreviewed" | "validated" | "needs_attention" | "rejected";

export interface ManualMetadata {
  friendly_name: string | null;
  description: string | null;
  business_domain: string | null;
  sensitivity: SensitivityClass | null;
  usage_status: UsageStatus | null;
  source_authority: "official" | "derived" | "legacy" | null;
  intentional_denormalization: boolean | null;
  notes: string | null;
  review_status: ReviewStatus;
  updated_by: string | null;
  updated_at: string | null;
}

export type OverlayKind = "collection" | "field" | "relationship" | "issue";

export interface ManualOverlay {
  kind: OverlayKind;
  /** Chave estável do item (ver core/paths.ts). */
  key: string;
  manual: ManualMetadata;
}

export interface GlossaryTerm {
  id: string;
  term: string;
  definition: string;
  aliases: string[];
}

export interface SnapshotSummary {
  id: string;
  version: number;
  created_at: string;
  created_by_email: string | null;
  label: string | null;
  payload: SnapshotPayload | null;
  legacy: boolean;
}

export interface SnapshotPayload {
  schema_version: number;
  collections: string[];
  fields: Record<string, string[]>;
  field_types: Record<string, string>;
  relationships: string[];
  issues: string[];
  metrics: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Catálogo calculado

export type EvidenceLevel = "confirmed" | "observed" | "inferred" | "validated" | "unverified";

export interface Evidence {
  source: "code" | "rules" | "blueprint" | "db" | "manual" | "heuristic";
  detail: string;
  file?: string;
  line?: number;
}

export interface CatalogCollection {
  key: string;
  path: string;
  id: string;
  parent: string | null;
  is_subcollection: boolean;
  is_collection_group_only: boolean;
  domain: string | null;
  in_code: boolean;
  in_rules: boolean;
  in_db: boolean;
  evidence: EvidenceLevel;
  type_names: string[];
  fixed_doc_ids: string[];
  operations: CodeOperation[];
  rules: RulesMatch[];
  observation: CollectionObservation | null;
  subcollections: string[];
  field_keys: string[];
  manual: ManualMetadata;
  sensitive_fields: number;
}

export interface FieldUsageRef {
  file: string;
  symbol: string | null;
  line: number;
  access: "read" | "write" | "query";
}

export interface CatalogField {
  key: string;
  collection: string;
  path: string;
  name: string;
  parent_path: string | null;
  depth: number;
  kind: StructuralKind;
  declared_type: string | null;
  declared_optional: boolean | null;
  declared_nullable: boolean | null;
  declared_in: string[];
  blueprint_type: string | null;
  blueprint_required: boolean;
  allowed_values: string[];
  rules_type: string | null;
  rules_required: boolean;
  rules_max_size: number | null;
  observed_types: Record<string, number>;
  observed_formats: string[];
  observed_present: number;
  observed_sampled: number;
  observation_complete: boolean;
  in_code: boolean;
  in_db: boolean;
  evidence: EvidenceLevel;
  usages: FieldUsageRef[];
  sensitivity: SensitivityClass;
  sensitivity_source: "manual" | "heuristic";
  manual: ManualMetadata;
}

export type RelationType =
  | "contains"
  | "references"
  | "derives_from"
  | "denormalizes"
  | "semantic_equivalent";

export interface CatalogRelationship {
  key: string;
  source: string;
  target: string;
  type: RelationType;
  via_field: string | null;
  cardinality: "1:1" | "1:N" | "N:1" | "N:N" | null;
  evidence: EvidenceLevel;
  confidence: number;
  description: string;
  evidences: Evidence[];
  manual: ManualMetadata;
}

export interface LineageStep {
  symbol: string;
  name: string;
  file: string;
  kind: SymbolKind;
  depth: number;
}

export interface CollectionLineage {
  collection: string;
  writers: Array<{ op: CodeOperation; chain: LineageStep[] }>;
  readers: Array<{ op: CodeOperation; chain: LineageStep[] }>;
  derived_from: string[];
  feeds: string[];
  pages: string[];
}

export type IssueSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface CatalogIssue {
  key: string;
  detector: string;
  severity: IssueSeverity;
  title: string;
  description: string;
  affected: string[];
  evidences: Evidence[];
  confidence: number;
  recommendation: string;
  impact: string;
  manual: ManualMetadata;
}

export interface CatalogMetrics {
  collections: number;
  subcollections: number;
  fields: number;
  relationships: number;
  issues_open: number;
  issues_total: number;
  documented_pct: number;
  observed_collections: number;
  code_operations: number;
  rules_matches: number;
  sensitive_fields: number;
  orphan_references: number;
  redundancy_candidates: number;
  obsolete_candidates: number;
}

export interface Catalog {
  generated_at: string;
  code_generated_at: string | null;
  code_commit: string | null;
  last_db_observation_at: string | null;
  collections: CatalogCollection[];
  fields: CatalogField[];
  relationships: CatalogRelationship[];
  lineage: Record<string, CollectionLineage>;
  issues: CatalogIssue[];
  metrics: CatalogMetrics;
  notes: string[];
}

export interface ProjectDomain {
  id: string;
  name: string;
  collections: string[];
}

export interface ProjectConfig {
  projectName: string;
  catalogPrefix: string;
  domains: ProjectDomain[];
  tenantFields: string[];
  tenantExemptCollections: string[];
  intentionalDenormalizations: Array<{ collection: string; field: string; source: string; rationale: string }>;
  sensitivePatterns: Array<{ pattern: string; class: SensitivityClass }>;
  /** Campos que apontam para usuários (`created_by` → users). */
  userReferenceFields: string[];
  userCollection: string;
}
