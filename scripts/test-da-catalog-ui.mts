#!/usr/bin/env tsx
/**
 * Testes da Fase 1B — árvore de catálogo, busca sem acento e preservação de curadoria.
 */
import assert from "node:assert/strict";
import { reconcileCatalog } from "../src/modules/data-architecture/core/discovery/reconciler.ts";
import { computeCatalogOverview, isFieldDocumented } from "../src/modules/data-architecture/core/discovery/coverageCalculator.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";
import type { CatalogState, DaEntityDoc, DaFieldDoc } from "../src/modules/data-architecture/core/model/metadata.types.ts";
import { ROUTES } from "../src/constants/routes.ts";
import { canManageDataArchitecture, isAdminProfile } from "../src/permissions.ts";
import type { UserProfile } from "../src/types.ts";

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function buildTreeLabels(entities: DaEntityDoc[], fields: DaFieldDoc[]): string[] {
  const domains = entities.filter((e) => e.kind === "domain").map((e) => e.name);
  const collections = entities.filter((e) => e.kind === "collection").map((e) => e.name);
  const subs = entities.filter((e) => e.kind === "subcollection").map((e) => e.name);
  const topFields = fields
    .filter((f) => !f.parent_field_id)
    .map((f) => f.field_path)
    .slice(0, 20);
  return [...domains, ...collections, ...subs, ...topFields];
}

async function run() {
  console.log("1. Rota e permissão admin...");
  assert.equal(ROUTES.adminDataArchitecture, "/admin/arquitetura-dados");
  const admin: UserProfile = {
    uid: "u1",
    email: "a@x.com",
    display_name: "Admin",
    photo_url: null,
    role: "admin",
    secretaria_ids: [],
    active: true,
    created_at: "",
    updated_at: "",
  };
  const user: UserProfile = { ...admin, role: "usuario", uid: "u2" };
  assert.equal(isAdminProfile(admin), true);
  assert.equal(canManageDataArchitecture(admin), true);
  assert.equal(canManageDataArchitecture(user), false);

  console.log("2. Catálogo: flat default + domínio opcional; subcoleções no overview...");
  const manifest: StaticCodeManifest = {
    schemaVersion: "1.0.0",
    gitCommitSha: "test",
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
            name: "passo",
            ts_type: "Passo[]",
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
            evidence: { kind: "typescript", path: "src/types.ts", detail: "passo" },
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
        line: 10,
      },
      {
        operation: "read",
        collection_path_literal: "popis/{id}/inputs",
        is_collection_group: false,
        where_fields: [],
        file_path: "src/firebaseSync.ts",
        function_name: "loadInputs",
        line: 20,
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
      reads_consumed: 3,
      max_reads: 1500,
      status: "completed",
      cursors_by_collection: {},
      notes: [],
      collections: [
        {
          collection_id: "popis",
          collection_path: "popis",
          parent_collection_path: null,
          is_subcollection: false,
          total_docs: 2,
          sampled_docs: 2,
          coverage_pct: 100,
          coverage_mode: "complete",
          fields: [
            {
              field_path: "title",
              parent_field_path: null,
              structural_kind: "scalar",
              observed_db_types: { string: 2 },
              observed_formats: ["short_text"],
              present_in_docs_count: 2,
            },
          ],
          subcollections: [
            {
              collection_id: "inputs",
              collection_path: "popis/{docId}/inputs",
              parent_collection_path: "popis",
              is_subcollection: true,
              total_docs: 2,
              sampled_docs: 2,
              coverage_pct: 100,
              coverage_mode: "complete",
              fields: [
                {
                  field_path: "routine_name",
                  parent_field_path: null,
                  structural_kind: "scalar",
                  observed_db_types: { string: 2 },
                  observed_formats: ["short_text"],
                  present_in_docs_count: 2,
                },
              ],
              subcollections: [],
            },
          ],
        },
      ],
    },
  });

  const labels = buildTreeLabels(reconciled.entities, reconciled.fields);
  assert.ok(labels.includes("Mapeamento"), "domínio Mapeamento (dados)");
  assert.ok(labels.includes("popis"), "coleção popis");
  assert.ok(labels.includes("inputs"), "subcoleção inputs");
  assert.ok(
    reconciled.fields.some((f) => f.field_path === "title"),
    "campo title"
  );
  assert.ok(
    reconciled.fields.some((f) => f.field_path.includes("atividade") || f.field_path === "passo"),
    "objeto/atributo aninhado"
  );

  // Flat (default OFF): coleções/subs/campos sem exigir nó de domínio na raiz
  const flatRoots = reconciled.entities
    .filter((e) => e.kind === "collection")
    .map((e) => e.name);
  assert.ok(flatRoots.includes("popis"), "lista flat inclui coleção popis");
  const subList = reconciled.entities
    .filter((e) => e.kind === "subcollection")
    .slice()
    .sort((a, b) =>
      (a.collection_path || a.name).localeCompare(b.collection_path || b.name, "pt-BR")
    );
  assert.ok(subList.length >= 1, "lista de subcoleções para drawer");
  assert.equal(subList[0]!.name, "inputs");

  console.log("3. Busca global sem acento...");
  const haystack = reconciled.entities
    .map((e) => normalize(`${e.name} ${e.collection_path || ""}`))
    .join(" | ");
  assert.ok(normalize("Mapeamento").includes("mapeamento"));
  assert.ok(haystack.includes(normalize("popis")));

  console.log("4. Persistência lógica de edição manual sem sobrescrita...");
  const field =
    reconciled.fields.find((f) => f.field_path === "secretaria_id") ||
    reconciled.fields[0];
  assert.ok(field, "campo para curadoria");
  const curated = {
    ...field,
    manual: {
      ...field.manual,
      friendly_name: "Título amigável",
      functional_description: "Descrição com acentuação",
      validation_status: "validated" as const,
    },
  };
  const again = reconcileCatalog({
    config: popiArchitectureConfig,
    manifest,
    observation: null,
    existingEntities: reconciled.entities,
    existingFields: reconciled.fields.map((f) => (f.id === curated.id ? curated : f)),
  });
  const preserved = again.fields.find((f) => f.id === curated.id);
  assert.ok(preserved, `campo ${curated.id} deve reaparecer no re-scan de código`);
  assert.equal(preserved!.manual.friendly_name, "Título amigável");
  assert.equal(isFieldDocumented(preserved!), true);

  const state: CatalogState = {
    entities: again.entities,
    fields: again.fields,
    scanRuns: [],
    glossary: [],
    loadedAt: new Date().toISOString(),
  };
  const overview = computeCatalogOverview(state);
  assert.ok(overview.collections >= 1);
  assert.ok(overview.subcollections >= 1);
  assert.ok(overview.documented_fields_pct >= 0);

  console.log("\n✅ test-da-catalog-ui: todos os testes passaram.");
}

run().catch((err) => {
  console.error("\n❌ test-da-catalog-ui falhou:", err);
  process.exit(1);
});
