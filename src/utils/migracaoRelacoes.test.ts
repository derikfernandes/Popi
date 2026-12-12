import assert from "node:assert/strict";
import type {
  ExtractedPopiEntity,
  ExtractedPopiRelation,
  KgCrossRelationDoc,
  KgEntityResolutionDoc,
  KgValidationDoc,
  PopiIntelligenceDoc,
} from "../types/intelligence";
import { agruparCatalogoPorTipo, planejarMigracaoCatalogo } from "./catalogoEntidades.ts";
import { buildDeterministicFirestoreId } from "./entityNormalization.ts";
import { planejarMigracaoRelacoes } from "./migracaoRelacoes.ts";
import { chaveNoDoGrafo } from "./relacoesCatalogo.ts";

const agora = "2026-05-01T10:00:00.000Z";
const ORG = "org-a";

function ent(nome: string, tipo: ExtractedPopiEntity["entity_type"]): ExtractedPopiEntity {
  return {
    local_id: `loc_${nome}`,
    normalized_key: `ent_${tipo}_${nome.toLowerCase().replace(/\s+/g, "-")}`,
    name: nome,
    entity_type: tipo,
    description: nome,
    confidence: 0.9,
    evidences: [],
  };
}

function rel(source: string, target: string, tipo: ExtractedPopiRelation["relation_type"]): ExtractedPopiRelation {
  return {
    local_id: `r_${source}_${target}`,
    source_key: source,
    target_key: target,
    relation_type: tipo,
    origin_kind: "documented",
    description: "d",
    justification: "j",
    confidence: 0.9,
    evidences: [],
  };
}

function analise(popiId: string, sec: string, entidades: ExtractedPopiEntity[], relacoes: ExtractedPopiRelation[]): PopiIntelligenceDoc {
  return {
    popi_id: popiId,
    secretaria_id: sec,
    secretaria_name: sec,
    organizacao_id: ORG,
    department: "Compras",
    division: "",
    report_number: "001/2026",
    popi_title: `Procedimento ${popiId}`,
    popi_status: "aprovado",
    source_hash: "h",
    popi_updated_at: agora,
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u",
    model_used: "m",
    summary_digest: "r",
    entities: entidades,
    relations: relacoes,
    improvement_signals: [],
  };
}

const analises = [
  analise("p1", "sec-1", [ent("ADMC", "sistema"), ent("Compras Web", "sistema")], [rel("procedimento_atual", "loc_ADMC", "UTILIZA")]),
  analise("p2", "sec-2", [ent("ADMC", "sistema"), ent("Risco de atraso", "risco")], [rel("procedimento_atual", "loc_ADMC", "UTILIZA")]),
];

function chave(tipo: Parameters<typeof chaveNoDoGrafo>[0], nome: string): string {
  const catalogo = agruparCatalogoPorTipo(planejarMigracaoCatalogo(analises, agora).catalogoPorOrganizacao[ORG] || []);
  const e = catalogo[tipo].find((x) => x.nome === nome);
  assert.ok(e, nome);
  return chaveNoDoGrafo(e!.tipo, e!.nome_normalizado);
}

function resolucao(extra: Partial<KgEntityResolutionDoc>): KgEntityResolutionDoc {
  return {
    id: "res-1",
    canonical_key: chave("sistema", "ADMC"),
    canonical_name: "ADMC",
    entity_type: "sistema",
    member_normalized_keys: [chave("sistema", "ADMC"), chave("sistema", "Compras Web")],
    aliases: ["ADMC", "Compras Web"],
    justification: "mesmo sistema",
    confidence: 0.9,
    needs_human_review: false,
    source_popi_ids: ["p1"],
    secretaria_ids: ["sec-1"],
    organizacao_id: ORG,
    scope_key: "sec-1",
    analyzed_at: agora,
    ...extra,
  };
}

const base = { organizacaoId: ORG, analises, catalogoExistente: [], relacoesExistentes: [], cruzadas: [], validacoes: [], resolucoes: [], agoraIso: agora };

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

