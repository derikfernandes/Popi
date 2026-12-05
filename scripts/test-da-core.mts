#!/usr/bin/env tsx
/**
 * Testes do Data Architecture com dados parciais, legados e corrompidos.
 * Uso: npm run test:da
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { buildCatalog } from "../src/modules/data-architecture/core/catalog.ts";
import { extractShape } from "../src/modules/data-architecture/core/shape.ts";
import { isQuotaError, classifyError } from "../src/modules/data-architecture/core/errors.ts";
import { parseFirestoreRules } from "../src/modules/data-architecture/core/rulesParser.ts";
import { buildSnapshotPayload, diffSnapshots } from "../src/modules/data-architecture/core/snapshot.ts";
import { exportCatalogJson, exportCatalogMarkdown, exportFieldsCsv } from "../src/modules/data-architecture/core/exporters.ts";
import {
  mergeObservations,
  mergeOverlays,
  normalizeCodeModel,
  normalizeObservation,
  normalizeOverlayDoc,
  normalizeScanCollectionResponse,
  normalizeScanRun,
  normalizeSnapshot,
} from "../src/modules/data-architecture/core/normalize.ts";
import { popiConfig } from "../src/modules/data-architecture/config/popi.ts";
import { scanCollection } from "../src/modules/data-architecture/server/routes.ts";

const root = process.cwd();
const code = normalizeCodeModel(JSON.parse(fs.readFileSync(path.join(root, "generated/data-architecture-code-model.json"), "utf8")));

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`ok  ${name}`);
  } catch (err) {
    console.error(`FALHOU  ${name}`);
    throw err;
  }
}

const legacyFieldDocs = [
  // Exatamente o caso que deixava a página em branco: da_fields criado sem `manual`.
  { collection_path: "popis", field_path: "title", discovered: { declared_ts_type: "string" } },
  { collection_path: "popis", field_path: "status", manual: null },
  { collection_path: "popis", field_path: "secretaria_id", manual: { validation_status: "validated", functional_description: "Secretaria dona" } },
  { collection_path: "popis/{popiId}/inputs", field_path: "fonte", manual: { validation_status: "needs_attention", updated_at: { seconds: 1764900000, nanoseconds: 0 } } },
  "lixo",
  null,
  42,
];

await test("doc legado de da_fields sem `manual` não quebra a normalização (validation_status)", () => {
  const overlays = legacyFieldDocs.map((d) => normalizeOverlayDoc("da_fields", d));
  assert.equal(overlays.filter(Boolean).length, 2);
  const map = mergeOverlays(overlays);
  assert.equal(map.get("fld:popis#secretaria_id")?.review_status, "validated");
  assert.equal(map.get("fld:popis#secretaria_id")?.description, "Secretaria dona");
  assert.equal(map.get("fld:popis/*/inputs#fonte")?.review_status, "needs_attention");
  assert.ok(map.get("fld:popis/*/inputs#fonte")?.updated_at?.startsWith("2025-"));
});

await test("catálogo com curadoria legada e campos sem manual monta sem exceção", () => {
  const catalog = buildCatalog({ code, observations: [], overlays: mergeOverlays(legacyFieldDocs.map((d) => normalizeOverlayDoc("da_fields", d))), config: popiConfig });
  for (const f of catalog.fields) {
    assert.ok(f.manual, `campo ${f.key} sem manual`);
    assert.equal(typeof f.manual.review_status, "string");
  }
  const sec = catalog.fields.find((f) => f.key === "fld:popis#secretaria_id");
  assert.equal(sec?.manual.review_status, "validated");
  assert.ok(catalog.fields.filter((f) => f.manual.description).length >= 1);
});

await test("modelo de código vazio/corrompido gera catálogo vazio válido", () => {
  for (const raw of [null, undefined, {}, "x", { operations: "nope", types: [null, 1], rules: { matches: [{}] } }]) {
    const m = normalizeCodeModel(raw);
    const c = buildCatalog({ code: m, observations: [], overlays: new Map(), config: popiConfig });
    assert.ok(Array.isArray(c.collections));
    assert.ok(Array.isArray(c.issues));
  }
});

