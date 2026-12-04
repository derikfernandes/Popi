#!/usr/bin/env tsx
/**
 * Pausa (AbortController) + mapeamento RESOURCE_EXHAUSTED → 429/503 (não 401).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeBackoffMs,
  isFirestoreQuotaError,
  isFirestoreQuotaOrDeadlineError,
  ScanCancelledError,
  withFirestoreRetry,
} from "../src/modules/data-architecture/adapters/firestore-admin/firestoreRetry.ts";
import { mapScanError } from "../src/modules/data-architecture/adapters/firestore-admin/scanErrorMap.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

async function run() {
  console.log("1. Detecta RESOURCE_EXHAUSTED / deadline...");
  assert.equal(
    isFirestoreQuotaError(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.")),
    true
  );
  assert.equal(
    isFirestoreQuotaOrDeadlineError(
      new Error("Total timeout of API google.firestore.v1.Firestore exceeded 60000 milliseconds")
    ),
    true
  );

  console.log("2. mapScanError → 429/503 amigável (nunca 401)...");
  {
    const q = mapScanError(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."));
    assert.equal(q.httpStatus, 429);
    assert.equal(q.body.code, "FIRESTORE_RATE_LIMITED");
    assert.match(q.body.error, /limite de taxa|cota diária/i);
    assert.ok((q.body.retry_after_seconds ?? 0) >= 30);
  }
  {
    const d = mapScanError(
      new Error("Total timeout of API google.firestore.v1.Firestore exceeded 60000 milliseconds")
    );
    assert.equal(d.httpStatus, 503);
    assert.equal(d.body.code, "FIRESTORE_TRANSIENT");
  }
  {
    const c = mapScanError(new ScanCancelledError());
    assert.equal(c.httpStatus, 499);
    assert.equal(c.body.code, "SCAN_CANCELLED");
  }

  console.log("3. withFirestoreRetry + backoff (só transient; taxa = fail-fast)...");
  {
    let attempts = 0;
    const out = await withFirestoreRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("UNAVAILABLE: backend");
        return "ok";
      },
      { maxAttempts: 5, baseMs: 1, failFastOnRateLimit: true }
    );
    assert.equal(out, "ok");
    assert.equal(attempts, 3);
  }
  assert.ok(computeBackoffMs(1, 100) <= 100);
  assert.ok(computeBackoffMs(8, 400) <= 20_000);

  console.log("4. Auth NÃO devolve 401 em cota...");
  const api = read("api/dataArchitecture.ts");
  assert.match(api, /isFirestoreQuotaOrDeadlineError/);
  assert.match(api, /mapScanError/);
  // O catch da auth deve mapear cota antes do 401 genérico.
  const authCatch = api.slice(api.indexOf("[data-architecture] auth error"));
  const quotaIdx = authCatch.indexOf("isFirestoreQuotaOrDeadlineError");
  const unauthorizedIdx = authCatch.indexOf('res.status(401)');
  assert.ok(quotaIdx >= 0 && unauthorizedIdx > quotaIdx);

  console.log("5. UI pausa + scan signal...");
  const ctx = read("src/modules/data-architecture/ui/context/DataArchitectureContext.tsx");
  assert.match(ctx, /pauseScan/);
  assert.match(ctx, /scanPaused/);
  assert.match(ctx, /AbortController/);
  assert.match(ctx, /ScanPausedError/);
  const overview = read("src/modules/data-architecture/ui/tabs/OverviewTab.tsx");
  assert.match(overview, /Pausar/);
  assert.match(overview, /pauseScan/);
  const client = read(
    "src/modules/data-architecture/adapters/firestore-client/firestoreMetadataClient.ts"
  );
  assert.match(client, /signal:\s*options\?\.signal/);
  assert.match(client, /ScanPausedError/);

  console.log("6. Scanner com delay/retry/budget menor...");
  const scanner = read(
    "src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts"
  );
  assert.match(scanner, /withFirestoreRetry/);
  assert.match(scanner, /delayBetweenCollectionsMs/);
  assert.match(scanner, /signal/);
  assert.match(api, /collectionLight/);
  assert.match(api, /sampleSizePerCollection/);
  assert.match(api, /maxTotalReads/);

  console.log("OK — pause + quota.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
