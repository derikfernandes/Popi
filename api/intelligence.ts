import type { Express } from "express";
import { Type } from "@google/genai";
import { buildExtractPopiPrompt } from "../src/constants/intelligencePromptGuide.js";
import {
  KNOWLEDGE_ENTITY_TYPES,
  KNOWLEDGE_RELATION_TYPES,
  type EvidenceItem,
  type ExtractedPopiEntity,
  type ExtractedPopiRelation,
  type ImprovementSignal,
  type KgCrossRelationDoc,
  type KgDiagnosticDoc,
  type KgEntityResolutionDoc,
  type KnowledgeEntityType,
  type PopiIntelligenceDoc,
} from "../src/types/intelligence.js";
import { coerceDiagnosticCategory, registerDiagnosticsRoute } from "./intelligenceDiagnostics.js";
import { OrgMixError, requireSingleOrganizacaoId, withOrganizacaoId } from "./orgGuard.js";
import { MARCADOR_CATALOGO, aplicarCatalogoAoPrompt, blocoDoCatalogo, resolverContextoCatalogo } from "./catalogoIA.js";
import { decidirReuso, type ContextoCatalogoIA } from "../src/utils/catalogoContexto.js";
import {
  buildDeterministicFirestoreId,
  buildNormalizedEntityKey,
  buildScopeKey,
  clampConfidence,
  coerceEntityType,
  coerceRelationType,
  confidenceToLevel,
  normalizePlainText,
  shortDeterministicHash,
  toFirestoreSafeSlug,
} from "../src/utils/entityNormalization.js";

export interface VertexIntelligenceDeps {
  generateContentWithFallback: (
    params: { model: string; contents: any; config?: any },
    maxRetries?: number
  ) => Promise<{ text: string; modelUsed?: string }>;
  getVertexAccessToken: () => Promise<string>;
  renderPrompt: (template: string, values: Record<string, any>) => string;
}

const extractPopiSchema = {
  type: Type.OBJECT,
  properties: {
    summary_digest: {
      type: Type.STRING,
      description:
        "Resumo técnico objetivo (3 a 5 frases) descrevendo objetivo, gatilho, sistemas, setores participantes, saídas e principais riscos/gargalos do procedimento.",
    },
    entities: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          local_id: {
            type: Type.STRING,
            description: "Identificador curto único neste procedimento, ex: e1, e2, e3.",
          },
          name: {
            type: Type.STRING,
            description: "Nome claro e institucional da entidade sem abreviações obscuras.",
          },
          entity_type: {
            type: Type.STRING,
            description: `Uma das categorias: ${KNOWLEDGE_ENTITY_TYPES.filter((t) => t !== "procedimento").join(", ")}.`,
          },
          subtype: {
            type: Type.STRING,
            description: "Para entrada_saida use 'entrada' ou 'saida'; caso contrário string vazia.",
          },
          description: {
            type: Type.STRING,
            description: "Papel ou significado desta entidade dentro deste procedimento.",
          },
          confidence: {
            type: Type.NUMBER,
            description: "Nível de confiança entre 0.0 e 1.0.",
          },
          catalogo_id: {
            type: Type.STRING,
            description:
              "Só quando o prompt trouxer um catálogo: id da entidade do catálogo (mesmo tipo) que esta entidade reaproveita. Vazio se for nova.",
          },
          nome_no_texto: {
            type: Type.STRING,
            description: "Quando reaproveitar o catálogo: como a entidade aparece escrita no procedimento.",
          },
          em_duvida: {
            type: Type.BOOLEAN,
            description: "True se houver dúvida real de que seja a mesma entidade de um item do catálogo.",
          },
          candidato_id: {
            type: Type.STRING,
            description: "Quando em_duvida for true: id do item do catálogo que parece ser a mesma entidade.",
          },
          source_field: {
            type: Type.STRING,
            description: "Seção ou pergunta de origem (ex: 'Q11 - Sistemas', 'Q10 - Etapa 2', 'POP AS-IS §3').",
          },
          evidence_snippet: {
            type: Type.STRING,
            description: "Trecho fiel e conciso (até 240 caracteres) retirado do procedimento que comprova a entidade.",
          },
        },
        required: [
          "local_id",
          "name",
          "entity_type",
          "subtype",
          "description",
          "confidence",
          "source_field",
          "evidence_snippet",
        ],
      },
    },
    relations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          source_ref: {
            type: Type.STRING,
            description: "Use 'THIS_POPI' para o próprio procedimento ou o local_id de uma entidade extraída.",
          },
          target_ref: {
            type: Type.STRING,
            description: "Use 'THIS_POPI' para o próprio procedimento ou o local_id de uma entidade extraída.",
          },
          relation_type: {
            type: Type.STRING,
            description: `Tipo semântico: ${KNOWLEDGE_RELATION_TYPES.join(", ")}.`,
          },
          origin_kind: {
            type: Type.STRING,
            description: "'documented' se explícito no texto/formulário; 'inferred' se deduzido semanticamente pela IA.",
          },
          description: {
            type: Type.STRING,
            description: "Descrição concisa da relação operacional.",
          },
          justification: {
            type: Type.STRING,
            description: "Explicação objetiva do motivo pelo qual esta conexão existe.",
          },
          confidence: {
            type: Type.NUMBER,
            description: "Confiança entre 0.0 e 1.0.",
          },
          source_field: {
            type: Type.STRING,
            description: "Campo ou seção do POPI que fundamenta a relação.",
          },
          evidence_snippet: {
            type: Type.STRING,
            description: "Trecho literal ou factual do POPI usado como evidência.",
          },
        },
        required: [
          "source_ref",
          "target_ref",
          "relation_type",
          "origin_kind",
          "description",
          "justification",
          "confidence",
          "source_field",
          "evidence_snippet",
        ],
      },
    },
    improvement_signals: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          category: { type: Type.STRING },
          description: { type: Type.STRING },
          snippet: { type: Type.STRING },
        },
        required: ["title", "category", "description", "snippet"],
      },
    },
  },
  required: ["summary_digest", "entities", "relations", "improvement_signals"],
};

