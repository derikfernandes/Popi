/**
 * Adaptador Vertex AI para enriquecimento semântico do catálogo.
 * Recebe apenas digest sanitizado; valida saída antes de retornar.
 */
import {
  DEFAULT_DA_SEMANTIC_ENRICHMENT_PROMPT,
  validateSemanticSuggestions,
} from "../../core/ai/semanticEnrichment.js";
import type {
  SanitizedArchitectureDigest,
  SemanticEnricherPort,
  SemanticSuggestionsResult,
} from "../../core/ports/semanticAi.port.js";

export type VertexGenerateFn = (
  params: { model: string; contents: unknown; config?: unknown },
  maxRetries?: number
) => Promise<{ text: string; modelUsed?: string }>;

export interface VertexSemanticEnricherOptions {
  generateContentWithFallback: VertexGenerateFn;
  /** Template com {{architecture_digest}}; se omitido, usa default. */
  promptTemplate?: string;
  model?: string;
}

function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");
}

function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("Resposta da IA não é JSON válido.");
  }
}

export class VertexSemanticEnricher implements SemanticEnricherPort {
  constructor(private readonly options: VertexSemanticEnricherOptions) {}

  async enrichCatalogBatch(
    input: SanitizedArchitectureDigest
  ): Promise<SemanticSuggestionsResult> {
    const template =
      this.options.promptTemplate || DEFAULT_DA_SEMANTIC_ENRICHMENT_PROMPT;
    const digestJson = JSON.stringify(input);
    const prompt = renderTemplate(template, { architecture_digest: digestJson });

    const response = await this.options.generateContentWithFallback({
      model: this.options.model || process.env.VERTEX_MODEL?.trim() || "vertex-gemini",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.2,
      },
    });

    const raw = parseJsonLoose(response.text || "{}");
    const validated = validateSemanticSuggestions(raw, input);
    return {
      ...validated,
      model_used: response.modelUsed || validated.model_used || null,
    };
  }
}
