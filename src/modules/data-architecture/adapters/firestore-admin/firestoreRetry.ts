/**
 * Retry com backoff + jitter para erros transitórios do Firestore Admin.
 * No Spark, RESOURCE_EXHAUSTED = limite de TAXA — retries agressivos pioram.
 * Preferir fail-fast + aguardar 5–10 min.
 */
import { markRateLimitCircuitOpen } from "./rateLimitCircuit.js";

export class ScanCancelledError extends Error {
  readonly code = "SCAN_CANCELLED";
  constructor(message = "Scan pausado/cancelado pelo cliente.") {
    super(message);
    this.name = "ScanCancelledError";
  }
}

/** Erro enriquecido com contagem de leituras tentadas no scan. */
export class FirestoreRateLimitError extends Error {
  readonly code = "FIRESTORE_RATE_LIMITED";
  readonly reads_attempted: number;
  readonly label?: string;
  /** Estágio do path: auth.users.get | auth.circuit | scan.sample | … */
  readonly stage?: string;
  constructor(
    message: string,
    options?: {
      reads_attempted?: number;
      label?: string;
      stage?: string;
      cause?: unknown;
    }
  ) {
    super(message);
    this.name = "FirestoreRateLimitError";
    this.reads_attempted = options?.reads_attempted ?? 0;
    this.label = options?.label;
    this.stage = options?.stage ?? options?.label;
    if (options?.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

export function isFirestoreQuotaOrDeadlineError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = String((err as { code?: unknown })?.code ?? "");
  return (
    err instanceof FirestoreRateLimitError ||
    /RESOURCE_EXHAUSTED|Quota exceeded|quota exceeded/i.test(msg) ||
    /DEADLINE_EXCEEDED|Total timeout of API google\.firestore/i.test(msg) ||
    /UNAVAILABLE|Too many requests|rate.?limit/i.test(msg) ||
    code === "8" ||
    code === "4" ||
    code === "14" ||
    /resource-exhausted|deadline-exceeded|unavailable/i.test(code)
  );
}

/** RESOURCE_EXHAUSTED / code 8 — no Spark = taxa, não cota diária. */
export function isFirestoreQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = String((err as { code?: unknown })?.code ?? "");
  return (
    err instanceof FirestoreRateLimitError ||
    /RESOURCE_EXHAUSTED|Quota exceeded|quota exceeded/i.test(msg) ||
    code === "8" ||
    /resource-exhausted/i.test(code)
  );
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ScanCancelledError();
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  assertNotAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ScanCancelledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        reject(new ScanCancelledError());
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export function computeBackoffMs(attempt: number, baseMs = 800): number {
  const exp = Math.min(20_000, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.floor(Math.random() * (exp + 1));
}

export function computeRateLimitBackoffMs(attempt: number, baseMs = 2500): number {
  const exp = Math.min(45_000, baseMs * 2 ** Math.max(0, attempt - 1));
  const floor = Math.min(exp, Math.min(8_000, 1_200 * attempt));
  return floor + Math.floor(Math.random() * (exp - floor + 1));
}

export async function withFirestoreRetry<T>(
  fn: () => Promise<T>,
  options?: {
    maxAttempts?: number;
    baseMs?: number;
    signal?: AbortSignal;
    label?: string;
    /**
     * Se true (default no scan), RESOURCE_EXHAUSTED falha na 1ª tentativa —
     * retry em loop só piora a taxa no Spark.
     */
    failFastOnRateLimit?: boolean;
    /** Contagem de reads já feitas (para enriquecer o erro). */
    readsAttempted?: number;
  }
): Promise<T> {
  const failFast = options?.failFastOnRateLimit !== false;
  const maxAttempts = options?.maxAttempts ?? (failFast ? 2 : 4);
  const baseMs = options?.baseMs ?? 800;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    assertNotAborted(options?.signal);
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err instanceof ScanCancelledError) throw err;

      if (isFirestoreQuotaError(err)) {
        const stage = options?.label || "firestore";
        markRateLimitCircuitOpen(stage, 600);
        const wrapped = new FirestoreRateLimitError(
          err instanceof Error ? err.message : String(err),
          {
            reads_attempted: options?.readsAttempted ?? 0,
            label: options?.label,
            stage,
            cause: err,
          }
        );
        if (failFast || attempt >= maxAttempts) throw wrapped;
        const wait = computeRateLimitBackoffMs(attempt, Math.max(baseMs, 2500));
        console.warn(
          `[data-architecture] Firestore rate-limit retry ${attempt}/${maxAttempts}` +
            (options?.label ? ` (${options.label})` : "") +
            ` wait=${wait}ms`
        );
        await sleep(wait, options?.signal);
        continue;
      }

      if (!isFirestoreQuotaOrDeadlineError(err) || attempt >= maxAttempts) {
        throw err;
      }
      const wait = computeBackoffMs(attempt, baseMs);
      console.warn(
        `[data-architecture] Firestore retry ${attempt}/${maxAttempts}` +
          (options?.label ? ` (${options.label})` : "") +
          ` wait=${wait}ms:`,
        err instanceof Error ? err.message : err
      );
      await sleep(wait, options?.signal);
    }
  }

  throw lastErr;
}

/** Spark: pedir 5–10 min de espera após taxa. */
export function suggestedRetryAfterSeconds(err: unknown): number {
  if (isFirestoreQuotaError(err)) return 600;
  if (isFirestoreQuotaOrDeadlineError(err)) return 120;
  return 30;
}