const resolveAndLinkSchema = {
  type: Type.OBJECT,
  properties: {
    entity_resolutions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          canonical_name: {
            type: Type.STRING,
            description: "Nome institucional padronizado para a entidade unificada.",
          },
          entity_type: {
            type: Type.STRING,
            description: "Categoria canônica comum aos membros equivalentes.",
          },
          member_keys: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Lista com 2 ou mais normalized_key do catálogo que representam a mesma entidade real.",
          },
          justification: {
            type: Type.STRING,
            description: "Justificativa técnica da equivalência semântica.",
          },
          confidence: {
            type: Type.NUMBER,
            description: "Confiança entre 0.0 e 1.0.",
          },
          needs_human_review: {
            type: Type.BOOLEAN,
            description: "true quando houver ambiguidade organizacional que recomende validação humana.",
          },
        },
        required: [
          "canonical_name",
          "entity_type",
          "member_keys",
          "justification",
          "confidence",
          "needs_human_review",
        ],
      },
    },
    cross_relations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          source_key: {
            type: Type.STRING,
            description: "Chave canônica (normalized_key) da entidade ou procedimento de origem presente no catálogo.",
          },
          target_key: {
            type: Type.STRING,
            description: "Chave canônica (normalized_key) da entidade ou procedimento de destino presente no catálogo.",
          },
          relation_type: {
            type: Type.STRING,
            description: `Um dos tipos: ${KNOWLEDGE_RELATION_TYPES.join(", ")}.`,
          },
          origin_kind: {
            type: Type.STRING,
            description: "'documented' se explicitamente declarado nos procedimentos; 'inferred' se inferido transversalmente pela IA.",
          },
          description: { type: Type.STRING },
          justification: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
          evidences: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                popi_id: { type: Type.STRING },
                source_field: { type: Type.STRING },
                snippet: { type: Type.STRING },
              },
              required: ["popi_id", "source_field", "snippet"],
            },
          },
        },
        required: [
          "source_key",
          "target_key",
          "relation_type",
          "origin_kind",
          "description",
          "justification",
          "confidence",
          "evidences",
        ],
      },
    },
    diagnostics: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          justification: { type: Type.STRING },
          probable_impacts: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          recommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          limitations_note: { type: Type.STRING },
          related_entity_keys: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          supporting_popi_ids: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          confidence: { type: Type.NUMBER },
        },
        required: [
          "category",
          "title",
          "description",
          "justification",
          "probable_impacts",
          "recommendations",
          "limitations_note",
          "related_entity_keys",
          "supporting_popi_ids",
          "confidence",
        ],
      },
    },
  },
  required: ["entity_resolutions", "cross_relations", "diagnostics"],
};

export function buildDefaultExtractPopiPrompt(popiContext: string): string {
  return buildExtractPopiPrompt(popiContext);
}

export function buildDefaultResolveAndLinkPrompt(catalogAndDigests: string): string {
  return `Você é um especialista sênior em arquitetura organizacional e inteligência sistêmica de processos públicos.

Abaixo estão os resumos estruturados e o catálogo de entidades extraídas de múltiplos Procedimentos Operacionais Padrão (POPIs) da organização.

CATÁLOGO E RESUMOS DOS PROCEDIMENTOS ANALISADOS:
${catalogAndDigests}

SUA TAREFA EM TRÊS ETAPAS:
1. RESOLUÇÃO DE ENTIDADES EQUIVALENTES ('entity_resolutions'):
   - Identifique pares ou grupos de chaves ('member_keys') da MESMA categoria funcional que representam a mesma entidade real com nomes diferentes (ex.: "Departamento Financeiro", "Setor Financeiro" e "Área de Finanças"; ou "Prontuário SAMS" e "Sistema E-SAMS").
   - NÃO agrupe documentos genéricos vagos (ex.: duas "Planilhas de Controle" de assuntos completamente distintos) a menos que os resumos comprovem ser o mesmo artefato compartilhado.
   - Marque 'needs_human_review: true' quando a equivalência for provável mas tiver algum grau de ambiguidade institucional.

2. RELACIONAMENTOS TRANSVERSAIS ('cross_relations'):
   - Identifique conexões semânticas e operacionais ENTRE procedimentos diferentes (nós 'ent_procedimento_...') ou entre entidades de procedimentos distintos:
     DEPENDE_DE, ANTECEDE, COMPARTILHA_DADOS_COM, IMPACTA, POSSIVEL_REDUNDANCIA, POSSIVEL_CONTRADICAO, FISCALIZA, CONTROLA, REGULAMENTA, RELACIONADO_A.
   - Use 'documented' somente quando um procedimento mencionar explicitamente o outro fluxo/entrega; caso seja uma dedução sistêmica pelo cruzamento das entradas, saídas, sistemas ou responsabilidades, use 'inferred'.
   - Toda relação transversal DEVE citar em 'evidences' pelo menos os 'popi_id's reais envolvidos com trechos verídicos dos resumos fornecidos.

3. OPORTUNIDADES E DIAGNÓSTICOS TRANSVERSAIS ('diagnostics'):
   - Aponte oportunidades reais de integração entre sistemas, padronização, automação, riscos compartilhados, possíveis duplicidades ou contradições observadas no cruzamento dos procedimentos analisados.
   - Sinalize limitações da inferência em 'limitations_note' quando faltar detalhe documental.

Retorne estritamente o JSON solicitado pelo schema.`;
}