check("sem catálogo prévio: cria as entidades e as relações das análises, sem repetir", () => {
  const plano = planejarMigracaoRelacoes(base);
  assert.ok(plano.entidadesCriar.length >= 5);
  assert.equal(plano.entidadesAjustar.length, 0);
  const ids = plano.relacoesCriar.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(plano.relacoesAtualizar.length, 0);
  assert.ok(plano.relacoesCriar.every((r) => r.organizacao_id === ORG && r.mesclado_em === null));
});

check("rodar duas vezes não muda nada na segunda (idempotente)", () => {
  const primeiro = planejarMigracaoRelacoes(base);
  const segundo = planejarMigracaoRelacoes({
    ...base,
    catalogoExistente: primeiro.entidadesCriar,
    relacoesExistentes: primeiro.relacoesCriar,
  });
  assert.equal(segundo.entidadesCriar.length, 0);
  assert.equal(segundo.entidadesAjustar.length, 0);
  assert.equal(segundo.relacoesCriar.length, 0);
  assert.equal(segundo.relacoesAtualizar.length, 0);
});

check("equivalência de duas entidades: marca possível duplicata, não funde e não soma o nome de outra entidade", () => {
  const plano = planejarMigracaoRelacoes({ ...base, resolucoes: [resolucao({})] });
  const marcadas = plano.entidadesCriar.filter((e) => e.possivel_duplicata_de);
  assert.equal(marcadas.length, 1);
  assert.equal(marcadas[0].nome, "Compras Web");
  assert.equal(marcadas[0].status_registro, "ativo");
  assert.equal(marcadas[0].mesclado_em, null);
  const principal = plano.entidadesCriar.find((e) => e.nome === "ADMC" && e.tipo === "sistema")!;
  assert.deepEqual(principal.sinonimos, []);
  assert.equal(plano.relatorio.resolucoes.possiveisDuplicatasMarcadas, 1);
});

check("equivalência que aponta para uma só entidade soma sinônimos", () => {
  const plano = planejarMigracaoRelacoes({
    ...base,
    resolucoes: [resolucao({ member_normalized_keys: [chave("sistema", "ADMC")], aliases: ["ADMC", "Admc Compras"] })],
  });
  const principal = plano.entidadesCriar.find((e) => e.nome === "ADMC" && e.tipo === "sistema")!;
  assert.deepEqual(principal.sinonimos, ["Admc Compras"]);
  assert.equal(principal.sinonimos_normalizados.length, 1);
  assert.equal(plano.entidadesCriar.filter((e) => e.possivel_duplicata_de).length, 0);
});

check("equivalência rejeitada não faz nada; validada confirma a entidade principal", () => {
  const rejeitada: KgValidationDoc = {
    id: "res-1",
    target_kind: "entity_resolution" as never,
    target_id: "res-1",
    status: "rejected",
    note: null,
    source_popi_ids: ["p1"],
    secretaria_ids: ["sec-1"],
    organizacao_id: ORG,
    scope_key: "sec-1",
    validated_by: "u9",
    validated_by_name: "Ana",
    validated_at: agora,
  };
  const sem = planejarMigracaoRelacoes({ ...base, resolucoes: [resolucao({})], validacoes: [rejeitada] });
  assert.equal(sem.entidadesCriar.filter((e) => e.possivel_duplicata_de).length, 0);
  assert.equal(sem.relatorio.resolucoes.rejeitadasSemEfeito, 1);

  const validada = planejarMigracaoRelacoes({ ...base, resolucoes: [resolucao({})], validacoes: [{ ...rejeitada, status: "validated" }] });
  const principal = validada.entidadesCriar.find((e) => e.nome === "ADMC" && e.tipo === "sistema")!;
  assert.equal(principal.validacao.status, "validada");
  assert.equal(principal.validacao.origem, "humano");
  assert.equal(principal.validacao.validado_por_uid, "u9");
});

