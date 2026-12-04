/**
 * Cliente Firebase Admin com trava estrutural: escritas apenas em coleções `da_*`.
 * Credenciais nunca expostas ao frontend.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import {
  getFirestore,
  type CollectionReference,
  type DocumentReference,
  type Firestore,
  type WriteBatch,
  type WriteResult,
} from "firebase-admin/firestore";

export class CatalogWriteGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogWriteGuardError";
  }
}

/**
 * Normaliza PEM vindo da Vercel/env:
 * - remove aspas externas (usuário cola o exemplo documentado com aspas)
 * - converte `\n` literais em newlines reais
 */
export function normalizePrivateKey(raw: string): string {
  let key = raw.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1).trim();
  }
  return key.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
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
      if (options?.merge) batch.set(ref, data, { merge: true });
      else batch.set(ref, data);
      return api;
    },
    update(ref, data) {
      assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
      batch.update(ref, data);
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

export function isFirebaseAdminConfigured(): boolean {
  return !!(
    process.env.FIREBASE_ADMIN_PROJECT_ID &&
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL &&
    process.env.FIREBASE_ADMIN_PRIVATE_KEY
  );
}

export function getGuardedAdmin(options?: {
  catalogPrefix?: string;
}): GuardedAdminHandles {
  const prefix = options?.catalogPrefix || "da_";
  if (cached) return cached;

  if (!isFirebaseAdminConfigured()) {
    throw new Error(
      "Firebase Admin não configurado. Defina FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL e FIREBASE_ADMIN_PRIVATE_KEY."
    );
  }

  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID!;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL!;
  const privateKey = normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY!);
  const databaseId = process.env.FIREBASE_ADMIN_DATABASE_ID || "(default)";

  const app =
    getApps()[0] ||
    initializeApp({
      credential: cert({ projectId, clientEmail, privateKey }),
      projectId,
    });

  const db =
    databaseId && databaseId !== "(default)"
      ? getFirestore(app, databaseId)
      : getFirestore(app);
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
      if (options?.merge) return ref.set(data, { merge: true });
      return ref.set(data);
    },
    async guardedUpdate(ref, data) {
      assertCatalogCollectionPath(topCollectionIdFromRef(ref), prefix);
      return ref.update(data);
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
}
