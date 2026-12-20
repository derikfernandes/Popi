import assert from "node:assert/strict";
import {
  TOP_MAIS_CONECTADOS,
  FATOR_ZOOM_ROTULO_MEDIO_2D,
  FATOR_ZOOM_ROTULO_PROXIMO_2D,
  FATOR_ZOOM_ROTULO_MEDIO_2D_CELULAR,
  FATOR_ZOOM_ROTULO_PROXIMO_2D_CELULAR,
  camadaDeRotulo2D,
  conjuntoArestasAtivas,
  conjuntoNosAtivos,
  conexoesEntreProcedimentosNoRecorte,
  corDaConexao,
  corDoNo3D,
  deveMostrarRotuloGrafo,
  deveMostrarRotuloGrafo2D,
  entidadeRelevanteParaRotuloMedio2D,
  getNodeRadius,
  getNodeVal3D,
  grausNoRecorteVisivel,
  idsDosHubsAlinhadosAoCriterio,
  idsDosHubsDoRecorte,
  larguraDaConexao3D,
  noOuVizinhoEstaSelecionado,
  posicionarRotulosSemSobrepor,
  prioridadeDoRotulo2D,
  rankingMaisConectados,
  temContextoDeFoco,
  textoDoItemMaisConectado,
} from "./knowledgeGraphVisual";
import {
  createDefaultGraphFilterState,
  projectFilteredGraph,
} from "./knowledgeGraph.ts";
import type { AssembledKnowledgeGraph, GraphEdge, GraphNode, KnowledgeEntityType, KnowledgeRelationType } from "../types/intelligence";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

check("raio cresce com o grau pela raiz e respeita o teto", () => {
  const baixo = getNodeRadius(1);
  const medio = getNodeRadius(4);
  const alto = getNodeRadius(36);
  const teto = getNodeRadius(400);
  assert.ok(medio > baixo);
  assert.ok(alto > medio);
  assert.ok(alto - medio > medio - baixo, "hubs devem saltar em relação a nós com poucas ligações");
  assert.equal(teto, 26);
  assert.ok(getNodeRadius(25) > getNodeRadius(3), "POP ou entidade com 3 ligações não vence hub de 25");
  assert.ok(getNodeVal3D(8) > getNodeVal3D(1));
});

check("grau no recorte conta só as ligações visíveis", () => {
  const graus = grausNoRecorteVisivel(
    [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "isolado" }],
    [
      { source: "a", target: "b" },
      { source: "a", target: "c" },
    ]
  );
  assert.equal(graus.get("a"), 2);
  assert.equal(graus.get("b"), 1);
  assert.equal(graus.get("c"), 1);
  assert.equal(graus.get("isolado"), 0);
});

check("hubs do recorte são os mais conectados, com teto e mínimo", () => {
  const graus = new Map<string, number>([
    ["hub", 40],
    ["quase", 18],
    ["medio", 8],
    ["fraco", 3],
    ["folha", 1],
  ]);
  const hubs = idsDosHubsDoRecorte(graus);
  assert.equal(hubs.has("hub"), true);
  assert.equal(hubs.has("quase"), true);
  assert.equal(hubs.has("fraco"), false);
  assert.equal(hubs.has("folha"), false);
  assert.ok(hubs.size <= 8);
});

check("ranking Mais conectados respeita o recorte e o limite", () => {
  const ranking = rankingMaisConectados(
    [
      { id: "sei", name: "SEI", entity_type: "sistema" },
      { id: "cgm", name: "Controladoria", entity_type: "setor" },
      { id: "pop", name: "POP Compras", entity_type: "procedimento" },
      { id: "folha", name: "Anexo", entity_type: "documento" },
    ],
    [
      { source: "sei", target: "cgm" },
      { source: "sei", target: "pop" },
      { source: "cgm", target: "pop" },
      { source: "cgm", target: "folha" },
    ],
    { criterio: "ligacoes", incluirProcedimentos: true, limite: 3 }
  );
  assert.equal(ranking.length, 3);
  assert.equal(ranking[0].id, "cgm");
  assert.equal(ranking[0].grau, 3);
  assert.equal(ranking[1].grau, 2);
  assert.ok(ranking.every((item) => item.grau > 0));
  assert.equal(TOP_MAIS_CONECTADOS, 8);
});

