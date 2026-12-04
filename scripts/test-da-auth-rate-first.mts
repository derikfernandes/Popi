#!/usr/bin/env tsx
/**
 * RESOURCE_EXHAUSTED na 1ª op (auth.users.get) → 429 com reads_attempted=0 + stage.
 * Allowlist / circuit → zero Firestore.
 * code_only / collection → zero Admin Firestore até depois do manifesto.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clearAdminAuthCache,
  getCachedAdminUser,
  isEmailAllowlisted,
  parseAdminEmailAllowlist,
  setCachedAdminUser,
  tokenFingerprint,
} from "../src/modules/data-architecture/adapters/firestore-admin/authAdminCache.ts";
import {
  FirestoreRateLimitError,
  withFirestoreRetry,
} from "../src/modules/data-architecture/adapters/firestore-admin/firestoreRetry.ts";
import { mapScanError } from "../src/modules/data-architecture/adapters/firestore-admin/scanErrorMap.ts";
import {
  clearRateLimitCircuit,
  isRateLimitCircuitOpen,
  isRateLimitWarm,
  markRateLimitCircuitOpen,
  rateLimitCircuitRemainingSeconds,
} from "../src/modules/data-architecture/adapters/firestore-admin/rateLimitCircuit.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

async function simulateUsersGetExhausted(): Promise<never> {
  throw new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.");
}

async function run() {
  console.log("1. Simula RESOURCE_EXHAUSTED na 1ª op (users.get)...");
  clearRateLimitCircuit();
  clearAdminAuthCache();
  await assert.rejects(
    () =>
      withFirestoreRetry(() => simulateUsersGetExhausted(), {
        maxAttempts: 1,
        failFastOnRateLimit: true,
        label: "auth.users.get",
        readsAttempted: 0,
      }),
    (err: unknown) => {
      assert.ok(err instanceof FirestoreRateLimitError);
      assert.equal(err.reads_attempted, 0);
      assert.equal(err.stage, "auth.users.get");
      return true;
    }
  );
  assert.equal(isRateLimitCircuitOpen(), true);
  assert.ok(rateLimitCircuitRemainingSeconds() > 0);

  console.log("2. mapScanError explica taxa bloqueando login admin...");
  {
    const mapped = mapScanError(
      new FirestoreRateLimitError("8 RESOURCE_EXHAUSTED", {
        reads_attempted: 0,
        stage: "auth.users.get",
        label: "auth.users.get",
      })
    );
    assert.equal(mapped.httpStatus, 429);
    assert.equal(mapped.body.reads_attempted, 0);
    assert.equal(mapped.body.stage, "auth.users.get");
    assert.match(mapped.body.error, /taxa bloqueando login admin/i);
    assert.match(String(mapped.body.hint), /DATA_ARCH_ADMIN_EMAILS|users/i);
  }

  console.log("3. Circuit aberto → sem nova tentativa...");
  markRateLimitCircuitOpen("auth.users.get", 600);
  assert.equal(isRateLimitCircuitOpen(), true);

  console.log("4. Allowlist parsing + cache + case match...");
  const prev = process.env.DATA_ARCH_ADMIN_EMAILS;
  process.env.DATA_ARCH_ADMIN_EMAILS = 'Admin@Popi.app, "other@x.com"';
  assert.deepEqual(parseAdminEmailAllowlist(), ["admin@popi.app", "other@x.com"]);
  assert.equal(isEmailAllowlisted("Admin@Popi.app"), true);
  assert.equal(isEmailAllowlisted("admin@admin.com", ["admin@admin.com"]), true);
  assert.equal(isEmailAllowlisted("outro@x.com", ["admin@admin.com"]), false);
  if (prev === undefined) delete process.env.DATA_ARCH_ADMIN_EMAILS;
  else process.env.DATA_ARCH_ADMIN_EMAILS = prev;

  clearAdminAuthCache();
  const fp = tokenFingerprint("tokentokentokentokenXXXXXXXX");
  setCachedAdminUser("u1", fp, {
    uid: "u1",
    email: "a@x.com",
    display_name: "A",
    auth_source: "allowlist",
  });
  assert.equal(getCachedAdminUser("u1", fp)?.auth_source, "cache");

  console.log("5. sample:coleção com reads=0 NÃO culpa allowlist...");
  {
    const mapped = mapScanError(
      new FirestoreRateLimitError("8 RESOURCE_EXHAUSTED", {
        reads_attempted: 0,
        stage: "sample:organizacoes",
        label: "sample:organizacoes",
      })
    );
    assert.equal(mapped.httpStatus, 429);
    assert.equal(mapped.body.stage, "sample:organizacoes");
    assert.doesNotMatch(mapped.body.stage || "", /\{id\}/);
    assert.match(mapped.body.error, /1ª query de sample/i);
    assert.match(String(mapped.body.hint), /Allowlist\/auth ok|negócio/i);
    assert.doesNotMatch(String(mapped.body.hint), /Auth lê users/);
  }

  console.log("6. Scanner conta tentativa + pausa pré-sample...");
  const scanner = read(
    "src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts"
  );
  assert.match(scanner, /const attempted = reads \+ 1/);
  assert.match(scanner, /sample:\$\{colId\}/);
  assert.doesNotMatch(scanner, /sample:\{id\}/);
  assert.match(scanner, /preFirstReadDelayMs/);
  assert.match(scanner, /didPreFirstDelay/);

  console.log("6b. Soft-warm circuit...");
  {
    clearRateLimitCircuit();
    assert.equal(isRateLimitWarm(), false);
    markRateLimitCircuitOpen("sample:x", 1);
    // hard open ~1s; warm extends +120s
    assert.equal(isRateLimitCircuitOpen(), true);
    assert.equal(isRateLimitWarm(), true);
    clearRateLimitCircuit();
  }
  const circuitSrc = read(
    "src/modules/data-architecture/adapters/firestore-admin/rateLimitCircuit.ts"
  );
  assert.match(circuitSrc, /isRateLimitWarm/);
  assert.match(circuitSrc, /warmUntilMs/);

  console.log("7. API: allowlist antes de users.get; defer IO code_only+collection...");
  const api = read("api/dataArchitecture.ts");
  assert.match(api, /auth\.circuit/);
  assert.match(api, /auth\.users\.get/);
  assert.match(api, /isEmailAllowlisted/);
  assert.match(api, /Allowlist ANTES/);
  assert.match(api, /deferCatalogIo/);
  assert.match(api, /codeOnlyLight/);
  assert.match(api, /zero da_\* até depois do manifesto/);
  assert.match(api, /if \(!deferCatalogIo\) \{\s*await writeScanRun/s);
  assert.doesNotMatch(api, /loadExistingCatalogSlim/);
  assert.match(api, /skipExistingLookups:\s*true/);
  assert.match(api, /commitDelayMs:\s*600/);
  assert.match(api, /nunca probe da_\*/);
  assert.match(api, /isRateLimitCircuitOpen/);
  assert.match(api, /isRateLimitWarm/);
  assert.match(api, /preFirstReadDelayMs/);
  assert.match(api, /scan\.circuit\.pre_sample/);

  console.log("8. Upsert: skipExistingLookups + delay; collection entitiesAndFieldsOnly...");
  const store = read(
    "src/modules/data-architecture/adapters/firestore-admin/adminMetadataStore.ts"
  );
  assert.match(store, /skipExistingLookups/);
  assert.match(store, /commitDelayMs/);
  assert.match(store, /stripManualAlways/);
  assert.match(store, /entitiesAndFieldsOnly \|\| skipExistingLookups/);

  console.log("9. Auth cache TTL longo (60 min)...");
  const cache = read(
    "src/modules/data-architecture/adapters/firestore-admin/authAdminCache.ts"
  );
  assert.match(cache, /60 \* 60_000/);
  assert.match(cache, /isEmailAllowlisted/);

  clearRateLimitCircuit();
  console.log("\n✅ test-da-auth-rate-first: ok.");
}

run().catch((err) => {
  console.error("\n❌ test-da-auth-rate-first falhou:", err);
  process.exit(1);
});
