import React, { useMemo, useState } from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { DETECTORS } from "../../core/diagnostics";
import type { IssueSeverity } from "../../core/types";
import { Empty, ReviewBadge, SearchInput, Select, SeverityBadge } from "../primitives";
import { useSelect } from "../DetailDrawer";

export default function DiagnosticsTab() {
  const { catalog } = useDataArchitecture();
  const select = useSelect();
  const [q, setQ] = useState("");
  const [severity, setSeverity] = useState<"all" | IssueSeverity>("all");
  const [detector, setDetector] = useState("all");
  const [review, setReview] = useState("open");

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (catalog?.issues ?? []).filter((i) => {
      if (severity !== "all" && i.severity !== severity) return false;
      if (detector !== "all" && i.detector !== detector) return false;
      const closed = i.manual.review_status === "validated" || i.manual.review_status === "rejected";
      if (review === "open" && closed) return false;
      if (review === "closed" && !closed) return false;
      if (s && !`${i.title} ${i.description} ${i.affected.join(" ")}`.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [catalog, q, severity, detector, review]);

  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;

  const detectorOptions = Object.entries(DETECTORS).map(([id, d]) => ({ value: id, label: d.label }));

  return (
    <div className="space-y-4" data-testid="da-diagnostics">
      <div className="flex flex-wrap gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar diagnóstico…" />
        <Select
          label="Severidade"
          value={severity}
          onChange={(v) => setSeverity(v as "all" | IssueSeverity)}
          options={[
            { value: "all", label: "Todas as severidades" },
            { value: "critical", label: "Crítico" },
            { value: "high", label: "Alto" },
            { value: "medium", label: "Médio" },
            { value: "low", label: "Baixo" },
            { value: "info", label: "Info" },
          ]}
        />
        <Select label="Detector" value={detector} onChange={setDetector} options={[{ value: "all", label: "Todos os detectores" }, ...detectorOptions]} />
        <Select
          label="Revisão"
          value={review}
          onChange={setReview}
          options={[
            { value: "open", label: "Em aberto" },
            { value: "closed", label: "Validados/rejeitados" },
            { value: "all", label: "Todos" },
          ]}
        />
      </div>
      <div className="bg-white border border-slate-100 rounded-2xl divide-y divide-slate-100">
        {rows.map((i) => (
          <button key={i.key} type="button" onClick={() => select({ kind: "issue", key: i.key })} className="w-full text-left px-4 py-3 hover:bg-slate-50 flex items-start gap-3">
            <SeverityBadge severity={i.severity} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-800">{i.title}</div>
              <div className="text-xs text-slate-500">{DETECTORS[i.detector as keyof typeof DETECTORS]?.label ?? i.detector} · {i.recommendation}</div>
            </div>
            <ReviewBadge value={i.manual.review_status} />
          </button>
        ))}
        {!rows.length && <div className="p-4"><Empty>Nenhum diagnóstico com esses filtros.</Empty></div>}
      </div>
    </div>
  );
}
