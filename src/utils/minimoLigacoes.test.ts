import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import { KNOWLEDGE_ENTITY_TYPES, type AssembledKnowledgeGraph, type GraphNode, type KnowledgeEntityType, type KnowledgeRelationType } from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo } from "./catalogoEntidades.ts";
import { CONSULTA_PADRAO, consultarCatalogo, contarFiltrosLigados, type ConsultaCatalogo } from "./consultaCatalogo.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import { montarIndiceDeLigacoes } from "./explorarCatalogo.ts";
import { createDefaultGraphFilterState, projectFilteredGraph } from "./knowledgeGraph.ts";
import {
  MAX_MINIMO_LIGACOES,
  contagemDeLigacoesAtivas,
  contarLigacoesAtivas,
  filtrarPorMinimoDeLigacoes,
  minimoLigacoesLigado,
  normalizarMinimoLigacoes,
  passaMinimoDeLigacoes,
} from "./minimoLigacoes.ts";
import { criarRelacao, chaveRef } from "./relacoesCatalogo.ts";
import { filtrarParesPorMinimoDeLigacoes, paresDeDuplicatas, resumoPorTipo } from "./visaoCatalogo.ts";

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
  assert.deepEqual(nomes(consultar()), nomes(consultar({ minLigacoes: 0 })));
  assert.ok(nomes(consultar()).includes("Setor sem ligação"));
});

check("N = 2 mostra só quem tem 2 ou mais; N = 3 só Compras", () => {
  assert.deepEqual(nomes(consultar({ minLigacoes: 2 })), ["Compras", "Fiscal", "SAP"]);
  assert.deepEqual(nomes(consultar({ minLigacoes: 3 })), ["Compras"]);
});

check("N maior que todas as entidades: lista vazia", () => {
  assert.deepEqual(consultar({ minLigacoes: 50 }), []);
});

check("fundidas e arquivadas não passam, mesmo marcando 'mostrar fundidas e arquivadas'", () => {
  const lista = nomes(consultar({ minLigacoes: 1, incluirInativas: true }));
  assert.ok(!lista.includes("SAP antigo"));
  assert.ok(!lista.includes("Setor extinto"));
});

check("combina com os outros filtros (tipo e busca)", () => {
  assert.deepEqual(nomes(consultar({ minLigacoes: 2, tipos: ["sistema"] })), ["SAP"]);
  assert.deepEqual(nomes(consultar({ minLigacoes: 2, busca: "fiscal" })), ["Fiscal"]);
});

check("o filtro conta em 'Limpar filtros'", () => {
  assert.equal(contarFiltrosLigados(CONSULTA_PADRAO), 0);
  assert.equal(contarFiltrosLigados({ ...CONSULTA_PADRAO, minLigacoes: 2 }), 1);
  assert.equal(contarFiltrosLigados({ ...CONSULTA_PADRAO, minLigacoes: 0, semPopi: true }), 1);
});

console.log("== Mínimo de ligações: visão geral e duplicatas ==");

check("resumo por tipo só conta as ativas que chegam ao mínimo", () => {
  const sem = resumoPorTipo(catalogo, indice);
  const com = resumoPorTipo(catalogo, indice, 2);
  const setor = (r: typeof sem) => r.find((x) => x.tipo === "setor")!;
  const sistema = (r: typeof sem) => r.find((x) => x.tipo === "sistema")!;
  assert.equal(setor(sem).ativas, 4);
  assert.equal(setor(com).ativas, 2, "Compras e Fiscal");
  assert.equal(sistema(com).ativas, 1, "só SAP");
  assert.equal(setor(com).noHistorico, setor(sem).noHistorico, "histórico não muda");
  assert.equal(resumoPorTipo(catalogo, indice, 0).reduce((a, r) => a + r.ativas, 0), sem.reduce((a, r) => a + r.ativas, 0));
});

check("par de duplicatas só aparece se as duas entidades chegam ao mínimo", () => {
  const pares = paresDeDuplicatas(catalogo);
  assert.equal(pares.length, 1);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, indice, 0).length, 1);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, indice, 1).length, 0, "Compras Municipais não tem ligações");
  const ligada = montarIndiceDeLigacoes(catalogo, [...relacoes, rel(comprasMunicipais, sap, "UTILIZA")], "org-a");
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, ligada, 1).length, 1);
  assert.equal(filtrarParesPorMinimoDeLigacoes(pares, ligada, 2).length, 0, "Compras Municipais só tem 1");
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
const grafo = {
  nodes: nos,
  edges: [],
  nodesById: new Map(nos.map((n) => [n.id, n])),
  edgesById: new Map(),
  edgesByNodeId: new Map(),
  diagnostics: [],
  metrics: {},
} as unknown as AssembledKnowledgeGraph;
const semSelecao = { nodeId: null, edgeId: null };

check("o filtro padrão do grafo vem sem mínimo", () => {
  assert.equal(createDefaultGraphFilterState().minLigacoes, 0);
  assert.deepEqual(projectFilteredGraph(grafo, createDefaultGraphFilterState(), semSelecao).nodes.map((n) => n.id), ["a", "b", "c", "d"]);
});

check("no grafo, N esconde quem tem menos de N relações ativas", () => {
  const filtros = { ...createDefaultGraphFilterState(), minLigacoes: 1 };
  assert.deepEqual(projectFilteredGraph(grafo, filtros, semSelecao).nodes.map((n) => n.id), ["a", "b", "c"]);
  assert.deepEqual(projectFilteredGraph(grafo, { ...filtros, minLigacoes: 3 }, semSelecao).nodes.map((n) => n.id), ["a"]);
});

check("no grafo, N maior que tudo deixa o mapa vazio", () => {
  const filtros = { ...createDefaultGraphFilterState(), minLigacoes: 10 };
  assert.deepEqual(projectFilteredGraph(grafo, filtros, semSelecao).nodes, []);
});

console.log(`\n${ok} verificações passaram.`);
