import type { ProjectArchitectureConfig } from "../ports/config.port.js";
import type { StaticCodeManifest, StaticFieldDecl } from "../ports/codeAnalyzer.port.js";
import type {
  DatabaseObservationReport,
  ObservedCollectionShape,
  ObservedFieldShape,
} from "../ports/dbInspector.port.js";
import type {
  DaEntityDoc,
  DaFieldDoc,
  ManualEntityMetadata,
  ManualFieldMetadata,
  StructuralKind,
  TechnicalEvidence,
} from "../model/metadata.types.js";
import { sanitizeEvidences } from "../model/sanitizeEvidence.js";
import {
  entityIdForApiRoute,
  entityIdForCollection,
  entityIdForDomain,
  entityIdForSubcollection,
  entityIdForTsSymbol,
  fieldIdForPath,
} from "../model/stableIds.js";
import { computeCoverageMode } from "./coverageCalculator.js";

const DEFAULT_MANUAL_ENTITY: ManualEntityMetadata = {
  validation_status: "unreviewed",
};

const DEFAULT_MANUAL_FIELD: ManualFieldMetadata = {
  validation_status: "unreviewed",
};

function nowIso(): string {
  return new Date().toISOString();
}

function matchDomainId(
  config: ProjectArchitectureConfig,
  collectionPath: string
): string | null {
  for (const domain of config.domains) {
    for (const hint of domain.collectionHints) {
      const pattern = hint.replace(/\*/g, "[^/]+");
      const re = new RegExp(`^${pattern}$`);
      if (re.test(collectionPath) || collectionPath === hint || collectionPath.startsWith(hint.split("/")[0])) {
        if (hint.includes("*")) {
          if (re.test(collectionPath)) return domain.id;
        } else if (
          collectionPath === hint ||
          collectionPath.startsWith(`${hint}/`) ||
          collectionPath.startsWith(`${hint}/{`)
        ) {
          return domain.id;
        }
      }
    }
  }
  return null;
}

function flattenStaticFields(
  fields: StaticFieldDecl[],
  parentPath = ""
): Array<StaticFieldDecl & { field_path: string; parent_field_path: string | null }> {
  const out: Array<StaticFieldDecl & { field_path: string; parent_field_path: string | null }> = [];
  for (const field of fields) {
    const field_path = parentPath ? `${parentPath}.${field.name}` : field.name;
    out.push({
      ...field,
      field_path,
      parent_field_path: parentPath || null,
    });
    if (field.nested?.length) {
      const nestedParent =
        field.structural_kind === "array_of_objects" ? `${field_path}[]` : field_path;
      out.push(...flattenStaticFields(field.nested, nestedParent));
    }
  }
  return out;
}

function inferCollectionBindings(
  manifest: StaticCodeManifest
): Map<string, { symbol?: string; file?: string; usages: number }> {
  const map = new Map<string, { symbol?: string; file?: string; usages: number }>();
  for (const usage of manifest.firestoreUsages) {
    const lit = usage.collection_path_literal;
    if (!lit) continue;
    const top = lit.split("/")[0];
    if (!top) continue;
    const prev = map.get(top) || { usages: 0 };
    prev.usages += 1;
    map.set(top, prev);
  }
  return map;
}

function guessStructuralFromObserved(field: ObservedFieldShape): StructuralKind {
  return field.structural_kind;
}

export interface ReconcileInput {
  config: ProjectArchitectureConfig;
  manifest: StaticCodeManifest | null;
  observation: DatabaseObservationReport | null;
  existingEntities?: DaEntityDoc[];
  existingFields?: DaFieldDoc[];
}

export interface ReconcileResult {
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
}

function preserveManualEntity(
  existing: Map<string, DaEntityDoc>,
  draft: DaEntityDoc
): DaEntityDoc {
  const prev = existing.get(draft.id);
  if (!prev) return draft;
  return { ...draft, manual: prev.manual, ai_suggested: prev.ai_suggested ?? draft.ai_suggested };
}

function preserveManualField(
  existing: Map<string, DaFieldDoc>,
  draft: DaFieldDoc
): DaFieldDoc {
  const prev = existing.get(draft.id);
  if (!prev) return draft;
  return { ...draft, manual: prev.manual, ai_suggested: prev.ai_suggested ?? draft.ai_suggested };
}

function upsertEntity(map: Map<string, DaEntityDoc>, entity: DaEntityDoc): void {
  const prev = map.get(entity.id);
  if (!prev) {
    map.set(entity.id, entity);
    return;
  }
  map.set(entity.id, {
    ...prev,
    ...entity,
    discovered: {
      ...prev.discovered,
      ...entity.discovered,
      evidences: mergeEvidences(prev.discovered.evidences, entity.discovered.evidences),
      declared_in_code: prev.discovered.declared_in_code || entity.discovered.declared_in_code,
      observed_in_db: prev.discovered.observed_in_db || entity.discovered.observed_in_db,
      first_seen_at: prev.discovered.first_seen_at || entity.discovered.first_seen_at,
    },
    manual: prev.manual,
    ai_suggested: prev.ai_suggested ?? entity.ai_suggested,
  });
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
  return out.slice(0, 40);
}

