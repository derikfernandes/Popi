import React, { memo, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  LocateFixed,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { Link } from "../../router";
import IntelligenceAreaSelector, { type DiagnosticScopeSummary } from "./IntelligenceAreaSelector";
import type { DiagnosticScope, DiagnosticScopeOptions } from "../../utils/organizationalDiagnostics";
import { ROUTES } from "../../constants/routes";
import {
  DIAGNOSTIC_CATEGORIES,
  DIAGNOSTIC_CATEGORY_META,
  PERSPECTIVE_META,
} from "../../constants/intelligencePerspectives";
import {
  ENTITY_TYPE_META,
  type DiagnosticCategory,
  type DiagnosticSeverity,
  type DiagnosticView,
  type PerspectiveId,
} from "../../types/intelligence";

type StatusFilter = "abertos" | "validated" | "rejected" | "all";

interface IntelligenceDiagnosticsPanelProps {
  views: DiagnosticView[];
  perspective: PerspectiveId;
  selectedDiagnosticId: string | null;
  onSelectDiagnostic: (id: string | null) => void;
  isRunning: boolean;
  canGenerate: boolean;
  lastNote: string | null;
  scope: DiagnosticScopeSummary & { popiIds: Set<string> };
  scopeOptions: DiagnosticScopeOptions;
  onChangeScope: (scope: DiagnosticScope) => void;
  onGenerate: () => void;
  onHighlightInGraph: (view: DiagnosticView) => void;
  onFocusNode: (nodeId: string) => void;
  onValidate: (view: DiagnosticView, status: "validated" | "rejected", note?: string) => Promise<void>;
  onClearValidation: (targetId: string) => Promise<void>;
}

const SEVERITY_META: Record<DiagnosticSeverity, { label: string; dot: string; badge: string }> = {
  alta: { label: "Alta", dot: "bg-rose-500", badge: "bg-rose-50 text-rose-700 border-rose-200" },
  media: { label: "Média", dot: "bg-amber-500", badge: "bg-amber-50 text-amber-800 border-amber-200" },
  baixa: { label: "Baixa", dot: "bg-slate-400", badge: "bg-slate-100 text-slate-600 border-slate-200" },
};

function confidenceLabel(conf: number, level: string): string {
  const lvl = level === "alto" ? "Alta" : level === "medio" ? "Média" : "Baixa";
  return `${Math.round(conf * 100)}% (${lvl})`;
}

function OriginBadge({ kind }: { kind: "documented" | "inferred" }) {
  return kind === "documented" ? (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
      <BookOpen className="w-3 h-3 text-slate-500" />
      Documentado
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
      <Sparkles className="w-3 h-3 text-indigo-600" />
      Inferido pela IA
    </span>
  );
}

function StatusBadge({ status }: { status: DiagnosticView["validation_status"] }) {
  if (status === "validated") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
        <CheckCircle2 className="w-3 h-3" />
        Validado
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-100 px-2 py-0.5 rounded-full">
        <XCircle className="w-3 h-3" />
        Rejeitado
      </span>
    );
  }
  return (
    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
      Pendente de revisão
    </span>
  );
}

