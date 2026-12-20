import {
  ENTITY_TYPE_META,
  RELATION_TYPE_META,
  type CriterioMaisConectados,
  type GraphEdge,
  type GraphNode,
  type KnowledgeEntityType,
} from "../types/intelligence";

/** A partir deste tamanho o 3D deixa de rotular nós comuns mesmo com a câmera perto. */
export const LIMITE_NOS_ROTULO_3D = 1000;

/** Quantos nós entram no ranking "Mais conectados" da lateral. */
export const TOP_MAIS_CONECTADOS = 8;

/** Grau mínimo para um nó poder ser tratado como hub no recorte. */
export const MIN_GRAU_HUB = 4;

/** Teto de hubs com badge/anel no recorte atual. */
export const MAX_HUBS_NO_RECORTE = 8;

/** No modo Por POPIs, hub elegível aparece em pelo menos este tanto de POPIs no recorte. */
export const MIN_POPIS_HUB = 2;

export const CRITERIO_MAIS_CONECTADOS_PADRAO: CriterioMaisConectados = "popis";

/** Zoom 2D relativo ao enquadramento inicial a partir do qual entram entidades relevantes. */
export const FATOR_ZOOM_ROTULO_MEDIO_2D = 1.28;

/** Zoom 2D relativo ao enquadramento inicial a partir do qual entram nós comuns. */
export const FATOR_ZOOM_ROTULO_PROXIMO_2D = 1.72;

/** No celular a tela é menor: as camadas pedem um pouco mais de aproximação. */
export const FATOR_ZOOM_ROTULO_MEDIO_2D_CELULAR = 1.38;

export const FATOR_ZOOM_ROTULO_PROXIMO_2D_CELULAR = 1.95;

/** Folga para não piscar de camada quando o zoom oscila no limiar. */
export const FOLGA_HISTERESE_CAMADA_ROTULO_2D = 0.06;

/** No zoom médio, entidade com pelo menos este tanto de POPIs no recorte é relevante. */
export const MIN_POPIS_ROTULO_MEDIO_2D = 2;

/** No zoom médio, grau visível a partir daqui também conta como relevante. */
export const MIN_GRAU_ROTULO_MEDIO_2D = 3;

export const MARGEM_VIEWPORT_ROTULO_2D_PX = 72;

export const MARGEM_VIEWPORT_ROTULO_2D_CELULAR_PX = 40;

export const LARGURA_MAX_CELULAR_GRAFO_2D = 720;

export type CamadaRotulo2D = "longe" | "medio" | "proximo";

export interface ViewportGrafo2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface NoDoRecorte {
  id: string;
  name: string;
  entity_type: KnowledgeEntityType;
  popi_id?: string | null;
  source_popi_ids?: readonly string[];
  related_popis?: ReadonlyArray<{ id: string }>;
}

export interface ArestaDoRecorte {
  source: string;
  target: string;
  source_popi_ids?: readonly string[];
}

export interface ItemMaisConectado {
  id: string;
  name: string;
  entity_type: KnowledgeEntityType;
  grau: number;
  /**
   * Entidade: em quantos POPIs distintos aparece no recorte.
   * Procedimento: com quantos outros POPIs visíveis se conecta.
   */
  popis: number;
  /** Só para procedimento no modo Por POPIs: entidades que ele compartilha com outros POPIs. */
  entidadesCompartilhadas: number;
}

export interface OpcoesMaisConectados {
  criterio?: CriterioMaisConectados;
  incluirProcedimentos?: boolean;
  limite?: number;
}

export interface MetricasNoRecorte {
  grau: number;
  popis: number;
  entidadesCompartilhadas: number;
}

/**
 * Conta as ligações de cada nó no recorte visível (as arestas que estão no grafo agora).
 * O grau do nó completo pode ser maior quando filtros escondem vizinhos.
 */
