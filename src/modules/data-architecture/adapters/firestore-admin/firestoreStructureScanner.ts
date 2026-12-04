/**
 * Inspeção estrutural somente leitura do Firestore.
 * Descarta valores escalares imediatamente — persiste apenas tipos/formatos/contagens.
 */
import type { Firestore, QueryDocumentSnapshot } from "firebase-admin/firestore";
import type { ProjectArchitectureConfig } from "../../core/ports/config.port.js";
import type {
  DatabaseObservationReport,
  ObservedCollectionShape,
  ObservedFieldShape,
} from "../../core/ports/dbInspector.port.js";
import type { StructuralKind } from "../../core/model/metadata.types.js";
import { computeCoverageMode } from "../../core/discovery/coverageCalculator.js";
import {
  FirestoreRateLimitError,
  ScanCancelledError,
  sleep,
  withFirestoreRetry,
} from "./firestoreRetry.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const ID_SLUG_RE = /^[a-zA-Z0-9_\-]{6,128}$/;

export type ScalarTypeName =
  | "string"
  | "number_int"
  | "number_float"
  | "boolean"
  | "null"
  | "array"
  | "map"
  | "timestamp"
  | "reference"
  | "geopoint"
  | "bytes"
  | "unknown";

function classifyScalar(value: unknown): {
  type: ScalarTypeName;
  formats: string[];
} {
  if (value === null || value === undefined) return { type: "null", formats: [] };
  if (typeof value === "boolean") return { type: "boolean", formats: [] };
  if (typeof value === "number") {
    return {
      type: Number.isInteger(value) ? "number_int" : "number_float",
      formats: [],
    };
  }
  if (typeof value === "string") {
    const formats: string[] = [];
    if (ISO_RE.test(value)) formats.push("iso_date");
    if (EMAIL_RE.test(value)) formats.push("email_pattern");
    if (ID_SLUG_RE.test(value)) formats.push("id_slug");
    if (value.length > 280) formats.push("markdown_text");
    else if (value.length > 80) formats.push("long_text");
    else formats.push("short_text");
    return { type: "string", formats };
  }
  if (Array.isArray(value)) return { type: "array", formats: [] };
  if (typeof value === "object") {
    const proto = Object.prototype.toString.call(value);
    if (proto.includes("Timestamp") || (value as { toDate?: () => Date }).toDate) {
      return { type: "timestamp", formats: ["firestore_timestamp"] };
    }
    if ((value as { path?: string; id?: string }).path && (value as { id?: string }).id) {
      return { type: "reference", formats: ["firestore_reference"] };
    }
    return { type: "map", formats: [] };
  }
  return { type: "unknown", formats: [] };
}

interface FieldAccumulator {
  field_path: string;
  parent_field_path: string | null;
  structural_kind: StructuralKind;
  observed_db_types: Record<string, number>;
  observed_formats: Set<string>;
  present_in_docs_count: number;
}

function ensureField(
  map: Map<string, FieldAccumulator>,
  field_path: string,
  parent_field_path: string | null,
  structural_kind: StructuralKind
): FieldAccumulator {
  let acc = map.get(field_path);
  if (!acc) {
    acc = {
      field_path,
      parent_field_path,
      structural_kind,
      observed_db_types: {},
      observed_formats: new Set(),
      present_in_docs_count: 0,
    };
    map.set(field_path, acc);
  }
  return acc;
}

/**
 * Percorre a estrutura do documento registrando apenas metadados de tipo.
 * Valores escalares são classificados e descartados (não retornados).
 */
