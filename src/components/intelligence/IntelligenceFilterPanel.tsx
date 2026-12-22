import React, { memo, useMemo, useState } from "react";
import {
  Search,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  Filter,
  EyeOff,
} from "lucide-react";
import SearchableSelect from "../SearchableSelect";
import type { Secretaria } from "../../types";
import {
  ENTITY_TYPE_META,
  KNOWLEDGE_ENTITY_TYPES,
  KNOWLEDGE_RELATION_TYPES,
  RELATION_TYPE_META,
  type AssembledKnowledgeGraph,
  type GraphEdge,
  type GraphFilterState,
  type GraphNode,
  type CriterioMaisConectados,
  type KnowledgeEntityType,
  type KnowledgeRelationType,
} from "../../types/intelligence";
import { normalizePlainText } from "../../utils/entityNormalization";
import { formatEntityTypeTooltip } from "../../constants/entityTypeDefinitions";
import { definirRegraDeLigacoes, passaRegrasNaVistaDoGrafo, regrasDeLigacoesLigadas, removerRegraDeLigacoes } from "../../utils/minimoLigacoes";
import {
  rankingMaisConectados,
  rotuloPopisDoItem,
  textoDoItemMaisConectado,
} from "../../utils/knowledgeGraphVisual";
import {
  arestaTocaEntidadeRejeitada,
  grauParaFiltroDeLigacoes,
  grausVisiveisSemRejeitadas,
  noRejeitadoNoGrafo,
} from "../../utils/knowledgeGraph";
import FiltroMinimoLigacoes from "./FiltroMinimoLigacoes";

interface IntelligenceFilterPanelProps {
  graph: AssembledKnowledgeGraph;
  /** Ids dos nós que aparecem hoje no grafo; as regras de tipo contam só quem está aqui. */
  idsNaVista: ReadonlySet<string>;
  /** Nós e ligações do recorte visível, para o ranking Mais conectados. */
  nosDoRecorte: GraphNode[];
  arestasDoRecorte: GraphEdge[];
  secretarias: Secretaria[];
  filters: GraphFilterState;
  setFilters: React.Dispatch<React.SetStateAction<GraphFilterState>>;
  onResetFilters: () => void;
  onFocusNode: (nodeId: string) => void;
  onHideNode: (nodeId: string) => void;
  onRestoreNode: (nodeId: string) => void;
  onRestoreAllHidden: () => void;
  onCollapse: () => void;
  /** Entidades ativas de cada tipo, no Catálogo que a pessoa pode ver, ainda a validar. */
  pendentes?: Partial<Record<KnowledgeEntityType, number>>;
}

