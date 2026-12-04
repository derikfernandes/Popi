/** Porta de enriquecimento semântico opcional (Camada 3). */

import type { SensitivityClass } from "../model/metadata.types.js";

/**
 * Digest sanitizado: apenas referências estruturais curtas.
 * NUNCA inclui valores de negócio, PII, tokens ou segredos.
 */
export interface SanitizedFieldRef {
  id: string;
  collection_path: string;
  field_path: string;
  declared_ts_type: string | null;
  observed_db_types: string[];
  structural_kind: string;
  has_manual_description: boolean;
  sensitivity_hint_from_name: boolean;
}

export interface SanitizedEntityRef {
  id: string;
  kind: string;
  name: string;
  collection_path: string | null;
  domain_id: string | null;
}

export interface SanitizedArchitectureDigest {
  project_slug: string;
  schema_version: string;
  entities: SanitizedEntityRef[];
  fields: SanitizedFieldRef[];
  /** Pares candidatos a sinônimo (apenas paths, sem valores). */
  synonym_candidates: Array<{
    left_field_id: string;
    right_field_id: string;
    reason: string;
  }>;
  undocumented_field_ids: string[];
  max_batch_size: number;
}

export interface SemanticFieldSuggestion {
  field_id: string;
  friendly_name?: string;
  functional_description?: string;
  business_domain?: string;
  sensitivity_hint?: SensitivityClass;
  confidence: number;
}

export interface SemanticGlossarySuggestion {
  term: string;
  definition: string;
  aliases?: string[];
  confidence: number;
}

export interface SemanticEquivalenceSuggestion {
  left_field_id: string;
  right_field_id: string;
  relation: "POTENTIAL_SEMANTIC_EQUIVALENT" | "POTENTIAL_DUPLICATE";
  rationale: string;
  confidence: number;
}

export interface SemanticSuggestionsResult {
  field_suggestions: SemanticFieldSuggestion[];
  glossary_suggestions: SemanticGlossarySuggestion[];
  equivalence_suggestions: SemanticEquivalenceSuggestion[];
  model_used?: string | null;
  rejected_count: number;
  notes: string[];
}

export interface SemanticEnricherPort {
  enrichCatalogBatch(input: SanitizedArchitectureDigest): Promise<SemanticSuggestionsResult>;
}