export function grausNoRecorteVisivel(
  nos: ReadonlyArray<{ id: string }>,
  arestas: ReadonlyArray<{ source: string; target: string }>
): Map<string, number> {
  const graus = new Map<string, number>();
  for (const n of nos) graus.set(n.id, 0);
  for (const a of arestas) {
    if (graus.has(a.source)) graus.set(a.source, (graus.get(a.source) || 0) + 1);
    if (a.target !== a.source && graus.has(a.target)) {
      graus.set(a.target, (graus.get(a.target) || 0) + 1);
    }
  }
  return graus;
}

export function grauVisivelDoNo(
  node: Pick<GraphNode, "id" | "degree">,
  graus: ReadonlyMap<string, number>
): number {
  return graus.get(node.id) ?? node.degree;
}

/**
 * Raio proporcional ao grau no recorte, com curva suave (raiz).
 * O tipo da entidade não entra na conta: um POP com poucas ligações fica menor
 * que um setor ou sistema muito conectado.
 */
export function getNodeRadius(grau: number): number {
  const g = Math.max(0, grau);
  return Math.min(26, 4.4 + Math.sqrt(g) * 3.2);
}

/** Volume da esfera 3D, proporcional ao raio 2D (a lib usa raiz cúbica). */
export function getNodeVal3D(grau: number): number {
  const radius = getNodeRadius(grau);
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

/**
 * Hubs do recorte: os mais conectados, com pelo menos MIN_GRAU_HUB ligações.
 * Sempre inclui os 3 primeiros que passam o mínimo; os demais precisam estar
 * perto do grau do topo, até o teto MAX_HUBS_NO_RECORTE.
 */
export function idsDosHubsDoRecorte(graus: ReadonlyMap<string, number>): Set<string> {
  const ranked = [...graus.entries()]
    .filter(([, grau]) => grau >= MIN_GRAU_HUB)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (ranked.length === 0) return new Set();

  const limiar = Math.max(MIN_GRAU_HUB, Math.ceil(ranked[0][1] * 0.42));
  const ids = new Set<string>();
  for (let i = 0; i < ranked.length && ids.size < MAX_HUBS_NO_RECORTE; i++) {
    const [id, grau] = ranked[i];
    if (i < 3 || grau >= limiar) ids.add(id);
  }
  return ids;
}

export function idsDePopisDoNo(no: NoDoRecorte): string[] {
  const ids = new Set<string>();
  if (no.popi_id) ids.add(no.popi_id);
  for (const id of no.source_popi_ids || []) {
    if (id) ids.add(id);
  }
  for (const popi of no.related_popis || []) {
    if (popi.id) ids.add(popi.id);
  }
  return Array.from(ids);
}

/**
 * POPIs que ainda aparecem no recorte visível.
 * Com procedimentos à vista, só eles contam (ocultar um POPI tira esse POPI da conta).
 * Sem procedimentos no recorte, usa os POPIs citados pelos nós e ligações que sobraram.
 */
export function popisVisiveisNoRecorte(
  nos: ReadonlyArray<NoDoRecorte>,
  arestas: ReadonlyArray<ArestaDoRecorte> = []
): Set<string> {
  const dosProcedimentos = new Set<string>();
  for (const no of nos) {
    if (no.entity_type !== "procedimento") continue;
    for (const id of idsDePopisDoNo(no)) dosProcedimentos.add(id);
  }
  if (dosProcedimentos.size > 0) return dosProcedimentos;

  const ids = new Set<string>();
  for (const no of nos) {
    for (const id of idsDePopisDoNo(no)) ids.add(id);
  }
  for (const aresta of arestas) {
    for (const id of aresta.source_popi_ids || []) {
      if (id) ids.add(id);
    }
  }
  return ids;
}

function contarPopisDaEntidade(no: NoDoRecorte, popisVisiveis: ReadonlySet<string>): number {
  let total = 0;
  for (const id of idsDePopisDoNo(no)) {
    if (popisVisiveis.has(id)) total += 1;
  }
  return total;
}

interface ConexaoDeProcedimento {
  outrosPopis: number;
  entidadesCompartilhadas: number;
}

/**
 * Para cada procedimento visível: outros POPIs alcançados por entidade compartilhada
 * ou por ligação direta entre procedimentos, e quantas entidades entram nessa ponte.
 */
export function conexoesEntreProcedimentosNoRecorte(
  nos: ReadonlyArray<NoDoRecorte>,
  arestas: ReadonlyArray<ArestaDoRecorte>
): Map<string, ConexaoDeProcedimento> {
  const nosPorId = new Map(nos.map((n) => [n.id, n]));
  const procedimentos = nos.filter((n) => n.entity_type === "procedimento");
  const popiDoProcedimento = new Map<string, string>();
  for (const proc of procedimentos) {
    const ids = idsDePopisDoNo(proc);
    if (ids[0]) popiDoProcedimento.set(proc.id, ids[0]);
  }

  const procedimentosPorEntidade = new Map<string, Set<string>>();
  const entidadesPorProcedimento = new Map<string, Set<string>>();
  const procedimentosVizinhos = new Map<string, Set<string>>();
  for (const proc of procedimentos) {
    entidadesPorProcedimento.set(proc.id, new Set());
    procedimentosVizinhos.set(proc.id, new Set());
  }

  const associar = (procId: string, entidadeId: string) => {
    const proc = nosPorId.get(procId);
    const entidade = nosPorId.get(entidadeId);
    if (!proc || !entidade) return;
    if (proc.entity_type !== "procedimento" || entidade.entity_type === "procedimento") return;
    entidadesPorProcedimento.get(procId)?.add(entidadeId);
    const donos = procedimentosPorEntidade.get(entidadeId) || new Set<string>();
    donos.add(procId);
    procedimentosPorEntidade.set(entidadeId, donos);
  };

  for (const aresta of arestas) {
    const origem = nosPorId.get(aresta.source);
    const destino = nosPorId.get(aresta.target);
    if (!origem || !destino) continue;
    if (origem.entity_type === "procedimento" && destino.entity_type === "procedimento") {
      if (origem.id === destino.id) continue;
      procedimentosVizinhos.get(origem.id)?.add(destino.id);
      procedimentosVizinhos.get(destino.id)?.add(origem.id);
      continue;
    }
    if (origem.entity_type === "procedimento") associar(origem.id, destino.id);
    if (destino.entity_type === "procedimento") associar(destino.id, origem.id);
  }

  const popisVisiveis = popisVisiveisNoRecorte(nos, arestas);
  for (const no of nos) {
    if (no.entity_type === "procedimento") continue;
    for (const popiId of idsDePopisDoNo(no)) {
      if (!popisVisiveis.has(popiId)) continue;
      for (const proc of procedimentos) {
        if (popiDoProcedimento.get(proc.id) === popiId) associar(proc.id, no.id);
      }
    }
  }

  const saida = new Map<string, ConexaoDeProcedimento>();
  for (const proc of procedimentos) {
    const outros = new Set<string>(procedimentosVizinhos.get(proc.id) || []);
    const compartilhadas = new Set<string>();
    for (const entidadeId of entidadesPorProcedimento.get(proc.id) || []) {
      const donos = procedimentosPorEntidade.get(entidadeId);
      if (!donos) continue;
      for (const outro of donos) {
        if (outro === proc.id) continue;
        outros.add(outro);
        compartilhadas.add(entidadeId);
      }
    }
    saida.set(proc.id, {
      outrosPopis: outros.size,
      entidadesCompartilhadas: compartilhadas.size,
    });
  }
  return saida;
}

export function metricasDoRecorteVisivel(
  nos: ReadonlyArray<NoDoRecorte>,
  arestas: ReadonlyArray<ArestaDoRecorte>
): Map<string, MetricasNoRecorte> {
  const graus = grausNoRecorteVisivel(nos, arestas);
  const popisVisiveis = popisVisiveisNoRecorte(nos, arestas);
  const conexoesProc = conexoesEntreProcedimentosNoRecorte(nos, arestas);
  const metricas = new Map<string, MetricasNoRecorte>();
  for (const no of nos) {
    const grau = graus.get(no.id) || 0;
    if (no.entity_type === "procedimento") {
      const conexao = conexoesProc.get(no.id);
      metricas.set(no.id, {
        grau,
        popis: conexao?.outrosPopis || 0,
        entidadesCompartilhadas: conexao?.entidadesCompartilhadas || 0,
      });
    } else {
      metricas.set(no.id, {
        grau,
        popis: contarPopisDaEntidade(no, popisVisiveis),
        entidadesCompartilhadas: 0,
      });
    }
  }
  return metricas;
}

function noEntraNoRanking(
  no: NoDoRecorte,
  incluirProcedimentos: boolean
): boolean {
  if (no.entity_type === "procedimento" && !incluirProcedimentos) return false;
  return true;
}

function pontuacaoDoCriterio(
  metricas: MetricasNoRecorte,
  criterio: CriterioMaisConectados
): number {
  return criterio === "ligacoes" ? metricas.grau : metricas.popis;
}

function compararItensMaisConectados(
  a: ItemMaisConectado,
  b: ItemMaisConectado,
  criterio: CriterioMaisConectados
): number {
  if (criterio === "ligacoes") {
    return b.grau - a.grau || a.name.localeCompare(b.name, "pt-BR");
  }
  if (b.popis !== a.popis) return b.popis - a.popis;
  if (a.entity_type === "procedimento" && b.entity_type === "procedimento") {
    if (b.entidadesCompartilhadas !== a.entidadesCompartilhadas) {
      return b.entidadesCompartilhadas - a.entidadesCompartilhadas;
    }
  }
  return b.grau - a.grau || a.name.localeCompare(b.name, "pt-BR");
}

function itemPassaNoMinimo(
  item: ItemMaisConectado,
  criterio: CriterioMaisConectados
): boolean {
  if (criterio === "ligacoes") return item.grau > 0;
  return item.popis > 0;
}

/**
 * Hubs do recorte alinhados ao critério ativo.
 * Por ligações: mesmo mínimo, proximidade do topo e teto de hoje.
 * Por POPIs: elegível quem chega a MIN_POPIS_HUB, com o mesmo teto de 8.
 */
export function idsDosHubsAlinhadosAoCriterio(
  nos: ReadonlyArray<NoDoRecorte>,
  arestas: ReadonlyArray<ArestaDoRecorte>,
  opcoes: OpcoesMaisConectados = {}
): Set<string> {
  const criterio = opcoes.criterio ?? CRITERIO_MAIS_CONECTADOS_PADRAO;
  const incluirProcedimentos = opcoes.incluirProcedimentos ?? false;
  const ranking = rankingMaisConectados(nos, arestas, {
    criterio,
    incluirProcedimentos,
    limite: nos.length,
  });
  const minimo = criterio === "ligacoes" ? MIN_GRAU_HUB : MIN_POPIS_HUB;
  const elegiveis = ranking.filter((item) => pontuacaoDoCriterio(item, criterio) >= minimo);
  if (elegiveis.length === 0) return new Set();

  const topo = pontuacaoDoCriterio(elegiveis[0], criterio);
  const limiar = Math.max(minimo, Math.ceil(topo * 0.42));
  const ids = new Set<string>();
  for (let i = 0; i < elegiveis.length && ids.size < MAX_HUBS_NO_RECORTE; i++) {
    const item = elegiveis[i];
    const pontos = pontuacaoDoCriterio(item, criterio);
    if (i < 3 || pontos >= limiar) ids.add(item.id);
  }
  return ids;
}

export function valorDoSeloDeHub(
  metricas: MetricasNoRecorte | undefined,
  criterio: CriterioMaisConectados
): number {
  if (!metricas) return 0;
  return criterio === "ligacoes" ? metricas.grau : metricas.popis;
}

export function textoDoItemMaisConectado(
  item: Pick<ItemMaisConectado, "name" | "entity_type" | "grau" | "popis" | "entidadesCompartilhadas">,
  criterio: CriterioMaisConectados
): string {
  const ligacoes = `${item.grau} ${item.grau === 1 ? "ligação" : "ligações"} neste recorte`;
  if (criterio === "ligacoes") {
    if (item.entity_type === "procedimento") {
      return `${item.name} · ${ligacoes}`;
    }
    const popis =
      item.popis > 0
        ? ` · ${item.popis} ${item.popis === 1 ? "POPI" : "POPIs"}`
        : "";
    return `${item.name} · ${ligacoes}${popis}`;
  }
  if (item.entity_type === "procedimento") {
    const outros = `${item.popis} ${item.popis === 1 ? "outro POPI" : "outros POPIs"}`;
    const compartilhadas = `${item.entidadesCompartilhadas} ${
      item.entidadesCompartilhadas === 1 ? "entidade compartilhada" : "entidades compartilhadas"
    }`;
    return `${item.name} · conectado a ${outros} · ${compartilhadas} · ${ligacoes}`;
  }
  const popis = `${item.popis} ${item.popis === 1 ? "POPI" : "POPIs"}`;
  return `${item.name} · ${popis} · ${ligacoes}`;
}

export function rotuloPopisDoItem(popis: number): string {
  return `${popis} ${popis === 1 ? "POPI" : "POPIs"}`;
}

export function rankingMaisConectados(
  nos: ReadonlyArray<NoDoRecorte>,
  arestas: ReadonlyArray<ArestaDoRecorte>,
  limiteOuOpcoes: number | OpcoesMaisConectados = TOP_MAIS_CONECTADOS
): ItemMaisConectado[] {
  const opcoes: OpcoesMaisConectados =
    typeof limiteOuOpcoes === "number" ? { limite: limiteOuOpcoes } : limiteOuOpcoes;
  const criterio = opcoes.criterio ?? CRITERIO_MAIS_CONECTADOS_PADRAO;
  const incluirProcedimentos = opcoes.incluirProcedimentos ?? false;
  const limite = opcoes.limite ?? TOP_MAIS_CONECTADOS;
  const metricas = metricasDoRecorteVisivel(nos, arestas);

  return nos
    .filter((n) => noEntraNoRanking(n, incluirProcedimentos))
    .map((n) => {
      const m = metricas.get(n.id);
      return {
        id: n.id,
        name: n.name,
        entity_type: n.entity_type,
        grau: m?.grau || 0,
        popis: m?.popis || 0,
        entidadesCompartilhadas: m?.entidadesCompartilhadas || 0,
      };
    })
    .filter((n) => itemPassaNoMinimo(n, criterio))
    .sort((a, b) => compararItensMaisConectados(a, b, criterio))
    .slice(0, Math.max(0, limite));
}

export function deveMostrarRotuloGrafo(opts: {
  ehHub: boolean;
  isSelected: boolean;
  isHovered: boolean;
  isSearchMatch: boolean;
  noOuVizinhoSelecionado: boolean;
  zoomAproximado: boolean;
}): boolean {
  if (opts.isSelected || opts.isHovered || opts.isSearchMatch) return true;
  if (opts.noOuVizinhoSelecionado) return true;
  if (opts.ehHub) return true;
  return opts.zoomAproximado;
}

export function ehViewportCelularGrafo2D(largura: number): boolean {
  return largura > 0 && largura < LARGURA_MAX_CELULAR_GRAFO_2D;
}

export function fatoresDeCamadaRotulo2D(celular: boolean): { medio: number; proximo: number } {
  if (celular) {
    return {
      medio: FATOR_ZOOM_ROTULO_MEDIO_2D_CELULAR,
      proximo: FATOR_ZOOM_ROTULO_PROXIMO_2D_CELULAR,
    };
  }
  return {
    medio: FATOR_ZOOM_ROTULO_MEDIO_2D,
    proximo: FATOR_ZOOM_ROTULO_PROXIMO_2D,
  };
}

/**
 * Camada de rótulos do 2D relativa ao enquadramento inicial.
 * Longe: hubs e interação. Médio: entidades relevantes. Próximo: nós comuns.
 */
export function camadaDeRotulo2D(
  zoom: number,
  zoomEnquadrado: number,
  opts: { celular?: boolean; camadaAnterior?: CamadaRotulo2D } = {}
): CamadaRotulo2D {
  if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(zoomEnquadrado) || zoomEnquadrado <= 0) {
    return "longe";
  }
  const fator = zoom / zoomEnquadrado;
  const { medio, proximo } = fatoresDeCamadaRotulo2D(Boolean(opts.celular));
  const folga = FOLGA_HISTERESE_CAMADA_ROTULO_2D;
  const anterior = opts.camadaAnterior ?? "longe";
  const alcanca = (limiar: number) => fator + 1e-9 >= limiar;

  if (anterior === "proximo") {
    if (alcanca(proximo - folga)) return "proximo";
  } else if (alcanca(proximo)) {
    return "proximo";
  }

  if (anterior === "medio" || anterior === "proximo") {
    if (alcanca(medio - folga)) return "medio";
    return "longe";
  }
  if (alcanca(medio)) return "medio";
  return "longe";
}

