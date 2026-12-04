/**
 * Retry com backoff + jitter para erros transitórios do Firestore Admin
 * (RESOURCE_EXHAUSTED, DEADLINE_EXCEEDED, UNAVAILABLE).
 * No Spark, RESOURCE_EXHAUSTED costuma ser limite de TAXA (req/s), não cota diária.
 * Não aumenta o deadline cego — respeita budget de tentativas e AbortSignal.
 */

export class ScanCancelledError extends Error {
  readonly code = "SCAN_CANCELLED";
  constructor(message = "Scan pausado/cancelado pelo cliente.") {
    super(message);
    this.name = "ScanCancelledError";
  }
}

export function isFirestoreQuotaOrDeadlineError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = String((err as { code?: unknown })?.code ?? "");
  return (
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

/**
 * Backoff exponencial com jitter full (0..delay).
 * Cap 45s — Spark precisa de pausas longas após RESOURCE_EXHAUSTED.
 */
export function computeBackoffMs(attempt: number, baseMs = 1500): number {
  const exp = Math.min(45_000, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.floor(Math.random() * (exp + 1));
}

/** Backoff mínimo mais alto quando é taxa (RESOURCE_EXHAUSTED). */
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
  }
): Promise<T> {
  // Spark: mais tentativas + base maior (taxa, não timeout cego).
  const maxAttempts = options?.maxAttempts ?? 7;
  const baseMs = options?.baseMs ?? 1500;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    assertNotAborted(options?.signal);
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err instanceof ScanCancelledError) throw err;
      if (!isFirestoreQuotaOrDeadlineError(err) || attempt >= maxAttempts) {
        throw err;
      }
      const wait = isFirestoreQuotaError(err)
        ? computeRateLimitBackoffMs(attempt, Math.max(baseMs, 2500))
        : computeBackoffMs(attempt, baseMs);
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

export function suggestedRetryAfterSeconds(err: unknown): number {
  if (isFirestoreQuotaError(err)) return 120;
  if (isFirestoreQuotaOrDeadlineError(err)) return 45;
  return 20;
}
