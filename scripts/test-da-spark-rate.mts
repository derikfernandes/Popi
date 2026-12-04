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
    assert.match(q.body.error, /taxa|cota diária/i);
    assert.match(q.body.error, /não é cota diária|não é a cota diária|cota diária/i);
    assert.match(String(q.body.hint), /DATA_ARCH_ADMIN_EMAILS|Firebase Auth|Spark|taxa/i);
    assert.ok((q.body.retry_after_seconds ?? 0) >= 300);
  }
  assert.equal(
    suggestedRetryAfterSeconds(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.")),
    600
  );

  console.log("2. Taxa = fail-fast (retries pioram Spark)...");
  {
    let attempts = 0;
    await assert.rejects(
      () =>
        withFirestoreRetry(
          async () => {
            attempts += 1;
            throw new Error("8 RESOURCE_EXHAUSTED: Quota exceeded.");
          },
          { failFastOnRateLimit: true, maxAttempts: 1 }
        ),
      /RESOURCE_EXHAUSTED|FIRESTORE_RATE/
    );
    assert.equal(attempts, 1);
  }
  assert.ok(computeBackoffMs(1, 100) <= 100);
  assert.ok(computeBackoffMs(10, 1500) <= 20_000);
  const rateWait = computeRateLimitBackoffMs(2, 2500);
  assert.ok(rateWait >= 1_200);
  assert.ok(rateWait <= 45_000);
  assert.equal(isFirestoreQuotaError(new Error("8 RESOURCE_EXHAUSTED")), true);

  console.log("3. Defaults API Spark-safe...");
  const api = read("api/dataArchitecture.ts");
  assert.match(api, /collectionLight/);
  assert.match(api, /delayBetweenReadsMs/);
  assert.match(api, /skipCollectionIds/);
  assert.match(api, /skipListRootCollections/);

  console.log("4. Scanner 100% serial + pace por leitura...");
  const scanner = read(
    "src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts"
  );
  assert.match(scanner, /delayBetweenReadsMs/);
  assert.match(scanner, /const paced/);
  assert.match(scanner, /100% serial|sem paralelismo/i);
  assert.match(scanner, /skipCollectionIds/);
  assert.match(scanner, /skipCount/);
  assert.match(scanner, /hasTargets \? 5 : 15/);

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
