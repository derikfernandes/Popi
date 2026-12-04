import React from "react";
import {
  Activity,
  AlertTriangle,
  Database,
  FileText,
  Layers,
  Pause,
  RefreshCw,
} from "lucide-react";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";

function MetricCard({
  label,
  value,
  icon: Icon,
  onClick,
}: {
  label: string;
  value: string | number;
  icon: typeof Database;
  onClick?: () => void;
}) {
  const interactive = typeof onClick === "function";
  const className =
    "bg-white border border-slate-100 rounded-2xl p-4 shadow-xs text-left w-full" +
    (interactive
      ? " cursor-pointer hover:border-blue-200 hover:bg-blue-50/40 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
      : "");

  if (interactive) {
    return (
      <button type="button" className={className} onClick={onClick}>
        <div className="flex items-center gap-2 text-slate-500 mb-2">
          <Icon className="w-4 h-4" />
          <span className="text-[11px] font-bold uppercase tracking-wider">{label}</span>
        </div>
        <div className="text-2xl font-black text-slate-800">{value}</div>
      </button>
    );
  }

  return (
    <div className={className}>
      <div className="flex items-center gap-2 text-slate-500 mb-2">
        <Icon className="w-4 h-4" />
        <span className="text-[11px] font-bold uppercase tracking-wider">{label}</span>
      </div>
      <div className="text-2xl font-black text-slate-800">{value}</div>
    </div>
  );
}

function ErrorBanner({ error }: { error: string }) {
  const quota =
    /FIRESTORE_QUOTA|cota Firestore|RESOURCE_EXHAUSTED|Quota exceeded|retry_after_seconds/i.test(
      error
    );
  return (
    <div
      className={
        quota
          ? "flex items-start gap-2 bg-orange-50 border border-orange-200 text-orange-900 text-sm rounded-xl px-4 py-3"
          : "flex items-start gap-2 bg-amber-50 border border-amber-100 text-amber-800 text-sm rounded-xl px-4 py-3"
      }
    >
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span>{error}</span>
    </div>
  );
}

export default function OverviewTab() {
  const {
    overview,
    manifestStatus,
    scanning,
    scanPaused,
    runScan,
    pauseScan,
    catalog,
    error,
    openCollectionsBrowser,
    openSubcollectionsBrowser,
  } = useDataArchitecture();

  if (!overview) {
    return (
      <div className="space-y-3">
        {error && <ErrorBanner error={error} />}
        {scanPaused && !error && (
          <div className="text-sm text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-4 py-3">
            Análise pausada. Execute novamente quando quiser continuar.
          </div>
        )}
        <div className="text-sm text-slate-500">
          Catálogo vazio ou ainda não sincronizado. Execute uma análise manual para
          popular os metadados.
        </div>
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
          {scanning ? (
            <button
              type="button"
              onClick={pauseScan}
              className="inline-flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold px-4 py-2.5 rounded-xl transition"
            >
              <Pause className="w-3.5 h-3.5" />
              Pausar
            </button>
          ) : null}
        </div>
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
        {scanning ? (
          <button
            type="button"
            onClick={pauseScan}
            className="inline-flex items-center gap-2 bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-900 text-xs font-bold px-4 py-2.5 rounded-xl transition"
          >
            <Pause className="w-3.5 h-3.5" />
            Pausar
          </button>
        ) : null}
        {scanning ? (
          <span className="text-[11px] text-slate-500 px-1 flex items-center gap-1.5">
            <RefreshCw className="w-3 h-3 animate-spin" />
            Análise em andamento…
          </span>
        ) : scanPaused ? (
          <span className="text-[11px] text-amber-700 px-1">
            Análise pausada — pode retomar pelos botões.
          </span>
        ) : (
          <span className="text-[11px] text-slate-500 px-1">
            Sync somente por botão — sem refresh automático.
          </span>
        )}
      </div>

      {error && <ErrorBanner error={error} />}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <MetricCard
          label="Coleções"
          value={overview.collections}
          icon={Database}
          onClick={openCollectionsBrowser}
        />
        <MetricCard
          label="Subcoleções"
          value={overview.subcollections}
          icon={Layers}
          onClick={openSubcollectionsBrowser}
        />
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
