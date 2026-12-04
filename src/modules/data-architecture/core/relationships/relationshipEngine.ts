/**
 * Motor de relacionamentos arquiteturais.
 * Infere arestas a partir de entidades/campos/manifesto e projeta subgrafo LOD + BFS.
 */
import type { ProjectArchitectureConfig } from "../ports/config.port.js";
import type { StaticCodeManifest } from "../ports/codeAnalyzer.port.js";
import type {
  DaEntityDoc,
  DaFieldDoc,
  EvidenceClassification,
  TechnicalEvidence,
} from "../model/metadata.types.js";
import {
  sanitizeEvidences,
  technicalEvidence,
} from "../model/sanitizeEvidence.js";
import {
  entityIdForApiRoute,
  entityIdForCollection,
  entityIdForDomain,
  entityIdForSubcollection,
  relationshipId,
} from "../model/stableIds.js";
import type {
  ArchitectureGraphEdge,
  ArchitectureGraphNode,
  ArchitectureProjectedSubgraph,
  ArchitectureRelationType,
  AssociationMethod,
  DaRelationshipDoc,
  ManualRelationshipMetadata,
  RelationCardinality,
} from "../model/relationships.types.js";

const DEFAULT_MANUAL: ManualRelationshipMetadata = {
  validation_status: "unreviewed",
};

const FK_TARGET_HINTS: Array<{
  fieldPattern: RegExp;
  targetCollection: string;
  cardinality: RelationCardinality;
}> = [
  { fieldPattern: /^secretaria_id$/, targetCollection: "secretarias", cardinality: "N:1" },
  { fieldPattern: /^secretaria_ids$/, targetCollection: "secretarias", cardinality: "N:N" },
  { fieldPattern: /^popi_id$/, targetCollection: "popis", cardinality: "N:1" },
  { fieldPattern: /^source_popi_ids$/, targetCollection: "popis", cardinality: "N:N" },
  { fieldPattern: /^focus_popi_id$/, targetCollection: "popis", cardinality: "N:1" },
  { fieldPattern: /^created_by$/, targetCollection: "users", cardinality: "N:1" },
  { fieldPattern: /^updated_by$/, targetCollection: "users", cardinality: "N:1" },
  { fieldPattern: /^validated_by$/, targetCollection: "users", cardinality: "N:1" },
  { fieldPattern: /^triggered_by$/, targetCollection: "users", cardinality: "N:1" },
  { fieldPattern: /^initialized_by$/, targetCollection: "users", cardinality: "N:1" },
];

const CRUD_OP_TO_RELATION: Record<string, ArchitectureRelationType | null> = {
  read: "READS",
  query: "READS",
  list: "READS",
  create: "CREATES",
  update: "UPDATES",
  delete: "DELETES",
  unknown: null,
};

function nowIso(): string {
  return new Date().toISOString();
}

function makeRel(input: {
  source: string;
  target: string;
  type: ArchitectureRelationType;
  cardinality?: RelationCardinality;
  method: AssociationMethod;
  evidence_status: EvidenceClassification;
  confidence: number;
  evidences: TechnicalEvidence[];
  reference_field_path?: string | null;
  verifiedAt: string;
  existing?: Map<string, DaRelationshipDoc>;
}): DaRelationshipDoc {
  const id = relationshipId(input.source, input.type, input.target);
  const draft: DaRelationshipDoc = {
    id,
    source_entity_id: input.source,
    target_entity_id: input.target,
    relation_type: input.type,
    direction: "forward",
    cardinality: input.cardinality || "unknown",
    discovered: {
      evidence_status: input.evidence_status,
      evidences: sanitizeEvidences(input.evidences),
      confidence: input.confidence,
      association_method: input.method,
      reference_field_path: input.reference_field_path ?? null,
      first_seen_at: input.verifiedAt,
      last_verified_at: input.verifiedAt,
    },
    ai_suggested: null,
    manual: { ...DEFAULT_MANUAL },
  };
  const prev = input.existing?.get(id);
  if (!prev) return draft;
  return {
    ...draft,
    manual: prev.manual,
    ai_suggested: prev.ai_suggested ?? draft.ai_suggested,
    discovered: {
      ...draft.discovered,
      first_seen_at: prev.discovered.first_seen_at || draft.discovered.first_seen_at,
      evidences: mergeEvidences(prev.discovered.evidences, draft.discovered.evidences),
      confidence: Math.max(prev.discovered.confidence, draft.discovered.confidence),
    },
  };
}

