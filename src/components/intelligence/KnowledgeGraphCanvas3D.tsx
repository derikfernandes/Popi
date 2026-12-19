import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import ForceGraph3D, {
  type ForceGraphMethods,
  type LinkObject,
  type NodeObject,
} from "react-force-graph-3d";
import {
  CanvasTexture,
  Group,
  Line,
  LineDashedMaterial,
  Mesh,
  MeshLambertMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  type Object3D,
} from "three";
import {
  RELATION_TYPE_META,
  type GraphEdge,
  type GraphNode,
  type ProjectedSubgraph,
} from "../../types/intelligence";
import {
  conjuntoArestasAtivas,
  conjuntoNosAtivos,
  corDaConexao,
  corDoNo3D,
  deveMostrarRotulo3D,
  getNodeRadius,
  getNodeVal3D,
  larguraDaConexao3D,
  rotuloCurto,
  temContextoDeFoco,
  tipoEntidadeLabel,
} from "../../utils/knowledgeGraphVisual";

interface CanvasNode extends GraphNode {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
}

interface CanvasLink extends Omit<GraphEdge, "source" | "target"> {
  source: string | NodeObject<CanvasNode>;
  target: string | NodeObject<CanvasNode>;
}

export interface KnowledgeGraphCanvas3DHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToFit: () => void;
  reheat: () => void;
}

interface KnowledgeGraphCanvas3DProps {
  subgraph: ProjectedSubgraph;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  highlightActive?: boolean;
  width: number;
  height: number;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onClearSelection: () => void;
  focusRequestNodeId: string | null;
  onFocusHandled: () => void;
}

