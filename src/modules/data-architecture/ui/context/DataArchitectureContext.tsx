import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ActorRef,
  CatalogOverviewMetrics,
  CatalogState,
  DaEntityDoc,
  DaFieldDoc,
  ManualEntityMetadata,
  ManualFieldMetadata,
} from "../../core/model/metadata.types.js";
import type { DaIssueDoc } from "../../core/model/diagnostics.types.js";
import type { DaRelationshipDoc } from "../../core/model/relationships.types.js";
import { computeCatalogOverview } from "../../core/discovery/coverageCalculator.js";
import {
  AUTO_SCAN_FOCUS_DEBOUNCE_MS,
  AUTO_SCAN_MIN_INTERVAL_MS,
  AUTO_SCAN_POLL_INTERVAL_MS,
  decideAutoScan,
} from "../../core/discovery/autoScanPolicy.js";
import type {
  IssueReviewDecision,
  MetadataRepositoryPort,
  ReviewDecision,
} from "../../core/ports/repository.port.js";
import {
  fetchManifestStatus,
  triggerArchitectureScan,
  triggerArchitectureSnapshot,
  triggerSemanticEnrichment,
} from "../../adapters/firestore-client/firestoreMetadataClient.js";

export type DataArchitectureTabId =
  | "overview"
  | "catalog"
  | "dictionary"
  | "relationships"
  | "matrix"
  | "lineage"
  | "diagnostics"
  | "history";

export type AutoSyncState =
  | "idle"
  | "pending"
  | "scanning"
  | "skipped_recent"
  | "synced"
  | "error";

export interface DataArchitectureContextValue {
  loading: boolean;
  scanning: boolean;
  enriching: boolean;
  snapshotting: boolean;
  autoSyncState: AutoSyncState;
  error: string | null;
  catalog: CatalogState | null;
  overview: CatalogOverviewMetrics | null;
  manifestStatus: Record<string, unknown> | null;
  activeTab: DataArchitectureTabId;
  setActiveTab: (tab: DataArchitectureTabId) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  selectedEntityId: string | null;
  selectedFieldId: string | null;
  selectedRelationshipId: string | null;
  selectEntity: (id: string | null) => void;
  selectField: (id: string | null) => void;
  selectRelationship: (id: string | null) => void;
  refresh: () => Promise<void>;
  runScan: (mode: "code_only" | "full" | "collection") => Promise<void>;
  enrichSemantics: () => Promise<void>;
  createSnapshot: (label?: string) => Promise<void>;
  saveFieldManual: (fieldId: string, patch: ManualFieldMetadata) => Promise<void>;
  saveEntityManual: (entityId: string, patch: ManualEntityMetadata) => Promise<void>;
  reviewRelationship: (relId: string, decision: ReviewDecision) => Promise<void>;
  reviewIssue: (issueId: string, decision: IssueReviewDecision) => Promise<void>;
  filteredEntities: DaEntityDoc[];
  filteredFields: DaFieldDoc[];
  filteredRelationships: DaRelationshipDoc[];
  filteredIssues: DaIssueDoc[];
  enabledTabs: DataArchitectureTabId[];
}

const DataArchitectureContext = createContext<DataArchitectureContextValue | null>(null);

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const PHASE4_TABS: DataArchitectureTabId[] = [
  "overview",
  "catalog",
  "dictionary",
  "relationships",
  "matrix",
  "lineage",
  "diagnostics",
  "history",
];

function readManifestSha(status: Record<string, unknown> | null): string | null {
  const sha = status?.manifest_sha;
  return typeof sha === "string" && sha.trim() ? sha : null;
}

