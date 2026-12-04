/**
 * Cliente Firebase Admin com trava estrutural: escritas apenas em coleções `da_*`.
 * Credenciais nunca expostas ao frontend.
 *
 * firebase-admin é carregado via import() dinâmico — não no top-level —
 * para não derrubar o cold start do serverless (FUNCTION_INVOCATION_FAILED).
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { App } from "firebase-admin/app";
import type { Auth } from "firebase-admin/auth";
import type {
  CollectionReference,
  DocumentReference,
  Firestore,
  WriteBatch,
  WriteResult,
} from "firebase-admin/firestore";
import { stripUndefinedDeep } from "./stripUndefined.js";

const ADMIN_APP_NAME = "popi-data-architecture";

export class CatalogWriteGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogWriteGuardError";
  }
}

export interface PrivateKeyDebugInfo {
  length: number;
  starts_with_quote: boolean;
  starts_with_brace: boolean;
  has_begin_marker: boolean;
  has_end_marker: boolean;
  has_literal_backslash_n: boolean;
  has_real_newline: boolean;
}

/** Metadados seguros da env (nunca inclui o material da chave). */
export function inspectPrivateKeyEnv(raw: string | undefined): PrivateKeyDebugInfo {
  const v = raw ?? "";
  return {
    length: v.length,
    starts_with_quote: v.trimStart().startsWith('"') || v.trimStart().startsWith("'"),
    starts_with_brace: v.trimStart().startsWith("{"),
    has_begin_marker: /BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(v),
    has_end_marker: /END [A-Z0-9 ]*PRIVATE KEY/.test(v),
    has_literal_backslash_n: /\\n/.test(v),
    has_real_newline: /\n/.test(v),
  };
}

/**
 * Normaliza PEM vindo da Vercel/env:
 * - JSON completo da service account colado em PRIVATE_KEY
 * - PEM JSON-stringificado (`"-----BEGIN...\\n..."`)
 * - aspas externas
 * - `\n` literais → newlines reais
 */
export function normalizePrivateKey(raw: string): string {
  let key = raw.trim();

  if (key.startsWith("{")) {
    try {
      const parsed = JSON.parse(key) as { private_key?: unknown };
      if (typeof parsed.private_key === "string") {
        key = parsed.private_key.trim();
      }
    } catch {
      /* continua com o valor original */
    }
  }

  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    try {
      const parsed = JSON.parse(key);
      if (typeof parsed === "string") {
        key = parsed.trim();
      } else {
        key = key.slice(1, -1).trim();
      }
    } catch {
      key = key.slice(1, -1).trim();
    }
  }

  key = key
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .trim();

  if (
    !/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(key) ||
    !/END [A-Z0-9 ]*PRIVATE KEY/.test(key)
  ) {
    throw new Error(
      "Failed to parse private key: PEM markers missing (BEGIN/END PRIVATE KEY). Cole o PEM sem aspas, ou o JSON da service account inteiro."
    );
  }

  return key;
}

export function assertCatalogCollectionPath(
  collectionPath: string,
  prefix = "da_"
): void {
  const top = collectionPath.replace(/^\/+/, "").split("/")[0] || "";
  if (!top.startsWith(prefix)) {
    throw new CatalogWriteGuardError(
      `Escrita bloqueada fora do catálogo Data Architecture: "${collectionPath}" (prefixo exigido: ${prefix})`
    );
  }
}

export interface GuardedWriteBatch {
  set(
    ref: DocumentReference,
    data: Record<string, unknown>,
    options?: { merge?: boolean }
  ): GuardedWriteBatch;
  update(ref: DocumentReference, data: Record<string, unknown>): GuardedWriteBatch;
  delete(ref: DocumentReference): GuardedWriteBatch;
  commit(): Promise<WriteResult[]>;
}

export interface GuardedAdminHandles {
  app: App;
  auth: Auth;
  db: Firestore;
  guardedSet: (
    ref: DocumentReference,
    data: Record<string, unknown>,
    options?: { merge?: boolean }
  ) => Promise<WriteResult>;
  guardedUpdate: (
    ref: DocumentReference,
    data: Record<string, unknown>
  ) => Promise<WriteResult>;
  guardedDelete: (ref: DocumentReference) => Promise<WriteResult>;
  createGuardedBatch: () => GuardedWriteBatch;
  catalogCollection: (name: string) => CollectionReference;
  isConfigured: true;
}