interface GraphControlsLike {
  target?: { x: number; y: number; z: number };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function criarSpriteRotulo(texto: string, destaque: boolean): Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const fontSize = destaque ? 28 : 24;
  const paddingX = 12;
  const paddingY = 8;
  if (ctx) {
    ctx.font = `700 ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
  }
  const textWidth = ctx ? ctx.measureText(texto).width : texto.length * 12;
  canvas.width = Math.ceil(textWidth + paddingX * 2);
  canvas.height = Math.ceil(fontSize + paddingY * 2);
  if (ctx) {
    ctx.font = `700 ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.strokeStyle = destaque ? "rgba(15, 23, 42, 0.55)" : "rgba(148, 163, 184, 0.8)";
    ctx.lineWidth = 2;
    const r = 8;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(canvas.width, 0, canvas.width, canvas.height, r);
    ctx.arcTo(canvas.width, canvas.height, 0, canvas.height, r);
    ctx.arcTo(0, canvas.height, 0, 0, r);
    ctx.arcTo(0, 0, canvas.width, 0, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#0f172a";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(texto, canvas.width / 2, canvas.height / 2 + 1);
  }
  const texture = new CanvasTexture(canvas);
  texture.needsUpdate = true;
  const material = new SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new Sprite(material);
  const worldHeight = destaque ? 9.4 : 7.6;
  const aspect = canvas.width / Math.max(1, canvas.height);
  sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  sprite.center.set(0.5, 1);
  sprite.raycast = () => {};
  return sprite;
}

const KnowledgeGraphCanvas3D = forwardRef<
  KnowledgeGraphCanvas3DHandle,
  KnowledgeGraphCanvas3DProps
>(function KnowledgeGraphCanvas3D(
  {
    subgraph,
    selectedNodeId,
    selectedEdgeId,
    highlightActive = false,
    width,
    height,
    onSelectNode,
    onSelectEdge,
    onClearSelection,
    focusRequestNodeId,
    onFocusHandled,
  },
  ref
) {
  const fgRef = useRef<
    ForceGraphMethods<NodeObject<CanvasNode>, LinkObject<CanvasNode, CanvasLink>> | undefined
  >(undefined);
  const coordsCacheRef = useRef<Map<string, { x: number; y: number; z: number }>>(new Map());
  const hasInitialFittedRef = useRef(false);
  const lastFocusedNodeIdRef = useRef<string | null>(null);
  const dashMaterialCacheRef = useRef<Map<string, LineDashedMaterial>>(new Map());

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  const graphData = useMemo(() => {
    const nodes: NodeObject<CanvasNode>[] = subgraph.nodes.map((n, index) => {
      const cached = coordsCacheRef.current.get(n.id);
      if (cached) {
        return { ...n, x: cached.x, y: cached.y, z: cached.z };
      }
      const angle = index * 2.39996;
      const radius = 28 * Math.sqrt(index + 1);
      return {
        ...n,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        z: ((index % 9) - 4) * 10,
      };
    });

    const links: LinkObject<CanvasNode, CanvasLink>[] = subgraph.edges.map((e) => ({
      ...e,
      source: e.source,
      target: e.target,
    }));

    return { nodes, links };
  }, [subgraph.nodes, subgraph.edges]);

  const destaqueCtx = useMemo(
    () => ({
      selectedNodeId,
      selectedEdgeId,
      highlightActive,
      hoveredNodeId,
      hoveredEdgeId,
      highlightedNodeIds: subgraph.highlightedNodeIds,
      highlightedEdgeIds: subgraph.highlightedEdgeIds,
      edges: subgraph.edges,
    }),
    [
      selectedNodeId,
      selectedEdgeId,
      highlightActive,
      hoveredNodeId,
      hoveredEdgeId,
      subgraph.highlightedNodeIds,
      subgraph.highlightedEdgeIds,
      subgraph.edges,
    ]
  );

  const hasFocusContext = temContextoDeFoco(destaqueCtx);
  const activeNeighborSet = useMemo(() => conjuntoNosAtivos(destaqueCtx), [destaqueCtx]);
  const activeEdgeSet = useMemo(() => conjuntoArestasAtivas(destaqueCtx), [destaqueCtx]);

  const focusCameraOnNode = useCallback((nodeId: string, duration = 850) => {
    const fg = fgRef.current;
    if (!fg) return false;
    const node = graphData.nodes.find((n) => n.id === nodeId);
    if (!node || node.x === undefined || node.y === undefined) return false;
    const x = node.x;
    const y = node.y;
    const z = node.z ?? 0;
    const cam = fg.camera().position;
    let dx = cam.x - x;
    let dy = cam.y - y;
    let dz = cam.z - z;
    let dist = Math.hypot(dx, dy, dz);
    if (dist < 1) {
      dx = 0;
      dy = 0;
      dz = 1;
      dist = 1;
    }
    const desired = Math.max(70, getNodeRadius(node) * 9);
    const scale = desired / dist;
    fg.cameraPosition(
      { x: x + dx * scale, y: y + dy * scale, z: z + dz * scale },
      { x, y, z },
      duration
    );
    return true;
  }, [graphData.nodes]);

  const dollyCamera = useCallback((factor: number) => {
    const fg = fgRef.current;
    if (!fg) return;
    const cam = fg.camera().position;
    const controls = fg.controls() as GraphControlsLike;
    const target = controls.target ?? { x: 0, y: 0, z: 0 };
    fg.cameraPosition(
      {
        x: target.x + (cam.x - target.x) * factor,
        y: target.y + (cam.y - target.y) * factor,
        z: target.z + (cam.z - target.z) * factor,
      },
      { x: target.x, y: target.y, z: target.z },
      260
    );
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => dollyCamera(0.78),
      zoomOut: () => dollyCamera(1.28),
      zoomToFit: () => fgRef.current?.zoomToFit(420, 72),
      reheat: () => fgRef.current?.d3ReheatSimulation(),
    }),
    [dollyCamera]
  );

  useEffect(() => {
    let cancelled = false;
    let tries = 0;
    const applyForces = () => {
      if (cancelled) return;
      const fg = fgRef.current;
      if (!fg) {
        if (tries++ < 30) window.setTimeout(applyForces, 40);
        return;
      }

      const chargeForce = fg.d3Force("charge");
      if (chargeForce && typeof chargeForce.strength === "function") {
        chargeForce.strength(-160);
        if (typeof chargeForce.distanceMax === "function") {
          chargeForce.distanceMax(560);
        }
      }

      const linkForce = fg.d3Force("link");
      if (linkForce && typeof linkForce.distance === "function") {
        linkForce.distance((link: LinkObject<CanvasNode, CanvasLink>) =>
          link.is_cross_popi ? 92 : 64
        );
      }
    };
    applyForces();
    return () => {
      cancelled = true;
    };
  }, [subgraph.nodes.length, subgraph.edges.length]);

  useEffect(() => {
    if (graphData.nodes.length > 0 && !hasInitialFittedRef.current) {
      hasInitialFittedRef.current = true;
      const timer = setTimeout(() => {
        fgRef.current?.zoomToFit(480, 76);
      }, 360);
      return () => clearTimeout(timer);
    }
    if (graphData.nodes.length === 0) {
      hasInitialFittedRef.current = false;
    }
  }, [graphData.nodes.length]);

  useEffect(() => {
    if (!focusRequestNodeId) return;
    const tentar = () => focusCameraOnNode(focusRequestNodeId, 700);
    if (!tentar()) {
      const timer = window.setTimeout(tentar, 220);
      onFocusHandled();
      return () => window.clearTimeout(timer);
    }
    onFocusHandled();
  }, [focusRequestNodeId, focusCameraOnNode, onFocusHandled]);

  useEffect(() => {
    if (!selectedNodeId) {
      lastFocusedNodeIdRef.current = null;
      return;
    }
    if (lastFocusedNodeIdRef.current === selectedNodeId) return;
    const tentar = () => {
      if (focusCameraOnNode(selectedNodeId, 820)) {
        lastFocusedNodeIdRef.current = selectedNodeId;
        return true;
      }
      return false;
    };
    if (!tentar()) {
      const timer = window.setTimeout(tentar, 240);
      return () => window.clearTimeout(timer);
    }
  }, [selectedNodeId, focusCameraOnNode]);

  useEffect(() => {
    return () => {
      for (const mat of dashMaterialCacheRef.current.values()) mat.dispose();
      dashMaterialCacheRef.current.clear();
    };
  }, []);

  const handleEngineTick = useCallback(() => {
    for (const n of graphData.nodes) {
      if (typeof n.x === "number" && typeof n.y === "number") {
        coordsCacheRef.current.set(n.id, { x: n.x, y: n.y, z: n.z ?? 0 });
      }
    }
    const scene = fgRef.current?.scene();
    scene?.traverse((obj) => {
      if (obj instanceof Line && obj.material instanceof LineDashedMaterial) {
        obj.computeLineDistances();
      }
    });
  }, [graphData.nodes]);

  const nodeLabel = useCallback((node: NodeObject<CanvasNode>) => {
    const tipo = tipoEntidadeLabel(node.entity_type);
    return `<div style="padding:4px 6px;font:600 12px Inter,ui-sans-serif,system-ui,sans-serif;color:#0f172a">
      <div>${escapeHtml(node.name)}</div>
      <div style="font-weight:500;color:#475569;margin-top:2px">${escapeHtml(tipo)} · ${node.degree} ligações</div>
    </div>`;
  }, []);

  const linkLabel = useCallback((link: LinkObject<CanvasNode, CanvasLink>) => {
    const rel = RELATION_TYPE_META[link.relation_type]?.label || link.relation_type;
    const origem = link.origin_kind === "inferred" ? "Inferida pela IA" : "Documentada";
    return `<div style="padding:4px 6px;font:600 12px Inter,ui-sans-serif,system-ui,sans-serif;color:#0f172a">
      ${escapeHtml(rel)}<div style="font-weight:500;color:#475569;margin-top:2px">${origem}</div>
    </div>`;
  }, []);

  const nodeThreeObject = useCallback(
    (node: NodeObject<CanvasNode>) => {
      const isSelected = node.id === selectedNodeId;
      const isHovered = node.id === hoveredNodeId;
      const isSearchMatch = subgraph.searchMatchedNodeIds.has(node.id);
      const isHighlighted = !hasFocusContext || activeNeighborSet.has(node.id);
      const showLabel = deveMostrarRotulo3D({
        nodeCount: graphData.nodes.length,
        node,
        selectedNodeId,
        hoveredNodeId,
        isSearchMatch,
        hasFocusContext,
        isHighlighted,
        highlightedCount: activeNeighborSet.size,
      });

      const precisaExtra =
        showLabel ||
        isSelected ||
        node.needs_human_review ||
        node.entity_type === "procedimento";
      if (!precisaExtra) return null as unknown as Object3D;

      const group = new Group();
      const radius = getNodeRadius(node) * 0.42;

      if (node.entity_type === "procedimento") {
        const inner = new Mesh(
          new SphereGeometry(Math.max(1.1, radius * 0.38), 10, 10),
          new MeshLambertMaterial({ color: "#ffffff" })
        );
        inner.raycast = () => {};
        group.add(inner);
      }

      if (node.needs_human_review) {
        const mark = new Mesh(
          new SphereGeometry(1.15, 8, 8),
          new MeshLambertMaterial({ color: "#f59e0b" })
        );
        mark.position.set(radius * 0.72, radius * 0.72, 0);
        mark.raycast = () => {};
        group.add(mark);
      }

      if (showLabel) {
        const sprite = criarSpriteRotulo(
          rotuloCurto(node.name, isSelected || isHovered ? 42 : 26),
          isSelected || isHovered || isSearchMatch
        );
        sprite.position.set(0, -(radius + 2.4), 0);
        group.add(sprite);
      }

      return group;
    },
    [
      selectedNodeId,
      hoveredNodeId,
      subgraph.searchMatchedNodeIds,
      hasFocusContext,
      activeNeighborSet,
      graphData.nodes.length,
    ]
  );

  const getLinkMaterial = useCallback(
    (link: LinkObject<CanvasNode, CanvasLink>) => {
      if (link.origin_kind !== "inferred") return null;
      const color = corDaConexao(link, {
        selectedEdgeId,
        hoveredEdgeId,
        hasFocusContext,
        activeEdgeSet,
      });
      const cached = dashMaterialCacheRef.current.get(color);
      if (cached) return cached;
      const rgba = color.match(
        /rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)/
      );
      const opacity = rgba?.[4] !== undefined ? Number(rgba[4]) : 0.9;
      const hex = rgba
        ? `#${[rgba[1], rgba[2], rgba[3]]
            .map((v) => Math.round(Number(v)).toString(16).padStart(2, "0"))
            .join("")}`
        : color;
      const material = new LineDashedMaterial({
        color: hex,
        dashSize: 3.2,
        gapSize: 2.2,
        transparent: true,
        opacity: Number.isFinite(opacity) ? opacity : 0.9,
        depthWrite: false,
      });
      dashMaterialCacheRef.current.set(color, material);
      return material;
    },
    [selectedEdgeId, hoveredEdgeId, hasFocusContext, activeEdgeSet]
  );

