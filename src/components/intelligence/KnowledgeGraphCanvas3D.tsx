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
  type CriterioMaisConectados,
  type GraphEdge,
  type GraphNode,
  type ProjectedSubgraph,
} from "../../types/intelligence";
import {
  CRITERIO_MAIS_CONECTADOS_PADRAO,
  LIMITE_NOS_ROTULO_3D,
  conjuntoArestasAtivas,
  conjuntoNosAtivos,
  corDaConexao,
  corDoNo3D,
  deveMostrarRotuloGrafo,
  getNodeRadius,
  getNodeVal3D,
  grauVisivelDoNo,
  grausNoRecorteVisivel,
  idsDosHubsAlinhadosAoCriterio,
  larguraDaConexao3D,
  metricasDoRecorteVisivel,
  noOuVizinhoEstaSelecionado,
  rotuloCurto,
  rotuloDeHub,
  temContextoDeFoco,
  textoDoItemMaisConectado,
  tipoEntidadeLabel,
  valorDoSeloDeHub,
  type LadoRotulo,
} from "../../utils/knowledgeGraphVisual";

interface CanvasNode extends GraphNode {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  grauVisivel?: number;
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
  criterioMaisConectados?: CriterioMaisConectados;
  incluirProcedimentosNoRanking?: boolean;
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

function criarSpriteRotulo(
  texto: string,
  opts: { destaque: boolean; hub: boolean; lado?: LadoRotulo }
): Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const fontSize = opts.destaque ? 30 : opts.hub ? 28 : 24;
  const paddingX = 12;
  const paddingY = 8;
  const peso = opts.destaque || opts.hub ? 700 : 600;
  if (ctx) {
    ctx.font = `${peso} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
  }
  const textWidth = ctx ? ctx.measureText(texto).width : texto.length * 12;
  canvas.width = Math.ceil(textWidth + paddingX * 2);
  canvas.height = Math.ceil(fontSize + paddingY * 2);
  if (ctx) {
    ctx.font = `${peso} ${fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = opts.hub && !opts.destaque
      ? "rgba(255, 255, 255, 0.78)"
      : "rgba(255, 255, 255, 0.94)";
    ctx.strokeStyle = opts.destaque ? "rgba(15, 23, 42, 0.55)" : "rgba(148, 163, 184, 0.72)";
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
    depthTest: false,
  });
  const sprite = new Sprite(material);
  const aspect = canvas.width / Math.max(1, canvas.height);
  if (opts.destaque || opts.hub) {
    material.sizeAttenuation = false;
    const alturaTela = opts.destaque ? 0.034 : 0.03;
    sprite.scale.set(alturaTela * aspect, alturaTela, 1);
  } else {
    const worldHeight = 7.6;
    sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  }
  sprite.renderOrder = 4;
  const lado = opts.lado ?? "abaixo";
  if (lado === "acima") sprite.center.set(0.5, 0);
  else if (lado === "direita") sprite.center.set(0, 0.5);
  else if (lado === "esquerda") sprite.center.set(1, 0.5);
  else sprite.center.set(0.5, 1);
  sprite.raycast = () => {};
  return sprite;
}

function criarSpriteBadge(grau: number): Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const texto = String(grau);
  canvas.width = 64;
  canvas.height = 64;
  if (ctx) {
    ctx.beginPath();
    ctx.arc(32, 32, 28, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 28px Inter, ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(texto, 32, 34);
  }
  const texture = new CanvasTexture(canvas);
  texture.needsUpdate = true;
  const sprite = new Sprite(
    new SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    })
  );
  sprite.material.sizeAttenuation = false;
  sprite.scale.set(0.024, 0.024, 1);
  sprite.raycast = () => {};
  sprite.material.depthTest = false;
  sprite.renderOrder = 5;
  return sprite;
}

