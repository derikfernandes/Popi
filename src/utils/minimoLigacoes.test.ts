import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import { KNOWLEDGE_ENTITY_TYPES, type AssembledKnowledgeGraph, type GraphEdge, type GraphNode, type KnowledgeEntityType, type KnowledgeRelationType } from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo } from "./catalogoEntidades.ts";
import { CONSULTA_PADRAO, consultarCatalogo, contarFiltrosLigados, type ConsultaCatalogo } from "./consultaCatalogo.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import { montarIndiceDeLigacoes } from "./explorarCatalogo.ts";
import { createDefaultGraphFilterState, projectFilteredGraph } from "./knowledgeGraph.ts";
import {
  MAX_MINIMO_LIGACOES,
  contagemDeLigacoesAtivas,
  contarLigacoesAtivas,
  TIPO_TODOS,
  definirRegraDeLigacoes,
  descreverRegrasDeLigacoes,
  filtrarPorMinimoDeLigacoes,
  filtrarPorRegrasDeLigacoes,
  idsQueSobramComRegrasDeLigacoes,
  minimoEspecificoDoTipo,
  minimoGeralDeLigacoes,
  passaRegrasNaVistaDoGrafo,
  minimoDoTipo,
  minimoLigacoesLigado,
  normalizarMinimoLigacoes,
  normalizarRegrasDeLigacoes,
  passaMinimoDeLigacoes,
  passaRegrasDeLigacoes,
  regrasDeLigacoesLigadas,
  removerRegraDeLigacoes,
  type RegraMinimoLigacoes,
} from "./minimoLigacoes.ts";
import { criarRelacao, chaveRef } from "./relacoesCatalogo.ts";
import { filtrarParesPorMinimoDeLigacoes, paresDeDuplicatas, resumoPorTipo } from "./visaoCatalogo.ts";

const agora = "2026-03-01T10:00:00.000Z";

const todos = (minimo: number): RegraMinimoLigacoes[] => [{ tipo: TIPO_TODOS, minimo }];
const regra = (tipo: RegraMinimoLigacoes["tipo"], minimo: number): RegraMinimoLigacoes => ({ tipo, minimo });

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(
  tipo: KnowledgeEntityType,
  nome: string,
  extra: { org?: string; status?: "ativo" | "arquivado" | "mesclado"; duplicataDe?: EntidadeCatalogo } = {}
): EntidadeCatalogo {
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id: idEntidadeCatalogo(tipo, nome, "sec-1"),
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: `Definição de ${nome}`,
      popiId: "popi-1",
      secretariaId: "sec-1",
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  return {
    ...base,
    status_registro: extra.status || "ativo",
    possivel_duplicata_de: extra.duplicataDe
      ? { id: extra.duplicataDe.id, tipo: extra.duplicataDe.tipo, nome: extra.duplicataDe.nome, motivo: "parecido" }
      : null,
  };
}

function rel(de: EntidadeCatalogo, para: EntidadeCatalogo, tipo: KnowledgeRelationType, org = "org-a") {
  return criarRelacao(
    {
      de: { tipo: de.tipo, id: de.id, nome: de.nome },
      para: { tipo: para.tipo, id: para.id, nome: para.nome },
      tipoRelacao: tipo,
      natureza: "documentada",
      descricao: "d",
      justificativa: "j",
      confianca: 0.8,
      evidencias: [],
      entrePopis: false,
      popiIds: ["popi-1"],
      secretariaIds: ["sec-1"],
    },
    { organizacaoId: org, uid: "u1", agoraIso: agora, geradaPor: "analise_popi" }
  )!;
}

// Compras: 3 relações ativas (SAP, Fiscal, Planilha). SAP: 2. Fiscal: 2. Planilha: 1. Isolado: 0.
const sap = ent("sistema", "SAP");
const planilha = ent("sistema", "Planilha de compras");
const compras = ent("setor", "Compras");
const fiscal = ent("setor", "Fiscal");
const isolado = ent("setor", "Setor sem ligação");
const velho = ent("sistema", "SAP antigo", { status: "mesclado" });
const extinto = ent("setor", "Setor extinto", { status: "arquivado" });
const comprasMunicipais = ent("setor", "Compras Municipais", { duplicataDe: compras });
const risco = ent("risco", "Fraude em pagamentos");
const deOutraOrg = ent("setor", "Compras da outra org", { org: "org-b" });

velho.mesclado_em = { tipo: "sistema", id: sap.id };

const catalogo = agruparCatalogoPorTipo([sap, planilha, compras, fiscal, isolado, velho, extinto, comprasMunicipais]);
const relacoes = [
  rel(compras, sap, "UTILIZA"),
  rel(fiscal, sap, "UTILIZA"),
  rel(fiscal, compras, "DEPENDE_DE"),
  rel(compras, planilha, "UTILIZA"),
];
const indice = montarIndiceDeLigacoes(catalogo, relacoes, "org-a");

console.log("== Mínimo de ligações: valor digitado ==");

check("vazio, 0, negativo, texto e NaN significam sem filtro", () => {
  for (const v of ["", "  ", "0", 0, -3, "-1", "abc", NaN, Infinity, undefined, null]) {
    assert.equal(normalizarMinimoLigacoes(v), 0, String(v));
  }
  assert.equal(minimoLigacoesLigado(0), false);
  assert.equal(minimoLigacoesLigado(2), true);
});