/**
 * Vetorização determinística local (128 dimensões L2-normalizadas sobre tokens e trigramas)
 * usada como fallback imediato caso o endpoint de embeddings do Vertex AI não esteja ativo.
 */
export function computeDeterministicEmbedding(text: string, dims = 128): number[] {
  const vec = new Float64Array(dims);
  const norm = normalizePlainText(text);
  const tokens = norm.split(/\s+/).filter((t) => t.length >= 3);

  for (const tok of tokens) {
    const h = parseInt(shortDeterministicHash(tok).slice(0, 6), 36) || 1;
    const idx = h % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 1.5;

    if (tok.length >= 4) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3);
        const th = parseInt(shortDeterministicHash(tri).slice(0, 6), 36) || 1;
        vec[th % dims] += ((th & 1) === 0 ? 0.35 : -0.35);
      }
    }
  }

  let sumSq = 0;
  for (let i = 0; i < dims; i++) sumSq += vec[i] * vec[i];
  const mag = Math.sqrt(sumSq) || 1;
  return Array.from(vec, (v) => Math.round((v / mag) * 10000) / 10000);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

async function computeEmbeddingsWithFallback(
  texts: string[],
  getVertexAccessToken: () => Promise<string>
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const projectId = (process.env.VERTEX_PROJECT_ID || "crias-mvp").trim();
  const location = (process.env.VERTEX_LOCATION || "us-central1").trim();

  try {
    const token = await getVertexAccessToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const url = `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/publishers/google/models/text-multilingual-embedding-002:predict`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          instances: texts.map((t) => ({ content: t.slice(0, 3000) })),
        }),
        signal: controller.signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          predictions?: Array<{ embeddings?: { values?: number[] } }>;
        };
        const vectors = data.predictions?.map((p) => p.embeddings?.values || []);
        if (vectors && vectors.length === texts.length && vectors.every((v) => v.length > 0)) {
          return vectors;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fallback determinístico local silencioso
  }

  return texts.map((t) => computeDeterministicEmbedding(t));
}

function buildPopiExtractionContext(popi: any, inputs: any, document: any): string {
  const lines: string[] = [
    `ID Interno: ${popi.id}`,
    `Número Oficial: ${popi.report_number || "Não informado"}`,
    `Título do Procedimento: ${popi.title || inputs?.routine_name || "Sem título"}`,
    `Secretaria: ${popi.secretaria_name || "Não informada"}`,
    `Departamento / Setor: ${popi.department || "Não informado"}`,
    `Divisão: ${popi.division || "Não informada"}`,
    `Categoria da Rotina: ${popi.routine_category || "Não classificada"}`,
    `Categorias de Melhoria: ${(popi.improvement_categories || []).join(", ") || "Nenhuma"}`,
  ];

  if (inputs && typeof inputs === "object") {
    lines.push(
      "\n--- QUESTIONÁRIO ESTRUTURADO (17 PERGUNTAS) ---",
      `Q2 Cargo/Função responsável: ${inputs.role_or_position || "Não informado"}`,
      `Q3 Nome da rotina: ${inputs.routine_name || popi.title || "Não informado"}`,
      `Q4 Objetivo: ${inputs.routine_goal || "Não informado"}`,
      `Q5 Tipo de atendimento: ${inputs.routine_type || ""} ${inputs.routine_type_detail || ""}`.trim(),
      `Q6 Gatilho de início: ${inputs.start_trigger || "Não informado"}`,
      `Q7 Frequência: ${inputs.frequency || ""} ${inputs.frequency_detail || ""}`.trim(),
      `Q8 Participantes: ${
        Array.isArray(inputs.participants) && inputs.participants.length > 0
          ? JSON.stringify(inputs.participants)
          : inputs.participants_free || "Não informado"
      }`,
      `Q9 Legislação / Norma orientadora: ${inputs.norma_orientadora || "Não informado"}`,
      `Q10 Passo a passo: ${
        Array.isArray(inputs.passo_a_passo) && inputs.passo_a_passo.length > 0
          ? JSON.stringify(inputs.passo_a_passo)
          : inputs.passo_a_passo_free || "Não informado"
      }`,
      `Q11 Sistemas, planilhas e documentos: ${inputs.sistemas_documentos_utilizados || "Não informado"}`,
      `Q12 Informações/documentos indispensáveis (entradas): ${inputs.informacoes_indispensaveis || "Não informado"}`,
      `Q13 Tempo médio: ${inputs.tempo_medio || "Não informado"}`,
      `Q14 Gargalos e dificuldades: ${inputs.gargalos_dificuldades || "Não informado"}`,
      `Q15 Melhorias e automações sugeridas: ${inputs.melhorias_automacoes_sugeridas || "Não informado"}`,
      `Q16 Metas e indicadores: ${
        Array.isArray(inputs.metas_indicadores) && inputs.metas_indicadores.length > 0
          ? JSON.stringify(inputs.metas_indicadores)
          : inputs.metas_indicadores_free || "Não informado"
      }`,
      `Q17 Comprovantes gerados e armazenamento (saídas): ${inputs.comprovantes_gerados_armazenamento || "Não informado"}`
    );
  }

  const fullMarkdown = String(
    document?.final_markdown ||
      [document?.pop_markdown, document?.intelligent_report_markdown]
        .filter(Boolean)
        .join("\n\n") ||
      ""
  ).trim();

  if (fullMarkdown) {
    lines.push(
      "\n--- DOCUMENTO POPI GERADO / EDITADO (TRECHO PRINCIPAL) ---",
      fullMarkdown.slice(0, 28000)
    );
  }

  return lines.join("\n");
}

