#!/usr/bin/env tsx
/**
 * Testes da Fase 2B — projeção visual, expansão de campos, matriz e abas habilitadas.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconcileCatalog } from "../src/modules/data-architecture/core/discovery/reconciler.ts";
import {
  buildFieldContainmentEdges,
  buildFieldNodesForEntity,
  buildRelationships,
  projectArchitectureSubgraph,
} from "../src/modules/data-architecture/core/relationships/relationshipEngine.ts";
import {
  buildRelationshipMatrix,
  getMatrixCell,
} from "../src/modules/data-architecture/core/relationships/relationshipMatrix.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";
import { entityIdForCollection } from "../src/modules/data-architecture/core/model/stableIds.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

async function run() {
  console.log("1. Arquivos de UI da Fase 2B existem...");
  for (const rel of [
    "src/modules/data-architecture/ui/components/ArchitectureGraphCanvas.tsx",
    "src/modules/data-architecture/ui/tabs/RelationshipGraphTab.tsx",
    "src/modules/data-architecture/ui/tabs/RelationshipMatrixTab.tsx",
  ]) {
    assert.ok(fs.existsSync(path.join(rootDir, rel)), rel);
  }

  const shell = fs.readFileSync(
    path.join(rootDir, "src/modules/data-architecture/ui/layout/DataArchitectureShell.tsx"),
    "utf8"
  );
  assert.ok(shell.includes("RelationshipGraphTab"));
  assert.ok(shell.includes("RelationshipMatrixTab"));

  const ctx = fs.readFileSync(
    path.join(rootDir, "src/modules/data-architecture/ui/context/DataArchitectureContext.tsx"),
    "utf8"
  );
  assert.ok(ctx.includes('"relationships"'));
  assert.ok(ctx.includes('"matrix"'));
  assert.ok(ctx.includes("reviewRelationship"));

  const canvas = fs.readFileSync(
    path.join(
      rootDir,
      "src/modules/data-architecture/ui/components/ArchitectureGraphCanvas.tsx"
    ),
    "utf8"
  );
  assert.ok(canvas.includes("react-force-graph-2d"));
  assert.ok(!canvas.includes("types/intelligence"), "Canvas DA não acopla ao POP Intelligence");

  console.log("2. Projeção visual: campos ocultos por padrão, expansão sob demanda...");
  const manifest: StaticCodeManifest = {
    schemaVersion: "1.0.0",
    gitCommitSha: "ui",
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
        where_fields: [],
        file_path: "src/firebaseSync.ts",
        function_name: null,
        line: 1,
      },
      {
        operation: "read",
        collection_path_literal: "secretarias",
        is_collection_group: false,
        where_fields: [],
        file_path: "src/firebaseSync.ts",
        function_name: null,
        line: 2,
      },
    ],
    routes: [],
    rulesMatchers: [],
    blueprintEntityNames: [],
    notes: [],
  };

  const reconciled = reconcileCatalog({
    config: popiArchitectureConfig,
    manifest,
    observation: {
      inspected_at: new Date().toISOString(),
      reads_consumed: 2,
      max_reads: 100,
      status: "completed",
      cursors_by_collection: {},
      notes: [],
      collections: [
        {
          collection_id: "popis",
          collection_path: "popis",
          is_subcollection: false,
          parent_collection_path: null,
          total_docs: 1,
          sampled_docs: 1,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [
            {
              field_path: "secretaria_id",
              parent_field_path: null,
              structural_kind: "scalar",
              observed_db_types: { string: 1 },
              observed_formats: [],
              present_in_docs_count: 1,
            },
            {
              field_path: "titulo",
              parent_field_path: null,
              structural_kind: "scalar",
              observed_db_types: { string: 1 },
              observed_formats: [],
              present_in_docs_count: 1,
            },
          ],
          subcollections: [],
        },
        {
          collection_id: "secretarias",
          collection_path: "secretarias",
          is_subcollection: false,
          parent_collection_path: null,
          total_docs: 1,
          sampled_docs: 1,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [],
          subcollections: [],
        },
      ],
    },
  });

  const rels = buildRelationships({
    config: popiArchitectureConfig,
    entities: reconciled.entities,
    fields: reconciled.fields,
    manifest,
  });

  const popisId = entityIdForCollection("popis");
  const base = projectArchitectureSubgraph({
    entities: reconciled.entities,
    relationships: rels,
    focusEntityId: popisId,
    maxDepth: 2,
  });
  assert.ok(base.nodes.every((n) => n.kind !== "field"));

  const entity = reconciled.entities.find((e) => e.id === popisId)!;
  const fieldNodes = buildFieldNodesForEntity(entity, reconciled.fields);
  assert.ok(fieldNodes.length >= 2);
  const fieldEdges = buildFieldContainmentEdges(popisId, fieldNodes);
  assert.equal(fieldEdges.length, fieldNodes.length);
  assert.ok(fieldEdges.every((e) => e.relation_type === "CONTAINS"));

  console.log("3. Clique de interseção da matriz expõe campos/cardinalidade/confiança...");
  const matrix = buildRelationshipMatrix({
    entities: reconciled.entities,
    relationships: rels,
  });
  const secretariasId = entityIdForCollection("secretarias");
  const cell = getMatrixCell(matrix, popisId, secretariasId);
  assert.ok(cell);
  assert.equal(cell!.status, "confirmed");
  assert.ok(cell!.connecting_fields.includes("secretaria_id"));
  assert.ok(cell!.cardinalities.length > 0);
  assert.ok(cell!.max_confidence > 0);

  console.log("OK — test-da-relationships-ui passou.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