function topCollectionIdFromRef(ref: DocumentReference): string {
  return ref.path.split("/")[0] || "";
}

function wrapBatch(batch: WriteBatch, prefix: string): GuardedWriteBatch {
  const api: GuardedWriteBatch = {
    set(ref, data, options) {
      assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
      const clean = stripUndefinedDeep(data);
      if (options?.merge) batch.set(ref, clean, { merge: true });
      else batch.set(ref, clean);
      return api;
    },
    update(ref, data) {
      assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
      batch.update(ref, stripUndefinedDeep(data));
      return api;
    },
    delete(ref) {
      assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
      batch.delete(ref);
      return api;
    },
    commit() {
      return batch.commit();
    },
  };
  return api;
}

let cached: GuardedAdminHandles | null = null;
let cachedInit: Promise<GuardedAdminHandles> | null = null;

export function isFirebaseAdminConfigured(): boolean {
  return !!(
    process.env.FIREBASE_ADMIN_PROJECT_ID &&
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL &&
    process.env.FIREBASE_ADMIN_PRIVATE_KEY
  );
}

async function loadFirebaseAdminSdk() {
  const [appMod, authMod, fsMod] = await Promise.all([
    import("firebase-admin/app"),
    import("firebase-admin/auth"),
    import("firebase-admin/firestore"),
  ]);
  return {
    cert: appMod.cert,
    getApp: appMod.getApp,
    initializeApp: appMod.initializeApp,
    getAuth: authMod.getAuth,
    getFirestore: fsMod.getFirestore,
  };
}

export async function getGuardedAdmin(options?: {
  catalogPrefix?: string;
}): Promise<GuardedAdminHandles> {
  const prefix = options?.catalogPrefix || "da_";
  if (cached) return cached;
  if (cachedInit) return cachedInit;

  cachedInit = (async () => {
    if (!isFirebaseAdminConfigured()) {
      throw new Error(
        "Firebase Admin não configurado. Defina FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL e FIREBASE_ADMIN_PRIVATE_KEY."
      );
    }

    const { cert, getApp, initializeApp, getAuth, getFirestore } =
      await loadFirebaseAdminSdk();

    const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID!;
    const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL!;
    const privateKey = normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY!);
    const databaseId = process.env.FIREBASE_ADMIN_DATABASE_ID || "(default)";

    let app: App;
    try {
      app = getApp(ADMIN_APP_NAME);
    } catch {
      app = initializeApp(
        {
          credential: cert({ projectId, clientEmail, privateKey }),
          projectId,
        },
        ADMIN_APP_NAME
      );
    }

    const db =
      databaseId && databaseId !== "(default)"
        ? getFirestore(app, databaseId)
        : getFirestore(app);
    // Defesa: Admin SDK também ignora undefined (além do strip nas writes).
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {
      /* settings já aplicados neste app (warm reuse) */
    }
    const auth = getAuth(app);

    const handles: GuardedAdminHandles = {
      app,
      auth,
      db,
      isConfigured: true,
      catalogCollection(name: string) {
        assertCatalogCollectionPath(name, prefix);
        return db.collection(name);
      },
      async guardedSet(ref, data, options) {
        assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
        const clean = stripUndefinedDeep(data);
        if (options?.merge) return ref.set(clean, { merge: true });
        return ref.set(clean);
      },
      async guardedUpdate(ref, data) {
        assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
        return ref.update(stripUndefinedDeep(data));
      },
      async guardedDelete(ref) {
        assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
        return ref.delete();
      },
      createGuardedBatch() {
        return wrapBatch(db.batch(), prefix);
      },
    };

    cached = handles;
    return handles;
  })().catch((err) => {
    cachedInit = null;
    throw err;
  });

  return cachedInit;
}

export function readCodeManifestFile(absPath: string): {
  raw: string;
  sha: string;
  json: unknown;
} {
  const raw = readFileSync(absPath, "utf8");
  const sha = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  return { raw, sha, json: JSON.parse(raw) };
}

export function __resetGuardedAdminForTests(): void {
  cached = null;
  cachedInit = null;
}
