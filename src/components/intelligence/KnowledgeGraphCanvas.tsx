import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ForceGraph2D, {
  type ForceGraphMethods,
  type LinkObject,
  type NodeObject,
} from "react-force-graph-2d";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  LocateFixed,
  RefreshCw,
  PanelLeftOpen,
  Sparkles,
  Network,
  Eye,
} from "lucide-react";
import {
  ENTITY_TYPE_META,
  KNOWLEDGE_ENTITY_TYPES,
  RELATION_TYPE_META,
  type GraphEdge,
  type GraphNode,
  type IntelligenceMetrics,
  type KnowledgeEntityType,
  type ProjectedSubgraph,
} from "../../types/intelligence";
import { ENTITY_TYPE_SHORT_LABEL } from "../../constants/entityTypeDefinitions";
import { useCatalogo } from "../../contexts/CatalogoContext";
import EntityTypeHelp from "./EntityTypeHelp";

interface CanvasNode extends GraphNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number;
  fy?: number;
}

interface CanvasLink extends Omit<GraphEdge, "source" | "target"> {
  source: string | NodeObject<CanvasNode>;
  target: string | NodeObject<CanvasNode>;
}

interface KnowledgeGraphCanvasProps {
  allNodes: GraphNode[];
  subgraph: ProjectedSubgraph;
  metrics: IntelligenceMetrics;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  /** Há destaque múltiplo ativo (ex.: elementos de um diagnóstico) sem nó ou conexão selecionada. */
  highlightActive?: boolean;
  activeEntityTypes: Set<KnowledgeEntityType>;
  leftCollapsed: boolean;
  isFullscreen: boolean;
  isAnalyzing: boolean;
  onExpandLeftPanel: () => void;
  onToggleFullscreen: () => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onClearSelection: () => void;
  onToggleLegendCategory: (type: KnowledgeEntityType, solo?: boolean) => void;
  onResetLegendCategories: () => void;
  onAnalyzeEmptyState: () => void;
  onOpenScopeModal: () => void;
  focusRequestNodeId: string | null;
  onFocusHandled: () => void;
}

