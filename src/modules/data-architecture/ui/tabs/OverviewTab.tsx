import React from "react";
import {
  Activity,
  AlertTriangle,
  Database,
  FileText,
  Layers,
  RefreshCw,
} from "lucide-react";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";

function MetricCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  icon: typeof Database;
}) {
  return (
    <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-xs">
      <div className="flex items-center gap-2 text-slate-500 mb-2">
        <Icon className="w-4 h-4" />
        <span className="text-[11px] font-bold uppercase tracking-wider">{label}</span>
      </div>
      <div className="text-2xl font-black text-slate-800">{value}</div>
    </div>
  );
}

function autoSyncLabel(state: string, scanning: boolean): string {
  if (scanning || state === "scanning") return "Sincronizando catálogo automaticamente…";
  if (state === "pending") return "Preparando sync automática…";
  if (state === "skipped_recent") return "Catálogo recente — sync automática adiada.";
  if (state === "synced") return "Catálogo sincronizado automaticamente.";
  if (state === "error") return "Falha na sync automática (veja o erro abaixo).";
  return "Sync automática ativa ao abrir esta página.";
}

export default function OverviewTab() {
  const {
    overview,
    manifestStatus,
    scanning,
    autoSyncState,
    runScan,
    catalog,
    error,
  } = useDataArchitecture();

  if (!overview && (scanning || autoSyncState === "scanning" || autoSyncState === "pending")) {
    return (
      <div className="text-sm text-slate-500 flex items-center gap-2">
        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
        {autoSyncLabel(autoSyncState, scanning)}
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="space-y-3">
        {error && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 text-amber-800 text-sm rounded-xl px-4 py-3">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div className="text-sm text-slate-500">
          O catálogo sincroniza sozinho ao abrir esta página. Se preferir, execute a
          análise manualmente.
        </div>
        <button
          type="button"
          disabled={scanning}
          onClick={() => void runScan("full")}
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
          Análise Completa (manual)
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={scanning}
          onClick={() => void runScan("full")}
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
          Análise Completa
        </button>
        <button
          type="button"
          disabled={scanning}
          onClick={() => void runScan("code_only")}
          className="inline-flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold px-4 py-2.5 rounded-xl transition"
        >
          Apenas Código
        </button>
        <span className="text-[11px] text-slate-500 px-1">
          {autoSyncLabel(autoSyncState, scanning)}
        </span>
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 text-amber-800 text-sm rounded-xl px-4 py-3">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <MetricCard label="Coleções" value={overview.collections} icon={Database} />
        <MetricCard label="Subcoleções" value={overview.subcollections} icon={Layers} />
        <MetricCard label="Campos" value={overview.fields} icon={FileText} />
        <MetricCard label="Entidades" value={overview.entities} icon={Activity} />
        <MetricCard
          label="Relacionamentos"
          value={overview.relationships ?? catalog?.relationships?.length ?? 0}
          icon={Activity}
        />
        <MetricCard
          label="Dependências"
          value={overview.dependencies ?? catalog?.dependencies?.length ?? 0}
          icon={Layers}
        />
        <MetricCard
          label="Usos no código"
          value={overview.usages ?? catalog?.usages?.length ?? 0}
          icon={FileText}
        />
        <MetricCard
          label="Issues"
          value={overview.issues ?? catalog?.issues?.length ?? 0}
          icon={AlertTriangle}
        />
        <MetricCard
          label="Issues abertas"
          value={overview.open_issues ?? 0}
          icon={AlertTriangle}
        />
        <MetricCard
          label="Documentados"
          value={`${overview.documented_fields_pct}%`}
          icon={FileText}
        />
        <MetricCard
          label="Não verificadas"
          value={overview.unverified_entities}
          icon={AlertTriangle}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-100 rounded-2xl p-4">
          <h3 className="text-sm font-black text-slate-800 mb-2">Última análise</h3>
          <dl className="text-xs space-y-1.5 text-slate-600">
            <div className="flex justify-between gap-4">
              <dt>Quando</dt>
              <dd className="font-semibold text-slate-800">
                {overview.last_scan_at
                  ? new Date(overview.last_scan_at).toLocaleString("pt-BR")
                  : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Status</dt>
              <dd className="font-semibold text-slate-800">
                {overview.last_scan_status || "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Só no banco</dt>
              <dd className="font-semibold text-slate-800">
                {overview.observed_only_entities}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Runs no catálogo</dt>
              <dd className="font-semibold text-slate-800">
                {catalog?.scanRuns.length ?? 0}
              </dd>
            </div>
          </dl>
        </div>

        <div className="bg-white border border-slate-100 rounded-2xl p-4">
          <h3 className="text-sm font-black text-slate-800 mb-2">Manifesto de código</h3>
          {manifestStatus ? (
            <dl className="text-xs space-y-1.5 text-slate-600">
              <div className="flex justify-between gap-4">
                <dt>Presente</dt>
                <dd className="font-semibold text-slate-800">
                  {String(manifestStatus.manifest_present)}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>SHA</dt>
                <dd className="font-mono text-slate-800">
                  {String(manifestStatus.manifest_sha || "—")}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Entidades TS</dt>
                <dd className="font-semibold text-slate-800">
                  {String(manifestStatus.entity_count ?? "—")}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Admin SDK</dt>
                <dd className="font-semibold text-slate-800">
                  {String(manifestStatus.configured_admin_sdk)}
                </dd>
              </div>
              {manifestStatus.error ? (
                <p className="text-amber-700 pt-1">{String(manifestStatus.error)}</p>
              ) : null}
            </dl>
          ) : (
            <p className="text-xs text-slate-500">
              Status do manifesto indisponível (configure o Admin SDK / token).
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
