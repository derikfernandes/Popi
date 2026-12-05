import React, { useMemo, useState } from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { Badge, Empty, EvidenceBadge, Path, ReviewBadge, SearchInput, Select } from "../primitives";
import { useSelect } from "../DetailDrawer";

type Group = "none" | "domain" | "parent";
type Source = "all" | "code_only" | "db_only" | "rules_only" | "both";

export default function CatalogTab() {
  const { catalog, config } = useDataArchitecture();
  const select = useSelect();
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<Group>("none");
  const [source, setSource] = useState<Source>("all");

  const rows = useMemo(() => {
    if (!catalog) return [];
    const s = q.trim().toLowerCase();
    return catalog.collections.filter((c) => {
      if (s && !`${c.path} ${c.type_names.join(" ")} ${c.manual.friendly_name ?? ""} ${c.manual.description ?? ""}`.toLowerCase().includes(s)) return false;
      if (source === "code_only" && !(c.in_code && !c.in_db)) return false;
      if (source === "db_only" && !(c.in_db && !c.in_code)) return false;
      if (source === "rules_only" && !(c.in_rules && !c.in_code)) return false;
      if (source === "both" && !(c.in_code && c.in_db)) return false;
      return true;
    });
  }, [catalog, q, source]);

  const groups = useMemo(() => {
    if (group === "none") return [{ name: null as string | null, items: rows }];
    const map = new Map<string, typeof rows>();
    for (const c of rows) {
      const k =
        group === "domain"
          ? config.domains.find((d) => d.id === (c.manual.business_domain ?? c.domain))?.name ?? "Sem domínio"
          : c.parent ?? c.path;
      map.set(k, [...(map.get(k) ?? []), c]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, items]) => ({ name, items }));
  }, [rows, group, config]);

  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;

  return (
    <div className="space-y-4" data-testid="da-catalog">
      <div className="flex flex-wrap gap-3">
        <SearchInput id="da-catalog-search" value={q} onChange={setQ} placeholder="Buscar coleção, tipo ou descrição…" />
        <Select
          label="Agrupar"
          value={group}
          onChange={(v) => setGroup(v as Group)}
          options={[
            { value: "none", label: "Sem agrupamento" },
            { value: "parent", label: "Agrupar por coleção-mãe" },
            { value: "domain", label: "Agrupar por domínio" },
          ]}
        />
        <Select
          label="Fonte"
          value={source}
          onChange={(v) => setSource(v as Source)}
          options={[
            { value: "all", label: "Todas as fontes" },
            { value: "both", label: "No código e no banco" },
            { value: "code_only", label: "Só no código" },
            { value: "db_only", label: "Só no banco" },
            { value: "rules_only", label: "Só nas regras" },
          ]}
        />
      </div>

      {groups.map((g) => (
        <div key={g.name ?? "all"} className="bg-white border border-slate-100 rounded-2xl overflow-hidden">
          {g.name && <div className="px-4 py-2 bg-slate-50 text-xs font-bold text-slate-500 uppercase">{g.name}</div>}
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase text-slate-400">
              <tr>
                <th className="px-4 py-2">Coleção</th>
                <th className="px-4 py-2">Tipo TS</th>
                <th className="px-4 py-2">Campos</th>
                <th className="px-4 py-2">Fontes</th>
                <th className="px-4 py-2">Docs</th>
                <th className="px-4 py-2">Evidência</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {g.items.map((c) => (
                <tr key={c.key} className="hover:bg-slate-50 cursor-pointer" onClick={() => select({ kind: "collection", key: c.key })}>
                  <td className="px-4 py-2">
                    <span style={{ paddingLeft: c.is_subcollection ? 16 : 0 }} className="inline-flex flex-col">
                      <Path value={c.path} className="font-semibold" />
                      {c.manual.friendly_name && <span className="text-xs text-slate-500">{c.manual.friendly_name}</span>}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-600">{c.type_names.join(", ") || "—"}</td>
                  <td className="px-4 py-2">{c.field_keys.length}</td>
                  <td className="px-4 py-2 space-x-1">
                    {c.in_code && <Badge tone="blue">código</Badge>}
                    {c.in_rules && <Badge tone="violet">regras</Badge>}
                    {c.in_db && <Badge tone="green">banco</Badge>}
                  </td>
                  <td className="px-4 py-2 text-xs">{c.observation?.total_docs ?? "—"}</td>
                  <td className="px-4 py-2 space-x-1">
                    <EvidenceBadge level={c.evidence} />
                    <ReviewBadge value={c.manual.review_status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!g.items.length && <div className="p-4"><Empty>Nenhuma coleção com esses filtros.</Empty></div>}
        </div>
      ))}
    </div>
  );
}
