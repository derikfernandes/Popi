import React from "react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { Card, Empty, EvidenceBadge, Path, SeverityBadge, Stat, formatDate } from "../primitives";
import { useSelect } from "../DetailDrawer";

export default function OverviewTab() {
  const { catalog, code, sourceMode, observations } = useDataArchitecture();
  const select = useSelect();
  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;
  const m = catalog.metrics;
  const topIssues = catalog.issues.filter((i) => i.manual.review_status !== "validated" && i.manual.review_status !== "rejected").slice(0, 6);

  return (
    <div className="space-y-6" data-testid="da-overview">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-4">
        <Stat label="Coleções" value={m.collections} hint={`${m.subcollections} subcoleções`} />
        <Stat label="Campos" value={m.fields} hint={`${m.sensitive_fields} sensíveis`} />
        <Stat label="Relações" value={m.relationships} />
        <Stat label="Diagnósticos" value={m.issues_open} tone={m.issues_open ? "amber" : "green"} hint={`${m.issues_total} no total`} />
        <Stat
          label="Documentado"
          value={`${m.documented_pct}%`}
          tone={m.documented_pct > 60 ? "green" : "slate"}
          hint={`${catalog.fields.filter((f) => f.manual.description).length} de ${m.fields} campos descritos`}
        />
        <Stat
          label="Banco observado"
          value={sourceMode === "code_only" ? "—" : `${m.observed_collections}/${m.collections + m.subcollections}`}
          tone="blue"
          hint={sourceMode === "code_only" ? "visão apenas código" : catalog.last_db_observation_at ? `última leitura ${formatDate(catalog.last_db_observation_at)}` : "nenhuma leitura ainda"}
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Fontes desta análise">
          <ul className="text-sm text-slate-700 space-y-2">
            <li>
              <b>Código</b>: {code.files_scanned} arquivos analisados, {m.code_operations} operações Firestore, {code.types.length} tipos TypeScript
              {catalog.code_commit ? ` · commit ${catalog.code_commit.slice(0, 7)}` : ""} · gerado em {formatDate(catalog.code_generated_at)}.
            </li>
            <li>
              <b>Regras</b>: {code.rules.matches.length} blocos <code>match</code>, {code.rules.validators.length} validadores de esquema ({code.rules.line_count} linhas).
            </li>
            <li>
              <b>Banco</b>: {sourceMode === "code_only" ? "ignorado nesta visão." : observations.length ? `${observations.length} coleção(ões) com amostra salva.` : "nenhuma amostra ainda — use “Análise completa” ou leia uma coleção."}
            </li>
          </ul>
          <p className="text-xs text-slate-500 mt-3">
            A análise de código não consome leituras do Firestore e funciona mesmo com a cota diária esgotada.
          </p>
        </Card>

        <Card title="Principais pontos de atenção">
          {topIssues.length ? (
            <ul className="space-y-2">
              {topIssues.map((i) => (
                <li key={i.key}>
                  <button type="button" onClick={() => select({ kind: "issue", key: i.key })} className="text-left w-full flex items-start gap-2 hover:bg-slate-50 rounded-lg p-1.5">
                    <SeverityBadge severity={i.severity} />
                    <span className="text-sm text-slate-700">{i.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nenhum diagnóstico em aberto.</Empty>
          )}
        </Card>
      </div>

      <Card title="Mapa rápido">
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {catalog.collections
            .filter((c) => !c.is_subcollection)
            .map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => select({ kind: "collection", key: c.key })}
                className="text-left border border-slate-100 rounded-xl p-3 hover:border-blue-200 hover:bg-blue-50/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <Path value={c.path} className="font-bold" />
                  <EvidenceBadge level={c.evidence} />
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {c.field_keys.length} campos · {c.type_names.join(", ") || "sem tipo TS"}
                  {c.observation?.total_docs != null ? ` · ${c.observation.total_docs} docs` : ""}
                </div>
                {c.subcollections.length > 0 && (
                  <div className="text-xs text-slate-500 mt-1">↳ {c.subcollections.map((s) => s.split("/").pop()).join(", ")}</div>
                )}
              </button>
            ))}
        </div>
      </Card>
    </div>
  );
}
