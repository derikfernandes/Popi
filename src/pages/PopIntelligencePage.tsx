import React, { useCallback, useEffect, useMemo, useState } from "react";
import { linkEhDoCatalogo } from "../utils/linkEntidade";
import { ocultarEntidadeDoGrafo, restaurarEntidadeDoGrafo } from "../utils/knowledgeGraph";
import { AlertCircle, ChevronDown, PanelTopClose, X } from "lucide-react";
import { usePopiData } from "../contexts/PopiDataContext";
import { usePopIntelligence } from "../contexts/PopIntelligenceContext";
import PageLoading from "../components/PageLoading";
import OrgFilter from "../components/OrgFilter";
import IntelligenceTopMetrics from "../components/intelligence/IntelligenceTopMetrics";
import IntelligenceFilterPanel from "../components/intelligence/IntelligenceFilterPanel";
import KnowledgeGraphCanvas from "../components/intelligence/KnowledgeGraphCanvas";
import IntelligenceDetailPanel from "../components/intelligence/IntelligenceDetailPanel";
import IntelligenceScopeModal from "../components/intelligence/IntelligenceScopeModal";
import IntelligencePerspectiveBar, {
  type IntelligenceMainView,
} from "../components/intelligence/IntelligencePerspectiveBar";
import IntelligenceDiagnosticsPanel from "../components/intelligence/IntelligenceDiagnosticsPanel";
import { useCatalogo } from "../contexts/CatalogoContext";
import CatalogoEntidadesPanel from "../components/intelligence/CatalogoEntidadesPanel";
import {
  KNOWLEDGE_ENTITY_TYPES,
  type DiagnosticView,
} from "../types/intelligence";
import { computePerspectiveInsights } from "../utils/perspectiveInsights";

