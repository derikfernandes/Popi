import type { Catalog, SnapshotPayload } from "./types.js";
import { fieldKey } from "./paths.js";

/** Payload compacto (só estrutura, sem valores) — cabe com folga em 1 doc Firestore. */
export function buildSnapshotPayload(catalog: Catalog): SnapshotPayload {
  const fields: Record<string, string[]> = {};
  const field_types: Record<string, string> = {};
  for (const f of catalog.fields) {
    (fields[f.collection] ??= []).push(f.path);
    const t = f.declared_type || Object.keys(f.observed_types).sort().join("|");
    if (t) field_types[f.key] = t.slice(0, 80);
  }
  return {
    schema_version: 2,
    collections: catalog.collections.map((c) => c.path),
    fields,
    field_types,
    relationships: catalog.relationships.map((r) => r.key),
    issues: catalog.issues.filter((i) => i.manual.review_status !== "validated" && i.manual.review_status !== "rejected").map((i) => i.key),
    metrics: { ...catalog.metrics },
  };
}

export interface SnapshotDiff {
  collections_added: string[];
  collections_removed: string[];
  fields_added: string[];
  fields_removed: string[];
  types_changed: Array<{ field: string; before: string; after: string }>;
  relationships_added: string[];
  relationships_removed: string[];
  issues_new: string[];
  issues_resolved: string[];
  comparable: { relationships: boolean; issues: boolean };
}

function setDiff(a: string[], b: string[]): string[] {
  const sb = new Set(b);
  return a.filter((x) => !sb.has(x)).sort();
}

export function diffSnapshots(before: SnapshotPayload, after: SnapshotPayload): SnapshotDiff {
  const flat = (p: SnapshotPayload) => Object.entries(p.fields).flatMap(([c, list]) => list.map((f) => fieldKey(c, f)));
  const fb = flat(before);
  const fa = flat(after);
  const types_changed: SnapshotDiff["types_changed"] = [];
  for (const [k, t] of Object.entries(after.field_types)) {
    const prev = before.field_types[k];
    if (prev && prev !== t) types_changed.push({ field: k, before: prev, after: t });
  }
  // Snapshots legados usavam outro esquema de ids para relações/issues: não comparáveis.
  const comparable = { relationships: before.schema_version === after.schema_version, issues: before.schema_version === after.schema_version };
  return {
    collections_added: setDiff(after.collections, before.collections),
    collections_removed: setDiff(before.collections, after.collections),
    fields_added: setDiff(fa, fb),
    fields_removed: setDiff(fb, fa),
    types_changed: types_changed.sort((a, b) => a.field.localeCompare(b.field)),
    relationships_added: comparable.relationships ? setDiff(after.relationships, before.relationships) : [],
    relationships_removed: comparable.relationships ? setDiff(before.relationships, after.relationships) : [],
    issues_new: comparable.issues ? setDiff(after.issues, before.issues) : [],
    issues_resolved: comparable.issues ? setDiff(before.issues, after.issues) : [],
    comparable,
  };
}

export function diffIsEmpty(d: SnapshotDiff): boolean {
  return (
    !d.collections_added.length &&
    !d.collections_removed.length &&
    !d.fields_added.length &&
    !d.fields_removed.length &&
    !d.types_changed.length &&
    !d.relationships_added.length &&
    !d.relationships_removed.length &&
    !d.issues_new.length &&
    !d.issues_resolved.length
  );
}