check("números válidos são aceitos; decimais arredondam para baixo; há um teto", () => {
  assert.equal(normalizarMinimoLigacoes("3"), 3);
  assert.equal(normalizarMinimoLigacoes(" 2 "), 2);
  assert.equal(normalizarMinimoLigacoes("2,9"), 2);
  assert.equal(normalizarMinimoLigacoes(4.7), 4);
  assert.equal(normalizarMinimoLigacoes(1e9), MAX_MINIMO_LIGACOES);
});

check("passaMinimoDeLigacoes: sem filtro passa tudo, com filtro exige pelo menos N", () => {
  assert.equal(passaMinimoDeLigacoes(0, 0), true);
  assert.equal(passaMinimoDeLigacoes(0, NaN), true);
  assert.equal(passaMinimoDeLigacoes(2, 3), false);
  assert.equal(passaMinimoDeLigacoes(3, 3), true);
  assert.equal(passaMinimoDeLigacoes(5, 3), true);
});

console.log("== Mínimo de ligações: contagem ==");

check("conta só as relações ativas de cada entidade", () => {
  assert.equal(contarLigacoesAtivas(indice, compras), 3);
  assert.equal(contarLigacoesAtivas(indice, sap), 2);
  assert.equal(contarLigacoesAtivas(indice, fiscal), 2);
  assert.equal(contarLigacoesAtivas(indice, planilha), 1);
  assert.equal(contarLigacoesAtivas(indice, isolado), 0);
});

check("relação arquivada, unida a outra ou de outra organização não conta", () => {
  const base = rel(compras, sap, "UTILIZA");
  const lista = [
    { ...base, id: "a", status_registro: "arquivado" as const },
    { ...base, id: "b", mesclado_em: { id: "outra" } },
    { ...base, id: "c", organizacao_id: "org-b" },
  ];
  const idx = montarIndiceDeLigacoes(catalogo, lista, "org-a");
  assert.equal(contarLigacoesAtivas(idx, compras), 0);
  assert.equal(contarLigacoesAtivas(idx, sap), 0);
});

check("entidade fundida: a ligação conta na que ficou; a fundida em si tem 0", () => {
  const idx = montarIndiceDeLigacoes(catalogo, [rel(compras, velho, "UTILIZA")], "org-a");
  assert.equal(contarLigacoesAtivas(idx, sap), 1);
  assert.equal(contarLigacoesAtivas(idx, compras), 1);
  assert.equal(contarLigacoesAtivas(idx, velho), 0);
});

check("relação ligada a entidade arquivada não conta para a outra ponta; a arquivada tem 0", () => {
  const idx = montarIndiceDeLigacoes(catalogo, [rel(compras, extinto, "DEPENDE_DE"), rel(compras, sap, "UTILIZA")], "org-a");
  assert.equal(contarLigacoesAtivas(idx, compras), 1);
  assert.equal(contarLigacoesAtivas(idx, extinto), 0);
});

check("relação com entidade que não está no catálogo (nem à vista) não conta", () => {
  const idx = montarIndiceDeLigacoes(catalogo, [rel(compras, deOutraOrg, "UTILIZA")], "org-a");
  assert.equal(contarLigacoesAtivas(idx, compras), 0);
});

check("Risco que a pessoa não enxerga não entra na conta", () => {
  const idx = montarIndiceDeLigacoes(catalogo, [rel(risco, compras, "IMPACTA"), rel(compras, sap, "UTILIZA")], "org-a");
  assert.equal(contarLigacoesAtivas(idx, compras), 1);
});

check("Risco que a pessoa enxerga (está no catálogo) entra na conta", () => {
  const cat = agruparCatalogoPorTipo([compras, sap, risco]);
  const idx = montarIndiceDeLigacoes(cat, [rel(risco, compras, "IMPACTA")], "org-a");
  assert.equal(contarLigacoesAtivas(idx, compras), 1);
});

check("contagemDeLigacoesAtivas reúne todas as entidades da organização e ignora relações de outra", () => {
  const mapa = contagemDeLigacoesAtivas(catalogo, [...relacoes, rel(compras, fiscal, "UTILIZA", "org-b")], "org-a");
  assert.equal(mapa.get(chaveRef(compras)), 3);
  assert.equal(mapa.get(chaveRef(isolado)), 0);
  assert.equal(mapa.get(chaveRef(velho)), 0);
  const outra = contagemDeLigacoesAtivas(agruparCatalogoPorTipo([deOutraOrg, compras]), relacoes, "org-a");
  assert.equal(outra.has(chaveRef(deOutraOrg)), false, "entidade de outra organização fica fora");
});

console.log("== Mínimo de ligações: filtro genérico ==");

check("vazio ou 0 devolve a mesma lista; N maior que tudo devolve vazio", () => {
  const itens = [sap, compras, isolado];
  const contar = (e: EntidadeCatalogo) => contarLigacoesAtivas(indice, e);
  assert.equal(filtrarPorMinimoDeLigacoes(itens, 0, contar), itens);
  assert.equal(filtrarPorMinimoDeLigacoes(itens, NaN, contar), itens);
  assert.deepEqual(filtrarPorMinimoDeLigacoes(itens, 3, contar).map((e) => e.nome), ["Compras"]);
  assert.deepEqual(filtrarPorMinimoDeLigacoes(itens, 99, contar), []);
});

