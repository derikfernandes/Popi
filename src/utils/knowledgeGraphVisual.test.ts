import assert from "node:assert/strict";
import {
  TOP_MAIS_CONECTADOS,
  FATOR_ZOOM_ROTULO_COMUM_2D,
  conjuntoArestasAtivas,
  conjuntoNosAtivos,
  corDaConexao,
  corDoNo3D,
  deveMostrarRotuloGrafo,
  getNodeRadius,
  getNodeVal3D,
  grausNoRecorteVisivel,
  idsDosHubsDoRecorte,
  larguraDaConexao3D,
  noOuVizinhoEstaSelecionado,
  posicionarRotulosSemSobrepor,
  rankingMaisConectados,
  temContextoDeFoco,
} from "./knowledgeGraphVisual";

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
    3
  );
  assert.equal(ranking.length, 3);
  assert.equal(ranking[0].id, "cgm");
  assert.equal(ranking[0].grau, 3);
  assert.equal(ranking[1].grau, 2);
  assert.ok(ranking.every((item) => item.grau > 0));
  assert.equal(TOP_MAIS_CONECTADOS, 8);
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
  assert.ok(FATOR_ZOOM_ROTULO_COMUM_2D > 1);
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
