import React, { useMemo, useState } from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { displayPath } from "../../core/paths";
import type { RelationType } from "../../core/types";
import { Badge, Card, Empty, EvidenceBadge, Select } from "../primitives";
import { useSelect } from "../DetailDrawer";

const TYPE_COLOR: Record<RelationType, string> = {
  contains: "#64748b",
  references: "#2563eb",
  denormalizes: "#d97706",
  derives_from: "#7c3aed",
  semantic_equivalent: "#db2777",
};
const TYPE_LABEL: Record<RelationType, string> = {
  contains: "contém (subcoleção)",
  references: "referencia",
  denormalizes: "copia campo de",
  derives_from: "derivado de",
  semantic_equivalent: "equivalente semântico",
};

const W = 820;
const H = 560;

export default function RelationshipsTab() {
  const { catalog } = useDataArchitecture();
  const select = useSelect();
  const [type, setType] = useState<"all" | RelationType>("all");
  const [focus, setFocus] = useState<string | null>(null);

  const rels = useMemo(
    () => (catalog?.relationships ?? []).filter((r) => (type === "all" || r.type === type) && (!focus || r.source === focus || r.target === focus)),
    [catalog, type, focus]
  );

  const layout = useMemo(() => {
    const nodes = catalog?.collections.map((c) => c.path) ?? [];
    const pos = new Map<string, { x: number; y: number }>();
    const cx = W / 2;
    const cy = H / 2;
    const r = Math.min(W, H) / 2 - 70;
    nodes.forEach((n, i) => {
      const a = (2 * Math.PI * i) / Math.max(1, nodes.length) - Math.PI / 2;
      pos.set(n, { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    });
    return { nodes, pos, cx, cy };
  }, [catalog]);

  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;

  const edgeGroups = new Map<string, number>();

  return (
    <div className="space-y-4" data-testid="da-relationships">
      <div className="flex flex-wrap gap-3 items-center">
        <Select
          label="Tipo de relação"
          value={type}
          onChange={(v) => setType(v as "all" | RelationType)}
          options={[{ value: "all", label: "Todos os tipos" }, ...(Object.keys(TYPE_LABEL) as RelationType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))]}
        />
        {focus && (
          <button type="button" onClick={() => setFocus(null)} className="text-sm font-bold text-blue-700 hover:underline">
            Limpar foco em {displayPath(focus)}
          </button>
        )}
        <div className="flex flex-wrap gap-3 text-xs text-slate-500">
          {(Object.keys(TYPE_LABEL) as RelationType[]).map((t) => (
            <span key={t} className="inline-flex items-center gap-1">
              <span className="w-3 h-0.5 inline-block" style={{ background: TYPE_COLOR[t] }} /> {TYPE_LABEL[t]}
            </span>
          ))}
        </div>
      </div>

      <Card title="Grafo de coleções" actions={<span className="text-xs text-slate-400">clique numa coleção para focar; duplo clique abre o detalhe</span>}>
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[640px]" role="img" aria-label="Grafo de relações entre coleções">
            <defs>
              {(Object.keys(TYPE_COLOR) as RelationType[]).map((t) => (
                <marker key={t} id={`arrow-${t}`} viewBox="0 0 10 10" refX="22" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill={TYPE_COLOR[t]} />
                </marker>
              ))}
            </defs>
            {rels.map((r) => {
              const a = layout.pos.get(r.source);
              const b = layout.pos.get(r.target);
              if (!a || !b || r.source === r.target) return null;
              const pair = [r.source, r.target].sort().join("|");
              const n = edgeGroups.get(pair) ?? 0;
              edgeGroups.set(pair, n + 1);
              const mx = (a.x + b.x) / 2;
              const my = (a.y + b.y) / 2;
              const bend = 0.15 + n * 0.12;
              const qx = mx + (layout.cx - mx) * bend;
              const qy = my + (layout.cy - my) * bend;
              return (
                <path
                  key={r.key}
                  d={`M ${a.x} ${a.y} Q ${qx} ${qy} ${b.x} ${b.y}`}
                  fill="none"
                  stroke={TYPE_COLOR[r.type]}
                  strokeWidth={r.evidence === "confirmed" || r.evidence === "validated" ? 2 : 1.2}
                  strokeDasharray={r.evidence === "inferred" ? "5 4" : undefined}
                  markerEnd={`url(#arrow-${r.type})`}
                  opacity={0.75}
                  className="cursor-pointer"
                  onClick={() => select({ kind: "relationship", key: r.key })}
                >
                  <title>{`${displayPath(r.source)} → ${displayPath(r.target)} · ${TYPE_LABEL[r.type]}${r.via_field ? ` (${r.via_field})` : ""}`}</title>
                </path>
              );
            })}
            {layout.nodes.map((n) => {
              const p = layout.pos.get(n)!;
              const col = catalog.collections.find((c) => c.path === n)!;
              const active = !focus || focus === n || rels.some((r) => r.source === n || r.target === n);
              return (
                <g
                  key={n}
                  transform={`translate(${p.x},${p.y})`}
                  className="cursor-pointer"
                  opacity={active ? 1 : 0.3}
                  onClick={() => setFocus(focus === n ? null : n)}
                  onDoubleClick={() => select({ kind: "collection", key: col.key })}
                  data-testid={`da-node-${n}`}
                >
                  <circle r={col.is_subcollection ? 9 : 13} fill={col.in_db ? "#10b981" : col.in_code ? "#3b82f6" : "#94a3b8"} stroke="#fff" strokeWidth={2} />
                  <text y={col.is_subcollection ? 22 : 26} textAnchor="middle" fontSize={11} fill="#334155" fontFamily="ui-monospace, monospace">
                    {displayPath(n).length > 26 ? `…${displayPath(n).slice(-24)}` : displayPath(n)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <p className="text-xs text-slate-500 mt-2">Verde: observada no banco · azul: só no código · linha tracejada: relação inferida pelo nome.</p>
      </Card>

      <Card title={`Relações (${rels.length})`}>
        <table className="w-full text-sm">
          <thead className="text-left text-[11px] uppercase text-slate-400">
            <tr>
              <th className="py-1">Origem</th>
              <th className="py-1">Tipo</th>
              <th className="py-1">Destino</th>
              <th className="py-1">Campo</th>
              <th className="py-1">Evidência</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rels.map((r) => (
              <tr key={r.key} className="hover:bg-slate-50 cursor-pointer" onClick={() => select({ kind: "relationship", key: r.key })}>
                <td className="py-1.5 font-mono text-[12px]">{displayPath(r.source)}</td>
                <td className="py-1.5"><Badge>{TYPE_LABEL[r.type]}</Badge></td>
                <td className="py-1.5 font-mono text-[12px]">{displayPath(r.target)}</td>
                <td className="py-1.5 font-mono text-[12px] text-slate-500">{r.via_field ?? "—"}</td>
                <td className="py-1.5"><EvidenceBadge level={r.evidence} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
