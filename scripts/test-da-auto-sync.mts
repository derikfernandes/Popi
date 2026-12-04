#!/usr/bin/env tsx
/**
 * Testes da política de sync automática (auto-scan sem botão obrigatório).
 */
import assert from "node:assert/strict";
import {
  AUTO_SCAN_MIN_INTERVAL_MS,
  decideAutoScan,
  isSuccessfulScanStatus,
  pickLatestRelevantScanRun,
} from "../src/modules/data-architecture/core/discovery/autoScanPolicy.ts";
import type {
  CatalogState,
  DaScanRunDoc,
} from "../src/modules/data-architecture/core/model/metadata.types.ts";

function runDoc(partial: Partial<DaScanRunDoc> & Pick<DaScanRunDoc, "id" | "status" | "started_at">): DaScanRunDoc {
  return {
    mode: "full",
    triggered_by: "test",
    reads_consumed: 0,
    max_reads: 100,
    entities_upserted: 0,
    fields_upserted: 0,
    ...partial,
  };
}

function catalogWith(runs: DaScanRunDoc[], entities = 1): CatalogState {
  return {
    entities: entities
      ? [
          {
            id: "ent_1",
            kind: "collection",
            name: "popis",
            collection_path: "popis",
          } as unknown as CatalogState["entities"][number],
        ]
      : [],
    fields: [],
    scanRuns: runs,
    glossary: [],
    loadedAt: new Date().toISOString(),
  };
}

async function run() {
  console.log("1. Catálogo vazio → deve escanear...");
  {
    const d = decideAutoScan({ catalog: catalogWith([], 0) });
    assert.equal(d.shouldScan, true);
    assert.equal(d.reason, "empty_catalog");
  }

  console.log("2. Sem run prévio → deve escanear...");
  {
    const d = decideAutoScan({ catalog: catalogWith([]) });
    assert.equal(d.shouldScan, true);
    assert.equal(d.reason, "no_prior_run");
  }

  console.log("3. Run OK recente → NÃO escanear...");
  {
    const now = Date.now();
    const d = decideAutoScan({
      catalog: catalogWith([
        runDoc({
          id: "r1",
          status: "completed",
          started_at: new Date(now - 60_000).toISOString(),
          finished_at: new Date(now - 50_000).toISOString(),
          code_manifest_sha: "abc",
        }),
      ]),
      manifestSha: "abc",
      nowMs: now,
      minIntervalMs: AUTO_SCAN_MIN_INTERVAL_MS,
    });
    assert.equal(d.shouldScan, false);
    assert.equal(d.reason, "recent_ok");
  }

  console.log("4. Run OK antigo (stale) → deve escanear...");
  {
    const now = Date.now();
    const d = decideAutoScan({
      catalog: catalogWith([
        runDoc({
          id: "r2",
          status: "completed",
          started_at: new Date(now - AUTO_SCAN_MIN_INTERVAL_MS - 5_000).toISOString(),
          finished_at: new Date(now - AUTO_SCAN_MIN_INTERVAL_MS - 1_000).toISOString(),
        }),
      ]),
      nowMs: now,
    });
    assert.equal(d.shouldScan, true);
    assert.equal(d.reason, "stale");
  }

  console.log("5. Manifesto mudou → deve escanear mesmo se recente...");
  {
    const now = Date.now();
    const d = decideAutoScan({
      catalog: catalogWith([
        runDoc({
          id: "r3",
          status: "completed",
          started_at: new Date(now - 30_000).toISOString(),
          finished_at: new Date(now - 20_000).toISOString(),
          code_manifest_sha: "old",
        }),
      ]),
      manifestSha: "new",
      nowMs: now,
    });
    assert.equal(d.shouldScan, true);
    assert.equal(d.reason, "manifest_changed");
  }

  console.log("6. Último run failed → deve escanear...");
  {
    const now = Date.now();
    const d = decideAutoScan({
      catalog: catalogWith([
        runDoc({
          id: "r4",
          status: "failed",
          started_at: new Date(now - 30_000).toISOString(),
          finished_at: new Date(now - 25_000).toISOString(),
        }),
      ]),
      nowMs: now,
    });
    assert.equal(d.shouldScan, true);
    assert.equal(d.reason, "last_failed");
  }

  console.log("7. Running recente → NÃO escanear (anti-spam)...");
  {
    const now = Date.now();
    const d = decideAutoScan({
      catalog: catalogWith([
        runDoc({
          id: "r5",
          status: "running",
          started_at: new Date(now - 10_000).toISOString(),
        }),
      ]),
      nowMs: now,
    });
    assert.equal(d.shouldScan, false);
    assert.equal(d.reason, "already_running");
  }

  console.log("8. force=true → sempre escanear...");
  {
    const now = Date.now();
    const d = decideAutoScan({
      catalog: catalogWith([
        runDoc({
          id: "r6",
          status: "completed",
          started_at: new Date(now - 5_000).toISOString(),
          finished_at: new Date(now - 1_000).toISOString(),
        }),
      ]),
      nowMs: now,
      force: true,
    });
    assert.equal(d.shouldScan, true);
    assert.equal(d.reason, "force");
  }

  console.log("9. pickLatestRelevantScanRun prefere mode full...");
  {
    const now = Date.now();
    const picked = pickLatestRelevantScanRun(
      [
        runDoc({
          id: "code",
          mode: "code_only",
          status: "completed",
          started_at: new Date(now - 1_000).toISOString(),
          finished_at: new Date(now).toISOString(),
        }),
        runDoc({
          id: "full",
          mode: "full",
          status: "completed",
          started_at: new Date(now - 120_000).toISOString(),
          finished_at: new Date(now - 100_000).toISOString(),
        }),
      ],
      "full"
    );
    assert.equal(picked?.id, "full");
    assert.equal(isSuccessfulScanStatus("completed"), true);
    assert.equal(isSuccessfulScanStatus("failed"), false);
  }

  console.log("OK — política de auto-sync.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
