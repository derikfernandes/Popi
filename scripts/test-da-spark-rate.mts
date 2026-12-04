#!/usr/bin/env tsx
/**
 * Spark: scan serial + taxa (RESOURCE_EXHAUSTED ≠ cota diária).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeBackoffMs,
  computeRateLimitBackoffMs,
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
  console.log("1. Mensagem = limite de taxa (não cota diária)...");
  {
    const q = mapScanError(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."));
    assert.equal(q.httpStatus, 429);
    assert.equal(q.body.code, "FIRESTORE_RATE_LIMITED");
    assert.match(q.body.error, /limite de taxa/i);
    assert.match(q.body.error, /não é a cota diária/i);
    assert.match(String(q.body.hint), /Spark|taxa/i);
    assert.ok((q.body.retry_after_seconds ?? 0) >= 60);
  }
  assert.equal(
    suggestedRetryAfterSeconds(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.")),
    120
  );

  console.log("2. Backoff de taxa mais agressivo...");
  {
    let attempts = 0;
    const out = await withFirestoreRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.");
        return "ok";
      },
      { maxAttempts: 5, baseMs: 1 }
    );
    assert.equal(out, "ok");
    assert.equal(attempts, 3);
  }
  assert.ok(computeBackoffMs(1, 100) <= 100);
  assert.ok(computeBackoffMs(10, 1500) <= 45_000);
  const rateWait = computeRateLimitBackoffMs(2, 2500);
  assert.ok(rateWait >= 1_200);
  assert.ok(rateWait <= 45_000);
  assert.equal(isFirestoreQuotaError(new Error("8 RESOURCE_EXHAUSTED")), true);

  console.log("3. Defaults API Spark-safe...");
  const api = read("api/dataArchitecture.ts");
  assert.match(api, /sampleSizePerCollection\) \|\| 12/);
  assert.match(api, /maxTotalReads\) \|\| 180/);
  assert.match(api, /delayBetweenCollectionsMs\) \|\| 600/);
  assert.match(api, /delayBetweenReadsMs/);
  assert.match(api, /skipCollectionIds/);

  console.log("4. Scanner 100% serial + pace por leitura...");
  const scanner = read(
    "src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts"
  );
  assert.match(scanner, /delayBetweenReadsMs/);
  assert.match(scanner, /const paced/);
  assert.match(scanner, /100% serial|sem paralelismo/i);
  assert.match(scanner, /skipCollectionIds/);
  assert.match(scanner, /Math\.min\(3, sampleSize\)/);
  assert.match(scanner, /, 15\)/); // cap sampleSize

  console.log("5. UI: Uma coleção + Continuar parcial + taxa...");
  const overview = read("src/modules/data-architecture/ui/tabs/OverviewTab.tsx");
  assert.match(overview, /Uma coleção/);
  assert.match(overview, /Continuar parcial/);
  assert.match(overview, /limite de taxa/);
  assert.match(overview, /runScan\("collection"/);
  const client = read(
    "src/modules/data-architecture/adapters/firestore-client/firestoreMetadataClient.ts"
  );
  assert.match(client, /cursorsByCollection/);
  assert.match(client, /skipCollectionIds/);

  console.log("\n✅ test-da-spark-rate: ok.");
}

run().catch((err) => {
  console.error("\n❌ test-da-spark-rate falhou:", err);
  process.exit(1);
});
