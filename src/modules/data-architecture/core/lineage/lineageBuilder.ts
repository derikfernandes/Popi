/**
 * Constrói usos granulares (`da_usage`), cadeias de dependência (`da_dependencies`)
 * e entidades de UI/serviço a partir do catálogo + manifesto estático.
 */
import type { ProjectArchitectureConfig } from "../ports/config.port.js";
import type { StaticCodeManifest } from "../ports/codeAnalyzer.port.js";
import type {
  DaEntityDoc,
  DaFieldDoc,
  EvidenceClassification,
  ManualEntityMetadata,
  TechnicalEvidence,
} from "../model/metadata.types.js";
import type { DaRelationshipDoc } from "../model/relationships.types.js";
import type {
  DaDependencyDoc,
  DaUsageDoc,
  LineageGraph,
  LineageGraphEdge,
  LineageGraphNode,
  LineageStage,
  UsageOperation,
} from "../model/lineage.types.js";
import {
  dependencyId,
  entityIdForApiRoute,
  entityIdForCollection,
  entityIdForSubcollection,
  entityIdForUiSymbol,
  fieldIdForPath,
  usageId,
} from "../model/stableIds.js";

const DEFAULT_MANUAL: ManualEntityMetadata = {
  validation_status: "unreviewed",
};

function nowIso(): string {
  return new Date().toISOString();
}

function entityIdForPathHint(collectionPath: string): string | null {
  const parts = collectionPath.split("/").filter(Boolean);
  if (parts.length === 1) return entityIdForCollection(parts[0]);
  if (parts.length >= 3) {
    return entityIdForSubcollection(parts[0], parts[parts.length - 1]);
  }
  return entityIdForCollection(parts[0]);
}

function stageForEntityKind(kind: string): LineageStage {
  switch (kind) {
    case "page":
      return "ui";
    case "component":
      return "ui";
    case "service":
    case "context":
      return "service";
    case "api_route":
      return "api";
    case "collection":
    case "subcollection":
      return "persistence";
    case "ts_interface":
    case "ts_type":
      return "derivation";
    default:
      return "consumer";
  }
}

function mapFsOp(op: string): UsageOperation {
  switch (op) {
    case "read":
    case "query":
    case "list":
      return op === "list" ? "read" : (op as UsageOperation);
    case "create":
    case "update":
    case "delete":
      return op;
    default:
      return "unknown";
  }
}

function mergeEvidences(a: TechnicalEvidence[], b: TechnicalEvidence[]): TechnicalEvidence[] {
  const key = (e: TechnicalEvidence) => `${e.kind}|${e.path || ""}|${e.line || ""}|${e.detail}`;
  const seen = new Set(a.map(key));
  const out = [...a];
  for (const e of b) {
    const k = key(e);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(e);
    }
  }
  return out.slice(0, 20);
}

function classifyFileStage(filePath: string): LineageStage {
  const p = filePath.replace(/\\/g, "/");
  if (p.startsWith("src/pages/")) return "ui";
  if (p.startsWith("src/components/")) return "ui";
  if (p.startsWith("src/contexts/") || p.includes("Sync.ts") || p.startsWith("src/services/")) {
    return "service";
  }
  if (p.startsWith("api/")) return "api";
  if (p === "firestore.rules") return "api";
  return "service";
}

export interface BuildLineageInput {
  config: ProjectArchitectureConfig;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  relationships: DaRelationshipDoc[];
  manifest: StaticCodeManifest | null;
  existingUsages?: DaUsageDoc[];
  existingDependencies?: DaDependencyDoc[];
}

export interface BuildLineageResult {
  /** Entidades de página/componente/serviço/contexto a mesclar no catálogo. */
  uiEntities: DaEntityDoc[];
  usages: DaUsageDoc[];
  dependencies: DaDependencyDoc[];
}

/**
 * Cria entidades de UI/serviço a partir do manifesto (se ainda não existirem).
 */