export function sanitizeExtractedPopiResult(
  popi: any,
  rawParsed: any,
  catalogo: ContextoCatalogoIA | null = null
): {
  summary_digest: string;
  entities: ExtractedPopiEntity[];
  relations: ExtractedPopiRelation[];
  improvement_signals: ImprovementSignal[];
} {
  const procKey = buildNormalizedEntityKey("procedimento", popi.title || popi.id, popi.id);
  const rawEntities = Array.isArray(rawParsed?.entities) ? rawParsed.entities : [];
  const rawRelations = Array.isArray(rawParsed?.relations) ? rawParsed.relations : [];
  const rawSignals = Array.isArray(rawParsed?.improvement_signals)
    ? rawParsed.improvement_signals
    : [];

  const byNormKey = new Map<string, ExtractedPopiEntity>();
  const refLookup = new Map<string, string>();
  refLookup.set("THIS_POPI", procKey);
  refLookup.set("this_popi", procKey);
  refLookup.set(procKey, procKey);
  refLookup.set(String(popi.id), procKey);
  if (popi.title) {
    refLookup.set(normalizePlainText(popi.title), procKey);
  }

  let idxCounter = 1;
  for (const item of rawEntities) {
    const name = String(item?.name || "").trim();
    if (!name || name.length < 2) continue;
    if (/^n[aã]o\s+informad[oa]$/i.test(name) || /^nenhum[a]?$/i.test(name)) continue;

    const entityType = coerceEntityType(item?.entity_type);
    if (entityType === "procedimento") {
      if (item?.local_id) refLookup.set(String(item.local_id).trim(), procKey);
      refLookup.set(normalizePlainText(name), procKey);
      continue;
    }

    const localId = String(item?.local_id || `e${idxCounter++}`).trim();
    let nomeFinal = name;
    let catalogoExtra: Pick<ExtractedPopiEntity, "catalogo_ref" | "nome_no_texto" | "possivel_duplicata_de"> = {};
    if (catalogo) {
      const decisao = decidirReuso(
        {
          name,
          entity_type: entityType,
          catalogo_id: typeof item?.catalogo_id === "string" ? item.catalogo_id.trim() : null,
          em_duvida: item?.em_duvida === true,
          candidato_id: typeof item?.candidato_id === "string" ? item.candidato_id.trim() : null,
        },
        catalogo.itens,
        catalogo.rejeitadas
      );
      if (decisao.acao === "rejeitada") continue;
      if (decisao.acao === "reutilizar") {
        nomeFinal = decisao.item.nome;
        catalogoExtra = { catalogo_ref: { tipo: decisao.item.tipo, id: decisao.item.id } };
        if (normalizePlainText(name) !== normalizePlainText(nomeFinal)) catalogoExtra.nome_no_texto = name.slice(0, 180);
      } else if (decisao.acao === "duvida") {
        catalogoExtra = { possivel_duplicata_de: decisao.duplicata };
      }
    }

    const normKey = buildNormalizedEntityKey(entityType, nomeFinal);
    const subtype =
      entityType === "entrada_saida"
        ? normalizePlainText(String(item?.subtype || "")).includes("saida")
          ? ("saida" as const)
          : ("entrada" as const)
        : null;

    const snippet = String(item?.evidence_snippet || item?.description || name)
      .trim()
      .slice(0, 320);

    const evidence: EvidenceItem = {
      popi_id: String(popi.id),
      popi_report_number: String(popi.report_number || ""),
      popi_title: String(popi.title || ""),
      secretaria_id: String(popi.secretaria_id || ""),
      secretaria_name: String(popi.secretaria_name || ""),
      source_field: String(item?.source_field || "Procedimento").trim().slice(0, 120),
      snippet,
    };

    const existing = byNormKey.get(normKey);
    if (!existing) {
      byNormKey.set(normKey, {
        local_id: toFirestoreSafeSlug(localId, 32),
        normalized_key: normKey,
        name: nomeFinal.slice(0, 180),
        entity_type: entityType,
        subtype,
        description: String(item?.description || "").trim().slice(0, 400),
        confidence: clampConfidence(item?.confidence, 0.82),
        evidences: [evidence],
        ...catalogoExtra,
      });
    } else {
      existing.confidence = Math.max(
        existing.confidence,
        clampConfidence(item?.confidence, 0.82)
      );
      existing.evidences.push(evidence);
    }

    refLookup.set(localId, normKey);
    refLookup.set(toFirestoreSafeSlug(localId, 32), normKey);
    refLookup.set(normKey, normKey);
    refLookup.set(normalizePlainText(name), normKey);
    refLookup.set(normalizePlainText(nomeFinal), normKey);
  }

  const resolveLocalRef = (ref: unknown): string | null => {
    const raw = String(ref || "").trim();
    if (!raw) return null;
    const direct =
      refLookup.get(raw) ||
      refLookup.get(toFirestoreSafeSlug(raw, 32)) ||
      refLookup.get(normalizePlainText(raw));
    if (direct) return direct;
    return null;
  };

  const validRelations: ExtractedPopiRelation[] = [];
  const seenRel = new Set<string>();
  let relCounter = 1;

  for (const rel of rawRelations) {
    const srcKey = resolveLocalRef(rel?.source_ref);
    const tgtKey = resolveLocalRef(rel?.target_ref);
    if (!srcKey || !tgtKey || srcKey === tgtKey) continue;

    const relType = coerceRelationType(rel?.relation_type);
    const sig = `${srcKey}__${relType}__${tgtKey}`;
    if (seenRel.has(sig)) continue;
    seenRel.add(sig);

    const originRaw = normalizePlainText(String(rel?.origin_kind || ""));
    const originKind =
      originRaw === "documented" || originRaw.includes("document")
        ? ("documented" as const)
        : ("inferred" as const);

    const snippet = String(rel?.evidence_snippet || rel?.description || "")
      .trim()
      .slice(0, 320);

    validRelations.push({
      local_id: `r${relCounter++}`,
      source_key: srcKey,
      target_key: tgtKey,
      relation_type: relType,
      origin_kind: originKind,
      description: String(rel?.description || "").trim().slice(0, 320),
      justification: String(rel?.justification || "").trim().slice(0, 420),
      confidence: clampConfidence(rel?.confidence, originKind === "documented" ? 0.9 : 0.72),
      evidences: snippet
        ? [
            {
              popi_id: String(popi.id),
              popi_report_number: String(popi.report_number || ""),
              popi_title: String(popi.title || ""),
              secretaria_id: String(popi.secretaria_id || ""),
              secretaria_name: String(popi.secretaria_name || ""),
              source_field: String(rel?.source_field || "Procedimento").trim().slice(0, 120),
              snippet,
            },
          ]
        : [],
    });
  }

  const signals: ImprovementSignal[] = [];
  let sigIdx = 1;
  for (const sig of rawSignals) {
    const title = String(sig?.title || "").trim();
    const description = String(sig?.description || "").trim();
    if (!title && !description) continue;
    signals.push({
      id: `sig_${sigIdx++}`,
      title: (title || description).slice(0, 160),
      category: String(sig?.category || "Melhoria Operacional").trim().slice(0, 80),
      description: description.slice(0, 320),
      snippet: String(sig?.snippet || description).trim().slice(0, 260),
    });
  }

  const fallbackDigest = `${popi.title} (${popi.secretaria_name}${popi.department ? ` / ${popi.department}` : ""}).`;

  return {
    summary_digest: String(rawParsed?.summary_digest || fallbackDigest).trim().slice(0, 1200),
    entities: Array.from(byNormKey.values()),
    relations: validRelations,
    improvement_signals: signals,
  };
}

