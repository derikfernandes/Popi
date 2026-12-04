/**
 * Camada 3 — montagem de digest sanitizado e validação anti-alucinação da IA.
 * Zero valores de negócio / PII / secrets no payload.
 */
import type { ProjectArchitectureConfig } from "../ports/config.port.js";
import type { DaEntityDoc, DaFieldDoc, SensitivityClass } from "../model/metadata.types.js";
import { isFieldDocumented } from "../discovery/coverageCalculator.js";
import type {
  SanitizedArchitectureDigest,
  SemanticEquivalenceSuggestion,
  SemanticFieldSuggestion,
  SemanticGlossarySuggestion,
  SemanticSuggestionsResult,
} from "../ports/semanticAi.port.js";

const SENSITIVITY_VALUES = new Set<SensitivityClass>([
  "public",
  "internal",
  "personal_pii",
  "restricted_secret",
]);

const FORBIDDEN_VALUE_KEYS = [
  "value",
  "values",
  "sample",
  "samples",
  "email",
  "password",
  "token",
  "secret",
  "private_key",
  "content",
  "markdown",
  "final_markdown",
];

export function assertNoForbiddenPayload(payload: unknown, path = "root"): void {
  if (payload == null) return;
  if (typeof payload === "string") {
    // Heurística leve: bloquear PEM / bearer-like
    if (/BEGIN (RSA )?PRIVATE KEY/.test(payload) || /ya29\.[A-Za-z0-9_-]+/.test(payload)) {
      throw new Error(`Payload contém possível segredo em ${path}`);
    }
    return;
  }
  if (Array.isArray(payload)) {
    payload.forEach((item, i) => assertNoForbiddenPayload(item, `${path}[${i}]`));
    return;
  }
  if (typeof payload === "object") {
    for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
      const key = k.toLowerCase();
      if (FORBIDDEN_VALUE_KEYS.includes(key)) {
        throw new Error(`Chave proibida no digest sanitizado: ${path}.${k}`);
      }
      assertNoForbiddenPayload(v, `${path}.${k}`);
    }
  }
}

function normalizeLeaf(fieldPath: string): string {
  return (fieldPath.replace(/\[\]/g, "").split(".").pop() || fieldPath).toLowerCase();
}

function stem(name: string): string {
  return name
    .toLowerCase()
    .replace(/_(id|ids|name|nome|email|url|at|by)$/g, "")
    .replace(/(s|es)$/g, "");
}

export function buildSanitizedArchitectureDigest(params: {
  config: ProjectArchitectureConfig;
  entities: DaEntityDoc[];
  fields: DaFieldDoc[];
  maxFields?: number;
}): SanitizedArchitectureDigest {
  const maxFields = params.maxFields ?? 80;
  const sensitivePatterns = params.config.sensitiveFieldPatterns.map((p) => p.toLowerCase());

  const undocumented = params.fields.filter((f) => !isFieldDocumented(f));
  const prioritized = [
    ...undocumented,
    ...params.fields.filter((f) => isFieldDocumented(f)),
  ].slice(0, maxFields);

  const fieldIds = new Set(prioritized.map((f) => f.id));

  const byStem = new Map<string, DaFieldDoc[]>();
  for (const f of prioritized) {
    const s = stem(normalizeLeaf(f.field_path));
    if (s.length < 4) continue;
    const list = byStem.get(s) || [];
    list.push(f);
    byStem.set(s, list);
  }

  const synonym_candidates: SanitizedArchitectureDigest["synonym_candidates"] = [];
  for (const [s, group] of byStem) {
    const leaves = new Set(group.map((g) => normalizeLeaf(g.field_path)));
    if (leaves.size < 2) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        synonym_candidates.push({
          left_field_id: group[i].id,
          right_field_id: group[j].id,
          reason: `stem:${s}`,
        });
        if (synonym_candidates.length >= 40) break;
      }
      if (synonym_candidates.length >= 40) break;
    }
    if (synonym_candidates.length >= 40) break;
  }

  const entityIds = new Set(prioritized.map((f) => f.entity_id));
  const entities = params.entities
    .filter((e) => entityIds.has(e.id) || e.kind === "domain" || e.kind === "collection")
    .slice(0, 60)
    .map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.name,
      collection_path: e.collection_path,
      domain_id: e.domain_id,
    }));

  const digest: SanitizedArchitectureDigest = {
    project_slug: params.config.projectSlug,
    schema_version: "1.0.0",
    entities,
    fields: prioritized.map((f) => ({
      id: f.id,
      collection_path: f.collection_path,
      field_path: f.field_path,
      declared_ts_type: f.discovered.declared_ts_type,
      observed_db_types: Object.keys(f.discovered.observed_db_types || {}),
      structural_kind: f.structural_kind,
      has_manual_description: !!(
        f.manual.friendly_name ||
        f.manual.functional_description
      ),
      sensitivity_hint_from_name: sensitivePatterns.some((p) =>
        normalizeLeaf(f.field_path).includes(p)
      ),
    })),
    synonym_candidates,
    undocumented_field_ids: undocumented.filter((f) => fieldIds.has(f.id)).map((f) => f.id),
    max_batch_size: maxFields,
  };

  assertNoForbiddenPayload(digest);
  return digest;
}

