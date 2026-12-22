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

const painel = (pendentes?: Partial<Record<"procedimento" | "setor", number>>) =>
  renderToStaticMarkup(
    React.createElement(IntelligenceFilterPanel, {
      graph,
      idsNaVista: new Set([no.id]),
      nosDoRecorte: [no],
      arestasDoRecorte: [],
      secretarias: [],
      filters: createDefaultGraphFilterState(),
      setFilters: () => {},
      onResetFilters: () => {},
      onFocusNode: () => {},
      onHideNode: () => {},
      onRestoreNode: () => {},
      onRestoreAllHidden: () => {},
      onCollapse: () => {},
      pendentes,
    })
  );

const html = painel();

assert.match(html, /Exploração e Filtros/);
assert.match(html, /Mínimo de ligações por tipo/);
assert.match(html, /Secretaria \/ Unidade/);
assert.match(html, /Categorias de Entidades/);
assert.match(html, /Exibir entidades e relações rejeitadas/);
assert.doesNotMatch(html, /Exibir relações rejeitadas/);
assert.match(html, /data-testid="grafo-estilos-relacao"/);
assert.match(html, /Documentada/);
assert.match(html, /Inferida pela IA/);
assert.match(html, /Não confunda com:/);
assert.doesNotMatch(html, /Profundidade da Seleção/);
assert.doesNotMatch(html, /btn-depth-/);
assert.doesNotMatch(html, /1 salto/);
assert.doesNotMatch(html, /2 saltos/);
assert.doesNotMatch(html, /3 saltos/);
assert.doesNotMatch(html, /a validar/);
assert.match(html, /data-testid="filter-entity-count-procedimento"[^>]*>1</);

const htmlComPendentes = painel({ procedimento: 2, setor: 3 });
assert.match(htmlComPendentes, /data-testid="filter-entity-pendentes-procedimento"[^>]*>2 a validar no Catálogo</);
assert.match(htmlComPendentes, /data-testid="filter-entity-count-procedimento"[^>]*>1</);
assert.match(htmlComPendentes, /data-testid="filter-entity-pendentes-setor"[^>]*>3 a validar no Catálogo</);
assert.match(htmlComPendentes, /data-testid="filter-entity-count-setor"[^>]*>0</);
assert.doesNotMatch(painel({ setor: 0 }), /filter-entity-pendentes-setor/);
assert.match(html, /data-testid="grafo-mais-conectados"/);
assert.match(html, /Por POPIs/);
assert.match(html, /Por ligações/);
assert.match(html, /Incluir procedimentos/);
assert.match(html, /data-testid="chk-incluir-procedimentos-ranking"/);
assert.doesNotMatch(html, /grafo-mais-conectado-pi/);
assert.match(html, /data-testid="grafo-entidades-ocultas"/);
assert.match(html, /Ocultar do grafo/);
assert.match(html, /data-testid="input-ocultar-entidade"/);
assert.doesNotMatch(html, /Mostrar todas/);

const htmlComOculta = renderToStaticMarkup(
  React.createElement(IntelligenceFilterPanel, {
    graph,
    idsNaVista: new Set<string>(),
    nosDoRecorte: [],
    arestasDoRecorte: [],
    secretarias: [],
    filters: { ...createDefaultGraphFilterState(), hiddenNodeIds: new Set([no.id]) },
    setFilters: () => {},
    onResetFilters: () => {},
    onFocusNode: () => {},
    onHideNode: () => {},
    onRestoreNode: () => {},
    onRestoreAllHidden: () => {},
    onCollapse: () => {},
  })
);
assert.match(htmlComOculta, /data-testid="chip-oculta-pi"/);
assert.match(htmlComOculta, /Mostrar todas/);
assert.match(htmlComOculta, /data-testid="btn-mostrar-todas-ocultas"/);

const noRejeitado: GraphNode = { ...no, id: "sei", name: "SEI", entity_type: "sistema", validation_status: "rejected" };
const arestaRejeitada = {
  id: "pi-sei",
  source: no.id,
  target: noRejeitado.id,
  relation_type: "UTILIZA",
  validation_status: "pending",
} as AssembledKnowledgeGraph["edges"][number];
const graphComRejeitada = {
  nodes: [no, noRejeitado],
  edges: [arestaRejeitada],
  nodesById: new Map([
    [no.id, no],
    [noRejeitado.id, noRejeitado],
  ]),
  edgesById: new Map([[arestaRejeitada.id, arestaRejeitada]]),
  edgesByNodeId: new Map(),
  diagnostics: [],
  metrics: {},
} as unknown as AssembledKnowledgeGraph;

const painelRejeitada = (showRejected: boolean) =>
  renderToStaticMarkup(
    React.createElement(IntelligenceFilterPanel, {
      graph: graphComRejeitada,
      idsNaVista: new Set([no.id]),
      nosDoRecorte: [no],
      arestasDoRecorte: [],
      secretarias: [],
      filters: { ...createDefaultGraphFilterState(), showRejected },
      setFilters: () => {},
      onResetFilters: () => {},
      onFocusNode: () => {},
      onHideNode: () => {},
      onRestoreNode: () => {},
      onRestoreAllHidden: () => {},
      onCollapse: () => {},
    })
  );

assert.match(painelRejeitada(false), /data-testid="filter-entity-count-sistema"[^>]*>0</);
assert.match(painelRejeitada(true), /data-testid="filter-entity-count-sistema"[^>]*>1</);

console.log("ok  painel de filtros do grafo sem o controle de profundidade da seleção");
console.log("ok  categorias mostram pendências do Catálogo sem esconder o total do grafo");
console.log("ok  painel de filtros permite ocultar e restaurar entidades da sessão");
console.log("ok  categorias do painel não contam entidade rejeitada enquanto o filtro estiver desligado");
