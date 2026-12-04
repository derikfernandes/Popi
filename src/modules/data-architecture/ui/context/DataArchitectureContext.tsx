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
import type {
  IssueReviewDecision,
  MetadataRepositoryPort,
  ReviewDecision,
} from "../../core/ports/repository.port.js";
import {
  fetchManifestStatus,
  ScanPausedError,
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

export interface DataArchitectureContextValue {
  loading: boolean;
  scanning: boolean;
  /** true após Pausar (AbortController) — UI não trava. */
  scanPaused: boolean;
  enriching: boolean;
  snapshotting: boolean;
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
  /** Painel direito listando coleções (MetricCard Coleções). */
  browsingCollections: boolean;
  openCollectionsBrowser: () => void;
  closeCollectionsBrowser: () => void;
  /** Painel direito listando subcoleções (MetricCard Subcoleções). */
  browsingSubcollections: boolean;
  openSubcollectionsBrowser: () => void;
  closeSubcollectionsBrowser: () => void;
  selectEntity: (id: string | null) => void;
  selectField: (id: string | null) => void;
  selectRelationship: (id: string | null) => void;
  refresh: () => Promise<void>;
  runScan: (
    mode: "code_only" | "full" | "collection",
    options?: {
      targetCollections?: string[];
      cursorsByCollection?: Record<string, string>;
      skipCollectionIds?: string[];
    }
  ) => Promise<void>;
  /** Cancela o POST /scan em andamento (só por ação do usuário). */
  pauseScan: () => void;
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
  collectionEntities: DaEntityDoc[];
  subcollectionEntities: DaEntityDoc[];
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
  const [scanPaused, setScanPaused] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [manifestStatus, setManifestStatus] = useState<Record<string, unknown> | null>(null);
  const [activeTab, setActiveTab] = useState<DataArchitectureTabId>("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [selectedRelationshipId, setSelectedRelationshipId] = useState<string | null>(null);
  const [browsingCollections, setBrowsingCollections] = useState(false);
  const [browsingSubcollections, setBrowsingSubcollections] = useState(false);

  const scanningRef = useRef(false);
  const scanAbortRef = useRef<AbortController | null>(null);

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
      setManifestStatus(status);
      if (manifestErr) {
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

  const pauseScan = useCallback(() => {
    if (!scanningRef.current) return;
    scanAbortRef.current?.abort();
  }, []);

  const runScan = useCallback(
    async (
      mode: "code_only" | "full" | "collection",
      options?: {
        targetCollections?: string[];
        cursorsByCollection?: Record<string, string>;
        skipCollectionIds?: string[];
      }
    ) => {
      if (scanningRef.current) return;
      scanningRef.current = true;
      setScanning(true);
      setScanPaused(false);
      setError(null);
      const controller = new AbortController();
      scanAbortRef.current = controller;
      try {
        const token = await getIdToken();
        // AbortController só via pauseScan — sem timeout automático.
        await triggerArchitectureScan(
          token,
          {
            mode,
            trigger: "manual",
            force: true,
            targetCollections: options?.targetCollections,
            cursorsByCollection: options?.cursorsByCollection,
            skipCollectionIds: options?.skipCollectionIds,
          },
          { signal: controller.signal }
        );
        await refresh();
      } catch (err: any) {
        if (err instanceof ScanPausedError || err?.code === "SCAN_PAUSED") {
          setScanPaused(true);
          setError(null);
          // Atualiza lista de runs (status cancelled no backend, se o disconnect chegou).
          void refresh();
        } else {
          setError(err?.message || String(err));
        }
      } finally {
        if (scanAbortRef.current === controller) scanAbortRef.current = null;
        scanningRef.current = false;
        setScanning(false);
      }
    },
    [getIdToken, refresh]
  );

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

  const openCollectionsBrowser = useCallback(() => {
    setSelectedFieldId(null);
    setSelectedRelationshipId(null);
    setSelectedEntityId(null);
    setBrowsingSubcollections(false);
    setBrowsingCollections(true);
  }, []);

  const closeCollectionsBrowser = useCallback(() => {
    setBrowsingCollections(false);
  }, []);

  const openSubcollectionsBrowser = useCallback(() => {
    setSelectedFieldId(null);
    setSelectedRelationshipId(null);
    setSelectedEntityId(null);
    setBrowsingCollections(false);
    setBrowsingSubcollections(true);
  }, []);

  const closeSubcollectionsBrowser = useCallback(() => {
    setBrowsingSubcollections(false);
  }, []);

  const selectEntity = useCallback((id: string | null) => {
    setSelectedEntityId(id);
    setSelectedFieldId(null);
    setSelectedRelationshipId(null);
    if (id) {
      setBrowsingCollections(false);
      setBrowsingSubcollections(false);
    }
  }, []);

  const selectField = useCallback((id: string | null) => {
    setSelectedFieldId(id);
    if (id) {
      setSelectedRelationshipId(null);
      setBrowsingCollections(false);
      setBrowsingSubcollections(false);
    }
  }, []);

  const selectRelationship = useCallback((id: string | null) => {
    setSelectedRelationshipId(id);
    if (id) {
      setSelectedEntityId(null);
      setSelectedFieldId(null);
      setBrowsingCollections(false);
      setBrowsingSubcollections(false);
    }
  }, []);

  const overview = useMemo(
    () => (catalog ? computeCatalogOverview(catalog) : null),
    [catalog]
  );

  const collectionEntities = useMemo(() => {
    if (!catalog) return [];
    return catalog.entities
      .filter((e) => e.kind === "collection")
      .slice()
      .sort((a, b) =>
        (a.collection_path || a.name).localeCompare(b.collection_path || b.name, "pt-BR")
      );
  }, [catalog]);

  const subcollectionEntities = useMemo(() => {
    if (!catalog) return [];
    return catalog.entities
      .filter((e) => e.kind === "subcollection")
      .slice()
      .sort((a, b) =>
        (a.collection_path || a.name).localeCompare(b.collection_path || b.name, "pt-BR")
      );
  }, [catalog]);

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
    scanPaused,
    enriching,
    snapshotting,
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
    browsingCollections,
    openCollectionsBrowser,
    closeCollectionsBrowser,
    browsingSubcollections,
    openSubcollectionsBrowser,
    closeSubcollectionsBrowser,
    selectEntity,
    selectField,
    selectRelationship,
    refresh,
    runScan,
    pauseScan,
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
    collectionEntities,
    subcollectionEntities,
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