function mergeEvidences(a: TechnicalEvidence[], b: TechnicalEvidence[]): TechnicalEvidence[] {
  const key = (e: TechnicalEvidence) => `${e.kind}|${e.path || ""}|${e.line || ""}|${e.detail}`;
  const cleanedA = sanitizeEvidences(a);
  const seen = new Set(cleanedA.map(key));
  const out = [...cleanedA];
  for (const e of sanitizeEvidences(b)) {
    const k = key(e);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(e);
    }
  }
  return out.slice(0, 30);
}

function topCollectionId(collectionPath: string | null): string | null {
  if (!collectionPath) return null;
  return collectionPath.split("/")[0] || null;
}

function entityIdForPathHint(collectionPath: string): string | null {
  const parts = collectionPath.split("/").filter(Boolean);
  if (parts.length === 1) return entityIdForCollection(parts[0]);
  // popis/{popiId}/inputs -> subcol
  if (parts.length >= 3) {
    return entityIdForSubcollection(parts[0], parts[parts.length - 1]);
  }
  return entityIdForCollection(parts[0]);
}

export interface BuildRelationshipsInput {
  config: ProjectArchitectureConfig;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  manifest: StaticCodeManifest | null;
  existingRelationships?: DaRelationshipDoc[];
}

/**
 * Consolida relacionamentos estruturais e semânticos a partir do catálogo + manifesto.
 */
