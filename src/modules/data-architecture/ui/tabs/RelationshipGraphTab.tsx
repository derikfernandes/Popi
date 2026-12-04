import React, { useMemo, useState } from "react";
import {
  buildFieldContainmentEdges,
  buildFieldNodesForEntity,
  projectArchitectureSubgraph,
} from "../../core/relationships/relationshipEngine.js";
import type {
  ArchitectureGraphEdge,
  ArchitectureGraphNode,
  ArchitectureRelationType,
} from "../../core/model/relationships.types.js";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";
import ArchitectureGraphCanvas from "../components/ArchitectureGraphCanvas.js";

const RELATION_FILTERS: Array<{ id: ArchitectureRelationType | "all"; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "CONTAINS", label: "Contém" },
  { id: "REFERENCES", label: "Referencia" },
  { id: "DEPENDS_ON", label: "Depende" },
  { id: "READS", label: "Lê" },
  { id: "AUTHORIZES", label: "Autoriza" },
  { id: "POTENTIAL_SEMANTIC_EQUIVALENT", label: "Equivalência" },
];

export default function RelationshipGraphTab() {
  const {
    catalog,
    selectedEntityId,
    selectEntity,
    selectField,
    selectedRelationshipId,
    selectRelationship,
  } = useDataArchitecture();

  const [depth, setDepth] = useState<1 | 2 | 3 | 4 | "all">(2);
  const [relationFilter, setRelationFilter] = useState<ArchitectureRelationType | "all">("all");
  const [expandedFields, setExpandedFields] = useState<Set<string>>(new Set());

  const relationships = catalog?.relationships || [];
  const entities = catalog?.entities || [];
  const fields = catalog?.fields || [];

  const projected = useMemo(() => {
    return projectArchitectureSubgraph({
      entities,
      relationships,
      focusEntityId: selectedEntityId,
      maxDepth: depth,
      expandFieldEntityIds: expandedFields,
      includeRelationTypes:
        relationFilter === "all" ? null : ([relationFilter] as ArchitectureRelationType[]),
    });
  }, [entities, relationships, selectedEntityId, depth, expandedFields, relationFilter]);

  const { nodes, edges } = useMemo(() => {
    const nodesOut: ArchitectureGraphNode[] = [...projected.nodes];
    const edgesOut: ArchitectureGraphEdge[] = [...projected.edges];
    for (const entityId of expandedFields) {
      const entity = entities.find((e) => e.id === entityId);
      if (!entity) continue;
      if (!nodesOut.some((n) => n.id === entityId)) continue;
      const fieldNodes = buildFieldNodesForEntity(entity, fields);
      nodesOut.push(...fieldNodes);
      edgesOut.push(...buildFieldContainmentEdges(entityId, fieldNodes));
    }
    return { nodes: nodesOut, edges: edgesOut };
  }, [projected, expandedFields, entities, fields]);

  const focusEntity = entities.find((e) => e.id === selectedEntityId) || null;
  const canExpandFields =
    !!focusEntity &&
    (focusEntity.kind === "collection" || focusEntity.kind === "subcollection");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-800">Mapa de Relacionamentos</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Grafo estilo Obsidian · LOD progressivo · {relationships.length} relações no catálogo
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] font-bold text-slate-500">
            Profundidade
            <select
              className="ml-2 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
              value={String(depth)}
              onChange={(e) => {
                const v = e.target.value;
                setDepth(v === "all" ? "all" : (Number(v) as 1 | 2 | 3 | 4));
              }}
            >
              <option value="1">1 salto</option>
              <option value="2">2 saltos</option>
              <option value="3">3 saltos</option>
              <option value="4">4 saltos</option>
              <option value="all">Todos</option>
            </select>
          </label>
          <label className="text-[11px] font-bold text-slate-500">
            Tipo
            <select
              className="ml-2 text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
              value={relationFilter}
              onChange={(e) =>
                setRelationFilter(e.target.value as ArchitectureRelationType | "all")
              }
            >
              {RELATION_FILTERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          {canExpandFields && (
            <button
              type="button"
              className="text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
              onClick={() => {
                setExpandedFields((prev) => {
                  const next = new Set(prev);
                  if (next.has(focusEntity!.id)) next.delete(focusEntity!.id);
                  else next.add(focusEntity!.id);
                  return next;
                });
              }}
            >
              {expandedFields.has(focusEntity!.id)
                ? "Ocultar campos"
                : "Expandir campos"}
            </button>
          )}
        </div>
      </div>

      <ArchitectureGraphCanvas
        nodes={nodes}
        edges={edges}
        selectedNodeId={selectedEntityId}
        selectedEdgeId={selectedRelationshipId}
        focusNodeId={selectedEntityId}
        hopDistances={projected.hopDistances}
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
        onSelectEdge={(id) => {
          selectEntity(null);
          selectField(null);
          selectRelationship(id);
        }}
      />
    </div>
  );
}
