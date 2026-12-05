/**
 * Normalização tolerante de TUDO que vem de fora do código:
 * respostas da API, documentos `da_*` gravados por qualquer versão (inclusive
 * os da pilha antiga, com `manual` ausente), cache local e snapshots legados.
 *
 * Regra: nenhuma função aqui lança exceção; entrada inválida vira valor padrão.
 */
import {
  canonicalCollectionPath,
  canonicalFromTemplate,
  collectionKey,
  fieldKey,
} from "./paths.js";
import type {
  BlueprintEntity,
  CodeApiRoute,
  CodeCall,
  CodeFetchCall,
  CodeFieldDecl,
  CodeFieldUsage,
  CodeModel,
  CodeOperation,
  CodeSymbol,
  CodeTypeDecl,
  CollectionObservation,
  FirestoreOp,
  GlossaryTerm,
  ManualMetadata,
  ManualOverlay,
  ObservationStatus,
  ObservedField,
  OverlayKind,
  ReviewStatus,
  RulesMatch,
  RulesModel,
  RulesValidator,
  ScanRunSummary,
  SensitivityClass,
  SnapshotPayload,
  SnapshotSummary,
  StructuralKind,
  UsageStatus,
} from "./types.js";

type Rec = Record<string, unknown>;

export function isRec(v: unknown): v is Rec {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
export function rec(v: unknown): Rec {
  return isRec(v) ? v : {};
}
export function str(v: unknown, fallback = ""): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return fallback;
}
export function strOrNull(v: unknown): string | null {
  const s = str(v).trim();
  return s ? s : null;
}
export function num(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}
export function numOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
export function bool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}
export function arr<T = unknown>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}
export function strArr(v: unknown): string[] {
  return arr(v).map((x) => str(x)).filter(Boolean);
}
/** Timestamp do Firestore, Date, número ou string → ISO (ou null). */
export function isoOrNull(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === "number") return new Date(v).toISOString();
  const o = v as { toDate?: () => Date; seconds?: number; _seconds?: number };
  try {
    if (typeof o.toDate === "function") return o.toDate().toISOString();
  } catch {
    return null;
  }
  const s = typeof o.seconds === "number" ? o.seconds : typeof o._seconds === "number" ? o._seconds : null;
  return s === null ? null : new Date(s * 1000).toISOString();
}
function countMap(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(rec(v))) {
    const c = num(n, 0);
    if (k && c > 0) out[k] = c;
  }
  return out;
}

const STRUCTURAL: StructuralKind[] = ["scalar", "object", "map", "array", "array_of_objects"];
function structural(v: unknown): StructuralKind {
  const s = str(v);
  if (STRUCTURAL.includes(s as StructuralKind)) return s as StructuralKind;
  if (s === "nested_object") return "object";
  if (s === "array_of_scalars") return "array";
  return "scalar";
}

const OPS: FirestoreOp[] = ["read", "query", "listen", "count", "create", "set", "update", "delete"];

// ---------------------------------------------------------------------------
// Code model

function normRulesModel(v: unknown): RulesModel {
  const r = rec(v);
  return {
    matches: arr(r.matches)
      .filter(isRec)
      .map(
        (m): RulesMatch => ({
          raw_path: str(m.raw_path),
          collection: str(m.collection),
          doc_id: strOrNull(m.doc_id),
          collection_group: bool(m.collection_group),
          line: num(m.line),
          allows: arr(m.allows)
            .filter(isRec)
            .map((a) => ({ ops: strArr(a.ops), condition: str(a.condition), line: num(a.line) })),
          helpers: strArr(m.helpers),
          validators: strArr(m.validators),
        })
      )
      .filter((m) => m.collection),
    validators: arr(r.validators)
      .filter(isRec)
      .map(
        (x): RulesValidator => ({
          name: str(x.name),
          line: num(x.line),
          required_fields: strArr(x.required_fields),
          field_types: Object.fromEntries(Object.entries(rec(x.field_types)).map(([k, t]) => [k, str(t)])),
          enums: Object.fromEntries(Object.entries(rec(x.enums)).map(([k, t]) => [k, strArr(t)])),
          max_sizes: countMap(x.max_sizes),
        })
      ),
    functions: strArr(r.functions),
    line_count: num(r.line_count),
  };
}

