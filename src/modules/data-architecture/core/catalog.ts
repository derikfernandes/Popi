/**
 * Monta o catálogo completo em memória a partir das três camadas
 * (código, banco, curadoria). Função pura e determinística.
 */
import { runDiagnostics } from "./diagnostics.js";
import { EMPTY_MANUAL } from "./normalize.js";
import {
  collectionId,
  collectionKey,
  fieldDepth,
  fieldKey,
  fieldName,
  isSubcollectionPath,
  parentCollection,
  parentFieldPath,
  relationshipKey,
} from "./paths.js";
import type {
  Catalog,
  CatalogCollection,
  CatalogField,
  CatalogMetrics,
  CatalogRelationship,
  CodeModel,
  CodeOperation,
  CollectionLineage,
  CollectionObservation,
  EvidenceLevel,
  FieldUsageRef,
  LineageStep,
  ManualMetadata,
  ProjectConfig,
  SensitivityClass,
  StructuralKind,
} from "./types.js";
import { WRITE_OPS } from "./types.js";

export interface BuildCatalogInput {
  code: CodeModel;
  observations: CollectionObservation[];
  overlays: Map<string, ManualMetadata>;
  config: ProjectConfig;
  /** false = visão “Apenas código” (ignora o banco). */
  includeDb?: boolean;
  now?: string;
}

function evidenceOf(manual: ManualMetadata, code: boolean, db: boolean): EvidenceLevel {
  if (manual.review_status === "validated") return "validated";
  if (code) return "confirmed";
  if (db) return "observed";
  return "unverified";
}

export function sensitivityFor(name: string, config: ProjectConfig): SensitivityClass {
  const n = name.toLowerCase();
  for (const p of config.sensitivePatterns) {
    try {
      if (new RegExp(p.pattern, "i").test(n)) return p.class;
    } catch {
      /* padrão inválido na config: ignora */
    }
  }
  return "internal";
}

function domainFor(path: string, config: ProjectConfig): string | null {
  for (const d of config.domains) if (d.collections.includes(path)) return d.id;
  const root = path.split("/")[0];
  for (const d of config.domains) if (d.collections.includes(root)) return d.id;
  return null;
}

interface FieldAcc {
  path: string;
  kind: StructuralKind;
  declared_type: string | null;
  declared_optional: boolean | null;
  declared_nullable: boolean | null;
  declared_in: Set<string>;
  blueprint_type: string | null;
  blueprint_required: boolean;
  allowed_values: Set<string>;
  rules_type: string | null;
  rules_required: boolean;
  rules_max_size: number | null;
  observed_types: Record<string, number>;
  observed_formats: Set<string>;
  observed_present: number;
  in_code: boolean;
  usages: FieldUsageRef[];
}

function newAcc(path: string): FieldAcc {
  return {
    path,
    kind: "scalar",
    declared_type: null,
    declared_optional: null,
    declared_nullable: null,
    declared_in: new Set(),
    blueprint_type: null,
    blueprint_required: false,
    allowed_values: new Set(),
    rules_type: null,
    rules_required: false,
    rules_max_size: null,
    observed_types: {},
    observed_formats: new Set(),
    observed_present: 0,
    in_code: false,
    usages: [],
  };
}

