/**
 * Rotas Data Architecture — Admin SDK apenas no backend.
 * Autorização: Firebase ID Token + role admin ativo.
 */
import type { IRouter, Request, Response, NextFunction } from "express";
import fs from "node:fs";
import path from "node:path";
import {
  getGuardedAdmin,
  inspectPrivateKeyEnv,
  isFirebaseAdminConfigured,
  readCodeManifestFile,
} from "../src/modules/data-architecture/adapters/firestore-admin/guardedAdminClient.js";
import { inspectFirestoreStructure } from "../src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.js";
import {
  loadExistingCatalog,
  loadExistingCatalogSlim,
  listRecentScanRuns,
  listSnapshotSummaries,
  upsertCatalogDocuments,
  writeArchitectureSnapshot,
  writeScanRun,
} from "../src/modules/data-architecture/adapters/firestore-admin/adminMetadataStore.js";
import {
  getCachedAdminUser,
  setCachedAdminUser,
  tokenFingerprint,
} from "../src/modules/data-architecture/adapters/firestore-admin/authAdminCache.js";
import {
  FirestoreRateLimitError,
  isFirestoreQuotaOrDeadlineError,
  ScanCancelledError,
  withFirestoreRetry,
} from "../src/modules/data-architecture/adapters/firestore-admin/firestoreRetry.js";
import { mapScanError } from "../src/modules/data-architecture/adapters/firestore-admin/scanErrorMap.js";
import {
  AUTO_SCAN_MIN_INTERVAL_MS,
  decideAutoScan,
} from "../src/modules/data-architecture/core/discovery/autoScanPolicy.js";
import { reconcileCatalog } from "../src/modules/data-architecture/core/discovery/reconciler.js";
import { buildRelationships } from "../src/modules/data-architecture/core/relationships/relationshipEngine.js";
import { buildLineageArtifacts } from "../src/modules/data-architecture/core/lineage/lineageBuilder.js";
import { runArchitectureDiagnostics } from "../src/modules/data-architecture/core/diagnostics/architectureDiagnostics.js";
import {
  applyFieldSuggestionsToCatalog,
  buildSanitizedArchitectureDigest,
} from "../src/modules/data-architecture/core/ai/semanticEnrichment.js";
import {
  buildSnapshotPayload,
  diffSnapshots,
  type ArchitectureSnapshotPayload,
} from "../src/modules/data-architecture/core/versioning/snapshotDiff.js";
import { VertexSemanticEnricher } from "../src/modules/data-architecture/adapters/vertex-ai/vertexSemanticEnricher.js";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.js";
import {
  scanRunId,
  glossaryTermId,
  snapshotId,
} from "../src/modules/data-architecture/core/model/stableIds.js";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.js";
import type {
  CatalogState,
  DaScanRunDoc,
} from "../src/modules/data-architecture/core/model/metadata.types.js";

/**
 * NÃO usar `fileURLToPath(import.meta.url)` no top-level.
 * No serverless Vercel isso pode crashar o cold start (FUNCTION_INVOCATION_FAILED
 * text/plain) antes de qualquer middleware Express — a UI só vê "HTTP 500".
 *
 * Literais abaixo ajudam o NFT/includeFiles; resolução real usa process.cwd().
 */
const MANIFEST_BASENAME = "data-architecture-code-manifest.json";
const NFT_MANIFEST_HINTS = [
  "api/data-architecture-code-manifest.json",
  "generated/data-architecture-code-manifest.json",
] as const;

function resolveManifestPath(): string {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, "api", MANIFEST_BASENAME),
    path.join(cwd, "generated", MANIFEST_BASENAME),
    path.join(cwd, MANIFEST_BASENAME),
    // Fallbacks legados (dev / layouts alternativos)
    path.join(cwd, "api", "generated", MANIFEST_BASENAME),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

type AuthedRequest = Request & {
  daUser?: { uid: string; email?: string; display_name?: string };
};