export function normalizeCodeModel(v: unknown): CodeModel {
  const r = rec(v);
  return {
    schema_version: num(r.schema_version, 0),
    generated_at: str(r.generated_at),
    git_commit: strOrNull(r.git_commit),
    files_scanned: num(r.files_scanned),
    types: arr(r.types)
      .filter(isRec)
      .map(
        (t): CodeTypeDecl => ({
          name: str(t.name),
          file: str(t.file),
          line: num(t.line),
          fields: arr(t.fields)
            .filter(isRec)
            .map(
              (f): CodeFieldDecl => ({
                path: str(f.path),
                type: str(f.type, "unknown"),
                optional: bool(f.optional),
                nullable: bool(f.nullable),
                kind: structural(f.kind),
              })
            )
            .filter((f) => f.path),
        })
      )
      .filter((t) => t.name),
    collection_types: Object.fromEntries(Object.entries(rec(r.collection_types)).map(([k, t]) => [k, strArr(t)])),
    operations: arr(r.operations)
      .filter(isRec)
      .map(
        (o): CodeOperation => ({
          collection: str(o.collection),
          op: (OPS.includes(str(o.op) as FirestoreOp) ? str(o.op) : "read") as FirestoreOp,
          doc_id: strOrNull(o.doc_id),
          collection_group: bool(o.collection_group),
          dynamic: bool(o.dynamic),
          file: str(o.file),
          line: num(o.line),
          symbol: strOrNull(o.symbol),
          type_name: strOrNull(o.type_name),
          where_fields: strArr(o.where_fields),
          order_fields: strArr(o.order_fields),
          written_fields: strArr(o.written_fields),
        })
      )
      .filter((o) => o.collection),
    field_usages: arr(r.field_usages)
      .filter(isRec)
      .map(
        (u): CodeFieldUsage => ({
          type_name: str(u.type_name),
          field: str(u.field),
          access: u.access === "write" ? "write" : "read",
          file: str(u.file),
          line: num(u.line),
          symbol: strOrNull(u.symbol),
        })
      )
      .filter((u) => u.type_name && u.field),
    symbols: arr(r.symbols)
      .filter(isRec)
      .map(
        (s): CodeSymbol => ({
          id: str(s.id),
          name: str(s.name),
          file: str(s.file),
          line: num(s.line),
          kind: (["page", "component", "context", "service", "api", "util", "module"].includes(str(s.kind))
            ? str(s.kind)
            : "module") as CodeSymbol["kind"],
        })
      )
      .filter((s) => s.id),
    calls: arr(r.calls)
      .filter(isRec)
      .map((c): CodeCall => ({ from: str(c.from), to: str(c.to) }))
      .filter((c) => c.from && c.to),
    api_routes: arr(r.api_routes)
      .filter(isRec)
      .map(
        (a): CodeApiRoute => ({ method: str(a.method), path: str(a.path), file: str(a.file), line: num(a.line), symbol: str(a.symbol) })
      ),
    fetch_calls: arr(r.fetch_calls)
      .filter(isRec)
      .map(
        (f): CodeFetchCall => ({ method: strOrNull(f.method), path: str(f.path), file: str(f.file), line: num(f.line), symbol: strOrNull(f.symbol) })
      ),
    rules: normRulesModel(r.rules),
    blueprint: arr(r.blueprint)
      .filter(isRec)
      .map(
        (b): BlueprintEntity => ({
          name: str(b.name),
          description: str(b.description),
          properties: Object.fromEntries(
            Object.entries(rec(b.properties)).map(([k, p]) => {
              const pr = rec(p);
              return [k, { type: str(pr.type, "unknown"), format: strOrNull(pr.format), enum: pr.enum ? strArr(pr.enum) : null }];
            })
          ),
          required: strArr(b.required),
        })
      ),
    notes: strArr(r.notes),
  };
}

