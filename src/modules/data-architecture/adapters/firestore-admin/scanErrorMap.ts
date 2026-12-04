import {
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
  };
}

/** Mapeia falhas de scan para JSON amigável (não 500 genérico). */
export function mapScanError(err: unknown): MappedScanError {
  if (err instanceof ScanCancelledError || (err as { code?: string })?.code === "SCAN_CANCELLED") {
    return {
      httpStatus: 499,
      body: {
        error: "Análise pausada pelo usuário.",
        code: "SCAN_CANCELLED",
        hint: "Clique em Análise Completa para retomar quando quiser.",
      },
    };
  }

  const msg = err instanceof Error ? err.message : String(err);
  const detail = msg.slice(0, 280);
  const retry_after_seconds = suggestedRetryAfterSeconds(err);

  if (isFirestoreQuotaError(err)) {
    return {
      httpStatus: 429,
      body: {
        error: `Cota Firestore esgotada. Tente de novo em ${retry_after_seconds}s.`,
        code: "FIRESTORE_QUOTA_EXCEEDED",
        detail,
        retry_after_seconds,
        hint: "Reduza a frequência de scans ou aguarde a cota liberar.",
      },
    };
  }

  if (isFirestoreQuotaOrDeadlineError(err)) {
    return {
      httpStatus: 503,
      body: {
        error: `Firestore temporariamente indisponível (deadline/rate). Tente de novo em ${retry_after_seconds}s.`,
        code: "FIRESTORE_TRANSIENT",
        detail,
        retry_after_seconds,
        hint: "O scan usa amostras menores e backoff; não aumentamos o timeout cego.",
      },
    };
  }

  return {
    httpStatus: 500,
    body: {
      error: msg || "Falha no scan",
      code: "SCAN_FAILED",
      detail,
    },
  };
}
