/**
 * Aba Diagnósticos (§3.7) — issues dos 13 detectores + enrich semântico.
 */
import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type {
  DaIssueDoc,
  DiagnosticSeverity,
} from "../../core/model/diagnostics.types.js";
import { summarizeDiagnostics } from "../../core/diagnostics/architectureDiagnostics.js";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";

const SEVERITY_STYLE: Record<DiagnosticSeverity, string> = {
  critical: "bg-red-100 text-red-800 border-red-200",
  high: "bg-orange-100 text-orange-800 border-orange-200",
  medium: "bg-amber-100 text-amber-900 border-amber-200",
  low: "bg-slate-100 text-slate-700 border-slate-200",
  info: "bg-blue-50 text-blue-800 border-blue-100",
};

const SEVERITIES: DiagnosticSeverity[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function DiagnosticsTab() {
  const {
    catalog,
    searchQuery,
    reviewIssue,
    enrichSemantics,
    enriching,
    selectEntity,
    selectField,
  } = useDataArchitecture();

  const [severityFilter, setSeverityFilter] = useState<DiagnosticSeverity | "all">(
    "all"
  );
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);

  const issues = catalog?.issues || [];
  const summary = useMemo(() => summarizeDiagnostics(issues), [issues]);

  const filtered = useMemo(() => {
    const q = normalize(searchQuery.trim());
    return issues.filter((issue) => {
      if (severityFilter !== "all" && issue.severity !== severityFilter) return false;
      if (onlyOpen && issue.manual.validation_status === "validated") return false;
      if (!q) return true;
      return normalize(
        `${issue.title} ${issue.description} ${issue.detector_code} ${issue.category} ${issue.id}`
      ).includes(q);
    });
  }, [issues, severityFilter, onlyOpen, searchQuery]);

  const selected = filtered.find((i) => i.id === selectedIssueId) || filtered[0] || null;

  if (!catalog) {
    return (
      <p className="text-sm text-slate-500">
        Execute uma análise para gerar diagnósticos arquiteturais.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-800">Diagnósticos da arquitetura</h3>
          <p className="text-xs text-slate-500">
            {summary.total} issues · {summary.open} abertas · 13 detectores determinísticos
          </p>
        </div>
        <button
          type="button"
          disabled={enriching}
          onClick={() => void enrichSemantics?.()}
          className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white"
          title="Envia apenas IDs/paths/tipos — nunca valores ou segredos"
        >
          <Sparkles className={`w-3.5 h-3.5 ${enriching ? "animate-pulse" : ""}`} />
          {enriching ? "Enriquecendo..." : "Enriquecer com IA"}
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        {SEVERITIES.map((sev) => (
          <button
            key={sev}
            type="button"
            onClick={() =>
              setSeverityFilter((prev) => (prev === sev ? "all" : sev))
            }
            className={`rounded-xl border px-3 py-2 text-left transition ${
              severityFilter === sev
                ? SEVERITY_STYLE[sev]
                : "bg-white border-slate-100 text-slate-600"
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider">{sev}</div>
            <div className="text-lg font-black">{summary.by_severity[sev]}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="inline-flex items-center gap-1.5 text-slate-600 font-semibold">
          <Filter className="w-3.5 h-3.5" />
          <input
            type="checkbox"
            checked={onlyOpen}
            onChange={(e) => setOnlyOpen(e.target.checked)}
          />
          Somente não validados
        </label>
        <span className="text-slate-400">
          Exibindo {filtered.length} de {issues.length}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 min-h-[420px]">
        <div className="lg:col-span-2 border border-slate-100 rounded-2xl bg-white overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Issues
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-50">
            {filtered.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">Nenhum diagnóstico neste filtro.</p>
            ) : (
              filtered.map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  onClick={() => setSelectedIssueId(issue.id)}
                  className={`w-full text-left px-3 py-2.5 hover:bg-slate-50 transition ${
                    selected?.id === issue.id ? "bg-blue-50/60" : ""
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={`mt-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded border ${SEVERITY_STYLE[issue.severity]}`}
                    >
                      {issue.severity}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-800 truncate">
                        {issue.title}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono truncate">
                        {issue.detector_code}
                        {issue.intentional_denormalization ? " · denorm intencional" : ""}
                      </div>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-3 border border-slate-100 rounded-2xl bg-white p-4">
          {!selected ? (
            <p className="text-sm text-slate-500">Selecione um diagnóstico.</p>
          ) : (
            <IssueDetail
              issue={selected}
              onReview={(decision) => void reviewIssue(selected.id, decision)}
              onOpenEntity={(id) => selectEntity(id)}
              onOpenField={(id) => selectField(id)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function IssueDetail({
  issue,
  onReview,
  onOpenEntity,
  onOpenField,
}: {
  issue: DaIssueDoc;
  onReview: (decision: {
    validation_status: "validated" | "needs_attention" | "unreviewed";
    technical_notes?: string | null;
  }) => void;
  onOpenEntity: (id: string) => void;
  onOpenField: (id: string) => void;
}) {
  const [notes, setNotes] = useState(issue.manual.technical_notes || "");

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <ShieldAlert className="w-4 h-4 text-slate-500 mt-0.5" />
        <div>
          <h4 className="text-sm font-black text-slate-800">{issue.title}</h4>
          <p className="text-[11px] text-slate-400 font-mono mt-0.5">
            {issue.detector_code} · {issue.category} · confiança{" "}
            {Math.round(issue.confidence * 100)}%
          </p>
        </div>
      </div>

      <p className="text-sm text-slate-700 leading-relaxed">{issue.description}</p>

      {issue.sample_caveat && (
        <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          {issue.sample_caveat}
        </div>
      )}

      <div>
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
          Recomendação
        </div>
        <p className="text-sm text-slate-700">{issue.recommendation}</p>
      </div>

      {issue.potential_impacts.length > 0 && (
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Impactos potenciais
          </div>
          <ul className="list-disc list-inside text-sm text-slate-700 space-y-0.5">
            {issue.potential_impacts.map((imp) => (
              <li key={imp}>{imp}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {issue.affected_entity_ids.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpenEntity(id)}
            className="text-[10px] font-mono px-2 py-1 rounded-lg bg-slate-50 border border-slate-100 text-slate-600 hover:bg-slate-100"
          >
            ent:{id.slice(0, 28)}
          </button>
        ))}
        {issue.affected_field_ids.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => onOpenField(id)}
            className="text-[10px] font-mono px-2 py-1 rounded-lg bg-blue-50 border border-blue-100 text-blue-700 hover:bg-blue-100"
          >
            fld:{id.slice(0, 28)}
          </button>
        ))}
      </div>

      {issue.evidences.length > 0 && (
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
            Evidências
          </div>
          <ul className="space-y-1">
            {issue.evidences.slice(0, 8).map((ev, idx) => (
              <li
                key={`${ev.kind}-${idx}`}
                className="text-[11px] font-mono text-slate-600 bg-slate-50 rounded-lg px-2 py-1"
              >
                [{ev.kind}] {ev.path ? `${ev.path}${ev.line ? `:${ev.line}` : ""} — ` : ""}
                {ev.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      {issue.ai_suggested?.enriched_description && (
        <div className="text-xs text-indigo-800 bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2">
          <span className="font-bold">IA: </span>
          {issue.ai_suggested.enriched_description}
        </div>
      )}

      <div className="border-t border-slate-100 pt-3 space-y-2">
        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Notas de revisão
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              onReview({ validation_status: "validated", technical_notes: notes })
            }
            className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Validar
          </button>
          <button
            type="button"
            onClick={() =>
              onReview({
                validation_status: "needs_attention",
                technical_notes: notes,
              })
            }
            className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-900"
          >
            Precisa atenção
          </button>
          <button
            type="button"
            onClick={() =>
              onReview({ validation_status: "unreviewed", technical_notes: notes })
            }
            className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            Reabrir
          </button>
        </div>
        <p className="text-[10px] text-slate-400">
          Status atual: {issue.manual.validation_status}
          {issue.manual.reviewed_at
            ? ` · ${new Date(issue.manual.reviewed_at).toLocaleString("pt-BR")}`
            : ""}
        </p>
      </div>
    </div>
  );
}