export function buildRelationships(input: BuildRelationshipsInput): DaRelationshipDoc[] {
  const verifiedAt = nowIso();
  const existing = new Map((input.existingRelationships || []).map((r) => [r.id, r]));
  const byId = new Map(input.entities.map((e) => [e.id, e]));
  const rels = new Map<string, DaRelationshipDoc>();

  const put = (rel: DaRelationshipDoc) => {
    if (!byId.has(rel.source_entity_id) || !byId.has(rel.target_entity_id)) {
      // Ainda permite relações para entidades previstas (ex.: FK para coleção conhecida)
      // se o alvo ainda não estiver no catálogo — cria só quando ambos existem.
      return;
    }
    if (rel.source_entity_id === rel.target_entity_id) return;
    const prev = rels.get(rel.id);
    if (!prev) {
      rels.set(rel.id, rel);
      return;
    }
    rels.set(rel.id, {
      ...prev,
      ...rel,
      discovered: {
        ...prev.discovered,
        ...rel.discovered,
        evidences: mergeEvidences(prev.discovered.evidences, rel.discovered.evidences),
        confidence: Math.max(prev.discovered.confidence, rel.discovered.confidence),
        first_seen_at: prev.discovered.first_seen_at,
      },
      manual: prev.manual,
      ai_suggested: prev.ai_suggested ?? rel.ai_suggested,
    });
  };

  // 1) Domínio CONTAINS coleção/subcoleção
  for (const entity of input.entities) {
    if ((entity.kind === "collection" || entity.kind === "subcollection") && entity.domain_id) {
      const domainEntId = entityIdForDomain(entity.domain_id);
      put(
        makeRel({
          source: domainEntId,
          target: entity.id,
          type: "CONTAINS",
          cardinality: "1:N",
          method: "domain_membership",
          evidence_status: "confirmed_code",
          confidence: 1,
          evidences: [
            {
              kind: "manual",
              detail: `Domínio ${entity.domain_id} contém ${entity.collection_path || entity.name}`,
            },
          ],
          verifiedAt,
          existing,
        })
      );
    }
  }

  // 2) Coleção CONTAINS subcoleção / subcoleção BELONGS_TO coleção
  for (const entity of input.entities) {
    if (entity.kind !== "subcollection" || !entity.parent_entity_id) continue;
    put(
      makeRel({
        source: entity.parent_entity_id,
        target: entity.id,
        type: "CONTAINS",
        cardinality: "1:N",
        method: "subcollection_path",
        evidence_status: entity.discovered.observed_in_db
          ? "observed_db"
          : entity.discovered.declared_in_code
            ? "confirmed_code"
            : "unverified",
        confidence: 1,
        evidences: [
          {
            kind: "typescript",
            detail: `Subcoleção ${entity.collection_path || entity.name}`,
          },
        ],
        verifiedAt,
        existing,
      })
    );
    put(
      makeRel({
        source: entity.id,
        target: entity.parent_entity_id,
        type: "BELONGS_TO",
        cardinality: "N:1",
        method: "subcollection_path",
        evidence_status: entity.discovered.observed_in_db
          ? "observed_db"
          : entity.discovered.declared_in_code
            ? "confirmed_code"
            : "unverified",
        confidence: 1,
        evidences: [
          {
            kind: "typescript",
            detail: `Pertence a ${entity.parent_entity_id}`,
          },
        ],
        verifiedAt,
        existing,
      })
    );
  }

  // 3) FK lógicas REFERENCES / REFERENCED_BY
  const collectionEntities = input.entities.filter(
    (e) => e.kind === "collection" || e.kind === "subcollection"
  );
  const collectionByName = new Map<string, DaEntityDoc>();
  for (const c of collectionEntities) {
    if (c.kind === "collection") collectionByName.set(c.name, c);
  }

  for (const field of input.fields) {
    const leaf = field.field_path.split(".").pop() || field.field_path;
    const hint = FK_TARGET_HINTS.find((h) => h.fieldPattern.test(leaf));
    if (!hint) continue;
    const sourceEntity = byId.get(field.entity_id);
    const targetEntity = collectionByName.get(hint.targetCollection);
    if (!sourceEntity || !targetEntity) continue;

    const evidenceStatus: EvidenceClassification = field.discovered.declared_ts_type
      ? "confirmed_code"
      : field.discovered.present_in_docs_count > 0
        ? "observed_db"
        : "unverified";

    put(
      makeRel({
        source: sourceEntity.id,
        target: targetEntity.id,
        type: "REFERENCES",
        cardinality: hint.cardinality,
        method: "foreign_key_field",
        evidence_status: evidenceStatus,
        confidence: evidenceStatus === "unverified" ? 0.55 : 0.92,
        evidences: [
          technicalEvidence({
            kind: field.discovered.declared_ts_type ? "typescript" : "db_sample",
            path: field.discovered.evidences[0]?.path,
            detail: `Campo ${field.field_path} → ${hint.targetCollection}`,
          }),
        ],
        reference_field_path: field.field_path,
        verifiedAt,
        existing,
      })
    );
    put(
      makeRel({
        source: targetEntity.id,
        target: sourceEntity.id,
        type: "REFERENCED_BY",
        cardinality:
          hint.cardinality === "N:1"
            ? "1:N"
            : hint.cardinality === "1:N"
              ? "N:1"
              : hint.cardinality,
        method: "foreign_key_field",
        evidence_status: evidenceStatus,
        confidence: evidenceStatus === "unverified" ? 0.55 : 0.9,
        evidences: [
          {
            kind: "typescript",
            detail: `Referenciado via ${sourceEntity.name}.${field.field_path}`,
          },
        ],
        reference_field_path: field.field_path,
        verifiedAt,
        existing,
      })
    );
  }

  // 4) Desnormalizações intencionais → DERIVES_FROM / GENERATES
  for (const denorm of input.config.knownIntentionalDenormalizations) {
    const sourceCol = denorm.sourceEntity.split(".")[0];
    const sourceEnt = collectionByName.get(sourceCol) || byId.get(entityIdForCollection(sourceCol));
    const targetEnt =
      collectionByName.get(denorm.collectionPath.split("/")[0]) ||
      byId.get(entityIdForCollection(denorm.collectionPath.split("/")[0]));
    if (!sourceEnt || !targetEnt) continue;
    put(
      makeRel({
        source: sourceEnt.id,
        target: targetEnt.id,
        type: "GENERATES",
        cardinality: "1:N",
        method: "denormalized_copy",
        evidence_status: "confirmed_code",
        confidence: 0.95,
        evidences: [
          {
            kind: "manual",
            detail: `${denorm.sourceEntity} → ${denorm.collectionPath}.${denorm.fieldPath}: ${denorm.rationale}`,
          },
        ],
        reference_field_path: denorm.fieldPath,
        verifiedAt,
        existing,
      })
    );
    put(
      makeRel({
        source: targetEnt.id,
        target: sourceEnt.id,
        type: "DERIVES_FROM",
        cardinality: "N:1",
        method: "denormalized_copy",
        evidence_status: "confirmed_code",
        confidence: 0.95,
        evidences: [
          {
            kind: "manual",
            detail: `${denorm.collectionPath}.${denorm.fieldPath} deriva de ${denorm.sourceEntity}`,
          },
        ],
        reference_field_path: denorm.fieldPath,
        verifiedAt,
        existing,
      })
    );
  }

  // 5) Usages Firestore → READS/CREATES/UPDATES/DELETES (serviço/API → coleção)
  // Sem entidades de serviço explícitas no catálogo Fase 1, ligamos rotas API quando o path bate.
  if (input.manifest) {
    const apiByFile = new Map<string, string[]>();
    for (const route of input.manifest.routes) {
      const id = entityIdForApiRoute(route.method, route.path);
      const list = apiByFile.get(route.file_path) || [];
      list.push(id);
      apiByFile.set(route.file_path, list);
      // Garante que se a rota existir no catálogo, criamos a aresta
    }

    for (const usage of input.manifest.firestoreUsages) {
      const relType = CRUD_OP_TO_RELATION[usage.operation];
      if (!relType || !usage.collection_path_literal) continue;
      const top = usage.collection_path_literal.split("/")[0];
      if (!top) continue;
      if (input.config.excludedCollectionPatterns.some((p) => new RegExp(p).test(top))) {
        continue;
      }
      const targetId =
        usage.collection_path_literal.includes("/") &&
        usage.collection_path_literal.split("/").length >= 3
          ? entityIdForSubcollection(
              top,
              usage.collection_path_literal.split("/").filter((p) => !p.startsWith("{")).pop() ||
                top
            )
          : entityIdForCollection(top);

      // Preferir API no mesmo arquivo; senão, se houver entidade ts/service no catálogo com code_path
      const apiIds = apiByFile.get(usage.file_path) || [];
      const sources: string[] = [...apiIds];
      for (const e of input.entities) {
        if (
          (e.kind === "service" || e.kind === "component" || e.kind === "page") &&
          e.code_path &&
          (usage.file_path.endsWith(e.code_path) || e.code_path.endsWith(usage.file_path))
        ) {
          sources.push(e.id);
        }
      }
      // Fallback: se o manifesto tem a coleção e há entidade API qualquer no mesmo domínio, skip
      // Em vez disso, criar aresta a partir de um nó sintético só se a entidade API já estiver no catálogo
      for (const sourceId of sources) {
        if (!byId.has(sourceId) || !byId.has(targetId)) continue;
        put(
          makeRel({
            source: sourceId,
            target: targetId,
            type: relType,
            cardinality: "N:N",
            method: "firestore_sdk_call",
            evidence_status: "confirmed_code",
            confidence: 0.88,
            evidences: [
              {
                kind: "typescript",
                path: usage.file_path,
                line: usage.line,
                detail: `${usage.operation} em ${usage.collection_path_literal}${
                  usage.function_name ? ` (${usage.function_name})` : ""
                }`,
              },
            ],
            verifiedAt,
            existing,
          })
        );
      }
    }

    // 6) Rules → VALIDATES / AUTHORIZES
    for (const matcher of input.manifest.rulesMatchers) {
      const pathHint = matcher.path_pattern
        .replace(/\/\{[^}]+\}/g, "")
        .replace(/^\//, "")
        .split("/")
        .filter(Boolean)[0];
      if (!pathHint) continue;
      const target = collectionByName.get(pathHint) || byId.get(entityIdForCollection(pathHint));
      if (!target) continue;

      // Nó de domínio "acesso" ou a própria coleção recebe VALIDATES de si via rules
      // Ligamos domínio acesso → coleção AUTHORIZES quando helpers canAccess*
      const acessoDomain = byId.get(entityIdForDomain("acesso"));
      if (acessoDomain && matcher.helpers_referenced.some((h) => /canAccess|isAdmin|isOwner/.test(h))) {
        put(
          makeRel({
            source: acessoDomain.id,
            target: target.id,
            type: "AUTHORIZES",
            cardinality: "1:N",
            method: "security_rules",
            evidence_status: "confirmed_code",
            confidence: 0.85,
            evidences: [
              {
                kind: "firestore_rules",
                detail: `match ${matcher.path_pattern}; helpers=${matcher.helpers_referenced.join(",")}`,
              },
            ],
            verifiedAt,
            existing,
          })
        );
      }
      if (matcher.validators_referenced.length) {
        put(
          makeRel({
            source: target.id,
            target: target.id,
            type: "VALIDATES",
            cardinality: "1:1",
            method: "security_rules",
            evidence_status: "confirmed_code",
            confidence: 0.8,
            evidences: [
              {
                kind: "firestore_rules",
                detail: `validators=${matcher.validators_referenced.join(",")}`,
              },
            ],
            verifiedAt,
            existing,
          })
        );
      }
    }
  }

  // 7) Campos homônimos entre coleções → POTENTIAL_SEMANTIC_EQUIVALENT / POTENTIAL_DUPLICATE
  const fieldsByLeaf = new Map<string, DaFieldDoc[]>();
  for (const field of input.fields) {
    if (field.parent_field_id) continue;
    const leaf = field.field_path.split(".").pop() || field.field_path;
    if (leaf === "id" || leaf.endsWith("_at") || leaf === "name") continue;
    const list = fieldsByLeaf.get(leaf) || [];
    list.push(field);
    fieldsByLeaf.set(leaf, list);
  }
  for (const [leaf, fields] of fieldsByLeaf) {
    if (fields.length < 2) continue;
    for (let i = 0; i < fields.length; i++) {
      for (let j = i + 1; j < fields.length; j++) {
        const a = fields[i];
        const b = fields[j];
        if (a.entity_id === b.entity_id) continue;
        const sameType =
          a.discovered.declared_ts_type &&
          a.discovered.declared_ts_type === b.discovered.declared_ts_type;
        const type: ArchitectureRelationType = sameType
          ? "POTENTIAL_DUPLICATE"
          : "POTENTIAL_SEMANTIC_EQUIVALENT";
        put(
          makeRel({
            source: a.entity_id,
            target: b.entity_id,
            type,
            cardinality: "N:N",
            method: "name_similarity",
            evidence_status: "inferred_ai",
            confidence: sameType ? 0.45 : 0.35,
            evidences: [
              {
                kind: "typescript",
                detail: `Campo homônimo "${leaf}" em ${a.collection_path} e ${b.collection_path}`,
              },
            ],
            reference_field_path: leaf,
            verifiedAt,
            existing,
          })
        );
      }
    }
  }

  // 8) DEPENDS_ON: interfaces TS → coleções quando símbolos batem (ex.: POPI → popis)
  for (const entity of input.entities) {
    if (entity.kind !== "ts_interface" && entity.kind !== "ts_type") continue;
    const guess = entity.name
      .replace(/Doc$/, "")
      .replace(/Input$/, "")
      .replace(/Document$/, "")
      .replace(/Classification$/, "")
      .replace(/Version$/, "")
      .toLowerCase();
    for (const col of collectionEntities) {
      const colName = col.name.toLowerCase().replace(/_/g, "");
      const symbol = entity.name.toLowerCase().replace(/_/g, "");
      if (
        colName === symbol ||
        colName === `${symbol}s` ||
        symbol.startsWith(colName) ||
        (guess.length > 3 && colName.includes(guess))
      ) {
        put(
          makeRel({
            source: entity.id,
            target: col.id,
            type: "DEPENDS_ON",
            cardinality: "1:1",
            method: "ts_type_reference",
            evidence_status: "confirmed_code",
            confidence: 0.7,
            evidences: [
              technicalEvidence({
                kind: "typescript",
                path: entity.code_path || undefined,
                detail: `Tipo ${entity.name} associado à coleção ${col.name}`,
              }),
            ],
            verifiedAt,
            existing,
          })
        );
      }
    }
  }

  return Array.from(rels.values());
}

