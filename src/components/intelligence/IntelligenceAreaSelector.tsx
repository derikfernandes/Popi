import React, { memo, useEffect, useRef, useState } from "react";
import { Building2, ChevronDown, Info, Sparkles } from "lucide-react";
import type {
  DiagnosticScope,
  DiagnosticScopeOptions,
} from "../../utils/organizationalDiagnostics";

export interface DiagnosticScopeSummary extends DiagnosticScope {
  active: boolean;
  label: string;
  popiCount: number;
  analyzedCount: number;
  maxSecretarias: number;
}

interface IntelligenceAreaSelectorProps {
  scope: DiagnosticScopeSummary;
  options: DiagnosticScopeOptions;
  onChange: (scope: DiagnosticScope) => void;
  onGenerate: () => void;
  isRunning: boolean;
}

function IntelligenceAreaSelector({
  scope,
  options,
  onChange,
  onGenerate,
  isRunning,
}: IntelligenceAreaSelectorProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const limitReached = scope.secretariaIds.length >= scope.maxSecretarias;
  const hasMultipleSecretarias = options.secretarias.length > 1;

  const toggleSecretaria = (id: string) => {
    const selected = scope.secretariaIds.includes(id);
    if (!selected && limitReached) return;
    onChange({
      secretariaIds: selected
        ? scope.secretariaIds.filter((s) => s !== id)
        : [...scope.secretariaIds, id],
      routineCategory: scope.routineCategory,
    });
  };

  return (
    <div
      className="bg-white border-b border-slate-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center gap-2 shrink-0"
      data-testid="diagnostic-area-selector"
    >
      <div className="relative" ref={containerRef}>
        <button
          type="button"
          data-testid="diagnostic-area-button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 h-9 pl-3 pr-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer max-w-[22rem]"
        >
          <Building2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="text-slate-400 font-semibold shrink-0">Área do diagnóstico:</span>
          <span className="truncate" data-testid="diagnostic-area-label">
            {scope.label}
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        </button>

        {open && (
          <div
            className="absolute left-0 top-11 z-30 w-80 rounded-xl border border-slate-200 bg-white shadow-lg p-3 space-y-3"
            data-testid="diagnostic-area-popover"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Secretarias
                </h3>
                <span className="text-[10px] font-semibold text-slate-400">
                  {scope.secretariaIds.length}/{scope.maxSecretarias}
                </span>
              </div>
              <ul className="max-h-48 overflow-y-auto space-y-0.5">
                {options.secretarias.map((sec) => {
                  const checked = scope.secretariaIds.includes(sec.id);
                  const disabled = !checked && limitReached;
                  return (
                    <li key={sec.id}>
                      <label
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs ${
                          disabled
                            ? "opacity-45 cursor-not-allowed"
                            : "hover:bg-slate-50 cursor-pointer"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleSecretaria(sec.id)}
                          className="accent-blue-600"
                        />
                        <span className="flex-1 min-w-0 truncate font-semibold text-slate-700">
                          {sec.name}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {sec.analyzedCount}/{sec.popiCount} analisados
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {limitReached && (
                <p className="text-[10px] text-amber-700">
                  Limite de {scope.maxSecretarias} secretarias por diagnóstico.
                </p>
              )}
            </div>

            {options.categories.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Categoria da rotina
                </h3>
                <select
                  aria-label="Categoria da rotina"
                  value={scope.routineCategory}
                  onChange={(e) =>
                    onChange({ secretariaIds: scope.secretariaIds, routineCategory: e.target.value })
                  }
                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="">Todas as categorias</option>
                  {options.categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => onChange({ secretariaIds: [], routineCategory: "" })}
                disabled={!scope.active}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                Limpar área
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
              >
                Concluir
              </button>
            </div>
          </div>
        )}
      </div>

      <span className="text-xs text-slate-500 font-medium" data-testid="diagnostic-area-counts">
        {scope.popiCount} procedimento(s) na área · {scope.analyzedCount} analisado(s)
      </span>

      <button
        type="button"
        data-testid="btn-generate-diagnostics-area"
        onClick={onGenerate}
        disabled={isRunning || scope.analyzedCount === 0}
        title={
          scope.analyzedCount === 0
            ? "Analise ao menos um procedimento desta área para gerar o diagnóstico"
            : `Gera o diagnóstico usando apenas os procedimentos de: ${scope.label}`
        }
        className="ml-auto inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <Sparkles className="w-3.5 h-3.5" />
        {scope.active ? "Gerar para esta área" : "Gerar diagnóstico"}
      </button>

      {!scope.active && hasMultipleSecretarias && (
        <p className="basis-full flex items-start gap-1.5 text-[11px] text-slate-500">
          <Info className="w-3.5 h-3.5 mt-px shrink-0 text-slate-400" />
          Sem área escolhida, o diagnóstico considera todos os procedimentos visíveis para você. Achados que
          envolvam mais de {scope.maxSecretarias} secretarias são descartados; escolha uma área para
          focar.
        </p>
      )}
    </div>
  );
}

export default memo(IntelligenceAreaSelector);
