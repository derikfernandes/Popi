import React, { memo } from "react";
import { BookOpen, ClipboardList, Network, Sparkles } from "lucide-react";
import {
  PERSPECTIVE_META,
  PERSPECTIVE_ORDER,
} from "../../constants/intelligencePerspectives";
import type { PerspectiveId } from "../../types/intelligence";
import type { PerspectiveInsight } from "../../utils/perspectiveInsights";

export type IntelligenceMainView = "grafo" | "diagnosticos" | "catalogo";

interface IntelligencePerspectiveBarProps {
  perspective: PerspectiveId;
  onChangePerspective: (perspective: PerspectiveId) => void;
  mainView: IntelligenceMainView;
  onChangeMainView: (view: IntelligenceMainView) => void;
  openDiagnosticsCount: number;
  insights: PerspectiveInsight[];
  onHighlightNodes: (nodeIds: string[]) => void;
  canGenerate: boolean;
  isRunning: boolean;
  onGenerateDiagnostics: () => void;
  scopeLabel?: string;
}

function IntelligencePerspectiveBar({
  perspective,
  onChangePerspective,
  mainView,
  onChangeMainView,
  openDiagnosticsCount,
  insights,
  onHighlightNodes,
  canGenerate,
  isRunning,
  onGenerateDiagnostics,
  scopeLabel,
}: IntelligencePerspectiveBarProps) {
  const meta = PERSPECTIVE_META[perspective];

  return (
    <div
      className="bg-white border-b border-slate-200 px-4 lg:px-6 py-2 shrink-0"
      data-testid="intelligence-perspective-bar"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Perspectivas de análise"
          className="flex items-center gap-1 overflow-x-auto pb-0.5 -mb-0.5"
        >
          {PERSPECTIVE_ORDER.map((id) => {
            const item = PERSPECTIVE_META[id];
            const active = id === perspective;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`perspective-tab-${id}`}
                title={item.description}
                onClick={() => onChangePerspective(id)}
                className={`h-8 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              data-testid="main-view-grafo"
              onClick={() => onChangeMainView("grafo")}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                mainView === "grafo"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Grafo
            </button>
            <button
              type="button"
              data-testid="main-view-diagnosticos"
              onClick={() => onChangeMainView("diagnosticos")}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                mainView === "diagnosticos"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Diagnósticos
              {openDiagnosticsCount > 0 && (
                <span className="bg-blue-100 text-blue-700 text-[10px] font-extrabold px-1.5 rounded-full">
                  {openDiagnosticsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="main-view-catalogo"
              onClick={() => onChangeMainView("catalogo")}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                mainView === "catalogo"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Catálogo
            </button>
          </div>

          <button
            type="button"
            id="btn-generate-diagnostics"
            onClick={onGenerateDiagnostics}
            disabled={!canGenerate || isRunning}
            title={
              canGenerate
                ? `Gera o diagnóstico organizacional com IA para: ${scopeLabel || "todas as áreas visíveis"}`
                : "Analise ao menos um procedimento para gerar diagnósticos"
            }
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Gerar diagnóstico
          </button>
        </div>
      </div>

      {perspective !== "geral" && mainView === "grafo" && (
        <div
          className="mt-2 flex flex-col lg:flex-row lg:items-center gap-x-4 gap-y-1.5 text-xs"
          data-testid="perspective-insights"
        >
          <p className="text-slate-500 font-medium lg:max-w-md">
            <span className="font-bold text-slate-700">{meta.label}.</span> {meta.description}
          </p>
          {insights.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {insights.map((item) => {
                const clickable = Boolean(item.nodeIds && item.nodeIds.length > 0);
                const content = (
                  <>
                    <span className="text-slate-500">{item.label}</span>
                    <span className="font-black text-slate-800">{item.value}</span>
                  </>
                );
                return clickable ? (
                  <button
                    key={item.id}
                    type="button"
                    title={item.hint ? `${item.hint} Clique para destacar no grafo.` : "Clique para destacar no grafo."}
                    onClick={() => onHighlightNodes(item.nodeIds!)}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer"
                  >
                    {content}
                  </button>
                ) : (
                  <span
                    key={item.id}
                    title={item.hint}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-100 bg-slate-50/60"
                  >
                    {content}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default memo(IntelligencePerspectiveBar);