const CORE_KINDS = new Set([
  "domain",
  "collection",
  "subcollection",
  "ts_interface",
  "ts_type",
  "api_route",
  "page",
  "component",
  "service",
]);

export function toGraphNodes(entities: DaEntityDoc[]): ArchitectureGraphNode[] {
  return entities.map((e) => ({
    id: e.id,
    label: e.manual.friendly_name || e.name,
    kind: e.kind,
    domain_id: e.domain_id,
    collection_path: e.collection_path,
    evidence_status: e.discovered.evidence_status,
    lod_tier: CORE_KINDS.has(e.kind) ? "core" : "field",
  }));
}

export function toGraphEdges(relationships: DaRelationshipDoc[]): ArchitectureGraphEdge[] {
  return relationships
    .filter((r) => r.manual.validation_status !== "needs_attention" || true)
    .map((r) => ({
      id: r.id,
      source: r.source_entity_id,
      target: r.target_entity_id,
      relation_type: r.relation_type,
      evidence_status: r.discovered.evidence_status,
      confidence: r.discovered.confidence,
      cardinality: r.cardinality,
      dashed:
        r.discovered.evidence_status === "inferred_ai" ||
        r.discovered.evidence_status === "unverified" ||
        r.relation_type.startsWith("POTENTIAL_"),
      validation_status: r.manual.validation_status,
    }));
}