const agora = "2026-03-01T10:00:00.000Z";

function noDoGrafo(
  id: string,
  nome: string,
  tipo: KnowledgeEntityType,
  popis: string[],
  extras: Partial<GraphNode> = {}
): GraphNode {
  return {
    id,
    name: nome,
    entity_type: tipo,
    description: "",
    aliases: [],
    popi_id: tipo === "procedimento" ? popis[0] || null : null,
    source_popi_ids: popis,
    related_popis: popis.map((pid) => ({
      id: pid,
      report_number: pid,
      title: pid,
      secretaria_id: "sec",
      secretaria_name: "Sec",
      department: "Dept",
      division: "",
      status: "aprovado",
    })),
    secretaria_ids: [],
    secretaria_names: [],
    departments: [],
    evidences: [],
    confidence: 0.9,
    confidence_level: "alto",
    degree: 1,
    shared_across_popis: popis.length >= 2,
    catalogo_ref: null,
    needs_human_review: false,
    analyzed_at: agora,
    ...extras,
  } as GraphNode;
}

function arestaDoGrafo(id: string, source: string, target: string): GraphEdge {
  return {
    id,
    source,
    target,
    relation_type: "UTILIZA" as KnowledgeRelationType,
    origin_kind: "documented",
    confidence: 0.9,
    validation_status: "pending",
    secretaria_ids: [],
    source_popi_ids: [],
  } as unknown as GraphEdge;
}

const nosRanking = [
  noDoGrafo("pop-a", "POP A", "procedimento", ["pa"]),
  noDoGrafo("pop-b", "POP B", "procedimento", ["pb"]),
  noDoGrafo("pop-c", "POP C", "procedimento", ["pc"]),
  noDoGrafo("sei", "SEI", "sistema", ["pa", "pb", "pc"]),
  noDoGrafo("cgm", "Controladoria", "setor", ["pa", "pb"]),
  noDoGrafo("folha", "Anexo", "documento", ["pa"]),
  noDoGrafo("risco", "Atraso", "risco", ["pb", "pc"]),
];

const arestasRanking = [
  arestaDoGrafo("a-sei", "pop-a", "sei"),
  arestaDoGrafo("b-sei", "pop-b", "sei"),
  arestaDoGrafo("c-sei", "pop-c", "sei"),
  arestaDoGrafo("a-cgm", "pop-a", "cgm"),
  arestaDoGrafo("b-cgm", "pop-b", "cgm"),
  arestaDoGrafo("a-folha", "pop-a", "folha"),
  arestaDoGrafo("b-risco", "pop-b", "risco"),
  arestaDoGrafo("c-risco", "pop-c", "risco"),
  arestaDoGrafo("a-b", "pop-a", "pop-b"),
];

check("Por POPIs ordena pela presença em POPIs distintos e desempata por ligações e nome", () => {
  const ranking = rankingMaisConectados(nosRanking, arestasRanking, {
    criterio: "popis",
    incluirProcedimentos: false,
  });
  assert.deepEqual(
    ranking.map((item) => item.id),
    ["sei", "risco", "cgm", "folha"]
  );
  assert.equal(ranking[0].popis, 3);
  assert.equal(ranking[1].popis, 2);
  assert.equal(ranking[2].popis, 2);
  assert.ok(ranking[1].grau >= ranking[2].grau);
  assert.ok(ranking.every((item) => item.entity_type !== "procedimento"));
  assert.match(textoDoItemMaisConectado(ranking[0], "popis"), /3 POPIs/);
});

check("procedimento fica fora do ranking e dos hubs por padrão", () => {
  const ranking = rankingMaisConectados(nosRanking, arestasRanking);
  assert.ok(ranking.every((item) => item.entity_type !== "procedimento"));
  const hubs = idsDosHubsAlinhadosAoCriterio(nosRanking, arestasRanking);
  assert.equal(hubs.has("pop-a"), false);
  assert.equal(hubs.has("pop-b"), false);
  assert.equal(hubs.has("sei"), true);
  assert.equal(hubs.has("folha"), false);
  assert.ok(hubs.size <= 8);
});

