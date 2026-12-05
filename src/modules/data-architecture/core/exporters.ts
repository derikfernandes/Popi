import type { Catalog, CatalogField } from "./types.js";
import { displayPath } from "./paths.js";

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function observedText(f: CatalogField): string {
  return Object.entries(f.observed_types)
    .map(([t, n]) => `${t}:${n}`)
    .join(" ");
}

export function exportFieldsCsv(catalog: Catalog): string {
  const header = [
    "colecao",
    "campo",
    "tipo_declarado",
    "tipos_observados",
    "obrigatorio_rules",
    "opcional_ts",
    "evidencia",
    "sensibilidade",
    "nome_amigavel",
    "descricao",
    "revisao",
    "arquivos_que_usam",
  ];
  const rows = catalog.fields.map((f) =>
    [
      displayPath(f.collection),
      f.path,
      f.declared_type ?? "",
      observedText(f),
      f.rules_required ? "sim" : "",
      f.declared_optional === null ? "" : f.declared_optional ? "sim" : "nao",
      f.evidence,
      f.sensitivity,
      f.manual.friendly_name ?? "",
      f.manual.description ?? "",
      f.manual.review_status,
      [...new Set(f.usages.map((u) => u.file))].join(" "),
    ]
      .map(csvCell)
      .join(",")
  );
  return [header.join(","), ...rows].join("\n");
}

export function exportCatalogJson(catalog: Catalog): string {
  return JSON.stringify(
    {
      generated_at: catalog.generated_at,
      code_commit: catalog.code_commit,
      metrics: catalog.metrics,
      collections: catalog.collections.map((c) => ({
        path: c.path,
        domain: c.domain,
        evidence: c.evidence,
        in_code: c.in_code,
        in_rules: c.in_rules,
        in_db: c.in_db,
        types: c.type_names,
        fixed_doc_ids: c.fixed_doc_ids,
        subcollections: c.subcollections,
        total_docs: c.observation?.total_docs ?? null,
        manual: c.manual,
      })),
      fields: catalog.fields.map((f) => ({
        collection: f.collection,
        path: f.path,
        kind: f.kind,
        declared_type: f.declared_type,
        observed_types: f.observed_types,
        rules_type: f.rules_type,
        rules_required: f.rules_required,
        evidence: f.evidence,
        sensitivity: f.sensitivity,
        usages: f.usages.length,
        manual: f.manual,
      })),
      relationships: catalog.relationships.map((r) => ({
        type: r.type,
        source: r.source,
        target: r.target,
        via: r.via_field,
        cardinality: r.cardinality,
        evidence: r.evidence,
        confidence: r.confidence,
      })),
      issues: catalog.issues.map((i) => ({
        detector: i.detector,
        severity: i.severity,
        title: i.title,
        recommendation: i.recommendation,
        review: i.manual.review_status,
      })),
    },
    null,
    2
  );
}

/** Markdown completo e um resumo pensado como contexto para agentes de IA (Cursor). */
export function exportCatalogMarkdown(catalog: Catalog, projectName: string, opts: { summary?: boolean } = {}): string {
  const m = catalog.metrics;
  const lines: string[] = [];
  lines.push(`# Arquitetura de dados — ${projectName}`);
  lines.push("");
  lines.push(
    `Gerado em ${catalog.generated_at}${catalog.code_commit ? ` · commit ${catalog.code_commit}` : ""}${
      catalog.last_db_observation_at ? ` · banco observado em ${catalog.last_db_observation_at}` : " · banco não observado (só código)"
    }.`
  );
  lines.push("");
  lines.push(
    `${m.collections} coleções, ${m.subcollections} subcoleções, ${m.fields} campos, ${m.relationships} relações, ${m.issues_open} diagnósticos em aberto.`
  );
  lines.push("");
  lines.push("> Antes de criar coleções/campos: consulte este catálogo, reutilize nomes existentes (snake_case), atualize interfaces em `src/types*.ts`, `firestore.rules` e rode `npm run da:scan-code`.");
  lines.push("");
  lines.push("## Coleções");
  for (const c of catalog.collections) {
    const ops = [...new Set(c.operations.map((o) => o.op))].join(", ");
    lines.push("");
    lines.push(`### \`${displayPath(c.path)}\``);
    lines.push(
      `- Domínio: ${c.domain ?? "—"} · Evidência: ${c.evidence} · Tipo TS: ${c.type_names.join(", ") || "—"}${
        c.fixed_doc_ids.length ? ` · Docs fixos: ${c.fixed_doc_ids.join(", ")}` : ""
      }`
    );
    if (c.manual.description) lines.push(`- ${c.manual.description}`);
    lines.push(`- Operações no código: ${ops || "nenhuma"} · Regras: ${c.in_rules ? "sim" : "não"} · Banco: ${c.in_db ? `observada (${c.observation?.sampled_docs} docs na amostra)` : "não observada"}`);
    if (!opts.summary) {
      const fs = catalog.fields.filter((f) => f.collection === c.path);
      if (fs.length) {
        lines.push("");
        lines.push("| Campo | Tipo | Banco | Obrigatório | Descrição |");
        lines.push("| --- | --- | --- | --- | --- |");
        for (const f of fs) {
          lines.push(
            `| \`${f.path}\` | ${f.declared_type ?? f.rules_type ?? "—"} | ${observedText(f) || "—"} | ${
              f.rules_required || f.declared_optional === false ? "sim" : ""
            } | ${(f.manual.description ?? "").replace(/\|/g, "/")} |`
          );
        }
      }
    } else {
      const top = catalog.fields.filter((f) => f.collection === c.path && f.depth === 0).map((f) => f.path);
      if (top.length) lines.push(`- Campos: ${top.map((t) => `\`${t}\``).join(", ")}`);
    }
  }
  lines.push("");
  lines.push("## Relações");
  for (const r of catalog.relationships.filter((x) => x.type !== "contains")) {
    lines.push(`- ${r.source} → ${r.target} (${r.type}${r.via_field ? ` via \`${r.via_field}\`` : ""}, ${r.evidence})`);
  }
  lines.push("");
  lines.push("## Diagnósticos em aberto");
  for (const i of catalog.issues.filter((x) => x.manual.review_status !== "validated" && x.manual.review_status !== "rejected").slice(0, opts.summary ? 25 : 500)) {
    lines.push(`- [${i.severity}] ${i.title} — ${i.recommendation}`);
  }
  lines.push("");
  return lines.join("\n");
}
