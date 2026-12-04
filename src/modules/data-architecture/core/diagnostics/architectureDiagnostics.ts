/**
 * Motor de diagnóstico arquitetural — 13 detectores determinísticos (§3.7).
 * Não altera dados de negócio; apenas gera issues de metadados.
 */
import type { ProjectArchitectureConfig } from "../ports/config.port.js";
import type { DaDependencyDoc, DaUsageDoc } from "../model/lineage.types.js";
import type { DaEntityDoc, DaFieldDoc, TechnicalEvidence } from "../model/metadata.types.js";
import type { DaRelationshipDoc } from "../model/relationships.types.js";
import type {
  DaIssueDoc,
  DiagnosticCategory,
  DiagnosticDetectorCode,
  DiagnosticSeverity,
} from "../model/diagnostics.types.js";
import { issueId } from "../model/stableIds.js";
import { isFieldDocumented } from "../discovery/coverageCalculator.js";

export interface DiagnosticsInput {
  config: ProjectArchitectureConfig;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  relationships?: DaRelationshipDoc[];
  usages?: DaUsageDoc[];
  dependencies?: DaDependencyDoc[];
  existingIssues?: DaIssueDoc[];
  nowIso?: string;
}

const ALL_DETECTORS: DiagnosticDetectorCode[] = [
  "TS_VS_DB_ABSENT",
  "DB_WITHOUT_CODE_USAGE",
  "INCONSISTENT_DOC_TYPES",
  "HOMONYM_FIELDS",
  "SYNONYM_FIELDS",
  "ORPHAN_REFERENCE",
  "DUPLICATE_ENTITY",
  "UNDOCUMENTED_FIELD",
  "TS_DOC_MISMATCH",
  "NOMENCLATURE_INCONSISTENCY",
  "CIRCULAR_DEPENDENCY",
  "MISSING_TENANT_ISOLATION",
  "SENSITIVE_EXPOSURE_RISK",
];

function normalizeToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function leafName(fieldPath: string): string {
  const cleaned = fieldPath.replace(/\[\]/g, "").split(".").pop() || fieldPath;
  return normalizeToken(cleaned);
}

function stem(name: string): string {
  const n = normalizeToken(name);
  return n
    .replace(/_(id|ids|name|nome|email|url|at|by)$/g, "")
    .replace(/(s|es)$/g, "");
}

function isIntentionalDenorm(
  config: ProjectArchitectureConfig,
  collectionPath: string,
  fieldPath: string
): boolean {
  const colRoot = collectionPath.split("/")[0];
  return config.knownIntentionalDenormalizations.some(
    (d) =>
      (d.collectionPath === collectionPath || d.collectionPath === colRoot) &&
      d.fieldPath === fieldPath
  );
}

function matchesSensitive(config: ProjectArchitectureConfig, fieldPath: string): boolean {
  const leaf = leafName(fieldPath);
  return config.sensitiveFieldPatterns.some((p) => {
    const pat = normalizeToken(p);
    return leaf === pat || leaf.includes(pat) || fieldPath.toLowerCase().includes(p.toLowerCase());
  });
}

function collectionRoot(path: string): string {
  return path.split("/")[0];
}

function makeIssue(params: {
  detector: DiagnosticDetectorCode;
  category: DiagnosticCategory;
  severity: DiagnosticSeverity;
  subjectId: string;
  title: string;
  description: string;
  recommendation: string;
  potential_impacts: string[];
  affected_entity_ids?: string[];
  affected_field_ids?: string[];
  confidence: number;
  evidences: TechnicalEvidence[];
  evidence_status?: DaIssueDoc["evidence_status"];
  sample_caveat?: string | null;
  intentional_denormalization?: boolean;
  now: string;
  existing?: DaIssueDoc | null;
}): DaIssueDoc {
  const id = issueId(params.detector, params.subjectId);
  return {
    id,
    detector_code: params.detector,
    category: params.category,
    severity: params.severity,
    title: params.title,
    description: params.description,
    recommendation: params.recommendation,
    potential_impacts: params.potential_impacts,
    affected_entity_ids: params.affected_entity_ids || [],
    affected_field_ids: params.affected_field_ids || [],
    confidence: params.confidence,
    evidence_status: params.evidence_status || "confirmed_code",
    evidences: params.evidences,
    sample_caveat: params.sample_caveat ?? null,
    intentional_denormalization: params.intentional_denormalization ?? false,
    discovered_at: params.existing?.discovered_at || params.now,
    last_verified_at: params.now,
    ai_suggested: params.existing?.ai_suggested ?? null,
    manual: params.existing?.manual || { validation_status: "unreviewed" },
  };
}