console.log("== Mínimo de ligações: lista do catálogo ==");

const todosOsTipos = [...KNOWLEDGE_ENTITY_TYPES];
function consultar(extra: Partial<ConsultaCatalogo> = {}) {
  return consultarCatalogo(catalogo, indice, { ...CONSULTA_PADRAO, tipos: todosOsTipos, ...extra });
}
const nomes = (linhas: ReturnType<typeof consultar>) => linhas.map((l) => l.entidade.nome).sort();

check("padrão (0) não filtra: aparecem todas as ativas, até as sem ligação", () => {
  assert.deepEqual(nomes(consultar()), nomes(consultar({ regrasLigacoes: [] })));
  assert.ok(nomes(consultar()).includes("Setor sem ligação"));
});

check("N = 2 mostra só quem tem 2 ou mais; N = 3 só Compras", () => {
  assert.deepEqual(nomes(consultar({ regrasLigacoes: todos(2) })), ["Compras", "Fiscal", "SAP"]);
  assert.deepEqual(nomes(consultar({ regrasLigacoes: todos(3) })), ["Compras"]);
});

check("N maior que todas as entidades: lista vazia", () => {
  assert.deepEqual(consultar({ regrasLigacoes: todos(50) }), []);
});

check("fundidas e arquivadas não passam, mesmo marcando 'mostrar fundidas e arquivadas'", () => {
  const lista = nomes(consultar({ regrasLigacoes: todos(1), incluirInativas: true }));
  assert.ok(!lista.includes("SAP antigo"));
  assert.ok(!lista.includes("Setor extinto"));
});

check("combina com os outros filtros (tipo e busca)", () => {
  assert.deepEqual(nomes(consultar({ regrasLigacoes: todos(2), tipos: ["sistema"] })), ["SAP"]);
  assert.deepEqual(nomes(consultar({ regrasLigacoes: todos(2), busca: "fiscal" })), ["Fiscal"]);
});

check("o filtro conta em 'Limpar filtros'", () => {
  assert.equal(contarFiltrosLigados(CONSULTA_PADRAO), 0);
  assert.equal(contarFiltrosLigados({ ...CONSULTA_PADRAO, regrasLigacoes: todos(2) }), 1);
  assert.equal(contarFiltrosLigados({ ...CONSULTA_PADRAO, regrasLigacoes: [], semPopi: true }), 1);
});

console.log("== Mínimo de ligações: visão geral e duplicatas ==");

check("resumo por tipo só conta as ativas que chegam ao mínimo", () => {
  const sem = resumoPorTipo(catalogo, indice);
  const com = resumoPorTipo(catalogo, indice, todos(2));
  const setor = (r: typeof sem) => r.find((x) => x.tipo === "setor")!;
  const sistema = (r: typeof sem) => r.find((x) => x.tipo === "sistema")!;
  assert.equal(setor(sem).ativas, 4);
  assert.equal(setor(com).ativas, 2, "Compras e Fiscal");
  assert.equal(sistema(com).ativas, 1, "só SAP");
  assert.equal(setor(com).noHistorico, setor(sem).noHistorico, "histórico não muda");
  assert.equal(resumoPorTipo(catalogo, indice, []).reduce((a, r) => a + r.ativas, 0), sem.reduce((a, r) => a + r.ativas, 0));
});

check("par de duplicatas só aparece se as duas entidades chegam ao mínimo", () => {
  const pares = paresDeDuplicatas(catalogo);
  assert.equal(pares.length, 1);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, indice, []).length, 1);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, indice, todos(1)).length, 0, "Compras Municipais não tem ligações");
  const ligada = montarIndiceDeLigacoes(catalogo, [...relacoes, rel(comprasMunicipais, sap, "UTILIZA")], "org-a");
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, ligada, todos(1)).length, 1);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, ligada, todos(2)).length, 0, "Compras Municipais só tem 1");
});

console.log("== Mínimo de ligações: grafo ==");

function no(id: string, degree: number, tipo: KnowledgeEntityType = "sistema"): GraphNode {
  return {
    id,
    name: id,
    entity_type: tipo,
    description: "",
    aliases: [],
    popi_id: null,
    source_popi_ids: ["p1"],
    related_popis: [],
    secretaria_ids: [],
    secretaria_names: [],
    departments: [],
    evidences: [],
    confidence: 0.9,
    confidence_level: "alto",
    degree,
    shared_across_popis: false,
    catalogo_ref: null,
    needs_human_review: false,
    analyzed_at: agora,
  } as unknown as GraphNode;
}

const nos = [no("a", 3), no("b", 1), no("c", 1), no("d", 0)];
const arestasDoGrafoMinimo = [
  { id: "a-b", source: "a", target: "b", relation_type: "UTILIZA", origin_kind: "documented", confidence: 0.9, validation_status: "pending", secretaria_ids: [] },
  { id: "a-c", source: "a", target: "c", relation_type: "UTILIZA", origin_kind: "documented", confidence: 0.9, validation_status: "pending", secretaria_ids: [] },
  { id: "a-b-2", source: "a", target: "b", relation_type: "DEPENDE_DE", origin_kind: "documented", confidence: 0.9, validation_status: "pending", secretaria_ids: [] },
] as unknown as GraphEdge[];
const grafo = {
  nodes: nos,
  edges: arestasDoGrafoMinimo,
  nodesById: new Map(nos.map((n) => [n.id, n])),
  edgesById: new Map(arestasDoGrafoMinimo.map((e) => [e.id, e])),
  edgesByNodeId: new Map(),
  diagnostics: [],
  metrics: {},
} as unknown as AssembledKnowledgeGraph;
const semSelecao = { nodeId: null, edgeId: null };

