import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import rawCodeModel from "../../../../generated/data-architecture-code-model.json";
import { buildCatalog } from "../core/catalog";
import { errorText, QUOTA_MESSAGE } from "../core/errors";
import { mergeObservations, mergeOverlays, normalizeCodeModel } from "../core/normalize";
import { buildSnapshotPayload } from "../core/snapshot";
import { canonicalCollectionPath, isSubcollectionPath } from "../core/paths";
import type {
  Catalog,
  CodeModel,
  CollectionObservation,
  GlossaryTerm,
  ManualMetadata,
  ManualOverlay,
  OverlayKind,
  ProjectConfig,
  ScanRunSummary,
  SnapshotSummary,
} from "../core/types";
import {
  apiCreateSnapshot,
  apiListRootCollections,
  apiSaveManual,
  apiSaveRun,
  apiScanCollection,
  DaApiError,
  loadStoredState,
  writeLocalCache,
  type LoadWarning,
} from "./repository";

export type SourceMode = "code_and_db" | "code_only";
export type ScanMode = "full" | "collection";

export interface ScanState {
  running: boolean;
  paused: boolean;
  mode: ScanMode | null;
  current: string | null;
  queue: string[];
  done: string[];
  failed: Array<{ collection: string; message: string }>;
  reads: number;
  started_at: string | null;
  message: string | null;
  quotaHit: boolean;
}

const IDLE_SCAN: ScanState = {
  running: false,
  paused: false,
  mode: null,
  current: null,
  queue: [],
  done: [],
  failed: [],
  reads: 0,
  started_at: null,
  message: null,
  quotaHit: false,
};

const PACING_MS = 600;

export interface DataArchitectureCtx {
  config: ProjectConfig;
  code: CodeModel;
  catalog: Catalog | null;
  catalogError: string | null;
  sourceMode: SourceMode;
  setSourceMode: (m: SourceMode) => void;
  observations: CollectionObservation[];
  runs: ScanRunSummary[];
  snapshots: SnapshotSummary[];
  glossary: GlossaryTerm[];
  warnings: LoadWarning[];
  loading: boolean;
  slowLoad: boolean;
  loadedReads: number;
  fromCache: boolean;
  reload: () => Promise<void>;
  scan: ScanState;
  sampleLimit: number;
  setSampleLimit: (n: number) => void;
  startFullScan: () => void;
  scanOne: (collection: string) => void;
  pause: () => void;
  resume: () => void;
  dismissScanMessage: () => void;
  saveManual: (kind: OverlayKind, key: string, manual: ManualMetadata) => Promise<void>;
  createSnapshot: (label: string) => Promise<SnapshotSummary | null>;
}

export const DataArchitectureContext = createContext<DataArchitectureCtx | null>(null);

