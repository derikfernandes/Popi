import React, { useState } from "react";
import { AlertTriangle, Database, Info, Loader2, Pause, Play, RefreshCw, ScanSearch, X } from "lucide-react";
import { usePopiData } from "../../../contexts/PopiDataContext";
import { isAdminProfile } from "../../../permissions";
import { DataArchitectureProvider, useDataArchitecture } from "../client/DataArchitectureProvider";
import { displayPath } from "../core/paths";
import type { ProjectConfig } from "../core/types";
import { SelectionProvider } from "./DetailDrawer";
import { SectionBoundary, cx } from "./primitives";
import OverviewTab from "./tabs/OverviewTab";
import CatalogTab from "./tabs/CatalogTab";
import DictionaryTab from "./tabs/DictionaryTab";
import RelationshipsTab from "./tabs/RelationshipsTab";
import MatrixTab from "./tabs/MatrixTab";
import LineageTab from "./tabs/LineageTab";
import GovernanceTab from "./tabs/GovernanceTab";
import DiagnosticsTab from "./tabs/DiagnosticsTab";
import HistoryTab from "./tabs/HistoryTab";

const TABS = [
  { id: "overview", label: "Visão geral", el: OverviewTab },
  { id: "catalog", label: "Catálogo", el: CatalogTab },
  { id: "dictionary", label: "Dicionário", el: DictionaryTab },
  { id: "relationships", label: "Relacionamentos", el: RelationshipsTab },
  { id: "matrix", label: "Matriz", el: MatrixTab },
  { id: "lineage", label: "Linhagem e impacto", el: LineageTab },
  { id: "governance", label: "Regras e governança", el: GovernanceTab },
  { id: "diagnostics", label: "Diagnóstico", el: DiagnosticsTab },
  { id: "history", label: "Histórico", el: HistoryTab },
] as const;

type TabId = (typeof TABS)[number]["id"];