export function buildUiEntitiesFromManifest(
  manifest: StaticCodeManifest | null,
  existingEntities: DaEntityDoc[],
  verifiedAt = nowIso()
): DaEntityDoc[] {
  if (!manifest?.uiSymbols?.length) return [];
  const existingIds = new Set(existingEntities.map((e) => e.id));
  const byId = new Map<string, DaEntityDoc>();

  for (const sym of manifest.uiSymbols) {
    const kind =
      sym.kind === "context" ? "service" : (sym.kind as DaEntityDoc["kind"]);
    const id = entityIdForUiSymbol(
      sym.kind === "context" ? "context" : sym.kind,
      sym.file_path,
      sym.symbol_name
    );
    if (existingIds.has(id) || byId.has(id)) continue;
    const prev = existingEntities.find((e) => e.id === id);
    byId.set(id, {
      id,
      kind,
      name: sym.symbol_name,
      collection_path: null,
      parent_entity_id: null,
      domain_id: null,
      code_path: sym.file_path,
      discovered: {
        evidence_status: "confirmed_code",
        evidences: [
          {
            kind: "typescript",
            path: sym.file_path,
            line: sym.line,
            detail: `${sym.kind} ${sym.symbol_name}`,
          },
        ],
        declared_in_code: true,
        observed_in_db: false,
        first_seen_at: prev?.discovered.first_seen_at || verifiedAt,
        last_verified_at: verifiedAt,
      },
      ai_suggested: null,
      manual: prev?.manual || { ...DEFAULT_MANUAL },
    });
  }

  return [...byId.values()];
}

function resolveFieldSubjects(
  fields: DaFieldDoc[],
  propertyName: string
): DaFieldDoc[] {
  return fields.filter((f) => {
    const leaf = f.field_path.split(".").pop()?.replace(/\[\]$/, "") || f.field_path;
    return leaf === propertyName || f.field_path === propertyName || f.field_path.endsWith(`.${propertyName}`);
  });
}

/**
 * Consolida usos e cadeias de linhagem.
 */