export function redactAndAccumulateDocumentShape(
  data: Record<string, unknown>,
  fieldMap: Map<string, FieldAccumulator>,
  parentPath = ""
): void {
  for (const [key, value] of Object.entries(data)) {
    const field_path = parentPath ? `${parentPath}.${key}` : key;
    const parent_field_path = parentPath || null;
    const classified = classifyScalar(value);

    if (classified.type === "array") {
      const arr = value as unknown[];
      const firstObj = arr.find((x) => x && typeof x === "object" && !Array.isArray(x));
      const kind: StructuralKind = firstObj ? "array_of_objects" : "array_of_scalars";
      const acc = ensureField(fieldMap, field_path, parent_field_path, kind);
      acc.present_in_docs_count += 1;
      acc.observed_db_types.array = (acc.observed_db_types.array || 0) + 1;

      if (firstObj) {
        const itemPath = `${field_path}[]`;
        // Acumula shape do primeiro objeto não-nulo (sem valores)
        const itemAcc = ensureField(fieldMap, itemPath, field_path, "nested_object");
        itemAcc.present_in_docs_count += 1;
        itemAcc.observed_db_types.map = (itemAcc.observed_db_types.map || 0) + 1;
        redactAndAccumulateDocumentShape(
          firstObj as Record<string, unknown>,
          fieldMap,
          itemPath
        );
      } else if (arr.length > 0) {
        const el = classifyScalar(arr[0]);
        const elPath = `${field_path}[]`;
        const elAcc = ensureField(fieldMap, elPath, field_path, "scalar");
        elAcc.present_in_docs_count += 1;
        elAcc.observed_db_types[el.type] = (elAcc.observed_db_types[el.type] || 0) + 1;
        for (const f of el.formats) elAcc.observed_formats.add(f);
      }
      continue;
    }

    if (classified.type === "map") {
      const acc = ensureField(fieldMap, field_path, parent_field_path, "nested_object");
      acc.present_in_docs_count += 1;
      acc.observed_db_types.map = (acc.observed_db_types.map || 0) + 1;
      redactAndAccumulateDocumentShape(value as Record<string, unknown>, fieldMap, field_path);
      continue;
    }

    const acc = ensureField(fieldMap, field_path, parent_field_path, "scalar");
    acc.present_in_docs_count += 1;
    acc.observed_db_types[classified.type] =
      (acc.observed_db_types[classified.type] || 0) + 1;
    for (const f of classified.formats) acc.observed_formats.add(f);
    // valor escalar descartado aqui — sem persistência
  }
}

function toObservedFields(map: Map<string, FieldAccumulator>): ObservedFieldShape[] {
  return [...map.values()]
    .map((acc) => ({
      field_path: acc.field_path,
      parent_field_path: acc.parent_field_path,
      structural_kind: acc.structural_kind,
      observed_db_types: { ...acc.observed_db_types },
      observed_formats: [...acc.observed_formats],
      present_in_docs_count: acc.present_in_docs_count,
    }))
    .sort((a, b) => a.field_path.localeCompare(b.field_path));
}