export function buildCatalog(input: BuildCatalogInput): Catalog {
  const { code, config } = input;
  const includeDb = input.includeDb !== false;
  const prefix = config.catalogPrefix;
  const notes: string[] = [];
  const isCatalogPath = (p: string) => p.split("/")[0].startsWith(prefix);
  const valid = (p: string) => !!p && !p.includes("?") && !isCatalogPath(p);

  const observations = includeDb ? input.observations.filter((o) => valid(o.collection)) : [];
  const obsBy = new Map(observations.map((o) => [o.collection, o]));
  const manualOf = (key: string) => input.overlays.get(key) ?? EMPTY_MANUAL;

  // ------------------------------------------------------------ coleções
  const paths = new Set<string>();
  const groupIds = new Set<string>();
  for (const op of code.operations) {
    if (op.collection_group) groupIds.add(op.collection);
    else if (valid(op.collection)) paths.add(op.collection);
  }
  for (const m of code.rules.matches) {
    if (m.collection_group) groupIds.add(m.collection);
    else if (valid(m.collection)) paths.add(m.collection);
  }
  for (const k of Object.keys(code.collection_types)) if (valid(k)) paths.add(k);
  for (const o of observations) {
    paths.add(o.collection);
    for (const s of o.subcollections) if (valid(s)) paths.add(s);
  }
  for (const p of [...paths]) {
    let parent = parentCollection(p);
    while (parent) {
      paths.add(parent);
      parent = parentCollection(parent);
    }
  }
  const knownIds = new Set([...paths].map(collectionId));
  for (const g of groupIds) {
    if (!knownIds.has(g) && valid(g)) {
      paths.add(g);
      notes.push(`Coleção "${g}" só aparece como collection group (sem caminho pai conhecido).`);
    }
  }

  const opsFor = (p: string): CodeOperation[] =>
    code.operations.filter((o) => (o.collection_group ? o.collection === collectionId(p) : o.collection === p));

  const collections: CatalogCollection[] = [...paths].sort().map((p) => {
    const ops = opsFor(p);
    const rules = code.rules.matches.filter((m) =>
      m.collection_group ? m.collection === collectionId(p) && isSubcollectionPath(p) : m.collection === p
    );
    const obs = obsBy.get(p) ?? null;
    const key = collectionKey(p);
    const manual = manualOf(key);
    const type_names = code.collection_types[p] ?? [];
    const in_code = ops.some((o) => !o.collection_group) || type_names.length > 0;
    const in_rules = rules.some((r) => !r.collection_group);
    const in_db = !!obs && obs.sampled_docs > 0;
    return {
      key,
      path: p,
      id: collectionId(p),
      parent: parentCollection(p),
      is_subcollection: isSubcollectionPath(p),
      is_collection_group_only: !isSubcollectionPath(p) && groupIds.has(p) && !in_code && !in_rules,
      domain: manual.business_domain || domainFor(p, config),
      in_code,
      in_rules,
      in_db,
      evidence: evidenceOf(manual, in_code || in_rules, in_db),
      type_names,
      fixed_doc_ids: [...new Set([...ops.map((o) => o.doc_id), ...rules.map((r) => r.doc_id)].filter((x): x is string => !!x))].sort(),
      operations: ops,
      rules,
      observation: obs,
      subcollections: [],
      field_keys: [],
      manual,
      sensitive_fields: 0,
    };
  });
  const colBy = new Map(collections.map((c) => [c.path, c]));
  for (const c of collections) if (c.parent && colBy.has(c.parent)) colBy.get(c.parent)!.subcollections.push(c.path);

  // ------------------------------------------------------------ campos
  const typeBy = new Map(code.types.map((t) => [t.name, t]));
  const blueprintBy = new Map(code.blueprint.map((b) => [b.name, b]));
  const validatorBy = new Map(code.rules.validators.map((v) => [v.name, v]));
  const fields: CatalogField[] = [];

  for (const col of collections) {
    const acc = new Map<string, FieldAcc>();
    const get = (path: string) => {
      if (!acc.has(path)) acc.set(path, newAcc(path));
      return acc.get(path)!;
    };

    for (const tn of col.type_names) {
      const t = typeBy.get(tn);
      if (!t) continue;
      for (const f of t.fields) {
        const a = get(f.path);
        a.in_code = true;
        a.declared_in.add(tn);
        if (!a.declared_type) {
          a.declared_type = f.type;
          a.declared_optional = f.optional;
          a.declared_nullable = f.nullable;
        }
        if (f.kind !== "scalar") a.kind = f.kind;
      }
      const bp = blueprintBy.get(tn);
      if (bp) {
        for (const [name, prop] of Object.entries(bp.properties)) {
          const a = get(name);
          a.in_code = true;
          a.blueprint_type = prop.format ? `${prop.type} (${prop.format})` : prop.type;
          if (bp.required.includes(name)) a.blueprint_required = true;
          for (const e of prop.enum || []) a.allowed_values.add(e);
        }
      }
    }

    for (const m of col.rules) {
      for (const vn of m.validators) {
        const v = validatorBy.get(vn);
        if (!v) continue;
        for (const [name, t] of Object.entries(v.field_types)) {
          const a = get(name);
          a.in_code = true;
          a.rules_type = t;
        }
        for (const name of v.required_fields) {
          const a = get(name);
          a.in_code = true;
          a.rules_required = true;
        }
        for (const [name, values] of Object.entries(v.enums)) for (const e of values) get(name).allowed_values.add(e);
        for (const [name, size] of Object.entries(v.max_sizes)) get(name).rules_max_size = size;
      }
    }

    for (const op of col.operations) {
      for (const f of op.written_fields) {
        const a = get(f);
        a.in_code = true;
        a.usages.push({ file: op.file, symbol: op.symbol, line: op.line, access: "write" });
      }
      for (const f of [...op.where_fields, ...op.order_fields]) {
        const a = get(f);
        a.in_code = true;
        a.usages.push({ file: op.file, symbol: op.symbol, line: op.line, access: "query" });
      }
    }

    if (col.type_names.length) {
      const names = new Set(col.type_names);
      for (const u of code.field_usages) {
        if (!names.has(u.type_name) || !acc.has(u.field)) continue;
        acc.get(u.field)!.usages.push({ file: u.file, symbol: u.symbol, line: u.line, access: u.access });
      }
    }

    if (col.observation) {
      for (const f of col.observation.fields) {
        const a = get(f.path);
        for (const [t, n] of Object.entries(f.types)) a.observed_types[t] = (a.observed_types[t] || 0) + n;
        for (const fm of f.formats) a.observed_formats.add(fm);
        a.observed_present = Math.max(a.observed_present, f.present);
        if (f.kind !== "scalar" && a.kind === "scalar") a.kind = f.kind;
      }
    }

    for (const path of [...acc.keys()]) {
      let parent = parentFieldPath(path);
      while (parent) {
        const pa = get(parent);
        if (pa.kind === "scalar") pa.kind = path.startsWith(`${parent}[]`) ? "array_of_objects" : "object";
        parent = parentFieldPath(parent);
      }
    }

    const obs = col.observation;
    const complete = !!obs && obs.total_docs !== null && obs.sampled_docs >= obs.total_docs;
    for (const a of [...acc.values()].sort((x, y) => x.path.localeCompare(y.path))) {
      const key = fieldKey(col.path, a.path);
      const manual = manualOf(key);
      const in_db = a.observed_present > 0;
      const seen = new Set<string>();
      const usages = a.usages.filter((u) => {
        const k = `${u.file}|${u.symbol}|${u.access}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const heuristic = sensitivityFor(fieldName(a.path), config);
      const field: CatalogField = {
        key,
        collection: col.path,
        path: a.path,
        name: fieldName(a.path),
        parent_path: parentFieldPath(a.path),
        depth: fieldDepth(a.path),
        kind: a.kind,
        declared_type: a.declared_type,
        declared_optional: a.declared_optional,
        declared_nullable: a.declared_nullable,
        declared_in: [...a.declared_in],
        blueprint_type: a.blueprint_type,
        blueprint_required: a.blueprint_required,
        allowed_values: [...a.allowed_values],
        rules_type: a.rules_type,
        rules_required: a.rules_required,
        rules_max_size: a.rules_max_size,
        observed_types: a.observed_types,
        observed_formats: [...a.observed_formats],
        observed_present: a.observed_present,
        observed_sampled: obs?.sampled_docs ?? 0,
        observation_complete: complete,
        in_code: a.in_code,
        in_db,
        evidence: evidenceOf(manual, a.in_code, in_db),
        usages,
        sensitivity: manual.sensitivity ?? heuristic,
        sensitivity_source: manual.sensitivity ? "manual" : "heuristic",
        manual,
      };
      fields.push(field);
      col.field_keys.push(key);
      if (field.sensitivity === "personal_pii" || field.sensitivity === "restricted_secret") col.sensitive_fields += 1;
    }
  }

  // ------------------------------------------------------------ relações
  const relationships = buildRelationships({ collections, fields, code, config, manualOf });

  // ------------------------------------------------------------ linhagem
  const lineage = buildLineage({ collections, code, relationships });

  // ------------------------------------------------------------ diagnósticos
  const issues = runDiagnostics({ collections, fields, relationships, lineage, code, config, manualOf });

  const metrics: CatalogMetrics = {
    collections: collections.filter((c) => !c.is_subcollection).length,
    subcollections: collections.filter((c) => c.is_subcollection).length,
    fields: fields.length,
    relationships: relationships.length,
    issues_total: issues.length,
    issues_open: issues.filter((i) => i.manual.review_status !== "validated" && i.manual.review_status !== "rejected").length,
    documented_pct: fields.length
      ? Math.round((fields.filter((f) => !!(f.manual.description || f.manual.friendly_name)).length / fields.length) * 100)
      : 0,
    observed_collections: collections.filter((c) => c.in_db).length,
    code_operations: code.operations.length,
    rules_matches: code.rules.matches.length,
    sensitive_fields: fields.filter((f) => f.sensitivity === "personal_pii" || f.sensitivity === "restricted_secret").length,
    orphan_references: issues.filter((i) => i.detector === "orphan_reference").length,
    redundancy_candidates: relationships.filter((r) => r.type === "denormalizes" || r.type === "semantic_equivalent").length,
    obsolete_candidates: issues.filter((i) => i.detector === "field_unused_in_code" || i.detector === "rules_without_code").length,
  };

  const lastObs = observations.map((o) => o.observed_at).filter(Boolean).sort().pop() ?? null;

  return {
    generated_at: input.now ?? new Date().toISOString(),
    code_generated_at: code.generated_at || null,
    code_commit: code.git_commit,
    last_db_observation_at: lastObs,
    collections,
    fields,
    relationships,
    lineage,
    issues,
    metrics,
    notes: [...notes, ...code.notes.slice(0, 20)],
  };
}

// ---------------------------------------------------------------------------

function singularCandidates(id: string): string[] {
  const out = new Set<string>([id]);
  if (id.endsWith("es")) out.add(id.slice(0, -2));
  if (id.endsWith("s")) out.add(id.slice(0, -1));
  return [...out];
}

function buildRelationships(args: {
  collections: CatalogCollection[];
  fields: CatalogField[];
  code: CodeModel;
  config: ProjectConfig;
  manualOf: (key: string) => ManualMetadata;
}): CatalogRelationship[] {
  const { collections, fields, code, config, manualOf } = args;
  const out = new Map<string, CatalogRelationship>();
  const add = (r: Omit<CatalogRelationship, "key" | "manual">) => {
    const key = relationshipKey(r.type, r.source, r.target, r.via_field);
    if (out.has(key)) return;
    const manual = manualOf(key);
    out.set(key, { ...r, key, manual, evidence: manual.review_status === "validated" ? "validated" : r.evidence });
  };

  // Subcoleções
  for (const c of collections) {
    if (c.parent && collections.some((p) => p.path === c.parent)) {
      add({
        source: c.parent,
        target: c.path,
        type: "contains",
        via_field: null,
        cardinality: "1:N",
        evidence: c.in_code || c.in_rules ? "confirmed" : "observed",
        confidence: 1,
        description: `Cada documento de ${c.parent} pode ter a subcoleção ${c.id}.`,
        evidences: [{ source: c.in_rules ? "rules" : c.in_code ? "code" : "db", detail: `Caminho ${c.path}` }],
      });
    }
  }

  // Referências por nome de campo (`secretaria_id` → secretarias, `created_by` → users)
  const rootsById = new Map<string, CatalogCollection>();
  for (const c of collections) if (!c.is_subcollection) rootsById.set(c.id, c);
  const singularIndex = new Map<string, CatalogCollection>();
  for (const c of rootsById.values()) for (const s of singularCandidates(c.id)) if (!singularIndex.has(s)) singularIndex.set(s, c);

  const queryFields = new Map<string, Set<string>>();
  for (const op of code.operations) for (const f of op.where_fields) (queryFields.get(op.collection) ?? queryFields.set(op.collection, new Set()).get(op.collection)!).add(f);

  for (const f of fields) {
    const name = f.name;
    let target: CatalogCollection | undefined;
    let many = false;
    const m = name.match(/^(.+?)_?(ids|Ids|id|Id)$/);
    if (m && m[1] && name !== "id") {
      const base = m[1].replace(/_$/, "").toLowerCase();
      const tail = base.includes("_") ? base.slice(base.lastIndexOf("_") + 1) : base;
      for (const b of [base, tail]) {
        target = singularIndex.get(b) ?? rootsById.get(b) ?? rootsById.get(`${b}s`);
        if (target) break;
      }
      many = /ids$/i.test(m[2]) || f.kind === "array";
    }
    if (!target && config.userReferenceFields.includes(name) && f.depth === 0) {
      target = rootsById.get(config.userCollection);
    }
    if (!target || target.path === f.collection) continue;
    const queried = queryFields.get(f.collection)?.has(f.path) ?? false;
    add({
      source: f.collection,
      target: target.path,
      type: "references",
      via_field: f.path,
      cardinality: many ? "N:N" : "N:1",
      evidence: queried ? "confirmed" : "inferred",
      confidence: queried ? 0.95 : m ? 0.8 : 0.6,
      description: `${f.collection}.${f.path} guarda o id de um documento de ${target.path}.`,
      evidences: [
        { source: "heuristic", detail: `Convenção de nome: ${name} → ${target.path}` },
        ...(queried ? [{ source: "code" as const, detail: `Consulta where("${f.path}") em ${f.collection}` }] : []),
      ],
    });
  }

  // Desnormalizações conhecidas e `<x>_name` ao lado de `<x>_id`
  for (const d of config.intentionalDenormalizations) {
    if (!collections.some((c) => c.path === d.collection)) continue;
    const target = d.source.split(".")[0];
    if (!collections.some((c) => c.path === target)) continue;
    add({
      source: d.collection,
      target,
      type: "denormalizes",
      via_field: d.field,
      cardinality: "N:1",
      evidence: "validated",
      confidence: 1,
      description: `Cópia intencional de ${d.source} em ${d.collection}.${d.field}: ${d.rationale}`,
      evidences: [{ source: "manual", detail: "Desnormalização declarada na configuração do projeto" }],
    });
  }
  const byCol = new Map<string, CatalogField[]>();
  for (const f of fields) (byCol.get(f.collection) ?? byCol.set(f.collection, []).get(f.collection)!).push(f);
  for (const [col, list] of byCol) {
    const names = new Set(list.filter((f) => f.depth === 0).map((f) => f.name));
    for (const f of list) {
      const m = f.depth === 0 ? f.name.match(/^(.+)_(name|nome|email|title|titulo)$/) : null;
      if (!m || !names.has(`${m[1]}_id`)) continue;
      const target = singularIndex.get(m[1].toLowerCase());
      if (!target || target.path === col) continue;
      add({
        source: col,
        target: target.path,
        type: "denormalizes",
        via_field: f.path,
        cardinality: "N:1",
        evidence: "inferred",
        confidence: 0.7,
        description: `${col}.${f.path} parece ser cópia de um atributo de ${target.path} (ao lado de ${m[1]}_id).`,
        evidences: [{ source: "heuristic", detail: `${f.name} ao lado de ${m[1]}_id` }],
      });
    }
  }

  // Derivação: mesma função lê A e grava B
  const bySymbol = new Map<string, CodeOperation[]>();
  for (const op of code.operations) if (op.symbol && !op.dynamic) (bySymbol.get(op.symbol) ?? bySymbol.set(op.symbol, []).get(op.symbol)!).push(op);
  for (const [symbol, ops] of bySymbol) {
    // Só leituras em lote (query/listen) caracterizam derivação; getDoc pontual é checagem.
    const reads = new Set(
      ops.filter((o) => (o.op === "query" || o.op === "listen") && !o.collection_group).map((o) => o.collection)
    );
    const writes = new Set(ops.filter((o) => WRITE_OPS.includes(o.op) && o.op !== "delete").map((o) => o.collection));
    for (const w of writes) {
      for (const r of reads) {
        if (r === w || !collections.some((c) => c.path === r) || !collections.some((c) => c.path === w)) continue;
        add({
          source: w,
          target: r,
          type: "derives_from",
          via_field: null,
          cardinality: null,
          evidence: "inferred",
          confidence: 0.6,
          description: `${symbol.split("#")[1]} lê ${r} e grava ${w}.`,
          evidences: [{ source: "code", detail: symbol, file: symbol.split("#")[0] }],
        });
      }
    }
  }

  // Equivalência semântica potencial: mesmo nome normalizado com grafias diferentes
  const norm = (s: string) => s.replace(/[_-]/g, "").toLowerCase();
  const byNorm = new Map<string, CatalogField[]>();
  for (const f of fields) if (f.depth === 0) (byNorm.get(norm(f.name)) ?? byNorm.set(norm(f.name), []).get(norm(f.name))!).push(f);
  for (const list of byNorm.values()) {
    const spellings = new Set(list.map((f) => f.name));
    if (spellings.size < 2) continue;
    const [a, ...rest] = list;
    for (const b of rest) {
      if (a.name === b.name || a.collection === b.collection) continue;
      add({
        source: a.collection,
        target: b.collection,
        type: "semantic_equivalent",
        via_field: `${a.name}~${b.name}`,
        cardinality: null,
        evidence: "inferred",
        confidence: 0.5,
        description: `"${a.name}" (${a.collection}) e "${b.name}" (${b.collection}) parecem o mesmo conceito com grafias diferentes.`,
        evidences: [{ source: "heuristic", detail: "Nome normalizado idêntico" }],
      });
    }
  }

  return [...out.values()].sort((x, y) => x.key.localeCompare(y.key));
}

function buildLineage(args: {
  collections: CatalogCollection[];
  code: CodeModel;
  relationships: CatalogRelationship[];
}): Record<string, CollectionLineage> {
  const { collections, code, relationships } = args;
  const symBy = new Map(code.symbols.map((s) => [s.id, s]));
  const callers = new Map<string, string[]>();
  for (const c of code.calls) (callers.get(c.to) ?? callers.set(c.to, []).get(c.to)!).push(c.from);

  const chainCache = new Map<string, LineageStep[]>();
  const upstream = (symbol: string | null): LineageStep[] => {
    if (!symbol) return [];
    if (chainCache.has(symbol)) return chainCache.get(symbol)!;
    const seen = new Set<string>([symbol]);
    const out: LineageStep[] = [];
    let frontier = [symbol];
    for (let depth = 0; depth <= 6 && frontier.length; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        const s = symBy.get(id);
        const [file, name] = id.split("#");
        out.push({ symbol: id, name: s?.name ?? name ?? id, file: s?.file ?? file ?? "", kind: s?.kind ?? "module", depth });
        for (const c of callers.get(id) ?? []) {
          if (!seen.has(c)) {
            seen.add(c);
            next.push(c);
          }
        }
      }
      frontier = next;
      if (out.length > 60) break;
    }
    chainCache.set(symbol, out);
    return out;
  };

  const result: Record<string, CollectionLineage> = {};
  for (const c of collections) {
    const writers = c.operations.filter((o) => WRITE_OPS.includes(o.op)).map((op) => ({ op, chain: upstream(op.symbol) }));
    const readers = c.operations.filter((o) => !WRITE_OPS.includes(o.op)).map((op) => ({ op, chain: upstream(op.symbol) }));
    const pages = new Set<string>();
    for (const x of [...writers, ...readers]) for (const s of x.chain) if (s.kind === "page") pages.add(s.symbol);
    result[c.path] = {
      collection: c.path,
      writers,
      readers,
      derived_from: relationships.filter((r) => r.type === "derives_from" && r.source === c.path).map((r) => r.target),
      feeds: relationships.filter((r) => r.type === "derives_from" && r.target === c.path).map((r) => r.source),
      pages: [...pages].sort(),
    };
  }
  return result;
}

/** Análise de impacto de um campo ou coleção (o que é afetado se mudar/remover). */
export function impactOf(
  catalog: Catalog,
  target: { collection: string; field?: string | null }
): {
  files: string[];
  symbols: string[];
  pages: string[];
  relationships: CatalogRelationship[];
  dependent_collections: string[];
} {
  const lin = catalog.lineage[target.collection];
  const files = new Set<string>();
  const symbols = new Set<string>();
  const pages = new Set<string>();
  if (target.field) {
    const f = catalog.fields.find((x) => x.collection === target.collection && x.path === target.field);
    for (const u of f?.usages ?? []) {
      files.add(u.file);
      if (u.symbol) symbols.add(u.symbol);
    }
  } else if (lin) {
    for (const x of [...lin.writers, ...lin.readers]) {
      files.add(x.op.file);
      for (const s of x.chain) {
        symbols.add(s.symbol);
        if (s.kind === "page") pages.add(s.symbol);
      }
    }
  }
  if (lin && target.field) for (const p of lin.pages) pages.add(p);
  const relationships = catalog.relationships.filter(
    (r) =>
      (r.source === target.collection || r.target === target.collection) &&
      (!target.field || r.via_field === target.field || r.type === "contains")
  );
  const dependent = new Set<string>();
  for (const r of relationships) {
    if (r.type === "references" && r.target === target.collection) dependent.add(r.source);
    if (r.type === "derives_from" && r.target === target.collection) dependent.add(r.source);
    if (r.type === "contains" && r.source === target.collection) dependent.add(r.target);
  }
  return {
    files: [...files].sort(),
    symbols: [...symbols].sort(),
    pages: [...pages].sort(),
    relationships,
    dependent_collections: [...dependent].sort(),
  };
}
