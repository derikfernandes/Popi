import assert from "node:assert/strict";
import type { ExtractedPopiEntity, PopiIntelligenceDoc } from "../types/intelligence";
import {
  agruparCatalogoPorTipo,
  contarPendentes,
  entradasDoPopi,
  idEntidadeCatalogo,
  planejarMigracaoCatalogo,
  planejarGravacaoCatalogo,
  tipoCatalogoRestrito,
  validacaoDoProcedimento,
} from "./catalogoEntidades.ts";

const agora = "2026-03-01T10:00:00.000Z";
const ctx = { organizacaoId: "org-a", uid: "u1", agoraIso: agora };

function entidade(nome: string, tipo: ExtractedPopiEntity["entity_type"], extra: Partial<ExtractedPopiEntity> = {}): ExtractedPopiEntity {
  return {
    local_id: nome,
    normalized_key: `ent_${tipo}_${nome}`,
    name: nome,
    entity_type: tipo,
    description: `Descrição de ${nome}`,
    confidence: 0.9,
    evidences: [],
    ...extra,
  };
}

function intel(extra: Partial<PopiIntelligenceDoc> = {}): PopiIntelligenceDoc {
  return {
    popi_id: "popi-1",
    secretaria_id: "sec-1",
    secretaria_name: "Administração",
    organizacao_id: "org-a",
    department: "Compras",
    division: "",
    report_number: "001/2026",
    popi_title: "Abertura de licitação",
    popi_status: "aprovado",
    source_hash: "h1",
    popi_updated_at: "2026-02-01T00:00:00.000Z",
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u1",
    model_used: "m",
    summary_digest: "Resumo do POPI",
    entities: [
      entidade("Sistema ADMC", "sistema"),
      entidade("ADMC", "sistema"),
      entidade("Financeiro", "setor"),
      entidade("Risco de atraso", "risco"),
      entidade("Protocolo de entrada", "entrada_saida", { subtype: "entrada" }),
      entidade("Outro POPI", "procedimento"),
      entidade("   ", "documento"),
    ],
    relations: [],
    improvement_signals: [],
    ...extra,
  };
}

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

check("ids: nome normalizado; setor, cargo, risco, controle e dado levam a secretaria", () => {
  assert.equal(idEntidadeCatalogo("sistema", "Sistema ADMC", "sec-1"), idEntidadeCatalogo("sistema", "ADMC", "sec-2"));
  assert.equal(idEntidadeCatalogo("setor", "Financeiro", "sec-1"), "financeiro--sec-1");
  assert.notEqual(idEntidadeCatalogo("setor", "Financeiro", "sec-1"), idEntidadeCatalogo("setor", "Financeiro", "sec-2"));
  assert.ok(idEntidadeCatalogo("risco", "Atraso", "sec-1").endsWith("--sec-1"));
  assert.equal(idEntidadeCatalogo("procedimento", "Qualquer", "sec-1", "popi-9"), "popi-9");
  for (const tipo of ["risco", "controle", "dado"] as const) assert.ok(tipoCatalogoRestrito(tipo));
  assert.ok(!tipoCatalogoRestrito("setor"));
});

check("ids respeitam o formato aceito pelas regras", () => {
  const id = idEntidadeCatalogo("cargo", "Diretor de Compras e Licitações (nível 2)", "Secretaria Municipal de Saúde");
  assert.match(id, /^[a-zA-Z0-9_-]+$/);
  assert.ok(id.length <= 128);
});

check("entradas: POPI vira procedimento, nomes repetidos se juntam, tipo procedimento da IA e nome vazio são ignorados", () => {
  const entradas = entradasDoPopi(intel());
  const chaves = entradas.map((e) => `${e.tipo}:${e.id}`).sort();
  assert.deepEqual(chaves, [
    "entrada_saida:protocolo-de-entrada",
    "procedimento:popi-1",
    "risco:risco-de-atraso--sec-1",
    "setor:financeiro--sec-1",
    "sistema:admc",
  ]);
});

check("criar: entidade nasce pendente, com definição sugerida pela IA e secretaria do POPI", () => {
  const entrada = entradasDoPopi(intel()).find((e) => e.tipo === "sistema")!;
  const plano = planejarGravacaoCatalogo(null, entrada, ctx);
  assert.equal(plano.acao, "criar");
  if (plano.acao !== "criar") return;
  assert.equal(plano.dados.organizacao_id, "org-a");
  assert.equal(plano.dados.validacao.status, "pendente");
  assert.equal(plano.dados.definicao_origem, "ia");
  assert.deepEqual(plano.dados.popi_ids, ["popi-1"]);
  assert.deepEqual(plano.dados.secretaria_ids, ["sec-1"]);
  assert.equal(plano.dados.total_popis, 1);
});

check("procedimento: POPI aprovado nasce validado; rascunho nasce pendente", () => {
  const aprovado = entradasDoPopi(intel()).find((e) => e.tipo === "procedimento")!;
  const p1 = planejarGravacaoCatalogo(null, aprovado, ctx);
  assert.ok(p1.acao === "criar" && p1.dados.validacao.status === "validada");
  assert.ok(p1.acao === "criar" && p1.dados.validacao.origem === "aprovacao_popi");
  const rascunho = entradasDoPopi(intel({ popi_status: "rascunho" })).find((e) => e.tipo === "procedimento")!;
  const p2 = planejarGravacaoCatalogo(null, rascunho, ctx);
  assert.ok(p2.acao === "criar" && p2.dados.validacao.status === "pendente");
  assert.equal(validacaoDoProcedimento("em_revisao", agora).status, "pendente");
});