export function entidadeRelevanteParaRotuloMedio2D(opts: {
  popis: number;
  grau: number;
}): boolean {
  return opts.popis >= MIN_POPIS_ROTULO_MEDIO_2D || opts.grau >= MIN_GRAU_ROTULO_MEDIO_2D;
}

export function deveMostrarRotuloGrafo2D(opts: {
  ehHub: boolean;
  isSelected: boolean;
  isHovered: boolean;
  isSearchMatch: boolean;
  noOuVizinhoSelecionado: boolean;
  camada: CamadaRotulo2D;
  relevante: boolean;
}): boolean {
  if (opts.isSelected || opts.isHovered || opts.isSearchMatch) return true;
  if (opts.noOuVizinhoSelecionado) return true;
  if (opts.ehHub) return true;
  if (opts.camada === "longe") return false;
  if (opts.camada === "medio") return opts.relevante;
  return true;
}

/** Selecionado > hover > busca > vizinho selecionado > hub > mais POPIs / maior grau. */
export function prioridadeDoRotulo2D(opts: {
  isSelected: boolean;
  isHovered: boolean;
  isSearchMatch: boolean;
  noOuVizinhoSelecionado: boolean;
  ehHub: boolean;
  popis: number;
  grau: number;
}): number {
  const relevancia = Math.max(0, opts.popis) * 1000 + Math.max(0, opts.grau);
  if (opts.isSelected) return 1_000_000 + relevancia;
  if (opts.isHovered) return 800_000 + relevancia;
  if (opts.isSearchMatch) return 600_000 + relevancia;
  if (opts.noOuVizinhoSelecionado) return 400_000 + relevancia;
  if (opts.ehHub) return 200_000 + relevancia;
  return relevancia;
}