function addObservedCollection(
  entityMap: Map<string, DaEntityDoc>,
  fieldMap: Map<string, DaFieldDoc>,
  config: ProjectArchitectureConfig,
  col: ObservedCollectionShape,
  parentEntityId: string | null,
  existingEntities: Map<string, DaEntityDoc>,
  existingFields: Map<string, DaFieldDoc>,
  verifiedAt: string
): void {
  const isSub = col.is_subcollection;
  const parentTop = col.parent_collection_path?.split("/")[0] || null;
  const id = isSub
    ? entityIdForSubcollection(parentTop || "root", col.collection_id)
    : entityIdForCollection(col.collection_id);

  const domain_id = matchDomainId(config, col.collection_path);
  const coverage = computeCoverageMode(col.sampled_docs, col.total_docs);

  const entity: DaEntityDoc = preserveManualEntity(existingEntities, {
    id,
    kind: isSub ? "subcollection" : "collection",
    name: col.collection_id,
    collection_path: col.collection_path,
    parent_entity_id: parentEntityId,
    domain_id,
    code_path: null,
    discovered: {
      evidence_status: "observed_db",
      evidences: [
        {
          kind: "db_sample",
          detail: `total=${col.total_docs}; sampled=${col.sampled_docs}; coverage=${coverage.coverage_pct}%`,
        },
      ],
      total_docs: col.total_docs,
      sampled_docs: col.sampled_docs,
      coverage_pct: coverage.coverage_pct,
      coverage_mode: coverage.coverage_mode,
      declared_in_code: false,
      observed_in_db: true,
      first_seen_at: verifiedAt,
      last_verified_at: verifiedAt,
    },
    ai_suggested: null,
    manual: { ...DEFAULT_MANUAL_ENTITY },
  });
  upsertEntity(entityMap, entity);

  for (const field of col.fields) {
    addObservedField(
      fieldMap,
      col,
      field,
      id,
      existingFields,
      verifiedAt,
      isSub
    );
  }

  for (const sub of col.subcollections) {
    addObservedCollection(
      entityMap,
      fieldMap,
      config,
      sub,
      id,
      existingEntities,
      existingFields,
      verifiedAt
    );
  }
}

function addObservedField(
  fieldMap: Map<string, DaFieldDoc>,
  col: ObservedCollectionShape,
  field: ObservedFieldShape,
  entityId: string,
  existingFields: Map<string, DaFieldDoc>,
  verifiedAt: string,
  isSub: boolean
): void {
  const collectionKey = isSub
    ? col.collection_path.replace(/\{[^}]+\}/g, "").replace(/\/+/g, "_")
    : col.collection_id;
  const id = fieldIdForPath(collectionKey, field.field_path, isSub);
  const parent_field_id = field.parent_field_path
    ? fieldIdForPath(collectionKey, field.parent_field_path, isSub)
    : null;

  const draft: DaFieldDoc = preserveManualField(existingFields, {
    id,
    entity_id: entityId,
    collection_path: col.collection_path,
    field_path: field.field_path,
    parent_field_id,
    structural_kind: guessStructuralFromObserved(field),
    discovered: {
      declared_ts_type: null,
      declared_nullable: null,
      declared_optional: null,
      rules_validation: null,
      observed_db_types: { ...field.observed_db_types },
      observed_formats: [...field.observed_formats],
      sampled_docs_count: col.sampled_docs,
      present_in_docs_count: field.present_in_docs_count,
      collection_total_docs: col.total_docs,
      coverage_pct: col.coverage_pct,
      coverage_mode: col.coverage_mode,
      evidence_status: "observed_db",
      evidences: [
        {
          kind: "db_sample",
          detail: `types=${JSON.stringify(field.observed_db_types)}; present=${field.present_in_docs_count}/${col.sampled_docs}`,
        },
      ],
      first_seen_at: verifiedAt,
      last_verified_at: verifiedAt,
    },
    ai_suggested: null,
    manual: { ...DEFAULT_MANUAL_FIELD },
  });

  const prev = fieldMap.get(id);
  if (!prev) {
    fieldMap.set(id, draft);
    return;
  }
  fieldMap.set(id, {
    ...prev,
    ...draft,
    discovered: {
      ...prev.discovered,
      ...draft.discovered,
      observed_db_types: mergeTypeCounts(
        prev.discovered.observed_db_types,
        draft.discovered.observed_db_types
      ),
      observed_formats: Array.from(
        new Set([...prev.discovered.observed_formats, ...draft.discovered.observed_formats])
      ),
      declared_ts_type: prev.discovered.declared_ts_type || draft.discovered.declared_ts_type,
      evidences: mergeEvidences(prev.discovered.evidences, draft.discovered.evidences),
      first_seen_at: prev.discovered.first_seen_at,
    },
    manual: prev.manual,
    ai_suggested: prev.ai_suggested ?? draft.ai_suggested,
  });
}

