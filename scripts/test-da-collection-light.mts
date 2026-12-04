#!/usr/bin/env tsx
/**
 * Mode collection leve: sem listCollections/count, fail-fast taxa, auth cache.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clearAdminAuthCache,
  getCachedAdminUser,
  setCachedAdminUser,
  tokenFingerprint,
} from "../src/modules/data-architecture/adapters/firestore-admin/authAdminCache.ts";
import {
  FirestoreRateLimitError,
  isFirestoreQuotaError,
  suggestedRetryAfterSeconds,
  withFirestoreRetry,
} from "../src/modules/data-architecture/adapters/firestore-admin/firestoreRetry.ts";
import { mapScanError } from "../src/modules/data-architecture/adapters/firestore-admin/scanErrorMap.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

async function run() {
  console.log("1. Fail-fast em RESOURCE_EXHAUSTED (sem retry loop)...");
  {
    let attempts = 0;
    await assert.rejects(
      () =>
        withFirestoreRetry(
          async () => {
            attempts += 1;
            throw new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.");
          },
          { failFastOnRateLimit: true, maxAttempts: 1, readsAttempted: 3, label: "sample:x" }
        ),
      (err: unknown) => {
        assert.ok(err instanceof FirestoreRateLimitError);
        assert.equal((err as FirestoreRateLimitError).reads_attempted, 3);
        return true;
      }
    );
    assert.equal(attempts, 1);
  }

  console.log("2. mapScanError → 5–10 min + reads_attempted...");
  {
    const mapped = mapScanError(
      new FirestoreRateLimitError("8 RESOURCE_EXHAUSTED", { reads_attempted: 2 })
    );
    assert.equal(mapped.httpStatus, 429);
    assert.equal(mapped.body.code, "FIRESTORE_RATE_LIMITED");
    assert.match(mapped.body.error, /5–10 minutos|Aguarde/i);
    assert.equal(mapped.body.reads_attempted, 2);
    assert.ok((mapped.body.retry_after_seconds ?? 0) >= 300);
  }
  assert.equal(
    suggestedRetryAfterSeconds(new Error("8 RESOURCE_EXHAUSTED")),
    600
  );
  assert.equal(isFirestoreQuotaError(new FirestoreRateLimitError("x")), true);

  console.log("3. Auth cache...");
  clearAdminAuthCache();
  const fp = tokenFingerprint("abcdefghijklmnopXXXXXXXXtokenend");
  assert.equal(getCachedAdminUser("u1", fp), null);
  setCachedAdminUser("u1", fp, {
    uid: "u1",
    email: "a@x.com",
    display_name: "A",
    auth_source: "allowlist",
  });
  assert.equal(getCachedAdminUser("u1", fp)?.email, "a@x.com");
  assert.equal(getCachedAdminUser("u1", "other"), null);

  console.log("4. Scanner collection: skip list/count...");
  const scanner = read(
    "src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts"
  );
  assert.match(scanner, /skipListRootCollections/);
  assert.match(scanner, /skipCount/);
  assert.match(scanner, /Sem listCollections raiz/);
  assert.match(scanner, /failFastOnRateLimit: true/);
  assert.match(scanner, /maxAttempts: 1/);

  console.log("5. API collection light defaults...");
  const api = read("api/dataArchitecture.ts");
  assert.match(api, /collectionLight/);
  assert.match(api, /deferCatalogIo/);
  assert.doesNotMatch(api, /loadExistingCatalogSlim/);
  assert.match(api, /entitiesAndFieldsOnly/);
  assert.match(api, /skipExistingLookups/);
  assert.match(api, /getCachedAdminUser/);
  assert.match(api, /sampleSizePerCollection\) \|\| \(collectionLight \? 5/);
  assert.match(api, /reads_attempted/);
  assert.match(api, /TARGET_REQUIRED/);

  console.log("6. Store slim serial (sem Promise.all no catálogo)...");
  const store = read(
    "src/modules/data-architecture/adapters/firestore-admin/adminMetadataStore.ts"
  );
  assert.match(store, /loadExistingCatalogSlim/);
  assert.match(store, /skipExistingLookups/);
  assert.doesNotMatch(
    store.slice(store.indexOf("export async function loadExistingCatalog")),
    /Promise\.all\(\[\s*loadAll/
  );

  console.log("7. UI 5–10 min + auth stage...");
  const overview = read("src/modules/data-architecture/ui/tabs/OverviewTab.tsx");
  assert.match(overview, /5–10 min/);
  assert.match(overview, /sample:NOME|auth\.\*|DATA_ARCH_ADMIN_EMAILS|redeploy/);

  console.log("\n✅ test-da-collection-light: ok.");
}

run().catch((err) => {
  console.error("\n❌ test-da-collection-light falhou:", err);
  process.exit(1);
});
