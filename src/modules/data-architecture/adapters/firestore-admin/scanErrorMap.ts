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
  };
}

function readsFrom(err: unknown): number | undefined {
  if (err instanceof FirestoreRateLimitError) return err.reads_attempted;
  const n = (err as { reads_attempted?: unknown })?.reads_attempted;
  return typeof n === "number" ? n : undefined;
}

/** Mapeia falhas de scan para JSON amigável (não 500 genérico). */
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

  if (isFirestoreQuotaError(err)) {
    const mins = Math.max(5, Math.round(retry_after_seconds / 60));
    return {
      httpStatus: 429,
      body: {
        error: `Limite de taxa do Firestore (não é a cota diária). Aguarde ${mins}–10 minutos antes de tentar de novo.`,
        code: "FIRESTORE_RATE_LIMITED",
        detail,
        retry_after_seconds,
        hint: "No Spark, retries pioram a taxa. Use “Uma coleção” com sample mínimo; não dispare Análise Completa em sequência.",
        ...(reads_attempted !== undefined ? { reads_attempted } : {}),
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
        ...(reads_attempted !== undefined ? { reads_attempted } : {}),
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
    },
  };
}
