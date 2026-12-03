#!/usr/bin/env tsx
/**
 * Gera generated/data-architecture-code-manifest.json a partir do código-fonte.
 * Executa em dev/build/CI — nunca no browser.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanTsProgram, listProjectSourceFiles } from "../src/modules/data-architecture/adapters/code-analyzer-ts/astProgramScanner.ts";
import { extractFirestoreAndRoutesFromFiles } from "../src/modules/data-architecture/adapters/code-analyzer-ts/firestoreCallExtractor.ts";
import { extractUiFlowFromFiles } from "../src/modules/data-architecture/adapters/code-analyzer-ts/uiFlowExtractor.ts";
import { loadProjectStaticArtifacts } from "../src/modules/data-architecture/adapters/code-analyzer-ts/rulesAndBlueprintParser.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outPath = path.join(rootDir, "generated", "data-architecture-code-manifest.json");

function gitSha(): string | null {
  try {
    return execSync("git rev-parse --short HEAD", { cwd: rootDir, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function main() {
  const excluded = popiArchitectureConfig.excludedCodeGlobs;
  const includePrefixes = [
    "src/types.ts",
    "src/types/",
    "src/firebaseSync.ts",
    "src/firebaseIntelligenceSync.ts",
    "src/firebase.ts",
    "src/permissions.ts",
    "src/components/",
    "src/pages/",
    "src/contexts/",
    "src/services/",
    "src/utils/",
    "api/",
  ];

  console.log("[da:scan-code] Escaneando interfaces/types...");
  const entities = scanTsProgram({
    rootDir,
    excludedGlobs: excluded,
    includePathPrefixes: includePrefixes,
  });

  console.log("[da:scan-code] Extraindo chamadas Firestore e rotas Express...");
  const files = listProjectSourceFiles(rootDir, excluded).filter((abs) => {
    const rel = path.relative(rootDir, abs).replace(/\\/g, "/");
    return includePrefixes.some(
      (p) => rel === p || rel.startsWith(p.replace(/\/$/, "") + "/") || rel.startsWith(p)
    );
  });
  const { usages, routes } = extractFirestoreAndRoutesFromFiles(rootDir, files);

  console.log("[da:scan-code] Extraindo UI, fetch(/api) e propriedades...");
  const { uiSymbols, fetchCalls, propertyUsages } = extractUiFlowFromFiles(rootDir, files);

  const artifacts = loadProjectStaticArtifacts(rootDir);

  const manifest: StaticCodeManifest = {
    schemaVersion: "1.1.0",
    gitCommitSha: gitSha(),
    generatedAt: new Date().toISOString(),
    entities,
    firestoreUsages: usages,
    routes,
    rulesMatchers: artifacts.rulesMatchers,
    blueprintEntityNames: artifacts.blueprintEntityNames,
    uiSymbols,
    fetchCalls,
    propertyUsages,
    notes: artifacts.notes,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  console.log(
    `[da:scan-code] OK → ${path.relative(rootDir, outPath)} ` +
      `(entities=${entities.length}, usages=${usages.length}, routes=${routes.length}, ` +
      `ui=${uiSymbols.length}, fetch=${fetchCalls.length}, props=${propertyUsages.length})`
  );
}

main();