// ---------------------------------------------------------------------------
// Observações

const OBS_STATUS: ObservationStatus[] = ["ok", "partial", "quota_exhausted", "error", "empty"];

function normObservedField(v: unknown): ObservedField | null {
  const f = rec(v);
  const path = str(f.path);
  if (!path) return null;
  return {
    path,
    kind: structural(f.kind),
    types: countMap(f.types),
    present: num(f.present),
    formats: strArr(f.formats),
  };
}

export function normalizeObservation(v: unknown): CollectionObservation | null {
  const o = rec(v);
  const rawPath = str(o.collection) || str(o.collection_path);
  if (!rawPath) return null;
  const collection = rawPath.includes("{") || rawPath.includes("*") ? canonicalFromTemplate(rawPath) : canonicalCollectionPath(rawPath);
  const status = str(o.status) as ObservationStatus;
  return {
    collection,
    observed_at: isoOrNull(o.observed_at) || "",
    observed_by: strOrNull(o.observed_by),
    sample_limit: num(o.sample_limit),
    sampled_docs: num(o.sampled_docs),
    total_docs: numOrNull(o.total_docs),
    status: OBS_STATUS.includes(status) ? status : "ok",
    fields: arr(o.fields).map(normObservedField).filter((f): f is ObservedField => !!f),
    subcollections: strArr(o.subcollections).map((p) => (p.includes("*") ? p : canonicalCollectionPath(p))),
    doc_ids_sample: strArr(o.doc_ids_sample).slice(0, 10),
    notes: strArr(o.notes),
    reads_used: num(o.reads_used),
  };
}

/** Mantém a observação mais recente por coleção. */
export function mergeObservations(...lists: Array<Array<CollectionObservation | null | undefined>>): CollectionObservation[] {
  const by = new Map<string, CollectionObservation>();
  for (const list of lists) {
    for (const o of list) {
      if (!o) continue;
      const cur = by.get(o.collection);
      if (!cur || (o.observed_at || "") >= (cur.observed_at || "")) {
        // Uma observação parcial mais nova sem campos não apaga uma completa anterior.
        if (cur && o.fields.length === 0 && cur.fields.length > 0 && o.status !== "ok" && o.status !== "empty") continue;
        by.set(o.collection, o);
      }
    }
  }
  return [...by.values()].sort((a, b) => a.collection.localeCompare(b.collection));
}

// ---------------------------------------------------------------------------
// Execuções de scan (novas e legadas)

export function normalizeScanRun(v: unknown, id?: string): ScanRunSummary | null {
  const r = rec(v);
  const runId = str(id) || str(r.id);
  if (!runId) return null;
  if (r.kind === "observation") return null;
  const legacy = r.schema_version !== 2;
  const legacyErrors = strArr(r.errors);
  return {
    id: runId,
    mode: str(r.mode, "full"),
    status: str(r.status, "completed"),
    started_at: isoOrNull(r.started_at) || "",
    finished_at: isoOrNull(r.finished_at),
    triggered_by_email: strOrNull(r.triggered_by_email),
    collections_done: strArr(r.collections_done).length ? strArr(r.collections_done) : strArr(r.target_collections),
    collections_failed: strArr(r.collections_failed),
    reads_used: num(r.reads_used, num(r.reads_consumed)),
    message: strOrNull(r.message) || (legacyErrors.length ? legacyErrors.join(" · ").slice(0, 400) : null),
    legacy,
  };
}

// ---------------------------------------------------------------------------
// Curadoria

const SENS: SensitivityClass[] = ["public", "internal", "personal_pii", "restricted_secret"];
const USAGE: UsageStatus[] = ["active", "deprecated", "planned", "under_review"];
const REVIEW: ReviewStatus[] = ["unreviewed", "validated", "needs_attention", "rejected"];

export const EMPTY_MANUAL: ManualMetadata = Object.freeze({
  friendly_name: null,
  description: null,
  business_domain: null,
  sensitivity: null,
  usage_status: null,
  source_authority: null,
  intentional_denormalization: null,
  notes: null,
  review_status: "unreviewed",
  updated_by: null,
  updated_at: null,
}) as ManualMetadata;

