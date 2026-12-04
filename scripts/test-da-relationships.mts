#!/usr/bin/env tsx
/**
 * Testes da Fase 2A — motor de relacionamentos, BFS, LOD e matriz.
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
  summarizeMatrix,
} from "../src/modules/data-architecture/core/relationships/relationshipMatrix.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";
import {
  entityIdForCollection,
  entityIdForDomain,
  entityIdForSubcollection,
} from "../src/modules/data-architecture/core/model/stableIds.ts";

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

function fixtureManifest(): StaticCodeManifest {
  return {
    schemaVersion: "1.0.0",
    gitCommitSha: "test-rel",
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
        symbol_name: "Secretaria",
        kind: "interface",
        file_path: "src/types.ts",
        fields: [
          {
            name: "name",
            ts_type: "string",
            optional: false,
            nullable: false,
            structural_kind: "scalar",
            evidence: { kind: "typescript", path: "src/types.ts", detail: "name" },
          },
        ],
        evidence: { kind: "typescript", path: "src/types.ts", detail: "Secretaria" },
      },
    ],
    firestoreUsages: [
      {
        operation: "read",
        collection_path_literal: "popis",
        is_collection_group: false,
        where_fields: ["secretaria_id"],
        file_path: "api/index.ts",
        function_name: "list",
        line: 10,
      },
      {
        operation: "create",
        collection_path_literal: "popis/{popiId}/inputs",
        is_collection_group: false,
        where_fields: [],
        file_path: "src/firebaseSync.ts",
        function_name: "saveInput",
        line: 20,
      },
    ],
    routes: [
      {
        method: "POST",
        path: "/api/generate-popi",
        file_path: "api/index.ts",
        line: 100,
      },
    ],
    rulesMatchers: [
      {
        path_pattern: "/popis/{popiId}",
        helpers_referenced: ["canAccessSecretaria", "isAdmin"],
        validators_referenced: ["isValidId"],
      },
    ],
    blueprintEntityNames: ["popis", "secretarias"],
    notes: [],
  };
}

async function run() {
  console.log("1. Fronteira: core/relationships sem imports do POPi...");
  const forbidden = [
    /from\s+['"](?:\.\.\/)*types['"]/,
    /from\s+['"].*PopiDataContext/,
    /from\s+['"].*\/permissions['"]/,
    /from\s+['"].*\/constants\//,
    /from\s+['"]@?\/?src\/types/,
  ];
  for (const file of walkTsFiles(path.join(rootDir, "src/modules/data-architecture/core"))) {
    const text = fs.readFileSync(file, "utf8");
    for (const re of forbidden) {
      assert.equal(re.test(text), false, `Import proibido em ${file}`);
    }
  }

  console.log("2. Inferência FK + CONTAINS/BELONGS_TO...");
  const manifest = fixtureManifest();
  const reconciled = reconcileCatalog({
    config: popiArchitectureConfig,
    manifest,
    observation: {
      inspected_at: new Date().toISOString(),
      reads_consumed: 5,
      max_reads: 1500,
      status: "completed",
      cursors_by_collection: {},
      notes: [],
      collections: [
        {
          collection_id: "popis",
          collection_path: "popis",
          is_subcollection: false,
          parent_collection_path: null,
          total_docs: 10,
          sampled_docs: 10,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [
            {
              field_path: "secretaria_id",
              parent_field_path: null,
              structural_kind: "scalar",
              observed_db_types: { string: 10 },
              observed_formats: ["id_slug"],
              present_in_docs_count: 10,
            },
            {
              field_path: "created_by",
              parent_field_path: null,
              structural_kind: "scalar",
              observed_db_types: { string: 10 },
              observed_formats: ["id_slug"],
              present_in_docs_count: 10,
            },
          ],
          subcollections: [
            {
              collection_id: "inputs",
              collection_path: "popis/{popiId}/inputs",
              is_subcollection: true,
              parent_collection_path: "popis",
              total_docs: 8,
              sampled_docs: 8,
              coverage_pct: 100,
              coverage_mode: "complete",
              fields: [
                {
                  field_path: "titulo",
                  parent_field_path: null,
                  structural_kind: "scalar",
                  observed_db_types: { string: 8 },
                  observed_formats: ["short-text"],
                  present_in_docs_count: 8,
                },
              ],
              subcollections: [],
            },
          ],
        },
        {
          collection_id: "secretarias",
          collection_path: "secretarias",
          is_subcollection: false,
          parent_collection_path: null,
          total_docs: 3,
          sampled_docs: 3,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [
            {
              field_path: "name",
              parent_field_path: null,
              structural_kind: "scalar",
              observed_db_types: { string: 3 },
              observed_formats: ["short-text"],
              present_in_docs_count: 3,
            },
          ],
          subcollections: [],
        },
        {
          collection_id: "users",
          collection_path: "users",
          is_subcollection: false,
          parent_collection_path: null,
          total_docs: 2,
          sampled_docs: 2,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [],
          subcollections: [],
        },
      ],
    },
    existingEntities: [],
    existingFields: [],
  });

  const popisId = entityIdForCollection("popis");
  const inputsId = entityIdForSubcollection("popis", "inputs");
  const secretariasId = entityIdForCollection("secretarias");
  const usersId = entityIdForCollection("users");
  const domainMap = entityIdForDomain("mapeamento");

  assert.ok(reconciled.entities.some((e) => e.id === popisId));
  assert.ok(reconciled.entities.some((e) => e.id === inputsId));

  const rels = buildRelationships({
    config: popiArchitectureConfig,
    entities: reconciled.entities,
    fields: reconciled.fields,
    manifest,
    existingRelationships: [],
  });

  assert.ok(rels.length > 0, "Gera relacionamentos");

  const contains = rels.find(
    (r) =>
      r.source_entity_id === popisId &&
      r.target_entity_id === inputsId &&
      r.relation_type === "CONTAINS"
  );
  assert.ok(contains, "Coleção CONTAINS subcoleção (não confundir com objeto aninhado)");

  const belongs = rels.find(
    (r) =>
      r.source_entity_id === inputsId &&
      r.target_entity_id === popisId &&
      r.relation_type === "BELONGS_TO"
  );
  assert.ok(belongs, "Subcoleção BELONGS_TO coleção");

  const fk = rels.find(
    (r) =>
      r.source_entity_id === popisId &&
      r.target_entity_id === secretariasId &&
      r.relation_type === "REFERENCES" &&
      r.discovered.reference_field_path === "secretaria_id"
  );
  assert.ok(fk, "FK secretaria_id → REFERENCES secretarias");
  assert.equal(fk!.cardinality, "N:1");
  assert.equal(fk!.discovered.association_method, "foreign_key_field");

  const createdBy = rels.find(
    (r) =>
      r.source_entity_id === popisId &&
      r.target_entity_id === usersId &&
      r.relation_type === "REFERENCES" &&
      r.discovered.reference_field_path === "created_by"
  );
  assert.ok(createdBy, "FK created_by → users");

  const domainContains = rels.find(
    (r) =>
      r.source_entity_id === domainMap &&
      r.target_entity_id === popisId &&
      r.relation_type === "CONTAINS"
  );
  assert.ok(domainContains, "Domínio CONTAINS coleção");

  const denorm = rels.find((r) => r.relation_type === "DERIVES_FROM" || r.relation_type === "GENERATES");
  assert.ok(denorm, "Desnormalizações conhecidas viram GENERATES/DERIVES_FROM");

  console.log("3. Preservação de manual em re-scan...");
  const reviewed = rels.map((r) =>
    r.id === fk!.id
      ? {
          ...r,
          manual: {
            ...r.manual,
            validation_status: "validated" as const,
            technical_notes: "ok",
            updated_by: "admin",
          },
        }
      : r
  );
  const again = buildRelationships({
    config: popiArchitectureConfig,
    entities: reconciled.entities,
    fields: reconciled.fields,
    manifest,
    existingRelationships: reviewed,
  });
  const preserved = again.find((r) => r.id === fk!.id);
  assert.equal(preserved?.manual.validation_status, "validated");
  assert.equal(preserved?.manual.technical_notes, "ok");

  console.log("4. Projeção LOD (sem campos por padrão) + BFS profundidade...");
  const projectedDefault = projectArchitectureSubgraph({
    entities: reconciled.entities,
    relationships: rels,
    focusEntityId: popisId,
    maxDepth: 1,
  });
  assert.ok(projectedDefault.nodes.some((n) => n.id === popisId));
  assert.ok(
    projectedDefault.nodes.every((n) => n.lod_tier === "core"),
    "LOD padrão não explode campos"
  );
  assert.ok(projectedDefault.hopDistances.get(popisId) === 0);
  for (const [, d] of projectedDefault.hopDistances) {
    assert.ok(d <= 1, "BFS depth 1");
  }

  const depth2 = projectArchitectureSubgraph({
    entities: reconciled.entities,
    relationships: rels,
    focusEntityId: popisId,
    maxDepth: 2,
  });
  assert.ok([...depth2.hopDistances.values()].some((d) => d === 2) || depth2.nodes.length >= projectedDefault.nodes.length);

  const depth4 = projectArchitectureSubgraph({
    entities: reconciled.entities,
    relationships: rels,
    focusEntityId: popisId,
    maxDepth: 4,
  });
  assert.ok(depth4.nodes.length >= depth2.nodes.length);

  const popisEntity = reconciled.entities.find((e) => e.id === popisId)!;
  const fieldNodes = buildFieldNodesForEntity(popisEntity, reconciled.fields);
  assert.ok(fieldNodes.length >= 1, "Expansão sob demanda de campos");
  const fieldEdges = buildFieldContainmentEdges(popisId, fieldNodes);
  assert.equal(fieldEdges.length, fieldNodes.length);

  console.log("5. Matriz coleção × coleção...");
  const matrix = buildRelationshipMatrix({
    entities: reconciled.entities,
    relationships: rels,
    includeSubcollections: true,
  });
  assert.ok(matrix.collections.some((c) => c.name === "popis"));
  assert.ok(matrix.collections.some((c) => c.name === "secretarias"));
  const cell = getMatrixCell(matrix, popisId, secretariasId);
  assert.ok(cell);
  assert.equal(cell!.status, "confirmed");
  assert.ok(cell!.connecting_fields.includes("secretaria_id"));
  assert.ok(cell!.relation_types.includes("REFERENCES"));

  const emptyCell = matrix.cells.find(
    (c) =>
      c.status === "none" &&
      c.source_collection_id !== c.target_collection_id
  );
  assert.ok(emptyCell, "Células sem relação ficam como none (não identificadas)");

  const summary = summarizeMatrix(matrix);
  assert.ok(summary.confirmed > 0);
  assert.ok(summary.none > 0);

  console.log("6. Tipos cobertos (amostra dos 15)...");
  const types = new Set(rels.map((r) => r.relation_type));
  for (const t of [
    "CONTAINS",
    "BELONGS_TO",
    "REFERENCES",
    "REFERENCED_BY",
    "GENERATES",
    "DERIVES_FROM",
    "AUTHORIZES",
  ] as const) {
    assert.ok(types.has(t), `Esperado tipo ${t}`);
  }

  console.log("OK — test-da-relationships passou.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
