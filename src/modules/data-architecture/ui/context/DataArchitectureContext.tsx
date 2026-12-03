import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
} from "../../core/model/metadata.types";
import type { DaIssueDoc } from "../../core/model/diagnostics.types";
import type { DaRelationshipDoc } from "../../core/model/relationships.types";
import { computeCatalogOverview } from "../../core/discovery/coverageCalculator";
import type {
  IssueReviewDecision,
  MetadataRepositoryPort,
  ReviewDecision,
} from "../../core/ports/repository.port";
import {
  fetchManifestStatus,
  triggerArchitectureScan,
  triggerArchitectureSnapshot,
  triggerSemanticEnrichment,
} from "../../adapters/firestore-client/firestoreMetadataClient";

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
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [manifestStatus, setManifestStatus] = useState<Record<string, unknown> | null>(null);
  const [activeTab, setActiveTab] = useState<DataArchitectureTabId>("overview");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [selectedRelationshipId, setSelectedRelationshipId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [snap, status] = await Promise.all([
        repository.loadCatalogSnapshot(),
        getIdToken()
          .then((token) => fetchManifestStatus(token))
          .catch((err) => {
            console.warn("manifest-status:", err);
            return null;
          }),
      ]);
      setCatalog(snap);
      setManifestStatus(status);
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
    async (mode: "code_only" | "full" | "collection") => {
      setScanning(true);
      setError(null);
      try {
        const token = await getIdToken();
        await triggerArchitectureScan(token, { mode });
        await refresh();
      } catch (err: any) {
        setError(err?.message || String(err));
      } finally {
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