function clampConfidence(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function asString(v: unknown, max = 500): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t) return undefined;
  // rejeitar se parecer valor de negócio longo / markdown de POP
  if (t.length > max) return t.slice(0, max);
  if (/^-----BEGIN/.test(t)) return undefined;
  return t;
}

/**
 * Valida e filtra a resposta bruta da IA contra o digest (anti-alucinação).
 * Descarta field_ids desconhecidos e chaves proibidas.
 */
export function validateSemanticSuggestions(
  raw: unknown,
  digest: SanitizedArchitectureDigest
): SemanticSuggestionsResult {
  const knownFields = new Set(digest.fields.map((f) => f.id));
  const notes: string[] = [];
  let rejected_count = 0;

  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  const field_suggestions: SemanticFieldSuggestion[] = [];
  const rawFields = Array.isArray(obj.field_suggestions) ? obj.field_suggestions : [];
  for (const item of rawFields) {
    if (!item || typeof item !== "object") {
      rejected_count += 1;
      continue;
    }
    const row = item as Record<string, unknown>;
    const field_id = asString(row.field_id, 120);
    if (!field_id || !knownFields.has(field_id)) {
      rejected_count += 1;
      notes.push(`field_suggestion rejeitada: id desconhecido (${field_id || "?"})`);
      continue;
    }
    // bloquear se a IA tentou ecoar "valores"
    if ("example_value" in row || "sample_value" in row || "value" in row) {
      rejected_count += 1;
      notes.push(`field_suggestion rejeitada: tentou incluir valor (${field_id})`);
      continue;
    }
    const sensitivity_hint = asString(row.sensitivity_hint, 40) as SensitivityClass | undefined;
    if (sensitivity_hint && !SENSITIVITY_VALUES.has(sensitivity_hint)) {
      rejected_count += 1;
      continue;
    }
    field_suggestions.push({
      field_id,
      friendly_name: asString(row.friendly_name, 80),
      functional_description: asString(row.functional_description, 400),
      business_domain: asString(row.business_domain, 80),
      sensitivity_hint,
      confidence: clampConfidence(row.confidence),
    });
  }

  const glossary_suggestions: SemanticGlossarySuggestion[] = [];
  const rawGlossary = Array.isArray(obj.glossary_suggestions) ? obj.glossary_suggestions : [];
  for (const item of rawGlossary) {
    if (!item || typeof item !== "object") {
      rejected_count += 1;
      continue;
    }
    const row = item as Record<string, unknown>;
    const term = asString(row.term, 80);
    const definition = asString(row.definition, 400);
    if (!term || !definition) {
      rejected_count += 1;
      continue;
    }
    glossary_suggestions.push({
      term,
      definition,
      aliases: Array.isArray(row.aliases)
        ? row.aliases
            .map((a) => asString(a, 60))
            .filter((a): a is string => !!a)
            .slice(0, 5)
        : undefined,
      confidence: clampConfidence(row.confidence),
    });
  }

  const equivalence_suggestions: SemanticEquivalenceSuggestion[] = [];
  const rawEq = Array.isArray(obj.equivalence_suggestions) ? obj.equivalence_suggestions : [];
  for (const item of rawEq) {
    if (!item || typeof item !== "object") {
      rejected_count += 1;
      continue;
    }
    const row = item as Record<string, unknown>;
    const left = asString(row.left_field_id, 120);
    const right = asString(row.right_field_id, 120);
    const relation = asString(row.relation, 40);
    if (!left || !right || !knownFields.has(left) || !knownFields.has(right)) {
      rejected_count += 1;
      continue;
    }
    if (
      relation !== "POTENTIAL_SEMANTIC_EQUIVALENT" &&
      relation !== "POTENTIAL_DUPLICATE"
    ) {
      rejected_count += 1;
      continue;
    }
    equivalence_suggestions.push({
      left_field_id: left,
      right_field_id: right,
      relation,
      rationale: asString(row.rationale, 300) || "Sem justificativa",
      confidence: clampConfidence(row.confidence),
    });
  }

  return {
    field_suggestions,
    glossary_suggestions,
    equivalence_suggestions,
    model_used: asString(obj.model_used, 80) || null,
    rejected_count,
    notes,
  };
}

