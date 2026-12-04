#!/usr/bin/env tsx
/**
 * Testes da Fase 4A — 13 detectores + sanitização / validação de IA semântica.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  listDiagnosticDetectors,
  runArchitectureDiagnostics,
  summarizeDiagnostics,
} from "../src/modules/data-architecture/core/diagnostics/architectureDiagnostics.ts";
import {
  assertNoForbiddenPayload,
  buildSanitizedArchitectureDigest,
  validateSemanticSuggestions,
} from "../src/modules/data-architecture/core/ai/semanticEnrichment.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import type { DaEntityDoc, DaFieldDoc } from "../src/modules/data-architecture/core/model/metadata.types.ts";
import type { DaDependencyDoc } from "../src/modules/data-architecture/core/model/lineage.types.ts";
import type { DaRelationshipDoc } from "../src/modules/data-architecture/core/model/relationships.types.ts";
import {
  entityIdForCollection,
  fieldIdForPath,
  issueId,
} from "../src/modules/data-architecture/core/model/stableIds.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function baseEntity(partial: Partial<DaEntityDoc> & Pick<DaEntityDoc, "id" | "kind" | "name">): DaEntityDoc {
  return {
    collection_path: partial.collection_path ?? partial.name,
    parent_entity_id: null,
    domain_id: null,
    code_path: null,
    discovered: {
      evidence_status: "confirmed_code",
      evidences: [],
      declared_in_code: true,
      observed_in_db: true,
      first_seen_at: "2026-01-01T00:00:00.000Z",
      last_verified_at: "2026-01-01T00:00:00.000Z",
      total_docs: 10,
      sampled_docs: 10,
      coverage_pct: 100,
      coverage_mode: "complete",
    },
    ai_suggested: null,
    manual: { validation_status: "unreviewed" },
    ...partial,
  };
}

function baseField(
  partial: Partial<DaFieldDoc> &
    Pick<DaFieldDoc, "id" | "entity_id" | "collection_path" | "field_path">
): DaFieldDoc {
  return {
    parent_field_id: null,
    structural_kind: "scalar",
    discovered: {
      declared_ts_type: "string",
      declared_nullable: false,
      declared_optional: false,
      rules_validation: null,
      observed_db_types: { string: 10 },
      observed_formats: [],
      sampled_docs_count: 10,
      present_in_docs_count: 10,
      collection_total_docs: 10,
      coverage_pct: 100,
      coverage_mode: "complete",
      evidence_status: "confirmed_code",
      evidences: [{ kind: "typescript", path: "src/types.ts", detail: partial.field_path }],
      first_seen_at: "2026-01-01T00:00:00.000Z",
      last_verified_at: "2026-01-01T00:00:00.000Z",
    },
    ai_suggested: null,
    manual: { validation_status: "unreviewed" },
    ...partial,
  };
}

// --- 13 detectores registrados ---
{
  const codes = listDiagnosticDetectors();
  assert.equal(codes.length, 13, "devem existir exatamente 13 detectores");
}

// --- Fixtures cobrindo os 13 ---
{
  const popisId = entityIdForCollection("popis");
  const usersId = entityIdForCollection("users");
  const settingsId = entityIdForCollection("settings");

  const entities: DaEntityDoc[] = [
    baseEntity({ id: popisId, kind: "collection", name: "popis", collection_path: "popis" }),
    baseEntity({ id: usersId, kind: "collection", name: "users", collection_path: "users" }),
    baseEntity({
      id: settingsId,
      kind: "collection",
      name: "settings",
      collection_path: "settings",
    }),
    // duplicata estrutural
    baseEntity({
      id: `${popisId}__dup`,
      kind: "collection",
      name: "popis",
      collection_path: "popis",
    }),
  ];

  const fields: DaFieldDoc[] = [
    // TS ausente no banco (cobertura completa)
    baseField({
      id: fieldIdForPath("popis", "ghost_field"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "ghost_field",
      discovered: {
        ...baseField({
          id: "x",
          entity_id: popisId,
          collection_path: "popis",
          field_path: "ghost_field",
        }).discovered,
        declared_ts_type: "string",
        observed_db_types: {},
        present_in_docs_count: 0,
        sampled_docs_count: 10,
        collection_total_docs: 10,
        coverage_mode: "complete",
        coverage_pct: 100,
      },
    }),
    // DB sem declaração TS
    baseField({
      id: fieldIdForPath("popis", "legacy_only"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "legacy_only",
      discovered: {
        ...baseField({
          id: "y",
          entity_id: popisId,
          collection_path: "popis",
          field_path: "legacy_only",
        }).discovered,
        declared_ts_type: null,
        observed_db_types: { string: 5 },
        present_in_docs_count: 5,
      },
    }),
    // tipos mistos
    baseField({
      id: fieldIdForPath("popis", "mixed_type"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "mixed_type",
      discovered: {
        ...baseField({
          id: "z",
          entity_id: popisId,
          collection_path: "popis",
          field_path: "mixed_type",
        }).discovered,
        observed_db_types: { string: 4, number_int: 3 },
      },
    }),
    // homônimos com tipos diferentes
    baseField({
      id: fieldIdForPath("popis", "status"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "status",
      discovered: {
        ...baseField({
          id: "a",
          entity_id: popisId,
          collection_path: "popis",
          field_path: "status",
        }).discovered,
        declared_ts_type: "string",
      },
    }),
    baseField({
      id: fieldIdForPath("users", "status"),
      entity_id: usersId,
      collection_path: "users",
      field_path: "status",
      discovered: {
        ...baseField({
          id: "b",
          entity_id: usersId,
          collection_path: "users",
          field_path: "status",
        }).discovered,
        declared_ts_type: "number",
        observed_db_types: { number_int: 2 },
      },
    }),
    // sinônimos (mesmo radical após strip de sufixos)
    baseField({
      id: fieldIdForPath("popis", "secretaria_name"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "secretaria_name",
    }),
    baseField({
      id: fieldIdForPath("popis", "secretaria_nome"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "secretaria_nome",
    }),
    // sem documentação (já é o default)
    baseField({
      id: fieldIdForPath("popis", "undoc_field"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "undoc_field",
    }),
    // TS mismatch
    baseField({
      id: fieldIdForPath("popis", "year"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "year",
      discovered: {
        ...baseField({
          id: "c",
          entity_id: popisId,
          collection_path: "popis",
          field_path: "year",
        }).discovered,
        declared_ts_type: "number",
        observed_db_types: { string: 8 },
      },
    }),
    // nomenclatura mista
    baseField({
      id: fieldIdForPath("popis", "createdAt"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "createdAt",
    }),
    baseField({
      id: fieldIdForPath("popis", "updated_at"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "updated_at",
    }),
    // sensível + denorm intencional
    baseField({
      id: fieldIdForPath("popis", "created_by_email"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "created_by_email",
    }),
    baseField({
      id: fieldIdForPath("users", "email"),
      entity_id: usersId,
      collection_path: "users",
      field_path: "email",
    }),
    // users SEM secretaria_id → missing isolation (users não é exempt)
    baseField({
      id: fieldIdForPath("users", "role"),
      entity_id: usersId,
      collection_path: "users",
      field_path: "role",
    }),
    // popis COM secretaria_id
    baseField({
      id: fieldIdForPath("popis", "secretaria_id"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "secretaria_id",
    }),
  ];

  const relationships: DaRelationshipDoc[] = [
    {
      id: "rel__orphan_test",
      source_entity_id: popisId,
      target_entity_id: "ent__col__nao_existe",
      relation_type: "REFERENCES",
      direction: "forward",
      cardinality: "N:1",
      discovered: {
        association_method: "foreign_key_field",
        reference_field_path: "secretaria_id",
        confidence: 0.5,
        evidence_status: "unverified",
        evidences: [{ kind: "typescript", detail: "orphan fixture" }],
        first_seen_at: "2026-01-01T00:00:00.000Z",
        last_verified_at: "2026-01-01T00:00:00.000Z",
      },
      ai_suggested: null,
      manual: { validation_status: "unreviewed" },
    },
  ];

  const dependencies: DaDependencyDoc[] = [
    {
      id: "dep_a",
      origin_id: "node_a",
      target_id: "node_b",
      origin_stage: "ui",
      target_stage: "service",
      depth: 1,
      path_node_ids: ["node_a", "node_b"],
      relation_summary: "a->b",
      confidence: 0.8,
      evidence_status: "confirmed_code",
      evidences: [],
      first_seen_at: "2026-01-01T00:00:00.000Z",
      last_verified_at: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "dep_b",
      origin_id: "node_b",
      target_id: "node_a",
      origin_stage: "service",
      target_stage: "ui",
      depth: 1,
      path_node_ids: ["node_b", "node_a"],
      relation_summary: "b->a",
      confidence: 0.8,
      evidence_status: "confirmed_code",
      evidences: [],
      first_seen_at: "2026-01-01T00:00:00.000Z",
      last_verified_at: "2026-01-01T00:00:00.000Z",
    },
  ];

  const issues = runArchitectureDiagnostics({
    config: popiArchitectureConfig,
    entities,
    fields,
    relationships,
    usages: [],
    dependencies,
  });

  const byDetector = new Set(issues.map((i) => i.detector_code));
  for (const code of listDiagnosticDetectors()) {
    assert.ok(byDetector.has(code), `detector ${code} deve produzir ao menos 1 issue nas fixtures`);
  }

  const summary = summarizeDiagnostics(issues);
  assert.ok(summary.total >= 13);
  assert.equal(summary.open, summary.total);

  // preserva manual existente
  const existingId = issueId("UNDOCUMENTED_FIELD", fieldIdForPath("popis", "undoc_field"));
  const withManual = runArchitectureDiagnostics({
    config: popiArchitectureConfig,
    entities,
    fields,
    relationships,
    usages: [],
    dependencies,
    existingIssues: [
      {
        id: existingId,
        detector_code: "UNDOCUMENTED_FIELD",
        category: "documentation",
        severity: "info",
        title: "old",
        description: "old",
        recommendation: "old",
        potential_impacts: [],
        affected_entity_ids: [],
        affected_field_ids: [],
        confidence: 1,
        evidence_status: "confirmed_code",
        evidences: [],
        sample_caveat: null,
        intentional_denormalization: false,
        discovered_at: "2025-01-01T00:00:00.000Z",
        last_verified_at: "2025-01-01T00:00:00.000Z",
        ai_suggested: null,
        manual: {
          validation_status: "validated",
          technical_notes: "ok humano",
          reviewed_by: "u1",
          reviewed_at: "2025-06-01T00:00:00.000Z",
        },
      },
    ],
  });
  const preserved = withManual.find((i) => i.id === existingId);
  assert.ok(preserved);
  assert.equal(preserved!.manual.validation_status, "validated");
  assert.equal(preserved!.manual.technical_notes, "ok humano");
  assert.equal(preserved!.discovered_at, "2025-01-01T00:00:00.000Z");

  // denorm intencional → severity info no SENSITIVE
  const emailIssue = issues.find(
    (i) =>
      i.detector_code === "SENSITIVE_EXPOSURE_RISK" &&
      i.affected_field_ids.includes(fieldIdForPath("popis", "created_by_email"))
  );
  assert.ok(emailIssue);
  assert.equal(emailIssue!.intentional_denormalization, true);
  assert.equal(emailIssue!.severity, "info");
}

// --- Sanitização / anti-alucinação ---
{
  const popisId = entityIdForCollection("popis");
  const fieldId = fieldIdForPath("popis", "secretaria_id");
  const entities: DaEntityDoc[] = [
    baseEntity({ id: popisId, kind: "collection", name: "popis", collection_path: "popis" }),
  ];
  const fields: DaFieldDoc[] = [
    baseField({
      id: fieldId,
      entity_id: popisId,
      collection_path: "popis",
      field_path: "secretaria_id",
    }),
  ];

  const digest = buildSanitizedArchitectureDigest({
    config: popiArchitectureConfig,
    entities,
    fields,
  });
  assertNoForbiddenPayload(digest);
  assert.ok(!JSON.stringify(digest).includes("password"));

  assert.throws(() => {
    assertNoForbiddenPayload({ fields: [{ id: "x", value: "secret-value" }] });
  });

  const validated = validateSemanticSuggestions(
    {
      field_suggestions: [
        {
          field_id: fieldId,
          friendly_name: "Secretaria",
          functional_description: "Identificador da secretaria",
          confidence: 0.9,
        },
        {
          field_id: "fld__inventado",
          friendly_name: "Hack",
          confidence: 0.9,
        },
        {
          field_id: fieldId,
          example_value: "sec-123",
          confidence: 0.5,
        },
      ],
      glossary_suggestions: [
        { term: "POPI", definition: "Procedimento operativo", confidence: 0.8 },
      ],
      equivalence_suggestions: [],
    },
    digest
  );
  assert.equal(validated.field_suggestions.length, 1);
  assert.ok(validated.rejected_count >= 2);
  assert.equal(validated.glossary_suggestions.length, 1);
}

// --- Fronteira: core/diagnostics e core/ai não importam POPi ---
{
  const coreDir = path.join(rootDir, "src/modules/data-architecture/core");
  const forbidden = [
    'from "../../../types"',
    'from "../../../../types"',
    "PopiDataContext",
    "firebaseSync",
    'from "../../../permissions"',
  ];
  function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.tsx?$/.test(entry.name)) out.push(full);
    }
    return out;
  }
  for (const file of walk(coreDir)) {
    const src = fs.readFileSync(file, "utf8");
    for (const bad of forbidden) {
      assert.ok(!src.includes(bad), `${file} não deve importar POPi (${bad})`);
    }
  }
}

// --- Manifesto real (se existir): detectores rodam sem throw ---
{
  const manifestPath = path.join(rootDir, "generated/data-architecture-code-manifest.json");
  if (fs.existsSync(manifestPath)) {
    const { reconcileCatalog } = await import(
      "../src/modules/data-architecture/core/discovery/reconciler.ts"
    );
    const { buildRelationships } = await import(
      "../src/modules/data-architecture/core/relationships/relationshipEngine.ts"
    );
    const { buildLineageArtifacts } = await import(
      "../src/modules/data-architecture/core/lineage/lineageBuilder.ts"
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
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
    const issues = runArchitectureDiagnostics({
      config: popiArchitectureConfig,
      entities: [...reconciled.entities, ...lineage.uiEntities],
      fields: reconciled.fields,
      relationships,
      usages: lineage.usages,
      dependencies: lineage.dependencies,
    });
    assert.ok(issues.length > 0, "manifesto real deve gerar issues");
    console.log(`manifesto real: ${issues.length} issues`);
  }
}

console.log("OK test-da-diagnostics");