check("Por ligações respeita o toggle de procedimentos", () => {
  const semPop = rankingMaisConectados(nosRanking, arestasRanking, {
    criterio: "ligacoes",
    incluirProcedimentos: false,
  });
  assert.ok(semPop.every((item) => item.entity_type !== "procedimento"));
  assert.equal(semPop[0].id, "sei");

  const comPop = rankingMaisConectados(nosRanking, arestasRanking, {
    criterio: "ligacoes",
    incluirProcedimentos: true,
  });
  assert.ok(comPop.some((item) => item.id === "pop-a"));
  const hubs = idsDosHubsAlinhadosAoCriterio(nosRanking, arestasRanking, {
    criterio: "ligacoes",
    incluirProcedimentos: false,
  });
  assert.equal(hubs.has("pop-a"), false);
});

check("procedimento incluído no modo Por POPIs conta outros POPIs e entidades compartilhadas", () => {
  const conexoes = conexoesEntreProcedimentosNoRecorte(nosRanking, arestasRanking);
  assert.equal(conexoes.get("pop-a")?.outrosPopis, 2);
  assert.ok((conexoes.get("pop-a")?.entidadesCompartilhadas || 0) >= 2);
  assert.equal(conexoes.get("pop-c")?.outrosPopis, 2);

  const ranking = rankingMaisConectados(nosRanking, arestasRanking, {
    criterio: "popis",
    incluirProcedimentos: true,
  });
  const popA = ranking.find((item) => item.id === "pop-a");
  assert.ok(popA);
  assert.equal(popA?.popis, 2);
  assert.match(textoDoItemMaisConectado(popA!, "popis"), /outros POPIs/);
  assert.match(textoDoItemMaisConectado(popA!, "popis"), /entidades compartilhadas/);

  const hubs = idsDosHubsAlinhadosAoCriterio(nosRanking, arestasRanking, {
    criterio: "popis",
    incluirProcedimentos: true,
  });
  assert.equal(hubs.has("pop-a"), true);
});

check("hubs e ranking Por POPIs recalculam no recorte com hiddenNodeIds e filtros", () => {
  const grafo = {
    nodes: nosRanking,
    edges: arestasRanking,
    nodesById: new Map(nosRanking.map((n) => [n.id, n])),
    edgesById: new Map(arestasRanking.map((e) => [e.id, e])),
    edgesByNodeId: new Map(),
    diagnostics: [],
    metrics: {},
  } as unknown as AssembledKnowledgeGraph;

  const recorteOculto = projectFilteredGraph(
    grafo,
    { ...createDefaultGraphFilterState(), hiddenNodeIds: new Set(["pop-c", "sei"]) },
    { nodeId: null, edgeId: null }
  );
  const rankingOculto = rankingMaisConectados(recorteOculto.nodes, recorteOculto.edges, {
    criterio: "popis",
  });
  assert.ok(rankingOculto.every((item) => item.id !== "sei" && item.id !== "pop-c"));
  const risco = rankingOculto.find((item) => item.id === "risco");
  assert.equal(risco?.popis, 1);
  const hubsOcultos = idsDosHubsAlinhadosAoCriterio(recorteOculto.nodes, recorteOculto.edges);
  assert.equal(hubsOcultos.has("sei"), false);

  const semProcedimentos = projectFilteredGraph(
    grafo,
    {
      ...createDefaultGraphFilterState(),
      entityTypes: new Set(["sistema", "setor", "documento", "risco"]),
    },
    { nodeId: null, edgeId: null }
  );
  const rankingSemProc = rankingMaisConectados(semProcedimentos.nodes, semProcedimentos.edges, {
    criterio: "popis",
  });
  assert.equal(rankingSemProc[0]?.id, "sei");
  assert.equal(rankingSemProc[0]?.popis, 3);
});

