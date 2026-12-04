import type { CoverageMode } from "../model/metadata.types.js";
import type { CatalogOverviewMetrics, CatalogState, DaFieldDoc } from "../model/metadata.types.js";

export function computeCoverageMode(
  sampledDocs: number,
  totalDocs: number
): { coverage_mode: CoverageMode; coverage_pct: number } {
  if (totalDocs <= 0) {
    return { coverage_mode: "complete", coverage_pct: 100 };
  }
  if (sampledDocs >= totalDocs) {
    return { coverage_mode: "complete", coverage_pct: 100 };
  }
  if (sampledDocs <= 0) {
    return { coverage_mode: "unknown", coverage_pct: 0 };
  }
  return {
    coverage_mode: "sampled",
    coverage_pct: Math.round((sampledDocs / totalDocs) * 100),
  };
}

export function isFieldDocumented(field: DaFieldDoc): boolean {
  const manual = field.manual;
  if (manual.validation_status === "validated") return true;
  if (manual.friendly_name && manual.friendly_name.trim()) return true;
  if (manual.functional_description && manual.functional_description.trim()) return true;
  if (field.ai_suggested?.functional_description) return true;
  return false;
}

export function computeCatalogOverview(state: CatalogState): CatalogOverviewMetrics {
  const collections = state.entities.filter((e) => e.kind === "collection").length;
  const subcollections = state.entities.filter((e) => e.kind === "subcollection").length;
  const fields = state.fields.length;
  const entities = state.entities.length;
  const documented = state.fields.filter(isFieldDocumented).length;
  const documented_fields_pct =
    fields === 0 ? 0 : Math.round((documented / fields) * 100);

  const lastRun = [...state.scanRuns].sort((a, b) =>
    (b.started_at || "").localeCompare(a.started_at || "")
  )[0];

  const unverified_entities = state.entities.filter(
    (e) => e.discovered.evidence_status === "unverified"
  ).length;
  const observed_only_entities = state.entities.filter(
    (e) =>
      e.discovered.observed_in_db &&
      !e.discovered.declared_in_code &&
      e.kind !== "domain"
  ).length;

  const issues = state.issues || [];
  const open_issues = issues.filter((i) => i.manual.validation_status !== "validated")
    .length;

  return {
    collections,
    subcollections,
    fields,
    entities,
    relationships: state.relationships?.length || 0,
    usages: state.usages?.length || 0,
    dependencies: state.dependencies?.length || 0,
    issues: issues.length,
    open_issues,
    documented_fields_pct,
    last_scan_at: lastRun?.finished_at || lastRun?.started_at || null,
    last_scan_status: lastRun?.status || null,
    unverified_entities,
    observed_only_entities,
  };
}

export function absenceLabel(field: Pick<DaFieldDoc, "discovered">): string {
  const d = field.discovered;
  if (d.present_in_docs_count > 0) return "presente";
  if (d.coverage_mode === "complete") {
    return "ausência comprovada no banco";
  }
  return `não observado na amostra (${d.sampled_docs_count} de ${d.collection_total_docs} docs, ${d.coverage_pct}%)`;
}
