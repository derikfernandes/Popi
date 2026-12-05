import React, { useMemo, useState } from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { displayPath } from "../../core/paths";
import { Empty, EvidenceBadge, Path, ReviewBadge, SearchInput, Select, SensitivityBadge, typeText } from "../primitives";
import { useSelect } from "../DetailDrawer";

const PAGE = 150;

export default function DictionaryTab() {
  const { catalog } = useDataArchitecture();
  const select = useSelect();
  const [q, setQ] = useState("");
  const [coll, setColl] = useState("all");
  const [flag, setFlag] = useState("all");
  const [limit, setLimit] = useState(PAGE);

  const rows = useMemo(() => {
    if (!catalog) return [];
    const s = q.trim().toLowerCase();
    return catalog.fields.filter((f) => {
      if (coll !== "all" && f.collection !== coll) return false;
      if (s && !`${f.path} ${f.collection} ${f.declared_type ?? ""} ${f.manual.description ?? ""}`.toLowerCase().includes(s)) return false;
      if (flag === "sensitive" && !(f.sensitivity === "personal_pii" || f.sensitivity === "restricted_secret")) return false;
      if (flag === "mismatch" && !(f.in_db && Object.keys(f.observed_types).length > 1)) return false;
      if (flag === "unused" && f.usages.length) return false;
      if (flag === "db_only" && !(f.in_db && !f.in_code)) return false;
      if (flag === "undocumented" && f.manual.description) return false;
      return true;
    });
  }, [catalog, q, coll, flag]);

  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;

  return (
    <div className="space-y-4" data-testid="da-dictionary">
      <div className="flex flex-wrap gap-3">
        <SearchInput id="da-dictionary-search" value={q} onChange={(v) => { setQ(v); setLimit(PAGE); }} placeholder="Buscar campo, tipo ou descrição…" />
        <Select
          label="Coleção"
          value={coll}
          onChange={(v) => { setColl(v); setLimit(PAGE); }}
          options={[{ value: "all", label: "Todas as coleções" }, ...catalog.collections.map((c) => ({ value: c.path, label: displayPath(c.path) }))]}
        />
        <Select
          label="Filtro"
          value={flag}
          onChange={(v) => { setFlag(v); setLimit(PAGE); }}
          options={[
            { value: "all", label: "Todos os campos" },
            { value: "sensitive", label: "Sensíveis" },
            { value: "mismatch", label: "Tipos divergentes no banco" },
            { value: "unused", label: "Sem uso no código" },
            { value: "db_only", label: "Só no banco" },
            { value: "undocumented", label: "Sem descrição" },
          ]}
        />
      </div>
      <p className="text-xs text-slate-500">{rows.length} campo(s).</p>
      <div className="bg-white border border-slate-100 rounded-2xl overflow-auto max-h-[70vh]" data-testid="da-dictionary-scroll">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-white text-left text-[11px] uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2">Coleção</th>
              <th className="px-4 py-2">Campo</th>
              <th className="px-4 py-2">Tipo</th>
              <th className="px-4 py-2">Obrigatório</th>
              <th className="px-4 py-2">Banco</th>
              <th className="px-4 py-2">Usos</th>
              <th className="px-4 py-2">Sensibilidade</th>
              <th className="px-4 py-2">Evidência</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.slice(0, limit).map((f) => (
              <tr key={f.key} className="hover:bg-slate-50 cursor-pointer" onClick={() => select({ kind: "field", key: f.key })}>
                <td className="px-4 py-1.5"><Path value={f.collection} className="text-[11px] text-slate-500" /></td>
                <td className="px-4 py-1.5">
                  <span className="font-mono text-[12px]" style={{ paddingLeft: f.depth * 10 }}>{f.path}</span>
                  {f.manual.description && <div className="text-xs text-slate-500">{f.manual.description}</div>}
                </td>
                <td className="px-4 py-1.5 text-xs text-slate-600 max-w-[220px] truncate" title={typeText(f.declared_type, f.observed_types, f.rules_type)}>
                  {typeText(f.declared_type, f.observed_types, f.rules_type)}
                </td>
                <td className="px-4 py-1.5 text-xs">{f.rules_required || f.declared_optional === false ? "sim" : ""}</td>
                <td className="px-4 py-1.5 text-xs text-slate-600">
                  {Object.keys(f.observed_types).length ? Object.keys(f.observed_types).join(" | ") : "—"}
                </td>
                <td className="px-4 py-1.5 text-xs">{f.usages.length}</td>
                <td className="px-4 py-1.5"><SensitivityBadge value={f.sensitivity} /></td>
                <td className="px-4 py-1.5 space-x-1"><EvidenceBadge level={f.evidence} /><ReviewBadge value={f.manual.review_status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > limit && (
          <div className="p-3 text-center">
            <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="text-sm font-bold text-blue-700 hover:underline">
              Mostrar mais ({rows.length - limit} restantes)
            </button>
          </div>
        )}
        {!rows.length && <div className="p-4"><Empty>Nenhum campo com esses filtros.</Empty></div>}
      </div>
    </div>
  );
}
