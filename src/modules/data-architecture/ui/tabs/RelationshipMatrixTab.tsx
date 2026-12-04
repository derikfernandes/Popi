import React, { useMemo, useState } from "react";
import {
  buildRelationshipMatrix,
  getMatrixCell,
  summarizeMatrix,
} from "../../core/relationships/relationshipMatrix.js";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";

function cellClass(status: "confirmed" | "inferred" | "none", selected: boolean): string {
  const base = "w-7 h-7 rounded-md border text-[9px] font-bold transition";
  if (selected) return `${base} ring-2 ring-blue-500 ring-offset-1`;
  if (status === "confirmed") return `${base} bg-emerald-500/90 border-emerald-600 text-white`;
  if (status === "inferred") return `${base} bg-amber-200 border-amber-400 text-amber-900`;
  return `${base} bg-slate-100 border-slate-200 text-slate-300`;
}

export default function RelationshipMatrixTab() {
  const {
    catalog,
    selectEntity,
    selectRelationship,
    selectField,
    selectedRelationshipId,
  } = useDataArchitecture();

  const [includeSubs, setIncludeSubs] = useState(true);
  const [selected, setSelected] = useState<{ src: string; tgt: string } | null>(null);

  const matrix = useMemo(() => {
    if (!catalog) return null;
    return buildRelationshipMatrix({
      entities: catalog.entities,
      relationships: catalog.relationships || [],
      includeSubcollections: includeSubs,
    });
  }, [catalog, includeSubs]);

  const summary = matrix ? summarizeMatrix(matrix) : null;
  const cell =
    matrix && selected
      ? getMatrixCell(matrix, selected.src, selected.tgt)
      : null;
  const relDetails =
    cell && catalog
      ? (catalog.relationships || []).filter((r) => cell.relationship_ids.includes(r.id))
      : [];

  if (!matrix) {
    return <p className="text-sm text-slate-500">Carregue o catálogo para ver a matriz.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-800">Matriz de Relacionamentos</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Coleção × Coleção · clique na interseção para inspecionar
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600">
          <input
            type="checkbox"
            checked={includeSubs}
            onChange={(e) => setIncludeSubs(e.target.checked)}
          />
          Incluir subcoleções
        </label>
      </div>

      {summary && (
        <div className="flex flex-wrap gap-2 text-[11px] font-bold">
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-100">
            Confirmadas · {summary.confirmed}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-100">
            Inferidas · {summary.inferred}
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-slate-50 text-slate-500 border border-slate-100">
            Sem ligação · {summary.none}
          </span>
        </div>
      )}

      <div className="overflow-auto border border-slate-200 rounded-2xl bg-white">
        <table className="border-separate border-spacing-1 p-2 min-w-max">
          <thead>
            <tr>
              <th className="sticky left-0 bg-white z-10 text-[10px] text-slate-400 font-bold uppercase px-2">
                origem ↓ / destino →
              </th>
              {matrix.collections.map((c) => (
                <th
                  key={c.entity_id}
                  className="text-[9px] font-bold text-slate-500 max-w-[56px] truncate px-0.5"
                  title={c.collection_path}
                >
                  <div className="writing-mode-vertical transform -rotate-45 origin-bottom-left h-16 w-7 overflow-hidden">
                    {c.name}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.collections.map((row) => (
              <tr key={row.entity_id}>
                <th
                  className="sticky left-0 bg-white z-10 text-left text-[10px] font-bold text-slate-600 pr-2 max-w-[140px] truncate"
                  title={row.collection_path}
                >
                  {row.name}
                </th>
                {matrix.collections.map((col) => {
                  const c = getMatrixCell(matrix, row.entity_id, col.entity_id)!;
                  const isSel =
                    selected?.src === row.entity_id && selected?.tgt === col.entity_id;
                  return (
                    <td key={col.entity_id} className="p-0">
                      <button
                        type="button"
                        title={`${row.name} → ${col.name}: ${c.status}`}
                        className={cellClass(c.status, isSel)}
                        onClick={() => {
                          setSelected({ src: row.entity_id, tgt: col.entity_id });
                          selectField(null);
                          selectEntity(null);
                          if (c.relationship_ids[0]) {
                            selectRelationship(c.relationship_ids[0]);
                          } else {
                            selectRelationship(null);
                          }
                        }}
                      >
                        {c.status === "none" ? "" : c.relation_types.length}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cell && (
        <div className="border border-slate-200 rounded-2xl bg-white p-4 space-y-3">
          <div>
            <h4 className="text-sm font-black text-slate-800">Interseção selecionada</h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Status: <span className="font-bold">{cell.status}</span>
              {cell.max_confidence > 0
                ? ` · confiança máx. ${Math.round(cell.max_confidence * 100)}%`
                : ""}
            </p>
          </div>
          {cell.status === "none" ? (
            <p className="text-xs text-slate-500">
              Nenhuma relação identificada entre essas coleções nesta análise.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                <div className="bg-slate-50 rounded-xl px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-slate-400">Tipos</div>
                  <div className="font-semibold text-slate-700 mt-0.5">
                    {cell.relation_types.join(", ") || "—"}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Campos conectores
                  </div>
                  <div className="font-semibold text-slate-700 mt-0.5 break-all">
                    {cell.connecting_fields.join(", ") || "—"}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl px-3 py-2">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Cardinalidades
                  </div>
                  <div className="font-semibold text-slate-700 mt-0.5">
                    {cell.cardinalities.join(", ") || "—"}
                  </div>
                </div>
              </div>
              <ul className="space-y-2">
                {relDetails.map((r) => (
                  <li
                    key={r.id}
                    className={`text-xs rounded-xl border px-3 py-2 ${
                      selectedRelationshipId === r.id
                        ? "border-blue-300 bg-blue-50"
                        : "border-slate-100 bg-slate-50"
                    }`}
                  >
                    <button
                      type="button"
                      className="text-left w-full"
                      onClick={() => selectRelationship(r.id)}
                    >
                      <div className="font-bold text-slate-700">
                        {r.relation_type} · {r.cardinality}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {r.discovered.association_method} ·{" "}
                        {r.discovered.evidence_status} ·{" "}
                        {Math.round(r.discovered.confidence * 100)}%
                        {r.discovered.reference_field_path
                          ? ` · campo ${r.discovered.reference_field_path}`
                          : ""}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