function dominantObservedType(field: DaFieldDoc): string | null {
  const entries = Object.entries(field.discovered.observed_db_types || {});
  if (!entries.length) return null;
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

function mapTsToObservedFamily(tsType: string | null): string | null {
  if (!tsType) return null;
  const t = tsType.toLowerCase().replace(/\s+/g, "");
  if (t.includes("string") || t.includes("`")) return "string";
  if (t.includes("number")) return "number";
  if (t.includes("boolean")) return "boolean";
  if (t.includes("[]") || t.startsWith("array")) return "array";
  if (t.includes("record<") || t.includes("object") || t.includes("{")) return "map";
  if (t.includes("timestamp") || t.includes("date")) return "timestamp";
  if (t.includes("null")) return "null";
  return null;
}

/** Executa os 13 detectores e preserva curadoria `manual` / `ai_suggested` existentes. */
export function runArchitectureDiagnostics(input: DiagnosticsInput): DaIssueDoc[] {
  const now = input.nowIso || new Date().toISOString();
  const existingById = new Map((input.existingIssues || []).map((i) => [i.id, i]));
  const issues: DaIssueDoc[] = [];
  const push = (issue: DaIssueDoc) => issues.push(issue);

  const fields = input.fields;
  const entities = input.entities;
  const usages = input.usages || [];
  const deps = input.dependencies || [];
  const relationships = input.relationships || [];
  const config = input.config;

  const usageSubjectIds = new Set(usages.map((u) => u.subject_id));
  const collectionEntities = entities.filter(
    (e) => e.kind === "collection" || e.kind === "subcollection"
  );

  // 1) Campo no código sem ocorrência no banco
  for (const field of fields) {
    const declared = !!field.discovered.declared_ts_type;
    const present = field.discovered.present_in_docs_count > 0;
    const observed = Object.keys(field.discovered.observed_db_types || {}).length > 0;
    if (!declared) continue;
    if (present || observed) continue;
    if (field.discovered.sampled_docs_count <= 0 && field.discovered.collection_total_docs <= 0) {
      continue; // coleção sem inspeção DB
    }
    const complete = field.discovered.coverage_mode === "complete";
    const caveat = complete
      ? null
      : `Ausente na amostra (${field.discovered.sampled_docs_count}/${field.discovered.collection_total_docs} docs, ${field.discovered.coverage_pct}%).`;
    const id = issueId("TS_VS_DB_ABSENT", field.id);
    push(
      makeIssue({
        detector: "TS_VS_DB_ABSENT",
        category: "coverage",
        severity: complete ? "medium" : "low",
        subjectId: field.id,
        title: `Campo declarado em TS ausente no banco: ${field.field_path}`,
        description: `O campo \`${field.field_path}\` em \`${field.collection_path}\` está no TypeScript mas ${
          complete ? "não aparece em nenhum documento (cobertura completa)" : "não foi observado na amostra"
        }.`,
        recommendation:
          "Confirmar se o campo é legado/planejado, se a amostragem precisa ser ampliada ou se o schema TS está desatualizado.",
        potential_impacts: [
          "Documentação enganosa para agentes e desenvolvedores",
          "Validações de formulário sem persistência correspondente",
        ],
        affected_entity_ids: [field.entity_id],
        affected_field_ids: [field.id],
        confidence: complete ? 0.9 : 0.55,
        evidences: field.discovered.evidences,
        evidence_status: complete ? "observed_db" : "unverified",
        sample_caveat: caveat,
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 2) Campo no banco sem uso no código
  for (const field of fields) {
    const observed =
      field.discovered.present_in_docs_count > 0 ||
      Object.keys(field.discovered.observed_db_types || {}).length > 0;
    if (!observed) continue;
    const used =
      usageSubjectIds.has(field.id) ||
      usageSubjectIds.has(field.entity_id) ||
      !!field.discovered.declared_ts_type;
    // "sem uso no código": sem declaração TS e sem usage explícito
    if (field.discovered.declared_ts_type || usageSubjectIds.has(field.id)) continue;
    if (used && field.discovered.declared_ts_type) continue;
    if (field.discovered.declared_ts_type) continue;
    const id = issueId("DB_WITHOUT_CODE_USAGE", field.id);
    push(
      makeIssue({
        detector: "DB_WITHOUT_CODE_USAGE",
        category: "coverage",
        severity: "medium",
        subjectId: field.id,
        title: `Campo no banco sem uso no código: ${field.field_path}`,
        description: `Observado em \`${field.collection_path}\` / \`${field.field_path}\`, sem declaração TypeScript nem referência em usages do manifesto.`,
        recommendation:
          "Verificar campo órfão legado, uso dinâmico não detectado pelo AST, ou necessidade de tipagem.",
        potential_impacts: [
          "Dados persistidos sem contrato tipado",
          "Risco de regressão silenciosa em refactors",
        ],
        affected_entity_ids: [field.entity_id],
        affected_field_ids: [field.id],
        confidence: 0.7,
        evidences: field.discovered.evidences,
        evidence_status: "observed_db",
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 3) Tipos inconsistentes entre documentos
  for (const field of fields) {
    const types = Object.entries(field.discovered.observed_db_types || {}).filter(
      ([k, n]) => k !== "null" && n > 0
    );
    if (types.length < 2) continue;
    const id = issueId("INCONSISTENT_DOC_TYPES", field.id);
    push(
      makeIssue({
        detector: "INCONSISTENT_DOC_TYPES",
        category: "consistency",
        severity: "high",
        subjectId: field.id,
        title: `Tipos mistos em ${field.field_path}`,
        description: `O campo \`${field.field_path}\` apresenta tipos observados distintos: ${types
          .map(([t, n]) => `${t}(${n})`)
          .join(", ")}.`,
        recommendation: "Normalizar o tipo persistido ou declarar união explícita no TypeScript.",
        potential_impacts: ["Falhas de serialização", "Quebras em clientes tipados"],
        affected_entity_ids: [field.entity_id],
        affected_field_ids: [field.id],
        confidence: 0.85,
        evidences: [
          {
            kind: "db_sample",
            detail: `observed_db_types=${JSON.stringify(field.discovered.observed_db_types)}`,
          },
        ],
        evidence_status: "observed_db",
        sample_caveat:
          field.discovered.coverage_mode === "sampled"
            ? `Amostra ${field.discovered.sampled_docs_count}/${field.discovered.collection_total_docs}`
            : null,
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 4) Homônimos — mesmo leaf name, tipos/coleções diferentes
  const byLeaf = new Map<string, DaFieldDoc[]>();
  for (const field of fields) {
    const leaf = leafName(field.field_path);
    if (!leaf) continue;
    const list = byLeaf.get(leaf) || [];
    list.push(field);
    byLeaf.set(leaf, list);
  }
  for (const [leaf, group] of byLeaf) {
    if (group.length < 2) continue;
    const typeKeys = new Set(
      group.map(
        (f) =>
          f.discovered.declared_ts_type ||
          dominantObservedType(f) ||
          f.structural_kind
      )
    );
    const collections = new Set(group.map((f) => f.collection_path));
    if (typeKeys.size <= 1 && collections.size <= 1) continue;
    if (typeKeys.size <= 1) continue; // mesmo nome/tipo em coleções distintas é comum (ex.: created_at)
    const subject = `homonym__${leaf}`;
    const id = issueId("HOMONYM_FIELDS", subject);
    push(
      makeIssue({
        detector: "HOMONYM_FIELDS",
        category: "naming",
        severity: "medium",
        subjectId: subject,
        title: `Homônimo com tipos divergentes: ${leaf}`,
        description: `O nome \`${leaf}\` aparece em ${collections.size} coleção(ões) com tipos distintos (${[...typeKeys].join(", ")}).`,
        recommendation:
          "Documentar significados distintos ou renomear para evitar ambiguidade semântica.",
        potential_impacts: ["Confusão em dicionário e IA", "Joins lógicos incorretos"],
        affected_entity_ids: [...new Set(group.map((f) => f.entity_id))],
        affected_field_ids: group.map((f) => f.id),
        confidence: 0.65,
        evidences: group.slice(0, 6).map((f) => ({
          kind: "typescript" as const,
          detail: `${f.collection_path}.${f.field_path} → ${f.discovered.declared_ts_type || dominantObservedType(f)}`,
        })),
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 5) Sinônimos heurísticos — stems iguais, leaves diferentes
  const byStem = new Map<string, DaFieldDoc[]>();
  for (const field of fields) {
    const s = stem(leafName(field.field_path));
    if (s.length < 4) continue;
    const list = byStem.get(s) || [];
    list.push(field);
    byStem.set(s, list);
  }
  for (const [s, group] of byStem) {
    const uniqueLeaves = new Set(group.map((f) => leafName(f.field_path)));
    if (uniqueLeaves.size < 2) continue;
    const subject = `synonym__${s}`;
    const id = issueId("SYNONYM_FIELDS", subject);
    push(
      makeIssue({
        detector: "SYNONYM_FIELDS",
        category: "naming",
        severity: "low",
        subjectId: subject,
        title: `Possíveis sinônimos: ${[...uniqueLeaves].slice(0, 5).join(", ")}`,
        description: `Campos com radical \`${s}\` e nomes distintos podem representar o mesmo conceito.`,
        recommendation:
          "Revisar equivalência semântica (IA ou curadoria) e padronizar nomenclatura quando for o mesmo significado.",
        potential_impacts: ["Redundância", "Dificuldade de busca no catálogo"],
        affected_entity_ids: [...new Set(group.map((f) => f.entity_id))],
        affected_field_ids: group.map((f) => f.id),
        confidence: 0.45,
        evidences: [
          {
            kind: "typescript",
            detail: `stem=${s}; leaves=${[...uniqueLeaves].join("|")}`,
          },
        ],
        evidence_status: "unverified",
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 6) Referências órfãs amostrais (REFERENCES sem entidade alvo)
  const entityIds = new Set(entities.map((e) => e.id));
  for (const rel of relationships) {
    if (rel.relation_type !== "REFERENCES" && rel.relation_type !== "REFERENCED_BY") continue;
    const missingTarget = !entityIds.has(rel.target_entity_id);
    const missingSource = !entityIds.has(rel.source_entity_id);
    if (!missingTarget && !missingSource) continue;
    const subject = rel.id;
    const id = issueId("ORPHAN_REFERENCE", subject);
    push(
      makeIssue({
        detector: "ORPHAN_REFERENCE",
        category: "structure",
        severity: "high",
        subjectId: subject,
        title: `Referência potencialmente órfã: ${rel.relation_type}`,
        description: `Relação \`${rel.id}\` aponta para entidade ausente no catálogo (${
          missingTarget ? `target=${rel.target_entity_id}` : `source=${rel.source_entity_id}`
        }).`,
        recommendation:
          "Confirmar se a coleção/entidade alvo existe no código/banco ou se a inferência de FK está incorreta.",
        potential_impacts: ["Integridade referencial frágil", "Impact analysis incompleto"],
        affected_entity_ids: [rel.source_entity_id, rel.target_entity_id].filter((x) =>
          entityIds.has(x)
        ),
        affected_field_ids: rel.discovered.reference_field_path
          ? fields
              .filter((f) => f.field_path === rel.discovered.reference_field_path)
              .map((f) => f.id)
          : [],
        confidence: 0.6,
        evidences: rel.discovered.evidences,
        evidence_status: "unverified",
        sample_caveat: "Inferência estrutural; não valida IDs concretos de documentos.",
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 7) Duplicidades de entidades (mesmo collection_path / name)
  const byPath = new Map<string, DaEntityDoc[]>();
  for (const ent of collectionEntities) {
    const key = `${ent.kind}::${ent.collection_path || ent.name}`;
    const list = byPath.get(key) || [];
    list.push(ent);
    byPath.set(key, list);
  }
  for (const [key, group] of byPath) {
    if (group.length < 2) continue;
    const subject = `dup__${key}`;
    const id = issueId("DUPLICATE_ENTITY", subject);
    push(
      makeIssue({
        detector: "DUPLICATE_ENTITY",
        category: "structure",
        severity: "high",
        subjectId: subject,
        title: `Entidades duplicadas: ${group[0].collection_path || group[0].name}`,
        description: `${group.length} entidades com a mesma chave estrutural \`${key}\`.`,
        recommendation: "Consolidar IDs estáveis e remover duplicatas do catálogo.",
        potential_impacts: ["Grafo e matriz inconsistentes", "Curadoria fragmentada"],
        affected_entity_ids: group.map((e) => e.id),
        confidence: 0.9,
        evidences: group.map((e) => ({
          kind: "manual" as const,
          detail: `entity=${e.id}`,
        })),
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 8) Campos sem documentação
  for (const field of fields) {
    if (isFieldDocumented(field)) continue;
    const id = issueId("UNDOCUMENTED_FIELD", field.id);
    push(
      makeIssue({
        detector: "UNDOCUMENTED_FIELD",
        category: "documentation",
        severity: "info",
        subjectId: field.id,
        title: `Campo sem documentação: ${field.field_path}`,
        description: `Sem nome amigável, descrição funcional ou validação manual em \`${field.collection_path}\`.`,
        recommendation: "Curadoria manual ou enriquecimento semântico com IA (sem enviar valores).",
        potential_impacts: ["Baixa cobertura do dicionário", "Agentes sem contexto"],
        affected_entity_ids: [field.entity_id],
        affected_field_ids: [field.id],
        confidence: 1,
        evidences: [{ kind: "manual", detail: "validation_status=unreviewed e sem descrição" }],
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 9) Inconsistência TS vs documentos (tipo declarado ≠ família observada)
  for (const field of fields) {
    const expected = mapTsToObservedFamily(field.discovered.declared_ts_type);
    const observed = dominantObservedType(field);
    if (!expected || !observed || observed === "null") continue;
    const obsFamily = observed.startsWith("number") ? "number" : observed;
    if (expected === obsFamily) continue;
    // array/map podem divergir em naming
    if (expected === "array" && observed === "array") continue;
    if (expected === "map" && observed === "map") continue;
    const id = issueId("TS_DOC_MISMATCH", field.id);
    push(
      makeIssue({
        detector: "TS_DOC_MISMATCH",
        category: "consistency",
        severity: "high",
        subjectId: field.id,
        title: `TS ≠ banco: ${field.field_path}`,
        description: `Declarado como \`${field.discovered.declared_ts_type}\` (família ${expected}), observado como \`${observed}\`.`,
        recommendation: "Alinhar interface TypeScript, regras e dados persistidos.",
        potential_impacts: ["Bugs de runtime", "Falsos positivos em scanners"],
        affected_entity_ids: [field.entity_id],
        affected_field_ids: [field.id],
        confidence: 0.8,
        evidences: [
          {
            kind: "typescript",
            detail: `declared=${field.discovered.declared_ts_type}; observed=${observed}`,
          },
        ],
        evidence_status: "observed_db",
        now,
        existing: existingById.get(id),
      })
    );
  }

  // 10) Inconsistências de nomenclatura (camelCase vs snake_case misturados na mesma coleção)
  const fieldsByCollection = new Map<string, DaFieldDoc[]>();
  for (const field of fields) {
    if (field.parent_field_id) continue;
    const list = fieldsByCollection.get(field.collection_path) || [];
    list.push(field);
    fieldsByCollection.set(field.collection_path, list);
  }
  for (const [colPath, group] of fieldsByCollection) {
    let snake = 0;
    let camel = 0;
    for (const f of group) {
      const name = f.field_path.split(".")[0];
      if (name.includes("_")) snake += 1;
      else if (/[a-z][A-Z]/.test(name)) camel += 1;
    }
    if (snake > 0 && camel > 0) {
      const subject = `nom__${colPath}`;
      const id = issueId("NOMENCLATURE_INCONSISTENCY", subject);
      push(
        makeIssue({
          detector: "NOMENCLATURE_INCONSISTENCY",
          category: "naming",
          severity: "low",
          subjectId: subject,
          title: `Nomenclatura mista em ${colPath}`,
          description: `A coleção mistura snake_case (${snake}) e camelCase (${camel}) em campos de topo.`,
          recommendation: "Padronizar convenção de nomes na coleção (preferencialmente snake_case no Firestore).",
          potential_impacts: ["DX inconsistente", "Dificulta busca e governança"],
          affected_entity_ids: [...new Set(group.map((f) => f.entity_id))],
          affected_field_ids: group.map((f) => f.id).slice(0, 30),
          confidence: 0.75,
          evidences: [
            { kind: "typescript", detail: `snake=${snake}; camel=${camel}; collection=${colPath}` },
          ],
          now,
          existing: existingById.get(id),
        })
      );
    }
  }

  // 11) Dependências circulares (DFS em da_dependencies)
  {
    const adj = new Map<string, string[]>();
    for (const d of deps) {
      const list = adj.get(d.origin_id) || [];
      list.push(d.target_id);
      adj.set(d.origin_id, list);
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[][] = [];

    const dfs = (node: string, stack: string[]) => {
      if (visiting.has(node)) {
        const idx = stack.indexOf(node);
        if (idx >= 0) cycles.push(stack.slice(idx).concat(node));
        return;
      }
      if (visited.has(node)) return;
      visiting.add(node);
      stack.push(node);
      for (const next of adj.get(node) || []) dfs(next, stack);
      stack.pop();
      visiting.delete(node);
      visited.add(node);
    };

    for (const node of adj.keys()) dfs(node, []);

    const seenCycleKeys = new Set<string>();
    for (const cycle of cycles.slice(0, 20)) {
      const key = [...new Set(cycle)].sort().join("|");
      if (seenCycleKeys.has(key)) continue;
      seenCycleKeys.add(key);
      const subject = `cycle__${key.slice(0, 80)}`;
      const id = issueId("CIRCULAR_DEPENDENCY", subject);
      push(
        makeIssue({
          detector: "CIRCULAR_DEPENDENCY",
          category: "lineage",
          severity: "medium",
          subjectId: subject,
          title: "Dependência circular detectada",
          description: `Ciclo: ${cycle.join(" → ")}`,
          recommendation: "Revisar cadeia de linhagem; ciclos podem indicar modelagem incorreta ou edges espúrias.",
          potential_impacts: ["Análise de impacto infinita/instável", "Deploy acoplado"],
          affected_entity_ids: [...new Set(cycle)].filter((x) => entityIds.has(x)),
          confidence: 0.7,
          evidences: [{ kind: "manual", detail: `cycle=${cycle.join(">")}` }],
          now,
          existing: existingById.get(id),
        })
      );
    }
  }

  // 12) Ausência de chave de isolamento organizacional
  if (config.tenantIsolationRule.enabled) {
    const candidates = new Set(
      config.tenantIsolationRule.tenantFieldCandidates.map((c) => normalizeToken(c))
    );
    const exempt = new Set(
      config.tenantIsolationRule.globalExemptCollections.map((c) => normalizeToken(c))
    );
    for (const ent of collectionEntities) {
      const root = normalizeToken(collectionRoot(ent.collection_path || ent.name));
      if (exempt.has(root)) continue;
      const entFields = fields.filter((f) => f.entity_id === ent.id && !f.parent_field_id);
      if (entFields.length === 0 && !ent.discovered.observed_in_db && !ent.discovered.declared_in_code) {
        continue;
      }
      const hasTenant = entFields.some((f) => candidates.has(leafName(f.field_path)));
      if (hasTenant) continue;
      const id = issueId("MISSING_TENANT_ISOLATION", ent.id);
      push(
        makeIssue({
          detector: "MISSING_TENANT_ISOLATION",
          category: "isolation",
          severity: "high",
          subjectId: ent.id,
          title: `Sem chave de isolamento: ${ent.collection_path || ent.name}`,
          description: `Coleção/subcoleção sem nenhum dos campos candidatos (${config.tenantIsolationRule.tenantFieldCandidates.join(
            ", "
          )}).`,
          recommendation:
            "Avaliar se a coleção deve ser global (isentar) ou receber campo de isolamento multi-organização.",
          potential_impacts: [
            "Vazamento cross-tenant em queries",
            "Rules de segurança incompletas",
          ],
          affected_entity_ids: [ent.id],
          confidence: 0.75,
          evidences: [
            {
              kind: "firestore_rules",
              detail: `collection=${ent.collection_path}; candidates=${config.tenantIsolationRule.tenantFieldCandidates.join(",")}`,
            },
          ],
          now,
          existing: existingById.get(id),
        })
      );
    }
  }

  // 13) Risco de exposição de dados sensíveis
  for (const field of fields) {
    if (!matchesSensitive(config, field.field_path)) continue;
    const intentional = isIntentionalDenorm(config, field.collection_path, field.field_path);
    const sensClass = field.manual.sensitivity_class;
    const alreadyClassified =
      sensClass === "personal_pii" || sensClass === "restricted_secret";
    if (alreadyClassified && !intentional) {
      // ainda alerta se não houver nota de governança
    }
    const id = issueId("SENSITIVE_EXPOSURE_RISK", field.id);
    push(
      makeIssue({
        detector: "SENSITIVE_EXPOSURE_RISK",
        category: "security",
        severity: intentional ? "info" : "high",
        subjectId: field.id,
        title: `Campo potencialmente sensível: ${field.field_path}`,
        description: intentional
          ? `Campo sensível marcado como desnormalização intencional (${field.collection_path}).`
          : `O nome \`${field.field_path}\` corresponde a padrões de PII/segredo. Garantir que valores nunca entrem no catálogo/IA.`,
        recommendation: intentional
          ? "Manter classificação de sensibilidade e justificar a desnormalização na curadoria."
          : "Classificar sensibilidade, restringir reads nas rules e nunca enviar valores ao Vertex.",
        potential_impacts: [
          "Exposição de PII em exports/prompts",
          "Violação de privacidade multi-organização",
        ],
        affected_entity_ids: [field.entity_id],
        affected_field_ids: [field.id],
        confidence: 0.7,
        evidences: [
          {
            kind: "manual",
            detail: `pattern_match; intentional_denorm=${intentional}; sensitivity=${sensClass || "unset"}`,
          },
        ],
        intentional_denormalization: intentional,
        now,
        existing: existingById.get(id),
      })
    );
  }

  return issues;
}

export function listDiagnosticDetectors(): DiagnosticDetectorCode[] {
  return [...ALL_DETECTORS];
}

export function summarizeDiagnostics(issues: DaIssueDoc[]): {
  total: number;
  by_severity: Record<DiagnosticSeverity, number>;
  by_detector: Record<string, number>;
  open: number;
} {
  const by_severity: Record<DiagnosticSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  const by_detector: Record<string, number> = {};
  let open = 0;
  for (const issue of issues) {
    by_severity[issue.severity] += 1;
    by_detector[issue.detector_code] = (by_detector[issue.detector_code] || 0) + 1;
    if (issue.manual.validation_status !== "validated") open += 1;
  }
  return { total: issues.length, by_severity, by_detector, open };
}
