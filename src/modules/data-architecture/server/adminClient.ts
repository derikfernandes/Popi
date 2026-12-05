/**
 * Firebase Admin para o Data Architecture.
 * - firebase-admin é importado sob demanda (não pesa no cold start de api/index.ts).
 * - Toda escrita passa por `writeCatalogDoc`, que só aceita coleções `da_*`.
 * - Com FIRESTORE_EMULATOR_HOST definido (testes locais), inicializa sem credencial.
 */
import type { Auth } from "firebase-admin/auth";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";

const APP_NAME = "popi-data-architecture-v2";

export class AdminNotConfiguredError extends Error {
  code = "ADMIN_SDK_NOT_CONFIGURED";
}

export function normalizePrivateKey(raw: string): string {
  let key = raw.trim();
  if (key.startsWith("{")) {
    try {
      const parsed = JSON.parse(key) as { private_key?: unknown };
      if (typeof parsed.private_key === "string") key = parsed.private_key.trim();
    } catch {
      /* segue com o valor original */
    }
  }
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    try {
      const parsed = JSON.parse(key);
      key = typeof parsed === "string" ? parsed.trim() : key.slice(1, -1).trim();
    } catch {
      key = key.slice(1, -1).trim();
    }
  }
  key = key.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
  if (!/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(key) || !/END [A-Z0-9 ]*PRIVATE KEY/.test(key)) {
    throw new AdminNotConfiguredError(
      "FIREBASE_ADMIN_PRIVATE_KEY inválida: faltam os marcadores BEGIN/END PRIVATE KEY."
    );
  }
  return key;
}

export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.filter((v) => v !== undefined).map(stripUndefined) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

export function assertCatalogPath(path: string): void {
  const top = path.replace(/^\/+/, "").split("/")[0] ?? "";
  if (!top.startsWith("da_")) {
    throw new Error(`Escrita bloqueada fora das coleções da_*: "${path}"`);
  }
}

export interface AdminHandles {
  db: Firestore;
  auth: Auth;
}

let initPromise: Promise<AdminHandles> | null = null;

export function adminConfigState(): "credentials" | "emulator" | "missing" {
  if (
    process.env.FIREBASE_ADMIN_PROJECT_ID &&
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL &&
    process.env.FIREBASE_ADMIN_PRIVATE_KEY
  ) {
    return "credentials";
  }
  if (process.env.FIRESTORE_EMULATOR_HOST) return "emulator";
  return "missing";
}

export function getAdmin(): Promise<AdminHandles> {
  if (!initPromise) {
    initPromise = (async () => {
      const state = adminConfigState();
      if (state === "missing") {
        throw new AdminNotConfiguredError(
          "Firebase Admin não configurado no servidor (FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, FIREBASE_ADMIN_PRIVATE_KEY)."
        );
      }
      const [appMod, authMod, fsMod] = await Promise.all([
        import("firebase-admin/app"),
        import("firebase-admin/auth"),
        import("firebase-admin/firestore"),
      ]);
      let app;
      try {
        app = appMod.getApp(APP_NAME);
      } catch {
        if (state === "credentials") {
          const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID!;
          app = appMod.initializeApp(
            {
              credential: appMod.cert({
                projectId,
                clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL!,
                privateKey: normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY!),
              }),
              projectId,
            },
            APP_NAME
          );
        } else {
          app = appMod.initializeApp(
            { projectId: process.env.GCLOUD_PROJECT || process.env.FIREBASE_ADMIN_PROJECT_ID || "demo-popi" },
            APP_NAME
          );
        }
      }
      const databaseId = process.env.FIREBASE_ADMIN_DATABASE_ID || "(default)";
      const db = databaseId !== "(default)" ? fsMod.getFirestore(app, databaseId) : fsMod.getFirestore(app);
      try {
        db.settings({ ignoreUndefinedProperties: true });
      } catch {
        /* já configurado em invocação anterior */
      }
      return { db, auth: authMod.getAuth(app) };
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export async function writeCatalogDoc(
  ref: DocumentReference,
  data: Record<string, unknown>,
  merge = false
): Promise<void> {
  assertCatalogPath(ref.path);
  const clean = stripUndefined(data);
  if (merge) await ref.set(clean, { merge: true });
  else await ref.set(clean);
}