check("rótulo de nó comum some com zoom afastado e volta no hover ou seleção", () => {
  assert.equal(
    deveMostrarRotuloGrafo({
      ehHub: false,
      isSelected: false,
      isHovered: false,
      isSearchMatch: false,
      noOuVizinhoSelecionado: false,
      zoomAproximado: false,
    }),
    false
  );
  assert.equal(
    deveMostrarRotuloGrafo({
      ehHub: false,
      isSelected: false,
      isHovered: false,
      isSearchMatch: false,
      noOuVizinhoSelecionado: false,
      zoomAproximado: true,
    }),
    true
  );
  assert.equal(
    deveMostrarRotuloGrafo({
      ehHub: true,
      isSelected: false,
      isHovered: false,
      isSearchMatch: false,
      noOuVizinhoSelecionado: false,
      zoomAproximado: false,
    }),
    true
  );
  assert.equal(
    deveMostrarRotuloGrafo({
      ehHub: false,
      isSelected: false,
      isHovered: true,
      isSearchMatch: false,
      noOuVizinhoSelecionado: false,
      zoomAproximado: false,
    }),
    true
  );
  assert.equal(
    deveMostrarRotuloGrafo({
      ehHub: false,
      isSelected: false,
      isHovered: false,
      isSearchMatch: false,
      noOuVizinhoSelecionado: true,
      zoomAproximado: false,
    }),
    true
  );
});

check("camadas de zoom 2D são relativas ao enquadramento e atrasam no celular", () => {
  const enquadrado = 0.8;
  assert.equal(camadaDeRotulo2D(enquadrado, enquadrado), "longe");
  assert.equal(camadaDeRotulo2D(enquadrado * (FATOR_ZOOM_ROTULO_MEDIO_2D - 0.01), enquadrado), "longe");
  assert.equal(camadaDeRotulo2D(enquadrado * FATOR_ZOOM_ROTULO_MEDIO_2D, enquadrado), "medio");
  assert.equal(
    camadaDeRotulo2D(enquadrado * (FATOR_ZOOM_ROTULO_PROXIMO_2D - 0.01), enquadrado),
    "medio"
  );
  assert.equal(camadaDeRotulo2D(enquadrado * FATOR_ZOOM_ROTULO_PROXIMO_2D, enquadrado), "proximo");

  assert.equal(
    camadaDeRotulo2D(enquadrado * FATOR_ZOOM_ROTULO_MEDIO_2D, enquadrado, { celular: true }),
    "longe"
  );
  assert.equal(
    camadaDeRotulo2D(enquadrado * FATOR_ZOOM_ROTULO_MEDIO_2D_CELULAR, enquadrado, { celular: true }),
    "medio"
  );
  assert.equal(
    camadaDeRotulo2D(enquadrado * FATOR_ZOOM_ROTULO_PROXIMO_2D_CELULAR, enquadrado, {
      celular: true,
    }),
    "proximo"
  );

  const base = {
    ehHub: false,
    isSelected: false,
    isHovered: false,
    isSearchMatch: false,
    noOuVizinhoSelecionado: false,
  };
  assert.equal(
    deveMostrarRotuloGrafo2D({ ...base, camada: "longe", relevante: true }),
    false
  );
  assert.equal(
    deveMostrarRotuloGrafo2D({ ...base, ehHub: true, camada: "longe", relevante: false }),
    true
  );
  assert.equal(
    deveMostrarRotuloGrafo2D({ ...base, isSelected: true, camada: "longe", relevante: false }),
    true
  );
  assert.equal(
    deveMostrarRotuloGrafo2D({ ...base, camada: "medio", relevante: true }),
    true
  );
  assert.equal(
    deveMostrarRotuloGrafo2D({ ...base, camada: "medio", relevante: false }),
    false
  );
  assert.equal(
    deveMostrarRotuloGrafo2D({ ...base, camada: "proximo", relevante: false }),
    true
  );
  assert.equal(entidadeRelevanteParaRotuloMedio2D({ popis: 2, grau: 1 }), true);
  assert.equal(entidadeRelevanteParaRotuloMedio2D({ popis: 1, grau: 3 }), true);
  assert.equal(entidadeRelevanteParaRotuloMedio2D({ popis: 1, grau: 2 }), false);
});

