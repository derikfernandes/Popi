import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { AssembledKnowledgeGraph, GraphNode } from "../../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo } from "../../types/catalogo";
import { createDefaultGraphFilterState } from "../../utils/knowledgeGraph";
import { emptyCatalogoPorTipo } from "../../utils/catalogoEntidades";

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

function entidade(parcial: Pick<EntidadeCatalogo, "id" | "tipo" | "nome" | "nome_normalizado"> & Partial<EntidadeCatalogo>): EntidadeCatalogo {
  return {
    organizacao_id: "org-a",
    sinonimos: [],
    sinonimos_normalizados: [],
    definicao: "",
    definicao_origem: null,
    validacao: { status: "pendente", validado_por_uid: null, validado_por_nome: null, validado_em: null, observacao: null, origem: null },
    status_registro: "ativo",
    mesclado_em: null,
    possivel_duplicata_de: null,
    popi_ids: ["popi-1"],
    total_popis: 1,
    secretaria_ids: ["sec-1"],
    origem: { popi_id: "popi-1", criado_por: "u1" },
    criado_em: "2026-03-01T10:00:00.000Z",
    atualizado_em: "2026-03-01T10:00:00.000Z",
    ultimo_uso_em: "2026-03-01T10:00:00.000Z",
    versao_schema: 1,
    ...parcial,
  };
}

const painel = (catalogo?: CatalogoPorTipo) =>
  renderToStaticMarkup(
    React.createElement(IntelligenceFilterPanel, {
      graph,
      idsNaVista: new Set([no.id]),
      secretarias: [],
      filters: createDefaultGraphFilterState(),
      setFilters: () => {},
      onResetFilters: () => {},
      onFocusNode: () => {},
      onCollapse: () => {},
      catalogo,
    })
  );

const html = painel();

assert.match(html, /Exploração e Filtros/);
assert.match(html, /Mínimo de ligações por tipo/);
assert.match(html, /Secretaria \/ Unidade/);
assert.match(html, /Categorias de Entidades/);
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

const catalogo = emptyCatalogoPorTipo();
catalogo.procedimento = [
  entidade({ id: "popi-1", tipo: "procedimento", nome: "Procedimento", nome_normalizado: "procedimento" }),
];
catalogo.setor = [
  entidade({ id: "compras", tipo: "setor", nome: "Compras", nome_normalizado: "compras" }),
  entidade({ id: "arquivo", tipo: "setor", nome: "Arquivo", nome_normalizado: "arquivo" }),
];
const htmlComPendentes = painel(catalogo);
assert.match(htmlComPendentes, /data-testid="filter-entity-pendentes-procedimento"[^>]*>1 a validar</);
assert.match(htmlComPendentes, /data-testid="filter-entity-count-procedimento"[^>]*>1</);
assert.doesNotMatch(htmlComPendentes, /filter-entity-pendentes-setor/);
assert.doesNotMatch(htmlComPendentes, /2 a validar/);

console.log("ok  painel de filtros do grafo sem o controle de profundidade da seleção");
console.log("ok  categorias mostram pendências do mesmo total da linha, sem esconder o total");
