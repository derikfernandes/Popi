/**
 * Simula impacto de alteração/exclusão de campo, coleção, tipo ou endpoint.
 */
import type { DaEntityDoc, DaFieldDoc } from "../model/metadata.types.js";
import type { DaRelationshipDoc } from "../model/relationships.types.js";
import type {
  DaDependencyDoc,
  DaUsageDoc,
  ImpactAnalysisResult,
  ImpactChangeKind,
  ImpactItem,
  ImpactSeverity,
} from "../model/lineage.types.js";
import { buildLineageGraph } from "./lineageBuilder.js";

function emptySeverityCounts(): Record<ImpactSeverity, number> {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

function severityFor(kind: string, hop: number, changeKind: ImpactChangeKind): ImpactSeverity {
  if (changeKind.startsWith("delete")) {
    if (hop === 0 || hop === 1) {
      if (kind === "api_route" || kind === "page" || kind === "service") return "critical";
      if (kind === "collection" || kind === "subcollection" || kind === "field") return "critical";
      return "high";
    }
    if (hop === 2) return "high";
    return "medium";
  }
  // alter
  if (hop <= 1) {
    if (kind === "api_route" || kind === "page") return "high";
    if (kind === "service" || kind === "component") return "high";
    return "medium";
  }
  if (hop === 2) return "medium";
  return "low";
}

function labelFor(
  id: string,
  entities: Map<string, DaEntityDoc>,
  fields: Map<string, DaFieldDoc>
): { label: string; kind: string } {
  const field = fields.get(id);
  if (field) return { label: `${field.collection_path}.${field.field_path}`, kind: "field" };
  const ent = entities.get(id);
  if (ent) return { label: ent.name, kind: ent.kind };
  return { label: id, kind: "unknown" };
}

export interface AnalyzeImpactInput {
  subjectId: string;
  changeKind: ImpactChangeKind;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  relationships: DaRelationshipDoc[];
  dependencies: DaDependencyDoc[];
  usages: DaUsageDoc[];
  maxDepth?: number;
}

/**
 * Calcula elementos afetados direta e indiretamente por uma mudança hipotética.
 */
export function analyzeImpact(input: AnalyzeImpactInput): ImpactAnalysisResult {
  const maxDepth = input.maxDepth ?? 3;
  const entities = new Map(input.entities.map((e) => [e.id, e]));
  const fields = new Map(input.fields.map((f) => [f.id, f]));
  const subjectField = fields.get(input.subjectId);
  const subjectEntity = subjectField
    ? entities.get(subjectField.entity_id)
    : entities.get(input.subjectId);

  const subjectLabel = subjectField
    ? `${subjectField.collection_path}.${subjectField.field_path}`
    : subjectEntity?.name || input.subjectId;

  const graph = buildLineageGraph({
    focusId: input.subjectId,
    entities: input.entities,
    fields: input.fields,
    dependencies: input.dependencies,
    usages: input.usages,
    maxDepth,
    direction: "both",
  });

  const hopById = new Map<string, number>();
  hopById.set(graph.focusId, 0);
  for (const id of graph.upstreamIds) {
    // Approx hop via edge depth sum — use 1 as minimum
    hopById.set(id, hopById.get(id) ?? 1);
  }
  for (const id of graph.downstreamIds) {
    hopById.set(id, hopById.get(id) ?? 1);
  }
  // Refine hops from edges BFS
  const adj = new Map<string, string[]>();
  for (const e of graph.edges) {
    const a = adj.get(e.source) || [];
    a.push(e.target);
    adj.set(e.source, a);
    const b = adj.get(e.target) || [];
    b.push(e.source);
    adj.set(e.target, b);
  }
  const q = [graph.focusId];
  hopById.set(graph.focusId, 0);
  while (q.length) {
    const cur = q.shift()!;
    const base = hopById.get(cur) || 0;
    for (const next of adj.get(cur) || []) {
      if (!hopById.has(next) || (hopById.get(next) || 99) > base + 1) {
        hopById.set(next, base + 1);
        if (base + 1 < maxDepth) q.push(next);
      }
    }
  }

  const relatedUsages = input.usages.filter((u) => {
    if (u.subject_id === input.subjectId) return true;
    if (subjectField && u.subject_id === subjectField.entity_id) return true;
    if (subjectEntity && u.subject_id === subjectEntity.id) return true;
    if (subjectField && u.field_path === subjectField.field_path) return true;
    return false;
  });

  const items = new Map<string, ImpactItem>();

  const putItem = (item: ImpactItem) => {
    const prev = items.get(item.id);
    if (!prev || severityRank(item.severity) > severityRank(prev.severity)) {
      items.set(item.id, item);
    }
  };

  for (const [id, hop] of hopById) {
    if (id === graph.focusId && !subjectField) continue;
    const meta = labelFor(id, entities, fields);
    if (meta.kind === "unknown" && id !== input.subjectId) continue;
    putItem({
      id,
      label: meta.label,
      kind: meta.kind,
      severity: severityFor(meta.kind, hop, input.changeKind),
      hop,
      reason:
        hop === 0
          ? "elemento selecionado"
          : hop === 1
            ? "dependência direta na linhagem"
            : `dependência indireta (hop ${hop})`,
      evidence_status: entities.get(id)?.discovered.evidence_status || "confirmed_code",
      file_path: entities.get(id)?.code_path || fields.get(id)?.discovered.evidences[0]?.path || null,
    });
  }

  // Usages como impactos de código
  for (const usage of relatedUsages) {
    const hop = 1;
    const id = `usage:${usage.id}`;
    putItem({
      id,
      label: `${usage.operation} @ ${usage.file_path}${usage.line ? `:${usage.line}` : ""}`,
      kind: "usage",
      severity: severityFor("service", hop, input.changeKind),
      hop,
      reason: `uso no código (${usage.operation})`,
      evidence_status: usage.evidence_status,
      file_path: usage.file_path,
    });
  }

  // Relações estruturais envolvendo o sujeito
  for (const rel of input.relationships) {
    const touches =
      rel.source_entity_id === input.subjectId ||
      rel.target_entity_id === input.subjectId ||
      (subjectEntity &&
        (rel.source_entity_id === subjectEntity.id ||
          rel.target_entity_id === subjectEntity.id)) ||
      (subjectField &&
        rel.discovered.reference_field_path === subjectField.field_path);
    if (!touches) continue;
    const otherId =
      rel.source_entity_id === (subjectEntity?.id || input.subjectId)
        ? rel.target_entity_id
        : rel.source_entity_id;
    const meta = labelFor(otherId, entities, fields);
    putItem({
      id: `rel:${rel.id}`,
      label: `${rel.relation_type} → ${meta.label}`,
      kind: meta.kind,
      severity: severityFor(meta.kind, 1, input.changeKind),
      hop: 1,
      reason: `relação ${rel.relation_type}`,
      evidence_status: rel.discovered.evidence_status,
      file_path: rel.discovered.evidences[0]?.path || null,
    });
  }

  const all = [...items.values()].sort((a, b) => {
    const s = severityRank(b.severity) - severityRank(a.severity);
    if (s !== 0) return s;
    return a.hop - b.hop;
  });

  const direct = all.filter((i) => i.hop <= 1);
  const indirect = all.filter((i) => i.hop > 1);

  const severityCounts = emptySeverityCounts();
  for (const item of all) severityCounts[item.severity] += 1;

  return {
    subjectId: input.subjectId,
    subjectLabel,
    changeKind: input.changeKind,
    direct,
    indirect,
    usageCount: relatedUsages.length,
    dependencyCount: input.dependencies.filter(
      (d) =>
        d.origin_id === input.subjectId ||
        d.target_id === input.subjectId ||
        d.origin_id === subjectEntity?.id ||
        d.target_id === subjectEntity?.id ||
        d.path_node_ids.includes(input.subjectId)
    ).length,
    severityCounts,
  };
}

function severityRank(s: ImpactSeverity): number {
  switch (s) {
    case "critical":
      return 5;
    case "high":
      return 4;
    case "medium":
      return 3;
    case "low":
      return 2;
    case "info":
      return 1;
    default:
      return 0;
  }
}
