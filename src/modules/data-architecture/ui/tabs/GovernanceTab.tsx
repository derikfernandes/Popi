import React, { useMemo } from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { displayPath } from "../../core/paths";
import { Badge, Card, Empty, Path, SensitivityBadge } from "../primitives";
import { useSelect } from "../DetailDrawer";

const GOVERNANCE_DETECTORS = new Set(["code_without_rules", "rules_without_code", "tenant_isolation", "sensitive_exposure", "rules_required_not_in_type"]);

export default function GovernanceTab() {
  const { catalog, code, config } = useDataArchitecture();
  const select = useSelect();

  const sensitive = useMemo(
    () => (catalog?.fields ?? []).filter((f) => f.sensitivity === "personal_pii" || f.sensitivity === "restricted_secret"),
    [catalog]
  );
  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;
  const govIssues = catalog.issues.filter((i) => GOVERNANCE_DETECTORS.has(i.detector));

  return (
    <div className="space-y-4" data-testid="da-governance">
      <Card title={`Regras do Firestore (${code.rules.matches.length} blocos)`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase text-slate-400">
              <tr>
                <th className="py-1 pr-3">Caminho</th>
                <th className="py-1 pr-3">Permissões</th>
                <th className="py-1 pr-3">Validadores</th>
                <th className="py-1">Linha</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {code.rules.matches.map((m) => (
                <tr key={`${m.raw_path}:${m.line}`}>
                  <td className="py-1.5 pr-3">
                    <code className="font-mono text-[12px]">{m.raw_path}</code>
                    {m.collection_group && <Badge tone="violet">collection group</Badge>}
                  </td>
                  <td className="py-1.5 pr-3 text-[12px]">
                    {m.allows.length ? (
                      m.allows.map((a) => (
                        <div key={a.line}>
                          <b>{a.ops.join(", ")}</b>: <span className="font-mono text-slate-600">{a.condition.length > 140 ? `${a.condition.slice(0, 140)}…` : a.condition}</span>
                        </div>
                      ))
                    ) : (
                      <span className="text-slate-400">herda/negado</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 text-[12px] font-mono">{m.validators.join(", ") || "—"}</td>
                  <td className="py-1.5 text-[12px]">{m.line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid xl:grid-cols-2 gap-4">
        <Card title={`Validadores de esquema (${code.rules.validators.length})`}>
          {code.rules.validators.length ? (
            <ul className="space-y-3 text-sm">
              {code.rules.validators.map((v) => (
                <li key={v.name}>
                  <div className="font-mono font-bold">{v.name}() <span className="text-slate-400 font-normal">linha {v.line}</span></div>
                  <div className="text-xs text-slate-600">
                    Obrigatórios: {v.required_fields.join(", ") || "—"}
                    {Object.keys(v.enums).length > 0 && <> · Enums: {Object.entries(v.enums).map(([k, e]) => `${k}=[${e.join("|")}]`).join("; ")}</>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nenhum validador encontrado.</Empty>
          )}
        </Card>

        <Card title="Isolamento por secretaria (multi-tenant)">
          <p className="text-xs text-slate-500 mb-2">Campos de tenant: {config.tenantFields.join(", ")}. Coleções isentas: {config.tenantExemptCollections.join(", ")}.</p>
          <ul className="text-sm space-y-1">
            {catalog.collections
              .filter((c) => !c.is_subcollection)
              .map((c) => {
                const hasTenant = catalog.fields.some((f) => f.collection === c.path && f.depth === 0 && config.tenantFields.includes(f.name));
                const exempt = config.tenantExemptCollections.includes(c.path);
                return (
                  <li key={c.key} className="flex items-center justify-between gap-2">
                    <Path value={c.path} />
                    {exempt ? <Badge>isenta</Badge> : hasTenant ? <Badge tone="green">tem campo de secretaria</Badge> : <Badge tone="amber">sem campo de secretaria</Badge>}
                  </li>
                );
              })}
          </ul>
        </Card>
      </div>

      <Card title={`Campos sensíveis (${sensitive.length})`}>
        <div className="flex flex-wrap gap-2">
          {sensitive.map((f) => (
            <button key={f.key} type="button" onClick={() => select({ kind: "field", key: f.key })} className="inline-flex items-center gap-1.5 border border-slate-100 rounded-lg px-2 py-1 hover:bg-slate-50">
              <span className="font-mono text-[12px]">{displayPath(f.collection)}.{f.path}</span>
              <SensitivityBadge value={f.sensitivity} />
            </button>
          ))}
        </div>
      </Card>

      <Card title={`Achados de governança (${govIssues.length})`}>
        {govIssues.length ? (
          <ul className="space-y-1 text-sm">
            {govIssues.map((i) => (
              <li key={i.key}>
                <button type="button" className="hover:underline text-left" onClick={() => select({ kind: "issue", key: i.key })}>
                  {i.title}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Código e regras estão coerentes.</Empty>
        )}
      </Card>
    </div>
  );
}
