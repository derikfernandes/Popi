import React, { useMemo, useState } from "react";
import { useDataArchitecture } from "../context/DataArchitectureContext.js";
import { isFieldDocumented } from "../../core/discovery/coverageCalculator.js";

export default function DataDictionaryTab() {
  const { filteredFields, selectField, selectEntity, selectedFieldId } =
    useDataArchitecture();
  const [onlyUndocumented, setOnlyUndocumented] = useState(false);
  const [kindFilter, setKindFilter] = useState<string>("all");

  const rows = useMemo(() => {
    let list = filteredFields;
    if (onlyUndocumented) list = list.filter((f) => !isFieldDocumented(f));
    if (kindFilter !== "all") {
      list = list.filter((f) => f.structural_kind === kindFilter);
    }
    return [...list].sort((a, b) =>
      `${a.collection_path}.${a.field_path}`.localeCompare(
        `${b.collection_path}.${b.field_path}`
      )
    );
  }, [filteredFields, onlyUndocumented, kindFilter]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-xs text-slate-600 font-semibold">
          <input
            type="checkbox"
            checked={onlyUndocumented}
            onChange={(e) => setOnlyUndocumented(e.target.checked)}
          />
          Somente sem documentação
        </label>
        <select
          className="text-xs border border-slate-200 rounded-xl px-3 py-2"
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
        >
          <option value="all">Todas as estruturas</option>
          <option value="scalar">scalar</option>
          <option value="nested_object">nested_object</option>
          <option value="map">map</option>
          <option value="array_of_scalars">array_of_scalars</option>
          <option value="array_of_objects">array_of_objects</option>
        </select>
        <span className="text-xs text-slate-400 ml-auto">{rows.length} campos</span>
      </div>

      <div className="bg-white border border-slate-100 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="px-3 py-2.5 font-bold">Campo</th>
                <th className="px-3 py-2.5 font-bold">Coleção</th>
                <th className="px-3 py-2.5 font-bold">Tipo TS</th>
                <th className="px-3 py-2.5 font-bold">Estrutura</th>
                <th className="px-3 py-2.5 font-bold">Evidência</th>
                <th className="px-3 py-2.5 font-bold">Curadoria</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr
                  key={f.id}
                  className={`border-t border-slate-50 cursor-pointer hover:bg-blue-50/40 ${
                    selectedFieldId === f.id ? "bg-blue-50" : ""
                  }`}
                  onClick={() => {
                    selectField(f.id);
                    selectEntity(f.entity_id);
                  }}
                >
                  <td className="px-3 py-2 font-semibold text-slate-800">
                    <div>{f.manual.friendly_name || f.field_path}</div>
                    {f.manual.friendly_name ? (
                      <div className="text-[10px] font-mono text-slate-400">
                        {f.field_path}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-slate-600 font-mono">
                    {f.collection_path}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {f.discovered.declared_ts_type || "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{f.structural_kind}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {f.discovered.evidence_status}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {f.manual.validation_status}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                    Nenhum campo correspondente aos filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