export interface ProjectSubgraphOptions {
  entities: DaEntityDoc[];
  relationships: DaRelationshipDoc[];
  focusEntityId?: string | null;
  maxDepth?: 1 | 2 | 3 | 4 | "all";
  expandFieldEntityIds?: Iterable<string>;
  includeRelationTypes?: Iterable<ArchitectureRelationType> | null;
  includeNodeKinds?: Iterable<string> | null;
  hideRejected?: boolean;
}

/**
 * Projeta subgrafo com LOD: campos só entram se a coleção estiver em expandFieldEntityIds.
 * BFS a partir do foco com profundidade 1..4 (ou all).
 */
export function projectArchitectureSubgraph(
  options: ProjectSubgraphOptions
): ArchitectureProjectedSubgraph {
  const maxDepth = options.maxDepth ?? "all";
  const expanded = new Set(options.expandFieldEntityIds || []);
  const typeFilter = options.includeRelationTypes
    ? new Set(options.includeRelationTypes)
    : null;
  const kindFilter = options.includeNodeKinds ? new Set(options.includeNodeKinds) : null;

  let relationships = options.relationships;
  if (options.hideRejected) {
    relationships = relationships.filter((r) => r.manual.validation_status !== "needs_attention");
  }
  if (typeFilter) {
    relationships = relationships.filter((r) => typeFilter.has(r.relation_type));
  }

  // Nós candidatos: core + campos das coleções expandidas (representados pelas próprias entidades de coleção;
  // campos reais viram nós sintéticos leves só quando expandido — aqui usamos entidades; campos entram
  // como nós auxiliares via id do field se presentes em entities... Fase 1 não cria entity por campo.
  // LOD = filtrar kinds; expansão de campos = incluir relações cujo reference_field aponta para a coleção
  // e materializar nós de campo sintéticos no UI a partir de fields. O motor projeta só entidades.
  let nodes = toGraphNodes(options.entities).filter((n) => {
    if (n.lod_tier === "field" && !expanded.has(n.id)) return false;
    if (kindFilter && !kindFilter.has(n.kind)) return false;
    // Por padrão só core
    if (n.lod_tier !== "core") return expanded.has(n.id);
    return true;
  });

  // Se expandFieldEntityIds contém um entity_id de coleção, o UI adicionará nós de campo;
  // o motor apenas marca o set.
  const nodeIds = new Set(nodes.map((n) => n.id));
  let edges = toGraphEdges(relationships).filter(
    (e) => nodeIds.has(e.source) && nodeIds.has(e.target)
  );

  const hopDistances = new Map<string, number>();
  const focus = options.focusEntityId || null;

  if (focus && nodeIds.has(focus) && maxDepth !== "all") {
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const a = adj.get(e.source) || [];
      a.push(e.target);
      adj.set(e.source, a);
      const b = adj.get(e.target) || [];
      b.push(e.source);
      adj.set(e.target, b);
    }
    const queue: Array<{ id: string; depth: number }> = [{ id: focus, depth: 0 }];
    hopDistances.set(focus, 0);
    while (queue.length) {
      const cur = queue.shift()!;
      if (cur.depth >= maxDepth) continue;
      for (const next of adj.get(cur.id) || []) {
        if (hopDistances.has(next)) continue;
        hopDistances.set(next, cur.depth + 1);
        queue.push({ id: next, depth: cur.depth + 1 });
      }
    }
    const keep = new Set(hopDistances.keys());
    nodes = nodes.filter((n) => keep.has(n.id));
    edges = edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  } else if (focus && nodeIds.has(focus)) {
    // all depth — still compute distances for highlight
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const a = adj.get(e.source) || [];
      a.push(e.target);
      adj.set(e.source, a);
      const b = adj.get(e.target) || [];
      b.push(e.source);
      adj.set(e.target, b);
    }
    const queue: Array<{ id: string; depth: number }> = [{ id: focus, depth: 0 }];
    hopDistances.set(focus, 0);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur.id) || []) {
        if (hopDistances.has(next)) continue;
        hopDistances.set(next, cur.depth + 1);
        queue.push({ id: next, depth: cur.depth + 1 });
      }
    }
  }

  return {
    nodes,
    edges,
    hopDistances,
    focusEntityId: focus,
    expandedFieldEntityIds: expanded,
  };
}

