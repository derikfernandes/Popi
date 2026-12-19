import type { Express } from "express";
import { Type } from "@google/genai";
import { buildDiagnosticsPrompt } from "../src/constants/intelligencePromptGuide.js";
import {
  DIAGNOSTIC_CATEGORIES,
  MAX_DIAGNOSTIC_SECRETARIAS,
} from "../src/constants/intelligencePerspectives.js";
import type {
  DiagnosticCategory,
  DiagnosticContext,
  DiagnosticContextEvidence,
  DiagnosticContextNode,
  DiagnosticContextPopi,
  DiagnosticSeverity,
  DiagnosticSignal,
  EvidenceItem,
  KgDiagnosticDoc,
} from "../src/types/intelligence.js";
import {
  buildDeterministicFirestoreId,
  buildScopeKey,
  clampConfidence,
  coerceEntityType,
  confidenceToLevel,
  normalizePlainText,
} from "../src/utils/entityNormalization.js";
import { OrgMixError, requireSingleOrganizacaoId } from "./orgGuard.js";
import { MARCADOR_CATALOGO, blocoDoCatalogo, resolverContextoCatalogo } from "./catalogoIA.js";
import { parseModelJson } from "./parseModelJson.js";
import { intelligenceJsonConfig } from "./vertexJsonConfig.js";

export interface DiagnosticsRouteDeps {
  generateContentWithFallback: (
    params: { model: string; contents: any; config?: any },
    maxRetries?: number
  ) => Promise<{ text: string; modelUsed?: string }>;
}

const VALID_DIAGNOSTIC_CATEGORIES = new Set<DiagnosticCategory>(DIAGNOSTIC_CATEGORIES);

export { MAX_DIAGNOSTIC_SECRETARIAS };
const MAX_DIAGNOSTICS_PER_RUN = 25;
const MAX_CONTEXT_POPIS = 80;
const MAX_CONTEXT_NODES = 250;
const MAX_CONTEXT_EVIDENCES = 250;
const MAX_CONTEXT_SIGNALS = 60;

export function coerceDiagnosticCategory(raw: unknown): DiagnosticCategory {
  const norm = normalizePlainText(String(raw || "")).replace(/\s+/g, "_");
  if (VALID_DIAGNOSTIC_CATEGORIES.has(norm as DiagnosticCategory)) {
    return norm as DiagnosticCategory;
  }
  if (norm.includes("impacto") || norm.includes("alteraca")) return "impacto_alteracao";
  if (norm.includes("duplic") || norm.includes("redund")) return "duplicidade";
  if (norm.includes("contrad") || norm.includes("conflit")) return "contradicao";
  if (norm.includes("depend")) return "dependencia_excessiva";
  if (norm.includes("concentra") || norm.includes("responsab")) return "concentracao_responsabilidade";
  if (norm.includes("gargalo") || norm.includes("atraso")) return "gargalo_recorrente";
  if (norm.includes("control")) return "ausencia_controle";
  if (norm.includes("risco")) return "risco_compartilhado";
  if (norm.includes("integrac") || norm.includes("api") || norm.includes("sistem")) {
    return "oportunidade_integracao";
  }
  if (norm.includes("padroniz")) return "oportunidade_padronizacao";
  if (norm.includes("lacuna")) return "lacuna_documental";
  return "oportunidade_automacao";
}