function mergeTypeCounts(
  a: Record<string, number>,
  b: Record<string, number>
): Record<string, number> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = (out[k] || 0) + v;
  }
  return out;
}

/**
 * Reconcilia manifesto estático + observação do banco, preservando `manual`/`ai_suggested`.
 */
export function reconcileCatalog(input: ReconcileInput): ReconcileResult {
  const verifiedAt = nowIso();
  const existingEntities = new Map((input.existingEntities || []).map((e) => [e.id, e]));
  const existingFields = new Map((input.existingFields || []).map((f) => [f.id, f]));
  const entityMap = new Map<string, DaEntityDoc>();
  const fieldMap = new Map<string, DaFieldDoc>();

  for (const domain of input.config.domains) {
    const id = entityIdForDomain(domain.id);
    upsertEntity(
      entityMap,
      preserveManualEntity(existingEntities, {
        id,
        kind: "domain",
        name: domain.name,
        collection_path: null,
        parent_entity_id: null,
        domain_id: domain.id,
        code_path: null,
        discovered: {
          evidence_status: "confirmed_code",
          evidences: [{ kind: "manual", detail: domain.description }],
          declared_in_code: true,
          observed_in_db: false,
          first_seen_at: verifiedAt,
          last_verified_at: verifiedAt,
        },
        ai_suggested: null,
        manual: { ...DEFAULT_MANUAL_ENTITY },
      })
    );
  }

  if (input.manifest) {
    const bindings = inferCollectionBindings(input.manifest);

    for (const [collectionId, meta] of bindings) {
      if (input.config.excludedCollectionPatterns.some((p) => new RegExp(p).test(collectionId))) {
        continue;
      }
      const id = entityIdForCollection(collectionId);
      upsertEntity(
        entityMap,
        preserveManualEntity(existingEntities, {
          id,
          kind: "collection",
          name: collectionId,
          collection_path: collectionId,
          parent_entity_id: null,
          domain_id: matchDomainId(input.config, collectionId),
          code_path: meta.file || null,
          discovered: {
            evidence_status: "confirmed_code",
            evidences: [
              {
                kind: "typescript",
                path: meta.file,
                detail: `Firestore usages=${meta.usages}`,
              },
            ],
            declared_in_code: true,
            observed_in_db: false,
            first_seen_at: verifiedAt,
            last_verified_at: verifiedAt,
          },
          ai_suggested: null,
          manual: { ...DEFAULT_MANUAL_ENTITY },
        })
      );
    }

    // Subcoleções inferidas de literais com path aninhado (ex.: popis/{id}/inputs)
    for (const usage of input.manifest.firestoreUsages) {
      const lit = usage.collection_path_literal;
      if (!lit || !lit.includes("/")) continue;
      const parts = lit.split("/").filter(Boolean);
      // padrões: col/doc/sub ou col/*/sub
      if (parts.length >= 3) {
        const parent = parts[0];
        const sub = parts[parts.length - 1];
        if (parent.startsWith(input.config.catalogCollectionPrefix)) continue;
        const id = entityIdForSubcollection(parent, sub);
        const path = `${parent}/{docId}/${sub}`;
        upsertEntity(
          entityMap,
          preserveManualEntity(existingEntities, {
            id,
            kind: "subcollection",
            name: sub,
            collection_path: path,
            parent_entity_id: entityIdForCollection(parent),
            domain_id: matchDomainId(input.config, path),
            code_path: usage.file_path,
            discovered: {
              evidence_status: "confirmed_code",
              evidences: [
                {
                  kind: "typescript",
                  path: usage.file_path,
                  line: usage.line,
                  detail: `subcollection usage op=${usage.operation}`,
                },
              ],
              declared_in_code: true,
              observed_in_db: false,
              first_seen_at: verifiedAt,
              last_verified_at: verifiedAt,
            },
            ai_suggested: null,
            manual: { ...DEFAULT_MANUAL_ENTITY },
          })
        );
      }
    }

    for (const tsEntity of input.manifest.entities) {
      const id = entityIdForTsSymbol(tsEntity.file_path, tsEntity.symbol_name);
      upsertEntity(
        entityMap,
        preserveManualEntity(existingEntities, {
          id,
          kind: tsEntity.kind === "interface" ? "ts_interface" : "ts_type",
          name: tsEntity.symbol_name,
          collection_path: null,
          parent_entity_id: null,
          domain_id: null,
          code_path: tsEntity.file_path,
          discovered: {
            evidence_status: "confirmed_code",
            evidences: [tsEntity.evidence],
            declared_in_code: true,
            observed_in_db: false,
            first_seen_at: verifiedAt,
            last_verified_at: verifiedAt,
          },
          ai_suggested: null,
          manual: { ...DEFAULT_MANUAL_ENTITY },
        })
      );

      const flat = flattenStaticFields(tsEntity.fields);
      for (const field of flat) {
        const fieldId = fieldIdForPath(
          `ts_${tsEntity.symbol_name}`,
          field.field_path,
          false
        );
        const parent_field_id = field.parent_field_path
          ? fieldIdForPath(`ts_${tsEntity.symbol_name}`, field.parent_field_path, false)
          : null;
        const draft: DaFieldDoc = preserveManualField(existingFields, {
          id: fieldId,
          entity_id: id,
          collection_path: `ts:${tsEntity.symbol_name}`,
          field_path: field.field_path,
          parent_field_id,
          structural_kind: field.structural_kind,
          discovered: {
            declared_ts_type: field.ts_type,
            declared_nullable: field.nullable,
            declared_optional: field.optional,
            rules_validation: null,
            observed_db_types: {},
            observed_formats: [],
            sampled_docs_count: 0,
            present_in_docs_count: 0,
            collection_total_docs: 0,
            coverage_pct: 0,
            coverage_mode: "unknown",
            evidence_status: "confirmed_code",
            evidences: [field.evidence],
            first_seen_at: verifiedAt,
            last_verified_at: verifiedAt,
          },
          ai_suggested: null,
          manual: { ...DEFAULT_MANUAL_FIELD },
        });
        const prev = fieldMap.get(fieldId);
        if (!prev) fieldMap.set(fieldId, draft);
        else {
          fieldMap.set(fieldId, {
            ...draft,
            manual: prev.manual,
            ai_suggested: prev.ai_suggested ?? draft.ai_suggested,
            discovered: {
              ...draft.discovered,
              first_seen_at: prev.discovered.first_seen_at,
              evidences: mergeEvidences(prev.discovered.evidences, draft.discovered.evidences),
            },
          });
        }
      }
    }

    for (const route of input.manifest.routes) {
      const id = entityIdForApiRoute(route.method, route.path);
      upsertEntity(
        entityMap,
        preserveManualEntity(existingEntities, {
          id,
          kind: "api_route",
          name: `${route.method.toUpperCase()} ${route.path}`,
          collection_path: null,
          parent_entity_id: null,
          domain_id: null,
          code_path: route.file_path,
          discovered: {
            evidence_status: "confirmed_code",
            evidences: [
              {
                kind: "api_route",
                path: route.file_path,
                line: route.line,
                detail: `${route.method.toUpperCase()} ${route.path}`,
              },
            ],
            declared_in_code: true,
            observed_in_db: false,
            first_seen_at: verifiedAt,
            last_verified_at: verifiedAt,
          },
          ai_suggested: null,
          manual: { ...DEFAULT_MANUAL_ENTITY },
        })
      );
    }

    // Blueprint entities sem evidência de código/banco -> unverified
    for (const name of input.manifest.blueprintEntityNames) {
      const already = [...entityMap.values()].some(
        (e) => e.name === name || e.name.toLowerCase() === name.toLowerCase()
      );
      if (already) continue;
      const id = entityIdForTsSymbol("firebase-blueprint.json", name);
      upsertEntity(
        entityMap,
        preserveManualEntity(existingEntities, {
          id,
          kind: "ts_type",
          name,
          collection_path: null,
          parent_entity_id: null,
          domain_id: null,
          code_path: "firebase-blueprint.json",
          discovered: {
            evidence_status: "unverified",
            evidences: [
              {
                kind: "blueprint",
                path: "firebase-blueprint.json",
                detail: "Declarado no blueprint sem confirmação no scan de código desta execução",
              },
            ],
            declared_in_code: false,
            observed_in_db: false,
            first_seen_at: verifiedAt,
            last_verified_at: verifiedAt,
          },
          ai_suggested: null,
          manual: { ...DEFAULT_MANUAL_ENTITY },
        })
      );
    }
  }

  if (input.observation) {
    for (const col of input.observation.collections) {
      addObservedCollection(
        entityMap,
        fieldMap,
        input.config,
        col,
        null,
        existingEntities,
        existingFields,
        verifiedAt
      );
    }
  }

  return {
    entities: [...entityMap.values()].sort((a, b) => a.id.localeCompare(b.id)),
    fields: [...fieldMap.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
