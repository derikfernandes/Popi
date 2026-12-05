/**
 * API do Data Architecture (`/api/data-architecture/*`).
 *
 * Acesso: qualquer usuário com perfil admin ativo (`users/{uid}`: active === true && role === "admin"),
 * o mesmo critério do restante de /admin e de `isAdmin()` no firestore.rules. Sem lista de e-mails.
 *
 * Cada chamada de scan lê UMA coleção com amostra pequena, para o cliente orquestrar
 * o ritmo, poder pausar entre coleções e parar limpo quando a cota diária esgota.
 */
import type { NextFunction, Request, Response, Router } from "express";
import type { DocumentSnapshot, Firestore, Query } from "firebase-admin/firestore";
import { AdminNotConfiguredError, adminConfigState, getAdmin, writeCatalogDoc } from "./adminClient.js";
import { extractShape } from "../core/shape.js";
import {
  canonicalCollectionPath,
  canonicalFromTemplate,
  collectionId,
  isSubcollectionPath,
  observationDocId,
  overlayDocId,
  safeDocId,
} from "../core/paths.js";
import { QUOTA_MESSAGE, errorText, isQuotaError } from "../core/errors.js";
import { normalizeManual, normalizeSnapshotPayload, rec, str, strArr, num } from "../core/normalize.js";
import type { CollectionObservation, ObservationStatus, OverlayKind } from "../core/types.js";

const MAX_SAMPLE = 10;
const DEFAULT_SAMPLE = 5;
const SUBCOLLECTION_PROBES = 2;
const ADMIN_CACHE_MS = 5 * 60 * 1000;

const OVERLAY_COLLECTION: Record<OverlayKind, string> = {
  collection: "da_entities",
  field: "da_fields",
  relationship: "da_relationships",
  issue: "da_issues",
};

interface AdminRequest extends Request {
  daUser?: { uid: string; email: string | null };
}

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const adminCache = new Map<string, { email: string | null; until: number }>();

function sendError(res: Response, err: unknown): void {
  if (res.headersSent) return;
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof AdminNotConfiguredError) {
    res.status(503).json({ error: err.message, code: err.code });
    return;
  }
  if (isQuotaError(err)) {
    res.status(429).json({ error: QUOTA_MESSAGE, code: "QUOTA_EXHAUSTED" });
    return;
  }
  console.error("[data-architecture]", err);
  res.status(500).json({ error: errorText(err).slice(0, 500), code: "INTERNAL" });
}

async function requireAdmin(req: AdminRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = String(req.headers.authorization || "");
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) throw new HttpError(401, "UNAUTHENTICATED", "Faça login para usar a Arquitetura de Dados.");
    const { auth, db } = await getAdmin();
    let decoded;
    try {
      decoded = await auth.verifyIdToken(token);
    } catch {
      throw new HttpError(401, "INVALID_TOKEN", "Sessão expirada ou inválida. Recarregue a página e entre novamente.");
    }
    const cached = adminCache.get(decoded.uid);
    if (cached && cached.until > Date.now()) {
      req.daUser = { uid: decoded.uid, email: cached.email };
      next();
      return;
    }
    const profile = await db.collection("users").doc(decoded.uid).get();
    const data = profile.exists ? rec(profile.data()) : {};
    if (data.active !== true || data.role !== "admin") {
      adminCache.delete(decoded.uid);
      throw new HttpError(403, "NOT_ADMIN", "Apenas administradores ativos podem acessar a Arquitetura de Dados.");
    }
    const email = str(data.email) || decoded.email || null;
    adminCache.set(decoded.uid, { email, until: Date.now() + ADMIN_CACHE_MS });
    req.daUser = { uid: decoded.uid, email };
    next();
  } catch (err) {
    sendError(res, err);
  }
}

function handler(fn: (req: AdminRequest, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    fn(req as AdminRequest, res).catch((err) => sendError(res, err));
  };
}

function docMatchesTemplate(doc: DocumentSnapshot, template: string): boolean {
  return canonicalCollectionPath(doc.ref.parent.path) === template;
}

export interface ScanCollectionResult {
  status: ObservationStatus;
  observation: CollectionObservation;
  reads_used: number;
  message: string | null;
}

