import assert from "node:assert/strict";
import type { POPI } from "../types";
import type { EntidadeCatalogo } from "../types/catalogo";
import {
  KNOWLEDGE_ENTITY_TYPES,
  type ExtractedPopiEntity,
  type ExtractedPopiRelation,
  type KnowledgeEntityType,
  type PopiIntelligenceDoc,
} from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo } from "./catalogoEntidades.ts";
import { buildNormalizedEntityKey, normalizeEntityStem } from "./entityNormalization.ts";
import { assembleKnowledgeGraph } from "./knowledgeGraph.ts";
import { montarResolucaoDoCatalogo, separarSigla } from "./relacoesCatalogo.ts";
import { planejarDesfazerEntidades, planejarFusao } from "./fusaoEntidades.ts";
import { planejarDesfazerRenomeacao, planejarRenomeacao } from "./renomearEntidade.ts";

const agora = "2026-03-01T10:00:00.000Z";
let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(
  tipo: KnowledgeEntityType,
  nome: string,
  extra: {
    org?: string;
    sinonimos?: string[];
    status?: EntidadeCatalogo["status_registro"];
    paraOnde?: EntidadeCatalogo;
  } = {}
): EntidadeCatalogo {
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id: idEntidadeCatalogo(tipo, nome, "sec-1"),
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: `Definição de ${nome}`,
      popiId: "p1",
      secretariaId: "sec-1",
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  const sinonimos = extra.sinonimos || [];
  return {
    ...base,
    sinonimos,
    sinonimos_normalizados: sinonimos.map((s) => normalizeEntityStem(s, tipo)),
    status_registro: extra.status || "ativo",
    mesclado_em: extra.paraOnde ? { tipo: extra.paraOnde.tipo, id: extra.paraOnde.id } : null,
  };
}

function mencao(tipo: KnowledgeEntityType, nome: string, extra: Partial<ExtractedPopiEntity> = {}): ExtractedPopiEntity {
  return {
    local_id: `loc_${tipo}_${nome}`,
    normalized_key: buildNormalizedEntityKey(tipo, nome),
    name: nome,
    entity_type: tipo,
    description: `Descrição de ${nome}`,
    confidence: 0.9,
    evidences: [],
    ...extra,
  };
}

function ligacao(popiId: string, de: ExtractedPopiEntity, para: ExtractedPopiEntity | "procedimento_atual", tipo: ExtractedPopiRelation["relation_type"] = "UTILIZA"): ExtractedPopiRelation {
  return {
    local_id: `r_${de.local_id}`,
    source_key: de.local_id,
    target_key: para === "procedimento_atual" ? para : para.local_id,
    relation_type: tipo,
    origin_kind: "documented",
    description: "desc",
    justification: "just",
    confidence: 0.9,
    evidences: [
      {
        popi_id: popiId,
        popi_report_number: "001/2026",
        popi_title: "t",
        secretaria_id: "sec-1",
        secretaria_name: "Controladoria",
        source_field: "Etapas",
        snippet: "trecho",
      },
    ],
  };
}

function popi(id: string, setor: string, org = "org-a"): POPI {
  return {
    id,
    report_number: `00${id.slice(-1)}/2026`,
    sequential_number: 1,
    year: 2026,
    secretaria_id: "sec-1",
    secretaria_name: "Controladoria",
    organizacao_id: org,
    title: `Procedimento ${id}`,
    department: setor,
    division: "",
    status: "aprovado",
    routine_category: "",
    improvement_categories: [],
    created_by: "u",
    updated_by: "u",
    created_at: agora,
    updated_at: agora,
    approved_at: null,
    archived_at: null,
  } as POPI;
}

function analise(id: string, setor: string, entities: ExtractedPopiEntity[], relations: ExtractedPopiRelation[] = [], org = "org-a"): PopiIntelligenceDoc {
  return {
    popi_id: id,
    secretaria_id: "sec-1",
    secretaria_name: "Controladoria",
    organizacao_id: org,
    department: setor,
    division: "",
    report_number: `00${id.slice(-1)}/2026`,
    popi_title: `Procedimento ${id}`,
    popi_status: "aprovado",
    source_hash: "h",
    popi_updated_at: agora,
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u1",
    model_used: "m",
    summary_digest: "Resumo",
    entities,
    relations,
    improvement_signals: [],
  } as PopiIntelligenceDoc;
}

