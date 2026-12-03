#!/usr/bin/env tsx
/**
 * Testes da Fase 1A — discovery, redação, guard de escrita, preservação manual, fronteira.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import { scanTsProgram } from "../src/modules/data-architecture/adapters/code-analyzer-ts/astProgramScanner.ts";
import { extractFirestoreAndRoutesFromFiles } from "../src/modules/data-architecture/adapters/code-analyzer-ts/firestoreCallExtractor.ts";
import { loadProjectStaticArtifacts } from "../src/modules/data-architecture/adapters/code-analyzer-ts/rulesAndBlueprintParser.ts";
import { inspectLocalDocuments } from "../src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts";
import {
  assertCatalogCollectionPath,
  CatalogWriteGuardError,
} from "../src/modules/data-architecture/adapters/firestore-admin/guardedAdminClient.ts";
import { reconcileCatalog } from "../src/modules/data-architecture/core/discovery/reconciler.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { DaFieldDoc } from "../src/modules/data-architecture/core/model/metadata.types.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function run() {
  console.log("1. Fronteira: core/ e adapters/ sem imports do POPi...");
  const forbidden = [
    /from\s+['"](?:\.\.\/)*types['"]/,
    /from\s+['"].*PopiDataContext/,
    /from\s+['"].*\/permissions['"]/,
    /from\s+['"].*\/constants\//,
    /from\s+['"]@?\/?src\/types/,
  ];
  const coreAndAdapters = [
    ...walkTsFiles(path.join(rootDir, "src/modules/data-architecture/core")),
    ...walkTsFiles(path.join(rootDir, "src/modules/data-architecture/adapters")),
  ];
  for (const file of coreAndAdapters) {
    const text = fs.readFileSync(file, "utf8");
    for (const re of forbidden) {
      assert.equal(
        re.test(text),
        false,
        `Import proibido em ${path.relative(rootDir, file)}: ${re}`
      );
    }
  }

  console.log("2. Scanner AST real do POPi...");
  const entities = scanTsProgram({
    rootDir,
    excludedGlobs: popiArchitectureConfig.excludedCodeGlobs,
    includePathPrefixes: ["src/types.ts", "src/types/", "api/"],
  });
  const symbolNames = new Set(entities.map((e) => e.symbol_name));
  assert.ok(symbolNames.has("POPI"), "Detecta interface POPI");
  assert.ok(symbolNames.has("POPIInput"), "Detecta POPIInput");
  assert.ok(symbolNames.has("Counter"), "Detecta tipo órfão Counter");

  const popiInput = entities.find((e) => e.symbol_name === "POPIInput");
  assert.ok(popiInput);
  const passo = popiInput!.fields.find((f) => f.name === "passo_a_passo");
  assert.ok(passo, "passo_a_passo presente");
  assert.equal(passo!.structural_kind, "array_of_objects");

  const files = [
    path.join(rootDir, "src/firebaseSync.ts"),
    path.join(rootDir, "src/firebaseIntelligenceSync.ts"),
    path.join(rootDir, "api/index.ts"),
  ].filter((f) => fs.existsSync(f));
  const { usages, routes } = extractFirestoreAndRoutesFromFiles(rootDir, files);
  const paths = usages.map((u) => u.collection_path_literal).filter(Boolean) as string[];
  assert.ok(
    paths.some((p) => p === "popis" || p.startsWith("popis/")),
    "Detecta coleção popis"
  );
  assert.ok(
    paths.some((p) => p.includes("inputs")),
    "Detecta subcoleção inputs (distinta de objeto aninhado)"
  );
  assert.ok(
    paths.some((p) => p.includes("classifications")),
    "Detecta classifications (polimórfica)"
  );
  assert.ok(
    routes.some((r) => r.path.includes("/api/")),
    "Detecta rotas Express /api/"
  );

  const artifacts = loadProjectStaticArtifacts(rootDir);
  assert.ok(artifacts.blueprintEntityNames.includes("POPI"));
  assert.ok(
    artifacts.notes.some((n) => n.includes("firestore.indexes.json")),
    "Registra ausência de indexes"
  );

  console.log("3. Redação 100% de valores escalares/PII...");
  const shapes = inspectLocalDocuments([
    {
      email: "pessoa@example.com",
      secret: "super-secret-token",
      title: "Rotina X",
      nested: { cpf: "123.456.789-00", ok: true },
      items: [{ atividade: "texto sensível", numero: 1 }],
    },
  ]);
  const serialized = JSON.stringify(shapes);
  assert.equal(serialized.includes("pessoa@example.com"), false);
  assert.equal(serialized.includes("super-secret-token"), false);
  assert.equal(serialized.includes("123.456.789-00"), false);
  assert.equal(serialized.includes("texto sensível"), false);
  assert.ok(shapes.some((f) => f.field_path === "email"));
  assert.ok(
    shapes.some(
      (f) => f.field_path === "email" && f.observed_formats.includes("email_pattern")
    )
  );

  console.log("4. Guard de escrita fora de da_*...");
  assert.throws(
    () => assertCatalogCollectionPath("popis"),
    (err: unknown) => err instanceof CatalogWriteGuardError
  );
  assert.throws(() => assertCatalogCollectionPath("users"));
  assert.doesNotThrow(() => assertCatalogCollectionPath("da_entities"));
  assert.doesNotThrow(() => assertCatalogCollectionPath("da_fields"));

  console.log("5. Preservação do bloco manual em re-scan...");
  const manifest: StaticCodeManifest = {
    schemaVersion: "1.0.0",
    gitCommitSha: "test",
    generatedAt: new Date().toISOString(),
    entities: entities.slice(0, 5),
    firestoreUsages: usages,
    routes,
    rulesMatchers: artifacts.rulesMatchers,
    blueprintEntityNames: artifacts.blueprintEntityNames,
    notes: [],
  };

  const first = reconcileCatalog({
    config: popiArchitectureConfig,
    manifest,
    observation: null,
  });
  assert.ok(first.entities.length > 0);
  assert.ok(first.fields.length > 0);

  const touched: DaFieldDoc = {
    ...first.fields[0],
    manual: {
      ...first.fields[0].manual,
      friendly_name: "Nome curado",
      functional_description: "Descrição humana",
      validation_status: "validated",
      updated_by: "admin-test",
      updated_at: new Date().toISOString(),
    },
  };

  const second = reconcileCatalog({
    config: popiArchitectureConfig,
    manifest,
    observation: null,
    existingEntities: first.entities,
    existingFields: first.fields.map((f) => (f.id === touched.id ? touched : f)),
  });
  const preserved = second.fields.find((f) => f.id === touched.id);
  assert.ok(preserved);
  assert.equal(preserved!.manual.friendly_name, "Nome curado");
  assert.equal(preserved!.manual.validation_status, "validated");

  console.log("6. Tenant candidates incluem organizacao_id (compat futuro)...");
  assert.ok(
    popiArchitectureConfig.tenantIsolationRule.tenantFieldCandidates.includes(
      "organizacao_id"
    )
  );
  assert.ok(
    popiArchitectureConfig.tenantIsolationRule.tenantFieldCandidates.includes(
      "secretaria_id"
    )
  );

  console.log("7. Gerando manifesto e validando artefato...");
  execSync("npm run da:scan-code", { cwd: rootDir, stdio: "inherit" });
  const manifestPath = path.join(rootDir, "generated/data-architecture-code-manifest.json");
  assert.ok(fs.existsSync(manifestPath));
  const generated = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.ok(
    generated.schemaVersion === "1.0.0" || generated.schemaVersion === "1.1.0",
    `schemaVersion inesperado: ${generated.schemaVersion}`
  );
  assert.ok(Array.isArray(generated.entities));
  assert.ok(generated.entities.some((e: { symbol_name: string }) => e.symbol_name === "POPI"));

  console.log("\n✅ test-da-discovery: todos os testes passaram.");
}

run().catch((err) => {
  console.error("\n❌ test-da-discovery falhou:", err);
  process.exit(1);
});