/** Lê amostra + contagem + subcoleções de uma coleção. Nunca lança por cota: devolve parcial. */
export async function scanCollection(
  db: Firestore,
  collectionInput: string,
  opts: { sampleLimit?: number; observedBy?: string | null } = {}
): Promise<ScanCollectionResult> {
  const template = canonicalFromTemplate(canonicalCollectionPath(collectionInput));
  const limit = Math.max(1, Math.min(MAX_SAMPLE, Math.floor(opts.sampleLimit ?? DEFAULT_SAMPLE)));
  const sub = isSubcollectionPath(template);
  const notes: string[] = [];
  let reads = 0;
  let docs: DocumentSnapshot[] = [];
  let total: number | null = null;
  const subcollections = new Set<string>();
  let status: ObservationStatus = "ok";
  let message: string | null = null;

  const base: Query = sub ? db.collectionGroup(collectionId(template)) : db.collection(template);
  try {
    // collectionGroup pode trazer coleções homônimas em outros pais; pedimos folga e filtramos.
    const snap = await base.limit(sub ? limit * 3 : limit).get();
    reads += Math.max(1, snap.size);
    docs = snap.docs.filter((d) => !sub || docMatchesTemplate(d, template)).slice(0, limit);

    try {
      const agg = await base.count().get();
      reads += 1;
      total = agg.data().count;
      if (sub) notes.push("Contagem soma todas as subcoleções com este nome.");
    } catch (err) {
      if (isQuotaError(err)) throw err;
      notes.push(`Contagem indisponível: ${errorText(err).slice(0, 160)}`);
    }

    for (const d of docs.slice(0, SUBCOLLECTION_PROBES)) {
      const cols = await d.ref.listCollections();
      reads += 1;
      for (const c of cols) {
        if (c.id.startsWith("da_")) continue;
        subcollections.add(canonicalCollectionPath(c.path));
      }
    }
  } catch (err) {
    if (isQuotaError(err)) {
      status = "quota_exhausted";
      message = QUOTA_MESSAGE;
    } else {
      status = docs.length ? "partial" : "error";
      message = errorText(err).slice(0, 300);
    }
  }

  if (status === "ok" && docs.length === 0) status = "empty";

  const observation: CollectionObservation = {
    collection: template,
    observed_at: new Date().toISOString(),
    observed_by: opts.observedBy ?? null,
    sample_limit: limit,
    sampled_docs: docs.length,
    total_docs: total,
    status,
    fields: extractShape(docs.map((d) => (d.data() as Record<string, unknown>) ?? {})),
    subcollections: [...subcollections].sort(),
    doc_ids_sample: docs.map((d) => d.id).slice(0, 10),
    notes,
    reads_used: reads,
  };
  return { status, observation, reads_used: reads, message };
}

export interface DataArchitectureRouteDeps {
  generateContentWithFallback?: unknown;
  loadSemanticPromptTemplate?: unknown;
}