  const grafoGrande = graphData.nodes.length >= 400;

  return (
    <div className="absolute inset-0" data-testid="knowledge-graph-3d">
      <ForceGraph3D
        ref={fgRef}
        width={width}
        height={height}
        graphData={graphData}
        backgroundColor="#f8fafc"
        controlType="orbit"
        showNavInfo={false}
        nodeRelSize={3.2}
        nodeVal={(node) => getNodeVal3D(node)}
        nodeColor={(node) =>
          corDoNo3D(node, { hasFocusContext, activeNeighborSet })
        }
        nodeOpacity={1}
        nodeResolution={grafoGrande ? 8 : 12}
        nodeLabel={nodeLabel}
        nodeThreeObject={nodeThreeObject}
        nodeThreeObjectExtend
        linkLabel={linkLabel}
        linkColor={(link) =>
          corDaConexao(link, {
            selectedEdgeId,
            hoveredEdgeId,
            hasFocusContext,
            activeEdgeSet,
          })
        }
        linkWidth={(link) =>
          larguraDaConexao3D(link, {
            selectedEdgeId,
            hoveredEdgeId,
            hasFocusContext,
            activeEdgeSet,
          })
        }
        linkOpacity={1}
        linkMaterial={getLinkMaterial}
        linkDirectionalArrowLength={(link) =>
          !hasFocusContext || activeEdgeSet.has(link.id) ? 3.4 : 0
        }
        linkDirectionalArrowRelPos={0.92}
        linkDirectionalParticles={(link) =>
          link.id === selectedEdgeId || (hasFocusContext && activeEdgeSet.has(link.id))
            ? 2
            : 0
        }
        linkDirectionalParticleWidth={1.6}
        linkDirectionalParticleSpeed={0.005}
        d3AlphaDecay={0.028}
        d3VelocityDecay={0.34}
        cooldownTicks={grafoGrande ? 90 : 140}
        warmupTicks={grafoGrande ? 20 : 8}
        linkHoverPrecision={10}
        enableNodeDrag
        onEngineTick={handleEngineTick}
        onNodeClick={(node) => onSelectNode(String(node.id))}
        onLinkClick={(link) => onSelectEdge(String(link.id))}
        onNodeHover={(node) => setHoveredNodeId(node ? String(node.id) : null)}
        onLinkHover={(link) => setHoveredEdgeId(link ? String(link.id) : null)}
        onBackgroundClick={() => onClearSelection()}
      />
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 rounded-lg bg-white/90 border border-slate-200 px-2.5 py-1.5 text-[10px] font-semibold text-slate-500 shadow-sm">
        Arraste para girar · role para aproximar
      </div>
    </div>
  );
});

export default memo(KnowledgeGraphCanvas3D);
