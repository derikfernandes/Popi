#!/usr/bin/env tsx
/**
 * Sync DA é só manual: sem auto-scan on mount/TTL/poll; scan fetch sem AbortSignal.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(rootDir, rel), "utf8");
}

function run() {
  console.log("1. Context sem auto-scan mount/poll/TTL...");
  const ctx = read("src/modules/data-architecture/ui/context/DataArchitectureContext.tsx");
  assert.equal(ctx.includes("decideAutoScan"), false);
  assert.equal(ctx.includes("AUTO_SCAN_"), false);
  assert.equal(ctx.includes("maybeAutoScan"), false);
  assert.equal(ctx.includes("autoSyncState"), false);
  assert.equal(ctx.includes("visibilitychange"), false);
  assert.equal(ctx.includes("setInterval"), false);
  assert.match(ctx, /trigger:\s*"manual"/);
  assert.match(ctx, /force:\s*true/);
  assert.match(ctx, /openCollectionsBrowser/);
  assert.match(ctx, /browsingCollections/);

  console.log("2. Overview: MetricCard Coleções clicável + copy manual...");
  const overview = read("src/modules/data-architecture/ui/tabs/OverviewTab.tsx");
  assert.equal(overview.includes("autoSyncLabel"), false);
  assert.equal(overview.includes("sincroniza sozinho"), false);
  assert.match(overview, /openCollectionsBrowser/);
  assert.match(overview, /Sync somente por botão/);

  console.log("3. Scan client: signal só para pausa (sem timeout automático)...");
  const client = read(
    "src/modules/data-architecture/adapters/firestore-client/firestoreMetadataClient.ts"
  );
  const start = client.indexOf("export async function triggerArchitectureScan");
  const end = client.indexOf("export async function triggerSemanticEnrichment");
  const scanFn = client.slice(start, end > start ? end : undefined);
  assert.equal(/AbortSignal\.timeout/.test(scanFn), false);
  assert.equal(/setTimeout\s*\(/.test(scanFn), false);
  assert.match(scanFn, /signal:\s*options\?\.signal/);
  assert.match(scanFn, /AbortController só quando o usuário pausa/);

  console.log("4. Drawer lista coleções...");
  const drawer = read("src/modules/data-architecture/ui/layout/MetadataDetailDrawer.tsx");
  assert.match(drawer, /CollectionsBrowser/);
  assert.match(drawer, /browsingCollections/);
  assert.match(drawer, /collectionEntities/);

  console.log("OK — manual sync + coleções drawer.");
}

run();
