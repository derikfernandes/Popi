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
        hint: "Clique em Análise Completa ou Uma coleção para retomar quando quiser.",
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
        error: `Limite de taxa do Firestore (não é a cota diária). Aguarde ~${retry_after_seconds}s e use “Uma coleção” ou “Continuar parcial”.`,
        code: "FIRESTORE_RATE_LIMITED",
        detail,
        retry_after_seconds,
        hint: "No plano Spark, RESOURCE_EXHAUSTED costuma ser taxa (req/s). A cota diária (~50k) pode estar ok. Prefira scans leves e serializados.",
      },
    };
  }

  if (isFirestoreQuotaOrDeadlineError(err)) {
    return {
      httpStatus: 503,
      body: {
        error: `Firestore temporariamente indisponível (deadline/taxa). Tente de novo em ${retry_after_seconds}s.`,
        code: "FIRESTORE_TRANSIENT",
        detail,
        retry_after_seconds,
        hint: "O scan é 100% serial com delays; não aumentamos o timeout cego.",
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