check("procedimento acompanha o status do POPI ao reanalisar", () => {
  const criado = planejarGravacaoCatalogo(
    null,
    entradasDoPopi(intel({ popi_status: "rascunho" })).find((e) => e.tipo === "procedimento")!,
    ctx
  );
  assert.equal(criado.acao, "criar");
  if (criado.acao !== "criar") return;
  const depois = entradasDoPopi(intel({ popi_status: "aprovado", source_hash: "h2" })).find((e) => e.tipo === "procedimento")!;
  const plano = planejarGravacaoCatalogo(criado.dados, depois, ctx);
  assert.equal(plano.acao, "atualizar");
  if (plano.acao !== "atualizar") return;
  assert.equal(plano.campos.status_popi, "aprovado");
  assert.equal(plano.campos.hash_conteudo, "h2");
  assert.equal((plano.campos.validacao as { status: string }).status, "validada");
  assert.equal("secretaria_ids" in plano.campos, false);
});

check("reanalisar o mesmo POPI sem mudança não grava nada", () => {
  for (const entrada of entradasDoPopi(intel())) {
    const criado = planejarGravacaoCatalogo(null, entrada, ctx);
    assert.equal(criado.acao, "criar");
    if (criado.acao !== "criar") return;
    assert.equal(planejarGravacaoCatalogo(criado.dados, entrada, ctx).acao, "nada");
  }
});

check("outro POPI e outra secretaria somam; nome diferente vira sinônimo; nada de validação muda", () => {
  const primeira = entradasDoPopi(intel()).find((e) => e.id === "admc")!;
  const criado = planejarGravacaoCatalogo(null, primeira, ctx);
  assert.equal(criado.acao, "criar");
  if (criado.acao !== "criar") return;
  const existente = { ...criado.dados, validacao: { ...criado.dados.validacao, status: "validada" as const, validado_por_uid: "u9" } };

  const segunda = entradasDoPopi(
    intel({
      popi_id: "popi-2",
      secretaria_id: "sec-2",
      entities: [entidade("ADMC", "sistema", { description: "Outra descrição" })],
    })
  ).find((e) => e.id === "admc")!;
  const plano = planejarGravacaoCatalogo(existente, segunda, ctx);
  assert.equal(plano.acao, "atualizar");
  if (plano.acao !== "atualizar") return;
  assert.deepEqual(plano.campos.popi_ids, ["popi-1", "popi-2"]);
  assert.equal(plano.campos.total_popis, 2);
  assert.deepEqual(plano.campos.secretaria_ids, ["sec-1", "sec-2"]);
  assert.deepEqual(plano.campos.sinonimos, ["ADMC"]);
  for (const proibido of ["nome", "definicao", "validacao", "tipo", "id", "nome_normalizado"]) {
    assert.equal(proibido in plano.campos, false, `não pode alterar ${proibido}`);
  }
});

check("agrupar por tipo e contar pendentes", () => {
  const entradas = entradasDoPopi(intel());
  const dados = entradas.map((e) => {
    const p = planejarGravacaoCatalogo(null, e, ctx);
    if (p.acao !== "criar") throw new Error("esperava criar");
    return p.dados;
  });
  const agrupado = agruparCatalogoPorTipo(dados);
  assert.equal(agrupado.sistema.length, 1);
  assert.equal(agrupado.processo.length, 0);
  assert.equal(contarPendentes(dados), 4);
});

check("ensaio da migração: separa por organização, legado vai para a Prefeitura de SJC, nada cruza", () => {
  const analises = [
    intel({ popi_id: "a", organizacao_id: "org-a" }),
    intel({ popi_id: "b", organizacao_id: "org-b" }),
    intel({ popi_id: "c", organizacao_id: undefined }),
  ];
  const { catalogoPorOrganizacao, relatorio } = planejarMigracaoCatalogo(analises, agora);
  assert.deepEqual(Object.keys(catalogoPorOrganizacao).sort(), ["org-a", "org-b", "org-prefeitura-sjc"]);
  for (const [orgId, lista] of Object.entries(catalogoPorOrganizacao)) {
    assert.ok(lista.every((e) => e.organizacao_id === orgId));
    const sistema = lista.find((e) => e.tipo === "sistema");
    assert.deepEqual(sistema?.popi_ids.length, 1, "o mesmo sistema em organizações diferentes não se junta");
    assert.equal(sistema?.definicao_origem, "migracao");
  }
  assert.equal(relatorio.totalPopis, 3);
  assert.equal(relatorio.organizacoes["org-a"].porTipo.sistema, 1);
});

check("ensaio da migração: o mesmo sistema em dois POPIs da mesma organização vira uma entidade só", () => {
  const { catalogoPorOrganizacao } = planejarMigracaoCatalogo(
    [intel({ popi_id: "a" }), intel({ popi_id: "b" })],
    agora
  );
  const sistema = catalogoPorOrganizacao["org-a"].find((e) => e.tipo === "sistema")!;
  assert.deepEqual(sistema.popi_ids, ["a", "b"]);
  assert.equal(sistema.total_popis, 2);
});

console.log(`\n${ok} verificações passaram.`);