interface CandidateBatch {
  popiIds: string[];
}

/**
 * Seleciona lotes enxutos de procedimentos candidatos para análise transversal usando
 * bloqueio por entidades compartilhadas + similaridade cosseno sobre embeddings dos digests,
 * evitando enviar dezenas de procedimentos indiscriminadamente numa única janela.
 */
function buildTransversalCandidateBatches(
  extractions: PopiIntelligenceDoc[],
  vectors: number[][]
): CandidateBatch[] {
  if (extractions.length <= 10) {
    return [{ popiIds: extractions.map((e) => e.popi_id) }];
  }

  const scoredPairs: Array<{ i: number; j: number; score: number }> = [];
  const entitySets = extractions.map(
    (e) => new Set((e.entities || []).map((ent) => ent.normalized_key))
  );

  for (let i = 0; i < extractions.length; i++) {
    for (let j = i + 1; j < extractions.length; j++) {
      let shared = 0;
      for (const k of entitySets[i]) {
        if (entitySets[j].has(k)) shared++;
      }
      const sim = cosineSimilarity(vectors[i] || [], vectors[j] || []);
      const sameSec =
        extractions[i].secretaria_id === extractions[j].secretaria_id ? 0.12 : 0;
      const score = shared * 0.45 + Math.max(0, sim) * 0.45 + sameSec;
      if (shared > 0 || sim >= 0.22) {
        scoredPairs.push({ i, j, score });
      }
    }
  }

  scoredPairs.sort((a, b) => b.score - a.score);

  const batches: CandidateBatch[] = [];
  const coveredPairs = new Set<string>();
  const MAX_BATCH_SIZE = 10;
  const MAX_BATCHES = 3;

  for (const pair of scoredPairs) {
    if (batches.length >= MAX_BATCHES) break;
    const pairKey = `${pair.i}:${pair.j}`;
    if (coveredPairs.has(pairKey)) continue;

    const cluster = new Set<number>([pair.i, pair.j]);
    for (const candidate of scoredPairs) {
      if (cluster.size >= MAX_BATCH_SIZE) break;
      if (cluster.has(candidate.i) || cluster.has(candidate.j)) {
        cluster.add(candidate.i);
        cluster.add(candidate.j);
      }
    }

    const indices = Array.from(cluster);
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const lo = Math.min(indices[a], indices[b]);
        const hi = Math.max(indices[a], indices[b]);
        coveredPairs.add(`${lo}:${hi}`);
      }
    }

    batches.push({
      popiIds: indices.map((idx) => extractions[idx].popi_id),
    });
  }

  if (batches.length === 0) {
    batches.push({ popiIds: extractions.slice(0, MAX_BATCH_SIZE).map((e) => e.popi_id) });
  }

  return batches;
}