export function margemViewportRotulo2D(celular: boolean): number {
  return celular ? MARGEM_VIEWPORT_ROTULO_2D_CELULAR_PX : MARGEM_VIEWPORT_ROTULO_2D_PX;
}

export function viewportDeCantos2D(
  topoEsquerdo: { x: number; y: number },
  baixoDireito: { x: number; y: number }
): ViewportGrafo2D {
  return {
    minX: Math.min(topoEsquerdo.x, baixoDireito.x),
    maxX: Math.max(topoEsquerdo.x, baixoDireito.x),
    minY: Math.min(topoEsquerdo.y, baixoDireito.y),
    maxY: Math.max(topoEsquerdo.y, baixoDireito.y),
  };
}

export function noEstaNoViewport2D(
  x: number,
  y: number,
  raio: number,
  viewport: ViewportGrafo2D
): boolean {
  return (
    x + raio >= viewport.minX &&
    x - raio <= viewport.maxX &&
    y + raio >= viewport.minY &&
    y - raio <= viewport.maxY
  );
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

/** O nó selecionado, a conexão selecionada e os vizinhos imediatos deles. */
export function noOuVizinhoEstaSelecionado(
  nodeId: string,
  opts: {
    selectedNodeId: string | null;
    selectedEdgeId: string | null;
    edges: ReadonlyArray<{ id: string; source: string; target: string }>;
  }
): boolean {
  if (opts.selectedNodeId) {
    if (nodeId === opts.selectedNodeId) return true;
    for (const e of opts.edges) {
      if (e.source === opts.selectedNodeId && e.target === nodeId) return true;
      if (e.target === opts.selectedNodeId && e.source === nodeId) return true;
    }
    return false;
  }
  if (opts.selectedEdgeId) {
    const edge = opts.edges.find((e) => e.id === opts.selectedEdgeId);
    return Boolean(edge && (edge.source === nodeId || edge.target === nodeId));
  }
  return false;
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

export function rotuloCurto(nome: string, maxChars: number): string {
  if (nome.length <= maxChars) return nome;
  return `${nome.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function rotuloDeHub(nome: string, maxChars: number): string {
  return rotuloCurto(nome, Math.max(maxChars, 28));
}

export interface CaixaRotulo {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LadoRotulo = "abaixo" | "acima" | "direita" | "esquerda";

export interface PedidoRotulo {
  id: string;
  x: number;
  y: number;
  raio: number;
  largura: number;
  altura: number;
  prioridade: number;
  /** Seleção ou hover: o rótulo aparece mesmo se os 4 lados colidirem. */
  obrigatorio?: boolean;
}

export interface RotuloPosicionado {
  id: string;
  lado: LadoRotulo;
  caixa: CaixaRotulo;
}

export function caixasSeSobrepoem(a: CaixaRotulo, b: CaixaRotulo, folga = 2): boolean {
  return !(
    a.x + a.w + folga <= b.x ||
    b.x + b.w + folga <= a.x ||
    a.y + a.h + folga <= b.y ||
    b.y + b.h + folga <= a.y
  );
}

function caixaDoLado(pedido: PedidoRotulo, lado: LadoRotulo, folga: number): CaixaRotulo {
  if (lado === "acima") {
    return {
      x: pedido.x - pedido.largura / 2,
      y: pedido.y - pedido.raio - folga - pedido.altura,
      w: pedido.largura,
      h: pedido.altura,
    };
  }
  if (lado === "direita") {
    return {
      x: pedido.x + pedido.raio + folga,
      y: pedido.y - pedido.altura / 2,
      w: pedido.largura,
      h: pedido.altura,
    };
  }
  if (lado === "esquerda") {
    return {
      x: pedido.x - pedido.raio - folga - pedido.largura,
      y: pedido.y - pedido.altura / 2,
      w: pedido.largura,
      h: pedido.altura,
    };
  }
  return {
    x: pedido.x - pedido.largura / 2,
    y: pedido.y + pedido.raio + folga,
    w: pedido.largura,
    h: pedido.altura,
  };
}

/**
 * Coloca rótulos visíveis sem empilhar um sobre o outro.
 * Quem não cabe em nenhum dos 4 lados é omitido, salvo seleção ou hover.
 */
export function posicionarRotulosSemSobrepor(
  pedidos: PedidoRotulo[],
  folga: number,
  obstaculos: CaixaRotulo[] = []
): Map<string, RotuloPosicionado> {
  const ordenados = [...pedidos].sort(
    (a, b) => b.prioridade - a.prioridade || a.id.localeCompare(b.id)
  );
  const ocupadas: CaixaRotulo[] = [...obstaculos];
  const saida = new Map<string, RotuloPosicionado>();
  const lados: LadoRotulo[] = ["abaixo", "acima", "direita", "esquerda"];

  for (const pedido of ordenados) {
    let escolhido: RotuloPosicionado | null = null;
    for (const lado of lados) {
      const caixa = caixaDoLado(pedido, lado, folga);
      if (!ocupadas.some((ocupada) => caixasSeSobrepoem(caixa, ocupada, 1))) {
        escolhido = { id: pedido.id, lado, caixa };
        break;
      }
    }
    if (!escolhido) {
      if (!pedido.obrigatorio) continue;
      escolhido = {
        id: pedido.id,
        lado: "abaixo",
        caixa: caixaDoLado(pedido, "abaixo", folga),
      };
    }
    ocupadas.push(escolhido.caixa);
    saida.set(pedido.id, escolhido);
  }

  return saida;
}

export function tipoEntidadeLabel(type: KnowledgeEntityType): string {
  return ENTITY_TYPE_META[type]?.label || type;
}
