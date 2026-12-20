/**
 * Cache local de settings/prompts.
 * A carga sempre lê `settings/prompts`. `prompts_versao` não entra nessa decisão,
 * porque o save só sobe a versão da organização que estava ativa.
 */
import type { LeituraVersoes } from "./orgMetaVersoes";
import { versaoBate } from "./orgMetaVersoes";

export const PROMPTS_UPDATED_AT_KEY = "popi_custom_prompts_updated_at";
export const PROMPTS_LOCAL_KEY = "popi_custom_prompts";

export function chaveVersaoPrompts(orgId: string): string {
  return `popi_prompts_versao:${orgId}`;
}

export function promptsCacheConfere(
  localUpdatedAt: string | null | undefined,
  remotoUpdatedAt: string | null | undefined
): boolean {
  return !!localUpdatedAt && !!remotoUpdatedAt && localUpdatedAt === remotoUpdatedAt;
}

export function podeUsarCacheLocalDePrompts(opts: {
  temCacheLocal: boolean;
  versaoLocal: number | null | undefined;
  leitura: LeituraVersoes;
  versaoSuja: boolean;
}): boolean {
  if (!opts.temCacheLocal || opts.versaoSuja) return false;
  if (opts.leitura.status !== "ok") return false;
  return versaoBate(opts.versaoLocal ?? undefined, opts.leitura.versoes.prompts_versao);
}

export function lerPromptsUpdatedAtLocal(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(PROMPTS_UPDATED_AT_KEY);
  } catch {
    return null;
  }
}

export function gravarPromptsUpdatedAtLocal(updatedAt: string | null | undefined): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (!updatedAt) localStorage.removeItem(PROMPTS_UPDATED_AT_KEY);
    else localStorage.setItem(PROMPTS_UPDATED_AT_KEY, updatedAt);
  } catch {
    // quota / private mode
  }
}

export function lerPromptsVersaoLocal(orgId: string): number | null {
  try {
    if (typeof localStorage === "undefined" || !orgId) return null;
    const raw = localStorage.getItem(chaveVersaoPrompts(orgId));
    if (!raw) return null;
    const versao = Number(raw);
    return Number.isFinite(versao) ? versao : null;
  } catch {
    return null;
  }
}

export function gravarPromptsVersaoLocal(orgId: string, versao: number | null): void {
  try {
    if (typeof localStorage === "undefined" || !orgId) return;
    if (versao == null || versao <= 0) localStorage.removeItem(chaveVersaoPrompts(orgId));
    else localStorage.setItem(chaveVersaoPrompts(orgId), String(versao));
  } catch {
    // quota / private mode
  }
}

export function lerPromptsLocaisBrutos(): Record<string, string> | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(PROMPTS_LOCAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, string>;
  } catch {
    return null;
  }
}

export interface ResultadoPromptsCache<T> {
  prompts: T | null;
  origem: "cache" | "firestore" | "firestore-sem-versao";
  leuDocumentoPrompts: boolean;
  versao: number | null;
}

/**
 * Prompts são globais e o save só invalida a organização que estava ativa.
 * A carga lê `settings/prompts` (1 documento) e não consulta `_meta/versoes`.
 */
export async function resolverPromptsComCache<T>(opts: {
  lerPrompts: () => Promise<T | null>;
}): Promise<ResultadoPromptsCache<T>> {
  const prompts = await opts.lerPrompts();
  return {
    prompts,
    origem: "firestore",
    leuDocumentoPrompts: true,
    versao: null,
  };
}