check("o filtro padrão do grafo vem sem mínimo", () => {
  assert.deepEqual(createDefaultGraphFilterState().regrasLigacoes, []);
  assert.deepEqual(projectFilteredGraph(grafo, createDefaultGraphFilterState(), semSelecao).nodes.map((n) => n.id), ["a", "b", "c", "d"]);
});

check("no grafo, N esconde quem tem menos de N relações ativas", () => {
  const filtros = { ...createDefaultGraphFilterState(), regrasLigacoes: todos(1) };
  assert.deepEqual(projectFilteredGraph(grafo, filtros, semSelecao).nodes.map((n) => n.id), ["a", "b", "c"]);
  assert.deepEqual(projectFilteredGraph(grafo, { ...filtros, regrasLigacoes: todos(3) }, semSelecao).nodes.map((n) => n.id), ["a"]);
});

check("no grafo, N maior que tudo deixa o mapa vazio", () => {
  const filtros = { ...createDefaultGraphFilterState(), regrasLigacoes: todos(10) };
  assert.deepEqual(projectFilteredGraph(grafo, filtros, semSelecao).nodes, []);
});

console.log("== Regras de mínimo por tipo: helper ==");

check("normalizar: descarta tipo desconhecido e mínimo vazio/0/inválido; uma regra por tipo (a última vence)", () => {
  assert.deepEqual(normalizarRegrasDeLigacoes(undefined), []);
  assert.deepEqual(normalizarRegrasDeLigacoes("x"), []);
  assert.deepEqual(
    normalizarRegrasDeLigacoes([
      { tipo: "sistema", minimo: 3 },
      { tipo: "inexistente", minimo: 2 },
      { tipo: "setor", minimo: 0 },
      { tipo: "cargo", minimo: "abc" },
      null,
      { tipo: "sistema", minimo: "5" },
      { tipo: TIPO_TODOS, minimo: 2.9 },
    ]),
    [regra("sistema", 5), regra(TIPO_TODOS, 2)]
  );
  assert.equal(regrasDeLigacoesLigadas([]), false);
  assert.equal(regrasDeLigacoesLigadas(undefined), false);
  assert.equal(regrasDeLigacoesLigadas([regra("setor", 1)]), true);
});

check("definir: adiciona, troca o mínimo do mesmo tipo (sem duplicar) e 0 ou vazio tira a regra", () => {
  let regras: RegraMinimoLigacoes[] = [];
  regras = definirRegraDeLigacoes(regras, "sistema", 3);
  regras = definirRegraDeLigacoes(regras, "setor", 2);
  assert.deepEqual(regras, [regra("sistema", 3), regra("setor", 2)]);
  regras = definirRegraDeLigacoes(regras, "sistema", 4);
  assert.deepEqual(regras, [regra("sistema", 4), regra("setor", 2)], "troca no lugar");
  assert.deepEqual(definirRegraDeLigacoes(regras, "sistema", 0), [regra("setor", 2)]);
  assert.deepEqual(definirRegraDeLigacoes(regras, "setor", ""), [regra("sistema", 4)]);
  assert.deepEqual(definirRegraDeLigacoes(regras, "cargo", -1), regras, "mínimo inválido não cria regra");
  assert.deepEqual(definirRegraDeLigacoes([], "tipo-falso" as never, 3), []);
  assert.deepEqual(regras, [regra("sistema", 4), regra("setor", 2)], "não altera a lista original");
});

check("remover tira só a regra do tipo", () => {
  const regras = [regra("sistema", 3), regra(TIPO_TODOS, 1)];
  assert.deepEqual(removerRegraDeLigacoes(regras, "sistema"), [regra(TIPO_TODOS, 1)]);
  assert.deepEqual(removerRegraDeLigacoes(regras, "cargo"), regras);
  assert.deepEqual(removerRegraDeLigacoes([], TIPO_TODOS), []);
});

check("minimoDoTipo: tipo sem regra não é filtrado; 'todos' vale para qualquer tipo; vale a maior", () => {
  const regras = [regra("sistema", 3)];
  assert.equal(minimoDoTipo(regras, "sistema"), 3);
  assert.equal(minimoDoTipo(regras, "procedimento"), 0, "sem regra, sem filtro");
  assert.equal(minimoDoTipo([regra(TIPO_TODOS, 2)], "cargo"), 2);
  assert.equal(minimoDoTipo([regra(TIPO_TODOS, 2), regra("sistema", 5)], "sistema"), 5);
  assert.equal(minimoDoTipo([regra(TIPO_TODOS, 4), regra("sistema", 1)], "sistema"), 4);
  assert.equal(minimoDoTipo(undefined, "sistema"), 0);
});

