/**
 * Exportações JSON / CSV / Markdown + resumo técnico para agentes (§6).
 * Nunca inclui valores de documentos de negócio.
 */
import type { CatalogState, DaEntityDoc, DaFieldDoc } from "../model/metadata.types.js";
import type { DaIssueDoc } from "../model/diagnostics.types.js";
import { isFieldDocumented } from "../discovery/coverageCalculator.js";
import type { ArchitectureSnapshotPayload, SnapshotDiffResult } from "./snapshotDiff.js";

export interface ExportBundle {
  json: string;
  csv_fields: string;
  markdown: string;
  agent_summary_markdown: string;
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function exportFieldsCsv(fields: DaFieldDoc[]): string {
  const header = [
    "id",
    "collection_path",
    "field_path",
    "structural_kind",
    "declared_ts_type",
    "observed_db_types",
    "documented",
    "sensitivity",
    "validation_status",
  ];
  const rows = fields.map((f) =>
    [
      f.id,
      f.collection_path,
      f.field_path,
      f.structural_kind,
      f.discovered.declared_ts_type || "",
      Object.keys(f.discovered.observed_db_types || {}).join("|"),
      isFieldDocumented(f) ? "yes" : "no",
      f.manual.sensitivity_class || f.ai_suggested?.sensitivity_hint || "",
      f.manual.validation_status,
    ]
      .map((v) => csvEscape(String(v)))
      .join(",")
  );
  return [header.join(","), ...rows].join("\n");
}

export function exportCatalogJson(catalog: CatalogState): string {
  const safe = {
    loadedAt: catalog.loadedAt,
    entities: catalog.entities.map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      collection_path: e.collection_path,
      domain_id: e.domain_id,
      evidence_status: e.discovered.evidence_status,
      declared_in_code: e.discovered.declared_in_code,
      observed_in_db: e.discovered.observed_in_db,
    })),
    fields: catalog.fields.map((f) => ({
      id: f.id,
      entity_id: f.entity_id,
      collection_path: f.collection_path,
      field_path: f.field_path,
      structural_kind: f.structural_kind,
      declared_ts_type: f.discovered.declared_ts_type,
      observed_db_types: f.discovered.observed_db_types,
      coverage_mode: f.discovered.coverage_mode,
      documented: isFieldDocumented(f),
      sensitivity: f.manual.sensitivity_class || null,
      validation_status: f.manual.validation_status,
    })),
    relationships: (catalog.relationships || []).map((r) => ({
      id: r.id,
      source_entity_id: r.source_entity_id,
      target_entity_id: r.target_entity_id,
      relation_type: r.relation_type,
      cardinality: r.cardinality,
      confidence: r.discovered.confidence,
      validation_status: r.manual.validation_status,
    })),
    issues: (catalog.issues || []).map((i) => ({
      id: i.id,
      detector_code: i.detector_code,
      severity: i.severity,
      title: i.title,
      validation_status: i.manual.validation_status,
    })),
    metrics: {
      entities: catalog.entities.length,
      fields: catalog.fields.length,
      relationships: catalog.relationships?.length || 0,
      usages: catalog.usages?.length || 0,
      dependencies: catalog.dependencies?.length || 0,
      issues: catalog.issues?.length || 0,
    },
  };
  return JSON.stringify(safe, null, 2);
}

