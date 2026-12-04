/**
 * Aba Linhagem + simulador de impacto (§3.6).
 * Visualização DAG left-to-right via react-force-graph-2d (dagMode="lr").
 */
import React, { useMemo, useState } from "react";
import { AlertTriangle, GitBranch, Search } from "lucide-react";
import { buildLineageGraph } from "../../core/lineage/lineageBuilder.js";
import { analyzeImpact } from "../../core/lineage/impactAnalyzer.js";
import type {
  ImpactChangeKind,
  ImpactSeverity,
  LineageGraphEdge,
  LineageGraphNode,
} from "../../core/model/lineage.types.js";
import type {
  ArchitectureGraphEdge,
  ArchitectureGraphNode,
} from "../../core/model/relationships.types.js";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";
import ArchitectureGraphCanvas from "../components/ArchitectureGraphCanvas.js";

const CHANGE_KINDS: Array<{ id: ImpactChangeKind; label: string }> = [
  { id: "alter_field", label: "Alterar campo" },
  { id: "delete_field", label: "Excluir campo" },
  { id: "alter_collection", label: "Alterar coleção" },
  { id: "delete_collection", label: "Excluir coleção" },
  { id: "alter_api", label: "Alterar API" },
  { id: "alter_type", label: "Alterar tipo TS" },
];

const SEVERITY_STYLE: Record<ImpactSeverity, string> = {
  critical: "bg-red-100 text-red-800 border-red-200",
  high: "bg-orange-100 text-orange-800 border-orange-200",
  medium: "bg-amber-100 text-amber-900 border-amber-200",
  low: "bg-slate-100 text-slate-700 border-slate-200",
  info: "bg-blue-50 text-blue-800 border-blue-100",
};

function toCanvasNodes(nodes: LineageGraphNode[]): ArchitectureGraphNode[] {
  return nodes.map((n) => ({
    id: n.id,
    label: n.label,
    kind: n.kind,
    domain_id: null,
    collection_path: n.collection_path,
    evidence_status: n.evidence_status,
    lod_tier: n.kind === "field" ? "field" : "core",
  }));
}

