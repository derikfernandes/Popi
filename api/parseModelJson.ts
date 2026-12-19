/**
 * Lê o JSON devolvido pelo modelo. Cobre cerca de markdown, texto extra em volta
 * e corte no meio (limite de tokens). Não inventa campos: só fecha o que já veio.
 */

export class ModelJsonError extends Error {
  readonly truncated: boolean;
  constructor(message: string, truncated = false) {
    super(message);
    this.name = "ModelJsonError";
    this.truncated = truncated;
  }
}

export interface ParsedModelJson {
  value: unknown;
  repaired: boolean;
}

function stripMarkdownFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function sliceJsonCandidate(text: string): string {
  const startObj = text.indexOf("{");
  const startArr = text.indexOf("[");
  let start = -1;
  if (startObj >= 0 && (startArr < 0 || startObj < startArr)) start = startObj;
  else if (startArr >= 0) start = startArr;
  if (start < 0) return text;
  return text.slice(start);
}

interface ScanState {
  inString: boolean;
  escape: boolean;
  stack: string[];
}

function scanJson(text: string): ScanState {
  const state: ScanState = { inString: false, escape: false, stack: [] };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (state.inString) {
      if (state.escape) {
        state.escape = false;
        continue;
      }
      if (ch === "\\") {
        state.escape = true;
        continue;
      }
      if (ch === '"') state.inString = false;
      continue;
    }
    if (ch === '"') {
      state.inString = true;
      continue;
    }
    if (ch === "{") state.stack.push("}");
    else if (ch === "[") state.stack.push("]");
    else if (ch === "}" || ch === "]") {
      if (state.stack.length === 0 || state.stack[state.stack.length - 1] !== ch) {
        return state;
      }
      state.stack.pop();
    }
  }
  return state;
}

function closeOpenJson(text: string): string {
  const state = scanJson(text);
  let out = text;
  if (state.escape) out = out.slice(0, -1);
  if (state.inString || scanJson(out).inString) out += '"';
  out = out.replace(/,\s*$/, "");
  const after = scanJson(out);
  while (after.stack.length > 0) out += after.stack.pop();
  return out;
}

function lastCommaOutsideString(text: string): number {
  let inString = false;
  let escape = false;
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === ",") last = i;
  }
  return last;
}

function tryParse(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Fecha aspas e colchetes abertos; se ainda falhar, descarta o último pedaço incompleto. */
export function repairTruncatedJson(raw: string): string | null {
  let candidate = sliceJsonCandidate(stripMarkdownFence(raw));
  if (!candidate) return null;

  for (let attempt = 0; attempt < 12; attempt++) {
    const closed = closeOpenJson(candidate);
    if (tryParse(closed) !== undefined) return closed;
    const comma = lastCommaOutsideString(candidate);
    if (comma < 0) return null;
    const next = candidate.slice(0, comma).trimEnd();
    if (!next || next === candidate) return null;
    candidate = next;
  }
  return null;
}

export function parseModelJson(raw: string | null | undefined): ParsedModelJson {
  const original = String(raw ?? "").trim();
  if (!original) {
    return { value: {}, repaired: false };
  }

  const candidate = sliceJsonCandidate(stripMarkdownFence(original));
  const direct = tryParse(candidate);
  if (direct !== undefined) return { value: direct, repaired: false };

  const repaired = repairTruncatedJson(original);
  if (repaired) {
    const value = tryParse(repaired);
    if (value !== undefined) return { value, repaired: true };
  }

  const truncated =
    !candidate.endsWith("}") && !candidate.endsWith("]")
      ? true
      : /unterminated|unexpected end/i.test(
          (() => {
            try {
              JSON.parse(candidate);
              return "";
            } catch (err: any) {
              return String(err?.message || "");
            }
          })()
        );

  throw new ModelJsonError(
    truncated
      ? "A IA devolveu um JSON incompleto."
      : "A IA devolveu um JSON inválido.",
    truncated
  );
}

export function isUsableExtractPayload(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.summary_digest === "string" ||
    Array.isArray(obj.entities) ||
    Array.isArray(obj.relations)
  );
}