check("rótulos próximos mudam de lado em vez de ficar um sobre o outro", () => {
  const postos = posicionarRotulosSemSobrepor(
    [
      { id: "hub", x: 0, y: 0, raio: 16, largura: 80, altura: 14, prioridade: 20 },
      { id: "vizinho", x: 4, y: 10, raio: 10, largura: 70, altura: 14, prioridade: 8 },
    ],
    4
  );
  const hub = postos.get("hub");
  const vizinho = postos.get("vizinho");
  assert.ok(hub && vizinho);
  assert.equal(hub.lado, "abaixo");
  assert.notEqual(vizinho.lado, "abaixo");
  const separados =
    hub.caixa.x + hub.caixa.w + 1 <= vizinho.caixa.x ||
    vizinho.caixa.x + vizinho.caixa.w + 1 <= hub.caixa.x ||
    hub.caixa.y + hub.caixa.h + 1 <= vizinho.caixa.y ||
    vizinho.caixa.y + vizinho.caixa.h + 1 <= hub.caixa.y;
  assert.equal(separados, true);
});

check("rótulo que colide nos 4 lados é omitido em vez de empilhar", () => {
  const bloqueio = { x: -80, y: -80, w: 160, h: 160 };
  const postos = posicionarRotulosSemSobrepor(
    [{ id: "comum", x: 0, y: 0, raio: 8, largura: 40, altura: 12, prioridade: 10 }],
    4,
    [bloqueio]
  );
  assert.equal(postos.has("comum"), false);
});

check("seleção e hover sempre mostram o rótulo mesmo com colisão", () => {
  const bloqueio = { x: -80, y: -80, w: 160, h: 160 };
  const postos = posicionarRotulosSemSobrepor(
    [
      {
        id: "sel",
        x: 0,
        y: 0,
        raio: 8,
        largura: 40,
        altura: 12,
        prioridade: 100,
        obrigatorio: true,
      },
    ],
    4,
    [bloqueio]
  );
  assert.equal(postos.get("sel")?.lado, "abaixo");
});

check("prioridade de rótulo: selecionado, hover, busca, vizinho, hub e relevância", () => {
  const selecionado = prioridadeDoRotulo2D({
    isSelected: true,
    isHovered: false,
    isSearchMatch: false,
    noOuVizinhoSelecionado: false,
    ehHub: false,
    popis: 1,
    grau: 1,
  });
  const hover = prioridadeDoRotulo2D({
    isSelected: false,
    isHovered: true,
    isSearchMatch: false,
    noOuVizinhoSelecionado: false,
    ehHub: false,
    popis: 9,
    grau: 40,
  });
  const busca = prioridadeDoRotulo2D({
    isSelected: false,
    isHovered: false,
    isSearchMatch: true,
    noOuVizinhoSelecionado: false,
    ehHub: false,
    popis: 9,
    grau: 40,
  });
  const vizinho = prioridadeDoRotulo2D({
    isSelected: false,
    isHovered: false,
    isSearchMatch: false,
    noOuVizinhoSelecionado: true,
    ehHub: false,
    popis: 9,
    grau: 40,
  });
  const hub = prioridadeDoRotulo2D({
    isSelected: false,
    isHovered: false,
    isSearchMatch: false,
    noOuVizinhoSelecionado: false,
    ehHub: true,
    popis: 1,
    grau: 4,
  });
  const relevante = prioridadeDoRotulo2D({
    isSelected: false,
    isHovered: false,
    isSearchMatch: false,
    noOuVizinhoSelecionado: false,
    ehHub: false,
    popis: 4,
    grau: 8,
  });
  const comum = prioridadeDoRotulo2D({
    isSelected: false,
    isHovered: false,
    isSearchMatch: false,
    noOuVizinhoSelecionado: false,
    ehHub: false,
    popis: 1,
    grau: 1,
  });
  assert.ok(selecionado > hover);
  assert.ok(hover > busca);
  assert.ok(busca > vizinho);
  assert.ok(vizinho > hub);
  assert.ok(hub > relevante);
  assert.ok(relevante > comum);

  const postos = posicionarRotulosSemSobrepor(
    [
      { id: "comum", x: 0, y: 0, raio: 8, largura: 70, altura: 14, prioridade: comum },
      { id: "relevante", x: 0, y: 0, raio: 8, largura: 70, altura: 14, prioridade: relevante },
      { id: "hub", x: 0, y: 0, raio: 8, largura: 70, altura: 14, prioridade: hub },
      { id: "vizinho", x: 0, y: 0, raio: 8, largura: 70, altura: 14, prioridade: vizinho },
      { id: "busca", x: 0, y: 0, raio: 8, largura: 70, altura: 14, prioridade: busca },
    ],
    4
  );
  assert.equal(postos.size, 4);
  assert.equal(postos.has("busca"), true);
  assert.equal(postos.has("vizinho"), true);
  assert.equal(postos.has("hub"), true);
  assert.equal(postos.has("relevante"), true);
  assert.equal(postos.has("comum"), false);
});

