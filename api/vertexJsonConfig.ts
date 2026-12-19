/**
 * Configuração de geração para respostas JSON do POP Intelligence.
 * Thinking padrão (MEDIUM no Gemini 3.5 Flash) atrasa a análise e gasta o teto
 * de tokens de saída, o que corta o JSON no meio.
 */

export const INTELLIGENCE_MAX_OUTPUT_TOKENS = 65536;

export type ThinkingMode = "fast";

export function thinkingConfigForModel(
  model: string,
  mode: ThinkingMode | undefined
): Record<string, string | number> | undefined {
  if (mode !== "fast") return undefined;
  const nome = String(model || "").toLowerCase();
  if (!nome.includes("gemini")) return undefined;

  // Gemini 2.5 Pro não desliga thinking; o mínimo documentado é 128.
  if (nome.includes("2.5") && nome.includes("pro")) {
    return { thinkingBudget: 128 };
  }
  if (nome.includes("2.5")) {
    return { thinkingBudget: 0 };
  }
  // Gemini 3+ usa thinkingLevel. LOW preserva classificação e relações sem o custo do MEDIUM.
  if (nome.includes("gemini-3") || nome.includes("gemini-4") || /gemini-[3-9]/.test(nome)) {
    return { thinkingLevel: "LOW" };
  }
  return undefined;
}

export function intelligenceJsonConfig(schema: unknown): {
  responseMimeType: "application/json";
  responseSchema: unknown;
  temperature: number;
  maxOutputTokens: number;
  thinkingMode: ThinkingMode;
} {
  return {
    responseMimeType: "application/json",
    responseSchema: schema,
    temperature: 0.1,
    maxOutputTokens: INTELLIGENCE_MAX_OUTPUT_TOKENS,
    thinkingMode: "fast",
  };
}

export const COMPACT_JSON_INSTRUCTION =
  "SAÍDA COMPACTA: description e justification em uma frase curta; evidence_snippet com até 180 caracteres; não repita o mesmo fato em vários campos. Cubra as entidades e relações principais do procedimento. Devolva o JSON completo, sem cortar no meio.";

export const RETRY_JSON_INSTRUCTION =
  "A resposta anterior veio incompleta ou cortada. Devolva AGORA o JSON inteiro, ainda mais compacto: no máximo 40 entidades e 60 relações, frases curtas, evidências de até 160 caracteres. Não omita setores, cargos, sistemas, documentos, normas, riscos e controles que o procedimento realmente cita.";

export function textoDaRespostaVertex(data: any): { text: string; finishReason: string | null } {
  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const textos = parts
    .filter((part: any) => part && typeof part.text === "string" && part.thought !== true)
    .map((part: any) => part.text);
  const text = textos.join("");
  if (!text) {
    throw new Error("Resposta do Vertex AI não conteve texto válido nos parts.");
  }
  return {
    text,
    finishReason: candidate?.finishReason ? String(candidate.finishReason) : null,
  };
}

export function isTransientVertexError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "");
  if (/\b400\b/.test(msg) && !/\b429\b/.test(msg)) return false;
  return /429|500|502|503|504|timeout|network|ECONNRESET|ETIMEDOUT|fetch failed|UNAVAILABLE|RESOURCE_EXHAUSTED/i.test(
    msg
  );
}

export function pareceErroDeThinking(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "");
  return /thinking/i.test(msg) && /\b400\b/.test(msg);
}
