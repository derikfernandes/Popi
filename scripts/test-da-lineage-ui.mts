#!/usr/bin/env tsx
/**
 * Testes da Fase 3B — aba Linhagem/Impacto, dagMode e tabs habilitadas.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconcileCatalog } from "../src/modules/data-architecture/core/discovery/reconciler.ts";
import { buildRelationships } from "../src/modules/data-architecture/core/relationships/relationshipEngine.ts";
import {
  buildLineageArtifacts,
  buildLineageGraph,
} from "../src/modules/data-architecture/core/lineage/lineageBuilder.ts";
import { analyzeImpact } from "../src/modules/data-architecture/core/lineage/impactAnalyzer.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";
import { entityIdForCollection } from "../src/modules/data-architecture/core/model/stableIds.ts";
import type { CatalogState } from "../src/modules/data-architecture/core/model/metadata.types.ts";
import { computeCatalogOverview } from "../src/modules/data-architecture/core/discovery/coverageCalculator.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

async function run() {
  console.log("1. Arquivos de UI da Fase 3B existem...");
  for (const rel of [
    "src/modules/data-architecture/ui/tabs/LineageImpactTab.tsx",
    "src/modules/data-architecture/ui/components/ArchitectureGraphCanvas.tsx",
  ]) {
    assert.ok(fs.existsSync(path.join(rootDir, rel)), rel);
  }

  const shell = fs.readFileSync(
    path.join(rootDir, "src/modules/data-architecture/ui/layout/DataArchitectureShell.tsx"),
    "utf8"
  );
  assert.ok(shell.includes("LineageImpactTab"));
  assert.ok(shell.includes('activeTab === "lineage"'));

  const ctx = fs.readFileSync(
    path.join(rootDir, "src/modules/data-architecture/ui/context/DataArchitectureContext.tsx"),
    "utf8"
  );
  assert.ok(ctx.includes('"lineage"'));
  assert.ok(ctx.includes("PHASE3_TABS") || ctx.includes("lineage"));

  const canvas = fs.readFileSync(
    path.join(
      rootDir,
      "src/modules/data-architecture/ui/components/ArchitectureGraphCanvas.tsx"
    ),
    "utf8"
  );
  assert.ok(canvas.includes("dagMode"));
  assert.ok(canvas.includes('dagMode="lr"') || canvas.includes("dagMode={dagMode"));

  const tab = fs.readFileSync(
    path.join(rootDir, "src/modules/data-architecture/ui/tabs/LineageImpactTab.tsx"),
    "utf8"
  );
  assert.ok(tab.includes('dagMode="lr"'));
  assert.ok(tab.includes("analyzeImpact"));
  assert.ok(tab.includes("buildLineageGraph"));
  assert.ok(!tab.includes("PopiDataContext"), "UI agnóstica sem PopiDataContext");

  console.log("2. Fluxo linhagem + impacto funcional com fixture...");
  const manifest: StaticCodeManifest = {
    schemaVersion: "1.1.0",
    gitCommitSha: "ui3",
    generatedAt: new Date().toISOString(),
    entities: [
      {
        symbol_name: "POPI",
        kind: "interface",
        file_path: "src/types.ts",
        fields: [
          {
            name: "secretaria_id",
            ts_type: "string",
            optional: false,
            nullable: false,
            structural_kind: "scalar",
            evidence: { kind: "typescript", path: "src/types.ts", detail: "x" },
          },
        ],
        evidence: { kind: "typescript", path: "src/types.ts", detail: "POPI" },
      },
    ],
    firestoreUsages: [
      {
        operation: "read",
        collection_path_literal: "popis",
        is_collection_group: false,
        where_fields: ["secretaria_id"],
        file_path: "src/firebaseSync.ts",
        function_name: "load",
        line: 1,
      },
    ],
    routes: [
      { method: "post", path: "/api/generate-popi", file_path: "api/index.ts", line: 1 },
    ],
    rulesMatchers: [],
    blueprintEntityNames: [],
    uiSymbols: [
      {
        symbol_name: "PopiForm",
        kind: "component",
        file_path: "src/components/PopiForm.tsx",
        export_name: "default",
        line: 1,
      },
    ],
    fetchCalls: [
      {
        method: "POST",
        api_path: "/api/generate-popi",
        file_path: "src/components/PopiForm.tsx",
        function_name: "go",
        line: 2,
      },
    ],
    propertyUsages: [
      {
        property_name: "secretaria_id",
        file_path: "src/components/PopiForm.tsx",
        function_name: "PopiForm",
        symbol_name: "PopiForm",
        line: 3,
        access_kind: "property_access",
      },
    ],
    notes: [],
  };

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
  });
  const lineage = buildLineageArtifacts({
    config: popiArchitectureConfig,
    entities: reconciled.entities,
    fields: reconciled.fields,
    relationships,
    manifest,
  });
  const allEntities = [...reconciled.entities, ...lineage.uiEntities];

  const graph = buildLineageGraph({
    focusId: entityIdForCollection("popis"),
    entities: allEntities,
    fields: reconciled.fields,
    dependencies: lineage.dependencies,
    maxDepth: 3,
  });
  assert.ok(graph.nodes.length >= 1);

  const field = reconciled.fields.find((f) => f.field_path === "secretaria_id");
  assert.ok(field);
  const impact = analyzeImpact({
    subjectId: field!.id,
    changeKind: "alter_field",
    entities: allEntities,
    fields: reconciled.fields,
    relationships,
    dependencies: lineage.dependencies,
    usages: lineage.usages,
  });
  assert.ok(impact.direct.length + impact.indirect.length > 0);

  console.log("3. Overview inclui contagens de deps/usages...");
  const state: CatalogState = {
    entities: allEntities,
    fields: reconciled.fields,
    relationships,
    usages: lineage.usages,
    dependencies: lineage.dependencies,
    scanRuns: [],
    glossary: [],
    loadedAt: new Date().toISOString(),
  };
  const overview = computeCatalogOverview(state);
  assert.equal(overview.dependencies, lineage.dependencies.length);
  assert.equal(overview.usages, lineage.usages.length);
  assert.equal(overview.relationships, relationships.length);

  console.log("OK — test-da-lineage-ui passou.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