export function useDataArchitecture(): DataArchitectureCtx {
  const ctx = useContext(DataArchitectureContext);
  if (!ctx) throw new Error("useDataArchitecture fora do DataArchitectureProvider");
  return ctx;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function DataArchitectureProvider({ config, children }: { config: ProjectConfig; children: React.ReactNode }) {
  const code = useMemo(() => normalizeCodeModel(rawCodeModel), []);
  const [observations, setObservations] = useState<CollectionObservation[]>([]);
  const [overlays, setOverlays] = useState<ManualOverlay[]>([]);
  const [runs, setRuns] = useState<ScanRunSummary[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [glossary, setGlossary] = useState<GlossaryTerm[]>([]);
  const [warnings, setWarnings] = useState<LoadWarning[]>([]);
  const [loading, setLoading] = useState(true);
  const [slowLoad, setSlowLoad] = useState(false);
  const [loadedReads, setLoadedReads] = useState(0);
  const [fromCache, setFromCache] = useState(false);
  const [sourceMode, setSourceMode] = useState<SourceMode>("code_and_db");
  const [scan, setScan] = useState<ScanState>(IDLE_SCAN);
  const [sampleLimit, setSampleLimit] = useState(5);

  const pauseRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);
  const obsRef = useRef(observations);
  obsRef.current = observations;
  const runsRef = useRef(runs);
  runsRef.current = runs;

  const reload = useCallback(async () => {
    setLoading(true);
    setSlowLoad(false);
    const slowTimer = setTimeout(() => setSlowLoad(true), 15000);
    try {
      const s = await loadStoredState();
      setObservations(s.observations);
      setOverlays(s.overlays);
      setRuns(s.runs);
      setSnapshots(s.snapshots);
      setGlossary(s.glossary);
      setWarnings(s.warnings);
      setLoadedReads(s.reads);
      setFromCache(s.fromCache);
    } catch (err) {
      setWarnings([{ source: "carregamento", message: errorText(err), quota: false }]);
    } finally {
      clearTimeout(slowTimer);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const overlayMap = useMemo(() => mergeOverlays(overlays), [overlays]);

  const { catalog, catalogError } = useMemo(() => {
    try {
      return {
        catalog: buildCatalog({
          code,
          observations: sourceMode === "code_only" ? [] : observations,
          overlays: overlayMap,
          config,
          includeDb: sourceMode !== "code_only",
        }),
        catalogError: null,
      };
    } catch (err) {
      console.error("[data-architecture] buildCatalog", err);
      return { catalog: null, catalogError: errorText(err) };
    }
  }, [code, observations, overlayMap, config, sourceMode]);

  const applyObservation = useCallback((o: CollectionObservation) => {
    setObservations((prev) => {
      const next = mergeObservations(prev, [o]);
      writeLocalCache(next, runsRef.current);
      return next;
    });
  }, []);

  const finishRun = useCallback(async (state: ScanState, status: string) => {
    const summary = {
      id: `${Date.now()}`,
      mode: state.mode ?? "full",
      status,
      started_at: state.started_at ?? new Date().toISOString(),
      finished_at: new Date().toISOString(),
      collections_done: state.done,
      collections_failed: state.failed.map((f) => f.collection),
      reads_used: state.reads,
      message: state.message,
    };
    const local: ScanRunSummary = { ...summary, legacy: false, triggered_by_email: null };
    if (status !== "quota_exhausted") {
      try {
        const saved = await apiSaveRun(summary);
        setRuns((prev) => [saved, ...prev].slice(0, 15));
        return;
      } catch {
        /* registro da execução é opcional; o resultado já está na tela */
      }
    }
    setRuns((prev) => [local, ...prev].slice(0, 15));
  }, []);

  const runQueue = useCallback(
    async (initial: ScanState) => {
      if (runningRef.current) return;
      runningRef.current = true;
      pauseRef.current = false;
      let state: ScanState = { ...initial, running: true, paused: false, message: null };
      setScan(state);
      try {
        while (state.queue.length) {
          if (pauseRef.current) {
            state = { ...state, running: false, paused: true, current: null, message: "Varredura pausada. O que já foi lido está salvo." };
            setScan(state);
            await finishRun(state, "paused");
            return;
          }
          const [next, ...rest] = state.queue;
          state = { ...state, current: next, queue: rest };
          setScan(state);
          const ctrl = new AbortController();
          abortRef.current = ctrl;
          try {
            const res = await apiScanCollection(next, sampleLimit, ctrl.signal);
            state = { ...state, reads: state.reads + res.reads_used };
            if (res.observation && (res.observation.sampled_docs > 0 || res.status === "empty")) {
              applyObservation(res.observation);
            }
            if (res.status === "quota_exhausted") {
              state = {
                ...state,
                running: false,
                current: null,
                quotaHit: true,
                failed: [...state.failed, { collection: next, message: "cota esgotada" }],
                message: QUOTA_MESSAGE,
              };
              setScan(state);
              await finishRun(state, "quota_exhausted");
              return;
            }
            if (res.status === "error") {
              state = { ...state, failed: [...state.failed, { collection: next, message: res.message ?? "erro" }] };
            } else {
              const discovered = state.mode === "full" ? res.observation?.subcollections ?? [] : [];
              const known = new Set([...state.done, ...state.queue, next, ...state.failed.map((f) => f.collection)]);
              state = {
                ...state,
                done: [...state.done, next],
                queue: [...state.queue, ...discovered.filter((d) => !known.has(d))],
              };
            }
            if (res.persist_error) {
              state = { ...state, message: `Leitura feita, mas não foi possível salvar a observação: ${res.persist_error}` };
            }
          } catch (err) {
            if ((err as Error)?.name === "AbortError") {
              state = { ...state, queue: [next, ...state.queue] };
              continue;
            }
            const apiErr = err instanceof DaApiError ? err : null;
            if (apiErr?.quota) {
              state = { ...state, running: false, current: null, quotaHit: true, queue: [next, ...state.queue], message: QUOTA_MESSAGE };
              setScan(state);
              await finishRun(state, "quota_exhausted");
              return;
            }
            if (apiErr && [401, 403, 404, 503].includes(apiErr.status)) {
              state = { ...state, running: false, current: null, queue: [next, ...state.queue], message: apiErr.message };
              setScan(state);
              await finishRun(state, "failed");
              return;
            }
            state = { ...state, failed: [...state.failed, { collection: next, message: errorText(err).slice(0, 200) }] };
          } finally {
            abortRef.current = null;
          }
          setScan(state);
          if (state.queue.length) await sleep(PACING_MS);
        }
        const status = state.failed.length ? "partial" : "completed";
        state = {
          ...state,
          running: false,
          current: null,
          message:
            status === "completed"
              ? `Varredura concluída: ${state.done.length} coleção(ões), ~${state.reads} leituras.`
              : `Varredura terminou com ${state.failed.length} falha(s); ${state.done.length} coleção(ões) lidas.`,
        };
        setScan(state);
        await finishRun(state, status);
      } finally {
        runningRef.current = false;
      }
    },
    [applyObservation, finishRun, sampleLimit]
  );

  const startFullScan = useCallback(() => {
    if (runningRef.current) return;
    setSourceMode("code_and_db");
    const begin: ScanState = { ...IDLE_SCAN, mode: "full", running: true, started_at: new Date().toISOString(), message: "Listando coleções…" };
    setScan(begin);
    void (async () => {
      let roots: string[] = [];
      try {
        roots = await apiListRootCollections();
      } catch (err) {
        const apiErr = err instanceof DaApiError ? err : null;
        if (apiErr?.quota || (apiErr && [401, 403, 503].includes(apiErr.status))) {
          setScan({ ...begin, running: false, quotaHit: !!apiErr?.quota, message: apiErr?.quota ? QUOTA_MESSAGE : apiErr!.message });
          return;
        }
        // Sem listagem, usamos as coleções conhecidas pelo código.
        roots = [];
      }
      const fromCode = (catalog?.collections ?? []).map((c) => c.path);
      const queue = [...new Set([...roots.map(canonicalCollectionPath), ...fromCode])]
        .filter((c) => !c.startsWith("da_"))
        .sort((a, b) => Number(isSubcollectionPath(a)) - Number(isSubcollectionPath(b)) || a.localeCompare(b));
      await runQueue({ ...begin, queue });
    })();
  }, [catalog, runQueue]);

  const scanOne = useCallback(
    (collectionPath: string) => {
      if (runningRef.current) return;
      setSourceMode("code_and_db");
      void runQueue({ ...IDLE_SCAN, mode: "collection", queue: [collectionPath], started_at: new Date().toISOString() });
    },
    [runQueue]
  );

  const pause = useCallback(() => {
    pauseRef.current = true;
    abortRef.current?.abort();
  }, []);

  const scanRef = useRef(scan);
  scanRef.current = scan;
  const resume = useCallback(() => {
    const s = scanRef.current;
    if (s.queue.length && !runningRef.current) void runQueue({ ...s, quotaHit: false });
  }, [runQueue]);

  const dismissScanMessage = useCallback(() => setScan((s) => ({ ...s, message: null })), []);

  const saveManual = useCallback(async (kind: OverlayKind, key: string, manual: ManualMetadata) => {
    const saved = await apiSaveManual(kind, key, manual);
    setOverlays((prev) => [...prev.filter((o) => o.key !== key), { kind, key, manual: saved }]);
  }, []);

  const createSnapshot = useCallback(
    async (label: string) => {
      if (!catalog) return null;
      const snap = await apiCreateSnapshot(label, buildSnapshotPayload(catalog));
      if (snap) setSnapshots((prev) => [snap, ...prev]);
      return snap;
    },
    [catalog]
  );

  const value: DataArchitectureCtx = {
    config,
    code,
    catalog,
    catalogError,
    sourceMode,
    setSourceMode,
    observations,
    runs,
    snapshots,
    glossary,
    warnings,
    loading,
    slowLoad,
    loadedReads,
    fromCache,
    reload,
    scan,
    sampleLimit,
    setSampleLimit,
    startFullScan,
    scanOne,
    pause,
    resume,
    dismissScanMessage,
    saveManual,
    createSnapshot,
  };

  return <DataArchitectureContext.Provider value={value}>{children}</DataArchitectureContext.Provider>;
}