const diagnosticsSchema = {
  type: Type.OBJECT,
  properties: {
    diagnostics: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description: `Uma das categorias: ${DIAGNOSTIC_CATEGORIES.join(", ")}.`,
          },
          title: { type: Type.STRING, description: "Título curto e objetivo do achado." },
          description: { type: Type.STRING, description: "O que foi observado, em linguagem clara." },
          justification: {
            type: Type.STRING,
            description: "Por que este achado se sustenta nas evidências citadas.",
          },
          severity: { type: Type.STRING, description: "'alta', 'media' ou 'baixa'." },
          origin_kind: {
            type: Type.STRING,
            description: "'documented' se decorre diretamente dos POPIs; 'inferred' se é dedução da IA.",
          },
          probable_impacts: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          limitations_note: {
            type: Type.STRING,
            description: "Limites do que a documentação permite afirmar; string vazia se não houver.",
          },
          signal_refs: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Referências 'S*' dos indícios que originaram o achado (pode ser vazio).",
          },
          node_refs: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Referências 'N*' das entidades envolvidas.",
          },
          supporting_popi_refs: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Referências 'P*' (ou 'THIS_POPI') dos procedimentos que fundamentam o achado.",
          },
          evidence_refs: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Referências 'V*' das evidências do contexto que sustentam o achado.",
          },
          confidence: { type: Type.NUMBER, description: "Confiança entre 0.0 e 1.0." },
        },
        required: [
          "category",
          "title",
          "description",
          "justification",
          "severity",
          "origin_kind",
          "probable_impacts",
          "recommendations",
          "limitations_note",
          "signal_refs",
          "node_refs",
          "supporting_popi_refs",
          "evidence_refs",
          "confidence",
        ],
      },
    },
  },
  required: ["diagnostics"],
};

function str(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function strList(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => str(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function refList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map((v) => str(v, 40)).filter(Boolean)));
}

/** Valida e normaliza o contexto recebido do cliente, descartando itens malformados. */
export function validateDiagnosticContext(raw: unknown): DiagnosticContext | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, any>;

  const popis: DiagnosticContextPopi[] = [];
  for (const p of Array.isArray(input.popis) ? input.popis.slice(0, MAX_CONTEXT_POPIS) : []) {
    const ref = str(p?.ref, 20);
    const popiId = str(p?.popi_id, 128);
    const secretariaId = str(p?.secretaria_id, 128);
    if (!ref || !popiId || !secretariaId) continue;
    const orgId = str(p?.organizacao_id, 128) || undefined;
    popis.push({
      ref,
      popi_id: popiId,
      report_number: str(p?.report_number, 160),
      title: str(p?.title, 240),
      secretaria_id: secretariaId,
      secretaria_name: str(p?.secretaria_name, 200),
      department: str(p?.department, 200),
      summary_digest: str(p?.summary_digest, 480),
      ...(orgId ? { organizacao_id: orgId } : {}),
    });
  }
  const popiRefs = new Set(popis.map((p) => p.ref));

  const nodes: DiagnosticContextNode[] = [];
  for (const n of Array.isArray(input.nodes) ? input.nodes.slice(0, MAX_CONTEXT_NODES) : []) {
    const ref = str(n?.ref, 20);
    const key = str(n?.key, 160);
    if (!ref || !key) continue;
    nodes.push({
      ref,
      key,
      name: str(n?.name, 200) || key,
      entity_type: coerceEntityType(n?.entity_type),
      popi_refs: refList(n?.popi_refs).filter((r) => popiRefs.has(r)),
      degree: Number.isFinite(Number(n?.degree)) ? Number(n.degree) : 0,
      aliases: strList(n?.aliases, 4, 160),
    });
  }

  const evidences: DiagnosticContextEvidence[] = [];
  for (const e of Array.isArray(input.evidences) ? input.evidences.slice(0, MAX_CONTEXT_EVIDENCES) : []) {
    const ref = str(e?.ref, 20);
    const popiRef = str(e?.popi_ref, 20);
    const snippet = str(e?.snippet, 280);
    if (!ref || !popiRefs.has(popiRef) || !snippet) continue;
    evidences.push({
      ref,
      popi_ref: popiRef,
      source_field: str(e?.source_field, 100) || "Procedimento",
      snippet,
    });
  }
  const evidenceRefs = new Set(evidences.map((e) => e.ref));
  const nodeRefs = new Set(nodes.map((n) => n.ref));

  const signals: DiagnosticSignal[] = [];
  for (const s of Array.isArray(input.signals) ? input.signals.slice(0, MAX_CONTEXT_SIGNALS) : []) {
    const ref = str(s?.ref, 20);
    if (!ref) continue;
    const signalPopiRefs = refList(s?.popi_refs).filter((r) => popiRefs.has(r));
    if (signalPopiRefs.length === 0) continue;
    signals.push({
      ref,
      category: coerceDiagnosticCategory(s?.category),
      kind: str(s?.kind, 60),
      summary: str(s?.summary, 560),
      basis: s?.basis === "documented" ? "documented" : "inferred",
      node_refs: refList(s?.node_refs).filter((r) => nodeRefs.has(r)),
      popi_refs: signalPopiRefs,
      evidence_refs: refList(s?.evidence_refs).filter((r) => evidenceRefs.has(r)),
      score: Number.isFinite(Number(s?.score)) ? Number(s.score) : 0,
    });
  }

  if (popis.length === 0) return null;

  const focusRef = str(input.focus_popi_ref, 20);
  const coverage = input.coverage && typeof input.coverage === "object" ? input.coverage : {};
  const topOrg = str(input.organizacao_id, 128) || undefined;
  return {
    ...(topOrg ? { organizacao_id: topOrg } : {}),
    focus_popi_ref: focusRef && popiRefs.has(focusRef) ? focusRef : null,
    popis,
    nodes,
    evidences,
    signals,
    coverage: {
      analyzed_popis: Number(coverage.analyzed_popis) || 0,
      eligible_popis: Number(coverage.eligible_popis) || 0,
      entities: Number(coverage.entities) || 0,
      connections: Number(coverage.connections) || 0,
    },
  };
}