/** Expande nós de campo (LOD) a partir dos fields do catálogo para uma coleção. */
export function buildFieldNodesForEntity(
  entity: DaEntityDoc,
  fields: DaFieldDoc[]
): ArchitectureGraphNode[] {
  return fields
    .filter((f) => f.entity_id === entity.id && !f.parent_field_id)
    .map((f) => ({
      id: f.id,
      label: f.manual.friendly_name || f.field_path,
      kind: "field",
      domain_id: entity.domain_id,
      collection_path: f.collection_path,
      evidence_status: f.discovered.evidence_status,
      lod_tier: "field" as const,
    }));
}

export function buildFieldContainmentEdges(
  entityId: string,
  fieldNodes: ArchitectureGraphNode[]
): ArchitectureGraphEdge[] {
  return fieldNodes.map((f) => ({
    id: relationshipId(entityId, "CONTAINS", f.id),
    source: entityId,
    target: f.id,
    relation_type: "CONTAINS" as const,
    evidence_status: "confirmed_code" as const,
    confidence: 1,
    cardinality: "1:N" as const,
    dashed: false,
    validation_status: "unreviewed" as const,
  }));
}

/** Utilitário exportado para testes de path hint. */
export const _test = {
  entityIdForPathHint,
  FK_TARGET_HINTS,
  topCollectionId,
};