function criarSpriteAnel(cor: string): Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = 128;
  canvas.height = 128;
  if (ctx) {
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.strokeStyle = cor;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 8;
    ctx.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.needsUpdate = true;
  const sprite = new Sprite(
    new SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    })
  );
  sprite.material.sizeAttenuation = false;
  sprite.raycast = () => {};
  sprite.renderOrder = 2;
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
    criterioMaisConectados = CRITERIO_MAIS_CONECTADOS_PADRAO,
    incluirProcedimentosNoRanking = false,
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
  const fit3DAplicadoRef = useRef(false);
  const lastFocusedNodeIdRef = useRef<string | null>(null);
  const dashMaterialCacheRef = useRef<Map<string, LineDashedMaterial>>(new Map());
  const distanciaEnquadradaRef = useRef<number | null>(null);
  const enquadramento3DProntoRef = useRef(false);

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [zoomAproximado, setZoomAproximado] = useState(false);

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
  const ordemDosHubs = useMemo(
    () =>
      [...idsDosHubs].sort((a, b) => {
        const seloA = valorDoSeloDeHub(metricasDoRecorte.get(a), criterioMaisConectados);
        const seloB = valorDoSeloDeHub(metricasDoRecorte.get(b), criterioMaisConectados);
        return seloB - seloA || a.localeCompare(b);
      }),
    [idsDosHubs, metricasDoRecorte, criterioMaisConectados]
  );

  const graphData = useMemo(() => {
    const nodes: NodeObject<CanvasNode>[] = subgraph.nodes.map((n, index) => {
      const grauVisivel = grauVisivelDoNo(n, grausVisiveis);
      const cached = coordsCacheRef.current.get(n.id);
      if (cached) {
        return { ...n, grauVisivel, x: cached.x, y: cached.y, z: cached.z };
      }
      const angle = index * 2.39996;
      const radius = 28 * Math.sqrt(index + 1);
      return {
        ...n,
        grauVisivel,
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
  }, [subgraph.nodes, subgraph.edges, grausVisiveis]);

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
    const desired = Math.max(70, getNodeRadius(node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis)) * 9);
    const scale = desired / dist;
    fg.cameraPosition(
      { x: x + dx * scale, y: y + dy * scale, z: z + dz * scale },
      { x, y, z },
      duration
    );
    return true;
  }, [graphData.nodes, grausVisiveis]);

  const atualizarZoomAproximado = useCallback(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const cam = fg.camera().position;
    const controls = fg.controls() as GraphControlsLike;
    const target = controls.target ?? { x: 0, y: 0, z: 0 };
    const dist = Math.hypot(cam.x - target.x, cam.y - target.y, cam.z - target.z);
    if (!enquadramento3DProntoRef.current || dist <= 1) return;
    if (distanciaEnquadradaRef.current == null) {
      distanciaEnquadradaRef.current = dist;
    }
    const fit = distanciaEnquadradaRef.current;
    const aproximado = dist < fit * 0.7;
    setZoomAproximado((prev) => (prev === aproximado ? prev : aproximado));
  }, []);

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
    window.setTimeout(atualizarZoomAproximado, 280);
  }, [atualizarZoomAproximado]);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => dollyCamera(0.78),
      zoomOut: () => dollyCamera(1.28),
      zoomToFit: () => {
        fgRef.current?.zoomToFit(420, 48);
        window.setTimeout(() => {
          enquadramento3DProntoRef.current = true;
          distanciaEnquadradaRef.current = null;
          atualizarZoomAproximado();
          setZoomAproximado(false);
        }, 460);
      },
      reheat: () => fgRef.current?.d3ReheatSimulation(),
    }),
    [dollyCamera, atualizarZoomAproximado]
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
        chargeForce.strength(-240);
        if (typeof chargeForce.distanceMax === "function") {
          chargeForce.distanceMax(560);
        }
      }

      const linkForce = fg.d3Force("link");
      if (linkForce && typeof linkForce.distance === "function") {
        linkForce.distance((link: LinkObject<CanvasNode, CanvasLink>) =>
          link.is_cross_popi ? 118 : 82
        );
      }
    };
    applyForces();
    return () => {
      cancelled = true;
    };
  }, [subgraph.nodes.length, subgraph.edges.length]);

  const enquadrar3DInicial = useCallback(() => {
    if (fit3DAplicadoRef.current || !fgRef.current) return;
    fit3DAplicadoRef.current = true;
    fgRef.current.zoomToFit(480, 48);
    window.setTimeout(() => {
      enquadramento3DProntoRef.current = true;
      distanciaEnquadradaRef.current = null;
      atualizarZoomAproximado();
      setZoomAproximado(false);
    }, 560);
  }, [atualizarZoomAproximado]);

  useEffect(() => {
    if (graphData.nodes.length > 0 && !hasInitialFittedRef.current) {
      hasInitialFittedRef.current = true;
      const timer = setTimeout(() => enquadrar3DInicial(), 2800);
      return () => {
        clearTimeout(timer);
        hasInitialFittedRef.current = false;
        fit3DAplicadoRef.current = false;
      };
    }
    if (graphData.nodes.length === 0) {
      hasInitialFittedRef.current = false;
      fit3DAplicadoRef.current = false;
      enquadramento3DProntoRef.current = false;
      distanciaEnquadradaRef.current = null;
    }
  }, [graphData.nodes.length, enquadrar3DInicial]);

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
    let cancelled = false;
    let tries = 0;
    let controls: { addEventListener?: (tipo: string, fn: () => void) => void; removeEventListener?: (tipo: string, fn: () => void) => void } | null = null;
    const ligar = () => {
      if (cancelled) return;
      const fg = fgRef.current;
      if (!fg) {
        if (tries++ < 40) window.setTimeout(ligar, 50);
        return;
      }
      controls = fg.controls() as typeof controls;
      controls?.addEventListener?.("change", atualizarZoomAproximado);
      atualizarZoomAproximado();
    };
    ligar();
    return () => {
      cancelled = true;
      controls?.removeEventListener?.("change", atualizarZoomAproximado);
    };
  }, [atualizarZoomAproximado, subgraph.nodes.length]);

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
    atualizarZoomAproximado();
  }, [graphData.nodes, atualizarZoomAproximado]);

  const nodeLabel = useCallback((node: NodeObject<CanvasNode>) => {
    const tipo = tipoEntidadeLabel(node.entity_type);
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
      <div>${escapeHtml(texto)}${hub}</div>
      <div style="font-weight:500;color:#475569;margin-top:2px">${escapeHtml(tipo)}</div>
    </div>`;
  }, [grausVisiveis, metricasDoRecorte, criterioMaisConectados, idsDosHubs]);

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
      const ehHub = idsDosHubs.has(node.id);
      const grau = node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis);
      const vizinhoSelecionado = noOuVizinhoEstaSelecionado(node.id, {
        selectedNodeId,
        selectedEdgeId,
        edges: subgraph.edges,
      });
      const podeRotuloComum =
        zoomAproximado && graphData.nodes.length < LIMITE_NOS_ROTULO_3D;
      const showLabel = deveMostrarRotuloGrafo({
        ehHub,
        isSelected,
        isHovered,
        isSearchMatch,
        noOuVizinhoSelecionado: vizinhoSelecionado,
        zoomAproximado: podeRotuloComum,
      });

      const precisaExtra =
        showLabel ||
        isSelected ||
        ehHub ||
        node.needs_human_review ||
        node.entity_type === "procedimento";
      if (!precisaExtra) return null as unknown as Object3D;

      const group = new Group();
      const radius = getNodeRadius(grau) * 0.42;

      if (node.entity_type === "procedimento") {
        const inner = new Mesh(
          new SphereGeometry(Math.max(1.1, radius * 0.38), 10, 10),
          new MeshLambertMaterial({ color: "#ffffff" })
        );
        inner.raycast = () => {};
        group.add(inner);
      }

      if (ehHub) {
        const anel = criarSpriteAnel("#334155");
        const anelTamanho = Math.min(0.07, Math.max(0.042, radius * 0.006));
        anel.scale.set(anelTamanho, anelTamanho, 1);
        group.add(anel);

        const seloHub = valorDoSeloDeHub(metricasDoRecorte.get(node.id), criterioMaisConectados);
        if (seloHub > 0) {
          const badge = criarSpriteBadge(seloHub);
          badge.position.set(radius * 1.7, radius * 1.45, 0);
          group.add(badge);
        }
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
        const ladosHub: LadoRotulo[] = ["abaixo", "acima", "direita", "esquerda"];
        const indiceHub = ehHub ? ordemDosHubs.indexOf(node.id) : -1;
        const lado: LadoRotulo =
          ehHub && !isSelected && !isHovered && indiceHub >= 0
            ? ladosHub[indiceHub % ladosHub.length]
            : "abaixo";
        const sprite = criarSpriteRotulo(
          (ehHub ? rotuloDeHub : rotuloCurto)(node.name, isSelected || isHovered ? 42 : ehHub ? 30 : 26),
          {
            destaque: isSelected || isHovered || isSearchMatch,
            hub: ehHub,
            lado,
          }
        );
        const folga = radius + 2.4;
        if (lado === "acima") sprite.position.set(0, folga, 0);
        else if (lado === "direita") sprite.position.set(folga, 0, 0);
        else if (lado === "esquerda") sprite.position.set(-folga, 0, 0);
        else sprite.position.set(0, -folga, 0);
        group.add(sprite);
      }

      return group;
    },
    [
      selectedNodeId,
      selectedEdgeId,
      hoveredNodeId,
      subgraph.searchMatchedNodeIds,
      subgraph.edges,
      graphData.nodes.length,
      grausVisiveis,
      idsDosHubs,
      ordemDosHubs,
      metricasDoRecorte,
      criterioMaisConectados,
      zoomAproximado,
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
        nodeRelSize={4.4}
        nodeVal={(node) => getNodeVal3D(node.grauVisivel ?? grauVisivelDoNo(node, grausVisiveis))}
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
        onEngineStop={() => enquadrar3DInicial()}
      />
      <div className="pointer-events-none absolute bottom-3 right-3 z-10 rounded-lg bg-white/90 border border-slate-200 px-2.5 py-1.5 text-[10px] font-semibold text-slate-500 shadow-sm">
        Arraste para girar · role para aproximar
      </div>
    </div>
  );
});

export default memo(KnowledgeGraphCanvas3D);
