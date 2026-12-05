/**
 * Acesso a dados do Data Architecture no navegador.
 *
 * Leituras diretas (rules: isAdmin()) são sempre limitadas — nada de varrer da_* inteiro:
 * observações por coleção, últimas execuções, curadoria efetivamente preenchida,
 * últimos snapshots e glossário. Escritas passam pela API (Admin SDK), porque as
 * rules publicadas não deixam o cliente criar documentos da_*.
 */
import { collection, getDocs, limit, orderBy, query, where, type DocumentData } from "firebase/firestore";
import { auth, db } from "../../../firebase";
import { classifyError, errorText, friendlyMessage, isQuotaError, QUOTA_MESSAGE } from "../core/errors";
import {
  mergeObservations,
  normalizeGlossaryTerm,
  normalizeObservation,
  normalizeOverlayDoc,
  normalizeRootCollectionsResponse,
  normalizeScanCollectionResponse,
  normalizeScanRun,
  normalizeSnapshot,
  normalizeManual,
  rec,
  str,
  type ScanCollectionResponse,
} from "../core/normalize";
import type {
  CollectionObservation,
  GlossaryTerm,
  ManualMetadata,
  ManualOverlay,
  OverlayKind,
  ScanRunSummary,
  SnapshotPayload,
  SnapshotSummary,
} from "../core/types";

const CACHE_KEY = "popi.data-architecture.v2.cache";
const API_BASE = "/api/data-architecture";

export interface LoadWarning {
  source: string;
  message: string;
  quota: boolean;
}

export interface StoredState {
  observations: CollectionObservation[];
  overlays: ManualOverlay[];
  runs: ScanRunSummary[];
  snapshots: SnapshotSummary[];
  glossary: GlossaryTerm[];
  warnings: LoadWarning[];
  reads: number;
  fromCache: boolean;
}

interface CachePayload {
  saved_at: string;
  observations: CollectionObservation[];
  runs: ScanRunSummary[];
}

export function readLocalCache(): CachePayload | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = rec(JSON.parse(raw));
    const observations = (Array.isArray(parsed.observations) ? parsed.observations : [])
      .map(normalizeObservation)
      .filter((o): o is CollectionObservation => !!o);
    const runs = (Array.isArray(parsed.runs) ? parsed.runs : [])
      .map((r) => normalizeScanRun(r))
      .filter((r): r is ScanRunSummary => !!r);
    return { saved_at: str(parsed.saved_at), observations, runs };
  } catch {
    return null;
  }
}

export function writeLocalCache(observations: CollectionObservation[], runs: ScanRunSummary[]): void {
  try {
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ saved_at: new Date().toISOString(), observations, runs: runs.slice(0, 15) })
    );
  } catch {
    /* armazenamento cheio/indisponível: o cache é opcional */
  }
}

export async function safeQuery<T>(
  source: string,
  run: () => Promise<{ items: T[]; reads: number }>,
  warnings: LoadWarning[]
): Promise<{ items: T[]; reads: number }> {
  try {
    return await run();
  } catch (err) {
    const quota = isQuotaError(err);
    warnings.push({
      source,
      quota,
      message: quota ? QUOTA_MESSAGE : `${friendlyMessage(classifyError(err))} (${errorText(err).slice(0, 140)})`,
    });
    return { items: [], reads: 0 };
  }
}

const OVERLAY_SOURCES: Array<{ coll: string; kind: OverlayKind }> = [
  { coll: "da_entities", kind: "collection" },
  { coll: "da_fields", kind: "field" },
  { coll: "da_relationships", kind: "relationship" },
  { coll: "da_issues", kind: "issue" },
];