check("equivalência entre risco de secretarias diferentes é ignorada (visibilidade)", () => {
  const riscoChave = chave("risco", "Risco de atraso");
  const plano = planejarMigracaoRelacoes({
    ...base,
    analises: [...analises, analise("p3", "sec-3", [ent("Risco de atraso", "risco")], [])],
    resolucoes: [
      resolucao({
        canonical_key: riscoChave,
        entity_type: "risco",
        member_normalized_keys: [riscoChave],
        aliases: [],
      }),
    ],
  });
  assert.equal(plano.entidadesCriar.filter((e) => e.possivel_duplicata_de).length, 0);
  assert.equal(plano.relatorio.resolucoes.ignoradasPorVisibilidade, 1);
});

check("entidade que já existe só recebe ajuste; nome, definição e validação ficam como estão", () => {
  const criadas = planejarMigracaoRelacoes(base).entidadesCriar;
  const plano = planejarMigracaoRelacoes({ ...base, catalogoExistente: criadas, resolucoes: [resolucao({})] });
  assert.equal(plano.entidadesCriar.length, 0);
  assert.equal(plano.entidadesAjustar.length, 1);
  const ajuste = plano.entidadesAjustar[0];
  assert.deepEqual(Object.keys(ajuste.campos).sort(), ["atualizado_em", "atualizado_por", "possivel_duplicata_de"]);
});

check("relação do formato antigo vira relação do catálogo e leva a validação humana", () => {
  const sistemaKey = chave("sistema", "ADMC");
  const cruzada: KgCrossRelationDoc = {
    id: "x1",
    source_canonical_key: sistemaKey,
    source_name: "ADMC",
    source_type: "sistema",
    target_canonical_key: chave("risco", "Risco de atraso"),
    target_name: "Risco de atraso",
    target_type: "risco",
    relation_type: "IMPACTA",
    origin_kind: "inferred",
    description: "d",
    justification: "j",
    source_popi_ids: ["p2"],
    secretaria_ids: ["sec-2"],
    organizacao_id: ORG,
    scope_key: "sec-2",
    evidences: [],
    confidence: 0.8,
    confidence_level: "alto",
    analyzed_at: agora,
  } as KgCrossRelationDoc;
  const edgeKey = `${cruzada.source_canonical_key}__IMPACTA__${cruzada.target_canonical_key}`;
  const validacao: KgValidationDoc = {
    id: buildDeterministicFirestoreId("rel", edgeKey),
    target_kind: "relation",
    target_id: buildDeterministicFirestoreId("rel", edgeKey),
    status: "validated",
    note: "conferido",
    source_popi_ids: ["p2"],
    secretaria_ids: ["sec-2"],
    organizacao_id: ORG,
    scope_key: "sec-2",
    validated_by: "u7",
    validated_by_name: "Bia",
    validated_at: agora,
  };
  const plano = planejarMigracaoRelacoes({ ...base, cruzadas: [cruzada], validacoes: [validacao] });
  const migrada = plano.relacoesCriar.find((r) => r.tipo_relacao === "IMPACTA" && r.para.tipo === "risco");
  assert.ok(migrada, "relação migrada");
  assert.equal(migrada!.restrita, true);
  assert.deepEqual(migrada!.secretaria_ids, ["sec-2"]);
  assert.equal(migrada!.validacao.status, "validada");
  assert.equal(migrada!.validacao.validado_por_uid, "u7");
  assert.equal(plano.relatorio.validacoesDeRelacaoMigradas, 1);
  assert.equal(plano.relatorio.validacoesDeRelacaoSemPar, 0);
});

check("a Empresa e a Prefeitura não se misturam: o plano de uma organização só usa as análises dela", () => {
  const outra = planejarMigracaoRelacoes({ ...base, organizacaoId: "org-b", analises: [] });
  assert.equal(outra.entidadesCriar.length, 0);
  assert.equal(outra.relacoesCriar.length, 0);
});

console.log(`\n${ok} verificações da migração de relações passaram.`);