function getNodeRadius(node: GraphNode): number {
  const base = node.entity_type === "procedimento" ? 7.5 : 5.2;
  const growth = Math.log(1 + Math.max(1, node.degree)) * 2.45;
  return Math.min(20, base + growth);
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(71, 85, 105, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function KnowledgeGraphCanvas({
  allNodes,
  subgraph,
  metrics,
  selectedNodeId,
  selectedEdgeId,
  highlightActive = false,
  activeEntityTypes,
  leftCollapsed,
  isFullscreen,
  isAnalyzing,
  onExpandLeftPanel,
  onToggleFullscreen,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onToggleLegendCategory,
  onResetLegendCategories,
  onAnalyzeEmptyState,
  onOpenScopeModal,
  focusRequestNodeId,
  onFocusHandled,
}: KnowledgeGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<ForceGraphMethods<NodeObject<CanvasNode>, LinkObject<CanvasNode, CanvasLink>> | undefined>(undefined);
  const coordsCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const hasInitialFittedRef = useRef(false);

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 600,
  });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [legendExpanded, setLegendExpanded] = useState(true);
  const { pendentes: pendentesNoCatalogo } = useCatalogo();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [leftCollapsed, isFullscreen]);

  // Configura forças estilo Obsidian quando o grafo monta ou muda densidade
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;

    const chargeForce = fg.d3Force("charge");
    if (chargeForce && typeof chargeForce.strength === "function") {
      chargeForce.strength(-210);
      if (typeof chargeForce.distanceMax === "function") {
        chargeForce.distanceMax(520);
      }
    }

    const linkForce = fg.d3Force("link");
    if (linkForce && typeof linkForce.distance === "function") {
      linkForce.distance((link: LinkObject<CanvasNode, CanvasLink>) =>
        link.is_cross_popi ? 115 : 76
      );
    }
  }, [subgraph.nodes.length, subgraph.edges.length]);

  const graphData = useMemo(() => {
    const nodes: NodeObject<CanvasNode>[] = subgraph.nodes.map((n, index) => {
      const cached = coordsCacheRef.current.get(n.id);
      if (cached) {
        return { ...n, x: cached.x, y: cached.y };
      }
      // Distribuição espiral determinística inicial para estabilização rápida e suave
      const angle = index * 2.39996;
      const radius = 26 * Math.sqrt(index + 1);
      return {
        ...n,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      };
    });

    const links: LinkObject<CanvasNode, CanvasLink>[] = subgraph.edges.map((e) => ({
      ...e,
      source: e.source,
      target: e.target,
    }));

    return { nodes, links };
  }, [subgraph.nodes, subgraph.edges]);

  // Enquadra automaticamente na primeira carga com nós reais
  useEffect(() => {
    if (graphData.nodes.length > 0 && !hasInitialFittedRef.current) {
      hasInitialFittedRef.current = true;
      const timer = setTimeout(() => {
        fgRef.current?.zoomToFit(450, 68);
      }, 280);
      return () => clearTimeout(timer);
    }
    if (graphData.nodes.length === 0) {
      hasInitialFittedRef.current = false;
    }
  }, [graphData.nodes.length]);

  // Centraliza suavemente quando solicitado pelo buscador ou painel direito
  useEffect(() => {
    if (!focusRequestNodeId) return;
    const targetNode = graphData.nodes.find((n) => n.id === focusRequestNodeId);
    if (targetNode && fgRef.current && targetNode.x !== undefined && targetNode.y !== undefined) {
      fgRef.current.centerAt(targetNode.x, targetNode.y, 450);
      const currentZoom = fgRef.current.zoom();
      if (currentZoom < 1.35) {
        fgRef.current.zoom(1.55, 450);
      }
    }
    onFocusHandled();
  }, [focusRequestNodeId, graphData.nodes, onFocusHandled]);

  const hasFocusContext = Boolean(
    selectedNodeId || selectedEdgeId || highlightActive || hoveredNodeId || hoveredEdgeId
  );

  const activeNeighborSet = useMemo(() => {
    if (selectedNodeId || selectedEdgeId || highlightActive) {
      return subgraph.highlightedNodeIds;
    }
    if (hoveredNodeId) {
      const s = new Set<string>([hoveredNodeId]);
      for (const e of subgraph.edges) {
        if (e.source === hoveredNodeId) s.add(e.target);
        if (e.target === hoveredNodeId) s.add(e.source);
      }
      return s;
    }
    if (hoveredEdgeId) {
      const edge = subgraph.edges.find((e) => e.id === hoveredEdgeId);
      if (edge) return new Set<string>([edge.source, edge.target]);
    }
    return new Set<string>();
  }, [
    selectedNodeId,
    selectedEdgeId,
    highlightActive,
    hoveredNodeId,
    hoveredEdgeId,
    subgraph.highlightedNodeIds,
    subgraph.edges,
  ]);

  const activeEdgeSet = useMemo(() => {
    if (selectedNodeId || selectedEdgeId || highlightActive) {
      return subgraph.highlightedEdgeIds;
    }
    if (hoveredNodeId) {
      const s = new Set<string>();
      for (const e of subgraph.edges) {
        if (e.source === hoveredNodeId || e.target === hoveredNodeId) {
          s.add(e.id);
        }
      }
      return s;
    }
    if (hoveredEdgeId) {
      return new Set<string>([hoveredEdgeId]);
    }
    return new Set<string>();
  }, [
    selectedNodeId,
    selectedEdgeId,
    highlightActive,
    hoveredNodeId,
    hoveredEdgeId,
    subgraph.highlightedEdgeIds,
    subgraph.edges,
  ]);

  const presentCategories = useMemo(() => {
    const counts = new Map<KnowledgeEntityType, number>();
    for (const n of allNodes) {
      counts.set(n.entity_type, (counts.get(n.entity_type) || 0) + 1);
    }
    return KNOWLEDGE_ENTITY_TYPES.filter((t) => (counts.get(t) || 0) > 0);
  }, [allNodes]);

  const handleEngineTick = useCallback(() => {
    for (const n of graphData.nodes) {
      if (typeof n.x === "number" && typeof n.y === "number") {
        coordsCacheRef.current.set(n.id, { x: n.x, y: n.y });
      }
    }
  }, [graphData.nodes]);

  const drawBackgroundGrid = useCallback(
    (ctx: CanvasRenderingContext2D, globalScale: number) => {
      if (globalScale < 0.38) return;
      const step = globalScale < 0.8 ? 56 : 32;
      const canvas = ctx.canvas;
      const topLeft = fgRef.current?.screen2GraphCoords(0, 0) || { x: -600, y: -400 };
      const bottomRight = fgRef.current?.screen2GraphCoords(
        canvas.width / (window.devicePixelRatio || 1),
        canvas.height / (window.devicePixelRatio || 1)
      ) || { x: 600, y: 400 };

      const startX = Math.floor(topLeft.x / step) * step;
      const endX = Math.ceil(bottomRight.x / step) * step;
      const startY = Math.floor(topLeft.y / step) * step;
      const endY = Math.ceil(bottomRight.y / step) * step;

      ctx.save();
      ctx.fillStyle = "rgba(148, 163, 184, 0.24)";
      const dotSize = Math.max(0.75, 1.15 / globalScale);

      for (let x = startX; x <= endX; x += step) {
        for (let y = startY; y <= endY; y += step) {
          ctx.fillRect(x, y, dotSize, dotSize);
        }
      }
      ctx.restore();
    },
    []
  );

  const paintNode = useCallback(
    (node: NodeObject<CanvasNode>, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      const r = getNodeRadius(node);
      const meta = ENTITY_TYPE_META[node.entity_type];
      const isSelected = node.id === selectedNodeId;
      const isHovered = node.id === hoveredNodeId;
      const isSearchMatch = subgraph.searchMatchedNodeIds.has(node.id);
      const isHighlighted = !hasFocusContext || activeNeighborSet.has(node.id);

      ctx.save();
      ctx.globalAlpha = isHighlighted ? 1 : 0.16;

      // Halo externo para elemento selecionado, buscado ou compartilhado entre múltiplos POPIs
      if (isSelected || isHovered || isSearchMatch) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5.5 / Math.max(0.7, Math.sqrt(globalScale)), 0, 2 * Math.PI);
        ctx.fillStyle = isSelected
          ? hexWithAlpha(meta.color, 0.24)
          : hexWithAlpha(meta.color, 0.15);
        ctx.fill();
      } else if (node.shared_across_popis && node.entity_type !== "procedimento") {
        ctx.beginPath();
        ctx.arc(x, y, r + 2.8, 0, 2 * Math.PI);
        ctx.strokeStyle = hexWithAlpha(meta.color, 0.35);
        ctx.lineWidth = 1.2 / Math.max(0.6, globalScale);
        ctx.stroke();
      }

      // Corpo principal do nó
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fillStyle = meta.color;
      ctx.fill();

      // Anel branco interno distinguindo procedimentos (POPIs) de entidades atômicas
      ctx.lineWidth = (isSelected ? 2.4 : 1.5) / Math.max(0.65, globalScale);
      ctx.strokeStyle = isSelected ? "#0f172a" : "#ffffff";
      ctx.stroke();

      if (node.entity_type === "procedimento") {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2.2, r * 0.42), 0, 2 * Math.PI);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }

      // Indicador âmbar quando equivalência semântica sugere revisão humana
      if (node.needs_human_review) {
        ctx.beginPath();
        ctx.arc(x + r * 0.72, y - r * 0.72, 2.8, 0, 2 * Math.PI);
        ctx.fillStyle = "#f59e0b";
        ctx.fill();
        ctx.lineWidth = 1 / Math.max(0.7, globalScale);
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      }

      // Level of Detail (LOD) para rótulos sem poluição visual
      const showLabel =
        isSelected ||
        isHovered ||
        isSearchMatch ||
        (hasFocusContext && isHighlighted && globalScale >= 0.65) ||
        node.entity_type === "procedimento" ||
        node.degree >= 4 ||
        globalScale >= 1.12;

      if (showLabel) {
        const maxChars = isSelected || isHovered ? 44 : 28;
        const label =
          node.name.length > maxChars
            ? `${node.name.slice(0, maxChars - 1)}…`
            : node.name;
        const fontSize = Math.max(
          9.5 / globalScale,
          Math.min(13 / globalScale, 11.5 / Math.pow(globalScale, 0.78))
        );
        ctx.font = `${isSelected || node.entity_type === "procedimento" ? 700 : 600} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";

        const labelY = y + r + 3.5 / Math.max(0.7, globalScale);

        if (isSelected || isHovered || isSearchMatch) {
          const textWidth = ctx.measureText(label).width;
          const padX = 5 / globalScale;
          const padY = 2.5 / globalScale;
          ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
          ctx.strokeStyle = isSelected ? meta.color : "rgba(203, 213, 225, 0.9)";
          ctx.lineWidth = 1 / globalScale;
          ctx.beginPath();
          ctx.roundRect(
            x - textWidth / 2 - padX,
            labelY - padY,
            textWidth + padX * 2,
            fontSize + padY * 2,
            4 / globalScale
          );
          ctx.fill();
          ctx.stroke();
        }

        ctx.fillStyle = isSelected ? "#0f172a" : "#1e293b";
        ctx.fillText(label, x, labelY);
      }

      ctx.restore();
    },
    [
      selectedNodeId,
      hoveredNodeId,
      hasFocusContext,
      activeNeighborSet,
      subgraph.searchMatchedNodeIds,
    ]
  );

  const paintNodePointerArea = useCallback(
    (node: NodeObject<CanvasNode>, color: string, ctx: CanvasRenderingContext2D) => {
      const r = getNodeRadius(node) + 5;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x ?? 0, node.y ?? 0, r, 0, 2 * Math.PI);
      ctx.fill();
    },
    []
  );

  const getLinkColor = useCallback(
    (link: LinkObject<CanvasNode, CanvasLink>) => {
      const isSelected = link.id === selectedEdgeId;
      const isHovered = link.id === hoveredEdgeId;
      const isHighlighted = !hasFocusContext || activeEdgeSet.has(link.id);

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
    },
    [selectedEdgeId, hoveredEdgeId, hasFocusContext, activeEdgeSet]
  );

  const getLinkWidth = useCallback(
    (link: LinkObject<CanvasNode, CanvasLink>) => {
      if (link.id === selectedEdgeId || link.id === hoveredEdgeId) return 2.8;
      if (hasFocusContext && activeEdgeSet.has(link.id)) return 2.1;
      return link.is_cross_popi ? 1.65 : 1.2;
    },
    [selectedEdgeId, hoveredEdgeId, hasFocusContext, activeEdgeSet]
  );

  const getLinkDash = useCallback((link: LinkObject<CanvasNode, CanvasLink>) => {
    // Diferenciação visual clara entre relações documentadas (contínua) e inferidas pela IA (tracejada)
    if (link.origin_kind === "inferred") {
      return [5, 4];
    }
    return null;
  }, []);

  const paintLinkLabel = useCallback(
    (
      link: LinkObject<CanvasNode, CanvasLink>,
      ctx: CanvasRenderingContext2D,
      globalScale: number
    ) => {
      const isSelected = link.id === selectedEdgeId;
      const isHovered = link.id === hoveredEdgeId;
      const showLabel =
        isSelected ||
        isHovered ||
        (hasFocusContext && activeEdgeSet.has(link.id) && globalScale >= 1.2);

      if (!showLabel) return;
      const src = link.source as NodeObject<CanvasNode>;
      const tgt = link.target as NodeObject<CanvasNode>;
      if (
        !src ||
        !tgt ||
        typeof src.x !== "number" ||
        typeof src.y !== "number" ||
        typeof tgt.x !== "number" ||
        typeof tgt.y !== "number"
      ) {
        return;
      }

      const midX = (src.x + tgt.x) / 2;
      const midY = (src.y + tgt.y) / 2;
      const text = RELATION_TYPE_META[link.relation_type]?.label || link.relation_type;
      const fontSize = Math.max(8.5 / globalScale, 9.5 / Math.pow(globalScale, 0.85));

      ctx.save();
      ctx.font = `700 ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
      const width = ctx.measureText(text).width;
      const padX = 4 / globalScale;
      const padY = 2 / globalScale;

      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.strokeStyle =
        link.origin_kind === "inferred"
          ? "rgba(99, 102, 241, 0.6)"
          : "rgba(148, 163, 184, 0.7)";
      ctx.lineWidth = 0.9 / globalScale;
      ctx.beginPath();
      ctx.roundRect(
        midX - width / 2 - padX,
        midY - fontSize / 2 - padY,
        width + padX * 2,
        fontSize + padY * 2,
        3.5 / globalScale
      );
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? "#1e3a8a" : "#334155";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, midX, midY);
      ctx.restore();
    },
    [selectedEdgeId, hoveredEdgeId, hasFocusContext, activeEdgeSet]
  );

  const handleZoomIn = () => {
    if (!fgRef.current) return;
    fgRef.current.zoom(Math.min(6, fgRef.current.zoom() * 1.3), 260);
  };

  const handleZoomOut = () => {
    if (!fgRef.current) return;
    fgRef.current.zoom(Math.max(0.2, fgRef.current.zoom() / 1.3), 260);
  };

  const handleZoomToFit = () => {
    fgRef.current?.zoomToFit(400, 64);
  };

  const handleReheat = () => {
    fgRef.current?.d3ReheatSimulation();
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 h-full bg-slate-50 overflow-hidden select-none"
      data-testid="knowledge-graph-canvas"
    >
      {/* Botão para reabrir painel esquerdo quando recolhido */}
      {leftCollapsed && (
        <button
          type="button"
          onClick={onExpandLeftPanel}
          className="absolute top-3 left-3 z-20 inline-flex items-center gap-1.5 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-white transition cursor-pointer"
        >
          <PanelLeftOpen className="w-4 h-4 text-blue-600" />
          <span>Filtros</span>
        </button>
      )}

      {/* Estado vazio real quando nenhum procedimento foi analisado ainda */}
      {metrics.analyzedProceduresCount === 0 ? (
        <div
          className="absolute inset-0 flex items-center justify-center p-6"
          data-testid="intelligence-empty-state"
        >
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <Network className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-black text-slate-800">
                Central de Inteligência Organizacional
              </h2>
              <p className="text-sm text-slate-500 leading-relaxed">
                {metrics.eligibleProceduresCount === 0
                  ? "Não há procedimentos disponíveis nas secretarias vinculadas ao seu perfil no momento."
                  : `Existem ${metrics.eligibleProceduresCount} procedimento(s) reais prontos para leitura semântica pela IA. Inicie a análise para construir o Grafo de Conhecimento Organizacional.`}
              </p>
            </div>

            {metrics.eligibleProceduresCount > 0 && (
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={onAnalyzeEmptyState}
                  data-testid="btn-empty-analyze-all"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-xs transition cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Analisar Procedimentos com IA</span>
                </button>
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={onOpenScopeModal}
                  data-testid="btn-empty-choose-popis"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold px-4 py-2.5 rounded-xl transition cursor-pointer"
                >
                  <span>Escolher Procedimentos</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ) : subgraph.nodes.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="max-w-md bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-3 shadow-xs">
            <p className="text-sm font-bold text-slate-800">
              Nenhuma entidade corresponde aos filtros atuais
            </p>
            <p className="text-xs text-slate-500">
              Ajuste os critérios de pesquisa, confiança ou categorias no painel lateral para visualizar os elementos do grafo.
            </p>
            <button
              type="button"
              onClick={onResetLegendCategories}
              className="inline-flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
            >
              Restaurar Categorias Visíveis
            </button>
          </div>
        </div>
      ) : (
        <ForceGraph2D
          ref={fgRef}
          width={size.width}
          height={size.height}
          graphData={graphData}
          backgroundColor="#f8fafc"
          minZoom={0.22}
          maxZoom={6}
          d3AlphaDecay={0.025}
          d3VelocityDecay={0.32}
          cooldownTicks={140}
          linkHoverPrecision={7}
          onEngineTick={handleEngineTick}
          onRenderFramePre={drawBackgroundGrid}
          nodeCanvasObject={paintNode}
          nodePointerAreaPaint={paintNodePointerArea}
          linkColor={getLinkColor}
          linkWidth={getLinkWidth}
          linkLineDash={getLinkDash}
          linkCurvature="curvature"
          linkDirectionalArrowLength={4.5}
          linkDirectionalArrowRelPos={0.92}
          linkDirectionalParticles={(link) =>
            link.id === selectedEdgeId ||
            (hasFocusContext && activeEdgeSet.has(link.id))
              ? 2
              : 0
          }
          linkDirectionalParticleWidth={2.4}
          linkDirectionalParticleSpeed={0.005}
          linkCanvasObjectMode={() => "after"}
          linkCanvasObject={paintLinkLabel}
          onNodeClick={(node) => onSelectNode(String(node.id))}
          onLinkClick={(link) => onSelectEdge(String(link.id))}
          onNodeHover={(node) => setHoveredNodeId(node ? String(node.id) : null)}
          onLinkHover={(link) => setHoveredEdgeId(link ? String(link.id) : null)}
          onBackgroundClick={() => onClearSelection()}
        />
      )}

      {/* Controles flutuantes de câmera e tela cheia */}
      {metrics.analyzedProceduresCount > 0 && (
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl p-1">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Aproximar (Zoom +)"
            data-testid="btn-graph-zoom-in"
            className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Afastar (Zoom −)"
            data-testid="btn-graph-zoom-out"
            className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleZoomToFit}
            title="Centralizar e enquadrar grafo"
            data-testid="btn-graph-fit"
            className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
          >
            <LocateFixed className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleReheat}
            title="Reorganizar distribuição física"
            className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <div className="w-px h-5 bg-slate-200 mx-0.5" />
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? "Sair da tela cheia (Esc)" : "Visualizar em tela cheia"}
            data-testid="btn-graph-fullscreen"
            className="p-2 rounded-lg text-slate-600 hover:text-blue-600 hover:bg-blue-50 transition cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      )}

      {/* Legenda interativa inferior */}
      {metrics.analyzedProceduresCount > 0 && presentCategories.length > 0 && (
        <div
          className="absolute bottom-3 left-3 right-3 pointer-events-none flex items-end justify-between gap-3 z-20"
          data-testid="intelligence-interactive-legend"
        >
          <div className="pointer-events-auto max-w-full bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl px-3 py-2 space-y-2">
            <div className="flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => setLegendExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-blue-600" />
                <span>
                  Legenda Interativa ({subgraph.nodes.length} nós · {subgraph.edges.length} conexões)
                </span>
              </button>

              <div className="hidden sm:flex items-center gap-3 text-[10px] font-semibold text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 h-0.5 bg-slate-500 inline-block rounded" />
                  Documentada
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 border-t-2 border-dashed border-indigo-500 inline-block" />
                  Inferida pela IA
                </span>
              </div>
            </div>

            {legendExpanded && (
              <div className="flex flex-wrap items-center gap-1.5">
                {presentCategories.map((cat) => {
                  const meta = ENTITY_TYPE_META[cat];
                  const active = activeEntityTypes.has(cat);
                  return (
                    <div key={cat} className="relative group">
                      <button
                        type="button"
                        data-testid={`legend-chip-${cat}`}
                        onClick={(e) => onToggleLegendCategory(cat, e.altKey || e.metaKey)}
                        aria-describedby={`legend-help-${cat}`}
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                          active
                            ? "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                            : "bg-white border-slate-100 text-slate-400 opacity-55 hover:opacity-90"
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span>{ENTITY_TYPE_SHORT_LABEL[cat]}</span>
                        {(pendentesNoCatalogo[cat] || 0) > 0 && (
                          <span
                            className="text-[10px] font-bold text-amber-700"
                            data-testid={`legend-pendentes-${cat}`}
                          >
                            · {pendentesNoCatalogo[cat]} a validar
                          </span>
                        )}
                      </button>
                      <div
                        id={`legend-help-${cat}`}
                        role="tooltip"
                        data-testid={`legend-help-${cat}`}
                        className="hidden group-hover:block group-focus-within:block absolute bottom-full left-0 mb-2 w-72 max-w-[80vw] z-30 bg-white border border-slate-200 shadow-lg rounded-xl p-3 space-y-1.5"
                      >
                        <p className="text-[11px] font-black text-slate-900">{meta.label}</p>
                        <EntityTypeHelp type={cat} detailed />
                        <p className="text-[10px] text-slate-400">
                          Clique para mostrar ou esconder este tipo no grafo.
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(KnowledgeGraphCanvas);