/** Versão compacta do contexto enviada ao modelo (sem identificadores internos). */
export function serializeContextForModel(context: DiagnosticContext): string {
  return JSON.stringify(
    {
      focus_popi_ref: context.focus_popi_ref,
      coverage: context.coverage,
      popis: context.popis.map((p) => ({
        ref: p.ref,
        numero: p.report_number,
        titulo: p.title,
        secretaria: p.secretaria_name,
        departamento: p.department,
        resumo: p.summary_digest,
      })),
      nodes: context.nodes.map((n) => ({
        ref: n.ref,
        nome: n.name,
        tipo: n.entity_type,
        procedimentos: n.popi_refs,
        conexoes: n.degree,
        outros_nomes: n.aliases,
      })),
      evidences: context.evidences.map((e) => ({
        ref: e.ref,
        procedimento: e.popi_ref,
        campo: e.source_field,
        trecho: e.snippet,
      })),
      signals: context.signals.map((s) => ({
        ref: s.ref,
        categoria: s.category,
        basis: s.basis,
        resumo: s.summary,
        entidades: s.node_refs,
        procedimentos: s.popi_refs,
        evidencias: s.evidence_refs,
      })),
    },
    null,
    1
  );
}

export interface SanitizedDiagnostics {
  diagnostics: KgDiagnosticDoc[];
  dropped: Record<string, number>;
}

function coerceSeverity(raw: unknown): DiagnosticSeverity {
  const norm = normalizePlainText(String(raw || ""));
  if (norm.startsWith("alt")) return "alta";
  if (norm.startsWith("baix")) return "baixa";
  return "media";
}

/**
 * Converte a resposta da IA em documentos `kg_diagnostics`, resolvendo apenas referências
 * existentes no contexto fechado. Evidências, procedimentos e entidades jamais vêm do texto livre do modelo.
 */
