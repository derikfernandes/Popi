/** Tipos semânticos de relacionamento arquitetural (núcleo agnóstico). */

import type {
  EvidenceClassification,
  TechnicalEvidence,
  ValidationStatus,
} from "./metadata.types.js";

/** 15 tipos mínimos da especificação §3.4 */
export type ArchitectureRelationType =
  | "CONTAINS"
  | "BELONGS_TO"
  | "REFERENCES"
  | "REFERENCED_BY"
  | "DEPENDS_ON"
  | "GENERATES"
  | "DERIVES_FROM"
  | "READS"
  | "CREATES"
  | "UPDATES"
  | "DELETES"
  | "VALIDATES"
  | "AUTHORIZES"
  | "POTENTIAL_DUPLICATE"
  | "POTENTIAL_SEMANTIC_EQUIVALENT";

export type RelationCardinality = "1:1" | "1:N" | "N:1" | "N:N" | "unknown";

export type RelationDirection = "forward" | "bidirectional";

export type AssociationMethod =
  | "subcollection_path"
  | "foreign_key_field"
  | "denormalized_copy"
  | "firestore_sdk_call"
  | "security_rules"
  | "ts_type_reference"
  | "domain_membership"
  | "name_similarity"
  | "manual";

export interface ManualRelationshipMetadata {
  description?: string | null;
  technical_notes?: string | null;
  validation_status: ValidationStatus;
  updated_by?: string | null;
  updated_by_name?: string | null;
  updated_at?: string | null;
}

export interface DiscoveredRelationshipMetadata {
  evidence_status: EvidenceClassification;
  evidences: TechnicalEvidence[];
  confidence: number; // 0..1
  association_method: AssociationMethod;
  reference_field_path?: string | null;
  first_seen_at: string;
  last_verified_at: string;
}

export interface DaRelationshipDoc {
  id: string;
  source_entity_id: string;
  target_entity_id: string;
  relation_type: ArchitectureRelationType;
  direction: RelationDirection;
  cardinality: RelationCardinality;
  discovered: DiscoveredRelationshipMetadata;
  ai_suggested: {
    description?: string;
    confidence?: number;
    suggested_at?: string;
  } | null;
  manual: ManualRelationshipMetadata;
}

export interface ArchitectureGraphNode {
  id: string;
  label: string;
  kind: string;
  domain_id: string | null;
  collection_path: string | null;
  evidence_status: EvidenceClassification;
  lod_tier: "core" | "field"; // core = domínio/coleção/API/etc; field = campos (ocultos por padrão)
}

export interface ArchitectureGraphEdge {
  id: string;
  source: string;
  target: string;
  relation_type: ArchitectureRelationType;
  evidence_status: EvidenceClassification;
  confidence: number;
  cardinality: RelationCardinality;
  dashed: boolean; // true = inferido / potencial
  validation_status: ValidationStatus;
}

export interface ArchitectureProjectedSubgraph {
  nodes: ArchitectureGraphNode[];
  edges: ArchitectureGraphEdge[];
  hopDistances: Map<string, number>;
  focusEntityId: string | null;
  expandedFieldEntityIds: Set<string>;
}

export type MatrixCellStatus = "confirmed" | "inferred" | "none";

export interface RelationshipMatrixCell {
  source_collection_id: string;
  target_collection_id: string;
  status: MatrixCellStatus;
  relationship_ids: string[];
  relation_types: ArchitectureRelationType[];
  connecting_fields: string[];
  max_confidence: number;
  cardinalities: RelationCardinality[];
}

export interface RelationshipMatrix {
  collections: Array<{ entity_id: string; name: string; collection_path: string }>;
  cells: RelationshipMatrixCell[];
}