/** Prompt default (também registrado em defaultPrompts como da-semantic-enrichment). */
export const DEFAULT_DA_SEMANTIC_ENRICHMENT_PROMPT = `Você é um arquiteto de dados. Receberá um DIGEST SANITIZADO da arquitetura (apenas IDs, paths e tipos — SEM valores, PII ou segredos).

DIGEST:
{{architecture_digest}}

TAREFA:
1. Sugerir nomes amigáveis e descrições funcionais curtas para campos sem documentação.
2. Sugerir domínio de negócio e sensitivity_hint quando o nome do campo indicar (public|internal|personal_pii|restricted_secret).
3. Sugerir termos de glossário relevantes.
4. Avaliar synonym_candidates e propor equivalências POTENTIAL_SEMANTIC_EQUIVALENT ou POTENTIAL_DUPLICATE.

REGRAS OBRIGATÓRIAS:
- NÃO invente field_id que não esteja no digest.
- NÃO peça, invente ou repita valores de documentos.
- NÃO inclua e-mails, tokens, chaves ou conteúdo de negócio.
- Responda APENAS JSON válido com as chaves: field_suggestions, glossary_suggestions, equivalence_suggestions.
- Cada item em field_suggestions: field_id, friendly_name?, functional_description?, business_domain?, sensitivity_hint?, confidence (0-1).
- glossary_suggestions: term, definition, aliases?, confidence.
- equivalence_suggestions: left_field_id, right_field_id, relation, rationale, confidence.
`;

export function applyFieldSuggestionsToCatalog(
  fields: DaFieldDoc[],
  suggestions: SemanticFieldSuggestion[],
  suggestedAt: string
): DaFieldDoc[] {
  const byId = new Map(suggestions.map((s) => [s.field_id, s]));
  return fields.map((field) => {
    const s = byId.get(field.id);
    if (!s) return field;
    // Nunca sobrescreve `manual`; só preenche/atualiza `ai_suggested`
    return {
      ...field,
      ai_suggested: {
        friendly_name: s.friendly_name,
        functional_description: s.functional_description,
        business_domain: s.business_domain,
        sensitivity_hint: s.sensitivity_hint,
        confidence: s.confidence,
        suggested_at: suggestedAt,
      },
    };
  });
}
