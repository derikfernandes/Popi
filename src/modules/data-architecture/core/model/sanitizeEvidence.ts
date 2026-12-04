import type { TechnicalEvidence } from "./metadata.types.js";

/** Monta evidência sem chaves `undefined` (Firestore rejeita). */
export function technicalEvidence(
  input: TechnicalEvidence
): TechnicalEvidence {
  const out: TechnicalEvidence = {
    kind: input.kind,
    detail: input.detail,
  };
  if (typeof input.path === "string" && input.path.length > 0) {
    out.path = input.path;
  }
  if (typeof input.line === "number" && Number.isFinite(input.line)) {
    out.line = input.line;
  }
  return out;
}

export function sanitizeEvidences(
  evidences: TechnicalEvidence[] | undefined | null
): TechnicalEvidence[] {
  if (!evidences?.length) return [];
  return evidences.map(technicalEvidence);
}