check("passaRegrasDeLigacoes: sem regra passa até quem tem 0 relações", () => {
  assert.equal(passaRegrasDeLigacoes(0, "sistema", []), true);
  assert.equal(passaRegrasDeLigacoes(0, "sistema", [regra("setor", 9)]), true, "regra de outro tipo não conta");
  assert.equal(passaRegrasDeLigacoes(2, "sistema", [regra("sistema", 3)]), false);
  assert.equal(passaRegrasDeLigacoes(3, "sistema", [regra("sistema", 3)]), true);
});

check("filtrarPorRegrasDeLigacoes: devolve a mesma lista sem regras; filtra só o tipo da regra", () => {
  const itens = [sap, planilha, compras, fiscal, isolado];
  const contar = (e: EntidadeCatalogo) => contarLigacoesAtivas(indice, e);
  assert.equal(filtrarPorRegrasDeLigacoes(itens, [], (e) => e.tipo, contar), itens);
  assert.equal(filtrarPorRegrasDeLigacoes(itens, undefined, (e) => e.tipo, contar), itens);
  const so = (regras: RegraMinimoLigacoes[]) => filtrarPorRegrasDeLigacoes(itens, regras, (e) => e.tipo, contar).map((e) => e.nome);
  assert.deepEqual(so([regra("sistema", 2)]), ["SAP", "Compras", "Fiscal", "Setor sem ligação"], "setores ficam todos");
  assert.deepEqual(so([regra("sistema", 2), regra("setor", 3)]), ["SAP", "Compras"], "duas regras, uma por tipo");
  assert.deepEqual(so([regra(TIPO_TODOS, 1), regra("setor", 3)]), ["SAP", "Planilha de compras", "Compras"]);
  assert.deepEqual(so([regra("sistema", 99)]), ["Compras", "Fiscal", "Setor sem ligação"], "mínimo alto some com o tipo todo");
});

check("descrever as regras em português para os avisos", () => {
  assert.equal(descreverRegrasDeLigacoes([]), "");
  assert.equal(
    descreverRegrasDeLigacoes([regra("sistema", 3), regra("setor", 1)]),
    "Sistemas e Ferramentas: pelo menos 3 relações ativas; Setores e Departamentos: pelo menos 1 relação ativa"
  );
  assert.equal(descreverRegrasDeLigacoes([regra(TIPO_TODOS, 2)]), "Todos os tipos: pelo menos 2 relações ativas");
});

console.log("== Regras de mínimo por tipo: catálogo ==");

check("regra só de Sistema: setores aparecem todos, sistemas só com 2 ou mais", () => {
  const lista = nomes(consultar({ regrasLigacoes: [regra("sistema", 2)] }));
  assert.deepEqual(lista, ["Compras", "Compras Municipais", "Fiscal", "SAP", "Setor sem ligação"]);
});

check("várias regras juntas; mescladas e arquivadas continuam de fora", () => {
  const lista = nomes(consultar({ regrasLigacoes: [regra("sistema", 2), regra("setor", 3)], incluirInativas: true }));
  assert.deepEqual(lista, ["Compras", "SAP"]);
  assert.ok(!lista.includes("SAP antigo") && !lista.includes("Setor extinto"));
});

check("regra de um tipo não esconde nada quando só se olha outro tipo", () => {
  assert.deepEqual(nomes(consultar({ regrasLigacoes: [regra("setor", 3)], tipos: ["sistema"] })), ["Planilha de compras", "SAP"]);
});

check("'Limpar filtros' conta uma por regra", () => {
  assert.equal(contarFiltrosLigados({ ...CONSULTA_PADRAO, regrasLigacoes: [regra("sistema", 2), regra("setor", 1)] }), 2);
});

check("resumo por tipo aplica a regra de cada tipo; tipo sem regra fica intacto", () => {
  const sem = resumoPorTipo(catalogo, indice);
  const com = resumoPorTipo(catalogo, indice, [regra("sistema", 2)]);
  const ativas = (r: typeof sem, tipo: KnowledgeEntityType) => r.find((x) => x.tipo === tipo)!.ativas;
  assert.equal(ativas(com, "sistema"), 1, "só SAP");
  assert.equal(ativas(com, "setor"), ativas(sem, "setor"), "setores intactos");
  assert.equal(ativas(resumoPorTipo(catalogo, indice, [regra("sistema", 2), regra("setor", 3)]), "setor"), 1, "só Compras");
});

check("duplicatas: o par segue a regra do tipo das duas entidades", () => {
  const pares = paresDeDuplicatas(catalogo);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, indice, [regra("sistema", 5)]).length, 1, "regra de outro tipo não afeta o par de setores");
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, indice, [regra("setor", 1)]).length, 0, "Compras Municipais não tem ligações");
});

console.log("== Regras de mínimo por tipo: grafo (vizinhos visíveis) ==");

function noG(id: string, tipo: KnowledgeEntityType, degree: number, extra: Partial<GraphNode> = {}): GraphNode {
  return { ...no(id, degree, tipo), ...extra } as GraphNode;
}

function aresta(id: string, source: string, target: string, extra: Partial<GraphEdge> = {}): GraphEdge {
  return {
    id,
    source,
    target,
    relation_type: "UTILIZA" as KnowledgeRelationType,
    origin_kind: "documented",
    confidence: 0.9,
    validation_status: "pending",
    secretaria_ids: [],
    ...extra,
  } as unknown as GraphEdge;
}