await test("análise só de código encontra as coleções reais do POP-I", () => {
  const c = buildCatalog({ code, observations: [], overlays: new Map(), config: popiConfig, includeDb: false });
  const paths = c.collections.map((x) => x.path);
  for (const p of ["popis", "popis/*/inputs", "popis/*/documents", "popis/*/classifications", "popis/*/versions", "secretarias", "users", "settings", "popi_intelligence", "kg_runs"]) {
    assert.ok(paths.includes(p), `faltou ${p}`);
  }
  assert.ok(!paths.some((p) => p.startsWith("da_") || p.includes("?") || p.includes("{")), "coleções espúrias");
  assert.ok(c.fields.length > 200);
  assert.ok(c.relationships.some((r) => r.type === "references" && r.source === "popis" && r.target === "secretarias"));
  assert.ok(c.lineage["popis"].pages.length > 0);
  assert.equal(c.metrics.observed_collections, 0);
});

await test("observações legadas, parciais e lixo são normalizadas", () => {
  const raw = [
    { collection_path: "popis", observed_at: { seconds: 1764800000 }, sampled_docs: "3", fields: [{ path: "title", types: { string: 3 } }, { nope: 1 }] },
    { collection: "popis/{popiId}/inputs", status: "quota_exhausted", fields: [] },
    { collection: "" },
    null,
    { collection: "secretarias", fields: "x", total_docs: "abc" },
  ];
  const obs = raw.map(normalizeObservation);
  assert.equal(obs.filter(Boolean).length, 3);
  assert.equal(obs[0]!.sampled_docs, 3);
  assert.equal(obs[0]!.fields.length, 1);
  assert.equal(obs[1]!.collection, "popis/*/inputs");
  assert.equal(obs[4]!.total_docs, null);
});

await test("observação parcial mais nova sem campos não apaga a completa", () => {
  const full = normalizeObservation({ collection: "popis", observed_at: "2026-12-01T00:00:00Z", status: "ok", fields: [{ path: "title", types: { string: 2 } }] })!;
  const partial = normalizeObservation({ collection: "popis", observed_at: "2026-12-02T00:00:00Z", status: "quota_exhausted", fields: [] })!;
  const merged = mergeObservations([full], [partial]);
  assert.equal(merged[0].fields.length, 1);
});

await test("banco observado gera diagnósticos (tipo divergente, coleção sem código)", () => {
  const observations = [
    normalizeObservation({
      collection: "popis",
      observed_at: "2026-12-05T10:00:00Z",
      sampled_docs: 4,
      total_docs: 12,
      status: "ok",
      fields: [
        { path: "title", kind: "scalar", types: { string: 3, integer: 1 }, present: 4 },
        { path: "campo_fantasma", kind: "scalar", types: { string: 4 }, present: 4 },
      ],
    }),
    normalizeObservation({ collection: "tabela_antiga", observed_at: "2026-12-05T10:00:00Z", sampled_docs: 2, status: "ok", fields: [{ path: "x", types: { string: 2 } }] }),
  ];
  const c = buildCatalog({ code, observations, overlays: new Map(), config: popiConfig });
  const detectors = new Set(c.issues.map((i) => i.detector));
  assert.ok(detectors.has("type_inconsistent"), "type_inconsistent");
  assert.ok(detectors.has("db_without_code"), "db_without_code");
  assert.ok(detectors.has("field_unused_in_code"), "field_unused_in_code");
  assert.ok(c.collections.find((x) => x.path === "popis")!.in_db);
  const off = buildCatalog({ code, observations, overlays: new Map(), config: popiConfig, includeDb: false });
  assert.ok(!off.collections.some((x) => x.path === "tabela_antiga"));
});

await test("extractShape descreve a forma sem copiar valores", () => {
  const docs = [
    { nome: "Fulano Secreto", criado: { toDate: () => new Date(), seconds: 1, nanoseconds: 0 }, tags: ["a"], passos: [{ ordem: 1 }], email: "x@y.com" },
    { nome: 42, extra: null },
  ];
  const shape = extractShape(docs as never);
  const json = JSON.stringify(shape);
  assert.ok(!json.includes("Fulano"), "vazou valor");
  assert.ok(!json.includes("x@y.com"), "vazou e-mail");
  const nome = shape.find((f) => f.path === "nome")!;
  assert.deepEqual(Object.keys(nome.types).sort(), ["integer", "string"]);
  assert.ok(shape.find((f) => f.path === "criado")!.types.timestamp);
  assert.ok(shape.some((f) => f.path === "passos[].ordem"));
});

