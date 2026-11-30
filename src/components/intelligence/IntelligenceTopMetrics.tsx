import React, { memo } from "react";
import {
  Network,
  FileCheck2,
  Share2,
  Building2,
  GitCompareArrows,
  Lightbulb,
  Sparkles,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { IntelligenceMetrics } from "../../types/intelligence";
import type { AnalysisProgressState } from "../../contexts/PopIntelligenceContext";

interface IntelligenceTopMetricsProps {
  metrics: IntelligenceMetrics;
  progress: AnalysisProgressState;
  onAnalyzePending: () => void;
  onOpenScopeModal: () => void;
  onCancelAnalysis: () => void;
}

function IntelligenceTopMetrics({
  metrics,
  progress,
  onAnalyzePending,
  onOpenScopeModal,
  onCancelAnalysis,
}: IntelligenceTopMetricsProps) {
  const pendingCount = Math.max(
    0,
    metrics.eligibleProceduresCount - metrics.analyzedProceduresCount
  );
  const needsAttentionCount = pendingCount + metrics.outdatedProceduresCount;

  const kpis = [
    {
      id: "kpi-analyzed-popis",
      label: "Procedimentos",
      fullLabel: "Procedimentos analisados pela IA",
      value: `${metrics.analyzedProceduresCount}`,
      sub: `de ${metrics.eligibleProceduresCount} ativos`,
      icon: FileCheck2,
      iconBg: "bg-blue-50 text-blue-600",
    },
    {
      id: "kpi-entities",
      label: "Entidades",
      fullLabel: "Entidades únicas identificadas no grafo",
      value: `${metrics.entitiesCount}`,
      sub: "no grafo",
      icon: Network,
      iconBg: "bg-indigo-50 text-indigo-600",
    },
    {
      id: "kpi-connections",
      label: "Conexões",
      fullLabel: "Conexões documentadas e inferidas identificadas",
      value: `${metrics.connectionsCount}`,
      sub: `${metrics.documentedConnectionsCount} doc · ${metrics.inferredConnectionsCount} IA`,
      icon: Share2,
      iconBg: "bg-cyan-50 text-cyan-600",
    },
    {
      id: "kpi-sectors",
      label: "Setores",
      fullLabel: "Setores e unidades organizacionais relacionados",
      value: `${metrics.relatedSectorsCount}`,
      sub: "relacionados",
      icon: Building2,
      iconBg: "bg-violet-50 text-violet-600",
    },
    {
      id: "kpi-dependencies",
      label: "Dependências",
      fullLabel: "Dependências e conexões entre procedimentos",
      value: `${metrics.procedureDependenciesCount}`,
      sub: "entre POPs",
      icon: GitCompareArrows,
      iconBg: "bg-amber-50 text-amber-600",
    },
    {
      id: "kpi-opportunities",
      label: "Oportunidades",
      fullLabel: "Oportunidades de melhoria identificadas",
      value: `${metrics.improvementOpportunitiesCount}`,
      sub: "identificadas",
      icon: Lightbulb,
      iconBg: "bg-emerald-50 text-emerald-600",
    },
  ];

  return (
    <div
      className="bg-white border-b border-slate-200 px-4 lg:px-6 py-2.5 shrink-0"
      data-testid="intelligence-top-metrics"
    >
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 flex-1">
          {kpis.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.id}
                data-testid={item.id}
                title={item.fullLabel}
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-100 bg-slate-50/60 min-w-0"
              >
                <div className={`p-2 rounded-lg shrink-0 ${item.iconBg}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate">
                    {item.label}
                  </p>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-base font-black text-slate-800 leading-tight">
                      {item.value}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium truncate">
                      {item.sub}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end xl:self-center">
          {progress.running ? (
            <div className="flex items-center gap-2.5 bg-blue-50 border border-blue-200 text-blue-800 px-3 py-1.5 rounded-xl text-xs font-semibold">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
              <div className="max-w-[240px] truncate">
                {progress.currentLabel || "Processando com IA..."}
              </div>
              {progress.totalCount > 1 && (
                <span className="font-mono text-[11px] bg-blue-100 px-1.5 py-0.5 rounded text-blue-700">
                  {progress.completedCount}/{progress.totalCount}
                </span>
              )}
              <button
                type="button"
                onClick={onCancelAnalysis}
                className="p-1 rounded-md hover:bg-blue-100 text-blue-700 transition cursor-pointer"
                title="Cancelar processamento"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={onOpenScopeModal}
                id="btn-open-scope-modal"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                <span>Procedimentos</span>
                {metrics.outdatedProceduresCount > 0 && (
                  <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full">
                    {metrics.outdatedProceduresCount} desatualizado(s)
                  </span>
                )}
              </button>

              {metrics.eligibleProceduresCount > 0 && (
                <button
                  type="button"
                  onClick={
                    needsAttentionCount > 0 ? onAnalyzePending : onOpenScopeModal
                  }
                  id="btn-analyze-intelligence"
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {metrics.analyzedProceduresCount === 0
                      ? "Analisar com IA"
                      : needsAttentionCount > 0
                        ? `Analisar Pendentes (${needsAttentionCount})`
                        : "Reprocessar IA"}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default memo(IntelligenceTopMetrics);
