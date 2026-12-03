#!/usr/bin/env tsx
/**
 * Testes Fase 4B — diff de snapshots + exportações JSON/CSV/MD.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSnapshotPayload,
  diffSnapshots,
} from "../src/modules/data-architecture/core/versioning/snapshotDiff.ts";
import {
  buildExportBundle,
  exportAgentSummaryMarkdown,
  formatDiffMarkdown,
} from "../src/modules/data-architecture/core/versioning/exporters.ts";
import type {
  CatalogState,
  DaEntityDoc,
  DaFieldDoc,
} from "../src/modules/data-architecture/core/model/metadata.types.ts";
import type { DaIssueDoc } from "../src/modules/data-architecture/core/model/diagnostics.types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function entity(id: string, name: string, kind: DaEntityDoc["kind"] = "collection"): DaEntityDoc {
  return {
    id,
    kind,
    name,
    collection_path: name,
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
    },
    ai_suggested: null,
    manual: { validation_status: "unreviewed" },
  };
}

function field(
  id: string,
  entityId: string,
  collection: string,
  fieldPath: string,
  tsType: string | null,
  observed: Record<string, number> = { string: 1 }
): DaFieldDoc {
  return {
    id,
    entity_id: entityId,
    collection_path: collection,
    field_path: fieldPath,
    parent_field_id: null,
    structural_kind: "scalar",
    discovered: {
      declared_ts_type: tsType,
      declared_nullable: false,
      declared_optional: false,
      rules_validation: null,
      observed_db_types: observed,
      observed_formats: [],
      sampled_docs_count: 1,
      present_in_docs_count: 1,
      collection_total_docs: 1,
      coverage_pct: 100,
      coverage_mode: "complete",
      evidence_status: "confirmed_code",
      evidences: [],
      first_seen_at: "2026-01-01T00:00:00.000Z",
      last_verified_at: "2026-01-01T00:00:00.000Z",
    },
    ai_suggested: null,
    manual: { validation_status: "unreviewed" },
  };
}

function issue(id: string, title: string, status: "unreviewed" | "validated" = "unreviewed"): DaIssueDoc {
  return {
    id,
    detector_code: "UNDOCUMENTED_FIELD",
    category: "documentation",
    severity: "info",
    title,
    description: title,
    recommendation: "doc",
    potential_impacts: [],
    affected_entity_ids: [],
    affected_field_ids: [],
    confidence: 1,
    evidence_status: "confirmed_code",
    evidences: [],
    sample_caveat: null,
    intentional_denormalization: false,
    discovered_at: "2026-01-01T00:00:00.000Z",
    last_verified_at: "2026-01-01T00:00:00.000Z",
    ai_suggested: null,
    manual: { validation_status: status },
  };
}

const v1 = buildSnapshotPayload({
  version: 1,
  created_at: "2026-01-01T00:00:00.000Z",
  entities: [entity("ent__col__popis", "popis"), entity("ent__col__users", "users")],
  fields: [
    field("fld1", "ent__col__popis", "popis", "name", "string"),
    field("fld2", "ent__col__popis", "popis", "year", "number", { number_int: 1 }),
  ],
  relationships: [
    {
      id: "rel1",
      source_entity_id: "ent__col__popis",
      target_entity_id: "ent__col__users",
      relation_type: "REFERENCES",
      direction: "forward",
      cardinality: "N:1",
      discovered: {
        evidence_status: "confirmed_code",
        evidences: [],
        confidence: 0.8,
        association_method: "foreign_key_field",
        first_seen_at: "2026-01-01T00:00:00.000Z",
        last_verified_at: "2026-01-01T00:00:00.000Z",
      },
      ai_suggested: null,
      manual: { validation_status: "unreviewed" },
    },
  ],
  issues: [issue("iss1", "old issue"), issue("iss2", "will resolve")],
});

const v2 = buildSnapshotPayload({
  version: 2,
  created_at: "2026-02-01T00:00:00.000Z",
  entities: [
    entity("ent__col__popis", "popis"),
    entity("ent__col__kg_runs", "kg_runs"), // added
    // users removed
  ],
  fields: [
    field("fld1", "ent__col__popis", "popis", "name", "string"),
    field("fld2", "ent__col__popis", "popis", "year", "string", { string: 1 }), // type change
    field("fld3", "ent__col__popis", "popis", "new_field", "boolean", { boolean: 1 }), // added
    // fld missing? we removed nothing from fields except conceptually
  ],
  relationships: [], // rel1 removed
  issues: [
    issue("iss1", "old issue"),
    issue("iss2", "will resolve", "validated"),
    issue("iss3", "new issue"),
  ],
});

const diff = diffSnapshots(v1, v2);
assert.ok(diff.collections_added.includes("kg_runs"));
assert.ok(diff.collections_removed.includes("users"));
assert.ok(diff.fields_added.includes("fld3"));
assert.equal(diff.type_changes.length, 1);
assert.equal(diff.type_changes[0].field_id, "fld2");
assert.ok(diff.relationships_removed.includes("rel1"));
assert.ok(diff.issues_new.includes("iss3"));
assert.ok(diff.issues_resolved.includes("iss2"));

const diffMd = formatDiffMarkdown(diff, 1, 2);
assert.ok(diffMd.includes("kg_runs"));
assert.ok(diffMd.includes("v1 → v2") || diffMd.includes("v1"));

const catalog: CatalogState = {
  entities: [entity("ent__col__popis", "popis")],
  fields: [field("fld1", "ent__col__popis", "popis", "name", "string")],
  relationships: [],
  usages: [],
  dependencies: [],
  issues: [issue("iss1", "undoc")],
  scanRuns: [],
  glossary: [],
  loadedAt: "2026-03-01T00:00:00.000Z",
};

const bundle = buildExportBundle(catalog, "POPi Test");
assert.ok(bundle.json.includes('"fields"'));
assert.ok(!bundle.json.includes("password"));
assert.ok(bundle.csv_fields.split("\n").length >= 2);
assert.ok(bundle.markdown.includes("popis"));
assert.ok(bundle.agent_summary_markdown.includes("DATA_ARCHITECTURE_SUMMARY"));
assert.ok(bundle.agent_summary_markdown.includes("Regras para agentes"));

const summary = exportAgentSummaryMarkdown(catalog, "POPi");
assert.ok(summary.includes("Consultar este resumo"));

// Artefatos de governança
assert.ok(
  fs.existsSync(path.join(root, ".cursor/rules/data-architecture-governance.mdc")),
  "regra Cursor deve existir"
);
assert.ok(
  fs.existsSync(path.join(root, "skills/data-architecture-guardian/skill.md")),
  "skill SSVC deve existir"
);

const shell = fs.readFileSync(
  path.join(root, "src/modules/data-architecture/ui/layout/DataArchitectureShell.tsx"),
  "utf8"
);
assert.ok(shell.includes("HistoryEvolutionTab"));
assert.ok(shell.includes('activeTab === "history"'));

const api = fs.readFileSync(path.join(root, "api/dataArchitecture.ts"), "utf8");
assert.ok(api.includes("/api/data-architecture/snapshot"));

console.log("OK test-da-versioning-export");
