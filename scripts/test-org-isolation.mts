/**
 * Testes unitários da separação total entre organizações.
 *
 * Organizações de teste:
 *   - "Empresa" (org-empresa-teste)
 *   - "Prefeitura de São José dos Campos" (org-prefeitura-sjc)
 *
 * Uso: npx tsx scripts/test-org-isolation.mts
 */
import assert from "node:assert/strict";
import type { POPI } from "../src/types";
import type {
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  KgEntityResolutionDoc,
  PopiIntelligenceDoc,
} from "../src/types/intelligence";
import { assembleKnowledgeGraph } from "../src/utils/knowledgeGraph";
import {
  LEGACY_ORGANIZACAO_ID,
  belongsToOrganizacao,
  filterByOrganizacao,
  popiIdsShareSingleOrganizacao,
} from "../src/utils/orgIsolation";
import { filterPopisForUser } from "../src/permissions";
import { orgScopedKey, intelligenceLocalCacheKey } from "../src/utils/orgStorage";
import { requireSingleOrganizacaoId, OrgMixError } from "../api/orgGuard";
import { buildDiagnosticContext } from "../src/utils/organizationalDiagnostics";

const EMPRESA = "org-empresa-teste";
const PREFEITURA = "org-prefeitura-sjc";

function popi(id: string, org: string | undefined, sec: string, title: string): POPI {
  return {
    id,
    report_number: `${id}-001`,
    sequential_number: 1,
    year: 2026,
    secretaria_id: sec,
    secretaria_name: sec,
    ...(org ? { organizacao_id: org } : {}),
    title,
    department: "Financeiro",
    division: "",
    status: "aprovado",
    routine_category: "",
    improvement_categories: [],
    created_by: "u",
    updated_by: "u",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    approved_at: null,
    archived_at: null,
  };
}