await test("erros de cota são reconhecidos em todos os formatos", () => {
  for (const e of [{ code: 8 }, { code: "resource-exhausted" }, new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."), "Quota exceeded"]) {
    assert.ok(isQuotaError(e), JSON.stringify(e));
  }
  assert.ok(!isQuotaError(new Error("permission-denied")));
  assert.equal(classifyError({ code: "permission-denied" }), "PERMISSION_DENIED");
});

await test("parser de regras não lança com entrada inválida", () => {
  for (const s of ["", "match {", "}}}}", "service cloud.firestore { match /x/{y} { allow read: if" ]) {
    const m = parseFirestoreRules(s);
    assert.ok(Array.isArray(m.matches));
  }
});

await test("respostas da API e execuções legadas são normalizadas", () => {
  assert.equal(normalizeScanCollectionResponse(null).status, "error");
  assert.equal(normalizeScanCollectionResponse({ status: "quota_exhausted", observation: { collection: "popis" } }).observation?.collection, "popis");
  const legacy = normalizeScanRun({ started_at: { seconds: 1764800000 }, reads_consumed: 900, errors: ["Quota exceeded"], target_collections: ["popis"] }, "abc");
  assert.equal(legacy?.legacy, true);
  assert.equal(legacy?.reads_used, 900);
  assert.deepEqual(legacy?.collections_done, ["popis"]);
  assert.equal(normalizeScanRun({ kind: "observation" }, "obs-x"), null);
});

await test("snapshot novo x legado: diff não quebra", () => {
  const c = buildCatalog({ code, observations: [], overlays: new Map(), config: popiConfig });
  const now = buildSnapshotPayload(c);
  const legacy = normalizeSnapshot({ version: 3, payload: { entities: [{ kind: "collection", collection_path: "popis" }, { kind: "x" }], fields: [{ collection_path: "popis", field_path: "title", declared_ts_type: "number" }, {}] } }, "s3")!;
  const d = diffSnapshots(legacy.payload!, now);
  assert.ok(d.collections_added.includes("secretarias"));
  assert.ok(d.types_changed.some((t) => t.field === "fld:popis#title"));
  assert.equal(d.comparable.relationships, false);
});

await test("exportadores geram JSON válido, CSV e Markdown", () => {
  const c = buildCatalog({ code, observations: [], overlays: new Map(), config: popiConfig });
  assert.ok(JSON.parse(exportCatalogJson(c)).collections.length > 5);
  assert.ok(exportFieldsCsv(c).split("\n").length > 100);
  assert.ok(exportCatalogMarkdown(c, "POP-I", { summary: true }).includes("## Coleções"));
});

// ----- servidor: scan com cota esgotando no meio -----
function fakeDb(opts: { failCount?: unknown; failGet?: unknown }) {
  const docs = [0, 1, 2].map((i) => ({
    id: `p${i}`,
    data: () => ({ title: `segredo ${i}`, secretaria_id: "s1", version: i }),
    ref: {
      path: `popis/p${i}`,
      parent: { path: "popis" },
      listCollections: async () => [{ id: "inputs", path: `popis/p${i}/inputs` }],
    },
  }));
  const q = {
    limit: () => ({
      get: async () => {
        if (opts.failGet) throw opts.failGet;
        return { size: docs.length, docs };
      },
    }),
    count: () => ({
      get: async () => {
        if (opts.failCount) throw opts.failCount;
        return { data: () => ({ count: 3 }) };
      },
    }),
  };
  return { collection: () => q, collectionGroup: () => q } as never;
}

await test("scanCollection: RESOURCE_EXHAUSTED no meio devolve parcial com o que foi lido", async () => {
  const r = await scanCollection(fakeDb({ failCount: Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded."), { code: 8 }) }), "popis", { sampleLimit: 5 });
  assert.equal(r.status, "quota_exhausted");
  assert.equal(r.observation.sampled_docs, 3);
  assert.ok(r.observation.fields.some((f) => f.path === "title"));
  assert.ok(!JSON.stringify(r.observation).includes("segredo"));
  assert.match(r.message ?? "", /cota/i);
});

await test("scanCollection: sucesso descobre subcoleções; cota logo na 1ª leitura não lança", async () => {
  const ok = await scanCollection(fakeDb({}), "popis", {});
  assert.equal(ok.status, "ok");
  assert.equal(ok.observation.total_docs, 3);
  assert.deepEqual(ok.observation.subcollections, ["popis/*/inputs"]);
  const q = await scanCollection(fakeDb({ failGet: { code: 8, message: "Quota exceeded" } }), "popis", {});
  assert.equal(q.status, "quota_exhausted");
  assert.equal(q.observation.sampled_docs, 0);
});

// ----- UI: todas as abas renderizam com dados legados/parciais -----
await test("todas as abas renderizam (SSR) com catálogo de dados legados e parciais", async () => {
  const { DataArchitectureContext } = await import("../src/modules/data-architecture/client/DataArchitectureProvider.tsx");
  const tabs = ["OverviewTab", "CatalogTab", "DictionaryTab", "RelationshipsTab", "MatrixTab", "LineageTab", "GovernanceTab", "DiagnosticsTab", "HistoryTab"];
  const observations = [normalizeObservation({ collection: "popis", observed_at: "2026-12-05T10:00:00Z", sampled_docs: 2, fields: [{ path: "title", types: { string: 2 } }] })!];
  const catalog = buildCatalog({ code, observations, overlays: mergeOverlays(legacyFieldDocs.map((d) => normalizeOverlayDoc("da_fields", d))), config: popiConfig });
  const noop = () => {};
  const value = {
    config: popiConfig, code, catalog, catalogError: null, sourceMode: "code_and_db", setSourceMode: noop, observations,
    runs: [normalizeScanRun({ started_at: "2026-12-01T00:00:00Z", status: "quota_exhausted" }, "r1")!],
    snapshots: [normalizeSnapshot({ version: 1, payload: { entities: [] } }, "s1")!], glossary: [], warnings: [], loading: false,
    loadedReads: 3, fromCache: false, reload: async () => {}, scan: { running: false, paused: false, mode: null, current: null, queue: [], done: [], failed: [], reads: 0, started_at: null, message: null, quotaHit: false },
    sampleLimit: 5, setSampleLimit: noop, startFullScan: noop, scanOne: noop, pause: noop, resume: noop, dismissScanMessage: noop,
    saveManual: async () => {}, createSnapshot: async () => null,
  };
  for (const t of tabs) {
    const mod = await import(`../src/modules/data-architecture/ui/tabs/${t}.tsx`);
    const html = renderToString(React.createElement(DataArchitectureContext.Provider, { value: value as never }, React.createElement(mod.default)));
    assert.ok(html.length > 200, `${t} vazio`);
  }
  const nullCat = { ...value, catalog: null };
  for (const t of tabs) {
    const mod = await import(`../src/modules/data-architecture/ui/tabs/${t}.tsx`);
    const html = renderToString(React.createElement(DataArchitectureContext.Provider, { value: nullCat as never }, React.createElement(mod.default)));
    assert.ok(html.includes("indisponível"), `${t} sem fallback`);
  }
});

await test("cota esgotada no carregamento vira aviso por fonte, sem lançar", async () => {
  const { safeQuery } = await import("../src/modules/data-architecture/client/repository.ts");
  const warnings: Array<{ source: string; message: string; quota: boolean }> = [];
  const r = await safeQuery("observações (da_scan_runs)", async () => {
    throw Object.assign(new Error("Quota exceeded."), { code: "resource-exhausted", name: "FirebaseError" });
  }, warnings);
  assert.deepEqual(r, { items: [], reads: 0 });
  assert.equal(warnings[0].quota, true);
  assert.match(warnings[0].message, /cota/i);
  await safeQuery("curadoria (da_fields)", async () => {
    throw Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" });
  }, warnings);
  assert.equal(warnings[1].quota, false);
});

await test("aviso de cota no carregamento renderiza mantendo a análise de código", async () => {
  const { DataArchitectureContext } = await import("../src/modules/data-architecture/client/DataArchitectureProvider.tsx");
  const { LoadWarnings } = await import("../src/modules/data-architecture/ui/DataArchitecturePage.tsx");
  const base = { warnings: [{ source: "observações (da_scan_runs)", message: "cota", quota: true }], fromCache: false, loading: false, slowLoad: false, loadedReads: 0 };
  const html = renderToString(React.createElement(DataArchitectureContext.Provider, { value: base as never }, React.createElement(LoadWarnings)));
  assert.match(html, /cota diária do Firestore acabou/);
  const slow = renderToString(React.createElement(DataArchitectureContext.Provider, { value: { ...base, warnings: [], loading: true, slowLoad: true } as never }, React.createElement(LoadWarnings)));
  assert.match(slow, /demorando para responder/);
});

console.log(`\n${passed} testes passaram.`);
process.exit(0);