function montar(nodes: GraphNode[], edges: GraphEdge[]): AssembledKnowledgeGraph {
  return {
    nodes,
    edges,
    nodesById: new Map(nodes.map((n) => [n.id, n])),
    edgesById: new Map(edges.map((e) => [e.id, e])),
    edgesByNodeId: new Map(),
    diagnostics: [],
    metrics: {},
  } as unknown as AssembledKnowledgeGraph;
}

function visiveis(
  g: AssembledKnowledgeGraph,
  regras: RegraMinimoLigacoes[],
  extra: Partial<ReturnType<typeof createDefaultGraphFilterState>> = {},
  selecao: { nodeId: string | null; edgeId: string | null } = semSelecao
): string[] {
  return projectFilteredGraph(g, { ...createDefaultGraphFilterState(), regrasLigacoes: regras, ...extra }, selecao).nodes.map((n) => n.id);
}

// Caso real da aba Geral: cinco setores ligados só à instrução normativa; CGM e Jurídica ligados a duas.
const casoReal = montar(
  [
    noG("pi", "procedimento", 7),
    noG("pa", "procedimento", 2),
    noG("orgao", "setor", 1),
    noG("creci", "setor", 1),
    noG("divisao", "setor", 1),
    noG("equipe", "setor", 1),
    noG("procuradoria", "setor", 1),
    noG("cgm", "setor", 2),
    noG("sajur", "setor", 2),
  ],
  [
    ...["orgao", "creci", "divisao", "equipe", "procuradoria", "cgm", "sajur"].map((s) => aresta(`pi-${s}`, "pi", s)),
    aresta("pa-cgm", "pa", "cgm"),
    aresta("pa-sajur", "pa", "sajur"),
  ]
);

check("caso real: setores com 1 vizinho visível saem, os com 2 ficam", () => {
  assert.deepEqual(visiveis(casoReal, [regra("setor", 2)]), ["pi", "pa", "cgm", "sajur"]);
});

check("sem regra, ou com regra mínima 1, os setores ficam", () => {
  assert.equal(visiveis(casoReal, []).length, 9);
  assert.equal(visiveis(casoReal, [regra("setor", 1)]).length, 9);
});

check("a regra de setor não mexe nos procedimentos (tipos sem regra não são filtrados)", () => {
  assert.deepEqual(visiveis(casoReal, [regra("setor", 99)]), ["pi", "pa"]);
});

check("o grau da regra é o de vizinhos visíveis, não o grau total do nó", () => {
  const g = montar(
    [noG("pi", "procedimento", 1), noG("x", "setor", 5)],
    [aresta("e1", "pi", "x")]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["pi"], "x tem 5 relações ativas, mas só 1 vizinho no grafo");
});

check("arestas paralelas para o mesmo vizinho contam 1", () => {
  const g = montar(
    [noG("pi", "procedimento", 3), noG("x", "setor", 3), noG("y", "setor", 2)],
    [aresta("e1", "pi", "x"), aresta("e2", "pi", "x", { relation_type: "DEPENDE_DE" as KnowledgeRelationType }), aresta("e3", "x", "pi"), aresta("e4", "pi", "y")]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["pi"], "x tem 3 arestas, mas 1 vizinho distinto");
  assert.deepEqual(visiveis(g, [regra("setor", 1)]), ["pi", "x", "y"]);
});

check("aresta de um nó nele mesmo não conta", () => {
  const g = montar([noG("pi", "procedimento", 1), noG("x", "setor", 2)], [aresta("e1", "pi", "x"), aresta("e2", "x", "x")]);
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["pi"]);
});

check("em cadeia: tirar um nó baixa o grau dos vizinhos e a conta é refeita até estabilizar", () => {
  const g = montar(
    [noG("s1", "setor", 1), noG("s2", "setor", 2), noG("s3", "setor", 2), noG("s4", "setor", 1)],
    [aresta("e1", "s1", "s2"), aresta("e2", "s2", "s3"), aresta("e3", "s3", "s4")]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), [], "as pontas saem e levam a cadeia inteira");
  const comCiclo = montar(
    [noG("s1", "setor", 1), noG("s2", "setor", 2), noG("s3", "setor", 2), noG("s4", "setor", 2), noG("s5", "setor", 2)],
    [aresta("e1", "s1", "s2"), aresta("e2", "s2", "s3"), aresta("e3", "s3", "s4"), aresta("e4", "s4", "s2"), aresta("e5", "s4", "s5"), aresta("e6", "s5", "s3")]
  );
  assert.deepEqual(visiveis(comCiclo, [regra("setor", 2)]), ["s2", "s3", "s4", "s5"], "só s1 sai; o resto se sustenta");
});

check("cadeia atravessa tipos: setor que cai derruba o sistema que dependia dele", () => {
  const g = montar(
    [noG("pi", "procedimento", 1), noG("c", "setor", 2), noG("sis", "sistema", 1)],
    [aresta("e1", "pi", "c"), aresta("e2", "c", "sis")]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 3), regra("sistema", 1)]), ["pi"], "c cai (2 < 3) e sis fica sem vizinho");
  assert.deepEqual(visiveis(g, [regra("setor", 2), regra("sistema", 1)]), ["pi", "c", "sis"]);
});

