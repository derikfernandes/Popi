/**
 * Circuit breaker in-process: após RESOURCE_EXHAUSTED, não toca Firestore
 * até o cooldown — retries/cliques só pioram a taxa no Spark.
 */

let openUntilMs = 0;
let lastStage: string | null = null;

export function isRateLimitCircuitOpen(): boolean {
  return Date.now() < openUntilMs;
}

export function rateLimitCircuitRemainingSeconds(): number {
  if (!isRateLimitCircuitOpen()) return 0;
  return Math.max(1, Math.ceil((openUntilMs - Date.now()) / 1000));
}

export function markRateLimitCircuitOpen(
  stage: string,
  cooldownSeconds = 600
): void {
  openUntilMs = Date.now() + Math.max(60, cooldownSeconds) * 1000;
  lastStage = stage;
}

export function getRateLimitCircuitStage(): string | null {
  return isRateLimitCircuitOpen() ? lastStage : null;
}

/** Só testes. */
export function clearRateLimitCircuit(): void {
  openUntilMs = 0;
  lastStage = null;
}
