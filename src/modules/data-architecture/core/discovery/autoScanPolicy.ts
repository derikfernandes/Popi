/**
 * Política de skip/TTL para POST /scan com trigger=auto (legado / API).
 * A UI atual não dispara auto-scan: só botões manuais com force=true.
 */
import type { CatalogState, DaScanRunDoc } from "../model/metadata.types.js";

/** Não re-scan automático se o último OK for mais recente que isto. */
export const AUTO_SCAN_MIN_INTERVAL_MS = 15 * 60 * 1000;

/** Intervalo longo de reavaliação com a aba aberta. */
export const AUTO_SCAN_POLL_INTERVAL_MS = 30 * 60 * 1000;

/** Debounce ao focar a aba / voltar do background. */
export const AUTO_SCAN_FOCUS_DEBOUNCE_MS = 2_500;

/** Scan "running" antigo demais não bloqueia um novo (travamento). */
export const STALE_RUNNING_SCAN_MS = 10 * 60 * 1000;

export type AutoScanReason =
  | "empty_catalog"
  | "no_prior_run"
  | "last_failed"
  | "stale"
  | "manifest_changed"
  | "force"
  | "recent_ok"
  | "already_running";

export interface AutoScanDecision {
  shouldScan: boolean;
  reason: AutoScanReason;
  lastRun: DaScanRunDoc | null;
  ageMs: number | null;
}

function runTimestamp(run: DaScanRunDoc): number {
  const iso = run.finished_at || run.started_at;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/** Último run relevante (preferindo full / collection sobre code_only). */
export function pickLatestRelevantScanRun(
  runs: DaScanRunDoc[] | undefined | null,
  preferredMode: "code_only" | "full" | "collection" = "full"
): DaScanRunDoc | null {
  if (!runs?.length) return null;
  const sorted = [...runs].sort((a, b) => runTimestamp(b) - runTimestamp(a));
  const preferred = sorted.find((r) => r.mode === preferredMode);
  return preferred || sorted[0] || null;
}

export function isSuccessfulScanStatus(
  status: DaScanRunDoc["status"] | null | undefined
): boolean {
  return status === "completed" || status === "partial_budget_reached";
}

/**
 * Decide se um auto-scan deve rodar.
 * `force` sempre dispara; manifesto diferente do último run também.
 */
export function decideAutoScan(input: {
  catalog: CatalogState | null;
  preferredMode?: "code_only" | "full" | "collection";
  manifestSha?: string | null;
  nowMs?: number;
  minIntervalMs?: number;
  force?: boolean;
}): AutoScanDecision {
  const now = input.nowMs ?? Date.now();
  const minInterval = input.minIntervalMs ?? AUTO_SCAN_MIN_INTERVAL_MS;
  const mode = input.preferredMode ?? "full";
  const lastRun = pickLatestRelevantScanRun(input.catalog?.scanRuns, mode);
  const ageMs = lastRun ? Math.max(0, now - runTimestamp(lastRun)) : null;

  if (input.force) {
    return { shouldScan: true, reason: "force", lastRun, ageMs };
  }

  const entityCount = input.catalog?.entities?.length ?? 0;
  if (!input.catalog || entityCount === 0) {
    return { shouldScan: true, reason: "empty_catalog", lastRun, ageMs };
  }

  if (!lastRun) {
    return { shouldScan: true, reason: "no_prior_run", lastRun: null, ageMs: null };
  }

  if (lastRun.status === "running" && ageMs !== null && ageMs < STALE_RUNNING_SCAN_MS) {
    return { shouldScan: false, reason: "already_running", lastRun, ageMs };
  }

  if (lastRun.status === "failed" || lastRun.status === "running") {
    return { shouldScan: true, reason: "last_failed", lastRun, ageMs };
  }

  if (
    input.manifestSha &&
    lastRun.code_manifest_sha &&
    input.manifestSha !== lastRun.code_manifest_sha
  ) {
    return { shouldScan: true, reason: "manifest_changed", lastRun, ageMs };
  }

  if (isSuccessfulScanStatus(lastRun.status) && ageMs !== null && ageMs < minInterval) {
    return { shouldScan: false, reason: "recent_ok", lastRun, ageMs };
  }

  return { shouldScan: true, reason: "stale", lastRun, ageMs };
}