function montar(
  setores: Record<string, string>,
  analises: PopiIntelligenceDoc[],
  catalogo: EntidadeCatalogo[],
  extra: { cobre?: boolean; org?: string } = {}
) {
  return assembleKnowledgeGraph({
    visiblePopis: Object.entries(setores).map(([id, setor]) => popi(id, setor, extra.org)),
    extractions: Object.fromEntries(analises.map((a) => [a.popi_id, a])),
    catalogo: agruparCatalogoPorTipo(catalogo),
    organizacaoId: extra.org || "org-a",
    cobreTipoDoCatalogo: extra.cobre ? () => true : undefined,
  });
}

function semDuplicatas(grafo: ReturnType<typeof montar>) {
  assert.equal(new Set(grafo.nodes.map((n) => n.id)).size, grafo.nodes.length, "nó duplicado");
  assert.equal(new Set(grafo.edges.map((e) => e.id)).size, grafo.edges.length, "aresta duplicada");
}

const nomesDosNos = (g: ReturnType<typeof montar>, tipo?: string) =>
  g.nodes.filter((n) => !tipo || n.entity_type === tipo).map((n) => n.name).sort();

console.log("\n== Grafo: junções ==");

const CGM_FIM = "Controladoria Geral do Município";

function catalogoDoCgm(): EntidadeCatalogo[] {
  const fim = ent("setor", CGM_FIM, { sinonimos: ["CGM"] });
  const casca = ent("setor", "CGM", { status: "mesclado", paraOnde: fim });
  return [fim, casca];
}

check("caso CGM: setor do cabeçalho de dois POPs vira a entidade que sobrou, sem nó CGM", () => {
  const setores = { "popi-5": "CGM", "popi-6": "CGM" };
  const grafo = montar(setores, [analise("popi-5", "CGM", []), analise("popi-6", "CGM", [])], catalogoDoCgm());
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
  const no = grafo.nodes.find((n) => n.entity_type === "setor")!;
  assert.equal(no.catalogo_ref?.tipo, "setor");
  assert.equal(no.source_popi_ids.length, 2);
  const doSetor = grafo.edges.filter((e) => e.source === no.id);
  assert.equal(doSetor.length, 2);
  assert.ok(doSetor.every((e) => e.source_name === CGM_FIM));
  semDuplicatas(grafo);
});

