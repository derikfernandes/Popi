import type { CoverageMode, StructuralKind } from "../model/metadata.types.js";

export interface ObservedFieldShape {
  field_path: string;
  parent_field_path: string | null;
  structural_kind: StructuralKind;
  observed_db_types: Record<string, number>;
  observed_formats: string[];
  present_in_docs_count: number;
}

export interface ObservedCollectionShape {
  collection_id: string;
  collection_path: string;
  parent_collection_path: string | null;
  is_subcollection: boolean;
  total_docs: number;
  sampled_docs: number;
  coverage_pct: number;
  coverage_mode: CoverageMode;
  fields: ObservedFieldShape[];
  subcollections: ObservedCollectionShape[];
  cursor?: string | null;
}

export interface DatabaseObservationReport {
  inspected_at: string;
  reads_consumed: number;
  max_reads: number;
  status: "completed" | "partial_budget_reached";
  collections: ObservedCollectionShape[];
  cursors_by_collection: Record<string, string>;
  notes: string[];
}

export interface DatabaseInspectorPort {
  inspectStructure(options: {
    targetCollections?: string[];
    sampleSizePerCollection: number;
    subcollectionParentSample: number;
    maxTotalReads: number;
    cursorsByCollection?: Record<string, string>;
    skipCollectionIds?: string[];
    delayBetweenCollectionsMs?: number;
    delayBetweenReadsMs?: number;
  }): Promise<DatabaseObservationReport>;
}
