import React, { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { impactOf } from "../../core/catalog";
import { displayPath } from "../../core/paths";
import type { CodeOperation, LineageStep } from "../../core/types";
import { Badge, Card, Empty, Select } from "../primitives";

const KIND_TONE: Record<string, "blue" | "violet" | "amber" | "green" | "slate"> = {
  page: "green",
  component: "blue",
  context: "violet",
  service: "amber",
  api: "amber",
};

function Chain({ op, chain }: { op: CodeOperation; chain: LineageStep[] }) {
  const steps = [...chain].sort((a, b) => b.depth - a.depth);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs py-1.5">
      {steps.map((s, i) => (
        <React.Fragment key={`${s.symbol}-${i}`}>
          <span title={s.file} className="inline-flex items-center gap-1">
            <Badge tone={KIND_TONE[s.kind] ?? "slate"}>{s.kind}</Badge>
            <span className="font-mono">{s.name}</span>
          </span>
          <ArrowRight className="w-3 h-3 text-slate-300" />
        </React.Fragment>
      ))}
      <span className="font-mono text-slate-500">
        {op.op} <span className="text-slate-400">({op.file}:{op.line})</span>
      </span>
    </div>
  );
}

export default function LineageTab() {
  const { catalog } = useDataArchitecture();
  const [coll, setColl] = useState<string>(() => catalog?.collections.find((c) => c.path === "popis")?.path ?? catalog?.collections[0]?.path ?? "");
  const [field, setField] = useState<string>("");

  const lin = catalog?.lineage[coll];
  const fields = useMemo(() => (catalog?.fields ?? []).filter((f) => f.collection === coll && f.depth === 0), [catalog, coll]);
  const impact = useMemo(() => (catalog && coll ? impactOf(catalog, { collection: coll, field: field || null }) : null), [catalog, coll, field]);

  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;

  return (
    <div className="space-y-4" data-testid="da-lineage">
      <div className="flex flex-wrap gap-3">
        <Select
          label="Coleção"
          value={coll}
          onChange={(v) => { setColl(v); setField(""); }}
          options={catalog.collections.map((c) => ({ value: c.path, label: displayPath(c.path) }))}
        />
        <Select label="Campo" value={field} onChange={setField} options={[{ value: "", label: "Coleção inteira" }, ...fields.map((f) => ({ value: f.path, label: f.path }))]} />
      </div>

      {lin ? (
        <div className="grid xl:grid-cols-2 gap-4">
          <Card title={`Quem escreve (${lin.writers.length})`}>
            {lin.writers.length ? lin.writers.map((w, i) => <Chain key={i} {...w} />) : <Empty>Nenhum ponto de escrita no código do app (pode ser escrita pela API/servidor ou externa).</Empty>}
          </Card>
          <Card title={`Quem lê (${lin.readers.length})`}>
            {lin.readers.length ? lin.readers.map((r, i) => <Chain key={i} {...r} />) : <Empty>Nenhuma leitura no código.</Empty>}
          </Card>
          <Card title="Fluxo entre coleções">
            <p className="text-sm text-slate-700">
              <b>Alimentada por:</b> {lin.derived_from.length ? lin.derived_from.map(displayPath).join(", ") : "—"}
            </p>
            <p className="text-sm text-slate-700 mt-1">
              <b>Alimenta:</b> {lin.feeds.length ? lin.feeds.map(displayPath).join(", ") : "—"}
            </p>
            <p className="text-sm text-slate-700 mt-1">
              <b>Páginas envolvidas:</b> {lin.pages.length ? lin.pages.map((p) => p.split("#").pop()).join(", ") : "—"}
            </p>
          </Card>
          {impact && (
            <Card title={`Impacto de alterar ${field ? `o campo ${field}` : "a coleção"}`}>
              <ul className="text-sm text-slate-700 space-y-1">
                <li>{impact.files.length} arquivo(s): <span className="font-mono text-xs">{impact.files.join(", ") || "—"}</span></li>
                <li>{impact.pages.length} página(s): {impact.pages.map((p) => p.split("#").pop()).join(", ") || "—"}</li>
                <li>{impact.relationships.length} relação(ões) afetadas</li>
                <li>Coleções dependentes: {impact.dependent_collections.map(displayPath).join(", ") || "—"}</li>
              </ul>
            </Card>
          )}
        </div>
      ) : (
        <Empty>Sem linhagem para esta coleção.</Empty>
      )}
    </div>
  );
}