check("com só Procedimento e Sistema visíveis, Sistema com mínimo 3 vê só vizinhos visíveis (exemplo do pedido)", () => {
  const g = montar(
    [
      noG("p1", "procedimento", 3),
      noG("p2", "procedimento", 3),
      noG("p3", "procedimento", 1),
      noG("s1", "sistema", 3),
      noG("s2", "sistema", 3),
      noG("c", "setor", 2),
    ],
    [aresta("e1", "s1", "p1"), aresta("e2", "s1", "p2"), aresta("e3", "s1", "p3"), aresta("e4", "s2", "p1"), aresta("e5", "s2", "p2"), aresta("e6", "s2", "c"), aresta("e7", "c", "p3")]
  );
  const tipos = new Set<KnowledgeEntityType>(["procedimento", "sistema"]);
  assert.deepEqual(visiveis(g, [regra("sistema", 3)], { entityTypes: tipos }), ["p1", "p2", "p3", "s1"], "s2 tem 3 relações, mas o setor está escondido");
  assert.deepEqual(visiveis(g, [regra("sistema", 3)]), ["p1", "p2", "p3", "s1", "s2", "c"], "com o setor à vista, s2 fica");
});

check("combina com secretaria: vizinho de outra secretaria some e não conta", () => {
  const g = montar(
    [
      noG("pi", "procedimento", 2, { secretaria_ids: ["A"] }),
      noG("pa", "procedimento", 1, { secretaria_ids: ["B"] }),
      noG("cgm", "setor", 2, { secretaria_ids: ["A", "B"] }),
    ],
    [aresta("e1", "pi", "cgm", { secretaria_ids: ["A"] }), aresta("e2", "pa", "cgm", { secretaria_ids: ["B"] })]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["pi", "pa", "cgm"]);
  assert.deepEqual(visiveis(g, [regra("setor", 2)], { secretariaId: "A" }), ["pi"]);
});

check("combina com busca: conta só os vizinhos da vizinhança da busca", () => {
  const g = montar(
    [noG("pi", "procedimento", 2, { name: "Instrução normativa" }), noG("pa", "procedimento", 1, { name: "Processo" }), noG("cgm", "setor", 2, { name: "CGM" })],
    [aresta("e1", "pi", "cgm"), aresta("e2", "pa", "cgm")]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["pi", "pa", "cgm"]);
  assert.deepEqual(visiveis(g, [regra("setor", 2)], { searchQuery: "instrução" }), ["pi"], "o outro procedimento não está na busca");
  assert.deepEqual(visiveis(g, [regra("setor", 2)], { searchQuery: "cgm" }), ["pi", "pa", "cgm"], "buscando o próprio setor, os dois vizinhos entram");
});

check("selecionar um nó não restringe por saltos: a regra de mínimo vê o grafo inteiro", () => {
  const g = montar(
    [noG("pi", "procedimento", 2), noG("pa", "procedimento", 1), noG("cgm", "setor", 2), noG("o", "setor", 1)],
    [aresta("e1", "pi", "cgm"), aresta("e2", "pa", "cgm"), aresta("e3", "pi", "o")]
  );
  const sel = { nodeId: "pi", edgeId: null };
  assert.deepEqual(visiveis(g, [regra("setor", 2)], {}, sel), ["pi", "pa", "cgm"], "o setor o sai pelo mínimo; pa e cgm ficam mesmo a 2 saltos");
});

check("realce e busca não ficam com nós que saíram pela regra", () => {
  const sub = projectFilteredGraph(
    casoReal,
    { ...createDefaultGraphFilterState(), regrasLigacoes: [regra("setor", 2)], searchQuery: "orgao" },
    semSelecao
  );
  assert.deepEqual(sub.nodes.map((n) => n.id), ["pi"], "o setor achado tem 1 vizinho e sai; o procedimento (sem regra) fica");
  assert.equal(sub.searchMatchedNodeIds.size, 0);
  const sel = projectFilteredGraph(
    casoReal,
    { ...createDefaultGraphFilterState(), regrasLigacoes: [regra("setor", 2)] },
    { nodeId: "pi", edgeId: null }
  );
  assert.ok(!sel.highlightedNodeIds.has("orgao") && sel.highlightedNodeIds.has("cgm"));
  assert.ok(!sel.highlightedEdgeIds.has("pi-orgao") && sel.highlightedEdgeIds.has("pi-cgm"));
});

console.log("== Regra geral x regra por tipo ==");

check("'Todos os tipos' mantém a conta de todas as relações ativas, mesmo com nós escondidos", () => {
  const g = montar(
    [noG("pi", "procedimento", 3), noG("x", "setor", 3), noG("s1", "sistema", 1), noG("s2", "sistema", 1)],
    [
      aresta("e1", "pi", "x"),
      aresta("e1b", "pi", "x", { relation_type: "DEPENDE_DE" as KnowledgeRelationType }),
      aresta("e1c", "pi", "x", { relation_type: "RELACIONADO_A" as KnowledgeRelationType }),
      aresta("e2", "x", "s1"),
      aresta("e3", "x", "s2"),
    ]
  );
  const soSetorEProc = { entityTypes: new Set<KnowledgeEntityType>(["procedimento", "setor"]) };
  assert.deepEqual(visiveis(g, todos(2), soSetorEProc), ["pi", "x"], "x tem 3 relações ativas, mesmo com 1 vizinho visível");
  assert.deepEqual(visiveis(g, [regra("setor", 2)], soSetorEProc), ["pi"], "regra do tipo conta só o que está visível");
});