check("seleção de nó ou conexão mostra o rótulo do vizinho", () => {
  const edges = [
    { id: "e1", source: "a", target: "b" },
    { id: "e2", source: "c", target: "d" },
  ];
  assert.equal(
    noOuVizinhoEstaSelecionado("b", { selectedNodeId: "a", selectedEdgeId: null, edges }),
    true
  );
  assert.equal(
    noOuVizinhoEstaSelecionado("c", { selectedNodeId: "a", selectedEdgeId: null, edges }),
    false
  );
  assert.equal(
    noOuVizinhoEstaSelecionado("d", { selectedNodeId: null, selectedEdgeId: "e2", edges }),
    true
  );
});

check("seleção usa o destaque múltiplo do subgrafo", () => {
  const ctx = {
    selectedNodeId: "a",
    selectedEdgeId: null,
    highlightActive: false,
    hoveredNodeId: "z",
    hoveredEdgeId: null,
    highlightedNodeIds: new Set(["a", "b", "c"]),
    highlightedEdgeIds: new Set(["e1", "e2"]),
    edges: [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "b", target: "c" },
      { id: "e3", source: "z", target: "a" },
    ],
  };
  assert.equal(temContextoDeFoco(ctx), true);
  assert.deepEqual([...conjuntoNosAtivos(ctx)].sort(), ["a", "b", "c"]);
  assert.deepEqual([...conjuntoArestasAtivas(ctx)].sort(), ["e1", "e2"]);
});

check("hover sem seleção destaca só vizinhos", () => {
  const ctx = {
    selectedNodeId: null,
    selectedEdgeId: null,
    highlightActive: false,
    hoveredNodeId: "a",
    hoveredEdgeId: null,
    highlightedNodeIds: new Set<string>(),
    highlightedEdgeIds: new Set<string>(),
    edges: [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "c", target: "d" },
    ],
  };
  assert.deepEqual([...conjuntoNosAtivos(ctx)].sort(), ["a", "b"]);
  assert.deepEqual([...conjuntoArestasAtivas(ctx)], ["e1"]);
});

check("conexão inferida e documentada mantêm cores distintas", () => {
  const base = {
    selectedEdgeId: null,
    hoveredEdgeId: null,
    hasFocusContext: false,
    activeEdgeSet: new Set<string>(),
  };
  const documentada = corDaConexao(
    { id: "d", relation_type: "DEPENDE_DE", validation_status: "pending", origin_kind: "documented" },
    base
  );
  const inferida = corDaConexao(
    { id: "i", relation_type: "DEPENDE_DE", validation_status: "pending", origin_kind: "inferred" },
    base
  );
  assert.notEqual(documentada, inferida);
  assert.match(inferida, /99, 102, 241/);
});

check("nó fora do destaque fica atenuado no 3D", () => {
  const ativo = corDoNo3D(
    { id: "a", entity_type: "setor" },
    { hasFocusContext: true, activeNeighborSet: new Set(["a"]) }
  );
  const atenuado = corDoNo3D(
    { id: "b", entity_type: "setor" },
    { hasFocusContext: true, activeNeighborSet: new Set(["a"]) }
  );
  assert.equal(ativo.startsWith("#"), true);
  assert.match(atenuado, /0\.16/);
});

check("inferida no 3D usa linha para o tracejado", () => {
  const opts = {
    selectedEdgeId: null,
    hoveredEdgeId: null,
    hasFocusContext: false,
    activeEdgeSet: new Set<string>(),
  };
  assert.equal(
    larguraDaConexao3D({ id: "i", is_cross_popi: false, origin_kind: "inferred" }, opts),
    0
  );
  assert.ok(
    larguraDaConexao3D({ id: "d", is_cross_popi: false, origin_kind: "documented" }, opts) > 0
  );
});

console.log(`\n${ok} testes ok`);
