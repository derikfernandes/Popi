import React, {
  Component,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { forceCollide } from "d3-force";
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
  Box,
} from "lucide-react";
import {
  ENTITY_TYPE_META,
  RELATION_TYPE_META,
  type CriterioMaisConectados,
  type GraphEdge,
  type GraphNode,
  type IntelligenceMetrics,
  type ProjectedSubgraph,
} from "../../types/intelligence";
import {
  CRITERIO_MAIS_CONECTADOS_PADRAO,
  camadaDeRotulo2D,
  deveMostrarRotuloGrafo2D,
  ehViewportCelularGrafo2D,
  entidadeRelevanteParaRotuloMedio2D,
  getNodeRadius,
  grauVisivelDoNo,
  grausNoRecorteVisivel,
  hexWithAlpha,
  idsDosHubsAlinhadosAoCriterio,
  margemViewportRotulo2D,
  metricasDoRecorteVisivel,
  navegadorTemWebGL,
  noEstaNoViewport2D,
  noOuVizinhoEstaSelecionado,
  posicionarRotulosSemSobrepor,
  prioridadeDoRotulo2D,
  rotuloCurto,
  rotuloDeHub,
  textoDoItemMaisConectado,
  tipoEntidadeLabel,
  valorDoSeloDeHub,
  viewportDeCantos2D,
  type CamadaRotulo2D,
  type PedidoRotulo,
  type RotuloPosicionado,
} from "../../utils/knowledgeGraphVisual";
import type { KnowledgeGraphCanvas3DHandle } from "./KnowledgeGraphCanvas3D";

interface CanvasNode extends GraphNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number;
  fy?: number;
  grauVisivel?: number;
}

interface CanvasLink extends Omit<GraphEdge, "source" | "target"> {
  source: string | NodeObject<CanvasNode>;
  target: string | NodeObject<CanvasNode>;
}

interface KnowledgeGraphCanvasProps {
  subgraph: ProjectedSubgraph;
  metrics: IntelligenceMetrics;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  /** Há destaque múltiplo ativo (ex.: elementos de um diagnóstico) sem nó ou conexão selecionada. */
  highlightActive?: boolean;
  leftCollapsed: boolean;
  headerCollapsed?: boolean;
  hiddenCount?: number;
  criterioMaisConectados?: CriterioMaisConectados;
  incluirProcedimentosNoRanking?: boolean;
  isFullscreen: boolean;
  isAnalyzing: boolean;
  onExpandLeftPanel: () => void;
  onToggleFullscreen: () => void;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onClearSelection: () => void;
  onResetLegendCategories: () => void;
  onAnalyzeEmptyState: () => void;
  onOpenScopeModal: () => void;
  focusRequestNodeId: string | null;
  onFocusHandled: () => void;
}

const KnowledgeGraphCanvas3D = lazy(() => import("./KnowledgeGraphCanvas3D"));

type GraphViewMode = "2d" | "3d";

class Graph3DErrorBoundary extends Component<
  { children: ReactNode; onFallback: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // A visualização 3D cai no fallback amigável; o modo 2D continua disponível.
  }

  render() {
    if (this.state.failed) {
      return (
        <Graph3DFallback
          title="Não foi possível abrir o grafo em 3D"
          detail="A visualização 3D falhou neste navegador. Você pode continuar no modo 2D, com os mesmos filtros e detalhes."
          onBack={this.props.onFallback}
        />
      );
    }
    return this.props.children;
  }
}

function Graph3DFallback({
  title,
  detail,
  onBack,
}: {
  title: string;
  detail: string;
  onBack: () => void;
}) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center p-6"
      data-testid="knowledge-graph-3d-fallback"
    >
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl shadow-sm p-6 text-center space-y-3">
        <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center mx-auto">
          <Box className="w-5 h-5" />
        </div>
        <h2 className="text-sm font-black text-slate-800">{title}</h2>
        <p className="text-xs text-slate-500 leading-relaxed">{detail}</p>
        <button
          type="button"
          onClick={onBack}
          data-testid="btn-graph-fallback-2d"
          className="inline-flex items-center justify-center bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
        >
          Continuar no modo 2D
        </button>
      </div>
    </div>
  );
}

