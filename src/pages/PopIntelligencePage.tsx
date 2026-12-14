import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { linkEhDoCatalogo } from "../utils/linkEntidade";
import { AlertCircle, X } from "lucide-react";
import { usePopiData } from "../contexts/PopiDataContext";
import {
  PopIntelligenceProvider,
  usePopIntelligence,
} from "../contexts/PopIntelligenceContext";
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
import { CatalogoProvider, useCatalogo } from "../contexts/CatalogoContext";
import CatalogoEntidadesPanel from "../components/intelligence/CatalogoEntidadesPanel";
import { PERSPECTIVE_META } from "../constants/intelligencePerspectives";
import {
  KNOWLEDGE_ENTITY_TYPES,
  type DiagnosticView,
  type KnowledgeEntityType,
} from "../types/intelligence";
import { computePerspectiveInsights } from "../utils/perspectiveInsights";
import { passaRegrasNaVistaDoGrafo } from "../utils/minimoLigacoes";

function PopIntelligenceWorkspace() {
  const { formSecretarias, syncingCloud } = usePopiData();
  const { recarregar: recarregarCatalogo } = useCatalogo();
  const {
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

  const estavaAnalisando = useRef(false);
  useEffect(() => {
    if (progress.running) {
      estavaAnalisando.current = true;
      return;
    }
    if (!estavaAnalisando.current) return;
    estavaAnalisando.current = false;
    const timer = window.setTimeout(() => void recarregarCatalogo({ silencioso: true }), 1500);
    return () => window.clearTimeout(timer);
  }, [progress.running, recarregarCatalogo]);

  const [leftCollapsed, setLeftCollapsed] = useState(false);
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

  const legendNodes = useMemo(() => {
    const allowed = PERSPECTIVE_META[perspective].entityTypes;
    const doGrafo = graph.nodes.filter((n) =>
      passaRegrasNaVistaDoGrafo(n.id, n.entity_type, n.degree, filters.regrasLigacoes, idsNaVista, filters.entityTypes)
    );
    if (allowed.length === 0) return doGrafo;
    return doGrafo.filter((n) => allowed.includes(n.entity_type));
  }, [graph.nodes, perspective, filters.regrasLigacoes, filters.entityTypes, idsNaVista]);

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

  const handleToggleLegendCategory = useCallback(
    (type: KnowledgeEntityType, solo?: boolean) => {
      setFilters((prev) => {
        if (solo) {
          return { ...prev, entityTypes: new Set<KnowledgeEntityType>([type]) };
        }
        const next = new Set(prev.entityTypes);
        if (next.has(type)) {
          if (next.size > 1) next.delete(type);
        } else {
          next.add(type);
        }
        return { ...prev, entityTypes: next };
      });
    },
    [setFilters]
  );

  const handleResetLegendCategories = useCallback(() => {
    setFilters((prev) => ({
      ...prev,
      entityTypes: new Set(KNOWLEDGE_ENTITY_TYPES),
    }));
  }, [setFilters]);

  if ((loading || syncingCloud) && graph.nodes.length === 0) {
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
          ? "fixed inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden"
          : "flex-1 flex flex-col h-full overflow-hidden"
      }
      data-testid="pop-intelligence-workspace"
    >
      <div className="px-4 py-2 bg-white border-b border-slate-200 shrink-0 flex items-center gap-3">
        <OrgFilter compact />
        <span className="text-[11px] text-slate-500">
          O grafo e os diagnósticos consideram só os procedimentos desta organização.
        </span>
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
              secretarias={formSecretarias}
              filters={filters}
              setFilters={setFilters}
              onResetFilters={resetFilters}
              onFocusNode={handleFocusNode}
              onCollapse={() => setLeftCollapsed(true)}
            />
          )}

          <KnowledgeGraphCanvas
            allNodes={legendNodes}
            subgraph={subgraph}
            metrics={graph.metrics}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            highlightActive={highlightNodeIds.length > 0}
            activeEntityTypes={filters.entityTypes}
            leftCollapsed={leftCollapsed}
            isFullscreen={isFullscreen}
            isAnalyzing={progress.running}
            onExpandLeftPanel={() => setLeftCollapsed(false)}
            onToggleFullscreen={() => setIsFullscreen((v) => !v)}
            onSelectNode={selectNode}
            onSelectEdge={selectEdge}
            onClearSelection={clearSelection}
            onToggleLegendCategory={handleToggleLegendCategory}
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
  return (
    <CatalogoProvider>
      <PopIntelligenceProvider>
        <PopIntelligenceWorkspace />
      </PopIntelligenceProvider>
    </CatalogoProvider>
  );
}
