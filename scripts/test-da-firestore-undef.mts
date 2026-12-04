#!/usr/bin/env tsx
/**
 * Garante que evidences.path undefined não chega ao payload Firestore.
 */
import assert from "node:assert/strict";
import { stripUndefinedDeep } from "../src/modules/data-architecture/adapters/firestore-admin/stripUndefined.ts";
import {
  sanitizeEvidences,
  technicalEvidence,
} from "../src/modules/data-architecture/core/model/sanitizeEvidence.ts";
import { buildRelationships } from "../src/modules/data-architecture/core/relationships/relationshipEngine.ts";
import { popiArchitectureConfig } from "../src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts";
import {
  entityIdForCollection,
  fieldIdForPath,
} from "../src/modules/data-architecture/core/model/stableIds.ts";
import type {
  DaEntityDoc,
  DaFieldDoc,
} from "../src/modules/data-architecture/core/model/metadata.types.ts";
import type { StaticCodeManifest } from "../src/modules/data-architecture/core/ports/codeAnalyzer.port.ts";

function hasUndefinedDeep(value: unknown, path = ""): string | null {
  if (value === undefined) return path || "(root)";
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = hasUndefinedDeep(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hit = hasUndefinedDeep(v, path ? `${path}.${k}` : k);
      if (hit) return hit;
    }
  }
  return null;
}

function run() {
  console.log("1. technicalEvidence omite path/line undefined...");
  const ev = technicalEvidence({
    kind: "db_sample",
    path: undefined,
    line: undefined,
    detail: "sample",
  });
  assert.equal("path" in ev, false);
  assert.equal("line" in ev, false);
  assert.deepEqual(
    sanitizeEvidences([{ kind: "manual", detail: "x", path: undefined as unknown as string }]),
    [{ kind: "manual", detail: "x" }]
  );

  console.log("2. stripUndefinedDeep remove nested evidences.path...");
  const dirty = {
    discovered: {
      evidences: [{ kind: "db_sample", path: undefined, detail: "t" }],
    },
  };
  const clean = stripUndefinedDeep(dirty);
  assert.equal(hasUndefinedDeep(clean), null);
  assert.equal("path" in clean.discovered.evidences[0], false);

  console.log("3. buildRelationships FK sem path no evidence 0...");
  const now = new Date().toISOString();
  const popisId = entityIdForCollection("popis");
  const secId = entityIdForCollection("secretarias");
  const entities: DaEntityDoc[] = [
    {
      id: popisId,
      kind: "collection",
      name: "popis",
      collection_path: "popis",
      parent_entity_id: null,
      domain_id: null,
      code_path: null,
      discovered: {
        evidence_status: "observed_db",
        evidences: [{ kind: "db_sample", detail: "db" }],
        declared_in_code: false,
        observed_in_db: true,
        first_seen_at: now,
        last_verified_at: now,
      },
      ai_suggested: null,
      manual: { validation_status: "unreviewed" },
    },
    {
      id: secId,
      kind: "collection",
      name: "secretarias",
      collection_path: "secretarias",
      parent_entity_id: null,
      domain_id: null,
      code_path: null,
      discovered: {
        evidence_status: "observed_db",
        evidences: [{ kind: "db_sample", detail: "db" }],
        declared_in_code: false,
        observed_in_db: true,
        first_seen_at: now,
        last_verified_at: now,
      },
      ai_suggested: null,
      manual: { validation_status: "unreviewed" },
    },
  ];
  const fields: DaFieldDoc[] = [
    {
      id: fieldIdForPath("popis", "secretaria_id"),
      entity_id: popisId,
      collection_path: "popis",
      field_path: "secretaria_id",
      parent_field_id: null,
      structural_kind: "scalar",
      discovered: {
        declared_ts_type: null,
        declared_nullable: null,
        declared_optional: null,
        rules_validation: null,
        observed_db_types: { string: 1 },
        observed_formats: [],
        sampled_docs_count: 1,
        present_in_docs_count: 1,
        collection_total_docs: 1,
        coverage_pct: 100,
        coverage_mode: "complete",
        evidence_status: "observed_db",
        evidences: [{ kind: "db_sample", detail: "types" }],
        first_seen_at: now,
        last_verified_at: now,
      },
      ai_suggested: null,
      manual: { validation_status: "unreviewed" },
    },
  ];
  const emptyManifest: StaticCodeManifest = {
    schemaVersion: "1.0.0",
    gitCommitSha: null,
    generatedAt: now,
    entities: [],
    firestoreUsages: [],
    routes: [],
    rulesMatchers: [],
    blueprintEntityNames: [],
    notes: [],
  };

  const rels = buildRelationships({
    config: popiArchitectureConfig,
    entities,
    fields,
    manifest: emptyManifest,
  });
  assert.ok(rels.length > 0, "espera FK secretaria_id");
  for (const rel of rels) {
    const hit = hasUndefinedDeep(rel);
    assert.equal(hit, null, `undefined em ${rel.id}: ${hit}`);
    const payload = stripUndefinedDeep(rel);
    assert.equal(hasUndefinedDeep(payload), null);
    for (const e of rel.discovered.evidences) {
      assert.equal("path" in e && e.path === undefined, false);
    }
  }

  console.log("OK — firestore undef sanitize.");
}

run();