export async function loadStoredState(): Promise<StoredState> {
  const warnings: LoadWarning[] = [];
  const docs = (snap: { docs: Array<{ id: string; data: () => DocumentData }> }) =>
    snap.docs.map((d) => ({ id: d.id, data: d.data() }));

  const [obs, runs, snaps, glossary, ...overlayLists] = await Promise.all([
    safeQuery(
      "observações (da_scan_runs)",
      async () => {
        const snap = await getDocs(query(collection(db, "da_scan_runs"), where("kind", "==", "observation"), limit(300)));
        return {
          items: docs(snap).map((d) => normalizeObservation(d.data)).filter((o): o is CollectionObservation => !!o),
          reads: Math.max(1, snap.size),
        };
      },
      warnings
    ),
    safeQuery(
      "execuções (da_scan_runs)",
      async () => {
        const snap = await getDocs(query(collection(db, "da_scan_runs"), orderBy("started_at", "desc"), limit(15)));
        return {
          items: docs(snap).map((d) => normalizeScanRun(d.data, d.id)).filter((r): r is ScanRunSummary => !!r),
          reads: Math.max(1, snap.size),
        };
      },
      warnings
    ),
    safeQuery(
      "snapshots (da_snapshots)",
      async () => {
        const snap = await getDocs(query(collection(db, "da_snapshots"), orderBy("created_at", "desc"), limit(10)));
        return {
          items: docs(snap).map((d) => normalizeSnapshot(d.data, d.id)).filter((s): s is SnapshotSummary => !!s),
          reads: Math.max(1, snap.size),
        };
      },
      warnings
    ),
    safeQuery(
      "glossário (da_glossary)",
      async () => {
        const snap = await getDocs(query(collection(db, "da_glossary"), limit(200)));
        return {
          items: docs(snap).map((d) => normalizeGlossaryTerm(d.data, d.id)).filter((g): g is GlossaryTerm => !!g),
          reads: Math.max(1, snap.size),
        };
      },
      warnings
    ),
    ...OVERLAY_SOURCES.map((src) =>
      safeQuery(
        `curadoria (${src.coll})`,
        async () => {
          const snap = await getDocs(query(collection(db, src.coll), where("manual.updated_at", ">", ""), limit(500)));
          return {
            items: docs(snap)
              .map((d) => normalizeOverlayDoc(src.coll, d.data))
              .filter((o): o is ManualOverlay => !!o),
            reads: Math.max(1, snap.size),
          };
        },
        warnings
      )
    ),
  ]);

  const cache = readLocalCache();
  let observations = obs.items as CollectionObservation[];
  let runList = runs.items as ScanRunSummary[];
  let fromCache = false;
  if (cache && (warnings.some((w) => w.source.includes("da_scan_runs")) || !observations.length)) {
    observations = mergeObservations(cache.observations, observations);
    if (!runList.length) runList = cache.runs;
    fromCache = cache.observations.length > 0 && !obs.items.length;
  }
  if (observations.length) writeLocalCache(observations, runList);

  return {
    observations: mergeObservations(observations),
    overlays: overlayLists.flatMap((l) => l.items as ManualOverlay[]),
    runs: runList,
    snapshots: snaps.items as SnapshotSummary[],
    glossary: glossary.items as GlossaryTerm[],
    warnings,
    reads: [obs, runs, snaps, glossary, ...overlayLists].reduce((n, l) => n + l.reads, 0),
    fromCache,
  };
}

// ---------------------------------------------------------------------------
// API

export class DaApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = "DaApiError";
  }
  get quota(): boolean {
    return this.code === "QUOTA_EXHAUSTED" || this.status === 429;
  }
}

async function apiPost(path: string, body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const user = auth.currentUser;
  if (!user) throw new DaApiError(401, "UNAUTHENTICATED", "Faça login novamente.");
  const token = await user.getIdToken();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body ?? {}),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new DaApiError(0, "NETWORK", "Sem conexão com o servidor. Verifique a rede e tente de novo.");
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = rec(text ? JSON.parse(text) : {});
  } catch {
    data = {};
  }
  if (!res.ok) {
    const code = str(data.code) || (res.status === 429 ? "QUOTA_EXHAUSTED" : `HTTP_${res.status}`);
    const fallback =
      res.status === 404
        ? "A API da Arquitetura de Dados não respondeu nesta implantação (404)."
        : `O servidor respondeu ${res.status}${text && !data.error ? `: ${text.slice(0, 120)}` : ""}.`;
    throw new DaApiError(res.status, code, str(data.error) || (code === "QUOTA_EXHAUSTED" ? QUOTA_MESSAGE : fallback));
  }
  return data;
}

export async function apiListRootCollections(signal?: AbortSignal): Promise<string[]> {
  return normalizeRootCollectionsResponse(await apiPost("/scan/root-collections", {}, signal)).collections;
}

export async function apiScanCollection(
  collectionPath: string,
  sampleLimit: number,
  signal?: AbortSignal
): Promise<ScanCollectionResponse> {
  return normalizeScanCollectionResponse(
    await apiPost("/scan/collection", { collection: collectionPath, sample_limit: sampleLimit }, signal)
  );
}

export async function apiSaveRun(run: Omit<ScanRunSummary, "legacy" | "triggered_by_email">): Promise<ScanRunSummary> {
  const data = await apiPost("/scan/run", run);
  return normalizeScanRun(data.run, str(data.id)) ?? { ...run, legacy: false, triggered_by_email: null };
}

export async function apiSaveManual(kind: OverlayKind, key: string, manual: ManualMetadata): Promise<ManualMetadata> {
  const data = await apiPost("/manual", { kind, key, manual });
  return normalizeManual(data.manual);
}

export async function apiCreateSnapshot(label: string, payload: SnapshotPayload): Promise<SnapshotSummary | null> {
  const data = await apiPost("/snapshot", { label, payload });
  return normalizeSnapshot(data.snapshot, str(rec(data.snapshot).id));
}