function SyncPanel() {
  const { catalog, scan, startFullScan, scanOne, pause, resume, sourceMode, setSourceMode, sampleLimit, setSampleLimit, dismissScanMessage, reload, loading } =
    useDataArchitecture();
  const [one, setOne] = useState("popis");
  const collections = catalog?.collections ?? [];
  const btn = "inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold disabled:opacity-50";

  return (
    <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-xs space-y-3" data-testid="da-sync-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 p-0.5" role="group" aria-label="Fonte da análise">
          {[
            { id: "code_and_db" as const, label: "Código + banco" },
            { id: "code_only" as const, label: "Apenas código" },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              id={`da-source-${m.id}`}
              onClick={() => setSourceMode(m.id)}
              className={cx("px-3 py-1.5 rounded-lg text-sm font-bold", sourceMode === m.id ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-50")}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="w-px h-6 bg-slate-200 mx-1" />
        <button type="button" id="da-scan-full" disabled={scan.running} onClick={startFullScan} className={cx(btn, "bg-blue-600 text-white hover:bg-blue-700")}>
          <ScanSearch className="w-4 h-4" /> Análise completa
        </button>
        <select
          aria-label="Coleção para ler"
          id="da-scan-one-select"
          value={one}
          onChange={(e) => setOne(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white max-w-[220px]"
        >
          {collections.map((c) => (
            <option key={c.key} value={c.path}>
              {displayPath(c.path)}
            </option>
          ))}
        </select>
        <button type="button" id="da-scan-one" disabled={scan.running || !one} onClick={() => scanOne(one)} className={cx(btn, "border border-slate-200 hover:bg-slate-50")}>
          <Database className="w-4 h-4" /> Ler coleção
        </button>
        {scan.running ? (
          <button type="button" id="da-scan-pause" onClick={pause} className={cx(btn, "bg-amber-500 text-white hover:bg-amber-600")}>
            <Pause className="w-4 h-4" /> Pausar
          </button>
        ) : scan.queue.length > 0 ? (
          <button type="button" id="da-scan-resume" onClick={resume} className={cx(btn, "border border-slate-200 hover:bg-slate-50")}>
            <Play className="w-4 h-4" /> Continuar ({scan.queue.length})
          </button>
        ) : null}
        <label className="text-xs text-slate-500 inline-flex items-center gap-1 ml-auto">
          Amostra por coleção
          <select aria-label="Tamanho da amostra" value={sampleLimit} onChange={(e) => setSampleLimit(Number(e.target.value))} className="px-2 py-1 rounded-lg border border-slate-200 text-sm bg-white">
            {[3, 5, 10].map((n) => (
              <option key={n} value={n}>{n} docs</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => void reload()} disabled={loading || scan.running} title="Recarregar dados salvos" className={cx(btn, "border border-slate-200 hover:bg-slate-50")}>
          <RefreshCw className={cx("w-4 h-4", loading && "animate-spin")} />
        </button>
      </div>

      {(scan.running || scan.done.length > 0 || scan.failed.length > 0) && (
        <div className="text-sm text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1" data-testid="da-scan-progress">
          {scan.running && (
            <span className="inline-flex items-center gap-2 font-semibold text-blue-700">
              <Loader2 className="w-4 h-4 animate-spin" /> {scan.current ? `Lendo ${displayPath(scan.current)}…` : scan.message ?? "Preparando…"}
            </span>
          )}
          <span>{scan.done.length} lida(s)</span>
          {scan.queue.length > 0 && <span>{scan.queue.length} na fila</span>}
          {scan.failed.length > 0 && <span className="text-red-700">{scan.failed.length} com falha</span>}
          <span>~{scan.reads} leituras</span>
        </div>
      )}

      {scan.message && !scan.running && (
        <div
          role="status"
          data-testid="da-scan-message"
          className={cx(
            "flex items-start gap-2 rounded-xl px-3 py-2 text-sm",
            scan.quotaHit ? "bg-red-50 text-red-800 border border-red-100" : "bg-slate-50 text-slate-700 border border-slate-100"
          )}
        >
          {scan.quotaHit ? <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> : <Info className="w-4 h-4 mt-0.5 shrink-0" />}
          <span className="flex-1">
            {scan.message}
            {scan.failed.length > 0 && !scan.quotaHit && (
              <span className="block text-xs mt-1">Falhas: {scan.failed.map((f) => `${displayPath(f.collection)} (${f.message})`).join("; ")}</span>
            )}
          </span>
          <button type="button" aria-label="Fechar aviso" onClick={dismissScanMessage}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <p className="text-xs text-slate-400">
        Nada roda sozinho: a leitura do banco só acontece quando você clica. Cada coleção lê no máximo {sampleLimit} documentos, uma de cada vez.
      </p>
    </div>
  );
}

export function LoadWarnings() {
  const { warnings, fromCache, loading, slowLoad, loadedReads } = useDataArchitecture();
  const [open, setOpen] = useState(false);
  if (loading && slowLoad) {
    return (
      <div role="status" data-testid="da-load-slow" className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-start gap-2">
        <Loader2 className="w-4 h-4 mt-0.5 animate-spin shrink-0" />
        O Firestore está demorando para responder (rede instável ou serviço indisponível). A análise do código já está completa abaixo;
        observações e curadoria salvas aparecem assim que o banco responder.
      </div>
    );
  }
  if (loading) {
    return (
      <div className="text-sm text-slate-500 inline-flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Carregando observações e curadoria salvas…
      </div>
    );
  }
  if (!warnings.length && !fromCache) {
    return <p className="text-xs text-slate-400">Dados salvos carregados ({loadedReads} leituras).</p>;
  }
  const quota = warnings.some((w) => w.quota);
  return (
    <div role="alert" data-testid="da-load-warnings" className={cx("rounded-xl border px-4 py-3 text-sm", quota ? "bg-red-50 border-red-100 text-red-800" : "bg-amber-50 border-amber-100 text-amber-900")}>
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <div className="flex-1">
          {quota
            ? "A cota diária do Firestore acabou. A análise do código continua completa abaixo; dados do banco aparecem da última leitura salva neste navegador, se houver."
            : `Parte dos dados salvos não pôde ser carregada (${warnings.length}). O restante da página funciona normalmente.`}
          {fromCache && <span className="block text-xs mt-1">Mostrando observações do cache local deste navegador.</span>}
          {warnings.length > 0 && (
            <button type="button" onClick={() => setOpen((o) => !o)} className="block text-xs font-bold underline mt-1">
              {open ? "Ocultar detalhes" : "Ver detalhes"}
            </button>
          )}
          {open && (
            <ul className="text-xs mt-1 list-disc pl-4">
              {warnings.map((w, i) => (
                <li key={i}>
                  <b>{w.source}</b>: {w.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function Body() {
  const { catalogError } = useDataArchitecture();
  const [tab, setTab] = useState<TabId>("overview");
  const Active = TABS.find((t) => t.id === tab)?.el ?? OverviewTab;

  return (
    <div className="max-w-7xl mx-auto space-y-4" data-testid="da-page">
      <div className="flex items-center gap-3">
        <div className="bg-blue-50 p-2.5 rounded-xl text-blue-600">
          <Database className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-800">Arquitetura de Dados</h2>
          <p className="text-sm text-slate-500">Catálogo das coleções, campos, relações, regras e fluxos do POP-I — a partir do código e, quando você pedir, do banco.</p>
        </div>
      </div>

      <SectionBoundary title="Sincronização">
        <SyncPanel />
      </SectionBoundary>
      <SectionBoundary title="Avisos">
        <LoadWarnings />
      </SectionBoundary>
      {catalogError && (
        <div role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-800">
          Não foi possível montar o catálogo: {catalogError}
        </div>
      )}

      <nav className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`da-tab-${t.id}`}
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cx(
              "px-3 py-2 text-sm font-bold border-b-2 -mb-px",
              tab === t.id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"
            )}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <SectionBoundary title={TABS.find((t) => t.id === tab)?.label ?? tab} resetKey={tab}>
        <Active />
      </SectionBoundary>
    </div>
  );
}

export default function DataArchitecturePage({ config }: { config: ProjectConfig }) {
  const { userProfile } = usePopiData();
  if (!isAdminProfile(userProfile)) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-100 rounded-2xl p-6 text-sm text-slate-600" data-testid="da-denied">
        Apenas administradores ativos podem acessar a Arquitetura de Dados.
      </div>
    );
  }
  return (
    <DataArchitectureProvider config={config}>
      <SelectionProvider>
        <Body />
      </SelectionProvider>
    </DataArchitectureProvider>
  );
}
