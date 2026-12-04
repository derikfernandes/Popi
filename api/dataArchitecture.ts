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
  listRecentScanRuns,
  listSnapshotSummaries,
  upsertCatalogDocuments,
  writeArchitectureSnapshot,
  writeScanRun,
} from "../src/modules/data-architecture/adapters/firestore-admin/adminMetadataStore.js";
import {
  getCachedAdminUser,
  isEmailAllowlisted,
  parseAdminEmailAllowlist,
  setCachedAdminUser,
  tokenFingerprint,
} from "../src/modules/data-architecture/adapters/firestore-admin/authAdminCache.js";
import {
  FirestoreRateLimitError,
  isFirestoreQuotaOrDeadlineError,
  ScanCancelledError,
  withFirestoreRetry,
} from "../src/modules/data-architecture/adapters/firestore-admin/firestoreRetry.js";
import {
  isRateLimitCircuitOpen,
  isRateLimitWarm,
  markRateLimitCircuitOpen,
  rateLimitCircuitRemainingSeconds,
} from "../src/modules/data-architecture/adapters/firestore-admin/rateLimitCircuit.js";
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
  daUser?: {
    uid: string;
    email?: string | null;
    display_name?: string | null;
    auth_source?: string;
  };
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

    // Circuit aberto = taxa já estourou; zero touches Firestore.
    if (isRateLimitCircuitOpen()) {
      const retry = rateLimitCircuitRemainingSeconds();
      res.status(429).json({
        error: `Limite de taxa ativo (circuit). Aguarde ~${Math.max(5, Math.ceil(retry / 60))}–10 minutos — nenhuma leitura Firestore foi feita neste request.`,
        code: "FIRESTORE_RATE_LIMITED",
        stage: "auth.circuit",
        failing_op: "auth.circuit",
        reads_attempted: 0,
        retry_after_seconds: retry,
        hint: "Taxa bloqueando login admin. Configure DATA_ARCH_ADMIN_EMAILS para autorizar sem ler users/{uid}.",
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
    // verifyIdToken = Auth API (não Firestore).
    const decoded = await withFirestoreRetry(() => admin.auth.verifyIdToken(token), {
      maxAttempts: 2,
      failFastOnRateLimit: true,
      label: "auth.verifyIdToken",
      readsAttempted: 0,
    });
    const uid = decoded.uid;
    // E-mail do ID token Firebase Auth — allowlist deve bater EXATO (case-insensitive).
    const email = (decoded.email || "").trim().toLowerCase();
    const tokenFp = tokenFingerprint(token);
    const allowlist = parseAdminEmailAllowlist();
    const allowlisted = isEmailAllowlisted(email, allowlist);

    // Cache hit → zero Firestore.
    const cached = getCachedAdminUser(uid, tokenFp);
    if (cached) {
      req.daUser = cached;
      next();
      return;
    }

    // Allowlist ANTES de users/{uid} — zero reads Firestore no path admin.
    if (allowlisted) {
      const daUser = {
        uid,
        email: decoded.email || email || null,
        display_name: decoded.name || null,
        auth_source: "allowlist" as const,
      };
      setCachedAdminUser(uid, tokenFp, daUser);
      req.daUser = daUser;
      next();
      return;
    }

    // Sem allowlist: precisa ler users/{uid} (1ª op Firestore típica com reads_attempted=0).
    let profile: Record<string, unknown> | null = null;
    try {
      const userSnap = await withFirestoreRetry(
        () => admin.db.collection("users").doc(uid).get(),
        {
          maxAttempts: 1,
          failFastOnRateLimit: true,
          label: "auth.users.get",
          readsAttempted: 0,
        }
      );
      profile = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : null;
    } catch (err) {
      if (isFirestoreQuotaOrDeadlineError(err)) {
        markRateLimitCircuitOpen("auth.users.get", 600);
        const mapped = mapScanError(
          err instanceof FirestoreRateLimitError
            ? err
            : new FirestoreRateLimitError(
                err instanceof Error ? err.message : String(err),
                { reads_attempted: 0, stage: "auth.users.get", label: "auth.users.get" }
              )
        );
        res.status(mapped.httpStatus).json(mapped.body);
        return;
      }
      throw err;
    }

    const isAdmin =
      !!profile && profile.active === true && profile.role === "admin";

    if (!isAdmin) {
      res.status(403).json({
        error: "Acesso restrito a administradores.",
        hint: "Ou defina DATA_ARCH_ADMIN_EMAILS para autorizar sem ler users/{uid}.",
      });
      return;
    }

    const daUser = {
      uid,
      email: decoded.email || (typeof profile?.email === "string" ? profile.email : null),
      display_name:
        (typeof profile?.display_name === "string" ? profile.display_name : null) ||
        decoded.name ||
        null,
      auth_source: "users_doc" as const,
    };
    setCachedAdminUser(uid, tokenFp, daUser);
    req.daUser = daUser;
    next();
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.error("[data-architecture] auth error:", err);
    if (isFirestoreQuotaOrDeadlineError(err)) {
      markRateLimitCircuitOpen(
        err instanceof FirestoreRateLimitError
          ? err.stage || err.label || "auth"
          : "auth",
        600
      );
      const mapped = mapScanError(
        err instanceof FirestoreRateLimitError
          ? err
          : new FirestoreRateLimitError(msg, {
              reads_attempted: 0,
              stage: "auth",
              label: "auth",
            })
      );
      res.status(mapped.httpStatus).json(mapped.body);
      return;
    }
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
      const codeOnlyLight = mode === "code_only";
      /** code_only + collection: zero da_* até depois do manifesto/reconcile. */
      const deferCatalogIo = collectionLight || codeOnlyLight;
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
          Number(req.body?.delayBetweenCollectionsMs) || (collectionLight ? 1500 : 600),
          0
        ),
        8000
      );
      const delayBetweenReadsMs = Math.min(
        Math.max(
          Number(req.body?.delayBetweenReadsMs) || (collectionLight ? 2000 : 500),
          0
        ),
        8000
      );
      // Taxa quente (soft circuit) → pausa maior antes do 1º sample.
      const preFirstReadDelayMs = Math.min(
        Math.max(
          Number(req.body?.preFirstReadDelayMs) ||
            (collectionLight ? (isRateLimitWarm() ? 6000 : 3500) : isRateLimitWarm() ? 4000 : 0),
          0
        ),
        15_000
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

      // code_only/collection: nunca probe da_* no gate (isso 429 com reads=0).
      // Só full (e force=false) consulta runs/entities — UI atual sempre manda force=true.
      if (!force && mode === "full") {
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

      // Circuit: não iniciar scan (nem writeScanRun) se taxa já aberta.
      if (isRateLimitCircuitOpen()) {
        const retry = rateLimitCircuitRemainingSeconds();
        res.status(429).json({
          error: `Limite de taxa ativo (circuit). Aguarde ~${Math.max(5, Math.ceil(retry / 60))}–10 minutos.`,
          code: "FIRESTORE_RATE_LIMITED",
          stage: "scan.circuit",
          failing_op: "scan.circuit",
          reads_attempted: 0,
          retry_after_seconds: retry,
        });
        return;
      }

      let readsAttempted = 0;
      try {
        // Collection/code_only: ZERO da_* antes do manifesto+reconcile (nem writeScanRun).
        // Full: ainda registra run "running" (1 write) antes do sample.
        if (!deferCatalogIo) {
          await writeScanRun(admin, runBase);
        }

        // Sample ANTES de qualquer load de catálogo (só full/collection).
        let observation = null;
        if (mode === "full" || mode === "collection") {
          // Re-checa circuit imediatamente antes do 1º sample.
          if (isRateLimitCircuitOpen()) {
            const retry = rateLimitCircuitRemainingSeconds();
            res.status(429).json({
              error: `Limite de taxa ativo (circuit) antes do sample. Aguarde ~${Math.max(5, Math.ceil(retry / 60))}–10 minutos.`,
              code: "FIRESTORE_RATE_LIMITED",
              stage: "scan.circuit.pre_sample",
              failing_op: "scan.circuit.pre_sample",
              reads_attempted: 0,
              retry_after_seconds: retry,
              hint: "Taxa ainda quente — não iniciou query sample.",
            });
            return;
          }
          observation = await inspectFirestoreStructure(admin.db, popiArchitectureConfig, {
            targetCollections: mode === "collection" ? targetCollections : undefined,
            sampleSizePerCollection,
            subcollectionParentSample,
            maxTotalReads,
            delayBetweenCollectionsMs,
            delayBetweenReadsMs,
            preFirstReadDelayMs,
            skipCollectionIds,
            skipCount: collectionLight || req.body?.skipCount === true,
            skipListRootCollections: collectionLight,
            cursorsByCollection: req.body?.cursorsByCollection || undefined,
            signal: scanAbort.signal,
          });
          readsAttempted = observation.reads_consumed;
        }

        // code_only/collection: manifesto + reconcile em memória (sem reler da_*).
        // Full: carrega catálogo serial após o sample.
        const emptyExisting = {
          entities: [] as Awaited<ReturnType<typeof loadExistingCatalog>>["entities"],
          fields: [] as Awaited<ReturnType<typeof loadExistingCatalog>>["fields"],
          relationships: [] as Awaited<ReturnType<typeof loadExistingCatalog>>["relationships"],
          usages: [] as Awaited<ReturnType<typeof loadExistingCatalog>>["usages"],
          dependencies: [] as Awaited<ReturnType<typeof loadExistingCatalog>>["dependencies"],
          issues: [] as Awaited<ReturnType<typeof loadExistingCatalog>>["issues"],
        };
        const existing = deferCatalogIo
          ? emptyExisting
          : await loadExistingCatalog(admin.db);

        const existingForMerge = existing;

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

        // Só agora writes: collection = entities/fields; code_only = catálogo completo sem selects.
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
                skipExistingLookups: true,
                knownEntityIds: new Set(),
                knownFieldIds: new Set(),
                commitDelayMs: 400,
              }
            : codeOnlyLight
              ? {
                  skipExistingLookups: true,
                  knownEntityIds: new Set(),
                  knownFieldIds: new Set(),
                  commitDelayMs: 600,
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