export function buildLineageArtifacts(input: BuildLineageInput): BuildLineageResult {
  const verifiedAt = nowIso();
  const existingUsageMap = new Map((input.existingUsages || []).map((u) => [u.id, u]));
  const existingDepMap = new Map((input.existingDependencies || []).map((d) => [d.id, d]));

  const uiEntities = buildUiEntitiesFromManifest(
    input.manifest,
    input.entities,
    verifiedAt
  );
  const allEntities = [...input.entities, ...uiEntities];
  const byId = new Map(allEntities.map((e) => [e.id, e]));
  const fieldsById = new Map(input.fields.map((f) => [f.id, f]));

  const usages = new Map<string, DaUsageDoc>();
  const putUsage = (draft: DaUsageDoc) => {
    const prev = existingUsageMap.get(draft.id) || usages.get(draft.id);
    if (!prev) {
      usages.set(draft.id, draft);
      return;
    }
    usages.set(draft.id, {
      ...draft,
      evidences: mergeEvidences(prev.evidences, draft.evidences),
      first_seen_at: prev.first_seen_at || draft.first_seen_at,
    });
  };

  // 1) Firestore SDK usages → da_usage + ligação arquivo→coleção
  if (input.manifest) {
    for (const fsUsage of input.manifest.firestoreUsages) {
      if (!fsUsage.collection_path_literal) continue;
      const entityId = entityIdForPathHint(fsUsage.collection_path_literal);
      if (!entityId || !byId.has(entityId)) continue;
      const op = mapFsOp(fsUsage.operation);
      const id = usageId(entityId, fsUsage.file_path, op, fsUsage.line);
      putUsage({
        id,
        subject_id: entityId,
        subject_kind: "entity",
        operation: op,
        file_path: fsUsage.file_path,
        function_name: fsUsage.function_name,
        symbol_name: fsUsage.function_name,
        line: fsUsage.line,
        api_route: null,
        collection_path: fsUsage.collection_path_literal,
        field_path: null,
        evidence_status: "confirmed_code",
        evidences: [
          {
            kind: "typescript",
            path: fsUsage.file_path,
            line: fsUsage.line,
            detail: `${fsUsage.operation} ${fsUsage.collection_path_literal}`,
          },
        ],
        first_seen_at: verifiedAt,
        last_verified_at: verifiedAt,
      });

      for (const whereField of fsUsage.where_fields) {
        const candidates = resolveFieldSubjects(input.fields, whereField).filter(
          (f) => f.entity_id === entityId
        );
        for (const field of candidates.length ? candidates : []) {
          const fid = usageId(field.id, fsUsage.file_path, "query", fsUsage.line);
          putUsage({
            id: fid,
            subject_id: field.id,
            subject_kind: "field",
            operation: "query",
            file_path: fsUsage.file_path,
            function_name: fsUsage.function_name,
            symbol_name: fsUsage.function_name,
            line: fsUsage.line,
            api_route: null,
            collection_path: field.collection_path,
            field_path: field.field_path,
            evidence_status: "confirmed_code",
            evidences: [
              {
                kind: "typescript",
                path: fsUsage.file_path,
                line: fsUsage.line,
                detail: `where('${whereField}')`,
              },
            ],
            first_seen_at: verifiedAt,
            last_verified_at: verifiedAt,
          });
        }
      }
    }

    // 2) Property usages → campos
    for (const prop of input.manifest.propertyUsages || []) {
      const subjects = resolveFieldSubjects(input.fields, prop.property_name);
      for (const field of subjects) {
        const id = usageId(field.id, prop.file_path, "read", prop.line);
        putUsage({
          id,
          subject_id: field.id,
          subject_kind: "field",
          operation: classifyFileStage(prop.file_path) === "ui" ? "render" : "transform",
          file_path: prop.file_path,
          function_name: prop.function_name,
          symbol_name: prop.symbol_name,
          line: prop.line,
          api_route: null,
          collection_path: field.collection_path,
          field_path: field.field_path,
          evidence_status: "confirmed_code",
          evidences: [
            {
              kind: "typescript",
              path: prop.file_path,
              line: prop.line,
              detail: `${prop.access_kind}:${prop.property_name}`,
            },
          ],
          first_seen_at: verifiedAt,
          last_verified_at: verifiedAt,
        });
      }
    }

    // 3) Fetch → API routes
    for (const call of input.manifest.fetchCalls || []) {
      const routeEntityId = guessApiEntityId(call.api_path, call.method, input.manifest);
      if (!routeEntityId || !byId.has(routeEntityId)) continue;
      const id = usageId(routeEntityId, call.file_path, "fetch_api", call.line);
      putUsage({
        id,
        subject_id: routeEntityId,
        subject_kind: "entity",
        operation: "fetch_api",
        file_path: call.file_path,
        function_name: call.function_name,
        symbol_name: call.function_name,
        line: call.line,
        api_route: call.api_path,
        collection_path: null,
        field_path: null,
        evidence_status: "confirmed_code",
        evidences: [
          {
            kind: "api_route",
            path: call.file_path,
            line: call.line,
            detail: `fetch ${call.method || "GET"} ${call.api_path}`,
          },
        ],
        first_seen_at: verifiedAt,
        last_verified_at: verifiedAt,
      });
    }

    // 4) Rules VALIDATES / AUTHORIZES → usage
    for (const matcher of input.manifest.rulesMatchers || []) {
      const pathHint = matcher.path_pattern
        .replace(/\{[^}]+\}/g, "{id}")
        .replace(/^\//, "");
      const top = pathHint.split("/")[0];
      if (!top || top.startsWith("da_")) continue;
      const entityId =
        pathHint.includes("/") && pathHint.split("/").length >= 3
          ? entityIdForSubcollection(top, pathHint.split("/").pop() || top)
          : entityIdForCollection(top);
      if (!byId.has(entityId)) continue;
      const id = usageId(entityId, "firestore.rules", "authorize", null);
      putUsage({
        id,
        subject_id: entityId,
        subject_kind: "entity",
        operation: "authorize",
        file_path: "firestore.rules",
        function_name: matcher.helpers_referenced[0] || null,
        symbol_name: matcher.validators_referenced[0] || null,
        line: null,
        api_route: null,
        collection_path: pathHint,
        field_path: null,
        evidence_status: "confirmed_code",
        evidences: [
          {
            kind: "firestore_rules",
            path: "firestore.rules",
            detail: `match ${matcher.path_pattern}`,
          },
        ],
        first_seen_at: verifiedAt,
        last_verified_at: verifiedAt,
      });
    }
  }

  // 5) Dependências consolidadas
  const dependencies = new Map<string, DaDependencyDoc>();
  const putDep = (draft: DaDependencyDoc) => {
    const prev = existingDepMap.get(draft.id) || dependencies.get(draft.id);
    if (!prev) {
      dependencies.set(draft.id, draft);
      return;
    }
    dependencies.set(draft.id, {
      ...draft,
      evidences: mergeEvidences(prev.evidences, draft.evidences),
      confidence: Math.max(prev.confidence, draft.confidence),
      first_seen_at: prev.first_seen_at || draft.first_seen_at,
      path_node_ids:
        draft.path_node_ids.length >= prev.path_node_ids.length
          ? draft.path_node_ids
          : prev.path_node_ids,
    });
  };

  const makeDep = (args: {
    origin: string;
    target: string;
    originStage: LineageStage;
    targetStage: LineageStage;
    depth: number;
    path: string[];
    summary: string;
    confidence: number;
    evidence_status: EvidenceClassification;
    evidences: TechnicalEvidence[];
  }): DaDependencyDoc | null => {
    if (!byId.has(args.origin) || !byId.has(args.target)) return null;
    if (args.origin === args.target) return null;
    const id = dependencyId(args.origin, args.target, args.summary);
    return {
      id,
      origin_id: args.origin,
      target_id: args.target,
      origin_stage: args.originStage,
      target_stage: args.targetStage,
      depth: args.depth,
      path_node_ids: args.path,
      relation_summary: args.summary,
      confidence: args.confidence,
      evidence_status: args.evidence_status,
      evidences: args.evidences,
      first_seen_at: verifiedAt,
      last_verified_at: verifiedAt,
    };
  };

  // UI symbol → arquivo de sync/API via fetch
  if (input.manifest) {
    const uiByFile = new Map<string, string[]>();
    for (const sym of input.manifest.uiSymbols || []) {
      const id = entityIdForUiSymbol(
        sym.kind === "context" ? "context" : sym.kind,
        sym.file_path,
        sym.symbol_name
      );
      const list = uiByFile.get(sym.file_path) || [];
      list.push(id);
      uiByFile.set(sym.file_path, list);
    }

    for (const call of input.manifest.fetchCalls || []) {
      const apiId = guessApiEntityId(call.api_path, call.method, input.manifest);
      const origins = uiByFile.get(call.file_path) || [];
      // Também liga pelo arquivo mesmo sem símbolo (serviço)
      const fileOrigins =
        origins.length > 0
          ? origins
          : findServiceEntityForFile(call.file_path, allEntities);

      for (const origin of fileOrigins) {
        if (!apiId) continue;
        const originEnt = byId.get(origin);
        const dep = makeDep({
          origin,
          target: apiId,
          originStage: originEnt ? stageForEntityKind(originEnt.kind) : "ui",
          targetStage: "api",
          depth: 1,
          path: [origin, apiId],
          summary: `fetch ${call.api_path}`,
          confidence: 0.9,
          evidence_status: "confirmed_code",
          evidences: [
            {
              kind: "api_route",
              path: call.file_path,
              line: call.line,
              detail: `UI/serviço chama ${call.api_path}`,
            },
          ],
        });
        if (dep) putDep(dep);
      }
    }

    // Arquivo com Firestore usage → coleção (service/api → persistence)
    for (const fsUsage of input.manifest.firestoreUsages) {
      if (!fsUsage.collection_path_literal) continue;
      const target = entityIdForPathHint(fsUsage.collection_path_literal);
      if (!target || !byId.has(target)) continue;
      const origins = [
        ...(uiByFile.get(fsUsage.file_path) || []),
        ...findServiceEntityForFile(fsUsage.file_path, allEntities),
      ];
      // Rotas API no mesmo arquivo
      for (const route of input.manifest.routes) {
        if (route.file_path === fsUsage.file_path) {
          origins.push(entityIdForApiRoute(route.method, route.path));
        }
      }
      const uniqueOrigins = [...new Set(origins)].filter((id) => byId.has(id));
      for (const origin of uniqueOrigins) {
        const originEnt = byId.get(origin)!;
        const dep = makeDep({
          origin,
          target,
          originStage: stageForEntityKind(originEnt.kind),
          targetStage: "persistence",
          depth: 1,
          path: [origin, target],
          summary: `${fsUsage.operation} ${fsUsage.collection_path_literal}`,
          confidence: 0.95,
          evidence_status: "confirmed_code",
          evidences: [
            {
              kind: "typescript",
              path: fsUsage.file_path,
              line: fsUsage.line,
              detail: `${originEnt.name} → ${fsUsage.collection_path_literal}`,
            },
          ],
        });
        if (dep) putDep(dep);
      }
    }

    // Property usage: UI/serviço → campo (e coleção pai)
    for (const prop of input.manifest.propertyUsages || []) {
      const fields = resolveFieldSubjects(input.fields, prop.property_name);
      const origins = [
        ...(uiByFile.get(prop.file_path) || []),
        ...findServiceEntityForFile(prop.file_path, allEntities),
      ];
      const uniqueOrigins = [...new Set(origins)].filter((id) => byId.has(id));
      for (const field of fields) {
        for (const origin of uniqueOrigins) {
          const originEnt = byId.get(origin)!;
          const dep = makeDep({
            origin,
            target: field.entity_id,
            originStage: stageForEntityKind(originEnt.kind),
            targetStage: "persistence",
            depth: 1,
            path: [origin, field.id, field.entity_id],
            summary: `usa campo ${field.field_path}`,
            confidence: 0.85,
            evidence_status: "confirmed_code",
            evidences: [
              {
                kind: "typescript",
                path: prop.file_path,
                line: prop.line,
                detail: `${prop.property_name} em ${prop.file_path}`,
              },
            ],
          });
          if (dep) putDep(dep);
        }
      }
    }
  }

  // Relações CRUD já conhecidas → dependências depth 1
  for (const rel of input.relationships) {
    if (
      !["READS", "CREATES", "UPDATES", "DELETES", "DEPENDS_ON", "GENERATES", "DERIVES_FROM"].includes(
        rel.relation_type
      )
    ) {
      continue;
    }
    const source = byId.get(rel.source_entity_id);
    const target = byId.get(rel.target_entity_id);
    if (!source || !target) continue;
    const dep = makeDep({
      origin: rel.source_entity_id,
      target: rel.target_entity_id,
      originStage: stageForEntityKind(source.kind),
      targetStage: stageForEntityKind(target.kind),
      depth: 1,
      path: [rel.source_entity_id, rel.target_entity_id],
      summary: rel.relation_type,
      confidence: rel.discovered.confidence,
      evidence_status: rel.discovered.evidence_status,
      evidences: rel.discovered.evidences.slice(0, 5),
    });
    if (dep) putDep(dep);
  }

  // Cadeias multi-hop (UI → API → Collection) depth 2
  const direct = [...dependencies.values()].filter((d) => d.depth === 1);
  for (const a of direct) {
    for (const b of direct) {
      if (a.target_id !== b.origin_id) continue;
      if (a.origin_id === b.target_id) continue;
      const dep = makeDep({
        origin: a.origin_id,
        target: b.target_id,
        originStage: a.origin_stage,
        targetStage: b.target_stage,
        depth: 2,
        path: [...new Set([...a.path_node_ids, ...b.path_node_ids])],
        summary: `${a.relation_summary} → ${b.relation_summary}`,
        confidence: Math.min(a.confidence, b.confidence) * 0.95,
        evidence_status:
          a.evidence_status === "confirmed_code" && b.evidence_status === "confirmed_code"
            ? "confirmed_code"
            : "unverified",
        evidences: mergeEvidences(a.evidences, b.evidences).slice(0, 8),
      });
      if (dep) putDep(dep);
    }
  }

  return {
    uiEntities,
    usages: [...usages.values()],
    dependencies: [...dependencies.values()],
  };
}