function Graph3DLoading() {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center"
      data-testid="knowledge-graph-3d-loading"
    >
      <div className="bg-white/95 border border-slate-200 rounded-xl px-4 py-3 text-xs font-bold text-slate-600 shadow-sm">
        Carregando visualização 3D…
      </div>
    </div>
  );
}

function KnowledgeGraphCanvas({
  subgraph,
  metrics,
  selectedNodeId,
  selectedEdgeId,
  highlightActive = false,
  leftCollapsed,
  headerCollapsed = false,
  hiddenCount = 0,
  criterioMaisConectados = CRITERIO_MAIS_CONECTADOS_PADRAO,
  incluirProcedimentosNoRanking = false,
  isFullscreen,
  isAnalyzing,
  onExpandLeftPanel,
  onToggleFullscreen,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onResetLegendCategories,
  onAnalyzeEmptyState,
  onOpenScopeModal,
  focusRequestNodeId,
  onFocusHandled,
}: KnowledgeGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<ForceGraphMethods<NodeObject<CanvasNode>, LinkObject<CanvasNode, CanvasLink>> | undefined>(undefined);
  const graph3dRef = useRef<KnowledgeGraphCanvas3DHandle | null>(null);
  const coordsCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const hasInitialFittedRef = useRef(false);
  const fit2DAplicadoRef = useRef(false);
  const zoomEnquadradoRef = useRef<number | null>(null);
  const enquadramento2DProntoRef = useRef(false);
  const rotulos2DRef = useRef<Map<string, RotuloPosicionado>>(new Map());
  const camadaRotulo2DRef = useRef<CamadaRotulo2D>("longe");
  const medidaRotuloRef = useRef<CanvasRenderingContext2D | null>(null);

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 600,
  });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<GraphViewMode>("2d");
  const [webglDisponivel, setWebglDisponivel] = useState(true);
  const em3D = viewMode === "3d";

  const marcarEnquadramento2D = () => {
    window.setTimeout(() => {
      const zoom = fgRef.current?.zoom();
      if (typeof zoom === "number" && zoom > 0) {
        zoomEnquadradoRef.current = zoom;
        enquadramento2DProntoRef.current = true;
        camadaRotulo2DRef.current = "longe";
      }
    }, 520);
  };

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
    let reler2 = 0;
    const reler1 = window.requestAnimationFrame(() => {
      updateSize();
      reler2 = window.requestAnimationFrame(updateSize);
    });
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(reler1);
      window.cancelAnimationFrame(reler2);
    };
  }, [leftCollapsed, headerCollapsed, isFullscreen, viewMode]);

  useEffect(() => {
    setWebglDisponivel(navegadorTemWebGL());
  }, []);

  const grausVisiveis = useMemo(
    () => grausNoRecorteVisivel(subgraph.nodes, subgraph.edges),
    [subgraph.nodes, subgraph.edges]
  );
  const metricasDoRecorte = useMemo(
    () => metricasDoRecorteVisivel(subgraph.nodes, subgraph.edges),
    [subgraph.nodes, subgraph.edges]
  );
  const idsDosHubs = useMemo(
    () =>
      idsDosHubsAlinhadosAoCriterio(subgraph.nodes, subgraph.edges, {
        criterio: criterioMaisConectados,
        incluirProcedimentos: incluirProcedimentosNoRanking,
      }),
    [subgraph.nodes, subgraph.edges, criterioMaisConectados, incluirProcedimentosNoRanking]
  );

  const rotuloDoNo = useCallback(
    (node: NodeObject<CanvasNode>) => {
      const metricas = metricasDoRecorte.get(node.id);
      const texto = textoDoItemMaisConectado(
        {
          name: node.name,
          entity_type: node.entity_type,
          grau: metricas?.grau ?? grauVisivelDoNo(node, grausVisiveis),
          popis: metricas?.popis ?? 0,
          entidadesCompartilhadas: metricas?.entidadesCompartilhadas ?? 0,
        },
        criterioMaisConectados
      );
      const hub = idsDosHubs.has(node.id) ? " · hub" : "";
      return `<div style="padding:4px 6px;font:600 12px Inter,ui-sans-serif,system-ui,sans-serif;color:#0f172a">
        <div>${texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}${hub}</div>
        <div style="font-weight:500;color:#475569;margin-top:2px">${tipoEntidadeLabel(node.entity_type)}</div>
      </div>`;
    },
    [metricasDoRecorte, grausVisiveis, criterioMaisConectados, idsDosHubs]
  );

  // Configura forças estilo Obsidian quando o grafo monta ou muda densidade
  useEffect(() => {
    if (em3D) return;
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

    fg.d3Force(
      "collide",
      forceCollide<NodeObject<CanvasNode>>((node) =>
        getNodeRadius(node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis)) + 14
      ).iterations(2)
    );
  }, [subgraph.nodes.length, subgraph.edges.length, em3D, grausVisiveis]);

  const graphData = useMemo(() => {
    const nodes: NodeObject<CanvasNode>[] = subgraph.nodes.map((n, index) => {
      const grauVisivel = grauVisivelDoNo(n, grausVisiveis);
      const cached = coordsCacheRef.current.get(n.id);
      if (cached) {
        return { ...n, grauVisivel, x: cached.x, y: cached.y };
      }
      // Distribuição espiral determinística inicial para estabilização rápida e suave
      const angle = index * 2.39996;
      const radius = 26 * Math.sqrt(index + 1);
      return {
        ...n,
        grauVisivel,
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
  }, [subgraph.nodes, subgraph.edges, grausVisiveis]);

  const enquadrar2DInicial = useCallback(() => {
    if (fit2DAplicadoRef.current || !fgRef.current) return;
    fit2DAplicadoRef.current = true;
    fgRef.current.zoomToFit(450, 92);
    marcarEnquadramento2D();
  }, []);

  // Enquadra depois que o layout assenta, para o recorte não cortar nós nas bordas
  useEffect(() => {
    if (em3D) return;
    if (graphData.nodes.length > 0 && !hasInitialFittedRef.current) {
      hasInitialFittedRef.current = true;
      const timer = setTimeout(() => enquadrar2DInicial(), 2600);
      return () => {
        clearTimeout(timer);
        hasInitialFittedRef.current = false;
        fit2DAplicadoRef.current = false;
      };
    }
    if (graphData.nodes.length === 0) {
      hasInitialFittedRef.current = false;
      fit2DAplicadoRef.current = false;
      enquadramento2DProntoRef.current = false;
      zoomEnquadradoRef.current = null;
      camadaRotulo2DRef.current = "longe";
    }
  }, [graphData.nodes.length, em3D, enquadrar2DInicial]);

  // Centraliza suavemente quando solicitado pelo buscador ou painel direito
  useEffect(() => {
    if (em3D) return;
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
  }, [focusRequestNodeId, graphData.nodes, onFocusHandled, em3D]);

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

  const handleEngineTick = useCallback(() => {
    for (const n of graphData.nodes) {
      if (typeof n.x === "number" && typeof n.y === "number") {
        coordsCacheRef.current.set(n.id, { x: n.x, y: n.y });
      }
    }
  }, [graphData.nodes]);

  const medirRotulo = (texto: string, fonte: string): number => {
    if (!medidaRotuloRef.current) {
      const canvas = document.createElement("canvas");
      medidaRotuloRef.current = canvas.getContext("2d");
    }
    const ctx = medidaRotuloRef.current;
    if (!ctx) return texto.length * 7;
    ctx.font = fonte;
    return ctx.measureText(texto).width;
  };

  const atualizarRotulos2D = useCallback(
    (globalScale: number) => {
      const pedidos: PedidoRotulo[] = [];
      const celular = ehViewportCelularGrafo2D(size.width);
      const zoomAtual = fgRef.current?.zoom();
      const zoomEnquadrado = zoomEnquadradoRef.current;
      const camada =
        enquadramento2DProntoRef.current &&
        typeof zoomAtual === "number" &&
        zoomEnquadrado != null
          ? camadaDeRotulo2D(zoomAtual, zoomEnquadrado, {
              celular,
              camadaAnterior: camadaRotulo2DRef.current,
            })
          : "longe";
      camadaRotulo2DRef.current = camada;

      const margemPx = margemViewportRotulo2D(celular);
      const cantoA = fgRef.current?.screen2GraphCoords(-margemPx, -margemPx);
      const cantoB = fgRef.current?.screen2GraphCoords(
        size.width + margemPx,
        size.height + margemPx
      );
      const viewport =
        cantoA && cantoB ? viewportDeCantos2D(cantoA, cantoB) : null;

      const obstaculos: Array<{ x: number; y: number; w: number; h: number }> = [];
      for (const node of graphData.nodes) {
        if (typeof node.x !== "number" || typeof node.y !== "number") continue;
        const grau = node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis);
        const raio = getNodeRadius(grau);
        const noViewport =
          !viewport || noEstaNoViewport2D(node.x, node.y, raio, viewport);
        const interacao = node.id === selectedNodeId || node.id === hoveredNodeId;
        if (!noViewport && !interacao) continue;
        obstaculos.push({ x: node.x - raio, y: node.y - raio, w: raio * 2, h: raio * 2 });

        const metricas = metricasDoRecorte.get(node.id);
        const popis = metricas?.popis ?? 0;
        const grauRotulo = metricas?.grau ?? grau;
        const ehHub = idsDosHubs.has(node.id);
        const isSelected = node.id === selectedNodeId;
        const isHovered = node.id === hoveredNodeId;
        const isSearchMatch = subgraph.searchMatchedNodeIds.has(node.id);
        const vizinhoSelecionado = noOuVizinhoEstaSelecionado(node.id, {
          selectedNodeId,
          selectedEdgeId,
          edges: subgraph.edges,
        });
        const showLabel = deveMostrarRotuloGrafo2D({
          ehHub,
          isSelected,
          isHovered,
          isSearchMatch,
          noOuVizinhoSelecionado: vizinhoSelecionado,
          camada,
          relevante: entidadeRelevanteParaRotuloMedio2D({ popis, grau: grauRotulo }),
        });
        if (!showLabel) continue;
        const maxChars = isSelected || isHovered ? 44 : ehHub ? 32 : 28;
        const label = ehHub ? rotuloDeHub(node.name, maxChars) : rotuloCurto(node.name, maxChars);
        const fontSize = Math.max(
          (ehHub ? 10.6 : 9.5) / globalScale,
          Math.min((ehHub ? 14.2 : 13) / globalScale, (ehHub ? 12.6 : 11.5) / Math.pow(globalScale, 0.78))
        );
        const fonte = `${isSelected || ehHub ? 700 : 600} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
        const largura = medirRotulo(label, fonte) + 10 / globalScale;
        pedidos.push({
          id: node.id,
          x: node.x,
          y: node.y,
          raio,
          largura,
          altura: fontSize + 5 / globalScale,
          prioridade: prioridadeDoRotulo2D({
            isSelected,
            isHovered,
            isSearchMatch,
            noOuVizinhoSelecionado: vizinhoSelecionado,
            ehHub,
            popis,
            grau: grauRotulo,
          }),
          obrigatorio: isSelected || isHovered,
        });
      }
      rotulos2DRef.current = posicionarRotulosSemSobrepor(
        pedidos,
        4 / Math.max(0.6, globalScale),
        obstaculos
      );
    },
    [
      graphData.nodes,
      grausVisiveis,
      idsDosHubs,
      metricasDoRecorte,
      selectedNodeId,
      selectedEdgeId,
      hoveredNodeId,
      subgraph.searchMatchedNodeIds,
      subgraph.edges,
      size.width,
      size.height,
    ]
  );

  const drawBackgroundGrid = useCallback(
    (ctx: CanvasRenderingContext2D, globalScale: number) => {
      atualizarRotulos2D(globalScale);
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
    [atualizarRotulos2D]
  );

  const paintNode = useCallback(
    (node: NodeObject<CanvasNode>, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      const grau = node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis);
      const r = getNodeRadius(grau);
      const meta = ENTITY_TYPE_META[node.entity_type];
      const isSelected = node.id === selectedNodeId;
      const isHovered = node.id === hoveredNodeId;
      const isSearchMatch = subgraph.searchMatchedNodeIds.has(node.id);
      const isHighlighted = !hasFocusContext || activeNeighborSet.has(node.id);
      const ehHub = idsDosHubs.has(node.id);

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

      if (ehHub) {
        ctx.beginPath();
        ctx.arc(x, y, r + 2.6, 0, 2 * Math.PI);
        ctx.strokeStyle = hexWithAlpha(meta.color, 0.5);
        ctx.lineWidth = 1.7 / Math.max(0.65, globalScale);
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

      const seloHub = valorDoSeloDeHub(metricasDoRecorte.get(node.id), criterioMaisConectados);
      if (ehHub && seloHub > 0) {
        const texto = String(seloHub);
        const badgeR = Math.max(5.4, 6.2 / Math.max(0.75, Math.sqrt(globalScale)));
        const bx = x + r * 0.72;
        const by = y - r * 0.72;
        ctx.beginPath();
        ctx.arc(bx, by, badgeR, 0, 2 * Math.PI);
        ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
        ctx.fill();
        ctx.lineWidth = 1.1 / Math.max(0.7, globalScale);
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.font = `700 ${Math.max(7.4, badgeR * 1.15)}px Inter, ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#ffffff";
        ctx.fillText(texto, bx, by + 0.3);
      }

      const colocado = rotulos2DRef.current.get(node.id);
      if (colocado || isSelected || isHovered) {
        const maxChars = isSelected || isHovered ? 44 : ehHub ? 32 : 28;
        const label = ehHub ? rotuloDeHub(node.name, maxChars) : rotuloCurto(node.name, maxChars);
        const fontSize = Math.max(
          (ehHub ? 10.6 : 9.5) / globalScale,
          Math.min((ehHub ? 14.2 : 13) / globalScale, (ehHub ? 12.6 : 11.5) / Math.pow(globalScale, 0.78))
        );
        ctx.font = `${isSelected || ehHub ? 700 : 600} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";

        const labelX = colocado ? colocado.caixa.x + colocado.caixa.w / 2 : x;
        const labelY = colocado ? colocado.caixa.y : y + r + 3.5 / Math.max(0.7, globalScale);
        const comFundo = ehHub || isSelected || isHovered || isSearchMatch;

        if (comFundo) {
          const textWidth = ctx.measureText(label).width;
          const padX = 5 / globalScale;
          const padY = 2.5 / globalScale;
          ctx.fillStyle = ehHub && !isSelected && !isHovered
            ? "rgba(255, 255, 255, 0.78)"
            : "rgba(255, 255, 255, 0.94)";
          ctx.strokeStyle = isSelected ? meta.color : "rgba(203, 213, 225, 0.75)";
          ctx.lineWidth = 1 / globalScale;
          ctx.beginPath();
          ctx.roundRect(
            labelX - textWidth / 2 - padX,
            labelY - padY,
            textWidth + padX * 2,
            fontSize + padY * 2,
            4 / globalScale
          );
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.lineJoin = "round";
          ctx.lineWidth = Math.max(2.4 / globalScale, 3.1 / Math.max(0.7, globalScale));
          ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
          ctx.strokeText(label, labelX, labelY);
        }

        ctx.fillStyle = isSelected ? "#0f172a" : "#1e293b";
        ctx.fillText(label, labelX, labelY);
      }

      ctx.restore();
    },
    [
      selectedNodeId,
      selectedEdgeId,
      hoveredNodeId,
      hasFocusContext,
      activeNeighborSet,
      subgraph.searchMatchedNodeIds,
      subgraph.edges,
      grausVisiveis,
      idsDosHubs,
      metricasDoRecorte,
      criterioMaisConectados,
    ]
  );

  const paintNodePointerArea = useCallback(
    (node: NodeObject<CanvasNode>, color: string, ctx: CanvasRenderingContext2D) => {
      const grau = node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis);
      const r = getNodeRadius(grau) + 5;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x ?? 0, node.y ?? 0, r, 0, 2 * Math.PI);
      ctx.fill();
    },
    [grausVisiveis]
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
    if (em3D) {
      graph3dRef.current?.zoomIn();
      return;
    }
    if (!fgRef.current) return;
    fgRef.current.zoom(Math.min(6, fgRef.current.zoom() * 1.3), 260);
  };

  const handleZoomOut = () => {
    if (em3D) {
      graph3dRef.current?.zoomOut();
      return;
    }
    if (!fgRef.current) return;
    fgRef.current.zoom(Math.max(0.2, fgRef.current.zoom() / 1.3), 260);
  };

  const handleZoomToFit = () => {
    if (em3D) {
      graph3dRef.current?.zoomToFit();
      return;
    }
    fgRef.current?.zoomToFit(400, 88);
    marcarEnquadramento2D();
  };

  const handleReheat = () => {
    if (em3D) {
      graph3dRef.current?.reheat();
      return;
    }
    fgRef.current?.d3ReheatSimulation();
  };

  const ativarModo2D = () => {
    setViewMode("2d");
    setHoveredNodeId(null);
    setHoveredEdgeId(null);
  };

  const ativarModo3D = () => {
    if (!navegadorTemWebGL()) {
      setWebglDisponivel(false);
      setViewMode("3d");
      return;
    }
    setWebglDisponivel(true);
    setViewMode("3d");
    setHoveredNodeId(null);
    setHoveredEdgeId(null);
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-w-0 h-full w-full bg-slate-50 overflow-hidden select-none"
      data-testid="knowledge-graph-canvas"
    >
      {/* Botão para reabrir painel esquerdo quando recolhido */}
      {leftCollapsed && (
        <button
          type="button"
          onClick={onExpandLeftPanel}
          className={`absolute ${headerCollapsed ? "top-10" : "top-3"} left-3 z-20 inline-flex items-center gap-1.5 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl px-3 py-2 text-xs font-bold text-slate-700 hover:bg-white transition cursor-pointer`}
        >
          <PanelLeftOpen className="w-4 h-4 text-blue-600" />
          <span>Filtros</span>
          {hiddenCount > 0 && (
            <span
              data-testid="grafo-indicador-ocultas"
              className="ml-0.5 bg-slate-100 text-slate-600 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full"
            >
              {hiddenCount} oculta{hiddenCount === 1 ? "" : "s"}
            </span>
          )}
        </button>
      )}
      {!leftCollapsed && hiddenCount > 0 && (
        <div
          data-testid="grafo-indicador-ocultas"
          className={`absolute ${headerCollapsed ? "top-10" : "top-3"} left-3 z-20 inline-flex items-center gap-1.5 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-slate-600`}
        >
          {hiddenCount} entidade{hiddenCount === 1 ? "" : "s"} oculta{hiddenCount === 1 ? "" : "s"}
        </div>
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
              Ajuste os critérios de pesquisa, confiança, categorias ou entidades ocultas no painel lateral para visualizar os elementos do grafo.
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
      ) : em3D ? (
        !webglDisponivel ? (
          <Graph3DFallback
            title="Este navegador não consegue mostrar o grafo em 3D"
            detail="O modo 3D precisa de WebGL. Ative a aceleração gráfica ou continue no modo 2D, que mantém filtros, seleção e detalhes."
            onBack={ativarModo2D}
          />
        ) : (
          <Graph3DErrorBoundary onFallback={ativarModo2D}>
            <Suspense fallback={<Graph3DLoading />}>
              <KnowledgeGraphCanvas3D
                ref={graph3dRef}
                subgraph={subgraph}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdgeId}
                highlightActive={highlightActive}
                width={size.width}
                height={size.height}
                onSelectNode={onSelectNode}
                onSelectEdge={onSelectEdge}
                onClearSelection={onClearSelection}
                criterioMaisConectados={criterioMaisConectados}
                incluirProcedimentosNoRanking={incluirProcedimentosNoRanking}
                focusRequestNodeId={focusRequestNodeId}
                onFocusHandled={onFocusHandled}
              />
            </Suspense>
          </Graph3DErrorBoundary>
        )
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
          nodeLabel={rotuloDoNo}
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
          onEngineStop={() => enquadrar2DInicial()}
        />
      )}

      {/* Controles flutuantes de câmera e tela cheia */}
      {metrics.analyzedProceduresCount > 0 && (
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl p-1">
          <div
            className="flex items-center rounded-lg bg-slate-100 p-0.5 mr-0.5"
            role="group"
            aria-label="Modo de visualização do grafo"
            data-testid="graph-view-mode-toggle"
          >
            <button
              type="button"
              onClick={ativarModo2D}
              title="Ver o grafo em 2D"
              data-testid="btn-graph-mode-2d"
              aria-pressed={!em3D}
              className={`px-2.5 py-1.5 rounded-md text-[11px] font-black tracking-wide transition cursor-pointer ${
                !em3D
                  ? "bg-white text-blue-700 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              2D
            </button>
            <button
              type="button"
              onClick={ativarModo3D}
              title="Ver o grafo em 3D"
              data-testid="btn-graph-mode-3d"
              aria-pressed={em3D}
              className={`px-2.5 py-1.5 rounded-md text-[11px] font-black tracking-wide transition cursor-pointer ${
                em3D
                  ? "bg-white text-blue-700 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              3D
            </button>
          </div>
          <div className="w-px h-5 bg-slate-200 mx-0.5" />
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
    </div>
  );
}

export default memo(KnowledgeGraphCanvas);
