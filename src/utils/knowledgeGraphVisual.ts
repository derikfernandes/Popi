import {
  ENTITY_TYPE_META,
  RELATION_TYPE_META,
  type GraphEdge,
  type GraphNode,
  type KnowledgeEntityType,
} from "../types/intelligence";

/** A partir deste tamanho o 3D deixa de rotular nós comuns. */
export const LIMITE_NOS_ROTULO_3D = 1000;

export function getNodeRadius(node: Pick<GraphNode, "entity_type" | "degree">): number {
  const base = node.entity_type === "procedimento" ? 7.5 : 5.2;
  const growth = Math.log(1 + Math.max(1, node.degree)) * 2.45;
  return Math.min(20, base + growth);
}

/** Volume da esfera 3D, proporcional ao raio 2D (a lib usa raiz cúbica). */
export function getNodeVal3D(node: Pick<GraphNode, "entity_type" | "degree">): number {
  const radius = getNodeRadius(node);
  return Math.max(0.6, (radius * radius * radius) / 140);
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(71, 85, 105, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function navegadorTemWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl") ||
      canvas.getContext("experimental-webgl") ||
      canvas.getContext("webgl2");
    return Boolean(gl);
  } catch {
    return false;
  }
}

export interface ContextoDestaqueGrafo {
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  highlightActive: boolean;
  hoveredNodeId: string | null;
  hoveredEdgeId: string | null;
  highlightedNodeIds: Set<string>;
  highlightedEdgeIds: Set<string>;
  edges: Array<Pick<GraphEdge, "id" | "source" | "target">>;
}

export function temContextoDeFoco(ctx: ContextoDestaqueGrafo): boolean {
  return Boolean(
    ctx.selectedNodeId ||
      ctx.selectedEdgeId ||
      ctx.highlightActive ||
      ctx.hoveredNodeId ||
      ctx.hoveredEdgeId
  );
}

export function conjuntoNosAtivos(ctx: ContextoDestaqueGrafo): Set<string> {
  if (ctx.selectedNodeId || ctx.selectedEdgeId || ctx.highlightActive) {
    return ctx.highlightedNodeIds;
  }
  if (ctx.hoveredNodeId) {
    const s = new Set<string>([ctx.hoveredNodeId]);
    for (const e of ctx.edges) {
      if (e.source === ctx.hoveredNodeId) s.add(e.target);
      if (e.target === ctx.hoveredNodeId) s.add(e.source);
    }
    return s;
  }
  if (ctx.hoveredEdgeId) {
    const edge = ctx.edges.find((e) => e.id === ctx.hoveredEdgeId);
    if (edge) return new Set<string>([edge.source, edge.target]);
  }
  return new Set<string>();
}

export function conjuntoArestasAtivas(ctx: ContextoDestaqueGrafo): Set<string> {
  if (ctx.selectedNodeId || ctx.selectedEdgeId || ctx.highlightActive) {
    return ctx.highlightedEdgeIds;
  }
  if (ctx.hoveredNodeId) {
    const s = new Set<string>();
    for (const e of ctx.edges) {
      if (e.source === ctx.hoveredNodeId || e.target === ctx.hoveredNodeId) {
        s.add(e.id);
      }
    }
    return s;
  }
  if (ctx.hoveredEdgeId) {
    return new Set<string>([ctx.hoveredEdgeId]);
  }
  return new Set<string>();
}

export function corDaConexao(
  link: Pick<GraphEdge, "id" | "relation_type" | "validation_status" | "origin_kind">,
  opts: {
    selectedEdgeId: string | null;
    hoveredEdgeId: string | null;
    hasFocusContext: boolean;
    activeEdgeSet: Set<string>;
  }
): string {
  const isSelected = link.id === opts.selectedEdgeId;
  const isHovered = link.id === opts.hoveredEdgeId;
  const isHighlighted = !opts.hasFocusContext || opts.activeEdgeSet.has(link.id);

  if (!isHighlighted) {
    return "rgba(148, 163, 184, 0.14)";
  }
  if (link.validation_status === "rejected") {
    return "rgba(225, 29, 72, 0.45)";
  }
  if (isSelected || isHovered) {
    return RELATION_TYPE_META[link.relation_type]?.color || "#2563eb";
  }
  if (link.validation_status === "validated") {
    return "rgba(5, 150, 105, 0.78)";
  }
  if (link.origin_kind === "inferred") {
    return "rgba(99, 102, 241, 0.62)";
  }
  return "rgba(100, 116, 139, 0.52)";
}

export function larguraDaConexao2D(
  link: Pick<GraphEdge, "id" | "is_cross_popi">,
  opts: {
    selectedEdgeId: string | null;
    hoveredEdgeId: string | null;
    hasFocusContext: boolean;
    activeEdgeSet: Set<string>;
  }
): number {
  if (link.id === opts.selectedEdgeId || link.id === opts.hoveredEdgeId) return 2.8;
  if (opts.hasFocusContext && opts.activeEdgeSet.has(link.id)) return 2.1;
  return link.is_cross_popi ? 1.65 : 1.2;
}

/** No 3D, conexão inferida fica como linha (largura 0) para poder ser tracejada. */
export function larguraDaConexao3D(
  link: Pick<GraphEdge, "id" | "is_cross_popi" | "origin_kind">,
  opts: {
    selectedEdgeId: string | null;
    hoveredEdgeId: string | null;
    hasFocusContext: boolean;
    activeEdgeSet: Set<string>;
  }
): number {
  const ativa =
    link.id === opts.selectedEdgeId ||
    link.id === opts.hoveredEdgeId ||
    (opts.hasFocusContext && opts.activeEdgeSet.has(link.id));
  if (link.origin_kind === "inferred") {
    return 0;
  }
  if (ativa) return 1.6;
  return link.is_cross_popi ? 1.15 : 0.85;
}

export function corDoNo3D(
  node: Pick<GraphNode, "id" | "entity_type">,
  opts: {
    hasFocusContext: boolean;
    activeNeighborSet: Set<string>;
  }
): string {
  const meta = ENTITY_TYPE_META[node.entity_type];
  const destacado = !opts.hasFocusContext || opts.activeNeighborSet.has(node.id);
  return destacado ? meta.color : hexWithAlpha(meta.color, 0.16);
}

export function deveMostrarRotulo3D(opts: {
  nodeCount: number;
  node: Pick<GraphNode, "id" | "entity_type" | "degree">;
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  isSearchMatch: boolean;
  hasFocusContext: boolean;
  isHighlighted: boolean;
  highlightedCount: number;
}): boolean {
  const {
    nodeCount,
    node,
    selectedNodeId,
    hoveredNodeId,
    isSearchMatch,
    hasFocusContext,
    isHighlighted,
    highlightedCount,
  } = opts;

  if (node.id === selectedNodeId || node.id === hoveredNodeId || isSearchMatch) {
    return true;
  }

  const grafoGrande = nodeCount >= LIMITE_NOS_ROTULO_3D;
  const principal =
    node.entity_type === "procedimento" ||
    node.degree >= (grafoGrande ? 10 : 5);

  if (hasFocusContext && isHighlighted) {
    if (!grafoGrande) return true;
    if (highlightedCount <= 24) return true;
    return principal;
  }

  if (grafoGrande) {
    return principal && (node.entity_type === "procedimento" || node.degree >= 14);
  }

  return principal;
}

export function rotuloCurto(nome: string, maxChars: number): string {
  if (nome.length <= maxChars) return nome;
  return `${nome.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function tipoEntidadeLabel(type: KnowledgeEntityType): string {
  return ENTITY_TYPE_META[type]?.label || type;
}
