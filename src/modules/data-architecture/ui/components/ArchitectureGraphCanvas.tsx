/**
 * Canvas genérico de Knowledge Graph (estilo Obsidian) sobre react-force-graph-2d.
 * Desacoplado do POP Intelligence — recebe nós/arestas do Data Architecture.
 */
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
import { LocateFixed, Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import type {
  ArchitectureGraphEdge,
  ArchitectureGraphNode,
} from "../../core/model/relationships.types.js";

const KIND_COLORS: Record<string, string> = {
  domain: "#0f766e",
  collection: "#1d4ed8",
  subcollection: "#2563eb",
  ts_interface: "#7c3aed",
  ts_type: "#8b5cf6",
  api_route: "#c2410c",
  page: "#be123c",
  component: "#db2777",
  service: "#b45309",
  field: "#64748b",
};

interface CanvasNode extends ArchitectureGraphNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
}

interface CanvasLink extends Omit<ArchitectureGraphEdge, "source" | "target"> {
  source: string | NodeObject<CanvasNode>;
  target: string | NodeObject<CanvasNode>;
}

export interface ArchitectureGraphCanvasProps {
  nodes: ArchitectureGraphNode[];
  edges: ArchitectureGraphEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  focusNodeId?: string | null;
  hopDistances?: Map<string, number>;
  height?: number | string;
  /** `lr` = linhagem esquerda→direita; omitido = física Obsidian. */
  dagMode?: "lr" | "td" | null;
  dagLevelDistance?: number;
  footerHint?: string;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(71, 85, 105, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function nodeRadius(node: ArchitectureGraphNode): number {
  if (node.kind === "domain") return 10;
  if (node.kind === "collection") return 8;
  if (node.kind === "field") return 4.5;
  return 6.5;
}

function ArchitectureGraphCanvas({
  nodes,
  edges,
  selectedNodeId,
  selectedEdgeId,
  focusNodeId = null,
  hopDistances,
  height = 520,
  dagMode = null,
  dagLevelDistance = 120,
  footerHint,
  onSelectNode,
  onSelectEdge,
}: ArchitectureGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fgRef = useRef<
    ForceGraphMethods<NodeObject<CanvasNode>, LinkObject<CanvasNode, CanvasLink>> | undefined
  >(undefined);
  const coordsCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const hasFittedRef = useRef(false);
  const [size, setSize] = useState({ width: 800, height: 520 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [isFullscreen, height]);

  useEffect(() => {
    coordsCacheRef.current.clear();
    hasFittedRef.current = false;
  }, [dagMode]);

  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const charge = fg.d3Force("charge");
    if (charge && typeof charge.strength === "function") {
      charge.strength(dagMode ? -80 : -180);
      if (typeof charge.distanceMax === "function") charge.distanceMax(480);
    }
    const link = fg.d3Force("link");
    if (link && typeof link.distance === "function") {
      link.distance((l: LinkObject<CanvasNode, CanvasLink>) =>
        dagMode
          ? dagLevelDistance
          : l.relation_type === "CONTAINS" || l.relation_type === "BELONGS_TO"
            ? 70
            : 100
      );
    }
  }, [nodes.length, edges.length, dagMode, dagLevelDistance]);

  const graphData = useMemo(() => {
    const gNodes: NodeObject<CanvasNode>[] = nodes.map((n, index) => {
      const cached = coordsCacheRef.current.get(n.id);
      if (cached) return { ...n, x: cached.x, y: cached.y };
      const angle = index * 2.39996;
      const radius = 24 * Math.sqrt(index + 1);
      return { ...n, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
    });
    const links: LinkObject<CanvasNode, CanvasLink>[] = edges.map((e) => ({
      ...e,
      source: e.source,
      target: e.target,
    }));
    return { nodes: gNodes, links };
  }, [nodes, edges]);

  useEffect(() => {
    if (graphData.nodes.length > 0 && !hasFittedRef.current) {
      hasFittedRef.current = true;
      const t = setTimeout(() => fgRef.current?.zoomToFit(400, 60), 260);
      return () => clearTimeout(t);
    }
    if (graphData.nodes.length === 0) hasFittedRef.current = false;
  }, [graphData.nodes.length]);

  useEffect(() => {
    if (!focusNodeId) return;
    const target = graphData.nodes.find((n) => n.id === focusNodeId);
    if (target && fgRef.current && target.x != null && target.y != null) {
      fgRef.current.centerAt(target.x, target.y, 400);
      if ((fgRef.current.zoom() || 1) < 1.3) fgRef.current.zoom(1.5, 400);
    }
  }, [focusNodeId, graphData.nodes]);

  const neighborSet = useMemo(() => {
    const focus = selectedNodeId || hoveredNodeId;
    if (!focus) return null;
    const s = new Set<string>([focus]);
    for (const e of edges) {
      if (e.source === focus) s.add(e.target);
      if (e.target === focus) s.add(e.source);
    }
    return s;
  }, [selectedNodeId, hoveredNodeId, edges]);

  const handleTick = useCallback(() => {
    for (const n of graphData.nodes) {
      if (typeof n.x === "number" && typeof n.y === "number") {
        coordsCacheRef.current.set(n.id, { x: n.x, y: n.y });
      }
    }
  }, [graphData.nodes]);

  const paintNode = useCallback(
    (node: NodeObject<CanvasNode>, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const x = node.x ?? 0;
      const y = node.y ?? 0;
      const r = nodeRadius(node);
      const color = KIND_COLORS[node.kind] || "#475569";
      const isSelected = node.id === selectedNodeId;
      const isHovered = node.id === hoveredNodeId;
      const dimmed = neighborSet ? !neighborSet.has(node.id) : false;
      const hop = hopDistances?.get(node.id);

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.14 : 1;

      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = hexWithAlpha(color, 0.22);
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = (isSelected ? 2.2 : 1.4) / Math.max(0.6, globalScale);
      ctx.strokeStyle = isSelected ? "#0f172a" : "#ffffff";
      ctx.stroke();

      if (node.kind === "domain") {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2, r * 0.38), 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }

      const showLabel =
        isSelected ||
        isHovered ||
        node.kind === "domain" ||
        node.kind === "collection" ||
        globalScale >= 1.05 ||
        hop === 0;

      if (showLabel) {
        const maxChars = isSelected || isHovered ? 40 : 22;
        const label =
          node.label.length > maxChars ? `${node.label.slice(0, maxChars - 1)}…` : node.label;
        const fontSize = Math.max(9 / globalScale, Math.min(12.5 / globalScale, 11 / globalScale));
        ctx.font = `${isSelected ? 700 : 600} ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillStyle = isSelected ? "#0f172a" : "#1e293b";
        ctx.fillText(label, x, y + r + 3.5 / Math.max(0.7, globalScale));
      }
      ctx.restore();
    },
    [selectedNodeId, hoveredNodeId, neighborSet, hopDistances]
  );

  const paintLink = useCallback(
    (link: LinkObject<CanvasNode, CanvasLink>, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const src = link.source as NodeObject<CanvasNode>;
      const tgt = link.target as NodeObject<CanvasNode>;
      if (typeof src !== "object" || typeof tgt !== "object") return;
      const isSelected = link.id === selectedEdgeId;
      const related =
        !neighborSet ||
        neighborSet.has(typeof src.id === "string" ? src.id : "") ||
        neighborSet.has(typeof tgt.id === "string" ? tgt.id : "");

      ctx.save();
      ctx.globalAlpha = related ? (isSelected ? 1 : 0.7) : 0.08;
      ctx.beginPath();
      ctx.moveTo(src.x ?? 0, src.y ?? 0);
      ctx.lineTo(tgt.x ?? 0, tgt.y ?? 0);
      ctx.strokeStyle = isSelected ? "#0f172a" : link.dashed ? "#94a3b8" : "#64748b";
      ctx.lineWidth = (isSelected ? 2 : 1.1) / Math.max(0.6, globalScale);
      if (link.dashed) ctx.setLineDash([4 / globalScale, 3 / globalScale]);
      ctx.stroke();
      ctx.restore();
    },
    [selectedEdgeId, neighborSet]
  );

  const kindsPresent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of nodes) counts.set(n.kind, (counts.get(n.kind) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [nodes]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 ${
        isFullscreen ? "fixed inset-3 z-50 h-auto rounded-xl" : ""
      }`}
      style={{ height: isFullscreen ? "auto" : height }}
    >
      {nodes.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">
          Nenhum nó para exibir. Execute uma análise completa para popular relacionamentos.
        </div>
      ) : (
        <ForceGraph2D
          ref={fgRef}
          width={size.width}
          height={isFullscreen ? Math.max(size.height, window.innerHeight - 24) : size.height}
          graphData={graphData}
          nodeId="id"
          linkSource="source"
          linkTarget="target"
          backgroundColor="#f8fafc"
          cooldownTicks={dagMode ? 40 : 90}
          dagMode={dagMode || undefined}
          dagLevelDistance={dagMode ? dagLevelDistance : undefined}
          onEngineTick={handleTick}
          nodeCanvasObject={paintNode}
          linkCanvasObject={paintLink}
          onNodeClick={(node) => {
            onSelectEdge(null);
            onSelectNode(node.id);
          }}
          onLinkClick={(link) => {
            onSelectNode(null);
            onSelectEdge(link.id);
          }}
          onBackgroundClick={() => {
            onSelectNode(null);
            onSelectEdge(null);
          }}
          onNodeHover={(node) => setHoveredNodeId(node?.id ?? null)}
          linkDirectionalArrowLength={3.5}
          linkDirectionalArrowRelPos={1}
        />
      )}

      <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[70%]">
        {kindsPresent.map(([kind, count]) => (
          <span
            key={kind}
            className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-lg bg-white/90 border border-slate-200 text-slate-600"
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: KIND_COLORS[kind] || "#64748b" }}
            />
            {kind} · {count}
          </span>
        ))}
      </div>

      <div className="absolute top-3 right-3 flex items-center gap-1">
        <button
          type="button"
          className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
          onClick={() => fgRef.current?.zoom((fgRef.current.zoom() || 1) * 1.2, 200)}
          aria-label="Zoom in"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
          onClick={() => fgRef.current?.zoom((fgRef.current.zoom() || 1) / 1.2, 200)}
          aria-label="Zoom out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
          onClick={() => fgRef.current?.zoomToFit(400, 60)}
          aria-label="Enquadrar"
        >
          <LocateFixed className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
          onClick={() => setIsFullscreen((v) => !v)}
          aria-label="Tela cheia"
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      <div className="absolute bottom-3 left-3 text-[10px] font-semibold text-slate-500 bg-white/90 border border-slate-200 rounded-lg px-2 py-1">
        {footerHint ||
          (dagMode
            ? `Linhagem ${dagMode.toUpperCase()} · ${edges.length} arestas`
            : `Contínua = confirmada · Tracejada = inferida/potencial · ${edges.length} arestas`)}
      </div>
    </div>
  );
}

export default memo(ArchitectureGraphCanvas);