function PopIntelligenceWorkspace() {
  const { formSecretarias, syncingCloud } = usePopiData();
  const { pendentes } = useCatalogo();
  const {
    ativar,
    loading,
    graph,
    subgraph,
    popiStatuses,
    filters,
    setFilters,
    resetFilters,
    selectedNodeId,
    selectedEdgeId,
    selectedNode,
    selectedEdge,
    selectNode,
    selectEdge,
    clearSelection,
    progress,
    dismissProgressError,
    cancelAnalysis,
    analyzePopisByIds,
    analyzePendingOrOutdatedPopis,
    runTransversalLinkingOnly,
    validateRelation,
    clearValidation,
    perspective,
    setPerspective,
    diagnosticViews,
    highlightNodeIds,
    highlightNodes,
    runDiagnostics,
    validateDiagnostic,
    lastDiagnosticsNote,
    diagnosticScope,
    diagnosticScopeOptions,
    setDiagnosticScope,
  } = usePopIntelligence();

  const [hidratacaoPedida, setHidratacaoPedida] = useState(false);
  useEffect(() => {
    ativar();
    setHidratacaoPedida(true);
  }, [ativar]);

  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showScopeModal, setShowScopeModal] = useState(false);
  const [focusRequestNodeId, setFocusRequestNodeId] = useState<string | null>(null);
  const [mainView, setMainView] = useState<IntelligenceMainView>(() =>
    linkEhDoCatalogo(window.location.search) ? "catalogo" : "grafo"
  );
  const [selectedDiagnosticId, setSelectedDiagnosticId] = useState<string | null>(null);

  const perspectiveInsights = useMemo(
    () => computePerspectiveInsights(graph, diagnosticViews, perspective),
    [graph, diagnosticViews, perspective]
  );

  const idsNaVista = useMemo(() => new Set(subgraph.nodes.map((n) => n.id)), [subgraph.nodes]);

  const openDiagnosticsCount = useMemo(
    () => diagnosticViews.filter((d) => d.validation_status !== "rejected").length,
    [diagnosticViews]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showScopeModal) {
          setShowScopeModal(false);
        } else if (isFullscreen) {
          setIsFullscreen(false);
        } else if (selectedNodeId || selectedEdgeId) {
          clearSelection();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showScopeModal, isFullscreen, selectedNodeId, selectedEdgeId, clearSelection]);

  const handleFocusNode = useCallback(
    (nodeId: string) => {
      selectNode(nodeId, { noToggle: true });
      setFocusRequestNodeId(nodeId);
    },
    [selectNode]
  );

  const handleFocusNodeFromDiagnostic = useCallback(
    (nodeId: string) => {
      setMainView("grafo");
      handleFocusNode(nodeId);
    },
    [handleFocusNode]
  );

  const handleOpenDiagnostic = useCallback((diagnosticId: string) => {
    setSelectedDiagnosticId(diagnosticId);
    setMainView("diagnosticos");
  }, []);

  const handleGenerateDiagnostics = useCallback(() => {
    setMainView("diagnosticos");
    void runDiagnostics();
  }, [runDiagnostics]);

  const handleDiagnoseProcedure = useCallback(
    (popiId: string) => {
      setMainView("diagnosticos");
      void runDiagnostics({ focusPopiId: popiId });
    },
    [runDiagnostics]
  );

  const handleHighlightDiagnostic = useCallback(
    (view: DiagnosticView) => {
      resetFilters();
      setMainView("grafo");
      highlightNodes(view.related_nodes.map((n) => n.id));
    },
    [resetFilters, highlightNodes]
  );

  const handleResetLegendCategories = useCallback(() => {
    setFilters((prev) => ({
      ...prev,
      entityTypes: new Set(KNOWLEDGE_ENTITY_TYPES),
    }));
  }, [setFilters]);

  const handleHideNode = useCallback(
    (nodeId: string) => {
      setFilters((prev) => ({
        ...prev,
        hiddenNodeIds: ocultarEntidadeDoGrafo(prev.hiddenNodeIds, nodeId),
      }));
    },
    [setFilters]
  );

  const handleRestoreNode = useCallback(
    (nodeId: string) => {
      setFilters((prev) => ({
        ...prev,
        hiddenNodeIds: restaurarEntidadeDoGrafo(prev.hiddenNodeIds, nodeId),
      }));
    },
    [setFilters]
  );

  const handleRestoreAllHidden = useCallback(() => {
    setFilters((prev) => ({ ...prev, hiddenNodeIds: new Set<string>() }));
  }, [setFilters]);

  useEffect(() => {
    const ocultas = filters.hiddenNodeIds;
    if (!ocultas || ocultas.size === 0) return;
    if (selectedNodeId && ocultas.has(selectedNodeId)) {
      clearSelection();
      return;
    }
    if (selectedEdge && (ocultas.has(selectedEdge.source) || ocultas.has(selectedEdge.target))) {
      clearSelection();
    }
  }, [filters.hiddenNodeIds, selectedNodeId, selectedEdge, clearSelection]);

  useEffect(() => {
    if (filters.showRejected) return;
    if (selectedNode?.validation_status === "rejected") {
      clearSelection();
      return;
    }
    if (selectedEdge) {
      const origem = graph.nodesById.get(selectedEdge.source);
      const destino = graph.nodesById.get(selectedEdge.target);
      if (origem?.validation_status === "rejected" || destino?.validation_status === "rejected") {
        clearSelection();
      }
    }
  }, [filters.showRejected, selectedNode, selectedEdge, graph.nodesById, clearSelection]);

  if ((!hidratacaoPedida || loading || syncingCloud) && graph.nodes.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <PageLoading label="Carregando Central POP Intelligence..." />
      </div>
    );
  }

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden relative"
          : "flex-1 flex flex-col h-full overflow-hidden relative"
      }
      data-testid="pop-intelligence-workspace"
    >
      {headerCollapsed ? (
        <button
          type="button"
          onClick={() => setHeaderCollapsed(false)}
          data-testid="btn-expand-intelligence-header"
          title="Mostrar organização, métricas e abas"
          className="absolute top-1.5 left-1/2 z-30 -translate-x-1/2 inline-flex items-center gap-1.5 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-white transition cursor-pointer"
        >
          <ChevronDown className="w-3.5 h-3.5 text-blue-600" />
          <span>Mostrar topo</span>
        </button>
      ) : (
        <div data-testid="intelligence-header-block">
          <div className="px-4 py-2 bg-white border-b border-slate-200 shrink-0 flex items-center gap-3">
            <OrgFilter compact />
            <span className="text-[11px] text-slate-500 flex-1 min-w-0">
              O grafo e os diagnósticos consideram só os procedimentos desta organização.
            </span>
            <button
              type="button"
              onClick={() => setHeaderCollapsed(true)}
              data-testid="btn-collapse-intelligence-header"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer shrink-0"
              title="Recolher cabeçalho"
            >
              <PanelTopClose className="w-4 h-4" />
            </button>
          </div>

          {/* Área A: Indicadores Superiores com dados reais */}
          <IntelligenceTopMetrics
            metrics={graph.metrics}
            progress={progress}
            onAnalyzePending={analyzePendingOrOutdatedPopis}
            onOpenScopeModal={() => setShowScopeModal(true)}
            onCancelAnalysis={cancelAnalysis}
          />

          <IntelligencePerspectiveBar
            perspective={perspective}
            onChangePerspective={setPerspective}
            mainView={mainView}
            onChangeMainView={setMainView}
            openDiagnosticsCount={openDiagnosticsCount}
            insights={perspectiveInsights}
            onHighlightNodes={highlightNodes}
            canGenerate={graph.metrics.analyzedProceduresCount > 0}
            isRunning={progress.running}
            onGenerateDiagnostics={handleGenerateDiagnostics}
            scopeLabel={diagnosticScope.label}
          />
        </div>
      )}

      {/* Alerta de erro de processamento IA (se houver) */}
      {progress.error && (
        <div className="bg-rose-50 border-b border-rose-200 px-5 py-2 flex items-center justify-between gap-3 text-xs text-rose-800 shrink-0">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{progress.error}</span>
          </div>
          <button
            type="button"
            onClick={dismissProgressError}
            className="p-1 rounded hover:bg-rose-100 text-rose-700 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {mainView === "catalogo" ? (
        <CatalogoEntidadesPanel />
      ) : mainView === "diagnosticos" ? (
        <IntelligenceDiagnosticsPanel
          views={diagnosticViews}
          perspective={perspective}
          selectedDiagnosticId={selectedDiagnosticId}
          onSelectDiagnostic={setSelectedDiagnosticId}
          isRunning={progress.running}
          canGenerate={graph.metrics.analyzedProceduresCount > 0}
          lastNote={lastDiagnosticsNote}
          scope={diagnosticScope}
          scopeOptions={diagnosticScopeOptions}
          onChangeScope={setDiagnosticScope}
          onGenerate={handleGenerateDiagnostics}
          onHighlightInGraph={handleHighlightDiagnostic}
          onFocusNode={handleFocusNodeFromDiagnostic}
          onValidate={validateDiagnostic}
          onClearValidation={clearValidation}
        />
      ) : (
        // Workspace central: Área B (esquerda) + Área C (grafo central) + Área D (direita)
        <div className="flex-1 flex overflow-hidden relative">
          {!leftCollapsed && (
            <IntelligenceFilterPanel
              graph={graph}
              idsNaVista={idsNaVista}
              nosDoRecorte={subgraph.nodes}
              arestasDoRecorte={subgraph.edges}
              secretarias={formSecretarias}
              filters={filters}
              setFilters={setFilters}
              onResetFilters={resetFilters}
              onFocusNode={handleFocusNode}
              onHideNode={handleHideNode}
              onRestoreNode={handleRestoreNode}
              onRestoreAllHidden={handleRestoreAllHidden}
              onCollapse={() => setLeftCollapsed(true)}
              pendentes={pendentes}
            />
          )}

          <KnowledgeGraphCanvas
            subgraph={subgraph}
            metrics={graph.metrics}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            highlightActive={highlightNodeIds.length > 0}
            leftCollapsed={leftCollapsed}
            headerCollapsed={headerCollapsed}
            hiddenCount={filters.hiddenNodeIds?.size || 0}
            criterioMaisConectados={filters.criterioMaisConectados}
            incluirProcedimentosNoRanking={filters.incluirProcedimentosNoRanking}
            isFullscreen={isFullscreen}
            isAnalyzing={progress.running}
            onExpandLeftPanel={() => setLeftCollapsed(false)}
            onToggleFullscreen={() => setIsFullscreen((v) => !v)}
            onSelectNode={selectNode}
            onSelectEdge={selectEdge}
            onClearSelection={clearSelection}
            onResetLegendCategories={handleResetLegendCategories}
            onAnalyzeEmptyState={analyzePendingOrOutdatedPopis}
            onOpenScopeModal={() => setShowScopeModal(true)}
            focusRequestNodeId={focusRequestNodeId}
            onFocusHandled={() => setFocusRequestNodeId(null)}
          />

          <IntelligenceDetailPanel
            graph={graph}
            selectedNode={selectedNode}
            selectedEdge={selectedEdge}
            onClose={clearSelection}
            onSelectNode={handleFocusNode}
            onHideNode={handleHideNode}
            onSelectEdge={selectEdge}
            onValidateRelation={validateRelation}
            onClearValidation={clearValidation}
            diagnosticViews={diagnosticViews}
            diagnosticsRunning={progress.running}
            onOpenDiagnostic={handleOpenDiagnostic}
            onDiagnoseProcedure={handleDiagnoseProcedure}
          />
        </div>
      )}

      {showScopeModal && (
        <IntelligenceScopeModal
          statuses={popiStatuses}
          isRunning={progress.running}
          onClose={() => setShowScopeModal(false)}
          onAnalyzeIds={analyzePopisByIds}
          onRunTransversalOnly={runTransversalLinkingOnly}
        />
      )}
    </div>
  );
}

export default function PopIntelligencePage() {
  return <PopIntelligenceWorkspace />;
}