export function sanitizeDiagnosticsOutput(
  context: DiagnosticContext,
  rawParsed: unknown,
  nowIso: string,
  organizacaoId: string
): SanitizedDiagnostics {
  const dropped: Record<string, number> = {};
  const drop = (reason: string) => {
    dropped[reason] = (dropped[reason] || 0) + 1;
  };

  const popiByRef = new Map(context.popis.map((p) => [p.ref, p]));
  const nodeByRef = new Map(context.nodes.map((n) => [n.ref, n]));
  const evidenceByRef = new Map(context.evidences.map((e) => [e.ref, e]));
  const signalByRef = new Map(context.signals.map((s) => [s.ref, s]));
  const focusPopi = context.focus_popi_ref ? popiByRef.get(context.focus_popi_ref) : undefined;

  const resolvePopi = (ref: string) => {
    if (ref === "THIS_POPI" || ref.toLowerCase() === "this_popi") return focusPopi;
    return popiByRef.get(ref);
  };

  const rawItems =
    rawParsed && typeof rawParsed === "object" && Array.isArray((rawParsed as any).diagnostics)
      ? ((rawParsed as any).diagnostics as any[])
      : [];

  const byId = new Map<string, KgDiagnosticDoc>();

  for (const item of rawItems.slice(0, MAX_DIAGNOSTICS_PER_RUN * 2)) {
    const title = str(item?.title, 180);
    const description = str(item?.description, 600);
    if (!title || !description) {
      drop("sem_titulo_ou_descricao");
      continue;
    }

    const signalRefs = refList(item?.signal_refs).filter((r) => signalByRef.has(r));
    const citedSignals = signalRefs.map((r) => signalByRef.get(r)!);

    let evidenceItems = refList(item?.evidence_refs)
      .map((r) => evidenceByRef.get(r))
      .filter((e): e is DiagnosticContextEvidence => Boolean(e));
    if (evidenceItems.length === 0) {
      const fromSignals = citedSignals
        .flatMap((s) => s.evidence_refs)
        .map((r) => evidenceByRef.get(r))
        .filter((e): e is DiagnosticContextEvidence => Boolean(e));
      evidenceItems = Array.from(new Map(fromSignals.map((e) => [e.ref, e])).values()).slice(0, 5);
    }
    if (evidenceItems.length === 0) {
      drop("sem_evidencia_real");
      continue;
    }

    const popiSet = new Map<string, DiagnosticContextPopi>();
    for (const ref of refList(item?.supporting_popi_refs)) {
      const popi = resolvePopi(ref);
      if (popi) popiSet.set(popi.popi_id, popi);
    }
    for (const ev of evidenceItems) {
      const popi = popiByRef.get(ev.popi_ref);
      if (popi) popiSet.set(popi.popi_id, popi);
    }
    if (popiSet.size === 0) {
      drop("sem_procedimento");
      continue;
    }

    const sourcePopiIds = Array.from(popiSet.keys()).sort();
    const { secretariaIds, scopeKey } = buildScopeKey(
      Array.from(popiSet.values()).map((p) => p.secretaria_id)
    );
    if (secretariaIds.length === 0) {
      drop("sem_secretaria");
      continue;
    }
    if (secretariaIds.length > MAX_DIAGNOSTIC_SECRETARIAS) {
      drop("secretarias_demais");
      continue;
    }

    let nodeKeys = refList(item?.node_refs)
      .map((r) => nodeByRef.get(r))
      .filter((n): n is DiagnosticContextNode => Boolean(n))
      .map((n) => n.key);
    if (nodeKeys.length === 0) {
      nodeKeys = citedSignals
        .flatMap((s) => s.node_refs)
        .map((r) => nodeByRef.get(r)?.key)
        .filter((k): k is string => Boolean(k))
        .slice(0, 6);
    }
    nodeKeys = Array.from(new Set(nodeKeys)).sort();

    const category = coerceDiagnosticCategory(item?.category);
    const confidence = clampConfidence(item?.confidence, 0.7);
    const documentedByModel = normalizePlainText(String(item?.origin_kind || "")).includes("document");
    const originKind =
      documentedByModel && citedSignals.length > 0 && citedSignals.every((s) => s.basis === "documented")
        ? ("documented" as const)
        : ("inferred" as const);

    const limitations =
      str(item?.limitations_note, 320) ||
      (originKind === "inferred"
        ? "Achado inferido pela IA a partir do que está documentado nos procedimentos; confirme com a área responsável antes de agir."
        : "");

    const evidences: EvidenceItem[] = evidenceItems.map((ev) => {
      const popi = popiByRef.get(ev.popi_ref)!;
      return {
        popi_id: popi.popi_id,
        popi_report_number: popi.report_number,
        popi_title: popi.title,
        secretaria_id: popi.secretaria_id,
        secretaria_name: popi.secretaria_name,
        source_field: ev.source_field,
        snippet: ev.snippet,
      };
    });

    const signature = [
      organizacaoId,
      category,
      sourcePopiIds.join("_"),
      nodeKeys.length > 0 ? nodeKeys.join("_") : normalizePlainText(title).slice(0, 48),
    ].join("__");
    const id = buildDeterministicFirestoreId("diag", signature);

    const doc: KgDiagnosticDoc = {
      id,
      category,
      title,
      description,
      justification: str(item?.justification, 600),
      probable_impacts: strList(item?.probable_impacts, 5, 280),
      recommendations: strList(item?.recommendations, 5, 280),
      limitations_note: limitations || null,
      related_entity_keys: nodeKeys,
      source_popi_ids: sourcePopiIds,
      secretaria_ids: secretariaIds,
      organizacao_id: organizacaoId,
      scope_key: scopeKey,
      evidences,
      confidence,
      confidence_level: confidenceToLevel(confidence),
      analyzed_at: nowIso,
      severity: coerceSeverity(item?.severity),
      origin_kind: originKind,
      generated_by: "diagnostics",
      focus_popi_id: focusPopi?.popi_id ?? null,
    };

    const existing = byId.get(id);
    if (existing) {
      drop("duplicado");
      if (existing.confidence >= doc.confidence) continue;
    }
    byId.set(id, doc);
  }

  const diagnostics = Array.from(byId.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, MAX_DIAGNOSTICS_PER_RUN);
  return { diagnostics, dropped };
}