export async function inspectFirestoreStructure(
  db: Firestore,
  config: ProjectArchitectureConfig,
  options: {
    targetCollections?: string[];
    sampleSizePerCollection: number;
    subcollectionParentSample: number;
    maxTotalReads: number;
    cursorsByCollection?: Record<string, string>;
    /** Coleções raiz já observadas a pular (continuar parcial). */
    skipCollectionIds?: string[];
    /** Delay entre coleções raiz (ms). */
    delayBetweenCollectionsMs?: number;
    /** Delay mínimo entre CADA leitura Firestore (ms). */
    delayBetweenReadsMs?: number;
    /**
     * Pausa ANTES da 1ª leitura (ms). Collection/Spark: evita bater taxa
     * ainda quente no primeiro query.get().
     */
    preFirstReadDelayMs?: number;
    /** Pular aggregation count() (recomendado no Spark / mode collection). */
    skipCount?: boolean;
    /** Pular listCollections() quando targetCollections está definido. */
    skipListRootCollections?: boolean;
    signal?: AbortSignal;
  }
): Promise<DatabaseObservationReport> {
  const hasTargets = !!options.targetCollections?.length;
  // Mode collection / Spark light: sample ≤5, delay ≥1s, sem count/list.
  const sampleSize = Math.min(
    Math.max(options.sampleSizePerCollection, 1),
    hasTargets ? 5 : 15
  );
  const subParentSample = Math.max(options.subcollectionParentSample, 0);
  const delayMs = Math.max(0, options.delayBetweenCollectionsMs ?? (hasTargets ? 1500 : 600));
  const readDelayMs = Math.max(
    0,
    options.delayBetweenReadsMs ?? (hasTargets ? 2000 : 500)
  );
  const preFirstReadDelayMs = Math.max(
    0,
    options.preFirstReadDelayMs ?? (hasTargets ? 3500 : 0)
  );
  const skipCount = options.skipCount ?? hasTargets;
  const skipListRoot =
    options.skipListRootCollections ?? hasTargets;
  const signal = options.signal;
  let reads = 0;
  let lastReadAt = 0;
  let didPreFirstDelay = false;
  const notes: string[] = [
    "Scan 100% serial (sem paralelismo entre coleções/subcoleções).",
  ];
  if (skipListRoot) notes.push("Sem listCollections raiz (só alvos).");
  if (skipCount) notes.push("Sem count() — total estimado pela amostra.");
  if (preFirstReadDelayMs > 0) {
    notes.push(`Pausa pré-sample ${preFirstReadDelayMs}ms (taxa Spark).`);
  }
  const cursors_by_collection: Record<string, string> = {
    ...(options.cursorsByCollection || {}),
  };
  let status: DatabaseObservationReport["status"] = "completed";
  const skipIds = new Set(options.skipCollectionIds || []);

  const excluded = (id: string) =>
    config.excludedCollectionPatterns.some((p) => new RegExp(p).test(id)) ||
    id.startsWith(config.catalogCollectionPrefix);

  const throwIfCancelled = () => {
    if (signal?.aborted) throw new ScanCancelledError();
  };

  /** Pace + fail-fast em taxa: uma operação Firestore por vez. */
  const paced = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    throwIfCancelled();
    // 1ª op: pausa longa se taxa pode estar quente (collection / warm).
    if (!didPreFirstDelay && preFirstReadDelayMs > 0) {
      didPreFirstDelay = true;
      const jitter = Math.floor(Math.random() * 400);
      await sleep(preFirstReadDelayMs + jitter, signal);
    } else if (lastReadAt > 0 && readDelayMs > 0) {
      const elapsed = Date.now() - lastReadAt;
      const need = readDelayMs + Math.floor(Math.random() * 200);
      if (elapsed < need) await sleep(need - elapsed, signal);
    }
    // Conta a tentativa ANTES do round-trip — se RESOURCE_EXHAUSTED na 1ª
    // query, reads_attempted não pode ficar 0 (senão o hint parece auth).
    const attempted = reads + 1;
    try {
      const result = await withFirestoreRetry(fn, {
        signal,
        label,
        failFastOnRateLimit: true,
        maxAttempts: 1,
        readsAttempted: attempted,
      });
      lastReadAt = Date.now();
      return result;
    } catch (err) {
      if (err instanceof FirestoreRateLimitError) {
        const stage = err.stage || err.label || label;
        throw new FirestoreRateLimitError(err.message, {
          reads_attempted: Math.max(err.reads_attempted, attempted),
          label: stage,
          stage,
          cause: err,
        });
      }
      throw err;
    }
  };

  let targets: string[];
  if (skipListRoot && options.targetCollections?.length) {
    targets = options.targetCollections.filter((id) => id && !excluded(id));
  } else {
    const rootCols = await paced("listCollections", () => db.listCollections());
    reads += 1;
    targets = rootCols.map((c) => c.id).filter((id) => !excluded(id));
    if (options.targetCollections?.length) {
      const set = new Set(options.targetCollections);
      targets = targets.filter((id) => set.has(id));
    }
  }
  if (skipIds.size) {
    const before = targets.length;
    targets = targets.filter((id) => !skipIds.has(id));
    if (before !== targets.length) {
      notes.push(`Pulando ${before - targets.length} coleção(ões) já observadas.`);
    }
  }

  if (!targets.length) {
    notes.push("Nenhuma coleção alvo para inspecionar.");
  }

  const collections: ObservedCollectionShape[] = [];

  for (let i = 0; i < targets.length; i++) {
    throwIfCancelled();
    const colId = targets[i];
    if (reads >= options.maxTotalReads) {
      status = "partial_budget_reached";
      notes.push(`Orçamento de leituras atingido antes de ${colId}`);
      break;
    }

    if (i > 0 && delayMs > 0) {
      await sleep(delayMs + Math.floor(Math.random() * 250), signal);
    }

    const colRef = db.collection(colId);
    const fieldMap = new Map<string, FieldAccumulator>();
    const sampledDocs: QueryDocumentSnapshot[] = [];

    let total_docs: number | null = null;
    if (!skipCount) {
      const countSnap = await paced(`count:${colId}`, () => colRef.count().get());
      reads += 1;
      total_docs = countSnap.data().count || 0;
      if (total_docs === 0) {
        collections.push({
          collection_id: colId,
          collection_path: colId,
          parent_collection_path: null,
          is_subcollection: false,
          total_docs: 0,
          sampled_docs: 0,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [],
          subcollections: [],
          cursor: null,
        });
        continue;
      }
    }

    let query = colRef.orderBy("__name__").limit(sampleSize);
    const cursor = options.cursorsByCollection?.[colId];
    if (cursor) {
      query = colRef.orderBy("__name__").startAfter(cursor).limit(sampleSize);
    }

    const snap = await paced(`sample:${colId}`, () => query.get());
    reads += Math.max(snap.size, 1); // query vazia ainda conta como 1 read
    for (const doc of snap.docs) {
      sampledDocs.push(doc);
      redactAndAccumulateDocumentShape(doc.data() as Record<string, unknown>, fieldMap);
    }

    if (snap.docs.length) {
      cursors_by_collection[colId] = snap.docs[snap.docs.length - 1].id;
    }

    if (total_docs === null) {
      total_docs = sampledDocs.length;
    }

    if (sampledDocs.length === 0) {
      collections.push({
        collection_id: colId,
        collection_path: colId,
        parent_collection_path: null,
        is_subcollection: false,
        total_docs: 0,
        sampled_docs: 0,
        coverage_pct: 100,
        coverage_mode: "complete",
        fields: [],
        subcollections: [],
        cursor: null,
      });
      continue;
    }

    const coverage = computeCoverageMode(sampledDocs.length, total_docs);
    const subcollections: ObservedCollectionShape[] = [];

    const parentsForSub = sampledDocs.slice(0, subParentSample);
    const discoveredSubs = new Map<string, Map<string, FieldAccumulator>>();
    const subTotals = new Map<string, { total: number; sampled: number }>();

    for (const parentDoc of parentsForSub) {
      throwIfCancelled();
      if (reads >= options.maxTotalReads) {
        status = "partial_budget_reached";
        break;
      }
      const subCols = await paced(`listSubs:${colId}`, () =>
        parentDoc.ref.listCollections()
      );
      reads += 1;
      for (const sub of subCols) {
        if (excluded(sub.id)) continue;
        if (!discoveredSubs.has(sub.id)) {
          discoveredSubs.set(sub.id, new Map());
          subTotals.set(sub.id, { total: 0, sampled: 0 });
        }
        // Sem count() em sub — só sample mínimo.
        const subLimit = Math.min(2, sampleSize);
        const subSnap = await paced(`sampleSub:${colId}/${sub.id}`, () =>
          sub.limit(subLimit).get()
        );
        reads += Math.max(subSnap.size, 1);
        const totals = subTotals.get(sub.id)!;
        totals.sampled += subSnap.size;
        totals.total = Math.max(totals.total, totals.sampled);
        const subFieldMap = discoveredSubs.get(sub.id)!;
        for (const d of subSnap.docs) {
          redactAndAccumulateDocumentShape(d.data() as Record<string, unknown>, subFieldMap);
        }
      }
    }

    for (const [subId, subFieldMap] of discoveredSubs) {
      const totals = subTotals.get(subId) || { total: 0, sampled: 0 };
      const subCoverage = computeCoverageMode(totals.sampled, totals.total || totals.sampled);
      subcollections.push({
        collection_id: subId,
        collection_path: `${colId}/{docId}/${subId}`,
        parent_collection_path: colId,
        is_subcollection: true,
        total_docs: totals.total,
        sampled_docs: totals.sampled,
        coverage_pct: subCoverage.coverage_pct,
        coverage_mode: subCoverage.coverage_mode,
        fields: toObservedFields(subFieldMap),
        subcollections: [],
      });
    }

    collections.push({
      collection_id: colId,
      collection_path: colId,
      parent_collection_path: null,
      is_subcollection: false,
      total_docs,
      sampled_docs: sampledDocs.length,
      coverage_pct: coverage.coverage_pct,
      coverage_mode: coverage.coverage_mode,
      fields: toObservedFields(fieldMap),
      subcollections,
      cursor: cursors_by_collection[colId] || null,
    });
  }

  throwIfCancelled();

  return {
    inspected_at: new Date().toISOString(),
    reads_consumed: reads,
    max_reads: options.maxTotalReads,
    status,
    collections,
    cursors_by_collection,
    notes,
  };
}

/** Versão pura para testes unitários de redação. */
export function inspectLocalDocuments(
  docs: Array<Record<string, unknown>>
): ObservedFieldShape[] {
  const fieldMap = new Map<string, FieldAccumulator>();
  for (const doc of docs) {
    redactAndAccumulateDocumentShape(doc, fieldMap);
  }
  return toObservedFields(fieldMap);
}
