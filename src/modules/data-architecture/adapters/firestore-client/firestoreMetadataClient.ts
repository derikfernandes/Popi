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
} from "../../core/model/metadata.types.js";
import type { DaIssueDoc } from "../../core/model/diagnostics.types.js";
import type { DaDependencyDoc, DaUsageDoc } from "../../core/model/lineage.types.js";
import type { DaRelationshipDoc } from "../../core/model/relationships.types.js";
import type {
  IssueReviewDecision,
  MetadataRepositoryPort,
  ReviewDecision,
} from "../../core/ports/repository.port.js";
import { computeCatalogOverview } from "../../core/discovery/coverageCalculator.js";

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

/**
 * Extrai mensagem útil mesmo quando a Vercel devolve text/plain
 * (FUNCTION_INVOCATION_FAILED) em vez do JSON do Express.
 */
export async function readFetchFailure(res: Response): Promise<string> {
  const status = res.status;
  const ctype = res.headers.get("content-type") || "";
  const vercelError = res.headers.get("x-vercel-error") || "";
  const vercelId = res.headers.get("x-vercel-id") || "";
  const raw = await res.text().catch(() => "");

  let body: Record<string, unknown> | null = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = null;
    }
  }

  const parts: string[] = [];

  if (body) {
    if (typeof body.error === "string" && body.error.trim()) {
      parts.push(body.error.trim());
    } else if (body.error && typeof body.error === "object") {
      const nested = body.error as Record<string, unknown>;
      if (typeof nested.message === "string" && nested.message.trim()) {
        parts.push(nested.message.trim());
      }
    }
    if (typeof body.message === "string" && body.message.trim()) {
      if (!parts.includes(body.message.trim())) parts.push(body.message.trim());
    }
    if (typeof body.detail === "string" && body.detail.trim()) {
      parts.push(body.detail.trim());
    }
    if (typeof body.hint === "string" && body.hint.trim()) {
      parts.push(body.hint.trim());
    }
    if (typeof body.code === "string" && body.code.trim()) {
      parts.push(`code=${body.code.trim()}`);
    }
    if (
      typeof body.retry_after_seconds === "number" &&
      Number.isFinite(body.retry_after_seconds)
    ) {
      parts.push(`retry_after_seconds=${body.retry_after_seconds}`);
    }
    if (
      typeof body.reads_attempted === "number" &&
      Number.isFinite(body.reads_attempted)
    ) {
      parts.push(`reads_attempted=${body.reads_attempted}`);
    }
    if (body.private_key_debug && typeof body.private_key_debug === "object") {
      parts.push(`private_key_debug=${JSON.stringify(body.private_key_debug)}`);
    }
  }

  if (vercelError) {
    parts.push(`x-vercel-error=${vercelError}`);
  }

  if (!body && raw.trim()) {
    const snippet = raw.replace(/\s+/g, " ").trim().slice(0, 280);
    if (snippet) parts.push(snippet);
  }

  if (ctype && !/json/i.test(ctype)) {
    parts.push(`content-type=${ctype}`);
  }

  if (vercelId) {
    parts.push(`x-vercel-id=${vercelId}`);
  }

  if (!parts.length) {
    return `HTTP ${status}`;
  }

  // Prefixo com status quando a mensagem não deixa claro.
  const joined = parts.join(" — ");
  return joined.startsWith("HTTP ") ? joined : `HTTP ${status}: ${joined}`;
}

export async function fetchManifestStatus(idToken: string): Promise<Record<string, unknown>> {
  const res = await fetch("/api/data-architecture/manifest-status", {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) {
    throw new Error(await readFetchFailure(res));
  }
  return res.json();
}

export class ScanPausedError extends Error {
  readonly code = "SCAN_PAUSED";
  constructor(message = "Análise pausada.") {
    super(message);
    this.name = "ScanPausedError";
  }
}

export type ArchitectureScanOptions = {
  mode: "code_only" | "full" | "collection";
  targetCollections?: string[];
  cursorsByCollection?: Record<string, string>;
  skipCollectionIds?: string[];
  /** Mantido por compat; a UI atual só envia `manual` + `force`. */
  trigger?: "auto" | "manual";
  force?: boolean;
};

export async function triggerArchitectureScan(
  idToken: string,
  body: ArchitectureScanOptions,
  options?: { signal?: AbortSignal }
): Promise<Record<string, unknown>> {
  // AbortController só quando o usuário pausa — sem timeout automático no cliente.
  try {
    const res = await fetch("/api/data-architecture/scan", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      signal: options?.signal,
      body: JSON.stringify({
        ...body,
        trigger: body.trigger ?? "manual",
        force: body.force ?? true,
      }),
    });
    if (!res.ok) {
      throw new Error(await readFetchFailure(res));
    }
    return res.json();
  } catch (err: any) {
    if (
      err?.name === "AbortError" ||
      options?.signal?.aborted ||
      /aborted|AbortError/i.test(String(err?.message || err))
    ) {
      throw new ScanPausedError();
    }
    throw err;
  }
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
    throw new Error(await readFetchFailure(res));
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
    throw new Error(await readFetchFailure(res));
  }
  return res.json();
}

export { computeCatalogOverview };
