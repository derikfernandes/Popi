/**
 * Circuit breaker in-process: após RESOURCE_EXHAUSTED, não toca Firestore
 * até o cooldown — retries/cliques só pioram a taxa no Spark.
 *
 * Soft-warm: mesmo após o hard circuit fechar, marca taxa “quente” para
 * exigir delay maior antes do 1º sample (mesma instância serverless).
 */

let openUntilMs = 0;
let lastStage: string | null = null;
/** Até quando a taxa ainda é considerada quente (soft). */
let warmUntilMs = 0;

export function isRateLimitCircuitOpen(): boolean {
  return Date.now() < openUntilMs;
}

/** Soft: circuit já fechou, mas Spark ainda pode estar quente. */
export function isRateLimitWarm(): boolean {
  return Date.now() < warmUntilMs;
}

export function rateLimitCircuitRemainingSeconds(): number {
  if (!isRateLimitCircuitOpen()) return 0;
  return Math.max(1, Math.ceil((openUntilMs - Date.now()) / 1000));
}

export function markRateLimitCircuitOpen(
  stage: string,
  cooldownSeconds = 600
): void {
  const hard = Math.max(60, cooldownSeconds) * 1000;
  openUntilMs = Date.now() + hard;
  // Soft warm = hard + 2 min — 1º sample após reabrir ainda espera mais.
  warmUntilMs = openUntilMs + 120_000;
  lastStage = stage;
}

export function getRateLimitCircuitStage(): string | null {
  return isRateLimitCircuitOpen() ? lastStage : null;
}

/** Só testes. */
export function clearRateLimitCircuit(): void {
  openUntilMs = 0;
  warmUntilMs = 0;
  lastStage = null;
}