function findServiceEntityForFile(filePath: string, entities: DaEntityDoc[]): string[] {
  return entities
    .filter(
      (e) =>
        e.code_path === filePath &&
        (e.kind === "service" || e.kind === "page" || e.kind === "component" || e.kind === "api_route")
    )
    .map((e) => e.id);
}

function guessApiEntityId(
  apiPath: string,
  method: string | null,
  manifest: StaticCodeManifest
): string | null {
  const normalized = apiPath.replace(/\{[^}]+\}/g, "{id}").replace(/\/$/, "");
  const candidates = manifest.routes.filter((r) => {
    const rp = r.path.replace(/:[A-Za-z_]+/g, "{id}").replace(/\{[^}]+\}/g, "{id}");
    return rp === normalized || normalized.startsWith(rp) || rp.startsWith(normalized);
  });
  if (candidates.length === 0) {
    // fallback: POST assumido para /api/...
    return entityIdForApiRoute(method || "post", normalized);
  }
  const preferred =
    (method &&
      candidates.find((c) => c.method.toLowerCase() === method.toLowerCase())) ||
    candidates[0];
  return entityIdForApiRoute(preferred.method, preferred.path);
}

/**
 * Projeta grafo de linhagem L→R a partir de um foco (entidade ou campo).
 */
