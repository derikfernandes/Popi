#!/usr/bin/env tsx
/**
 * Gera docs/DATA_ARCHITECTURE_SUMMARY.md só a partir do código (sem ler o banco).
 * Uso: npm run da:scan-code && npm run da:export-context
 */
import fs from "node:fs";
import path from "node:path";
import { normalizeCodeModel } from "../src/modules/data-architecture/core/normalize.ts";
import { buildCatalog } from "../src/modules/data-architecture/core/catalog.ts";
import { exportCatalogMarkdown } from "../src/modules/data-architecture/core/exporters.ts";
import { popiConfig } from "../src/modules/data-architecture/config/popi.ts";

const root = process.cwd();
const modelPath = path.join(root, "generated", "data-architecture-code-model.json");
const outPath = path.join(root, "docs", "DATA_ARCHITECTURE_SUMMARY.md");

if (!fs.existsSync(modelPath)) {
  console.error("Modelo de código ausente. Rode: npm run da:scan-code");
  process.exit(1);
}

const code = normalizeCodeModel(JSON.parse(fs.readFileSync(modelPath, "utf8")));
const catalog = buildCatalog({ code, observations: [], overlays: new Map(), config: popiConfig, includeDb: false });
fs.writeFileSync(outPath, exportCatalogMarkdown(catalog, popiConfig.projectName, { summary: true }));
console.log(`[da:export-context] ${catalog.metrics.collections + catalog.metrics.subcollections} coleções, ${catalog.metrics.fields} campos → ${path.relative(root, outPath)}`);