check("com as duas regras, o nó precisa passar nas duas, cada uma com o seu critério", () => {
  const g = montar(
    [noG("p1", "procedimento", 3), noG("p2", "procedimento", 3), noG("a", "setor", 2), noG("b", "setor", 4), noG("c", "setor", 4)],
    [
      aresta("e1", "p1", "a"),
      aresta("e2", "p2", "a"),
      aresta("e3", "p1", "b"),
      aresta("e4", "p2", "b"),
      aresta("e5", "p1", "c"),
      aresta("e6", "p2", "b", { relation_type: "DEPENDE_DE" as KnowledgeRelationType }),
      aresta("e7", "p1", "b", { relation_type: "RELACIONADO_A" as KnowledgeRelationType }),
      aresta("e8", "p1", "c", { relation_type: "DEPENDE_DE" as KnowledgeRelationType }),
      aresta("e9", "p1", "c", { relation_type: "RELACIONADO_A" as KnowledgeRelationType }),
      aresta("e10", "p1", "c", { relation_type: "IMPACTA" as KnowledgeRelationType }),
    ]
  );
  const regras = [regra(TIPO_TODOS, 3), regra("setor", 2)];
  assert.deepEqual(visiveis(g, regras), ["p1", "p2", "b"], "a: grau 2 < 3 (geral); c: só 1 vizinho (tipo); b passa nas duas");
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["p1", "p2", "a", "b"]);
  assert.deepEqual(visiveis(g, todos(3)), ["p1", "p2", "b", "c"]);
});

check("a regra geral age primeiro: o que ela esconde deixa de contar como vizinho visível", () => {
  const g = montar(
    [noG("pi", "procedimento", 2), noG("folha", "sistema", 1), noG("x", "setor", 2)],
    [aresta("e1", "pi", "x"), aresta("e1b", "pi", "x", { relation_type: "DEPENDE_DE" as KnowledgeRelationType }), aresta("e2", "folha", "x")]
  );
  assert.deepEqual(visiveis(g, [regra("setor", 2)]), ["pi", "folha", "x"]);
  assert.deepEqual(visiveis(g, [regra(TIPO_TODOS, 2), regra("setor", 2)]), ["pi"], "folha (grau 1) sai pela geral, então x fica com 1 vizinho");
});

check("a iteração das regras de tipo não refaz a regra geral: o grau total não muda quando um vizinho sai", () => {
  const g = montar(
    [noG("y", "sistema", 2), noG("s1", "setor", 1), noG("s2", "setor", 1)],
    [aresta("e1", "y", "s1"), aresta("e2", "y", "s2")]
  );
  assert.deepEqual(visiveis(g, [regra(TIPO_TODOS, 1), regra("setor", 2)]), ["y"], "setores saem pela regra de tipo; y segue com 2 relações ativas");
  assert.deepEqual(visiveis(g, [regra(TIPO_TODOS, 1), regra("setor", 2), regra("sistema", 1)]), [], "se y também tem regra de tipo, a iteração o leva junto");
});

check("auxiliares: mínimo geral e mínimo específico são separados", () => {
  const regras = [regra(TIPO_TODOS, 2), regra("setor", 5)];
  assert.equal(minimoGeralDeLigacoes(regras), 2);
  assert.equal(minimoGeralDeLigacoes([regra("setor", 5)]), 0);
  assert.equal(minimoEspecificoDoTipo(regras, "setor"), 5);
  assert.equal(minimoEspecificoDoTipo(regras, "sistema"), 0);
  assert.equal(minimoDoTipo(regras, "setor"), 5, "no catálogo as duas usam a mesma conta, então vale a maior");
});

check("idsQueSobramComRegrasDeLigacoes: sem regra ninguém sai; ignora a regra geral", () => {
  const nodes = [{ id: "a", tipo: "setor" as const }, { id: "b", tipo: "setor" as const }];
  assert.deepEqual([...idsQueSobramComRegrasDeLigacoes(nodes, [], undefined)], ["a", "b"]);
  assert.deepEqual([...idsQueSobramComRegrasDeLigacoes(nodes, [], todos(5))], ["a", "b"], "a geral é aplicada por quem chama, com o grau total");
  assert.deepEqual([...idsQueSobramComRegrasDeLigacoes(nodes, [], [regra("setor", 1)])], []);
});

check("passaRegrasNaVistaDoGrafo: geral pelo grau; tipo pela vista, só se o tipo está visível", () => {
  const vista = new Set(["a"]);
  const tipos = new Set<KnowledgeEntityType>(["setor"]);
  const regras = [regra(TIPO_TODOS, 2), regra("setor", 1)];
  assert.equal(passaRegrasNaVistaDoGrafo("a", "setor", 2, regras, vista, tipos), true);
  assert.equal(passaRegrasNaVistaDoGrafo("b", "setor", 2, regras, vista, tipos), false, "regra de tipo: fora da vista");
  assert.equal(passaRegrasNaVistaDoGrafo("a", "setor", 1, regras, vista, tipos), false, "regra geral: grau 1 < 2");
  assert.equal(passaRegrasNaVistaDoGrafo("b", "setor", 2, regras, vista, new Set()), true, "tipo desmarcado não tem o que contar");
});

console.log(`\n${ok} verificações passaram.`);