/** Aceita `manual` no formato novo ou no legado (validation_status, functional_description...). */
export function normalizeManual(v: unknown): ManualMetadata {
  const m = rec(v);
  const sensitivity = str(m.sensitivity) || str(m.sensitivity_class);
  const review = str(m.review_status) || str(m.validation_status);
  const authority = str(m.source_authority);
  return {
    friendly_name: strOrNull(m.friendly_name),
    description: strOrNull(m.description) ?? strOrNull(m.functional_description),
    business_domain: strOrNull(m.business_domain),
    sensitivity: SENS.includes(sensitivity as SensitivityClass) ? (sensitivity as SensitivityClass) : null,
    usage_status: USAGE.includes(str(m.usage_status) as UsageStatus) ? (str(m.usage_status) as UsageStatus) : null,
    source_authority:
      authority === "official" || authority === "derived"
        ? authority
        : authority === "legacy" || authority === "legacy_deprecated"
          ? "legacy"
          : null,
    intentional_denormalization: typeof m.intentional_denormalization === "boolean" ? m.intentional_denormalization : null,
    notes: strOrNull(m.notes) ?? strOrNull(m.technical_notes),
    review_status: REVIEW.includes(review as ReviewStatus) ? (review as ReviewStatus) : "unreviewed",
    updated_by: strOrNull(m.updated_by_name) ?? strOrNull(m.reviewed_by_name) ?? strOrNull(m.updated_by) ?? strOrNull(m.reviewed_by),
    updated_at: isoOrNull(m.updated_at) ?? isoOrNull(m.reviewed_at),
  };
}

export function hasCuration(m: ManualMetadata): boolean {
  return !!(
    m.friendly_name ||
    m.description ||
    m.business_domain ||
    m.sensitivity ||
    m.usage_status ||
    m.source_authority ||
    m.notes ||
    m.intentional_denormalization !== null ||
    m.review_status !== "unreviewed"
  );
}

const SOURCE_KIND: Record<string, OverlayKind> = {
  da_entities: "collection",
  da_fields: "field",
  da_relationships: "relationship",
  da_issues: "issue",
};

/**
 * Converte um documento de curadoria em overlay.
 * - Formato novo (schema_version 2): `{ overlay_kind, key, manual }`.
 * - Legado: da_fields `{ collection_path, field_path, manual }`, da_entities de coleção.
 *   Relações/issues legadas usavam outro esquema de ids e não são mapeáveis.
 */
export function normalizeOverlayDoc(sourceCollection: string, v: unknown): ManualOverlay | null {
  const d = rec(v);
  const manual = normalizeManual(d.manual);
  if (!hasCuration(manual)) return null;
  const kindFromDoc = str(d.overlay_kind) as OverlayKind;
  const key = str(d.key);
  if (d.schema_version === 2 && key && ["collection", "field", "relationship", "issue"].includes(kindFromDoc)) {
    return { kind: kindFromDoc, key, manual };
  }
  const kind = SOURCE_KIND[sourceCollection];
  if (kind === "field") {
    const cp = str(d.collection_path);
    const fp = str(d.field_path);
    if (!cp || !fp) return null;
    return { kind, key: fieldKey(canonicalFromTemplate(cp), fp), manual };
  }
  if (kind === "collection") {
    const ek = str(d.kind);
    const cp = str(d.collection_path);
    if (!cp || (ek && ek !== "collection" && ek !== "subcollection")) return null;
    return { kind, key: collectionKey(canonicalFromTemplate(cp)), manual };
  }
  return null;
}

