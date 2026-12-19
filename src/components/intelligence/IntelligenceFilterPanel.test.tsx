import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { AssembledKnowledgeGraph, GraphNode } from "../../types/intelligence";
import { createDefaultGraphFilterState } from "../../utils/knowledgeGraph";

const dom = new JSDOM("<!doctype html><html><body><div id='raiz'></div></body></html>", { pretendToBeVisual: true });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  HTMLSelectElement: dom.window.HTMLSelectElement,
  KeyboardEvent: dom.window.KeyboardEvent,
});
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });

const { renderToStaticMarkup } = await import("react-dom/server");
const React = (await import("react")).default;
const { default: IntelligenceFilterPanel } = await import("./IntelligenceFilterPanel");

const no: GraphNode = {
  id: "pi",
  name: "Procedimento",
  entity_type: "procedimento",
  description: "",
  aliases: [],
  popi_id: "popi-1",
  source_popi_ids: ["popi-1"],
  related_popis: [],
  secretaria_ids: ["sec-1"],
  secretaria_names: ["Saúde"],
  departments: ["Central"],
  evidences: [],
  confidence: 1,
  confidence_level: "alto",
  degree: 1,
  shared_across_popis: false,
  catalogo_ref: null,
  needs_human_review: false,
  analyzed_at: "2026-03-01T10:00:00.000Z",
};

const graph = {
  nodes: [no],
  edges: [],
  nodesById: new Map([[no.id, no]]),
  edgesById: new Map(),
  edgesByNodeId: new Map(),
  diagnostics: [],
  metrics: {},
} as unknown as AssembledKnowledgeGraph;

const html = renderToStaticMarkup(
  React.createElement(IntelligenceFilterPanel, {
    graph,
    idsNaVista: new Set([no.id]),
    secretarias: [],
    filters: createDefaultGraphFilterState(),
    setFilters: () => {},
    onResetFilters: () => {},
    onFocusNode: () => {},
    onCollapse: () => {},
  })
);

assert.match(html, /Exploração e Filtros/);
assert.match(html, /Mínimo de ligações por tipo/);
assert.match(html, /Secretaria \/ Unidade/);
assert.match(html, /Categorias de Entidades/);
assert.doesNotMatch(html, /Profundidade da Seleção/);
assert.doesNotMatch(html, /btn-depth-/);
assert.doesNotMatch(html, /1 salto/);
assert.doesNotMatch(html, /2 saltos/);
assert.doesNotMatch(html, /3 saltos/);

console.log("ok  painel de filtros do grafo sem o controle de profundidade da seleção");