function IntelligenceDiagnosticsPanel({
  views,
  perspective,
  selectedDiagnosticId,
  onSelectDiagnostic,
  isRunning,
  canGenerate,
  lastNote,
  scope,
  scopeOptions,
  onChangeScope,
  onGenerate,
  onHighlightInGraph,
  onFocusNode,
  onValidate,
  onClearValidation,
}: IntelligenceDiagnosticsPanelProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("abertos");
  const [categoryFilter, setCategoryFilter] = useState<DiagnosticCategory | "all">("all");
  const [severityFilter, setSeverityFilter] = useState<DiagnosticSeverity | "all">("all");
  const [originFilter, setOriginFilter] = useState<"all" | "documented" | "inferred">("all");
  const [restrictToPerspective, setRestrictToPerspective] = useState(true);
  const [note, setNote] = useState("");

  const perspectiveMeta = PERSPECTIVE_META[perspective];
  const perspectiveActive = perspective !== "geral" && restrictToPerspective;

  const filtered = useMemo(
    () =>
      views.filter((v) => {
        if (scope.active && !v.related_popis.every((p) => scope.popiIds.has(p.id))) return false;
        if (statusFilter === "abertos" && v.validation_status === "rejected") return false;
        if (statusFilter === "validated" && v.validation_status !== "validated") return false;
        if (statusFilter === "rejected" && v.validation_status !== "rejected") return false;
        if (categoryFilter !== "all" && v.doc.category !== categoryFilter) return false;
        if (severityFilter !== "all" && v.severity !== severityFilter) return false;
        if (originFilter !== "all" && v.origin_kind !== originFilter) return false;
        if (perspectiveActive && !v.perspectives.includes(perspective)) return false;
        return true;
      }),
    [views, scope, statusFilter, categoryFilter, severityFilter, originFilter, perspectiveActive, perspective]
  );

  const selected = useMemo(
    () => views.find((v) => v.doc.id === selectedDiagnosticId) || null,
    [views, selectedDiagnosticId]
  );

  useEffect(() => {
    setNote("");
  }, [selectedDiagnosticId]);

  const categoriesInUse = useMemo(() => {
    const present = new Set(views.map((v) => v.doc.category));
    return DIAGNOSTIC_CATEGORIES.filter((c) => present.has(c));
  }, [views]);

  const selectClass =
    "h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer";

  return (
    <div className="flex-1 flex overflow-hidden bg-slate-50" data-testid="intelligence-diagnostics-panel">
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <IntelligenceAreaSelector
          scope={scope}
          options={scopeOptions}
          onChange={onChangeScope}
          onGenerate={onGenerate}
          isRunning={isRunning}
        />
        <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Filtrar por situação"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className={selectClass}
          >
            <option value="abertos">Pendentes e validados</option>
            <option value="validated">Somente validados</option>
            <option value="rejected">Rejeitados</option>
            <option value="all">Todos</option>
          </select>
          <select
            aria-label="Filtrar por categoria"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as DiagnosticCategory | "all")}
            className={selectClass}
          >
            <option value="all">Todas as categorias</option>
            {categoriesInUse.map((c) => (
              <option key={c} value={c}>
                {DIAGNOSTIC_CATEGORY_META[c].label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrar por severidade"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as DiagnosticSeverity | "all")}
            className={selectClass}
          >
            <option value="all">Qualquer severidade</option>
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa</option>
          </select>
          <select
            aria-label="Filtrar por origem"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value as "all" | "documented" | "inferred")}
            className={selectClass}
          >
            <option value="all">Documentados e inferidos</option>
            <option value="documented">Somente documentados</option>
            <option value="inferred">Somente inferidos pela IA</option>
          </select>
          {perspective !== "geral" && (
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={restrictToPerspective}
                onChange={(e) => setRestrictToPerspective(e.target.checked)}
                className="accent-blue-600"
              />
              Somente {perspectiveMeta.shortLabel.toLowerCase()}
            </label>
          )}
          <span className="ml-auto text-xs text-slate-500 font-medium">
            {filtered.length} de {views.length} diagnóstico(s){scope.active ? " · filtrado pela área" : ""}
          </span>
        </div>

        {lastNote && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-6 py-2 text-xs text-amber-900 font-medium shrink-0">
            {lastNote}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 lg:p-6 space-y-2.5">
          {views.length === 0 ? (
            <div className="max-w-xl mx-auto mt-10 text-center space-y-3">
              <div className="mx-auto w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <ClipboardList className="w-5 h-5" />
              </div>
              <h2 className="text-base font-black text-slate-800">Nenhum diagnóstico gerado ainda</h2>
              <p className="text-sm text-slate-500">
                O diagnóstico cruza os procedimentos já analisados para apontar duplicidades,
                contradições, dependências, gargalos, controles ausentes e oportunidades de melhoria,
                sempre com evidências extraídas dos próprios procedimentos.
              </p>
              <button
                type="button"
                onClick={onGenerate}
                disabled={!canGenerate || isRunning}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Gerar diagnóstico organizacional
              </button>
              {!canGenerate && (
                <p className="text-xs text-slate-400">
                  Analise ao menos um procedimento com IA para habilitar o diagnóstico.
                </p>
              )}
            </div>
          ) : filtered.length === 0 ? (
            <p className="text-sm text-slate-500 text-center mt-10">
              {scope.active
                ? `Nenhum diagnóstico para a área escolhida (${scope.label}) com os filtros atuais. Use "Gerar para esta área" para criar um.`
                : "Nenhum diagnóstico corresponde aos filtros selecionados."}
            </p>
          ) : (
            filtered.map((view) => {
              const sev = SEVERITY_META[view.severity];
              const active = view.doc.id === selectedDiagnosticId;
              return (
                <button
                  key={view.doc.id}
                  type="button"
                  data-testid="diagnostic-card"
                  onClick={() => onSelectDiagnostic(active ? null : view.doc.id)}
                  className={`w-full text-left bg-white rounded-xl border p-3.5 transition cursor-pointer ${
                    active
                      ? "border-blue-400 ring-2 ring-blue-100"
                      : "border-slate-200 hover:border-slate-300"
                  } ${view.validation_status === "rejected" ? "opacity-60" : ""}`}
                >
                  <div className="flex items-start gap-3">
                    <span className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${sev.dot}`} title={`Severidade ${sev.label.toLowerCase()}`} />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          {DIAGNOSTIC_CATEGORY_META[view.doc.category].label}
                        </span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${sev.badge}`}>
                          {sev.label}
                        </span>
                        <OriginBadge kind={view.origin_kind} />
                        <StatusBadge status={view.validation_status} />
                      </div>
                      <h3 className="text-sm font-bold text-slate-800 leading-snug">{view.doc.title}</h3>
                      <p className="text-xs text-slate-500 line-clamp-2">{view.doc.description}</p>
                      <p className="text-[11px] text-slate-400 font-medium">
                        {view.related_popis.length} procedimento(s) · confiança{" "}
                        {confidenceLabel(view.doc.confidence, view.doc.confidence_level)}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {selected && (
        <aside
          className="w-full max-w-md lg:w-[26rem] shrink-0 border-l border-slate-200 bg-white overflow-y-auto"
          data-testid="diagnostic-detail"
        >
          <div className="p-4 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1.5 min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {DIAGNOSTIC_CATEGORY_META[selected.doc.category].label}
                </p>
                <h2 className="text-base font-black text-slate-900 leading-snug">{selected.doc.title}</h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${SEVERITY_META[selected.severity].badge}`}
                  >
                    Severidade {SEVERITY_META[selected.severity].label.toLowerCase()}
                  </span>
                  <OriginBadge kind={selected.origin_kind} />
                  <StatusBadge status={selected.validation_status} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectDiagnostic(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                aria-label="Fechar detalhes"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Confiança estimada:{" "}
              <strong className="text-slate-700">
                {confidenceLabel(selected.doc.confidence, selected.doc.confidence_level)}
              </strong>
              {" · "}Analisado em {new Date(selected.doc.analyzed_at).toLocaleDateString("pt-BR")}
            </p>

            <section className="space-y-1.5">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">Descrição</h3>
              <p className="text-sm text-slate-700 leading-relaxed">{selected.doc.description}</p>
            </section>

            {selected.doc.justification && (
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Justificativa da IA
                </h3>
                <p className="text-sm text-slate-700 leading-relaxed">{selected.doc.justification}</p>
              </section>
            )}

            {selected.doc.probable_impacts.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Possíveis impactos
                </h3>
                <ul className="list-disc pl-4 space-y-1 text-sm text-slate-700">
                  {selected.doc.probable_impacts.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </section>
            )}

            {selected.doc.recommendations.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Recomendações
                </h3>
                <ul className="list-disc pl-4 space-y-1 text-sm text-slate-700">
                  {selected.doc.recommendations.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </section>
            )}

            {selected.doc.limitations_note && (
              <section className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1">
                <h3 className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-amber-800">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Limitações
                </h3>
                <p className="text-xs text-amber-900 leading-relaxed">{selected.doc.limitations_note}</p>
              </section>
            )}

            <section className="space-y-1.5">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Procedimentos relacionados
              </h3>
              <ul className="space-y-1">
                {selected.related_popis.map((popi) => (
                  <li key={popi.id}>
                    <Link
                      to={ROUTES.mapeamentoPopi(popi.id)}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs"
                    >
                      <span className="min-w-0">
                        <span className="block font-mono text-[10px] text-slate-400 truncate">
                          {popi.report_number}
                        </span>
                        <span className="block font-semibold text-slate-700 truncate">{popi.title}</span>
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>

            {selected.related_nodes.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Entidades envolvidas
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {selected.related_nodes.map((node) => (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => onFocusNode(node.id)}
                      title="Ver no grafo"
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: ENTITY_TYPE_META[node.entity_type].color }}
                      />
                      {node.name}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-1.5">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Evidências nos procedimentos
              </h3>
              {selected.doc.evidences.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhuma evidência acessível neste escopo.</p>
              ) : (
                <ul className="space-y-2">
                  {selected.doc.evidences.map((ev, idx) => (
                    <li key={`${ev.popi_id}-${idx}`} className="rounded-lg border border-slate-200 p-2.5 space-y-1">
                      <p className="text-[10px] font-mono text-slate-400">
                        {ev.popi_report_number} · {ev.source_field}
                      </p>
                      <p className="text-xs text-slate-700 italic leading-relaxed">“{ev.snippet}”</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <button
              type="button"
              onClick={() => onHighlightInGraph(selected)}
              disabled={selected.related_nodes.length === 0}
              className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <LocateFixed className="w-3.5 h-3.5" />
              Destacar no grafo
            </button>

            <section className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5" data-testid="diagnostic-validation">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Validação humana
              </h3>
              {selected.validated_by_name && (
                <p className="text-[11px] text-slate-500">
                  Registrado por <strong>{selected.validated_by_name}</strong>
                  {selected.validated_at
                    ? ` em ${new Date(selected.validated_at).toLocaleDateString("pt-BR")}`
                    : ""}
                  {selected.validation_note ? ` — "${selected.validation_note}"` : ""}
                </p>
              )}
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Observação opcional do revisor..."
                className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="btn-validate-diagnostic"
                  onClick={async () => {
                    await onValidate(selected, "validated", note);
                    setNote("");
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2 px-3 rounded-xl transition cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Validar
                </button>
                <button
                  type="button"
                  data-testid="btn-reject-diagnostic"
                  onClick={async () => {
                    await onValidate(selected, "rejected", note);
                    setNote("");
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold py-2 px-3 rounded-xl transition cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Rejeitar
                </button>
                {selected.validation_status !== "pending" && (
                  <button
                    type="button"
                    onClick={() => onClearValidation(selected.doc.id)}
                    className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition cursor-pointer"
                    title="Restaurar status pendente"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </section>
          </div>
        </aside>
      )}
    </div>
  );
}

export default memo(IntelligenceDiagnosticsPanel);
