#!/usr/bin/env tsx
/**
 * Gera docs/DATA_ARCHITECTURE_SUMMARY.md a partir do manifesto estático +
 * reconciliação code-only (sem valores de banco).
 *
 * Uso: npm run da:export-context
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconcileCatalog } from "../src/modules/data-architecture/core/discovery/reconciler.ts";
import { buildRelationships } from "../src/modules/data-architecture/core/relationships/relationshipEngine.ts";
import { buildLineageArtifacts } from "../src/modules/data-architecture/core/lineage/lineageBuilder.ts";
import { runArchitectureDiagnostics } from "../src/modules/data-architecture/core/diagnostics/architectureDiagnostics.ts";
import { exportAgentSummaryMarkdown } from "../src/modules/data-architecture/core/versioning/exporters.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";
import type { CatalogState } from "../src/modules/data-architecture/core/model/metadata.types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const manifestPath = path.join(root, "generated/data-architecture-code-manifest.json");
const outPath = path.join(root, "docs/DATA_ARCHITECTURE_SUMMARY.md");

if (!fs.existsSync(manifestPath)) {
  console.error("Manifesto ausente. Execute: npm run da:scan-code");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as StaticCodeManifest;

const reconciled = reconcileCatalog({
  config: popiArchitectureConfig,
  manifest,
  observation: null,
  existingEntities: [],
  existingFields: [],
});

const relationships = buildRelationships({
  config: popiArchitectureConfig,
  entities: reconciled.entities,
  fields: reconciled.fields,
  manifest,
  existingRelationships: [],
});

const lineage = buildLineageArtifacts({
  config: popiArchitectureConfig,
  entities: reconciled.entities,
  fields: reconciled.fields,
  relationships,
  manifest,
  existingUsages: [],
  existingDependencies: [],
});

const entities = [...reconciled.entities, ...lineage.uiEntities];
const issues = runArchitectureDiagnostics({
  config: popiArchitectureConfig,
  entities,
  fields: reconciled.fields,
  relationships,
  usages: lineage.usages,
  dependencies: lineage.dependencies,
});

const catalog: CatalogState = {
  entities,
  fields: reconciled.fields,
  relationships,
  usages: lineage.usages,
  dependencies: lineage.dependencies,
  issues,
  scanRuns: [],
  glossary: [],
  loadedAt: new Date().toISOString(),
};

const md = exportAgentSummaryMarkdown(catalog, popiArchitectureConfig.projectName);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, md, "utf8");
console.log(`Wrote ${path.relative(root, outPath)} (${md.length} chars)`);
