/**
 * Retry com backoff + jitter para erros transitórios do Firestore Admin
 * (RESOURCE_EXHAUSTED, DEADLINE_EXCEEDED, UNAVAILABLE).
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

/** Backoff exponencial com jitter full (0..delay). Cap 20s. */
export function computeBackoffMs(attempt: number, baseMs = 400): number {
  const exp = Math.min(20_000, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.floor(Math.random() * (exp + 1));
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
  const maxAttempts = options?.maxAttempts ?? 5;
  const baseMs = options?.baseMs ?? 400;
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

export function suggestedRetryAfterSeconds(err: unknown): number {
  if (isFirestoreQuotaError(err)) return 60;
  if (isFirestoreQuotaOrDeadlineError(err)) return 30;
  return 15;
}
