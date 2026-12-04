/**
 * Diff estrutural entre snapshots de arquitetura (§3.8).
 */
import type { DaIssueDoc } from "../model/diagnostics.types.js";
import type { DaEntityDoc, DaFieldDoc } from "../model/metadata.types.js";
import type { DaRelationshipDoc } from "../model/relationships.types.js";

export interface ArchitectureSnapshotPayload {
  version: number;
  created_at: string;
  label?: string | null;
  entities: Array<Pick<DaEntityDoc, "id" | "kind" | "name" | "collection_path">>;
  fields: Array<
    Pick<DaFieldDoc, "id" | "entity_id" | "collection_path" | "field_path" | "structural_kind"> & {
      declared_ts_type: string | null;
      observed_db_types: string[];
    }
  >;
  relationships: Array<
    Pick<
      DaRelationshipDoc,
      "id" | "source_entity_id" | "target_entity_id" | "relation_type" | "cardinality"
    >
  >;
  issues: Array<
    Pick<DaIssueDoc, "id" | "detector_code" | "severity" | "title"> & {
      validation_status: string;
    }
  >;
  metrics: Record<string, number>;
}

export interface SnapshotDiffResult {
  collections_added: string[];
  collections_removed: string[];
  fields_added: string[];
  fields_removed: string[];
  type_changes: Array<{
    field_id: string;
    field_path: string;
    before: string | null;
    after: string | null;
  }>;
  relationships_added: string[];
  relationships_removed: string[];
  issues_new: string[];
  issues_resolved: string[];
  metrics_delta: Record<string, number>;
}

function collectionKeys(entities: ArchitectureSnapshotPayload["entities"]): Set<string> {
  return new Set(
    entities
      .filter((e) => e.kind === "collection" || e.kind === "subcollection")
      .map((e) => e.collection_path || e.name)
  );
}

export function buildSnapshotPayload(input: {
  version: number;
  created_at: string;
  label?: string | null;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  relationships?: DaRelationshipDoc[];
  issues?: DaIssueDoc[];
  metrics?: Record<string, number>;
}): ArchitectureSnapshotPayload {
  return {
    version: input.version,
    created_at: input.created_at,
    label: input.label ?? null,
    entities: input.entities.map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      collection_path: e.collection_path,
    })),
    fields: input.fields.map((f) => ({
      id: f.id,
      entity_id: f.entity_id,
      collection_path: f.collection_path,
      field_path: f.field_path,
      structural_kind: f.structural_kind,
      declared_ts_type: f.discovered.declared_ts_type,
      observed_db_types: Object.keys(f.discovered.observed_db_types || {}),
    })),
    relationships: (input.relationships || []).map((r) => ({
      id: r.id,
      source_entity_id: r.source_entity_id,
      target_entity_id: r.target_entity_id,
      relation_type: r.relation_type,
      cardinality: r.cardinality,
    })),
    issues: (input.issues || []).map((i) => ({
      id: i.id,
      detector_code: i.detector_code,
      severity: i.severity,
      title: i.title,
      validation_status: i.manual.validation_status,
    })),
    metrics: input.metrics || {
      entities: input.entities.length,
      fields: input.fields.length,
      relationships: input.relationships?.length || 0,
      issues: input.issues?.length || 0,
    },
  };
}

export function diffSnapshots(
  before: ArchitectureSnapshotPayload,
  after: ArchitectureSnapshotPayload
): SnapshotDiffResult {
  const colsBefore = collectionKeys(before.entities);
  const colsAfter = collectionKeys(after.entities);

  const fieldsBefore = new Map(before.fields.map((f) => [f.id, f]));
  const fieldsAfter = new Map(after.fields.map((f) => [f.id, f]));

  const relsBefore = new Set(before.relationships.map((r) => r.id));
  const relsAfter = new Set(after.relationships.map((r) => r.id));

  const issuesBefore = new Map(before.issues.map((i) => [i.id, i]));
  const issuesAfter = new Map(after.issues.map((i) => [i.id, i]));

  const type_changes: SnapshotDiffResult["type_changes"] = [];
  for (const [id, afterField] of fieldsAfter) {
    const prev = fieldsBefore.get(id);
    if (!prev) continue;
    const beforeType = prev.declared_ts_type || prev.observed_db_types.sort().join("|") || null;
    const afterType =
      afterField.declared_ts_type || afterField.observed_db_types.sort().join("|") || null;
    if (beforeType !== afterType) {
      type_changes.push({
        field_id: id,
        field_path: afterField.field_path,
        before: beforeType,
        after: afterType,
      });
    }
  }

  const metrics_delta: Record<string, number> = {};
  const metricKeys = new Set([
    ...Object.keys(before.metrics || {}),
    ...Object.keys(after.metrics || {}),
  ]);
  for (const key of metricKeys) {
    metrics_delta[key] = (after.metrics?.[key] || 0) - (before.metrics?.[key] || 0);
  }

  const issues_new: string[] = [];
  const issues_resolved: string[] = [];
  for (const [id, issue] of issuesAfter) {
    if (!issuesBefore.has(id)) issues_new.push(id);
    else if (
      issuesBefore.get(id)!.validation_status !== "validated" &&
      issue.validation_status === "validated"
    ) {
      issues_resolved.push(id);
    }
  }
  for (const [id] of issuesBefore) {
    if (!issuesAfter.has(id)) issues_resolved.push(id);
  }

  return {
    collections_added: [...colsAfter].filter((c) => !colsBefore.has(c)).sort(),
    collections_removed: [...colsBefore].filter((c) => !colsAfter.has(c)).sort(),
    fields_added: [...fieldsAfter.keys()].filter((id) => !fieldsBefore.has(id)).sort(),
    fields_removed: [...fieldsBefore.keys()].filter((id) => !fieldsAfter.has(id)).sort(),
    type_changes,
    relationships_added: [...relsAfter].filter((id) => !relsBefore.has(id)).sort(),
    relationships_removed: [...relsBefore].filter((id) => !relsAfter.has(id)).sort(),
    issues_new: [...new Set(issues_new)].sort(),
    issues_resolved: [...new Set(issues_resolved)].sort(),
    metrics_delta,
  };
}
