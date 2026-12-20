import assert from "node:assert/strict";
import type { AssembledKnowledgeGraph, GraphEdge, GraphNode, KnowledgeEntityType, KnowledgeRelationType } from "../types/intelligence";
import {
  createDefaultGraphFilterState,
  ocultarEntidadeDoGrafo,
  projectFilteredGraph,
  restaurarEntidadeDoGrafo,
} from "./knowledgeGraph.ts";
import {
  grausNoRecorteVisivel,
  idsDosHubsAlinhadosAoCriterio,
  idsDosHubsDoRecorte,
  rankingMaisConectados,
} from "./knowledgeGraphVisual.ts";

const agora = "2026-03-01T10:00:00.000Z";
const semSelecao = { nodeId: null, edgeId: null };

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function no(id: string, nome: string, tipo: KnowledgeEntityType, degree: number): GraphNode {
  return {
    id,
    name: nome,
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

function aresta(id: string, source: string, target: string): GraphEdge {
  return {
    id,
    source,
    target,
    relation_type: "UTILIZA" as KnowledgeRelationType,
    origin_kind: "documented",
    confidence: 0.9,
    validation_status: "pending",
    secretaria_ids: [],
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

const grafo = montar(
  [
    no("cgm", "Controladoria Geral do Município", "setor", 4),
    no("sei", "SEI", "sistema", 3),
    no("pop", "POP Compras", "procedimento", 2),
    no("folha", "Anexo", "documento", 1),
    no("outro", "Outro setor", "setor", 1),
  ],
  [
    aresta("cgm-sei", "cgm", "sei"),
    aresta("cgm-pop", "cgm", "pop"),
    aresta("cgm-folha", "cgm", "folha"),
    aresta("cgm-outro", "cgm", "outro"),
    aresta("sei-pop", "sei", "pop"),
  ]
);

check("o filtro padrão começa sem entidades ocultas", () => {
  assert.equal(createDefaultGraphFilterState().hiddenNodeIds.size, 0);
  assert.equal(createDefaultGraphFilterState().criterioMaisConectados, "popis");
  assert.equal(createDefaultGraphFilterState().incluirProcedimentosNoRanking, false);
});

check("ocultar e restaurar copiam o conjunto sem mutar o anterior", () => {
  const original = new Set<string>(["sei"]);
  const ocultas = ocultarEntidadeDoGrafo(original, "cgm");
  assert.equal(original.has("cgm"), false);
  assert.equal(ocultas.has("cgm"), true);
  assert.equal(ocultas.has("sei"), true);
  const restauradas = restaurarEntidadeDoGrafo(ocultas, "cgm");
  assert.equal(ocultas.has("cgm"), true);
  assert.equal(restauradas.has("cgm"), false);
  assert.equal(restauradas.has("sei"), true);
});

check("ocultar um hub tira o nó e as ligações dele do recorte", () => {
  const filtros = {
    ...createDefaultGraphFilterState(),
    hiddenNodeIds: ocultarEntidadeDoGrafo(undefined, "cgm"),
  };
  const recorte = projectFilteredGraph(grafo, filtros, semSelecao);
  assert.deepEqual(
    recorte.nodes.map((n) => n.id).sort(),
    ["folha", "outro", "pop", "sei"]
  );
  assert.equal(
    recorte.edges.some((e) => e.source === "cgm" || e.target === "cgm"),
    false
  );
  assert.deepEqual(recorte.edges.map((e) => e.id), ["sei-pop"]);
});

check("o grau visível, os hubs e o ranking recalculam depois de ocultar", () => {
  const recorte = projectFilteredGraph(
    grafo,
    { ...createDefaultGraphFilterState(), hiddenNodeIds: new Set(["cgm"]) },
    semSelecao
  );
  const graus = grausNoRecorteVisivel(recorte.nodes, recorte.edges);
  assert.equal(graus.get("sei"), 1);
  assert.equal(graus.get("pop"), 1);
  assert.equal(graus.get("folha"), 0);
  assert.equal(graus.has("cgm"), false);
  assert.equal(idsDosHubsDoRecorte(graus).has("cgm"), false);
  const ranking = rankingMaisConectados(recorte.nodes, recorte.edges, {
    criterio: "ligacoes",
    incluirProcedimentos: true,
  });
  assert.equal(ranking[0]?.id === "cgm", false);
  assert.ok(ranking.every((item) => item.id !== "cgm"));
  assert.ok(ranking.some((item) => item.id === "sei" && item.grau === 1));
  const rankingPadrao = rankingMaisConectados(recorte.nodes, recorte.edges);
  assert.ok(rankingPadrao.every((item) => item.entity_type !== "procedimento"));
  assert.equal(
    idsDosHubsAlinhadosAoCriterio(recorte.nodes, recorte.edges).has("pop"),
    false
  );
});

check("mostrar todas devolve o recorte completo", () => {
  const recorte = projectFilteredGraph(grafo, createDefaultGraphFilterState(), semSelecao);
  assert.equal(recorte.nodes.length, 5);
  assert.equal(recorte.edges.length, 5);
});

console.log(`ocultar entidades do grafo: ${ok} ok`);