export function mergeOverlays(list: Array<ManualOverlay | null>): Map<string, ManualMetadata> {
  const out = new Map<string, ManualMetadata>();
  for (const o of list) {
    if (!o) continue;
    const cur = out.get(o.key);
    if (!cur || (o.manual.updated_at || "") >= (cur.updated_at || "")) out.set(o.key, o.manual);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Snapshots e glossário

export function normalizeSnapshotPayload(v: unknown): SnapshotPayload | null {
  const p = rec(v);
  if (!Object.keys(p).length) return null;
  if (p.schema_version === 2) {
    return {
      schema_version: 2,
      collections: strArr(p.collections),
      fields: Object.fromEntries(Object.entries(rec(p.fields)).map(([k, f]) => [k, strArr(f)])),
      field_types: Object.fromEntries(Object.entries(rec(p.field_types)).map(([k, t]) => [k, str(t)])),
      relationships: strArr(p.relationships),
      issues: strArr(p.issues),
      metrics: countMap(p.metrics),
    };
  }
  // Legado (Fase 4B): { entities: [{kind, collection_path}], fields: [{collection_path, field_path, ...}] }
  const collections = new Set<string>();
  for (const e of arr(p.entities).filter(isRec)) {
    const kind = str(e.kind);
    const cp = str(e.collection_path);
    if (cp && (kind === "collection" || kind === "subcollection")) collections.add(canonicalFromTemplate(cp));
  }
  const fields: Record<string, string[]> = {};
  const field_types: Record<string, string> = {};
  for (const f of arr(p.fields).filter(isRec)) {
    const cp = str(f.collection_path);
    const fp = str(f.field_path);
    if (!cp || !fp) continue;
    const col = canonicalFromTemplate(cp);
    (fields[col] ??= []).push(fp);
    const t = str(f.declared_ts_type) || str(rec(f.discovered).declared_ts_type) || str(f.type);
    if (t) field_types[fieldKey(col, fp)] = t;
  }
  return {
    schema_version: 1,
    collections: [...collections].sort(),
    fields,
    field_types,
    relationships: arr(p.relationships)
      .filter(isRec)
      .map((r) => str(r.id))
      .filter(Boolean),
    issues: arr(p.issues)
      .filter(isRec)
      .map((i) => str(i.id))
      .filter(Boolean),
    metrics: countMap(p.metrics),
  };
}

export function normalizeSnapshot(v: unknown, id?: string): SnapshotSummary | null {
  const s = rec(v);
  const sid = str(id) || str(s.id);
  if (!sid) return null;
  return {
    id: sid,
    version: num(s.version),
    created_at: isoOrNull(s.created_at) || "",
    created_by_email: strOrNull(s.created_by_email),
    label: strOrNull(s.label),
    payload: normalizeSnapshotPayload(s.payload),
    legacy: s.schema_version !== 2,
  };
}

export function normalizeGlossaryTerm(v: unknown, id?: string): GlossaryTerm | null {
  const g = rec(v);
  const term = str(g.term);
  if (!term) return null;
  return { id: str(id) || str(g.id) || term, term, definition: str(g.definition), aliases: strArr(g.aliases) };
}

// ---------------------------------------------------------------------------
// Respostas da API

export interface ScanCollectionResponse {
  status: ObservationStatus;
  observation: CollectionObservation | null;
  subcollection_observations: CollectionObservation[];
  persisted: boolean;
  persist_error: string | null;
  reads_used: number;
  message: string | null;
  code: string | null;
}

export function normalizeScanCollectionResponse(v: unknown): ScanCollectionResponse {
  const r = rec(v);
  const status = str(r.status) as ObservationStatus;
  return {
    status: OBS_STATUS.includes(status) ? status : "error",
    observation: normalizeObservation(r.observation),
    subcollection_observations: arr(r.subcollection_observations)
      .map(normalizeObservation)
      .filter((o): o is CollectionObservation => !!o),
    persisted: bool(r.persisted),
    persist_error: strOrNull(r.persist_error),
    reads_used: num(r.reads_used),
    message: strOrNull(r.message) ?? strOrNull(r.error),
    code: strOrNull(r.code),
  };
}

export function normalizeRootCollectionsResponse(v: unknown): { collections: string[]; message: string | null } {
  const r = rec(v);
  return { collections: strArr(r.collections), message: strOrNull(r.message) ?? strOrNull(r.error) };
}