export function DataArchitectureProvider({
  repository,
  actor,
  getIdToken,
  children,
  enabledTabs = PHASE4_TABS,
}: {
  repository: MetadataRepositoryPort;
  actor: ActorRef;
  getIdToken: () => Promise<string>;
  children: React.ReactNode;
  enabledTabs?: DataArchitectureTabId[];
}) {
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [autoSyncState, setAutoSyncState] = useState<AutoSyncState>("pending");
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [manifestStatus, setManifestStatus] = useState<Record<string, unknown> | null>(null);
  const [activeTab, setActiveTab] = useState<DataArchitectureTabId>("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [selectedRelationshipId, setSelectedRelationshipId] = useState<string | null>(null);

  const scanningRef = useRef(false);
  const catalogRef = useRef<CatalogState | null>(null);
  const manifestRef = useRef<Record<string, unknown> | null>(null);
  const lastAutoAttemptRef = useRef(0);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountAutoDoneRef = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let manifestErr: string | null = null;
      const [snap, status] = await Promise.all([
        repository.loadCatalogSnapshot(),
        getIdToken()
          .then((token) => fetchManifestStatus(token))
          .catch((err) => {
            manifestErr = err?.message || String(err);
            console.warn("manifest-status:", err);
            return null;
          }),
      ]);
      setCatalog(snap);
      catalogRef.current = snap;
      setManifestStatus(status);
      manifestRef.current = status;
      if (manifestErr) {
        // Superfície clara para FIREBASE_ADMIN_* / 503 (como no #31).
        setError(manifestErr);
      } else if (status?.error && typeof status.error === "string") {
        setError(status.error);
      }
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setLoading(false);
    }
  }, [repository, getIdToken]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const runScan = useCallback(
    async (
      mode: "code_only" | "full" | "collection",
      opts?: { trigger?: "auto" | "manual" }
    ) => {
      const trigger = opts?.trigger ?? "manual";
      if (scanningRef.current) return;
      scanningRef.current = true;
      setScanning(true);
      if (trigger === "auto") setAutoSyncState("scanning");
      setError(null);
      try {
        const token = await getIdToken();
        const result = await triggerArchitectureScan(token, {
          mode,
          trigger,
          force: trigger === "manual",
        });
        if (result?.skipped) {
          setAutoSyncState("skipped_recent");
          await refresh();
          return;
        }
        await refresh();
        if (trigger === "auto") setAutoSyncState("synced");
        else setAutoSyncState("synced");
      } catch (err: any) {
        const msg = err?.message || String(err);
        setError(msg);
        if (trigger === "auto") setAutoSyncState("error");
      } finally {
        scanningRef.current = false;
        setScanning(false);
      }
    },
    [getIdToken, refresh]
  );

  const maybeAutoScan = useCallback(
    async (source: "mount" | "focus" | "interval") => {
      if (scanningRef.current) return;
      const now = Date.now();
      // Debounce global entre tentativas automáticas (além do TTL do catálogo).
      if (now - lastAutoAttemptRef.current < AUTO_SCAN_FOCUS_DEBOUNCE_MS) return;

      const snap = catalogRef.current;
      const status = manifestRef.current;
      const decision = decideAutoScan({
        catalog: snap,
        preferredMode: "full",
        manifestSha: readManifestSha(status),
        nowMs: now,
        minIntervalMs: AUTO_SCAN_MIN_INTERVAL_MS,
      });

      if (!decision.shouldScan) {
        setAutoSyncState(
          decision.reason === "recent_ok" || decision.reason === "already_running"
            ? "skipped_recent"
            : "idle"
        );
        return;
      }

      lastAutoAttemptRef.current = now;
      console.info(`[data-architecture] auto-scan (${source}): ${decision.reason}`);
      await runScan("full", { trigger: "auto" });
    },
    [runScan]
  );

  // Auto-scan ao montar, após o primeiro load do catálogo.
  useEffect(() => {
    if (loading) return;
    if (mountAutoDoneRef.current) return;
    mountAutoDoneRef.current = true;
    void maybeAutoScan("mount");
  }, [loading, maybeAutoScan]);

  // Refresh razoável: foco da aba (debounce) + intervalo longo.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      focusTimerRef.current = setTimeout(() => {
        void (async () => {
          await refresh();
          await maybeAutoScan("focus");
        })();
      }, AUTO_SCAN_FOCUS_DEBOUNCE_MS);
    };

    document.addEventListener("visibilitychange", onVisibility);
    const poll = setInterval(() => {
      void (async () => {
        await refresh();
        await maybeAutoScan("interval");
      })();
    }, AUTO_SCAN_POLL_INTERVAL_MS);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      clearInterval(poll);
    };
  }, [refresh, maybeAutoScan]);

  const enrichSemantics = useCallback(async () => {
    setEnriching(true);
    setError(null);
    try {
      const token = await getIdToken();
      await triggerSemanticEnrichment(token, { maxFields: 60 });
      await refresh();
    } catch (err: any) {
      setError(err?.message || String(err));
    } finally {
      setEnriching(false);
    }
  }, [getIdToken, refresh]);

  const createSnapshot = useCallback(
    async (label?: string) => {
      setSnapshotting(true);
      setError(null);
      try {
        const token = await getIdToken();
        await triggerArchitectureSnapshot(token, { label });
        await refresh();
      } catch (err: any) {
        setError(err?.message || String(err));
      } finally {
        setSnapshotting(false);
      }
    },
    [getIdToken, refresh]
  );

  const saveFieldManual = useCallback(
    async (fieldId: string, patch: ManualFieldMetadata) => {
      await repository.saveManualFieldPatch(fieldId, patch, actor);
      await refresh();
    },
    [repository, actor, refresh]
  );

  const saveEntityManual = useCallback(
    async (entityId: string, patch: ManualEntityMetadata) => {
      await repository.saveManualEntityPatch(entityId, patch, actor);
      await refresh();
    },
    [repository, actor, refresh]
  );

  const reviewRelationship = useCallback(
    async (relId: string, decision: ReviewDecision) => {
      await repository.reviewRelationship(relId, decision, actor);
      await refresh();
    },
    [repository, actor, refresh]
  );

  const reviewIssue = useCallback(
    async (issueId: string, decision: IssueReviewDecision) => {
      await repository.reviewIssue(issueId, decision, actor);
      await refresh();
    },
    [repository, actor, refresh]
  );

  const overview = useMemo(
    () => (catalog ? computeCatalogOverview(catalog) : null),
    [catalog]
  );

  const q = normalize(searchQuery.trim());
  const filteredEntities = useMemo(() => {
    if (!catalog) return [];
    if (!q) return catalog.entities;
    return catalog.entities.filter((e) =>
      normalize(`${e.name} ${e.collection_path || ""} ${e.kind} ${e.id}`).includes(q)
    );
  }, [catalog, q]);

  const filteredFields = useMemo(() => {
    if (!catalog) return [];
    if (!q) return catalog.fields;
    return catalog.fields.filter((f) =>
      normalize(
        `${f.field_path} ${f.collection_path} ${f.manual.friendly_name || ""} ${f.id}`
      ).includes(q)
    );
  }, [catalog, q]);

  const filteredRelationships = useMemo(() => {
    if (!catalog?.relationships) return [];
    if (!q) return catalog.relationships;
    return catalog.relationships.filter((r) =>
      normalize(
        `${r.relation_type} ${r.source_entity_id} ${r.target_entity_id} ${r.discovered.reference_field_path || ""} ${r.id}`
      ).includes(q)
    );
  }, [catalog, q]);

  const filteredIssues = useMemo(() => {
    if (!catalog?.issues) return [];
    if (!q) return catalog.issues;
    return catalog.issues.filter((i) =>
      normalize(
        `${i.title} ${i.description} ${i.detector_code} ${i.category} ${i.id}`
      ).includes(q)
    );
  }, [catalog, q]);

  const value: DataArchitectureContextValue = {
    loading,
    scanning,
    enriching,
    snapshotting,
    autoSyncState,
    error,
    catalog,
    overview,
    manifestStatus,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    selectedEntityId,
    selectedFieldId,
    selectedRelationshipId,
    selectEntity: setSelectedEntityId,
    selectField: setSelectedFieldId,
    selectRelationship: setSelectedRelationshipId,
    refresh,
    runScan,
    enrichSemantics,
    createSnapshot,
    saveFieldManual,
    saveEntityManual,
    reviewRelationship,
    reviewIssue,
    filteredEntities,
    filteredFields,
    filteredRelationships,
    filteredIssues,
    enabledTabs,
  };

  return (
    <DataArchitectureContext.Provider value={value}>
      {children}
    </DataArchitectureContext.Provider>
  );
}

export function useDataArchitecture(): DataArchitectureContextValue {
  const ctx = useContext(DataArchitectureContext);
  if (!ctx) {
    throw new Error("useDataArchitecture deve ser usado dentro de DataArchitectureProvider");
  }
  return ctx;
}