export function registerDataArchitectureRoutes(router: Router, _deps: DataArchitectureRouteDeps = {}): void {
  router.get("/health", (_req, res) => {
    res.json({ ok: true, version: 2, admin_sdk: adminConfigState() });
  });

  router.post("/me", requireAdmin, (req: Request, res: Response) => {
    res.json({ ok: true, email: (req as AdminRequest).daUser?.email ?? null });
  });

  router.post(
    "/scan/root-collections",
    requireAdmin,
    handler(async (_req, res) => {
      const { db } = await getAdmin();
      const cols = await db.listCollections();
      res.json({
        collections: cols.map((c) => c.id).filter((id) => !id.startsWith("da_")).sort(),
      });
    })
  );

  router.post(
    "/scan/collection",
    requireAdmin,
    handler(async (req, res) => {
      const body = rec(req.body);
      const collection = str(body.collection).trim();
      if (!collection || collection.split("/")[0].startsWith("da_")) {
        throw new HttpError(400, "BAD_COLLECTION", "Informe uma coleção válida (as coleções da_* não são escaneadas).");
      }
      const { db } = await getAdmin();
      const result = await scanCollection(db, collection, {
        sampleLimit: num(body.sample_limit, DEFAULT_SAMPLE),
        observedBy: req.daUser?.email ?? null,
      });
      let persisted = false;
      let persistError: string | null = null;
      if (result.observation.sampled_docs > 0 || result.status === "empty") {
        try {
          await writeCatalogDoc(db.collection("da_scan_runs").doc(observationDocId(result.observation.collection)), {
            kind: "observation",
            schema_version: 2,
            ...result.observation,
          });
          persisted = true;
        } catch (err) {
          persistError = isQuotaError(err) ? QUOTA_MESSAGE : errorText(err).slice(0, 300);
        }
      }
      res.json({
        status: result.status,
        observation: result.observation,
        subcollection_observations: [],
        persisted,
        persist_error: persistError,
        reads_used: result.reads_used,
        message: result.message,
        code: result.status === "quota_exhausted" ? "QUOTA_EXHAUSTED" : null,
      });
    })
  );

  router.post(
    "/scan/run",
    requireAdmin,
    handler(async (req, res) => {
      const b = rec(req.body);
      const id = safeDocId("run", str(b.id) || `${Date.now()}`);
      const { db } = await getAdmin();
      const doc = {
        schema_version: 2,
        mode: str(b.mode, "full").slice(0, 40),
        status: str(b.status, "completed").slice(0, 40),
        started_at: str(b.started_at) || new Date().toISOString(),
        finished_at: str(b.finished_at) || new Date().toISOString(),
        triggered_by_email: req.daUser?.email ?? null,
        collections_done: strArr(b.collections_done).slice(0, 300),
        collections_failed: strArr(b.collections_failed).slice(0, 300),
        reads_used: num(b.reads_used),
        message: str(b.message).slice(0, 500) || null,
      };
      await writeCatalogDoc(db.collection("da_scan_runs").doc(id), doc);
      res.json({ ok: true, id, run: { id, ...doc } });
    })
  );

  router.post(
    "/manual",
    requireAdmin,
    handler(async (req, res) => {
      const b = rec(req.body);
      const kind = str(b.kind) as OverlayKind;
      const key = str(b.key).trim();
      const target = OVERLAY_COLLECTION[kind];
      if (!target || !key || key.length > 500) {
        throw new HttpError(400, "BAD_MANUAL", "Item de curadoria inválido.");
      }
      const now = new Date().toISOString();
      const manual = { ...normalizeManual(b.manual), updated_by: req.daUser?.email ?? null, updated_at: now };
      const { db } = await getAdmin();
      const data: Record<string, unknown> = {
        schema_version: 2,
        overlay_kind: kind,
        key,
        manual: kind === "issue" ? { ...manual, reviewed_at: now } : manual,
      };
      await writeCatalogDoc(db.collection(target).doc(overlayDocId(key)), data, true);
      res.json({ ok: true, kind, key, manual });
    })
  );

  router.post(
    "/snapshot",
    requireAdmin,
    handler(async (req, res) => {
      const b = rec(req.body);
      const payload = normalizeSnapshotPayload(b.payload);
      if (!payload) throw new HttpError(400, "BAD_SNAPSHOT", "Snapshot sem conteúdo.");
      const size = Buffer.byteLength(JSON.stringify(payload));
      if (size > 900_000) throw new HttpError(413, "SNAPSHOT_TOO_LARGE", "Snapshot excede o limite de 1 documento.");
      const { db } = await getAdmin();
      const last = await db.collection("da_snapshots").orderBy("version", "desc").limit(1).get();
      const version = last.empty ? 1 : num(last.docs[0].get("version")) + 1;
      const id = `v2-${String(version).padStart(4, "0")}`;
      const doc = {
        schema_version: 2,
        version,
        created_at: new Date().toISOString(),
        created_by_email: req.daUser?.email ?? null,
        label: str(b.label).slice(0, 120) || null,
        payload,
      };
      await writeCatalogDoc(db.collection("da_snapshots").doc(id), doc);
      res.json({ ok: true, snapshot: { id, ...doc } });
    })
  );

  router.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "Rota não encontrada.", code: "NOT_FOUND" });
  });
}
