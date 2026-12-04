import React, { useMemo } from "react";
import {
  Activity,
  AlertTriangle,
  Database,
  FileText,
  Layers,
  Pause,
  Play,
  RefreshCw,
} from "lucide-react";
import type { DaScanRunDoc } from "../../core/model/metadata.types.js";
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
  const rateLimit =
    /FIRESTORE_RATE_LIMITED|FIRESTORE_QUOTA|limite de taxa|cota Firestore|RESOURCE_EXHAUSTED|Quota exceeded|retry_after_seconds/i.test(
      error
    );
  return (
    <div
      className={
        rateLimit
          ? "flex items-start gap-2 bg-orange-50 border border-orange-200 text-orange-900 text-sm rounded-xl px-4 py-3"
          : "flex items-start gap-2 bg-amber-50 border border-amber-100 text-amber-800 text-sm rounded-xl px-4 py-3"
      }
    >
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <div className="space-y-1">
        <span className="block">{error}</span>
        {rateLimit ? (
          <span className="block text-[11px] text-orange-800/80">
            Taxa Spark (não cota diária). stage auth.* = allowlist/e-mail do
            token; stage sample:NOME = allowlist ok, 1ª query de negócio
            esgotou — aguarde 5–10 min. Secret nova exige redeploy.
          </span>
        ) : null}
      </div>
    </div>
  );
}

function pickLatestDbScan(runs: DaScanRunDoc[] | undefined): DaScanRunDoc | null {
  if (!runs?.length) return null;
  return (
    [...runs]
      .filter((r) => r.mode === "full" || r.mode === "collection")
      .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0] || null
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
    collectionEntities,
    openCollectionsBrowser,
    openSubcollectionsBrowser,
  } = useDataArchitecture();

  const lastDbScan = useMemo(
    () => pickLatestDbScan(catalog?.scanRuns),
    [catalog?.scanRuns]
  );

  const nextCollectionName = useMemo(() => {
    const pending = collectionEntities.find((e) => !e.discovered.observed_in_db);
    if (pending) return pending.collection_path || pending.name;
    return collectionEntities[0]?.collection_path || collectionEntities[0]?.name || null;
  }, [collectionEntities]);

  const canContinuePartial =
    lastDbScan?.status === "partial_budget_reached" ||
    (lastDbScan?.status === "failed" &&
      !!lastDbScan.errors?.some((e) =>
        /RESOURCE_EXHAUSTED|RATE_LIMITED|Quota exceeded/i.test(e)
      ));

  const observedCollectionIds = useMemo(() => {
    return collectionEntities
      .filter((e) => e.discovered.observed_in_db)
      .map((e) => e.name);
  }, [collectionEntities]);

  const scanOneCollection = () => {
    if (!nextCollectionName) {
      void runScan("full");
      return;
    }
    void runScan("collection", { targetCollections: [nextCollectionName] });
  };

  const continuePartial = () => {
    void runScan("full", {
      cursorsByCollection: lastDbScan?.cursors_by_collection || undefined,
      skipCollectionIds: observedCollectionIds.length
        ? observedCollectionIds
        : undefined,
    });
  };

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
          Catálogo vazio ou ainda não sincronizado. No Spark, prefira “Uma coleção”
          depois de “Apenas Código”, ou uma Análise Completa leve (serial + amostra
          pequena).
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void runScan("code_only")}
            className="inline-flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold px-4 py-2.5 rounded-xl transition"
          >
            Apenas Código
          </button>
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
          disabled={scanning || !nextCollectionName}
          onClick={scanOneCollection}
          title={
            nextCollectionName
              ? `Inspecionar só “${nextCollectionName}” (recomendado no Spark)`
              : "Rode Apenas Código antes para listar coleções"
          }
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition"
        >
          <Database className={`w-3.5 h-3.5 ${scanning ? "animate-pulse" : ""}`} />
          Uma coleção
          {nextCollectionName ? (
            <span className="font-semibold opacity-80 truncate max-w-[9rem]">
              {nextCollectionName}
            </span>
          ) : null}
        </button>
        {canContinuePartial ? (
          <button
            type="button"
            disabled={scanning}
            onClick={continuePartial}
            className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold px-4 py-2.5 rounded-xl transition"
          >
            <Play className="w-3.5 h-3.5" />
            Continuar parcial
          </button>
        ) : null}
        <button
          type="button"
          disabled={scanning}
          onClick={() => void runScan("full")}
          className="inline-flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold px-4 py-2.5 rounded-xl transition"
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
            Análise serial em andamento (Spark-safe)…
          </span>
        ) : scanPaused ? (
          <span className="text-[11px] text-amber-700 px-1">
            Análise pausada — retome com Uma coleção ou Continuar parcial.
          </span>
        ) : (
          <span className="text-[11px] text-slate-500 px-1">
            Spark: uma coleção por vez · sync só por botão.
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
