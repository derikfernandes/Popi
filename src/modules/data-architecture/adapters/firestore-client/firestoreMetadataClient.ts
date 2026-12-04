/**
 * Cliente Firestore no browser: leitura do catálogo + escrita apenas em `manual.*`.
 */
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  updateDoc,
  type Firestore,
} from "firebase/firestore";
import type {
  ActorRef,
  CatalogState,
  DaEntityDoc,
  DaFieldDoc,
  DaScanRunDoc,
  DaSnapshotSummary,
  GlossaryTermDoc,
  ManualEntityMetadata,
  ManualFieldMetadata,
} from "../../core/model/metadata.types";
import type { DaIssueDoc } from "../../core/model/diagnostics.types";
import type { DaDependencyDoc, DaUsageDoc } from "../../core/model/lineage.types";
import type { DaRelationshipDoc } from "../../core/model/relationships.types";
import type {
  IssueReviewDecision,
  MetadataRepositoryPort,
  ReviewDecision,
} from "../../core/ports/repository.port";
import { computeCatalogOverview } from "../../core/discovery/coverageCalculator";

export class FirestoreMetadataClient implements MetadataRepositoryPort {
  constructor(private readonly db: Firestore) {}

  async loadCatalogSnapshot(): Promise<CatalogState> {
    const [
      entitiesSnap,
      fieldsSnap,
      relsSnap,
      usagesSnap,
      depsSnap,
      issuesSnap,
      runsSnap,
      glossarySnap,
    ] = await Promise.all([
      getDocs(collection(this.db, "da_entities")),
      getDocs(collection(this.db, "da_fields")),
      getDocs(collection(this.db, "da_relationships")),
      getDocs(collection(this.db, "da_usage")),
      getDocs(collection(this.db, "da_dependencies")),
      getDocs(collection(this.db, "da_issues")),
      getDocs(query(collection(this.db, "da_scan_runs"), orderBy("started_at", "desc"), limit(20))),
      getDocs(collection(this.db, "da_glossary")),
    ]);

    let snapshots: DaSnapshotSummary[] = [];
    try {
      const snapshotsSnap = await getDocs(
        query(collection(this.db, "da_snapshots"), orderBy("created_at", "desc"), limit(50))
      );
      snapshots = snapshotsSnap.docs.map((d) => {
        const data = d.data() as DaSnapshotSummary;
        return { ...data, id: d.id };
      });
    } catch {
      // Snapshots chegam na Fase 4B; falha de índice/vazio não bloqueia o catálogo.
      snapshots = [];
    }

    return {
      entities: entitiesSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaEntityDoc),
      fields: fieldsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaFieldDoc),
      relationships: relsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaRelationshipDoc),
      usages: usagesSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaUsageDoc),
      dependencies: depsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaDependencyDoc),
      issues: issuesSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaIssueDoc),
      snapshots,
      scanRuns: runsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DaScanRunDoc),
      glossary: glossarySnap.docs.map((d) => ({ id: d.id, ...d.data() }) as GlossaryTermDoc),
      loadedAt: new Date().toISOString(),
    };
  }

  async saveManualFieldPatch(
    fieldId: string,
    patch: ManualFieldMetadata,
    actor: ActorRef
  ): Promise<void> {
    const ref = doc(this.db, "da_fields", fieldId);
    const manual: ManualFieldMetadata = {
      ...patch,
      updated_by: actor.uid,
      updated_by_name: actor.display_name || actor.email || null,
      updated_at: new Date().toISOString(),
    };
    await updateDoc(ref, { manual });
  }

  async saveManualEntityPatch(
    entityId: string,
    patch: ManualEntityMetadata,
    actor: ActorRef
  ): Promise<void> {
    const ref = doc(this.db, "da_entities", entityId);
    const manual: ManualEntityMetadata = {
      ...patch,
      updated_by: actor.uid,
      updated_by_name: actor.display_name || actor.email || null,
      updated_at: new Date().toISOString(),
    };
    await updateDoc(ref, { manual });
  }

  async reviewRelationship(
    relId: string,
    decision: ReviewDecision,
    actor: ActorRef
  ): Promise<void> {
    const ref = doc(this.db, "da_relationships", relId);
    await updateDoc(ref, {
      manual: {
        validation_status: decision.validation_status,
        technical_notes: decision.technical_notes ?? null,
        updated_by: actor.uid,
        updated_by_name: actor.display_name || actor.email || null,
        updated_at: new Date().toISOString(),
      },
    });
  }

  async reviewIssue(
    issueId: string,
    decision: IssueReviewDecision,
    actor: ActorRef
  ): Promise<void> {
    const ref = doc(this.db, "da_issues", issueId);
    await updateDoc(ref, {
      manual: {
        validation_status: decision.validation_status,
        technical_notes: decision.technical_notes ?? null,
        reviewed_by: actor.uid,
        reviewed_by_name: actor.display_name || actor.email || null,
        reviewed_at: new Date().toISOString(),
      },
    });
  }

  async upsertGlossaryTerm(term: GlossaryTermDoc, actor: ActorRef): Promise<void> {
    const ref = doc(this.db, "da_glossary", term.id);
    await updateDoc(ref, {
      ...term,
      updated_by: actor.uid,
      updated_at: new Date().toISOString(),
    }).catch(async () => {
      // create if missing — rules allow create for admin on glossary
      const { setDoc } = await import("firebase/firestore");
      await setDoc(ref, {
        ...term,
        updated_by: actor.uid,
        updated_at: new Date().toISOString(),
      });
    });
  }
}

function readApiError(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const rec = body as Record<string, unknown>;
    const detail =
      typeof rec.detail === "string" && rec.detail.trim() ? ` — ${rec.detail}` : "";
    if (typeof rec.error === "string" && rec.error.trim()) {
      return `${rec.error}${detail}`;
    }
    if (rec.error && typeof rec.error === "object") {
      const nested = rec.error as Record<string, unknown>;
      if (typeof nested.message === "string" && nested.message.trim()) {
        return `${nested.message}${detail}`;
      }
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      return `${rec.message}${detail}`;
    }
  }
  return `HTTP ${status}`;
}

export async function fetchManifestStatus(idToken: string): Promise<Record<string, unknown>> {
  const res = await fetch("/api/data-architecture/manifest-status", {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(readApiError(body, res.status));
  }
  return res.json();
}

export async function triggerArchitectureScan(
  idToken: string,
  body: {
    mode: "code_only" | "full" | "collection";
    targetCollections?: string[];
    /** `auto` respeita TTL no backend; `manual` força novo scan. */
    trigger?: "auto" | "manual";
    force?: boolean;
  }
): Promise<Record<string, unknown>> {
  const res = await fetch("/api/data-architecture/scan", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(readApiError(payload, res.status));
  }
  return res.json();
}

export async function triggerSemanticEnrichment(
  idToken: string,
  body: { maxFields?: number } = {}
): Promise<Record<string, unknown>> {
  const res = await fetch("/api/data-architecture/enrich-semantics", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error((payload as { error?: string }).error || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function triggerArchitectureSnapshot(
  idToken: string,
  body: { label?: string } = {}
): Promise<Record<string, unknown>> {
  const res = await fetch("/api/data-architecture/snapshot", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error((payload as { error?: string }).error || `HTTP ${res.status}`);
  }
  return res.json();
}

export { computeCatalogOverview };