check("caso CGM: mesmo sem sinônimo na entidade que sobrou, a casca fundida já aponta o caminho", () => {
  const fim = ent("setor", CGM_FIM);
  const casca = ent("setor", "CGM", { status: "mesclado", paraOnde: fim });
  const grafo = montar({ "popi-5": "CGM" }, [analise("popi-5", "CGM", [])], [fim, casca]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
});

check("menção no corpo do POP e cabeçalho com nomes diferentes: um nó só e arestas somadas", () => {
  const sistema = mencao("sistema", "SEI");
  const cgmMencao = mencao("setor", "CGM");
  const fimMencao = mencao("setor", CGM_FIM);
  const a1 = analise("popi-5", "CGM", [cgmMencao, sistema], [ligacao("popi-5", cgmMencao, sistema)]);
  const a2 = analise("popi-6", CGM_FIM, [fimMencao, { ...sistema, local_id: "loc_sei_2" }], [
    ligacao("popi-6", fimMencao, { ...sistema, local_id: "loc_sei_2" }),
  ]);
  const grafo = montar({ "popi-5": "CGM", "popi-6": CGM_FIM }, [a1, a2], [...catalogoDoCgm(), ent("sistema", "SEI")]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
  semDuplicatas(grafo);
  const setor = grafo.nodes.find((n) => n.entity_type === "setor")!;
  const sei = grafo.nodes.find((n) => n.entity_type === "sistema")!;
  const aresta = grafo.edges.filter((e) => e.source === setor.id && e.target === sei.id);
  assert.equal(aresta.length, 1);
  assert.deepEqual([...aresta[0].source_popi_ids].sort(), ["popi-5", "popi-6"]);
});

check("cadeia de junções A -> B -> C chega em C, em qualquer ponto de entrada", () => {
  const c = ent("setor", "Controladoria Geral");
  const b = ent("setor", "Controladoria", { status: "mesclado", paraOnde: c });
  const a = ent("setor", "CGM", { status: "mesclado", paraOnde: b });
  const grafo = montar(
    { "popi-1": "CGM", "popi-2": "Controladoria", "popi-3": "Controladoria Geral" },
    [analise("popi-1", "CGM", []), analise("popi-2", "Controladoria", []), analise("popi-3", "Controladoria Geral", [])],
    [a, b, c]
  );
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["Controladoria Geral"]);
  assert.equal(grafo.nodes.find((n) => n.entity_type === "setor")!.source_popi_ids.length, 3);
  semDuplicatas(grafo);
});

check("a análise que guarda a referência do catálogo segue a junção mesmo com nome diferente", () => {
  const fim = ent("setor", CGM_FIM);
  const casca = ent("setor", "Nome que ninguém mais usa", { status: "mesclado", paraOnde: fim });
  const m = mencao("setor", "Outro texto qualquer", { catalogo_ref: { tipo: "setor", id: casca.id } });
  const grafo = montar({ "popi-5": CGM_FIM }, [analise("popi-5", CGM_FIM, [m])], [fim, casca]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
  semDuplicatas(grafo);
});

check("sinônimo escrito só em texto (sem a forma normalizada) também junta", () => {
  const fim = ent("setor", CGM_FIM);
  fim.sinonimos = ["Contr. Geral"];
  fim.sinonimos_normalizados = [];
  const grafo = montar({ "popi-5": "Contr. Geral" }, [analise("popi-5", "Contr. Geral", [])], [fim]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
});

check("nome antigo guardado na renomeação continua levando à entidade renomeada", () => {
  const nova = ent("setor", CGM_FIM);
  nova.renomeada = {
    versao: 1,
    feita_em: agora,
    feita_por_uid: "adm",
    feita_por_nome: "Ana",
    nome_anterior: "CGM",
    nome_normalizado_anterior: normalizeEntityStem("CGM", "setor"),
    nome_depois: CGM_FIM,
    nome_normalizado_depois: nova.nome_normalizado,
    sinonimo_adicionado: null,
    sinonimo_normalizado_adicionado: null,
    validacao_anterior: nova.validacao,
  };
  const grafo = montar({ "popi-5": "CGM" }, [analise("popi-5", "CGM", [])], [nova]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
});

console.log("== Grafo: exclusões ==");

check("entidade arquivada sem destino não vira nó solto, nem a aresta dela", () => {
  const velho = ent("setor", "Setor Extinto", { status: "arquivado" });
  const m = mencao("setor", "Setor Extinto");
  const sistema = mencao("sistema", "SEI");
  const a = analise("popi-5", "Compras", [m, sistema], [ligacao("popi-5", m, sistema)]);
  const grafo = montar({ "popi-5": "Compras" }, [a], [velho, ent("sistema", "SEI")]);
  assert.ok(!nomesDosNos(grafo).includes("Setor Extinto"));
  assert.ok(grafo.edges.every((e) => e.source_name !== "Setor Extinto" && e.target_name !== "Setor Extinto"));
  assert.ok(nomesDosNos(grafo).includes("SEI"));
  semDuplicatas(grafo);
});

check("setor do cabeçalho excluído não vira nó, mas o POP e o resto continuam", () => {
  const velho = ent("setor", "Setor Extinto", { status: "arquivado" });
  const grafo = montar({ "popi-5": "Setor Extinto" }, [analise("popi-5", "Setor Extinto", [mencao("sistema", "SEI")])], [velho, ent("sistema", "SEI")]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), []);
  assert.ok(grafo.nodes.some((n) => n.entity_type === "procedimento"));
  assert.ok(grafo.edges.some((e) => e.target_name === "SEI" || e.source_name === "SEI"));
});

check("documento apagado do catálogo: com leitura completa a menção por referência some; sem ela, fica como antes", () => {
  const m = mencao("setor", "Apagado", { catalogo_ref: { tipo: "setor", id: "apagado--sec-1" } });
  const a = analise("popi-5", "Compras", [m]);
  const completa = montar({ "popi-5": "Compras" }, [a], [ent("setor", "Compras")], { cobre: true });
  assert.ok(!nomesDosNos(completa, "setor").includes("Apagado"));
  const parcial = montar({ "popi-5": "Compras" }, [a], [ent("setor", "Compras")]);
  assert.ok(nomesDosNos(parcial, "setor").includes("Apagado"));
});

check("junção cujo destino foi apagado: some com leitura completa; sem leitura completa não decide", () => {
  const destino = ent("setor", "Destino Apagado");
  const casca = ent("setor", "Casca", { status: "mesclado", paraOnde: destino });
  const a = analise("popi-5", "Casca", [mencao("setor", "Casca")]);
  const completa = montar({ "popi-5": "Casca" }, [a], [casca], { cobre: true });
  assert.deepEqual(nomesDosNos(completa, "setor"), []);
  const parcial = montar({ "popi-5": "Casca" }, [a], [casca]);
  assert.deepEqual(nomesDosNos(parcial, "setor"), ["Casca"]);
});

check("nome de uma entidade ativa vale mais que o de uma arquivada com o mesmo nome", () => {
  const velho = ent("setor", "Compras", { status: "arquivado" });
  const novo = ent("setor", "Compras");
  novo.id = "compras--outra";
  const grafo = montar({ "popi-5": "Compras" }, [analise("popi-5", "Compras", [])], [velho, novo]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["Compras"]);
});

console.log("== Grafo: todos os tipos ==");

for (const tipo of KNOWLEDGE_ENTITY_TYPES.filter((t) => t !== "procedimento")) {
  check(`${tipo}: juntada vira a que sobrou, excluída some, sem duplicar`, () => {
    const fim = ent(tipo, "Nome Final");
    const casca = ent(tipo, "Nome Antigo", { status: "mesclado", paraOnde: fim });
    const morta = ent(tipo, "Nome Excluido", { status: "arquivado" });
    const mA = mencao(tipo, "Nome Antigo");
    const mF = mencao(tipo, "Nome Final");
    const mX = mencao(tipo, "Nome Excluido");
    const a1 = analise("popi-1", "Compras", [mA, mX], [ligacao("popi-1", mA, "procedimento_atual"), ligacao("popi-1", mX, "procedimento_atual")]);
    const a2 = analise("popi-2", "Compras", [mF], [ligacao("popi-2", mF, "procedimento_atual")]);
    const grafo = montar({ "popi-1": "Compras", "popi-2": "Compras" }, [a1, a2], [fim, casca, morta]);
    const nos = grafo.nodes.filter((n) => n.entity_type === tipo && n.name.startsWith("Nome")).map((n) => n.name);
    assert.deepEqual(nos, ["Nome Final"]);
    assert.equal(grafo.nodes.find((n) => n.name === "Nome Final")!.source_popi_ids.length, 2);
    semDuplicatas(grafo);
  });
}

console.log("== Grafo: organizações separadas ==");

check("junção de outra organização não muda o grafo desta", () => {
  const fimB = ent("setor", CGM_FIM, { org: "org-b", sinonimos: ["CGM"] });
  const cascaB = ent("setor", "CGM", { org: "org-b", status: "mesclado", paraOnde: fimB });
  const grafo = montar({ "popi-5": "CGM" }, [analise("popi-5", "CGM", [])], [fimB, cascaB]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["CGM"]);
  const outra = montar({ "popi-9": "CGM" }, [analise("popi-9", "CGM", [], [], "org-b")], [fimB, cascaB], { org: "org-b" });
  assert.deepEqual(nomesDosNos(outra, "setor"), [CGM_FIM]);
});

console.log("== Siglas ==");

check("separarSigla só aceita sigla de verdade", () => {
  assert.deepEqual(separarSigla("Controladoria Geral do Município (CGM)"), {
    sigla: "CGM",
    semSigla: "Controladoria Geral do Município",
  });
  assert.equal(separarSigla("Compras (antigo)"), null);
  assert.equal(separarSigla("Compras (A)"), null);
  assert.equal(separarSigla("Compras (DOIS NOMES)"), null);
  assert.equal(separarSigla("Compras"), null);
});

check("sigla entre parênteses no nome casa com a menção da sigla e com o nome sem a sigla", () => {
  const fim = ent("setor", "Controladoria Geral do Município (CGM)");
  const grafo = montar(
    { "popi-1": "CGM", "popi-2": CGM_FIM },
    [analise("popi-1", "CGM", []), analise("popi-2", CGM_FIM, [])],
    [fim]
  );
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["Controladoria Geral do Município (CGM)"]);
  assert.equal(grafo.nodes.find((n) => n.entity_type === "setor")!.source_popi_ids.length, 2);
  semDuplicatas(grafo);
});

check("sigla nos sinônimos também casa", () => {
  const fim = ent("setor", "Controladoria Geral", { sinonimos: ["Controladoria Geral do Município (CGM)"] });
  const grafo = montar({ "popi-1": "CGM" }, [analise("popi-1", "CGM", [])], [fim]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["Controladoria Geral"]);
});

check("sigla de duas entidades do mesmo tipo é ambígua: não casa e fica na lista de ambíguas", () => {
  const a = ent("setor", "Controladoria Geral do Município (CGM)");
  const b = ent("setor", "Central de Gestão Municipal (CGM)");
  const catalogo = [a, b];
  const grafo = montar({ "popi-1": "CGM" }, [analise("popi-1", "CGM", [])], catalogo);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["CGM"]);
  const res = montarResolucaoDoCatalogo(agruparCatalogoPorTipo(catalogo));
  const chave = buildNormalizedEntityKey("setor", "CGM");
  assert.equal(res.ambiguas.get(chave)?.length, 2);
  assert.ok(!res.porSigla.has(chave));
});

check("sigla só casa dentro do mesmo tipo", () => {
  const sistema = ent("sistema", "Sistema Eletrônico de Informações (SEI)");
  const grafo = montar({ "popi-1": "SEI" }, [analise("popi-1", "SEI", [])], [sistema]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["SEI"]);
});

check("sigla só casa dentro da organização", () => {
  const outra = ent("setor", "Controladoria Geral do Município (CGM)", { org: "org-b" });
  const grafo = montar({ "popi-1": "CGM" }, [analise("popi-1", "CGM", [])], [outra]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["CGM"]);
});

check("nome exato de uma entidade ativa vale mais que a sigla de outra", () => {
  const sigla = ent("setor", "Controladoria Geral do Município (CGM)");
  const exata = ent("setor", "CGM");
  exata.id = "cgm--outra";
  const grafo = montar({ "popi-1": "CGM" }, [analise("popi-1", "CGM", [])], [sigla, exata]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["CGM"]);
  assert.equal(grafo.nodes.find((n) => n.entity_type === "setor")!.catalogo_ref?.id, "cgm--outra");
});

console.log("== Junções futuras: o caminho real da tela de junção, renomeação e exclusão ==");

const quem = { uid: "adm", nome: "Ana Admin" };
const depois = "2026-03-02T10:00:00.000Z";

function fundir(fica: EntidadeCatalogo, duplicado: EntidadeCatalogo) {
  const plano = planejarFusao({ fica, duplicado, relacoesDoDuplicado: [], existentes: [], quem, agoraIso: depois });
  if (plano.ok === false) throw new Error(plano.motivo);
  return {
    fica: { ...fica, ...plano.camposDoQueFica } as EntidadeCatalogo,
    duplicado: { ...duplicado, ...plano.camposDoDuplicado } as EntidadeCatalogo,
  };
}

function renomear(entidade: EntidadeCatalogo, nomeNovo: string): EntidadeCatalogo {
  const plano = planejarRenomeacao(entidade, nomeNovo, quem, depois);
  if (plano.ok === false) throw new Error(plano.motivo);
  return { ...entidade, ...plano.campos } as EntidadeCatalogo;
}

for (const tipo of KNOWLEDGE_ENTITY_TYPES.filter((t) => t !== "procedimento")) {
  check(`${tipo}: depois da fusão feita pela função da tela, a menção antiga cai na entidade que ficou, sem reanálise`, () => {
    const fica0 = ent(tipo, "Nome Final");
    const dup0 = ent(tipo, "Nome Antigo", { sinonimos: ["Apelido Antigo"] });
    const { fica, duplicado } = fundir(fica0, dup0);
    assert.equal(duplicado.status_registro, "mesclado");
    assert.deepEqual(duplicado.mesclado_em, { tipo, id: fica.id });
    assert.ok(duplicado.fusao);

    const a1 = analise("popi-1", "Compras", [mencao(tipo, "Nome Antigo")], [ligacao("popi-1", mencao(tipo, "Nome Antigo"), "procedimento_atual")]);
    const a2 = analise("popi-2", "Compras", [mencao(tipo, "Apelido Antigo")], [ligacao("popi-2", mencao(tipo, "Apelido Antigo"), "procedimento_atual")]);
    const a3 = analise("popi-3", "Compras", [mencao(tipo, "Nome Final")], [ligacao("popi-3", mencao(tipo, "Nome Final"), "procedimento_atual")]);
    const setores = { "popi-1": "Compras", "popi-2": "Compras", "popi-3": "Compras" };
    const grafo = montar(setores, [a1, a2, a3], [fica, duplicado]);
    const nos = grafo.nodes.filter((n) => n.name.startsWith("Nome") || n.name.startsWith("Apelido"));
    assert.deepEqual(nos.map((n) => n.name), ["Nome Final"]);
    assert.equal(nos[0].source_popi_ids.length, 3);
    assert.equal(nos[0].catalogo_ref?.id, fica.id);
    semDuplicatas(grafo);

    // A casca sozinha já basta: sem sinônimos na entidade que ficou o resultado é o mesmo.
    const semSinonimos = { ...fica, sinonimos: [], sinonimos_normalizados: [] } as EntidadeCatalogo;
    const g2 = montar(setores, [a1, a3], [semSinonimos, duplicado]);
    assert.deepEqual(g2.nodes.filter((n) => n.name.startsWith("Nome")).map((n) => n.name), ["Nome Final"]);
    // E os sinônimos sozinhos também bastam (sem a casca).
    const g3 = montar(setores, [a1, a2, a3], [fica]);
    assert.deepEqual(g3.nodes.filter((n) => n.name.startsWith("Nome") || n.name.startsWith("Apelido")).map((n) => n.name), ["Nome Final"]);

    // Desfazer a fusão pelo caminho real devolve a menção ao nó antigo.
    const plano = planejarDesfazerEntidades(fica, duplicado, { uid: "adm" }, depois, { admin: true });
    if (plano.ok === false) throw new Error(plano.motivo);
    const ficaVolta = { ...fica, ...plano.camposDoQueFica } as EntidadeCatalogo;
    const dupVolta = { ...duplicado, ...plano.camposDoRegistro } as EntidadeCatalogo;
    const g4 = montar(setores, [a1, a3], [ficaVolta, dupVolta]);
    assert.deepEqual(g4.nodes.filter((n) => n.name.startsWith("Nome")).map((n) => n.name).sort(), ["Nome Antigo", "Nome Final"]);
  });

  check(`${tipo}: depois de renomear (e de desfazer), a menção com o nome antigo e com o novo caem na mesma entidade`, () => {
    const original = ent(tipo, "Nome Original");
    const renomeada = renomear(original, "Nome Novo");
    const a1 = analise("popi-1", "Compras", [mencao(tipo, "Nome Original")], [ligacao("popi-1", mencao(tipo, "Nome Original"), "procedimento_atual")]);
    const a2 = analise("popi-2", "Compras", [mencao(tipo, "Nome Novo")], [ligacao("popi-2", mencao(tipo, "Nome Novo"), "procedimento_atual")]);
    const setores = { "popi-1": "Compras", "popi-2": "Compras" };
    const grafo = montar(setores, [a1, a2], [renomeada]);
    assert.deepEqual(grafo.nodes.filter((n) => n.name.startsWith("Nome")).map((n) => n.name), ["Nome Novo"]);
    semDuplicatas(grafo);

    const plano = planejarDesfazerRenomeacao(renomeada, quem, depois);
    if (plano.ok === false) throw new Error(plano.motivo);
    const volta = { ...renomeada, ...plano.campos } as EntidadeCatalogo;
    const g2 = montar({ "popi-1": "Compras" }, [a1], [volta]);
    assert.deepEqual(g2.nodes.filter((n) => n.name.startsWith("Nome")).map((n) => n.name), ["Nome Original"]);
  });

  check(`${tipo}: fusão seguida de exclusão do destino faz a menção antiga sumir; arquivar também`, () => {
    const { fica, duplicado } = fundir(ent(tipo, "Nome Final"), ent(tipo, "Nome Antigo"));
    const a1 = analise("popi-1", "Compras", [mencao(tipo, "Nome Antigo")], [ligacao("popi-1", mencao(tipo, "Nome Antigo"), "procedimento_atual")]);
    const a3 = analise("popi-3", "Compras", [mencao(tipo, "Nome Final")], [ligacao("popi-3", mencao(tipo, "Nome Final"), "procedimento_atual")]);
    const setores = { "popi-1": "Compras", "popi-3": "Compras" };
    const arquivada = { ...fica, status_registro: "arquivado" } as EntidadeCatalogo;
    const g1 = montar(setores, [a1, a3], [arquivada, duplicado]);
    assert.deepEqual(g1.nodes.filter((n) => n.name.startsWith("Nome")).map((n) => n.name), []);
    // Documento apagado de vez: a casca continua apontando para um destino que não existe mais.
    const g2 = montar({ "popi-1": "Compras" }, [a1], [duplicado], { cobre: true });
    assert.deepEqual(g2.nodes.filter((n) => n.name.startsWith("Nome")).map((n) => n.name), []);
    semDuplicatas(g1);
  });
}

check("cadeia futura feita pela função da tela: A em B, depois B em C", () => {
  const a = ent("setor", "Controladoria");
  const b = ent("setor", "Controladoria Municipal");
  const c = ent("setor", CGM_FIM);
  const ab = fundir(b, a);
  const bc = fundir(c, ab.fica);
  const grafo = montar(
    { "popi-1": "Controladoria", "popi-2": "Controladoria Municipal", "popi-3": CGM_FIM },
    [analise("popi-1", "Controladoria", []), analise("popi-2", "Controladoria Municipal", []), analise("popi-3", CGM_FIM, [])],
    [ab.duplicado, bc.duplicado, bc.fica]
  );
  assert.deepEqual(nomesDosNos(grafo, "setor"), [CGM_FIM]);
  assert.equal(grafo.nodes.find((n) => n.entity_type === "setor")!.source_popi_ids.length, 3);
});

check("fusão da tela com nome que só difere por sigla: a menção da sigla cai na entidade que ficou", () => {
  const fica = ent("setor", "Controladoria Geral do Município (CGM)");
  const duplicado = ent("setor", "Controladoria");
  const r = fundir(fica, duplicado);
  const grafo = montar(
    { "popi-1": "CGM", "popi-2": "Controladoria" },
    [analise("popi-1", "CGM", []), analise("popi-2", "Controladoria", [])],
    [r.fica, r.duplicado]
  );
  assert.deepEqual(nomesDosNos(grafo, "setor"), ["Controladoria Geral do Município (CGM)"]);
});

console.log("== Resolução do catálogo ==");

check("montarResolucaoDoCatalogo: chaves excluídas e referências", () => {
  const velho = ent("setor", "Setor Extinto", { status: "arquivado" });
  const fim = ent("setor", "Final");
  const casca = ent("setor", "Casca", { status: "mesclado", paraOnde: fim });
  const res = montarResolucaoDoCatalogo(agruparCatalogoPorTipo([velho, fim, casca]));
  assert.ok(res.excluidas.has(buildNormalizedEntityKey("setor", "Setor Extinto")));
  assert.ok(!res.excluidas.has(buildNormalizedEntityKey("setor", "Casca")));
  assert.equal(res.resolverRef({ tipo: "setor", id: casca.id }).situacao, "ativa");
  assert.equal(res.resolverRef({ tipo: "setor", id: velho.id }).situacao, "excluida");
  assert.equal(res.resolverRef({ tipo: "setor", id: "sumiu" }).situacao, "desconhecida");
});

check("cadeia com ciclo não trava", () => {
  const a = ent("setor", "A");
  const b = ent("setor", "B");
  a.status_registro = "mesclado";
  b.status_registro = "mesclado";
  a.mesclado_em = { tipo: "setor", id: b.id };
  b.mesclado_em = { tipo: "setor", id: a.id };
  const grafo = montar({ "popi-1": "A" }, [analise("popi-1", "A", [])], [a, b]);
  assert.deepEqual(nomesDosNos(grafo, "setor"), []);
});

console.log(`\n${ok} verificações ok`);
