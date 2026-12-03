import React from "react";
import { Database, RefreshCw, Search } from "lucide-react";
import {
  useDataArchitecture,
  type DataArchitectureTabId,
} from "../context/DataArchitectureContext";
import MetadataDetailDrawer from "./MetadataDetailDrawer";
import OverviewTab from "../tabs/OverviewTab";
import CatalogExplorerTab from "../tabs/CatalogExplorerTab";
import DataDictionaryTab from "../tabs/DataDictionaryTab";
import RelationshipGraphTab from "../tabs/RelationshipGraphTab";
import RelationshipMatrixTab from "../tabs/RelationshipMatrixTab";
import LineageImpactTab from "../tabs/LineageImpactTab";
import DiagnosticsTab from "../tabs/DiagnosticsTab";

const TAB_LABELS: Record<DataArchitectureTabId, string> = {
  overview: "Overview",
  catalog: "Catálogo",
  dictionary: "Dicionário",
  relationships: "Relacionamentos",
  matrix: "Matriz",
  lineage: "Linhagem",
  diagnostics: "Diagnósticos",
  history: "Histórico",
};

export default function DataArchitectureShell({
  projectName,
}: {
  projectName: string;
}) {
  const {
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    loading,
    scanning,
    refresh,
    enabledTabs,
    overview,
  } = useDataArchitecture();

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3">
          <div className="bg-blue-50 p-2.5 rounded-xl text-blue-600">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-black text-slate-800">Data Architecture</h2>
            <p className="text-sm text-slate-500">
              {projectName}
              {overview?.last_scan_at
                ? ` · última análise ${new Date(overview.last_scan_at).toLocaleString("pt-BR")}`
                : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar entidades e campos..."
              className="pl-8 pr-3 py-2 text-sm border border-slate-200 rounded-xl w-64 bg-white"
            />
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading || scanning}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 border-b border-slate-200 mb-4 overflow-x-auto">
        {enabledTabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`px-3 py-2 text-xs font-bold rounded-t-lg transition whitespace-nowrap ${
              activeTab === tab
                ? "text-blue-700 border-b-2 border-blue-600 bg-blue-50/50"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            {TAB_LABELS[tab]}
          </button>
        ))}
        {/* Abas futuras visíveis como desabilitadas para orientar o roadmap */}
        {(["history"] as DataArchitectureTabId[])
          .filter((t) => !enabledTabs.includes(t))
          .map((tab) => (
            <button
              key={tab}
              type="button"
              disabled
              title="Disponível em fases seguintes"
              className="px-3 py-2 text-xs font-bold text-slate-300 whitespace-nowrap cursor-not-allowed"
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
      </div>

      <div className="flex-1 min-h-0 flex gap-0 overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto pr-2">
          {loading && !overview ? (
            <p className="text-sm text-slate-500">Carregando catálogo...</p>
          ) : (
            <>
              {activeTab === "overview" && <OverviewTab />}
              {activeTab === "catalog" && <CatalogExplorerTab />}
              {activeTab === "dictionary" && <DataDictionaryTab />}
              {activeTab === "relationships" && <RelationshipGraphTab />}
              {activeTab === "matrix" && <RelationshipMatrixTab />}
              {activeTab === "lineage" && <LineageImpactTab />}
              {activeTab === "diagnostics" && <DiagnosticsTab />}
            </>
          )}
        </div>
        <MetadataDetailDrawer />
      </div>
    </div>
  );
}