function wrapAsync(
  handler: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    void handler(req, res, next).catch((err: any) => {
      console.error("[data-architecture] unhandled:", err);
      if (!res.headersSent) {
        if (isFirestoreQuotaOrDeadlineError(err)) {
          const mapped = mapScanError(err);
          res.status(mapped.httpStatus).json(mapped.body);
          return;
        }
        res.status(500).json({
          error: err?.message || "Erro interno Data Architecture.",
          code: err?.code || null,
        });
      }
    });
  };
}

export interface DataArchitectureRouteDeps {
  generateContentWithFallback?: (
    params: { model: string; contents: any; config?: any },
    maxRetries?: number
  ) => Promise<{ text: string; modelUsed?: string }>;
  /** Carrega template editável do prompt da-semantic-enrichment (opcional). */
  loadSemanticPromptTemplate?: () => Promise<string | null>;
}

function parseBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== "string") return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || null;
}

async function requireAdminAsync(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!isFirebaseAdminConfigured()) {
      res.status(503).json({
        error:
          "Firebase Admin não configurado. Defina FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL e FIREBASE_ADMIN_PRIVATE_KEY.",
        private_key_debug: inspectPrivateKeyEnv(
          process.env.FIREBASE_ADMIN_PRIVATE_KEY
        ),
      });
      return;
    }

    const token = parseBearer(req);
    if (!token) {
      res.status(401).json({ error: "Authorization Bearer (Firebase ID Token) obrigatório." });
      return;
    }

    const admin = await getGuardedAdmin({
      catalogPrefix: popiArchitectureConfig.catalogCollectionPrefix,
    });
    // verifyIdToken = Auth API (não Firestore). Fail-fast se Auth falhar.
    const decoded = await withFirestoreRetry(() => admin.auth.verifyIdToken(token), {
      maxAttempts: 2,
      failFastOnRateLimit: true,
      label: "verifyIdToken",
    });
    const uid = decoded.uid;
    const email = (decoded.email || "").toLowerCase();
    const tokenFp = tokenFingerprint(token);

    // Cache users/{uid} — evita 1 read Firestore por request no Spark.
    let cached = getCachedAdminUser(uid, tokenFp);
    let profile: Record<string, unknown> | null = null;
    if (cached) {
      req.daUser = cached;
      next();
      return;
    }

    const userSnap = await withFirestoreRetry(
      () => admin.db.collection("users").doc(uid).get(),
      { maxAttempts: 1, failFastOnRateLimit: true, label: "users.get" }
    );
    profile = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : null;
    const isAdmin =
      !!profile && profile.active === true && profile.role === "admin";

    // Bootstrap opcional por allowlist de e-mails (sem flag tech_admin).
    const allowlist = (process.env.DATA_ARCH_ADMIN_EMAILS || process.env.DATA_ARCH_TECH_ADMIN_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const allowlisted = !!email && allowlist.includes(email);

    if (!isAdmin && !allowlisted) {
      res.status(403).json({ error: "Acesso restrito a administradores." });
      return;
    }

    const daUser = {
      uid,
      email: decoded.email || (typeof profile?.email === "string" ? profile.email : null),
      display_name:
        (typeof profile?.display_name === "string" ? profile.display_name : null) ||
        decoded.name ||
        null,
    };
    setCachedAdminUser(uid, tokenFp, daUser);
    req.daUser = daUser;
    next();
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.error("[data-architecture] auth error:", err);
    // Cota/deadline Firestore na auth NÃO é 401 — era o bug do banner amarelo.
    if (isFirestoreQuotaOrDeadlineError(err)) {
      const mapped = mapScanError(err);
      res.status(mapped.httpStatus).json(mapped.body);
      return;
    }
    // Credencial Admin inválida (aspas no PEM, \\n quebrado, chave truncada) → 503 claro.
    if (
      /DECODER routines|PEM|private key|invalid_grant|credential|Failed to parse private key|PEM markers missing/i.test(
        msg
      )
    ) {
      res.status(503).json({
        error:
          "FIREBASE_ADMIN_PRIVATE_KEY inválida. Na Vercel: cole o PEM multilinha sem aspas, ou o JSON inteiro da service account. Evite aspas externas no valor.",
        detail: msg.slice(0, 240),
        private_key_debug: inspectPrivateKeyEnv(
          process.env.FIREBASE_ADMIN_PRIVATE_KEY
        ),
      });
      return;
    }
    res.status(401).json({ error: msg || "Token inválido." });
  }
}

