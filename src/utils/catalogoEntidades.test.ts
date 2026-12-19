import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { MembroOrganizacao } from "../types";
import type { ExtractedPopiEntity, PopiIntelligenceDoc } from "../types/intelligence";
import {
  agruparCatalogoPorTipo,
  buscarEntidadeDoNo,
  contarPendentes,
  entradasDoPopi,
  idEntidadeCatalogo,
  montarValidacao,
  pendentesDosNosPorTipo,
  pendentesPorTipo,
  planejarEdicaoDefinicao,
  planejarMigracaoCatalogo,
  planejarGravacaoCatalogo,
  planejarReclassificacao,
  podeValidarEntidadeCatalogo,
  redirecionarEntradaReclassificada,
  tiposDeDestinoDaReclassificacao,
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

// --- Validação na tela ---

const pessoa = { uid: "u9", nome: "Maria" };
const membroComum = (secs: string[]): MembroOrganizacao =>
  ({ uid: "u9", organizacao_id: "org-a", email: "", display_name: "Maria", role: "usuario", secretaria_ids: secs, active: true, created_at: "", updated_at: "", added_by: "" }) as MembroOrganizacao;
const perfilComum = { uid: "u9", role: "usuario", active: true } as never;

function entidadeDoCatalogo(tipo: ExtractedPopiEntity["entity_type"], nome: string, secretaria = "sec-1") {
  const plano = planejarGravacaoCatalogo(
    null,
    entradasDoPopi(intel({ entities: [entidade(nome, tipo)], secretaria_id: secretaria })).find((e) => e.tipo === tipo)!,
    ctx
  );
  assert.equal(plano.acao, "criar");
  return (plano as { dados: EntidadeCatalogo }).dados;
}

check("validar, rejeitar e voltar a pendente guardam quem, quando e o motivo", () => {
  const v = montarValidacao("validar", pessoa, agora);
  assert.deepEqual([v.status, v.validado_por_uid, v.validado_por_nome, v.validado_em, v.origem], ["validada", "u9", "Maria", agora, "humano"]);
  const r = montarValidacao("rejeitar", pessoa, agora, "  Não existe mais  ");
  assert.equal(r.status, "rejeitada");
  assert.equal(r.observacao, "Não existe mais");
  const p = montarValidacao("pendente", pessoa, agora, "ignorado");
  assert.deepEqual([p.status, p.validado_por_uid, p.validado_em, p.observacao, p.origem], ["pendente", null, null, null, null]);
  assert.equal(montarValidacao("rejeitar", pessoa, agora, "x".repeat(900)).observacao?.length, 500);
});

check("quem pode validar: admin qualquer uma; usuário comum só as das secretarias dele; procedimento nunca à mão", () => {
  const sistema = entidadeDoCatalogo("sistema", "SEI", "sec-1");
  assert.equal(podeValidarEntidadeCatalogo(perfilComum, membroComum(["sec-1"]), sistema), true);
  assert.equal(podeValidarEntidadeCatalogo(perfilComum, membroComum(["sec-2"]), sistema), false);
  assert.equal(podeValidarEntidadeCatalogo(perfilComum, null, sistema), false);
  const admin = { ...membroComum(["sec-2"]), role: "admin" } as MembroOrganizacao;
  assert.equal(podeValidarEntidadeCatalogo(perfilComum, admin, sistema), true);
  assert.equal(podeValidarEntidadeCatalogo({ uid: "g", role: "admin", active: true } as never, null, sistema), true);
  assert.equal(podeValidarEntidadeCatalogo(perfilComum, membroComum(["sec-1"]), { ...sistema, status_registro: "arquivado" }), false);
  const proc = entidadeDoCatalogo("procedimento", "x");
  assert.equal(podeValidarEntidadeCatalogo({ uid: "g", role: "admin", active: true } as never, null, { ...sistema, tipo: "procedimento" }), false);
  assert.ok(proc);
});

check("editar a definição de uma entidade validada volta a pendente; 'Salvar e validar' mantém validada", () => {
  const validada = { ...entidadeDoCatalogo("sistema", "SEI"), validacao: montarValidacao("validar", pessoa, agora) };
  const volta = planejarEdicaoDefinicao(validada, "Novo texto", false, pessoa, agora);
  assert.equal((volta.validacao as { status: string }).status, "pendente");
  assert.equal(volta.definicao_origem, "humano");
  const mantem = planejarEdicaoDefinicao(validada, "Novo texto", true, pessoa, agora);
  assert.equal((mantem.validacao as { status: string }).status, "validada");
  const pendente = entidadeDoCatalogo("sistema", "SEI");
  assert.equal("validacao" in planejarEdicaoDefinicao(pendente, "Texto", false, pessoa, agora), false, "pendente continua pendente");
  const rejeitada = { ...pendente, validacao: montarValidacao("rejeitar", pessoa, agora, "não") };
  assert.equal("validacao" in planejarEdicaoDefinicao(rejeitada, "Texto", false, pessoa, agora), false, "editar não desfaz a rejeição");
});

check("entidade rejeitada não é recriada nem alterada pela reanálise (só soma o uso)", () => {
  const rejeitada = { ...entidadeDoCatalogo("risco", "Atraso"), validacao: montarValidacao("rejeitar", pessoa, agora, "não é risco") };
  const entrada = entradasDoPopi(intel({ popi_id: "popi-9", entities: [entidade("Atraso", "risco", { description: "Outra definição" })] })).find((e) => e.tipo === "risco")!;
  const plano = planejarGravacaoCatalogo(rejeitada, entrada, ctx);
  assert.equal(plano.acao, "atualizar");
  const campos = (plano as { campos: Record<string, unknown> }).campos;
  for (const protegido of ["validacao", "definicao", "nome", "status_registro", "tipo"]) {
    assert.equal(protegido in campos, false, `${protegido} não deveria mudar`);
  }
  assert.deepEqual(campos.popi_ids, ["popi-1", "popi-9"]);
});

check("mudar o tipo (só admin): nova entidade a validar, antiga arquivada apontando para a nova", () => {
  const validada = { ...entidadeDoCatalogo("sistema", "Protocolo Geral"), validacao: montarValidacao("validar", pessoa, agora) };
  const plano = planejarReclassificacao(validada, "documento", "u1", agora);
  if (plano.ok === false) return assert.fail(plano.motivo);
  assert.equal(plano.nova.tipo, "documento");
  assert.equal(plano.nova.validacao.status, "pendente");
  assert.deepEqual(plano.nova.reclassificado_de, { tipo: "sistema", id: validada.id });
  assert.deepEqual(plano.nova.popi_ids, validada.popi_ids);
  assert.equal(plano.nova.organizacao_id, validada.organizacao_id);
  assert.equal(plano.camposDaAntiga.status_registro, "arquivado");
  assert.deepEqual(plano.camposDaAntiga.reclassificado_para, { tipo: "documento", id: plano.nova.id });
});

check("mudar o tipo: procedimento fica de fora; tipo separado por secretaria exige uma secretaria só; tipo igual não vale", () => {
  const sistema = entidadeDoCatalogo("sistema", "SEI");
  assert.ok(!tiposDeDestinoDaReclassificacao(sistema).includes("procedimento"));
  assert.ok(!tiposDeDestinoDaReclassificacao(sistema).includes("sistema"));
  assert.deepEqual(tiposDeDestinoDaReclassificacao(entidadeDoCatalogo("procedimento", "x")), []);
  assert.equal(planejarReclassificacao(sistema, "procedimento", "u1", agora).ok, false);
  assert.equal(planejarReclassificacao(sistema, "sistema", "u1", agora).ok, false);
  const emDuas = { ...sistema, secretaria_ids: ["sec-1", "sec-2"] };
  assert.equal(planejarReclassificacao(emDuas, "setor", "u1", agora).ok, false);
  const setor = planejarReclassificacao(sistema, "setor", "u1", agora);
  if (setor.ok === false) return assert.fail(setor.motivo);
  assert.ok(setor.nova.id.endsWith("--sec-1"), "setor leva o sufixo da secretaria");
  assert.equal(planejarReclassificacao({ ...sistema, status_registro: "arquivado" }, "documento", "u1", agora).ok, false);
});

check("depois de mudar o tipo, a IA registra o uso no novo lugar", () => {
  const sistema = entidadeDoCatalogo("sistema", "Protocolo Geral");
  const plano = planejarReclassificacao(sistema, "documento", "u1", agora);
  if (plano.ok === false) return assert.fail(plano.motivo);
  const antiga = { ...sistema, ...plano.camposDaAntiga } as typeof sistema;
  const entrada = entradasDoPopi(intel({ entities: [entidade("Protocolo Geral", "sistema")] })).find((e) => e.tipo === "sistema")!;
  const alvo = redirecionarEntradaReclassificada(antiga, entrada);
  assert.deepEqual([alvo?.tipo, alvo?.id], ["documento", plano.nova.id]);
  assert.equal(redirecionarEntradaReclassificada(sistema, entrada), null);
});

check("depois de fundir duas entidades, a IA registra o uso em quem ficou e não recria o duplicado", () => {
  const fica = entidadeDoCatalogo("sistema", "Sistema SEI");
  const dup = { ...entidadeDoCatalogo("sistema", "SEI"), status_registro: "mesclado" as const, mesclado_em: { tipo: fica.tipo, id: fica.id } };
  const entrada = entradasDoPopi(intel({ entities: [entidade("SEI", "sistema")] })).find((e) => e.tipo === "sistema")!;
  const alvo = redirecionarEntradaReclassificada(dup, entrada);
  assert.deepEqual([alvo?.tipo, alvo?.id], ["sistema", fica.id]);
  assert.equal(redirecionarEntradaReclassificada({ ...dup, status_registro: "ativo", mesclado_em: null }, entrada), null);
});

check("o nó do grafo encontra a entidade do catálogo (por nome, apelido ou POPI) e conta pendentes por tipo", () => {
  const sei = entidadeDoCatalogo("sistema", "SEI");
  const outroSetor = entidadeDoCatalogo("setor", "Financeiro", "sec-2");
  const setor1 = entidadeDoCatalogo("setor", "Financeiro", "sec-1");
  const proc = { ...entidadeDoCatalogo("sistema", "x"), tipo: "procedimento" as const, id: "popi-1" };
  const cat = agruparCatalogoPorTipo([sei, outroSetor, setor1, proc]);
  assert.equal(buscarEntidadeDoNo(cat, { entity_type: "sistema", name: "SEI" })?.id, sei.id);
  assert.equal(buscarEntidadeDoNo(cat, { entity_type: "sistema", name: "Outro nome", aliases: ["sei"] })?.id, sei.id);
  assert.equal(buscarEntidadeDoNo(cat, { entity_type: "setor", name: "Financeiro", secretaria_ids: ["sec-2"] })?.id, outroSetor.id);
  assert.equal(buscarEntidadeDoNo(cat, { entity_type: "procedimento", name: "Qualquer", popi_id: "popi-1" })?.id, "popi-1");
  assert.equal(buscarEntidadeDoNo(cat, { entity_type: "sistema", name: "Inexistente" }), null);
  assert.equal(pendentesPorTipo(cat).setor, 2);
  const validado = { ...sei, validacao: montarValidacao("validar", pessoa, agora) };
  assert.equal(pendentesPorTipo(agruparCatalogoPorTipo([validado])).sistema, undefined);
});

check("a pendência da categoria do grafo conta só os nós daquele total, não o Catálogo inteiro", () => {
  const noGrafo = entidadeDoCatalogo("setor", "Compras", "sec-1");
  const foraDoGrafo = entidadeDoCatalogo("setor", "Arquivo", "sec-1");
  const validado = { ...entidadeDoCatalogo("setor", "Financeiro", "sec-1"), validacao: montarValidacao("validar", pessoa, agora) };
  const rejeitado = { ...entidadeDoCatalogo("setor", "Almoxarifado", "sec-1"), validacao: montarValidacao("rejeitar", pessoa, agora, "Não existe") };
  const cat = agruparCatalogoPorTipo([noGrafo, foraDoGrafo, validado, rejeitado]);
  assert.equal(pendentesPorTipo(cat).setor, 2);
  assert.equal(
    pendentesDosNosPorTipo(
      [
        { entity_type: "setor", name: "Compras", secretaria_ids: ["sec-1"] },
        { entity_type: "setor", name: "Financeiro", secretaria_ids: ["sec-1"] },
        { entity_type: "setor", name: "Almoxarifado", secretaria_ids: ["sec-1"] },
        { entity_type: "setor", name: "Sem catálogo", secretaria_ids: ["sec-1"] },
      ],
      cat
    ).setor,
    1
  );
});

console.log(`\n${ok} verificações passaram.`);
