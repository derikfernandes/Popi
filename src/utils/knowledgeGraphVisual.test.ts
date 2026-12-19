import assert from "node:assert/strict";
import {
  LIMITE_NOS_ROTULO_3D,
  conjuntoArestasAtivas,
  conjuntoNosAtivos,
  corDaConexao,
  corDoNo3D,
  deveMostrarRotulo3D,
  getNodeRadius,
  getNodeVal3D,
  larguraDaConexao3D,
  temContextoDeFoco,
} from "./knowledgeGraphVisual";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

check("raio cresce com o grau e respeita o teto", () => {
  const baixo = getNodeRadius({ entity_type: "setor", degree: 1 });
  const alto = getNodeRadius({ entity_type: "setor", degree: 40 });
  const teto = getNodeRadius({ entity_type: "procedimento", degree: 400 });
  assert.ok(alto > baixo);
  assert.equal(teto, 20);
  assert.ok(getNodeVal3D({ entity_type: "procedimento", degree: 8 }) > getNodeVal3D({ entity_type: "setor", degree: 1 }));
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

check("com 1000+ nós só rotula hover, selecionado, busca e principais", () => {
  const comum = {
    nodeCount: LIMITE_NOS_ROTULO_3D,
    selectedNodeId: "sel",
    hoveredNodeId: "hov",
    isSearchMatch: false,
    hasFocusContext: false,
    isHighlighted: false,
    highlightedCount: 0,
  };
  assert.equal(
    deveMostrarRotulo3D({
      ...comum,
      node: { id: "sel", entity_type: "setor", degree: 1 },
    }),
    true
  );
  assert.equal(
    deveMostrarRotulo3D({
      ...comum,
      node: { id: "hov", entity_type: "setor", degree: 1 },
    }),
    true
  );
  assert.equal(
    deveMostrarRotulo3D({
      ...comum,
      node: { id: "x", entity_type: "setor", degree: 2 },
    }),
    false
  );
  assert.equal(
    deveMostrarRotulo3D({
      ...comum,
      node: { id: "p", entity_type: "procedimento", degree: 3 },
    }),
    true
  );
  assert.equal(
    deveMostrarRotulo3D({
      ...comum,
      isSearchMatch: true,
      node: { id: "busca", entity_type: "dado", degree: 1 },
    }),
    true
  );
});

check("destaque múltiplo grande não rotula todos os nós comuns", () => {
  assert.equal(
    deveMostrarRotulo3D({
      nodeCount: 1200,
      node: { id: "n", entity_type: "atividade", degree: 2 },
      selectedNodeId: null,
      hoveredNodeId: null,
      isSearchMatch: false,
      hasFocusContext: true,
      isHighlighted: true,
      highlightedCount: 80,
    }),
    false
  );
  assert.equal(
    deveMostrarRotulo3D({
      nodeCount: 1200,
      node: { id: "hub", entity_type: "setor", degree: 12 },
      selectedNodeId: null,
      hoveredNodeId: null,
      isSearchMatch: false,
      hasFocusContext: true,
      isHighlighted: true,
      highlightedCount: 80,
    }),
    true
  );
});

console.log(`\n${ok} testes ok`);
