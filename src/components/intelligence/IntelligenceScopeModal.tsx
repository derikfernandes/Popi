import React, { memo, useMemo, useState } from "react";
import {
  X,
  Search,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertCircle,
  GitCompareArrows,
} from "lucide-react";
import type { PopiIndexStatus } from "../../types/intelligence";
import { normalizePlainText } from "../../utils/entityNormalization";

interface IntelligenceScopeModalProps {
  statuses: PopiIndexStatus[];
  isRunning: boolean;
  onClose: () => void;
  onAnalyzeIds: (ids: string[], options?: { force?: boolean }) => Promise<void>;
  onRunTransversalOnly: () => Promise<void>;
}

function IntelligenceScopeModal({
  statuses,
  isRunning,
  onClose,
  onAnalyzeIds,
  onRunTransversalOnly,
}: IntelligenceScopeModalProps) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "pending" | "analyzed">("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    const pending = statuses
      .filter((s) => s.eligible && s.state !== "up_to_date")
      .map((s) => s.popi.id);
    return new Set(pending);
  });

  const eligibleStatuses = useMemo(
    () => statuses.filter((s) => s.eligible),
    [statuses]
  );

  const filtered = useMemo(() => {
    const q = normalizePlainText(query);
    return eligibleStatuses.filter((item) => {
      if (tab === "pending" && item.state === "up_to_date") return false;
      if (tab === "analyzed" && item.state === "not_analyzed") return false;
      if (!q) return true;
      return normalizePlainText(
        `${item.popi.report_number} ${item.popi.title} ${item.popi.secretaria_name} ${item.popi.department}`
      ).includes(q);
    });
  }, [eligibleStatuses, query, tab]);

  const analyzedCount = eligibleStatuses.filter(
    (s) => s.state !== "not_analyzed"
  ).length;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(new Set(filtered.map((f) => f.popi.id)));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
      data-testid="intelligence-scope-modal"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-black text-slate-900">
              Base de Procedimentos — POP Intelligence
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Analise novos procedimentos, atualize versões editadas ou execute reprocessamento manual.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-3 border-b border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por título, número ou secretaria..."
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl shrink-0">
            {(
              [
                { id: "all", label: `Todos (${eligibleStatuses.length})` },
                {
                  id: "pending",
                  label: `Pendentes (${
                    eligibleStatuses.filter((s) => s.state !== "up_to_date").length
                  })`,
                },
                { id: "analyzed", label: `Analisados (${analyzedCount})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  tab === t.id
                    ? "bg-white text-blue-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Nenhum procedimento encontrado para este filtro.
            </div>
          ) : (
            filtered.map((item) => {
              const checked = selectedIds.has(item.popi.id);
              return (
                <div
                  key={item.popi.id}
                  className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition"
                >
                  <label className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(item.popi.id)}
                      className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-blue-600">
                          {item.popi.report_number}
                        </span>
                        {item.state === "up_to_date" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                            <CheckCircle2 className="w-3 h-3" />
                            Analisado ({item.entitiesCount} entidades)
                          </span>
                        )}
                        {item.state === "outdated" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                            <AlertCircle className="w-3 h-3" />
                            Editado após análise
                          </span>
                        )}
                        {item.state === "not_analyzed" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                            <Clock className="w-3 h-3" />
                            Não analisado
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-slate-800 truncate">
                        {item.popi.title}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {item.popi.secretaria_name}
                        {item.popi.department ? ` · ${item.popi.department}` : ""}
                        {item.analyzedAt
                          ? ` · Última leitura: ${new Date(item.analyzedAt).toLocaleString("pt-BR")}`
                          : ""}
                      </p>
                    </div>
                  </label>

                  <button
                    type="button"
                    disabled={isRunning}
                    data-testid={`btn-analyze-single-${item.popi.id}`}
                    onClick={async () => {
                      onClose();
                      await onAnalyzeIds([item.popi.id], { force: true });
                    }}
                    className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-40 px-3 py-1.5 rounded-xl transition shrink-0 cursor-pointer"
                  >
                    {item.state === "not_analyzed" ? (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Analisar</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Reprocessar</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={selectAllFiltered}
              className="font-bold text-blue-600 hover:underline cursor-pointer"
            >
              Marcar listados ({filtered.length})
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Desmarcar
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {analyzedCount >= 2 && (
              <button
                type="button"
                disabled={isRunning}
                onClick={async () => {
                  onClose();
                  await onRunTransversalOnly();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold transition cursor-pointer"
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>Recalcular Conexões Transversais</span>
              </button>
            )}

            <button
              type="button"
              disabled={isRunning || selectedIds.size === 0}
              data-testid="btn-analyze-selected-popis"
              onClick={async () => {
                const ids = Array.from(selectedIds);
                onClose();
                await onAnalyzeIds(ids, { force: true });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-bold shadow-xs transition cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Analisar Selecionados ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(IntelligenceScopeModal);