function IntelligenceFilterPanel({
  graph,
  idsNaVista,
  nosDoRecorte,
  arestasDoRecorte,
  secretarias,
  filters,
  setFilters,
  onResetFilters,
  onFocusNode,
  onHideNode,
  onRestoreNode,
  onRestoreAllHidden,
  onCollapse,
  pendentes = {},
}: IntelligenceFilterPanelProps) {
  const [showRelationsSection, setShowRelationsSection] = useState(false);
  const [hideSearchQuery, setHideSearchQuery] = useState("");
  const ocultas = filters.hiddenNodeIds ?? new Set<string>();

  const noOcultoPorRejeicao = (node: GraphNode) =>
    !filters.showRejected && noRejeitadoNoGrafo(node);

  const grausVisiveis = useMemo(
    () => (filters.showRejected ? null : grausVisiveisSemRejeitadas(graph)),
    [graph, filters.showRejected]
  );

  const entityCounts = useMemo(() => {
    const counts = new Map<KnowledgeEntityType, number>();
    for (const node of graph.nodes) {
      if (ocultas.has(node.id)) continue;
      if (!filters.showRejected && noRejeitadoNoGrafo(node)) continue;
      const grau = grauParaFiltroDeLigacoes(node, filters.showRejected, grausVisiveis);
      if (!passaRegrasNaVistaDoGrafo(node.id, node.entity_type, grau, filters.regrasLigacoes, idsNaVista, filters.entityTypes)) continue;
      counts.set(node.entity_type, (counts.get(node.entity_type) || 0) + 1);
    }
    return counts;
  }, [graph.nodes, filters.regrasLigacoes, filters.entityTypes, filters.showRejected, idsNaVista, ocultas, grausVisiveis]);

  const relationCounts = useMemo(() => {
    const counts = new Map<KnowledgeRelationType, number>();
    for (const edge of graph.edges) {
      if (!filters.showRejected && edge.validation_status === "rejected") continue;
      if (!filters.showRejected && arestaTocaEntidadeRejeitada(edge, graph.nodesById)) continue;
      counts.set(edge.relation_type, (counts.get(edge.relation_type) || 0) + 1);
    }
    return counts;
  }, [graph.edges, graph.nodesById, filters.showRejected]);

  const secretariaOptions = useMemo(() => {
    const presentIds = new Set<string>();
    for (const n of graph.nodes) {
      if (noOcultoPorRejeicao(n)) continue;
      for (const sid of n.secretaria_ids) presentIds.add(sid);
    }
    const base =
      presentIds.size > 0
        ? secretarias.filter((s) => presentIds.has(s.id))
        : secretarias;
    return base.map((s) => ({
      value: s.id,
      label: `${s.acronym} — ${s.name}`,
    }));
  }, [graph.nodes, secretarias, filters.showRejected]);

  const departmentOptions = useMemo(() => {
    const depts = new Set<string>();
    for (const n of graph.nodes) {
      if (noOcultoPorRejeicao(n)) continue;
      if (
        filters.secretariaId !== "all" &&
        !n.secretaria_ids.includes(filters.secretariaId)
      ) {
        continue;
      }
      for (const d of n.departments) {
        if (d.trim()) depts.add(d.trim());
      }
    }
    return Array.from(depts).map((d) => ({ value: d, label: d }));
  }, [graph.nodes, filters.secretariaId, filters.showRejected]);

  const criterioMaisConectados = filters.criterioMaisConectados ?? "popis";
  const incluirProcedimentosNoRanking = filters.incluirProcedimentosNoRanking ?? false;

  const maisConectados = useMemo(
    () =>
      rankingMaisConectados(nosDoRecorte, arestasDoRecorte, {
        criterio: criterioMaisConectados,
        incluirProcedimentos: incluirProcedimentosNoRanking,
      }),
    [nosDoRecorte, arestasDoRecorte, criterioMaisConectados, incluirProcedimentosNoRanking]
  );

  const quickSearchMatches = useMemo<GraphNode[]>(() => {
    const q = normalizePlainText(filters.searchQuery);
    if (!q) return [];
    return graph.nodes
      .filter((n) => {
        if (ocultas.has(n.id)) return false;
        if (!filters.showRejected && noRejeitadoNoGrafo(n)) return false;
        const grau = grauParaFiltroDeLigacoes(n, filters.showRejected, grausVisiveis);
        if (!passaRegrasNaVistaDoGrafo(n.id, n.entity_type, grau, filters.regrasLigacoes, idsNaVista, filters.entityTypes)) return false;
        const hay = [
          n.name,
          ...n.aliases,
          ...n.related_popis.map((p) => p.report_number),
        ];
        return hay.some((h) => normalizePlainText(h).includes(q));
      })
      .slice(0, 6);
  }, [graph.nodes, filters.searchQuery, filters.regrasLigacoes, filters.entityTypes, filters.showRejected, idsNaVista, ocultas, grausVisiveis]);

  const hideSearchMatches = useMemo<GraphNode[]>(() => {
    const q = normalizePlainText(hideSearchQuery);
    if (!q) return [];
    return graph.nodes
      .filter((n) => {
        if (ocultas.has(n.id)) return false;
        if (!filters.showRejected && noRejeitadoNoGrafo(n)) return false;
        const hay = [n.name, ...n.aliases];
        return hay.some((h) => normalizePlainText(h).includes(q));
      })
      .slice(0, 6);
  }, [graph.nodes, hideSearchQuery, ocultas, filters.showRejected]);

  const entidadesOcultas = useMemo(() => {
    return Array.from(ocultas)
      .map((id) => graph.nodesById.get(id))
      .filter((n): n is GraphNode => Boolean(n))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [graph.nodesById, ocultas]);

  const hasActiveFilters =
    filters.searchQuery.trim() !== "" ||
    filters.secretariaId !== "all" ||
    filters.department !== "all" ||
    filters.originFilter !== "all" ||
    filters.minConfidence !== "all" ||
    filters.showRejected ||
    regrasDeLigacoesLigadas(filters.regrasLigacoes) ||
    filters.entityTypes.size < KNOWLEDGE_ENTITY_TYPES.length ||
    filters.relationTypes.size < KNOWLEDGE_RELATION_TYPES.length ||
    ocultas.size > 0;

  const toggleEntityType = (type: KnowledgeEntityType) => {
    setFilters((prev) => {
      const next = new Set(prev.entityTypes);
      if (next.has(type)) {
        if (next.size > 1) next.delete(type);
      } else {
        next.add(type);
      }
      return { ...prev, entityTypes: next };
    });
  };

  const toggleRelationType = (type: KnowledgeRelationType) => {
    setFilters((prev) => {
      const next = new Set(prev.relationTypes);
      if (next.has(type)) {
        if (next.size > 1) next.delete(type);
      } else {
        next.add(type);
      }
      return { ...prev, relationTypes: next };
    });
  };

  return (
    <aside
      className="w-76 bg-white border-r border-slate-200 flex flex-col shrink-0 h-full overflow-hidden"
      data-testid="intelligence-filter-panel"
    >
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-blue-600" />
          <span className="text-xs font-black uppercase tracking-wider text-slate-700">
            Exploração e Filtros
          </span>
        </div>
        <div className="flex items-center gap-1">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              data-testid="btn-reset-graph-filters"
              className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 px-2 py-1 rounded-lg hover:bg-blue-50 transition cursor-pointer"
              title="Restaurar todos os filtros"
            >
              <RotateCcw className="w-3 h-3" />
              Limpar
            </button>
          )}
          <button
            type="button"
            onClick={onCollapse}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            title="Recolher painel de filtros"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Busca por entidades */}
        <div className="space-y-2">
          <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
            Buscar Entidade ou POPI
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={filters.searchQuery}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
              }
              placeholder="Ex: SEI, Financeiro, Lei..."
              data-testid="input-graph-search"
              className="w-full pl-8 pr-7 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:bg-white transition"
            />
            {filters.searchQuery && (
              <button
                type="button"
                onClick={() =>
                  setFilters((prev) => ({ ...prev, searchQuery: "" }))
                }
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
              >
                ×
              </button>
            )}
          </div>

          {quickSearchMatches.length > 0 && (
            <div className="border border-slate-200 rounded-xl bg-slate-50/70 divide-y divide-slate-100 overflow-hidden">
              {quickSearchMatches.map((node) => {
                const meta = ENTITY_TYPE_META[node.entity_type];
                return (
                  <div
                    key={node.id}
                    className="w-full px-3 py-2 hover:bg-blue-50/70 transition flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => onFocusNode(node.id)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="text-xs font-semibold text-slate-700 truncate">
                        {node.name}
                      </span>
                    </button>
                    <span className="text-[10px] text-slate-400 font-medium shrink-0">
                      {meta.label.split(" ")[0]}
                    </span>
                    <button
                      type="button"
                      data-testid={`btn-ocultar-busca-${node.id}`}
                      title="Ocultar do grafo"
                      onClick={() => onHideNode(node.id)}
                      className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white transition cursor-pointer shrink-0"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {nosDoRecorte.length > 0 && (
          <div className="space-y-2" data-testid="grafo-mais-conectados">
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
              Mais conectados
            </label>
            <div
              className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl"
              data-testid="grafo-criterio-mais-conectados"
            >
              {(
                [
                  { val: "popis", label: "Por POPIs" },
                  { val: "ligacoes", label: "Por ligações" },
                ] as const
              ).map((opt) => {
                const active = criterioMaisConectados === opt.val;
                return (
                  <button
                    key={opt.val}
                    type="button"
                    data-testid={`btn-criterio-${opt.val}`}
                    onClick={() =>
                      setFilters((prev) => ({
                        ...prev,
                        criterioMaisConectados: opt.val as CriterioMaisConectados,
                      }))
                    }
                    className={`py-1.5 text-[11px] font-bold rounded-lg transition cursor-pointer ${
                      active
                        ? "bg-white text-blue-700 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={incluirProcedimentosNoRanking}
                onChange={(e) =>
                  setFilters((prev) => ({
                    ...prev,
                    incluirProcedimentosNoRanking: e.target.checked,
                  }))
                }
                data-testid="chk-incluir-procedimentos-ranking"
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Incluir procedimentos</span>
            </label>
            {maisConectados.length > 0 ? (
              <div className="border border-slate-200 rounded-xl bg-slate-50/70 divide-y divide-slate-100 overflow-hidden">
                {maisConectados.map((item, index) => {
                  const meta = ENTITY_TYPE_META[item.entity_type];
                  const destaque =
                    criterioMaisConectados === "popis"
                      ? rotuloPopisDoItem(item.popis)
                      : String(item.grau);
                  return (
                    <div
                      key={item.id}
                      className="w-full px-3 py-2 hover:bg-blue-50/70 transition flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onFocusNode(item.id)}
                        data-testid={`grafo-mais-conectado-${item.id}`}
                        title={textoDoItemMaisConectado(item, criterioMaisConectados)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span className="text-[10px] font-black text-slate-400 tabular-nums w-4 shrink-0">
                          {index + 1}
                        </span>
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span className="text-xs font-semibold text-slate-700 truncate" title={item.name}>
                          {item.name}
                        </span>
                      </button>
                      <span
                        className="text-[10px] text-slate-700 font-bold tabular-nums shrink-0"
                        data-testid={`grafo-mais-conectado-valor-${item.id}`}
                      >
                        {destaque}
                      </span>
                      {criterioMaisConectados === "popis" && (
                        <span
                          className="text-[10px] text-slate-400 font-medium tabular-nums shrink-0"
                          title={`${item.grau} ligações neste recorte`}
                        >
                          {item.grau}
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid={`btn-ocultar-ranking-${item.id}`}
                        title="Ocultar do grafo"
                        onClick={() => onHideNode(item.id)}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white transition cursor-pointer shrink-0"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Nenhuma entidade entra neste critério no recorte visível.
              </p>
            )}
          </div>
        )}

        <div className="space-y-2" data-testid="grafo-entidades-ocultas">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
              Ocultar do grafo
            </label>
            {entidadesOcultas.length > 0 && (
              <button
                type="button"
                data-testid="btn-mostrar-todas-ocultas"
                onClick={onRestoreAllHidden}
                className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
              >
                Mostrar todas
              </button>
            )}
          </div>
          <p className="text-[10px] text-slate-500 leading-relaxed">
            Só nesta sessão. O Catálogo e os dados da organização continuam iguais.
          </p>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={hideSearchQuery}
              onChange={(e) => setHideSearchQuery(e.target.value)}
              placeholder="Buscar entidade para ocultar..."
              data-testid="input-ocultar-entidade"
              className="w-full pl-8 pr-7 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:bg-white transition"
            />
            {hideSearchQuery && (
              <button
                type="button"
                onClick={() => setHideSearchQuery("")}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs font-bold cursor-pointer"
              >
                ×
              </button>
            )}
          </div>
          {hideSearchMatches.length > 0 && (
            <div className="border border-slate-200 rounded-xl bg-slate-50/70 divide-y divide-slate-100 overflow-hidden">
              {hideSearchMatches.map((node) => {
                const meta = ENTITY_TYPE_META[node.entity_type];
                return (
                  <div
                    key={node.id}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="text-xs font-semibold text-slate-700 truncate">
                        {node.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid={`btn-ocultar-filtro-${node.id}`}
                      title="Ocultar do grafo"
                      onClick={() => onHideNode(node.id)}
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      Ocultar
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {entidadesOcultas.length > 0 && (
            <div className="flex flex-wrap gap-1.5" data-testid="grafo-chips-ocultas">
              {entidadesOcultas.map((node) => (
                <span
                  key={node.id}
                  data-testid={`chip-oculta-${node.id}`}
                  className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700"
                >
                  <EyeOff className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate" title={node.name}>
                    {node.name}
                  </span>
                  <button
                    type="button"
                    data-testid={`btn-restaurar-oculta-${node.id}`}
                    title={`Mostrar ${node.name} no grafo`}
                    onClick={() => onRestoreNode(node.id)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <FiltroMinimoLigacoes
          regras={filters.regrasLigacoes}
          aoAdicionar={(tipo, minimo) =>
            setFilters((prev) => ({ ...prev, regrasLigacoes: definirRegraDeLigacoes(prev.regrasLigacoes, tipo, minimo) }))
          }
          aoRemover={(tipo) => setFilters((prev) => ({ ...prev, regrasLigacoes: removerRegraDeLigacoes(prev.regrasLigacoes, tipo) }))}
          variante="grafo"
          idDoTeste="grafo-filtro-minimo-ligacoes"
        />

        {/* Filtro por Secretaria / Setor */}
        <div className="space-y-2.5">
          <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
            Secretaria / Unidade
          </label>
          <SearchableSelect
            value={filters.secretariaId}
            onChange={(val) =>
              setFilters((prev) => ({
                ...prev,
                secretariaId: val,
                department: "all",
              }))
            }
            topOptions={[{ value: "all", label: "Todas as Secretarias" }]}
            options={secretariaOptions}
            searchPlaceholder="Filtrar secretaria..."
            triggerClassName="w-full bg-slate-50 border border-slate-200 rounded-xl text-xs h-9 px-3 focus:outline-none focus:border-blue-500 text-slate-700 font-semibold"
          />

          {departmentOptions.length > 0 && (
            <SearchableSelect
              value={filters.department}
              onChange={(val) =>
                setFilters((prev) => ({ ...prev, department: val }))
              }
              topOptions={[{ value: "all", label: "Todos os Setores / Deptos." }]}
              options={departmentOptions}
              searchPlaceholder="Filtrar setor..."
              triggerClassName="w-full bg-slate-50 border border-slate-200 rounded-xl text-xs h-9 px-3 focus:outline-none focus:border-blue-500 text-slate-700 font-medium"
            />
          )}
        </div>

        {/* Origem da Relação (Documentada vs Inferida) */}
        <div className="space-y-2">
          <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
            Natureza das Relações
          </label>
          <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
            {(
              [
                { val: "all", label: "Todas" },
                { val: "documented", label: "Documentadas" },
                { val: "inferred", label: "Inferidas IA" },
              ] as const
            ).map((opt) => {
              const active = filters.originFilter === opt.val;
              return (
                <button
                  key={opt.val}
                  type="button"
                  data-testid={`btn-origin-${opt.val}`}
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, originFilter: opt.val }))
                  }
                  className={`py-1.5 text-[11px] font-bold rounded-lg transition cursor-pointer ${
                    active
                      ? "bg-white text-blue-700 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div
            className="flex items-center gap-3 pt-1 text-[10px] font-semibold text-slate-500"
            data-testid="grafo-estilos-relacao"
          >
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

        {/* Nível de Confiança */}
        <div className="space-y-2">
          <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
            Confiança Mínima
          </label>
          <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
            {(
              [
                { val: "all", label: "Todas" },
                { val: "medio", label: "Média+" },
                { val: "alto", label: "Alta (≥78%)" },
              ] as const
            ).map((opt) => {
              const active = filters.minConfidence === opt.val;
              return (
                <button
                  key={opt.val}
                  type="button"
                  data-testid={`btn-confidence-${opt.val}`}
                  onClick={() =>
                    setFilters((prev) => ({ ...prev, minConfidence: opt.val }))
                  }
                  className={`py-1.5 text-[11px] font-bold rounded-lg transition cursor-pointer ${
                    active
                      ? "bg-white text-blue-700 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Categorias de Entidades */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Categorias de Entidades
            </span>
            <button
              type="button"
              onClick={() =>
                setFilters((prev) => ({
                  ...prev,
                  entityTypes: new Set(KNOWLEDGE_ENTITY_TYPES),
                }))
              }
              className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
            >
              Todas
            </button>
          </div>
          <div className="space-y-1">
            {KNOWLEDGE_ENTITY_TYPES.map((type) => {
              const meta = ENTITY_TYPE_META[type];
              const count = entityCounts.get(type) || 0;
              const checked = filters.entityTypes.has(type);
              const aValidar = pendentes[type] || 0;

              return (
                <button
                  key={type}
                  type="button"
                  data-testid={`filter-entity-${type}`}
                  title={formatEntityTypeTooltip(type, meta.label)}
                  onClick={() => toggleEntityType(type)}
                  className={`w-full flex flex-col items-stretch gap-0.5 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer ${
                    checked
                      ? "bg-slate-50 text-slate-800 font-semibold border border-slate-200/80"
                      : "text-slate-400 hover:bg-slate-50/50 border border-transparent"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 transition-opacity"
                        style={{
                          backgroundColor: meta.color,
                          opacity: checked ? 1 : 0.3,
                        }}
                      />
                      <span className="truncate">{meta.pluralLabel}</span>
                    </span>
                    <span
                      className="text-[10px] font-mono font-bold text-slate-400 tabular-nums shrink-0"
                      data-testid={`filter-entity-count-${type}`}
                      title="Quantidade desta categoria no grafo"
                    >
                      {count}
                    </span>
                  </span>
                  {aValidar > 0 && (
                    <span
                      className="pl-[18px] text-left text-[10px] font-bold text-amber-700"
                      data-testid={`filter-entity-pendentes-${type}`}
                      title="Entidades ativas desta categoria, no Catálogo que você pode ver, ainda a validar"
                    >
                      {aValidar} a validar no Catálogo
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tipos de Relacionamento (expansível para manter o painel limpo) */}
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowRelationsSection((v) => !v)}
            className="w-full flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <span>
              Tipos de Relacionamento ({filters.relationTypes.size}/
              {KNOWLEDGE_RELATION_TYPES.length})
            </span>
            {showRelationsSection ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {showRelationsSection && (
            <div className="space-y-1 pt-1">
              <div className="flex justify-end pb-1">
                <button
                  type="button"
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      relationTypes: new Set(KNOWLEDGE_RELATION_TYPES),
                    }))
                  }
                  className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                >
                  Selecionar todos
                </button>
              </div>
              {KNOWLEDGE_RELATION_TYPES.map((relType) => {
                const meta = RELATION_TYPE_META[relType];
                const count = relationCounts.get(relType) || 0;
                const checked = filters.relationTypes.has(relType);
                return (
                  <button
                    key={relType}
                    type="button"
                    onClick={() => toggleRelationType(relType)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer ${
                      checked
                        ? "bg-slate-50 text-slate-700 font-semibold border border-slate-200/80"
                        : "text-slate-400 hover:bg-slate-50/50 border border-transparent"
                    }`}
                  >
                    <span className="truncate">{meta.label}</span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <label className="flex items-center gap-2 pt-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filters.showRejected}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  showRejected: e.target.checked,
                }))
              }
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>Exibir entidades e relações rejeitadas</span>
          </label>
        </div>
      </div>
    </aside>
  );
}

export default memo(IntelligenceFilterPanel);
