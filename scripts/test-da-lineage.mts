#!/usr/bin/env tsx
/**
 * Testes da Fase 3A — linhagem, usos, impacto e extrator de UI/fetch/props.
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
import {
  extractFetchCallsFromSource,
  extractPropertyUsagesFromSource,
  extractUiSymbolsFromSource,
} from "../src/modules/data-architecture/adapters/code-analyzer-ts/uiFlowExtractor.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";
import {
  entityIdForCollection,
  fieldIdForPath,
} from "../src/modules/data-architecture/core/model/stableIds.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walkTsFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function fixtureManifest(): StaticCodeManifest {
  return {
    schemaVersion: "1.1.0",
    gitCommitSha: "test-lineage",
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
            evidence: { kind: "typescript", path: "src/types.ts", detail: "secretaria_id" },
          },
          {
            name: "created_by",
            ts_type: "string",
            optional: false,
            nullable: false,
            structural_kind: "scalar",
            evidence: { kind: "typescript", path: "src/types.ts", detail: "created_by" },
          },
        ],
        evidence: { kind: "typescript", path: "src/types.ts", detail: "POPI" },
      },
      {
        symbol_name: "POPIInput",
        kind: "interface",
        file_path: "src/types.ts",
        fields: [
          {
            name: "passo_a_passo",
            ts_type: "PassoAPasso[]",
            optional: false,
            nullable: false,
            structural_kind: "array_of_objects",
            nested: [
              {
                name: "atividade",
                ts_type: "string",
                optional: false,
                nullable: false,
                structural_kind: "scalar",
                evidence: { kind: "typescript", path: "src/types.ts", detail: "atividade" },
              },
            ],
            evidence: { kind: "typescript", path: "src/types.ts", detail: "passo_a_passo" },
          },
        ],
        evidence: { kind: "typescript", path: "src/types.ts", detail: "POPIInput" },
      },
    ],
    firestoreUsages: [
      {
        operation: "read",
        collection_path_literal: "popis",
        is_collection_group: false,
        where_fields: ["secretaria_id"],
        file_path: "src/firebaseSync.ts",
        function_name: "loadPopis",
        line: 40,
      },
      {
        operation: "update",
        collection_path_literal: "popis/{id}/inputs",
        is_collection_group: false,
        where_fields: [],
        file_path: "src/firebaseSync.ts",
        function_name: "saveInput",
        line: 120,
      },
      {
        operation: "create",
        collection_path_literal: "popis",
        is_collection_group: false,
        where_fields: [],
        file_path: "api/index.ts",
        function_name: "generate",
        line: 200,
      },
    ],
    routes: [
      {
        method: "post",
        path: "/api/generate-popi",
        file_path: "api/index.ts",
        line: 180,
      },
      {
        method: "post",
        path: "/api/intelligence/extract-popi",
        file_path: "api/intelligence.ts",
        line: 10,
      },
    ],
    rulesMatchers: [
      {
        path_pattern: "/popis/{popiId}",
        helpers_referenced: ["canAccessSecretaria"],
        validators_referenced: [],
      },
    ],
    blueprintEntityNames: ["POPI"],
    uiSymbols: [
      {
        symbol_name: "PopiForm",
        kind: "component",
        file_path: "src/components/PopiForm.tsx",
        export_name: "default",
        line: 1,
      },
      {
        symbol_name: "PopiWorkspace",
        kind: "component",
        file_path: "src/components/PopiWorkspace.tsx",
        export_name: "default",
        line: 1,
      },
      {
        symbol_name: "PopIntelligencePage",
        kind: "page",
        file_path: "src/pages/PopIntelligencePage.tsx",
        export_name: "default",
        line: 1,
      },
      {
        symbol_name: "firebaseSync",
        kind: "service",
        file_path: "src/firebaseSync.ts",
        export_name: null,
        line: 1,
      },
    ],
    fetchCalls: [
      {
        method: "POST",
        api_path: "/api/generate-popi",
        file_path: "src/components/PopiForm.tsx",
        function_name: "handleGenerate",
        line: 88,
      },
    ],
    propertyUsages: [
      {
        property_name: "secretaria_id",
        file_path: "src/components/PopiForm.tsx",
        function_name: "PopiForm",
        symbol_name: "PopiForm",
        line: 50,
        access_kind: "property_access",
      },
      {
        property_name: "passo_a_passo",
        file_path: "src/components/PopiForm.tsx",
        function_name: "PopiForm",
        symbol_name: "PopiForm",
        line: 70,
        access_kind: "object_key",
      },
      {
        property_name: "passo_a_passo",
        file_path: "src/firebaseSync.ts",
        function_name: "saveInput",
        symbol_name: "saveInput",
        line: 125,
        access_kind: "property_access",
      },
    ],
    notes: [],
  };
}

async function run() {
  console.log("1. Fronteira: core/lineage sem imports do POPi...");
  const lineageDir = path.join(rootDir, "src/modules/data-architecture/core/lineage");
  for (const file of fs.readdirSync(lineageDir)) {
    if (!file.endsWith(".ts")) continue;
    const text = fs.readFileSync(path.join(lineageDir, file), "utf8");
    assert.ok(!text.includes("contexts/PopiDataContext"), file);
    assert.ok(!text.includes("from \"../../../types\""), file);
    assert.ok(!text.includes("from '../../../../permissions'"), file);
  }

  console.log("2. Extrator UI/fetch/props em fixtures sintéticas...");
  const uiSample = `
import React from "react";
export default function PopiForm() {
  const x = popi.secretaria_id;
  const body = { passo_a_passo: [] };
  async function handleGenerate() {
    await fetch("/api/generate-popi", { method: "POST", body: "{}" });
  }
  return <div />;
}
`;
  const symbols = extractUiSymbolsFromSource(uiSample, "src/components/PopiForm.tsx");
  assert.ok(symbols.some((s) => s.symbol_name === "PopiForm"));
  const fetches = extractFetchCallsFromSource(uiSample, "src/components/PopiForm.tsx");
  assert.ok(fetches.some((f) => f.api_path === "/api/generate-popi"));
  const props = extractPropertyUsagesFromSource(uiSample, "src/components/PopiForm.tsx");
  assert.ok(props.some((p) => p.property_name === "secretaria_id"));
  assert.ok(props.some((p) => p.property_name === "passo_a_passo"));

  console.log("3. Reconciliação + relacionamentos + linhagem...");
  const manifest = fixtureManifest();
  const reconciled = reconcileCatalog({
    config: popiArchitectureConfig,
    manifest,
    observation: null,
    existingEntities: [],
    existingFields: [],
  });
  // Garante coleções mínimas no catálogo
  assert.ok(reconciled.entities.some((e) => e.id === entityIdForCollection("popis")));

  const relationships = buildRelationships({
    config: popiArchitectureConfig,
    entities: reconciled.entities,
    fields: reconciled.fields,
    manifest,
  });
  assert.ok(relationships.length > 0);

  const lineage = buildLineageArtifacts({
    config: popiArchitectureConfig,
    entities: reconciled.entities,
    fields: reconciled.fields,
    relationships,
    manifest,
  });

  assert.ok(lineage.uiEntities.length >= 3, "entidades de UI criadas");
  assert.ok(lineage.usages.length > 0, "usages gerados");
  assert.ok(lineage.dependencies.length > 0, "dependencies geradas");

  const secretariaField =
    reconciled.fields.find((f) => f.field_path === "secretaria_id") ||
    reconciled.fields.find((f) => f.field_path.endsWith("secretaria_id"));
  assert.ok(secretariaField, "campo secretaria_id no catálogo");

  const passoField =
    reconciled.fields.find((f) => f.field_path === "passo_a_passo") ||
    reconciled.fields.find((f) => f.field_path.includes("passo_a_passo"));
  assert.ok(passoField, "campo passo_a_passo no catálogo");

  console.log("4. Impacto de alterar POPI.secretaria_id...");
  const allEntities = [...reconciled.entities, ...lineage.uiEntities];
  const impact = analyzeImpact({
    subjectId: secretariaField!.id,
    changeKind: "alter_field",
    entities: allEntities,
    fields: reconciled.fields,
    relationships,
    dependencies: lineage.dependencies,
    usages: lineage.usages,
    maxDepth: 3,
  });
  assert.ok(impact.direct.length + impact.indirect.length > 0, "impactos encontrados");
  assert.ok(impact.usageCount > 0, "usos relacionados a secretaria_id");
  const impactText = JSON.stringify(impact);
  assert.ok(
    /PopiForm|firebaseSync|generate-popi|firestore\.rules|popis/i.test(impactText),
    "impacto menciona formulário/sync/API/rules/coleção"
  );

  console.log("5. Impacto de alterar POPIInput.passo_a_passo...");
  const impactPasso = analyzeImpact({
    subjectId: passoField!.id,
    changeKind: "alter_field",
    entities: allEntities,
    fields: reconciled.fields,
    relationships,
    dependencies: lineage.dependencies,
    usages: lineage.usages,
    maxDepth: 3,
  });
  assert.ok(impactPasso.usageCount > 0 || impactPasso.direct.length > 0);

  console.log("6. Grafo de linhagem a partir de popis...");
  const graph = buildLineageGraph({
    focusId: entityIdForCollection("popis"),
    entities: allEntities,
    fields: reconciled.fields,
    dependencies: lineage.dependencies,
    usages: lineage.usages,
    maxDepth: 3,
  });
  assert.ok(graph.nodes.length >= 1);
  assert.ok(graph.focusId === entityIdForCollection("popis"));

  console.log("7. Manifesto real / scan-code cobre POPI e sync...");
  // Garante que o extrator roda sobre arquivos reais sem explodir
  const realForm = path.join(rootDir, "src/components/PopiForm.tsx");
  if (fs.existsSync(realForm)) {
    const text = fs.readFileSync(realForm, "utf8");
    const realProps = extractPropertyUsagesFromSource(text, "src/components/PopiForm.tsx");
    assert.ok(Array.isArray(realProps));
  }

  const coreFiles = walkTsFiles(path.join(rootDir, "src/modules/data-architecture/core"));
  for (const f of coreFiles) {
    const rel = path.relative(rootDir, f);
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!/from ['\"].*firebase/.test(text), `core puro: ${rel}`);
  }

  // IDs estáveis
  const fid = fieldIdForPath("popis", "secretaria_id");
  assert.ok(fid.startsWith("fld__"));

  console.log("OK — test-da-lineage passou.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