function toCanvasEdges(edges: LineageGraphEdge[]): ArchitectureGraphEdge[] {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    relation_type: "DEPENDS_ON",
    evidence_status: e.dashed ? "unverified" : "confirmed_code",
    confidence: e.confidence,
    cardinality: "unknown",
    dashed: e.dashed,
    validation_status: "unreviewed",
  }));
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export default function LineageImpactTab() {
  const {
    catalog,
    selectedEntityId,
    selectedFieldId,
    selectEntity,
    selectField,
    selectRelationship,
  } = useDataArchitecture();

  const [pickerQuery, setPickerQuery] = useState("");
  const [depth, setDepth] = useState<1 | 2 | 3 | 4>(2);
  const [direction, setDirection] = useState<"both" | "upstream" | "downstream">("both");
  const [changeKind, setChangeKind] = useState<ImpactChangeKind>("alter_field");
  const [mode, setMode] = useState<"lineage" | "impact">("lineage");

  const entities = catalog?.entities || [];
  const fields = catalog?.fields || [];
  const dependencies = catalog?.dependencies || [];
  const usages = catalog?.usages || [];
  const relationships = catalog?.relationships || [];

  const focusId = selectedFieldId || selectedEntityId;

  const selectable = useMemo(() => {
    const q = normalize(pickerQuery.trim());
    const entityOpts = entities
      .filter((e) =>
        ["collection", "subcollection", "api_route", "page", "component", "service"].includes(
          e.kind
        )
      )
      .map((e) => ({
        id: e.id,
        label: `${e.kind}: ${e.name}`,
        kind: e.kind,
        group: "entity" as const,
      }));
    const fieldOpts = fields.map((f) => ({
      id: f.id,
      label: `${f.collection_path}.${f.field_path}`,
      kind: "field",
      group: "field" as const,
    }));
    const all = [...entityOpts, ...fieldOpts];
    if (!q) return all.slice(0, 80);
    return all.filter((o) => normalize(o.label).includes(q)).slice(0, 80);
  }, [entities, fields, pickerQuery]);

  const lineageGraph = useMemo(() => {
    if (!focusId) {
      return {
        focusId: "",
        nodes: [] as LineageGraphNode[],
        edges: [] as LineageGraphEdge[],
        upstreamIds: [] as string[],
        downstreamIds: [] as string[],
      };
    }
    return buildLineageGraph({
      focusId,
      entities,
      fields,
      dependencies,
      usages,
      maxDepth: depth,
      direction,
    });
  }, [focusId, entities, fields, dependencies, usages, depth, direction]);

  const impact = useMemo(() => {
    if (!focusId) return null;
    return analyzeImpact({
      subjectId: focusId,
      changeKind,
      entities,
      fields,
      relationships,
      dependencies,
      usages,
      maxDepth: depth,
    });
  }, [focusId, changeKind, entities, fields, relationships, dependencies, usages, depth]);

  const canvasNodes = useMemo(
    () => toCanvasNodes(lineageGraph.nodes),
    [lineageGraph.nodes]
  );
  const canvasEdges = useMemo(
    () => toCanvasEdges(lineageGraph.edges),
    [lineageGraph.edges]
  );

  const hopDistances = useMemo(() => {
    const m = new Map<string, number>();
    m.set(lineageGraph.focusId, 0);
    for (const id of lineageGraph.upstreamIds) m.set(id, 1);
    for (const id of lineageGraph.downstreamIds) m.set(id, 1);
    return m;
  }, [lineageGraph]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-blue-600" />
            Dependências, Linhagem e Impacto
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Ciclo de vida Entrada → UI → Serviço/API → Firestore → Derivação ·{" "}
            {dependencies.length} deps · {usages.length} usos
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              className={`px-3 py-1.5 text-xs font-bold ${
                mode === "lineage" ? "bg-blue-600 text-white" : "bg-white text-slate-600"
              }`}
              onClick={() => setMode("lineage")}
            >
              Linhagem
            </button>
            <button
              type="button"
              className={`px-3 py-1.5 text-xs font-bold ${
                mode === "impact" ? "bg-blue-600 text-white" : "bg-white text-slate-600"
              }`}
              onClick={() => setMode("impact")}
            >
              Simulador
            </button>
          </div>
          <label className="text-[11px] font-bold text-slate-500">
            Profundidade
            <select
              className="ml-2 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value) as 1 | 2 | 3 | 4)}
            >
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          </label>
          {mode === "lineage" && (
            <label className="text-[11px] font-bold text-slate-500">
              Direção
              <select
                className="ml-2 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
                value={direction}
                onChange={(e) =>
                  setDirection(e.target.value as "both" | "upstream" | "downstream")
                }
              >
                <option value="both">Ambas</option>
                <option value="upstream">A montante</option>
                <option value="downstream">A jusante</option>
              </select>
            </label>
          )}
          {mode === "impact" && (
            <label className="text-[11px] font-bold text-slate-500">
              Mudança
              <select
                className="ml-2 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
                value={changeKind}
                onChange={(e) => setChangeKind(e.target.value as ImpactChangeKind)}
              >
                {CHANGE_KINDS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-4">
        <div className="bg-white border border-slate-100 rounded-2xl p-3 min-h-[320px] flex flex-col">
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder="Buscar coleção, campo ou API..."
              className="w-full pl-8 pr-2 py-2 text-xs border border-slate-200 rounded-xl"
            />
          </div>
          <div className="flex-1 overflow-y-auto space-y-0.5 max-h-[480px]">
            {selectable.length === 0 ? (
              <p className="text-xs text-slate-500 px-2 py-3">
                Nenhum item. Execute uma análise completa para popular usos e dependências.
              </p>
            ) : (
              selectable.map((opt) => {
                const active = focusId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      selectRelationship(null);
                      if (opt.group === "field") {
                        selectEntity(null);
                        selectField(opt.id);
                      } else {
                        selectField(null);
                        selectEntity(opt.id);
                      }
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition ${
                      active
                        ? "bg-blue-50 text-blue-800 font-bold border border-blue-100"
                        : "hover:bg-slate-50 text-slate-700 border border-transparent"
                    }`}
                  >
                    <span className="block truncate">{opt.label}</span>
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      {opt.kind}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          {!focusId ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-16 text-center text-sm text-slate-500">
              Selecione uma coleção, campo, página ou rota de API para inspecionar a linhagem.
            </div>
          ) : mode === "lineage" ? (
            <ArchitectureGraphCanvas
              nodes={canvasNodes}
              edges={canvasEdges}
              selectedNodeId={selectedFieldId || selectedEntityId}
              selectedEdgeId={null}
              focusNodeId={lineageGraph.focusId}
              hopDistances={hopDistances}
              dagMode="lr"
              dagLevelDistance={140}
              footerHint={`DAG LR · ↑ ${lineageGraph.upstreamIds.length} · ↓ ${lineageGraph.downstreamIds.length}`}
              height={480}
              onSelectNode={(id) => {
                selectRelationship(null);
                if (!id) {
                  selectEntity(null);
                  selectField(null);
                  return;
                }
                if (id.startsWith("fld__")) {
                  selectEntity(null);
                  selectField(id);
                  return;
                }
                selectField(null);
                selectEntity(id);
              }}
              onSelectEdge={() => {
                /* linhagem: arestas sem drawer de relação */
              }}
            />
          ) : (
            <div className="space-y-3">
              {impact && (
                <>
                  <div className="bg-white border border-slate-100 rounded-2xl p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-black text-slate-800">
                          Impacto: {impact.subjectLabel}
                        </h4>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Simulação «{CHANGE_KINDS.find((c) => c.id === changeKind)?.label}» ·{" "}
                          {impact.usageCount} usos · {impact.dependencyCount} deps
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(Object.keys(impact.severityCounts) as ImpactSeverity[]).map(
                          (sev) =>
                            impact.severityCounts[sev] > 0 ? (
                              <span
                                key={sev}
                                className={`text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-lg border ${SEVERITY_STYLE[sev]}`}
                              >
                                {sev} · {impact.severityCounts[sev]}
                              </span>
                            ) : null
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <ImpactList title="Direto (hop ≤ 1)" items={impact.direct} />
                    <ImpactList title="Indireto (hop > 1)" items={impact.indirect} />
                  </div>

                  {impact.direct.length === 0 && impact.indirect.length === 0 && (
                    <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2.5">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      Sem dependências catalogadas para este foco. Rode a análise completa após o
                      deploy das rules/`da_*`.
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ImpactList({
  title,
  items,
}: {
  title: string;
  items: Array<{
    id: string;
    label: string;
    kind: string;
    severity: ImpactSeverity;
    hop: number;
    reason: string;
    file_path?: string | null;
  }>;
}) {
  return (
    <div className="bg-white border border-slate-100 rounded-2xl p-3 max-h-[420px] overflow-y-auto">
      <h5 className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">
        {title} · {items.length}
      </h5>
      {items.length === 0 ? (
        <p className="text-xs text-slate-400 px-1">Nenhum item.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.slice(0, 60).map((item) => (
            <li
              key={item.id}
              className="rounded-xl border border-slate-100 px-2.5 py-2 text-xs text-slate-700"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold truncate">{item.label}</span>
                <span
                  className={`shrink-0 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border ${SEVERITY_STYLE[item.severity]}`}
                >
                  {item.severity}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {item.kind} · hop {item.hop} · {item.reason}
              </p>
              {item.file_path ? (
                <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                  {item.file_path}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