export function registerDiagnosticsRoute(app: Express, deps: DiagnosticsRouteDeps): void {
  app.post("/api/intelligence/diagnostics", async (req, res) => {
    try {
      const { context: rawContext, customPrompt } = req.body ?? {};
      const context = validateDiagnosticContext(rawContext);
      if (!context) {
        return res.status(400).json({
          error: "Contexto de diagnóstico inválido: informe ao menos um procedimento analisado.",
        });
      }

      let organizacaoId: string;
      try {
        const fromPopis = context.popis.map((p) => ({
          organizacao_id: p.organizacao_id || context.organizacao_id,
        }));
        organizacaoId = requireSingleOrganizacaoId(
          [{ organizacao_id: context.organizacao_id }, ...fromPopis],
          "procedimentos do diagnóstico"
        );
      } catch (err) {
        if (err instanceof OrgMixError) {
          return res.status(err.status).json({ error: err.message });
        }
        throw err;
      }

      const nowIso = new Date().toISOString();
      if (context.signals.length === 0) {
        return res.json({
          diagnostics: [],
          dropped: {},
          model_used: null,
          note: "Nenhum indício estrutural foi encontrado nos procedimentos analisados.",
        });
      }

      let blocoCatalogo = "";
      try {
        blocoCatalogo = blocoDoCatalogo(
          resolverContextoCatalogo(req.body?.catalogo, "diagnostico", [{ organizacao_id: organizacaoId }]),
          "diagnostico"
        );
      } catch (err) {
        if (err instanceof OrgMixError) {
          return res.status(err.status).json({ error: err.message });
        }
        throw err;
      }

      const serialized = serializeContextForModel(context);
      const basePrompt =
        typeof customPrompt === "string" && customPrompt.includes("{{diagnostic_context}}")
          ? customPrompt.split("{{diagnostic_context}}").join(serialized)
          : buildDiagnosticsPrompt(serialized);
      const prompt =
        typeof customPrompt === "string" && customPrompt.includes(MARCADOR_CATALOGO)
          ? basePrompt.split(MARCADOR_CATALOGO).join(blocoCatalogo)
          : blocoCatalogo
            ? `${basePrompt}\n\n${blocoCatalogo}`
            : basePrompt;

      const response = await deps.generateContentWithFallback({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: intelligenceJsonConfig(diagnosticsSchema),
      });

      let parsed: unknown = {};
      try {
        parsed = parseModelJson(response.text || "{}").value;
      } catch {
        return res.status(502).json({
          error: "A IA devolveu uma resposta fora do formato esperado. Tente gerar o diagnóstico novamente.",
        });
      }

      const sanitized = sanitizeDiagnosticsOutput(context, parsed, nowIso, organizacaoId);
      return res.json({
        diagnostics: sanitized.diagnostics,
        dropped: sanitized.dropped,
        model_used: process.env.VERTEX_MODEL?.trim() || "vertex-gemini",
      });
    } catch (error: any) {
      console.error("Erro em /api/intelligence/diagnostics:", error);
      return res.status(500).json({
        error: error?.message || "Erro ao gerar o diagnóstico organizacional com IA.",
      });
    }
  });
}