const requireAdmin = wrapAsync(requireAdminAsync);

function loadManifest(): {
  manifest: StaticCodeManifest | null;
  sha: string | null;
  error?: string;
  path?: string;
} {
  const manifestPath = resolveManifestPath();
  if (!fs.existsSync(manifestPath)) {
    return {
      manifest: null,
      sha: null,
      path: manifestPath,
      error:
        "Manifesto ausente no bundle serverless. Confirme vercel.json includeFiles=generated/** e npm run da:scan-code no build.",
    };
  }
  try {
    const { json, sha } = readCodeManifestFile(manifestPath);
    return { manifest: json as StaticCodeManifest, sha, path: manifestPath };
  } catch (err: any) {
    return {
      manifest: null,
      sha: null,
      path: manifestPath,
      error: err?.message || String(err),
    };
  }
}

/**
 * Registra rotas relativas no Router montado em `/api/data-architecture`
 * (ver `dataArchitectureMount.ts`).
 */
export function registerDataArchitectureRoutes(
  app: IRouter,
  deps: DataArchitectureRouteDeps = {}
): void {
  app.get(
    "/manifest-status",
    requireAdmin,
    wrapAsync(async (_req: AuthedRequest, res: Response) => {
      const { manifest, sha, error, path: manifestPath } = loadManifest();
      // Touch estático: file tracer / includeFiles deve ver os literais do manifesto.
      void NFT_MANIFEST_HINTS;
      res.json({
        configured_admin_sdk: isFirebaseAdminConfigured(),
        manifest_present: !!manifest,
        manifest_sha: sha,
        manifest_path: manifestPath || null,
        manifest_hints: NFT_MANIFEST_HINTS,
        cwd: process.cwd(),
        generated_at: manifest?.generatedAt || null,
        git_commit_sha: manifest?.gitCommitSha || null,
        entity_count: manifest?.entities?.length || 0,
        usage_count: manifest?.firestoreUsages?.length || 0,
        route_count: manifest?.routes?.length || 0,
        error: error || null,
        private_key_debug: inspectPrivateKeyEnv(
          process.env.FIREBASE_ADMIN_PRIVATE_KEY
        ),
      });
    })
  );

  app.post(
    "/scan",
    requireAdmin,
    wrapAsync(async (req: AuthedRequest, res: Response) => {
      const mode = (req.body?.mode || "full") as "code_only" | "full" | "collection";
      const trigger = req.body?.trigger === "auto" ? "auto" : "manual";
      // Manual sempre força; auto respeita TTL / scan em andamento.
      const force = trigger === "manual" || req.body?.force === true;
      const targetCollections = Array.isArray(req.body?.targetCollections)
        ? (req.body.targetCollections as string[])
        : undefined;
      // Spark: mode=collection é o caminho leve (sample 5, sem list/count).
      const collectionLight = mode === "collection";
      const sampleSizePerCollection = Math.min(
        Number(req.body?.sampleSizePerCollection) || (collectionLight ? 5 : 12),
        collectionLight ? 5 : 15
      );
      const maxTotalReads = Math.min(
        Number(req.body?.maxTotalReads) || (collectionLight ? 40 : 180),
        collectionLight ? 80 : 400
      );
      const subcollectionParentSample = Math.min(
        Number(req.body?.subcollectionParentSample) || (collectionLight ? 0 : 2),
        collectionLight ? 1 : 5
      );
      const delayBetweenCollectionsMs = Math.min(
        Math.max(
          Number(req.body?.delayBetweenCollectionsMs) || (collectionLight ? 1000 : 600),
          0
        ),
        5000
      );
      const delayBetweenReadsMs = Math.min(
        Math.max(
          Number(req.body?.delayBetweenReadsMs) || (collectionLight ? 1000 : 500),
          0
        ),
        5000
      );
      const skipCollectionIds = Array.isArray(req.body?.skipCollectionIds)
        ? (req.body.skipCollectionIds as string[])
        : undefined;

      const startedAt = new Date().toISOString();
      const runId = scanRunId(startedAt, `${req.daUser!.uid}:${mode}:${Date.now()}`);
      const { manifest, sha, error: manifestError } = loadManifest();

      if (!manifest) {
        res.status(500).json({ error: manifestError || "Manifesto indisponível." });
        return;
      }

      let admin;
      try {
        admin = await getGuardedAdmin({
          catalogPrefix: popiArchitectureConfig.catalogCollectionPrefix,
        });
      } catch (err: any) {
        const msg = err?.message || String(err);
        res.status(503).json({
          error:
            "FIREBASE_ADMIN_* inválido ou ausente. Confira PROJECT_ID, CLIENT_EMAIL e PRIVATE_KEY (PEM sem aspas ou JSON da service account).",
          detail: msg.slice(0, 240),
          private_key_debug: inspectPrivateKeyEnv(
            process.env.FIREBASE_ADMIN_PRIVATE_KEY
          ),
        });
        return;
      }

      if (!force) {
        const recentRuns = await listRecentScanRuns(admin, 20);
        const entityProbe = await withFirestoreRetry(
          () => admin.catalogCollection("da_entities").limit(1).get(),
          { label: "da_entities.probe" }
        ) as { empty: boolean };
        const catalogProbe: CatalogState = {
          // Só precisamos saber se há entidades; o conteúdo não entra na política.
          entities: entityProbe.empty
            ? []
            : [{ id: "probe", kind: "collection", name: "probe" } as CatalogState["entities"][number]],
          fields: [],
          scanRuns: recentRuns,
          glossary: [],
          loadedAt: startedAt,
        };
        const decision = decideAutoScan({
          catalog: catalogProbe,
          preferredMode: mode,
          manifestSha: sha,
          force: false,
          minIntervalMs: AUTO_SCAN_MIN_INTERVAL_MS,
        });
        if (!decision.shouldScan) {
          res.json({
            skipped: true,
            reason: decision.reason,
            trigger,
            run: decision.lastRun,
            summary: null,
          });
          return;
        }
      }

      const runBase: DaScanRunDoc = {
        id: runId,
        mode,
        status: "running",
        triggered_by: req.daUser!.uid,
        triggered_by_email: req.daUser!.email || null,
        started_at: startedAt,
        reads_consumed: 0,
        max_reads: maxTotalReads,
        entities_upserted: 0,
        fields_upserted: 0,
        target_collections: targetCollections || null,
        code_manifest_sha: sha,
        code_manifest_generated_at: manifest.generatedAt,
        errors: [],
      };

      // Pause no cliente = abort do fetch → conexão fecha → marcamos cancelled em da_scan_runs.
      const scanAbort = new AbortController();
      const onClientGone = () => {
        // Evita abortar após resposta OK (close também dispara no fim normal).
        if (!res.writableEnded && !res.headersSent) scanAbort.abort();
      };
      req.on("aborted", onClientGone);
      req.on("close", onClientGone);

      if (collectionLight && !targetCollections?.length) {
        res.status(400).json({
          error: "mode=collection exige targetCollections com ao menos 1 id.",
          code: "TARGET_REQUIRED",
        });
        return;
      }

      let readsAttempted = 0;
      try {
        await writeScanRun(admin, runBase);

        // Sample ANTES de reler catálogo — no Spark o load paralelo estourava a taxa.
        let observation = null;
        if (mode === "full" || mode === "collection") {
          observation = await inspectFirestoreStructure(admin.db, popiArchitectureConfig, {
            targetCollections: mode === "collection" ? targetCollections : undefined,
            sampleSizePerCollection,
            subcollectionParentSample,
            maxTotalReads,
            delayBetweenCollectionsMs,
            delayBetweenReadsMs,
            skipCollectionIds,
            skipCount: collectionLight || req.body?.skipCount === true,
            skipListRootCollections: collectionLight,
            cursorsByCollection: req.body?.cursorsByCollection || undefined,
            signal: scanAbort.signal,
          });
          readsAttempted = observation.reads_consumed;
        }

        const existing =
          mode === "code_only"
            ? {
                entities: [],
                fields: [],
                relationships: [],
                usages: [],
                dependencies: [],
                issues: [],
              }
            : collectionLight
              ? await loadExistingCatalogSlim(admin.db)
              : await loadExistingCatalog(admin.db);

        // Para code_only ainda carregamos existing para preservar manual se já houver catálogo
        const existingForMerge =
          mode === "code_only" ? await loadExistingCatalogSlim(admin.db) : existing;

        const reconciled = reconcileCatalog({
          config: popiArchitectureConfig,
          manifest,
          observation,
          existingEntities: existingForMerge.entities,
          existingFields: existingForMerge.fields,
        });

        const relationships = collectionLight
          ? []
          : buildRelationships({
              config: popiArchitectureConfig,
              entities: reconciled.entities,
              fields: reconciled.fields,
              manifest,
              existingRelationships: existingForMerge.relationships,
            });

        const lineage = collectionLight
          ? {
              uiEntities: [] as typeof reconciled.entities,
              usages: [] as never[],
              dependencies: [] as never[],
            }
          : buildLineageArtifacts({
              config: popiArchitectureConfig,
              entities: reconciled.entities,
              fields: reconciled.fields,
              relationships,
              manifest,
              existingUsages: existingForMerge.usages,
              existingDependencies: existingForMerge.dependencies,
            });

        const entitiesForUpsert = collectionLight
          ? reconciled.entities
          : [...reconciled.entities, ...lineage.uiEntities];

        const issues = collectionLight
          ? []
          : runArchitectureDiagnostics({
              config: popiArchitectureConfig,
              entities: entitiesForUpsert,
              fields: reconciled.fields,
              relationships,
              usages: lineage.usages,
              dependencies: lineage.dependencies,
              existingIssues: existingForMerge.issues,
            });

        const upserted = await upsertCatalogDocuments(
          admin,
          entitiesForUpsert,
          reconciled.fields,
          relationships,
          lineage.usages,
          lineage.dependencies,
          issues,
          collectionLight
            ? {
                entitiesAndFieldsOnly: true,
                knownEntityIds: new Set(existingForMerge.entities.map((e) => e.id)),
                knownFieldIds: new Set(existingForMerge.fields.map((f) => f.id)),
              }
            : undefined
        );

        const finishedAt = new Date().toISOString();
        const finalStatus =
          observation?.status === "partial_budget_reached"
            ? "partial_budget_reached"
            : "completed";

        const avgCoverage =
          observation && observation.collections.length
            ? Math.round(
                observation.collections.reduce((s, c) => s + c.coverage_pct, 0) /
                  observation.collections.length
              )
            : 0;

        const done: DaScanRunDoc = {
          ...runBase,
          status: finalStatus,
          finished_at: finishedAt,
          duration_ms: Date.parse(finishedAt) - Date.parse(startedAt),
          reads_consumed: observation?.reads_consumed || 0,
          entities_upserted: upserted.entities_upserted,
          fields_upserted: upserted.fields_upserted,
          relationships_upserted: upserted.relationships_upserted,
          usages_upserted: upserted.usages_upserted,
          dependencies_upserted: upserted.dependencies_upserted,
          issues_upserted: upserted.issues_upserted,
          cursors_by_collection: observation?.cursors_by_collection || null,
          coverage_summary: observation
            ? {
                collections_observed: observation.collections.length,
                collections_empty: observation.collections.filter((c) => c.total_docs === 0)
                  .length,
                avg_coverage_pct: avgCoverage,
              }
            : null,
          errors: observation?.notes?.length ? observation.notes : null,
        };
        await writeScanRun(admin, done);

        res.json({
          run: done,
          summary: {
            entities: entitiesForUpsert.length,
            fields: reconciled.fields.length,
            relationships: relationships.length,
            usages: lineage.usages.length,
            dependencies: lineage.dependencies.length,
            issues: issues.length,
            mode,
          },
        });
      } catch (err: any) {
        console.error("[data-architecture] scan error:", err);
        const msg = err?.message || String(err);
        const cancelled =
          err instanceof ScanCancelledError ||
          err?.code === "SCAN_CANCELLED" ||
          scanAbort.signal.aborted;
        const readsFromErr =
          err instanceof FirestoreRateLimitError
            ? err.reads_attempted
            : typeof err?.reads_attempted === "number"
              ? err.reads_attempted
              : readsAttempted;
        const failed: DaScanRunDoc = {
          ...runBase,
          status: cancelled ? "cancelled" : "failed",
          finished_at: new Date().toISOString(),
          reads_consumed: readsFromErr,
          errors: [msg],
        };
        try {
          await writeScanRun(admin, failed);
        } catch {
          /* ignore secondary — não piorar taxa */
        }
        if (res.headersSent || res.writableEnded) return;
        if (
          /DECODER routines|PEM|private key|invalid_grant|credential|Failed to parse private key|PEM markers missing|Firebase Admin não configurado/i.test(
            msg
          )
        ) {
          res.status(503).json({
            error:
              "FIREBASE_ADMIN_* inválido ou ausente. Confira PROJECT_ID, CLIENT_EMAIL e PRIVATE_KEY (PEM sem aspas ou JSON da service account).",
            detail: msg.slice(0, 240),
            private_key_debug: inspectPrivateKeyEnv(
              process.env.FIREBASE_ADMIN_PRIVATE_KEY
            ),
            run: failed,
            reads_attempted: readsFromErr,
          });
          return;
        }
        const mapped = mapScanError(cancelled ? new ScanCancelledError(msg) : err);
        res.status(mapped.httpStatus).json({
          ...mapped.body,
          reads_attempted: mapped.body.reads_attempted ?? readsFromErr,
          run: failed,
        });
      } finally {
        req.off("aborted", onClientGone);
        req.off("close", onClientGone);
      }
    })
  );

  app.post(
    "/enrich-semantics",
    requireAdmin,
    wrapAsync(async (req: AuthedRequest, res: Response) => {
      if (!deps.generateContentWithFallback) {
        res.status(503).json({
          error: "Enriquecimento semântico indisponível (Vertex AI não injetado).",
        });
        return;
      }

      try {
        const admin = await getGuardedAdmin({
          catalogPrefix: popiArchitectureConfig.catalogCollectionPrefix,
        });
        const catalog = await loadExistingCatalog(admin.db);
        if (!catalog.fields.length) {
          res.status(400).json({
            error: "Catálogo vazio. Execute um scan antes do enriquecimento semântico.",
          });
          return;
        }

        const maxFields = Math.min(Number(req.body?.maxFields) || 60, 100);
        const digest = buildSanitizedArchitectureDigest({
          config: popiArchitectureConfig,
          entities: catalog.entities,
          fields: catalog.fields,
          maxFields,
        });

        const promptTemplate =
          (deps.loadSemanticPromptTemplate
            ? await deps.loadSemanticPromptTemplate()
            : null) || undefined;

        const enricher = new VertexSemanticEnricher({
          generateContentWithFallback: deps.generateContentWithFallback,
          promptTemplate,
        });

        const suggestions = await enricher.enrichCatalogBatch(digest);
        const suggestedAt = new Date().toISOString();
        const updatedFields = applyFieldSuggestionsToCatalog(
          catalog.fields,
          suggestions.field_suggestions,
          suggestedAt
        );

        // Persiste apenas ai_suggested nos campos tocados (merge sem tocar manual)
        const touched = updatedFields.filter((f) =>
          suggestions.field_suggestions.some((s) => s.field_id === f.id)
        );
        if (touched.length) {
          await upsertCatalogDocuments(
            admin,
            [],
            touched,
            [],
            [],
            [],
            []
          );
        }

        // Glossário sugerido (create/merge sem sobrescrever definição humana se já existir)
        let glossary_upserted = 0;
        for (const term of suggestions.glossary_suggestions.slice(0, 30)) {
          const id = glossaryTermId(term.term);
          const ref = admin.catalogCollection("da_glossary").doc(id);
          const existing = await ref.get();
          if (existing.exists) continue;
          await admin.guardedSet(
            ref,
            {
              id,
              term: term.term,
              definition: term.definition,
              aliases: term.aliases || [],
              updated_by: req.daUser!.uid,
              updated_at: suggestedAt,
            },
            { merge: true }
          );
          glossary_upserted += 1;
        }

        res.json({
          ok: true,
          field_suggestions: suggestions.field_suggestions.length,
          glossary_suggestions: suggestions.glossary_suggestions.length,
          equivalence_suggestions: suggestions.equivalence_suggestions.length,
          glossary_upserted,
          rejected_count: suggestions.rejected_count,
          notes: suggestions.notes,
          model_used: suggestions.model_used,
          digest_field_count: digest.fields.length,
        });
      } catch (err: any) {
        console.error("[data-architecture] enrich-semantics error:", err);
        res.status(500).json({ error: err?.message || "Falha no enriquecimento semântico" });
      }
    })
  );

  app.post(
    "/snapshot",
    requireAdmin,
    wrapAsync(async (req: AuthedRequest, res: Response) => {
      try {
        const admin = await getGuardedAdmin({
          catalogPrefix: popiArchitectureConfig.catalogCollectionPrefix,
        });
        const catalog = await loadExistingCatalog(admin.db);
        if (!catalog.entities.length && !catalog.fields.length) {
          res.status(400).json({
            error: "Catálogo vazio. Execute um scan antes de publicar snapshot.",
          });
          return;
        }

        const previous = await listSnapshotSummaries(admin.db);
        const nextVersion = (previous[0]?.version || 0) + 1;
        const createdAt = new Date().toISOString();
        const id = snapshotId(nextVersion, createdAt);
        const label =
          typeof req.body?.label === "string" && req.body.label.trim()
            ? req.body.label.trim().slice(0, 120)
            : null;

        const payload = buildSnapshotPayload({
          version: nextVersion,
          created_at: createdAt,
          label,
          entities: catalog.entities,
          fields: catalog.fields,
          relationships: catalog.relationships,
          issues: catalog.issues,
        });

        let diff_from_previous: Record<string, unknown> | null = null;
        const prevPayload = previous[0]?.payload
          ? (previous[0].payload as unknown as ArchitectureSnapshotPayload)
          : null;
        if (prevPayload && prevPayload.entities && prevPayload.fields) {
          diff_from_previous = diffSnapshots(
            prevPayload,
            payload
          ) as unknown as Record<string, unknown>;
        }

        const written = await writeArchitectureSnapshot(admin, {
          id,
          version: nextVersion,
          created_at: createdAt,
          created_by: req.daUser!.uid,
          created_by_email: req.daUser!.email || null,
          label,
          metrics: payload.metrics,
          diff_from_previous,
          payload: payload as unknown as Record<string, unknown>,
        });

        res.json({
          ok: true,
          snapshot: {
            id: written.id,
            version: nextVersion,
            created_at: createdAt,
            label,
            chunked: written.chunked,
            metrics: payload.metrics,
            has_diff: !!diff_from_previous,
          },
        });
      } catch (err: any) {
        console.error("[data-architecture] snapshot error:", err);
        res.status(500).json({ error: err?.message || "Falha ao publicar snapshot" });
      }
    })
  );
}