function extraction(
  p: POPI,
  org: string | undefined
): PopiIntelligenceDoc {
  return {
    popi_id: p.id,
    secretaria_id: p.secretaria_id,
    secretaria_name: p.secretaria_name,
    ...(org ? { organizacao_id: org } : {}),
    department: p.department,
    division: "",
    report_number: p.report_number,
    popi_title: p.title,
    popi_status: p.status,
    source_hash: "h",
    popi_updated_at: p.updated_at,
    popi_version_count: 1,
    analyzed_at: "2026-01-03T00:00:00.000Z",
    analyzed_by: "u",
    model_used: "test",
    summary_digest: `Resumo de ${p.title} usando o Sistema SEI.`,
    entities: [
      {
        local_id: "e1",
        name: "Sistema SEI",
        normalized_key: "sistema_sei",
        entity_type: "sistema",
        description: "Sistema eletrônico",
        confidence: 0.9,
        evidences: [
          {
            popi_id: p.id,
            popi_report_number: p.report_number,
            popi_title: p.title,
            secretaria_id: p.secretaria_id,
            secretaria_name: p.secretaria_name,
            source_field: "Sistemas",
            snippet: "Uso do Sistema SEI",
          },
        ],
      },
    ],
    relations: [],
    improvement_signals: [],
  } as PopiIntelligenceDoc;
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const empA = popi("popi-emp-a", EMPRESA, "sec-emp", "Pagamento de fornecedores");
const empB = popi("popi-emp-b", EMPRESA, "sec-emp", "Conciliação bancária");
const prefA = popi("popi-pref-a", PREFEITURA, "sec-pref", "Protocolo de processos");
const prefB = popi("popi-pref-b", PREFEITURA, "sec-pref", "Arquivo municipal");
const legado = popi("popi-legado", undefined, "sec-pref", "Legado sem organização");

const extractions: Record<string, PopiIntelligenceDoc> = {
  [empA.id]: extraction(empA, EMPRESA),
  [empB.id]: extraction(empB, EMPRESA),
  [prefA.id]: extraction(prefA, PREFEITURA),
  [prefB.id]: extraction(prefB, PREFEITURA),
  [legado.id]: extraction(legado, undefined),
};

// Relação maliciosa gravada com a org da Empresa mas apontando para POPI da Prefeitura.
const crossOrgRelation = {
  id: "xrel-cross",
  source_canonical_key: "sistema_sei",
  source_name: "Sistema SEI",
  source_type: "sistema",
  target_canonical_key: "sistema_sei",
  target_name: "Sistema SEI",
  target_type: "sistema",
  relation_type: "RELACIONADO_A",
  origin_kind: "inferred",
  description: "Ligação indevida entre organizações",
  justification: "teste",
  source_popi_ids: [empA.id, prefA.id],
  secretaria_ids: ["sec-emp", "sec-pref"],
  organizacao_id: EMPRESA,
  scope_key: "sec-emp__sec-pref",
  evidences: [],
  confidence: 0.9,
  confidence_level: "alta",
  analyzed_at: "2026-01-03T00:00:00.000Z",
} as unknown as KgCrossRelationDoc;

const crossOrgResolution = {
  id: "res-cross",
  canonical_key: "sistema_sei",
  canonical_name: "Sistema SEI",
  entity_type: "sistema",
  member_normalized_keys: ["sistema_sei"],
  aliases: [],
  justification: "teste",
  confidence: 0.9,
  needs_human_review: false,
  source_popi_ids: [empA.id, prefA.id],
  secretaria_ids: ["sec-emp", "sec-pref"],
  organizacao_id: EMPRESA,
  scope_key: "x",
  analyzed_at: "2026-01-03T00:00:00.000Z",
} as unknown as KgEntityResolutionDoc;

const crossOrgDiagnostic = {
  id: "diag-cross",
  category: "integracao",
  title: "Diagnóstico cruzado",
  description: "x",
  source_popi_ids: [empA.id, prefA.id],
  secretaria_ids: ["sec-emp"],
  organizacao_id: EMPRESA,
  related_entity_keys: [],
  evidences: [],
} as unknown as KgDiagnosticDoc;

console.log("\n== Regras de pertencimento ==");

test("legado sem organizacao_id pertence à Prefeitura de São José dos Campos", () => {
  assert.equal(LEGACY_ORGANIZACAO_ID, PREFEITURA);
  assert.equal(belongsToOrganizacao(undefined, PREFEITURA), true);
  assert.equal(belongsToOrganizacao(undefined, EMPRESA), false);
  assert.equal(belongsToOrganizacao(EMPRESA, PREFEITURA), false);
  assert.equal(belongsToOrganizacao(EMPRESA, null), false);
});

test("filtro por organização separa Empresa e Prefeitura", () => {
  const all = [empA, prefA, legado];
  assert.deepEqual(filterByOrganizacao(all, EMPRESA).map((p) => p.id), [empA.id]);
  assert.deepEqual(
    filterByOrganizacao(all, PREFEITURA).map((p) => p.id),
    [prefA.id, legado.id]
  );
  assert.deepEqual(filterByOrganizacao(all, null), []);
});

test("admin global continua limitado às secretarias do membro quando não é admin", () => {
  const user = {
    uid: "u",
    email: "u@x",
    display_name: "u",
    role: "usuario" as const,
    photo_url: null,
    secretaria_ids: [],
    active: true,
    created_at: "",
    updated_at: "",
  };
  const membro = {
    uid: "u",
    organizacao_id: EMPRESA,
    email: "u@x",
    display_name: "u",
    role: "usuario" as const,
    secretaria_ids: ["sec-emp"],
    active: true,
    created_at: "",
    updated_at: "",
    added_by: "a",
  };
  const visible = filterPopisForUser(filterByOrganizacao([empA, prefA], EMPRESA), user, membro);
  assert.deepEqual(visible.map((p) => p.id), [empA.id]);
});

test("cache local é separado por usuário e organização", () => {
  assert.notEqual(
    orgScopedKey("popi_list", "uid1", EMPRESA),
    orgScopedKey("popi_list", "uid1", PREFEITURA)
  );
  assert.notEqual(
    intelligenceLocalCacheKey("uid1", EMPRESA),
    intelligenceLocalCacheKey("uid1", PREFEITURA)
  );
});

test("source_popi_ids de organizações diferentes não formam conjunto único", () => {
  const map = new Map([
    [empA.id, EMPRESA],
    [prefA.id, PREFEITURA],
    [empB.id, EMPRESA],
  ]);
  assert.equal(popiIdsShareSingleOrganizacao([empA.id, empB.id], map), true);
  assert.equal(popiIdsShareSingleOrganizacao([empA.id, prefA.id], map), false);
  assert.equal(popiIdsShareSingleOrganizacao([empA.id, "desconhecido"], map), false);
});

console.log("\n== Guarda da API ==");

test("API recusa lote com Empresa e Prefeitura juntas", () => {
  assert.throws(
    () => requireSingleOrganizacaoId([{ organizacao_id: EMPRESA }, { organizacao_id: PREFEITURA }]),
    OrgMixError
  );
});

test("API recusa legado (Prefeitura) misturado com a Empresa", () => {
  assert.throws(
    () => requireSingleOrganizacaoId([{ organizacao_id: EMPRESA }, {}]),
    OrgMixError
  );
});

test("API aceita lote de uma só organização e legado puro como Prefeitura", () => {
  assert.equal(
    requireSingleOrganizacaoId([{ organizacao_id: EMPRESA }, { organizacao_id: EMPRESA }]),
    EMPRESA
  );
  assert.equal(requireSingleOrganizacaoId([{}, { organizacao_id: PREFEITURA }]), PREFEITURA);
});

console.log("\n== Grafo do POP Intelligence ==");

function graphFor(org: string, popis: POPI[]) {
  return assembleKnowledgeGraph({
    visiblePopis: popis,
    extractions,
    resolutions: [crossOrgResolution],
    crossRelations: [crossOrgRelation],
    validations: {},
    diagnostics: [crossOrgDiagnostic],
    organizacaoId: org,
  });
}

function assertNoCrossOrg(graph: ReturnType<typeof assembleKnowledgeGraph>, allowed: Set<string>) {
  for (const node of graph.nodes) {
    for (const id of node.source_popi_ids) {
      assert.ok(allowed.has(id), `nó ${node.id} cita POPI de outra organização: ${id}`);
    }
  }
  for (const edge of graph.edges) {
    for (const id of edge.source_popi_ids) {
      assert.ok(allowed.has(id), `aresta ${edge.id} cita POPI de outra organização: ${id}`);
    }
    const orgs = new Set(edge.related_popis.map((p) => p.id));
    for (const id of orgs) assert.ok(allowed.has(id));
  }
}

test("grafo da Empresa ignora POPIs da Prefeitura mesmo com o mesmo nome de entidade", () => {
  const g = graphFor(EMPRESA, [empA, empB, prefA, prefB, legado]);
  const allowed = new Set([empA.id, empB.id]);
  assertNoCrossOrg(g, allowed);
  const sei = g.nodes.find((n) => n.name === "Sistema SEI");
  assert.ok(sei, "Sistema SEI deve existir na Empresa");
  assert.deepEqual([...sei!.source_popi_ids].sort(), [empA.id, empB.id].sort());
  assert.ok(g.edges.length > 0, "a Empresa deve ter ligações internas");
});

test("grafo da Prefeitura ignora POPIs da Empresa e inclui legado", () => {
  const g = graphFor(PREFEITURA, [empA, empB, prefA, prefB, legado]);
  const allowed = new Set([prefA.id, prefB.id, legado.id]);
  assertNoCrossOrg(g, allowed);
  const sei = g.nodes.find((n) => n.name === "Sistema SEI");
  assert.ok(sei);
  assert.deepEqual([...sei!.source_popi_ids].sort(), [legado.id, prefA.id, prefB.id].sort());
});

test("sem organização informada, dados misturados não geram aresta entre organizações", () => {
  const g = assembleKnowledgeGraph({
    visiblePopis: [empA, prefA, empB],
    extractions,
    resolutions: [crossOrgResolution],
    crossRelations: [crossOrgRelation],
    diagnostics: [crossOrgDiagnostic],
  });
  assertNoCrossOrg(g, new Set([empA.id, empB.id]));
});

test("relação, resolução e diagnóstico que cruzam organizações são descartados", () => {
  const g = graphFor(EMPRESA, [empA, empB, prefA]);
  assert.equal(
    g.edges.some((e) => e.description.includes("Ligação indevida")),
    false
  );
  assert.equal(g.diagnostics?.some((d) => d.id === "diag-cross") ?? false, false);
});

test("diagnósticos são calculados só com POPIs da organização", () => {
  const popis = [empA, empB, prefA, prefB];
  const g = graphFor(EMPRESA, popis);
  const ctx = buildDiagnosticContext({
    graph: g,
    visiblePopis: popis.filter((p) => p.organizacao_id === EMPRESA),
    extractions,
  });
  for (const p of ctx.popis) {
    assert.equal(p.organizacao_id, EMPRESA);
    assert.ok([empA.id, empB.id].includes(p.popi_id));
  }
  assert.equal(ctx.organizacao_id, EMPRESA);
});

console.log(`\nResultado: ${passed} ok`);
