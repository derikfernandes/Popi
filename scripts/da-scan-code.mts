#!/usr/bin/env tsx
/**
 * Gera generated/data-architecture-code-model.json (análise estática do repositório).
 * Roda no build da Vercel e localmente; nunca no browser.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { analyzeCode } from "../src/modules/data-architecture/analyzer/codeAnalyzer.ts";
import { POPI_ANALYZER_EXCLUDE, POPI_ANALYZER_INCLUDE } from "../src/modules/data-architecture/config/popi.ts";

const rootDir = process.cwd();
const outPath = path.join(rootDir, "generated", "data-architecture-code-model.json");

function gitCommit(): string | null {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 12);
  try {
    return execSync("git rev-parse --short=12 HEAD", { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

const started = Date.now();
try {
  const model = analyzeCode({
    rootDir,
    include: POPI_ANALYZER_INCLUDE,
    exclude: POPI_ANALYZER_EXCLUDE,
    rulesFile: path.join(rootDir, "firestore.rules"),
    blueprintFile: path.join(rootDir, "firebase-blueprint.json"),
    gitCommit: gitCommit(),
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(model));
  console.log(
    `[da:scan-code] ${model.files_scanned} arquivos, ${model.operations.length} operações Firestore, ` +
      `${Object.keys(model.collection_types).length} coleções tipadas, ${model.types.length} tipos, ` +
      `${model.rules.matches.length} regras, ${model.field_usages.length} usos de campo — ${Date.now() - started}ms → ${path.relative(rootDir, outPath)}`
  );
} catch (err) {
  // O build não pode quebrar por causa do analisador: mantém o modelo versionado no repositório.
  if (fs.existsSync(outPath)) {
    console.warn(`[da:scan-code] falhou (${(err as Error)?.message}); mantendo ${path.relative(rootDir, outPath)} existente.`);
  } else {
    throw err;
  }
}
