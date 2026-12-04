/**
 * Aba Histórico e evolução (§3.8) — snapshots, diff e exportações.
 */
import React, { useMemo, useState } from "react";
import { Download, GitCompare, History } from "lucide-react";
import {
  buildExportBundle,
  formatDiffMarkdown,
} from "../../core/versioning/exporters.js";
import {
  buildSnapshotPayload,
  diffSnapshots,
  type ArchitectureSnapshotPayload,
} from "../../core/versioning/snapshotDiff.js";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function HistoryEvolutionTab() {
  const { catalog, createSnapshot, snapshotting } = useDataArchitecture();
  const [leftId, setLeftId] = useState<string>("");
  const [rightId, setRightId] = useState<string>("");
  const [label, setLabel] = useState("");

  const snapshots = catalog?.snapshots || [];

  const livePayload: ArchitectureSnapshotPayload | null = useMemo(() => {
    if (!catalog) return null;
    return buildSnapshotPayload({
      version: (snapshots[0]?.version || 0) + 1,
      created_at: catalog.loadedAt,
      label: "catálogo atual (não publicado)",
      entities: catalog.entities,
      fields: catalog.fields,
      relationships: catalog.relationships,
      issues: catalog.issues,
    });
  }, [catalog, snapshots]);

  const storedPayloads = useMemo(() => {
    // Payloads embutidos no summary (quando presentes) ou métricas apenas
    return snapshots.map((s) => ({
      id: s.id,
      version: s.version,
      created_at: s.created_at,
      label: s.label,
      metrics: s.metrics,
      payload: (s as { payload?: ArchitectureSnapshotPayload }).payload || null,
    }));
  }, [snapshots]);

  const leftPayload =
    leftId === "__live__"
      ? livePayload
      : storedPayloads.find((s) => s.id === leftId)?.payload || null;
  const rightPayload =
    rightId === "__live__"
      ? livePayload
      : storedPayloads.find((s) => s.id === rightId)?.payload || null;

  const diff =
    leftPayload && rightPayload ? diffSnapshots(leftPayload, rightPayload) : null;

  if (!catalog) {
    return (
      <p className="text-sm text-slate-500">
        Carregue o catálogo para ver o histórico de evolução.
      </p>
    );
  }

  const bundle = buildExportBundle(catalog, "POPi");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
            <History className="w-4 h-4" />
            Histórico e evolução
          </h3>
          <p className="text-xs text-slate-500">
            Snapshots versionados, diff estrutural e exportações sem valores de negócio.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Rótulo do snapshot (opcional)"
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 w-56"
          />
          <button
            type="button"
            disabled={snapshotting}
            onClick={() => void createSnapshot?.(label || undefined)}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white"
          >
            {snapshotting ? "Publicando..." : "Publicar snapshot"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="border border-slate-100 rounded-2xl bg-white p-4">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-3">
            Snapshots
          </h4>
          {snapshots.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nenhum snapshot publicado ainda. Publique um para versionar o catálogo.
            </p>
          ) : (
            <ul className="space-y-2 max-h-64 overflow-y-auto">
              {snapshots.map((s) => (
                <li
                  key={s.id}
                  className="text-xs border border-slate-50 rounded-xl px-3 py-2 flex justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-slate-800">
                      v{s.version}
                      {s.label ? ` — ${s.label}` : ""}
                    </div>
                    <div className="text-slate-400 font-mono">
                      {new Date(s.created_at).toLocaleString("pt-BR")}
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500 text-right">
                    {s.metrics
                      ? Object.entries(s.metrics)
                          .slice(0, 3)
                          .map(([k, v]) => `${k}:${v}`)
                          .join(" · ")
                      : s.id.slice(0, 18)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border border-slate-100 rounded-2xl bg-white p-4 space-y-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
            Exportar documentação
          </h4>
          <p className="text-xs text-slate-500">
            JSON, CSV, Markdown completo e resumo para agentes (sem PII/valores).
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                downloadText("data-architecture.json", bundle.json, "application/json")
              }
              className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              JSON
            </button>
            <button
              type="button"
              onClick={() =>
                downloadText("data-architecture-fields.csv", bundle.csv_fields, "text/csv")
              }
              className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV campos
            </button>
            <button
              type="button"
              onClick={() =>
                downloadText(
                  "data-architecture.md",
                  bundle.markdown,
                  "text/markdown"
                )
              }
              className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              Markdown
            </button>
            <button
              type="button"
              onClick={() =>
                downloadText(
                  "DATA_ARCHITECTURE_SUMMARY.md",
                  bundle.agent_summary_markdown,
                  "text/markdown"
                )
              }
              className="inline-flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
            >
              <Download className="w-3.5 h-3.5" />
              Resumo agentes
            </button>
          </div>
        </div>
      </div>

      <div className="border border-slate-100 rounded-2xl bg-white p-4 space-y-3">
        <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
          <GitCompare className="w-3.5 h-3.5" />
          Comparar versões
        </h4>
        <div className="flex flex-wrap gap-3">
          <label className="text-xs text-slate-600">
            De
            <select
              value={leftId}
              onChange={(e) => setLeftId(e.target.value)}
              className="ml-2 border border-slate-200 rounded-lg px-2 py-1.5"
            >
              <option value="">—</option>
              <option value="__live__">Catálogo atual</option>
              {storedPayloads
                .filter((s) => s.payload)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    v{s.version} {s.label || ""}
                  </option>
                ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Para
            <select
              value={rightId}
              onChange={(e) => setRightId(e.target.value)}
              className="ml-2 border border-slate-200 rounded-lg px-2 py-1.5"
            >
              <option value="">—</option>
              <option value="__live__">Catálogo atual</option>
              {storedPayloads
                .filter((s) => s.payload)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    v{s.version} {s.label || ""}
                  </option>
                ))}
            </select>
          </label>
        </div>

        {!diff ? (
          <p className="text-sm text-slate-500">
            Selecione duas versões com payload disponível (snapshots publicados nesta sessão
            incluem payload; o catálogo atual sempre pode ser comparado).
          </p>
        ) : (
          <pre className="text-[11px] font-mono whitespace-pre-wrap bg-slate-50 border border-slate-100 rounded-xl p-3 max-h-80 overflow-y-auto text-slate-700">
            {formatDiffMarkdown(
              diff,
              leftPayload!.version,
              rightPayload!.version
            )}
          </pre>
        )}
      </div>
    </div>
  );
}