export function exportCatalogMarkdown(catalog: CatalogState, projectName: string): string {
  const collections = catalog.entities.filter(
    (e) => e.kind === "collection" || e.kind === "subcollection"
  );
  const issues = catalog.issues || [];
  const lines: string[] = [
    `# Data Architecture — ${projectName}`,
    "",
    `Gerado em: ${catalog.loadedAt}`,
    "",
    "## Métricas",
    "",
    `- Entidades: ${catalog.entities.length}`,
    `- Coleções/subcoleções: ${collections.length}`,
    `- Campos: ${catalog.fields.length}`,
    `- Relacionamentos: ${catalog.relationships?.length || 0}`,
    `- Usos: ${catalog.usages?.length || 0}`,
    `- Dependências: ${catalog.dependencies?.length || 0}`,
    `- Issues: ${issues.length}`,
    "",
    "## Coleções",
    "",
  ];

  for (const col of collections.sort((a, b) =>
    (a.collection_path || a.name).localeCompare(b.collection_path || b.name)
  )) {
    lines.push(`### \`${col.collection_path || col.name}\` (${col.kind})`);
    lines.push("");
    const fields = catalog.fields
      .filter((f) => f.entity_id === col.id && !f.parent_field_id)
      .sort((a, b) => a.field_path.localeCompare(b.field_path));
    if (!fields.length) {
      lines.push("_Sem campos catalogados._");
      lines.push("");
      continue;
    }
    lines.push("| Campo | Tipo TS | Observado | Doc |");
    lines.push("| --- | --- | --- | --- |");
    for (const f of fields) {
      lines.push(
        `| \`${f.field_path}\` | ${f.discovered.declared_ts_type || "—"} | ${
          Object.keys(f.discovered.observed_db_types || {}).join(", ") || "—"
        } | ${isFieldDocumented(f) ? "sim" : "não"} |`
      );
    }
    lines.push("");
  }

  if (issues.length) {
    lines.push("## Diagnósticos (abertos)");
    lines.push("");
    for (const issue of issues
      .filter((i) => i.manual.validation_status !== "validated")
      .slice(0, 50)) {
      lines.push(`- **[${issue.severity}]** ${issue.title} (\`${issue.detector_code}\`)`);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push("");
  lines.push(
    "_Exportação estrutural apenas. Nenhum valor de documento de negócio, PII ou segredo é incluído._"
  );
  return lines.join("\n");
}

/** Resumo enxuto para agentes (Cursor / CI). */
export function exportAgentSummaryMarkdown(
  catalog: CatalogState,
  projectName: string,
  opts?: { maxCollections?: number; maxIssues?: number }
): string {
  const maxCollections = opts?.maxCollections ?? 40;
  const maxIssues = opts?.maxIssues ?? 25;
  const collections = catalog.entities
    .filter((e) => e.kind === "collection" || e.kind === "subcollection")
    .sort((a, b) => (a.collection_path || "").localeCompare(b.collection_path || ""));

  const lines: string[] = [
    `# DATA_ARCHITECTURE_SUMMARY — ${projectName}`,
    "",
    "> Contexto técnico compacto para agentes. Não substitui código-fonte nem inspeção do banco.",
    "",
    `Atualizado: ${catalog.loadedAt}`,
    "",
    "## Inventário",
    "",
    `- Coleções/subcoleções: ${collections.length}`,
    `- Campos: ${catalog.fields.length}`,
    `- Relacionamentos: ${catalog.relationships?.length || 0}`,
    `- Dependências: ${catalog.dependencies?.length || 0}`,
    `- Issues abertas: ${(catalog.issues || []).filter((i) => i.manual.validation_status !== "validated").length}`,
    "",
    "## Coleções (paths)",
    "",
  ];

  for (const col of collections.slice(0, maxCollections)) {
    const fieldCount = catalog.fields.filter((f) => f.entity_id === col.id).length;
    lines.push(`- \`${col.collection_path || col.name}\` — ${fieldCount} campos — evidência ${col.discovered.evidence_status}`);
  }
  if (collections.length > maxCollections) {
    lines.push(`- … +${collections.length - maxCollections} coleções`);
  }

  lines.push("");
  lines.push("## Regras para agentes");
  lines.push("");
  lines.push("1. Consultar este resumo e o catálogo `da_*` antes de criar coleções/campos.");
  lines.push("2. Verificar equivalência e padrões de nomenclatura.");
  lines.push("3. Analisar dependências/impacto.");
  lines.push("4. Justificar necessidade; atualizar schemas, rules e documentação.");
  lines.push("5. Nunca persistir valores de negócio, PII ou secrets em metadados/prompts.");
  lines.push("6. Documentação nunca substitui o código nem a verificação do Firestore.");
  lines.push("");

  const openIssues = (catalog.issues || []).filter(
    (i) => i.manual.validation_status !== "validated"
  );
  if (openIssues.length) {
    lines.push("## Issues prioritárias");
    lines.push("");
    const order = { critical: 0, high: 1, medium: 2, low: 3, info: 4 } as const;
    const sorted = [...openIssues].sort(
      (a, b) => order[a.severity] - order[b.severity]
    );
    for (const issue of sorted.slice(0, maxIssues)) {
      lines.push(`- [${issue.severity}] ${issue.title}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function buildExportBundle(
  catalog: CatalogState,
  projectName: string
): ExportBundle {
  return {
    json: exportCatalogJson(catalog),
    csv_fields: exportFieldsCsv(catalog.fields),
    markdown: exportCatalogMarkdown(catalog, projectName),
    agent_summary_markdown: exportAgentSummaryMarkdown(catalog, projectName),
  };
}

export function formatDiffMarkdown(
  diff: SnapshotDiffResult,
  fromVersion: number,
  toVersion: number
): string {
  const lines = [
    `# Diff v${fromVersion} → v${toVersion}`,
    "",
    `## Coleções +${diff.collections_added.length} / -${diff.collections_removed.length}`,
    ...diff.collections_added.map((c) => `- + \`${c}\``),
    ...diff.collections_removed.map((c) => `- − \`${c}\``),
    "",
    `## Campos +${diff.fields_added.length} / -${diff.fields_removed.length}`,
    `## Tipos alterados: ${diff.type_changes.length}`,
    ...diff.type_changes
      .slice(0, 30)
      .map((t) => `- \`${t.field_path}\`: ${t.before || "—"} → ${t.after || "—"}`),
    "",
    `## Relacionamentos +${diff.relationships_added.length} / -${diff.relationships_removed.length}`,
    `## Issues novas: ${diff.issues_new.length} · resolvidas: ${diff.issues_resolved.length}`,
    "",
  ];
  return lines.join("\n");
}

export type { ArchitectureSnapshotPayload, DaEntityDoc, DaFieldDoc, DaIssueDoc };
