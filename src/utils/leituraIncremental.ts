/**
 * Leitura incremental por `atualizado_em` (índice de campo único).
 * Soft-delete/arquivamento/fusão atualizam `atualizado_em` e entram no delta.
 * Não há `deleteDoc` de entidades/relações no app — só mudança de status.
 */

/** Margem para relógio desalinhado entre clientes (ms). */
export const MARGEM_CLOCK_SKEW_MS = 5 * 60 * 1000;

export function subtrairSkewIso(watermarkIso: string, margemMs = MARGEM_CLOCK_SKEW_MS): string {
  const t = Date.parse(watermarkIso);
  if (!Number.isFinite(t)) return watermarkIso;
  return new Date(Math.max(0, t - margemMs)).toISOString();
}

export function maxAtualizadoEm(valores: Array<string | null | undefined>): string | null {
  let melhor: string | null = null;
  for (const v of valores) {
    if (!v || typeof v !== "string") continue;
    if (!melhor || v > melhor) melhor = v;
  }
  return melhor;
}

/**
 * Incremental só é seguro com watermark. Sem ele, exclusão física hipotética
 * ou cache incompleto forçam recarga completa.
 */
export function podeTentarIncremental(opts: {
  versaoLocal: number | undefined;
  versaoAtual: number;
  watermark: string | null | undefined;
}): boolean {
  if (typeof opts.versaoLocal !== "number" || opts.versaoLocal < 0) return false;
  if (!Number.isFinite(opts.versaoAtual) || opts.versaoAtual < 0) return false;
  if (opts.versaoLocal >= opts.versaoAtual) return false;
  return typeof opts.watermark === "string" && opts.watermark.length > 0;
}

export function mesclarPorId<T extends { id: string }>(base: T[], delta: T[]): T[] {
  const mapa = new Map<string, T>();
  for (const item of base) mapa.set(item.id, item);
  for (const item of delta) mapa.set(item.id, item);
  return [...mapa.values()];
}