export function buildLineageGraph(options: {
  focusId: string;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  dependencies: DaDependencyDoc[];
  usages?: DaUsageDoc[];
  maxDepth?: number;
  direction?: "both" | "upstream" | "downstream";
}): LineageGraph {
  const maxDepth = options.maxDepth ?? 3;
  const direction = options.direction ?? "both";
  const byId = new Map(options.entities.map((e) => [e.id, e]));
  const field = options.fields.find((f) => f.id === options.focusId);
  const focusEntityId = field ? field.entity_id : options.focusId;
  const focusEntity = byId.get(focusEntityId);

  const upstream = new Map<string, number>();
  const downstream = new Map<string, number>();
  const edgeSet = new Map<string, LineageGraphEdge>();

  const depsFrom = new Map<string, DaDependencyDoc[]>();
  const depsTo = new Map<string, DaDependencyDoc[]>();
  for (const d of options.dependencies) {
    if (d.depth > maxDepth) continue;
    const from = depsFrom.get(d.origin_id) || [];
    from.push(d);
    depsFrom.set(d.origin_id, from);
    const to = depsTo.get(d.target_id) || [];
    to.push(d);
    depsTo.set(d.target_id, to);
  }

  // BFS downstream (origin → target)
  if (direction === "both" || direction === "downstream") {
    const q: Array<{ id: string; depth: number }> = [{ id: focusEntityId, depth: 0 }];
    downstream.set(focusEntityId, 0);
    while (q.length) {
      const cur = q.shift()!;
      if (cur.depth >= maxDepth) continue;
      for (const d of depsFrom.get(cur.id) || []) {
        const nextDepth = cur.depth + d.depth;
        if (nextDepth > maxDepth) continue;
        if (!downstream.has(d.target_id) || (downstream.get(d.target_id) || 99) > nextDepth) {
          downstream.set(d.target_id, nextDepth);
          q.push({ id: d.target_id, depth: nextDepth });
        }
        edgeSet.set(d.id, {
          id: d.id,
          source: d.origin_id,
          target: d.target_id,
          label: d.relation_summary,
          depth: d.depth,
          confidence: d.confidence,
          dashed: d.evidence_status !== "confirmed_code",
        });
      }
    }
  }

  // BFS upstream (target ← origin)
  if (direction === "both" || direction === "upstream") {
    const q: Array<{ id: string; depth: number }> = [{ id: focusEntityId, depth: 0 }];
    upstream.set(focusEntityId, 0);
    while (q.length) {
      const cur = q.shift()!;
      if (cur.depth >= maxDepth) continue;
      for (const d of depsTo.get(cur.id) || []) {
        const nextDepth = cur.depth + d.depth;
        if (nextDepth > maxDepth) continue;
        if (!upstream.has(d.origin_id) || (upstream.get(d.origin_id) || 99) > nextDepth) {
          upstream.set(d.origin_id, nextDepth);
          q.push({ id: d.origin_id, depth: nextDepth });
        }
        edgeSet.set(d.id, {
          id: d.id,
          source: d.origin_id,
          target: d.target_id,
          label: d.relation_summary,
          depth: d.depth,
          confidence: d.confidence,
          dashed: d.evidence_status !== "confirmed_code",
        });
      }
    }
  }

  const nodeIds = new Set<string>([
    focusEntityId,
    ...upstream.keys(),
    ...downstream.keys(),
  ]);

  // Inclui campo foco como nó virtual se aplicável
  const nodes: LineageGraphNode[] = [];
  if (field) {
    nodes.push({
      id: field.id,
      label: field.field_path,
      kind: "field",
      stage: "persistence",
      evidence_status: field.discovered.evidence_status,
      collection_path: field.collection_path,
      code_path: field.discovered.evidences[0]?.path || null,
    });
    // Aresta campo → coleção
    edgeSet.set(`field__${field.id}`, {
      id: `field__${field.id}`,
      source: field.id,
      target: field.entity_id,
      label: "FIELD_OF",
      depth: 0,
      confidence: 1,
      dashed: false,
    });
    nodeIds.add(field.id);
  }

  for (const id of nodeIds) {
    if (field && id === field.id) continue;
    const ent = byId.get(id);
    if (!ent) continue;
    nodes.push({
      id: ent.id,
      label: ent.name,
      kind: ent.kind,
      stage: stageForEntityKind(ent.kind),
      evidence_status: ent.discovered.evidence_status,
      collection_path: ent.collection_path,
      code_path: ent.code_path,
    });
  }

  // Garante foco presente
  if (focusEntity && !nodes.some((n) => n.id === focusEntity.id)) {
    nodes.push({
      id: focusEntity.id,
      label: focusEntity.name,
      kind: focusEntity.kind,
      stage: stageForEntityKind(focusEntity.kind),
      evidence_status: focusEntity.discovered.evidence_status,
      collection_path: focusEntity.collection_path,
      code_path: focusEntity.code_path,
    });
  }

  return {
    focusId: field ? field.id : focusEntityId,
    nodes,
    edges: [...edgeSet.values()],
    upstreamIds: [...upstream.keys()].filter((id) => id !== focusEntityId),
    downstreamIds: [...downstream.keys()].filter((id) => id !== focusEntityId),
  };
}

export function lineageStageColumn(stage: LineageStage): number {
  switch (stage) {
    case "input":
      return 0;
    case "ui":
      return 1;
    case "service":
      return 2;
    case "api":
      return 3;
    case "persistence":
      return 4;
    case "derivation":
      return 5;
    case "consumer":
      return 6;
    default:
      return 3;
  }
}

/** Helpers exportados para testes */
export {
  entityIdForPathHint,
  stageForEntityKind,
  fieldIdForPath,
  resolveFieldSubjects,
};