export function registerIntelligenceRoutes(
  app: Express,
  deps: VertexIntelligenceDeps
): void {
  registerDiagnosticsRoute(app, { generateContentWithFallback: deps.generateContentWithFallback });

  // 1. Extrai entidades e relacionamentos de UM procedimento real
  app.post("/api/intelligence/extract-popi", async (req, res) => {
    try {
      const { popi, inputs, document, customPrompt } = req.body ?? {};
      if (!popi || typeof popi.id !== "string" || !popi.id.trim()) {
        return res.status(400).json({
          error: "Metadados válidos do procedimento (popi.id) são obrigatórios.",
        });
      }

      let catalogo: ContextoCatalogoIA | null;
      try {
        catalogo = resolverContextoCatalogo(req.body?.catalogo, "analise", [
          { organizacao_id: popi.organizacao_id },
        ]);
      } catch (err) {
        if (err instanceof OrgMixError) {
          return res.status(err.status).json({ error: err.message });
        }
        throw err;
      }
      const blocoCatalogo = blocoDoCatalogo(catalogo, "analise");

      const popiContext = buildPopiExtractionContext(popi, inputs, document);
      const activePrompt =
        typeof customPrompt === "string" && customPrompt.trim()
          ? (() => {
              const renderizado = deps.renderPrompt(customPrompt, {
                popi_context: popiContext,
                catalogo_organizacao: blocoCatalogo,
              });
              return customPrompt.includes(MARCADOR_CATALOGO) || !blocoCatalogo
                ? renderizado
                : `${renderizado}\n\n${blocoCatalogo}`;
            })()
          : aplicarCatalogoAoPrompt(buildDefaultExtractPopiPrompt(popiContext), blocoCatalogo);

      const response = await deps.generateContentWithFallback({
        model: "gemini-3.5-flash",
        contents: activePrompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: extractPopiSchema,
          temperature: 0.1,
        },
      });

      const parsed = JSON.parse(response.text || "{}");
      const sanitized = sanitizeExtractedPopiResult(popi, parsed, catalogo);
      const [embedding] = await computeEmbeddingsWithFallback(
        [sanitized.summary_digest],
        deps.getVertexAccessToken
      );

      return res.json({
        ...sanitized,
        embedding,
        model_used: process.env.VERTEX_MODEL?.trim() || "vertex-gemini",
      });
    } catch (error: any) {
      console.error("Erro em /api/intelligence/extract-popi:", error);
      return res.status(500).json({
        error: error?.message || "Erro ao extrair conhecimento do procedimento com IA.",
      });
    }
  });

  // 2. Resolve entidades equivalentes e identifica relações transversais entre procedimentos
  app.post("/api/intelligence/resolve-and-link", async (req, res) => {
    try {
      const { extractions, customPrompt } = req.body ?? {};
      if (!Array.isArray(extractions) || extractions.length < 2) {
        return res.json({
          entity_resolutions: [],
          cross_relations: [],
          diagnostics: [],
        });
      }

      const validExtractions = (extractions as PopiIntelligenceDoc[]).filter(
        (e) => e && typeof e.popi_id === "string" && typeof e.secretaria_id === "string"
      );
      if (validExtractions.length < 2) {
        return res.json({
          entity_resolutions: [],
          cross_relations: [],
          diagnostics: [],
        });
      }

      let organizacaoId: string;
      try {
        organizacaoId = requireSingleOrganizacaoId(validExtractions, "extrações");
      } catch (err) {
        if (err instanceof OrgMixError) {
          return res.status(err.status).json({ error: err.message });
        }
        throw err;
      }

      const extByPopiId = new Map<string, PopiIntelligenceDoc>();
      for (const ext of validExtractions) {
        extByPopiId.set(ext.popi_id, ext);
      }

      const vectors = await Promise.all(
        validExtractions.map(async (e) => {
          if (Array.isArray(e.embedding) && e.embedding.length > 0) {
            return e.embedding;
          }
          return computeDeterministicEmbedding(e.summary_digest || e.popi_title);
        })
      );

      const batches = buildTransversalCandidateBatches(validExtractions, vectors);
      const nowIso = new Date().toISOString();

      const resolutionMap = new Map<string, KgEntityResolutionDoc>();
      const crossRelMap = new Map<string, KgCrossRelationDoc>();
      const diagnosticMap = new Map<string, KgDiagnosticDoc>();

      for (const batch of batches) {
        const batchExtractions = batch.popiIds
          .map((id) => extByPopiId.get(id))
          .filter((e): e is PopiIntelligenceDoc => Boolean(e));

        if (batchExtractions.length < 2) continue;

        // Mapa de entidades válidas neste lote -> metadados e POPIs onde aparecem
        const catalogMeta = new Map<
          string,
          {
            key: string;
            name: string;
            entity_type: KnowledgeEntityType;
            popiIds: Set<string>;
          }
        >();

        const registerCatalogEntry = (
          key: string,
          name: string,
          entityType: KnowledgeEntityType,
          popiId: string
        ) => {
          const existing = catalogMeta.get(key);
          if (!existing) {
            catalogMeta.set(key, {
              key,
              name,
              entity_type: entityType,
              popiIds: new Set([popiId]),
            });
          } else {
            existing.popiIds.add(popiId);
          }
        };

        const compactDigests = batchExtractions.map((ext) => {
          const procKey = buildNormalizedEntityKey(
            "procedimento",
            ext.popi_title,
            ext.popi_id
          );
          registerCatalogEntry(procKey, ext.popi_title, "procedimento", ext.popi_id);

          const sectorLabel =
            ext.department?.trim() || `Secretaria de ${ext.secretaria_name}`;
          const secKey = buildNormalizedEntityKey("setor", sectorLabel);
          registerCatalogEntry(secKey, sectorLabel, "setor", ext.popi_id);

          for (const ent of ext.entities || []) {
            registerCatalogEntry(
              ent.normalized_key,
              ent.name,
              ent.entity_type,
              ext.popi_id
            );
          }

          return {
            popi_id: ext.popi_id,
            procedure_node_key: procKey,
            report_number: ext.report_number,
            title: ext.popi_title,
            secretaria: ext.secretaria_name,
            department: ext.department || "Geral",
            summary_digest: ext.summary_digest,
            entities: (ext.entities || []).slice(0, 35).map((e) => ({
              key: e.normalized_key,
              name: e.name,
              type: e.entity_type,
            })),
          };
        });

        const catalogContext = JSON.stringify(compactDigests, null, 2);
        const activePrompt =
          typeof customPrompt === "string" && customPrompt.trim()
            ? deps.renderPrompt(customPrompt, { catalog_and_digests: catalogContext })
            : buildDefaultResolveAndLinkPrompt(catalogContext);

        const response = await deps.generateContentWithFallback({
          model: "gemini-3.5-flash",
          contents: activePrompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: resolveAndLinkSchema,
            temperature: 0.1,
          },
        });

        const parsed = JSON.parse(response.text || "{}");

        // Sanitiza resoluções de equivalência garantindo escopo estrito de POPIs/Secretarias
        for (const rawRes of Array.isArray(parsed?.entity_resolutions)
          ? parsed.entity_resolutions
          : []) {
          const rawMembers: string[] = Array.isArray(rawRes?.member_keys)
            ? rawRes.member_keys.map((k: unknown) => String(k || "").trim())
            : [];
          const validMembers = Array.from(
            new Set(
              rawMembers.filter((k) => {
                const meta = catalogMeta.get(k);
                return Boolean(meta && meta.entity_type !== "procedimento");
              })
            )
          ).sort();

          if (validMembers.length < 2) continue;

          const entityType = coerceEntityType(
            rawRes?.entity_type || catalogMeta.get(validMembers[0])?.entity_type
          );
          if (entityType === "procedimento") continue;

          const canonicalName = String(rawRes?.canonical_name || "").trim();
          if (!canonicalName) continue;

          const canonicalKey = buildNormalizedEntityKey(entityType, canonicalName);
          const popiIdSet = new Set<string>();
          const aliases = new Set<string>();
          for (const mk of validMembers) {
            const meta = catalogMeta.get(mk);
            if (!meta) continue;
            aliases.add(meta.name);
            for (const pid of meta.popiIds) popiIdSet.add(pid);
          }

          const sourcePopiIds = Array.from(popiIdSet).sort();
          if (sourcePopiIds.length === 0) continue;

          const { secretariaIds, scopeKey } = buildScopeKey(
            sourcePopiIds.map((pid) => extByPopiId.get(pid)?.secretaria_id || "")
          );
          if (secretariaIds.length === 0) continue;

          const resId = buildDeterministicFirestoreId(
            "res",
            `${organizacaoId}__${canonicalKey}__${validMembers.join("_")}__${scopeKey}`
          );

          resolutionMap.set(
            resId,
            withOrganizacaoId(
              {
                id: resId,
                canonical_key: canonicalKey,
                canonical_name: canonicalName.slice(0, 180),
                entity_type: entityType,
                member_normalized_keys: validMembers,
                aliases: Array.from(aliases),
                justification: String(rawRes?.justification || "").trim().slice(0, 420),
                confidence: clampConfidence(rawRes?.confidence, 0.8),
                needs_human_review: Boolean(rawRes?.needs_human_review),
                source_popi_ids: sourcePopiIds,
                secretaria_ids: secretariaIds,
                scope_key: scopeKey,
                analyzed_at: nowIso,
              },
              organizacaoId
            )
          );
        }

        // Sanitiza relações transversais
        for (const rawRel of Array.isArray(parsed?.cross_relations)
          ? parsed.cross_relations
          : []) {
          const srcKey = String(rawRel?.source_key || "").trim();
          const tgtKey = String(rawRel?.target_key || "").trim();
          const srcMeta = catalogMeta.get(srcKey);
          const tgtMeta = catalogMeta.get(tgtKey);
          if (!srcMeta || !tgtMeta || srcKey === tgtKey) continue;

          const relType = coerceRelationType(rawRel?.relation_type);
          const rawEvidences = Array.isArray(rawRel?.evidences) ? rawRel.evidences : [];
          const validEvidences: EvidenceItem[] = [];
          const evidencePopiIds = new Set<string>();

          for (const ev of rawEvidences) {
            const pid = String(ev?.popi_id || "").trim();
            const ext = extByPopiId.get(pid);
            const snippet = String(ev?.snippet || "").trim();
            if (!ext || !snippet) continue;
            evidencePopiIds.add(pid);
            validEvidences.push({
              popi_id: ext.popi_id,
              popi_report_number: ext.report_number,
              popi_title: ext.popi_title,
              secretaria_id: ext.secretaria_id,
              secretaria_name: ext.secretaria_name,
              source_field: String(ev?.source_field || "Análise Transversal")
                .trim()
                .slice(0, 120),
              snippet: snippet.slice(0, 320),
            });
          }

          // Garante que todos os POPIs mínimos necessários das pontas constem em source_popi_ids
          for (const pid of srcMeta.popiIds) evidencePopiIds.add(pid);
          for (const pid of tgtMeta.popiIds) evidencePopiIds.add(pid);

          const sourcePopiIds = Array.from(evidencePopiIds).sort();
          if (sourcePopiIds.length < 2) continue;

          const { secretariaIds, scopeKey } = buildScopeKey(
            sourcePopiIds.map((pid) => extByPopiId.get(pid)?.secretaria_id || "")
          );
          if (secretariaIds.length === 0) continue;

          const originRaw = normalizePlainText(String(rawRel?.origin_kind || ""));
          const originKind =
            originRaw === "documented" ? ("documented" as const) : ("inferred" as const);
          const confidence = clampConfidence(rawRel?.confidence, 0.76);

          const relId = buildDeterministicFirestoreId(
            "xrel",
            `${organizacaoId}__${srcKey}__${relType}__${tgtKey}__${scopeKey}`
          );

          crossRelMap.set(
            relId,
            withOrganizacaoId(
              {
                id: relId,
                source_canonical_key: srcKey,
                source_name: srcMeta.name,
                source_type: srcMeta.entity_type,
                target_canonical_key: tgtKey,
                target_name: tgtMeta.name,
                target_type: tgtMeta.entity_type,
                relation_type: relType,
                origin_kind: originKind,
                description: String(rawRel?.description || "").trim().slice(0, 320),
                justification: String(rawRel?.justification || "").trim().slice(0, 480),
                source_popi_ids: sourcePopiIds,
                secretaria_ids: secretariaIds,
                scope_key: scopeKey,
                evidences: validEvidences,
                confidence,
                confidence_level: confidenceToLevel(confidence),
                analyzed_at: nowIso,
              },
              organizacaoId
            )
          );
        }

        // Sanitiza diagnósticos / oportunidades transversais
        for (const rawDiag of Array.isArray(parsed?.diagnostics)
          ? parsed.diagnostics
          : []) {
          const title = String(rawDiag?.title || "").trim();
          const description = String(rawDiag?.description || "").trim();
          if (!title || !description) continue;

          const supportingIds: string[] = Array.isArray(rawDiag?.supporting_popi_ids)
            ? rawDiag.supporting_popi_ids
                .map((id: unknown) => String(id || "").trim())
                .filter((id: string) => extByPopiId.has(id))
            : [];
          const uniquePopiIds = Array.from(new Set(supportingIds)).sort();
          if (uniquePopiIds.length === 0) continue;

          const { secretariaIds, scopeKey } = buildScopeKey(
            uniquePopiIds.map((pid) => extByPopiId.get(pid)?.secretaria_id || "")
          );
          if (secretariaIds.length === 0) continue;

          const category = coerceDiagnosticCategory(rawDiag?.category);
          const confidence = clampConfidence(rawDiag?.confidence, 0.75);
          const diagId = buildDeterministicFirestoreId(
            "diag",
            `${organizacaoId}__${category}__${title}__${scopeKey}`
          );

          const relatedKeys: string[] = Array.isArray(rawDiag?.related_entity_keys)
            ? rawDiag.related_entity_keys
                .map((k: unknown) => String(k || "").trim())
                .filter((k: string) => catalogMeta.has(k))
            : [];

          const evidences: EvidenceItem[] = uniquePopiIds.map((pid) => {
            const ext = extByPopiId.get(pid)!;
            return {
              popi_id: ext.popi_id,
              popi_report_number: ext.report_number,
              popi_title: ext.popi_title,
              secretaria_id: ext.secretaria_id,
              secretaria_name: ext.secretaria_name,
              source_field: "Resumo Estruturado do POPI",
              snippet: ext.summary_digest.slice(0, 260),
            };
          });

          diagnosticMap.set(diagId, {
            id: diagId,
            category,
            title: title.slice(0, 180),
            description: description.slice(0, 500),
            justification: String(rawDiag?.justification || "").trim().slice(0, 480),
            probable_impacts: Array.isArray(rawDiag?.probable_impacts)
              ? rawDiag.probable_impacts.map((s: unknown) => String(s || "").trim()).filter(Boolean).slice(0, 5)
              : [],
            recommendations: Array.isArray(rawDiag?.recommendations)
              ? rawDiag.recommendations.map((s: unknown) => String(s || "").trim()).filter(Boolean).slice(0, 5)
              : [],
            limitations_note: String(rawDiag?.limitations_note || "").trim().slice(0, 300) || null,
            related_entity_keys: relatedKeys,
            source_popi_ids: uniquePopiIds,
            secretaria_ids: secretariaIds,
            organizacao_id: organizacaoId,
            scope_key: scopeKey,
            evidences,
            confidence,
            confidence_level: confidenceToLevel(confidence),
            analyzed_at: nowIso,
            origin_kind: "inferred" as const,
            generated_by: "resolve_and_link" as const,
          });
        }
      }

      return res.json({
        entity_resolutions: Array.from(resolutionMap.values()),
        cross_relations: Array.from(crossRelMap.values()),
        diagnostics: Array.from(diagnosticMap.values()),
      });
    } catch (error: any) {
      console.error("Erro em /api/intelligence/resolve-and-link:", error);
      return res.status(500).json({
        error:
          error?.message ||
          "Erro ao consolidar entidades equivalentes e relações transversais.",
      });
    }
  });
}
