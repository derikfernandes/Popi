import {
  FirestoreRateLimitError,
  isFirestoreQuotaError,
  isFirestoreQuotaOrDeadlineError,
  ScanCancelledError,
  suggestedRetryAfterSeconds,
} from "./firestoreRetry.js";

export interface MappedScanError {
  httpStatus: number;
  body: {
    error: string;
    code: string;
    detail?: string;
    retry_after_seconds?: number;
    hint?: string;
    reads_attempted?: number;
    /** Onde estourou: auth.* = antes do sample de negócio. */
    stage?: string;
    failing_op?: string;
  };
}

function readsFrom(err: unknown): number | undefined {
  if (err instanceof FirestoreRateLimitError) return err.reads_attempted;
  const n = (err as { reads_attempted?: unknown })?.reads_attempted;
  return typeof n === "number" ? n : undefined;
}

function stageFrom(err: unknown): string | undefined {
  if (err instanceof FirestoreRateLimitError) {
    return err.stage || err.label;
  }
  const s = (err as { stage?: unknown; label?: unknown })?.stage;
  if (typeof s === "string") return s;
  const l = (err as { label?: unknown })?.label;
  return typeof l === "string" ? l : undefined;
}

/** Mapeia falhas de scan/auth para JSON amigável (não 500 genérico). */
export function mapScanError(err: unknown): MappedScanError {
  if (err instanceof ScanCancelledError || (err as { code?: string })?.code === "SCAN_CANCELLED") {
    return {
      httpStatus: 499,
      body: {
        error: "Análise pausada pelo usuário.",
        code: "SCAN_CANCELLED",
        hint: "Aguarde a taxa esfriar e use “Uma coleção”.",
      },
    };
  }

  const msg = err instanceof Error ? err.message : String(err);
  const detail = msg.slice(0, 280);
  const retry_after_seconds = suggestedRetryAfterSeconds(err);
  const reads_attempted = readsFrom(err);
  const stage = stageFrom(err);

  if (isFirestoreQuotaError(err)) {
    const mins = Math.max(5, Math.round(retry_after_seconds / 60));
    const beforeSample =
      !stage ||
      stage.startsWith("auth") ||
      reads_attempted === 0;
    return {
      httpStatus: 429,
      body: {
        error: beforeSample
          ? stage?.startsWith("auth")
            ? `Taxa bloqueando login admin (não é cota diária). Aguarde ${mins}–10 minutos. Estágio: ${stage}.`
            : `Limite de taxa antes do sample (não é cota diária). Aguarde ${mins}–10 minutos. Estágio: ${stage || "pré-scan"}.`
          : `Limite de taxa do Firestore (não é a cota diária). Aguarde ${mins}–10 minutos.`,
        code: "FIRESTORE_RATE_LIMITED",
        detail,
        retry_after_seconds,
        hint: beforeSample
          ? "Auth lê users/{uid} se DATA_ARCH_ADMIN_EMAILS não estiver setada. Com allowlist/cache, code_only e collection não tocam Firestore até depois do manifesto."
          : "No Spark, retries pioram a taxa. Use “Uma coleção” após o cooldown.",
        reads_attempted: reads_attempted ?? 0,
        ...(stage ? { stage, failing_op: stage } : { stage: "unknown", failing_op: "unknown" }),
      },
    };
  }

  if (isFirestoreQuotaOrDeadlineError(err)) {
    return {
      httpStatus: 503,
      body: {
        error: `Firestore temporariamente indisponível. Tente de novo em ~${retry_after_seconds}s.`,
        code: "FIRESTORE_TRANSIENT",
        detail,
        retry_after_seconds,
        hint: "Scan collection é serial, sem listCollections/count.",
        reads_attempted: reads_attempted ?? 0,
        ...(stage ? { stage, failing_op: stage } : {}),
      },
    };
  }

  return {
    httpStatus: 500,
    body: {
      error: msg || "Falha no scan",
      code: "SCAN_FAILED",
      detail,
      ...(reads_attempted !== undefined ? { reads_attempted } : {}),
      ...(stage ? { stage, failing_op: stage } : {}),
    },
  };
}
