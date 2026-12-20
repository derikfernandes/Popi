/**
 * Cache local de settings/prompts.
 * `prompts_versao` só sobe na organização ativa no momento do save. Outra organização
 * não pode acertar o cache por uma versão que não foi atualizada: ela lê `settings/prompts`.
 * A organização ativa também lê o documento, porque o cliente não sabe se a versão
 * dela acompanhou o último save. `_meta/versoes` ausente ou permission-denied segue o mesmo fluxo.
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
 * Por isso nenhuma organização acerta o cache só porque `prompts_versao` local bate:
 * essa versão pode não ter sido atualizada. A carga lê `settings/prompts` (1 documento).
 * `lerVersoes`, quando existe org ativa, lê só o `_meta/versoes` dessa organização.
 */
export async function resolverPromptsComCache<T>(opts: {
  orgId: string | null;
  cacheLocal: T | null;
  versaoLocal: number | null;
  versaoSuja: boolean;
  lerVersoes: (orgId: string) => Promise<LeituraVersoes>;
  lerPrompts: () => Promise<T | null>;
}): Promise<ResultadoPromptsCache<T>> {
  let leitura: LeituraVersoes | null = null;
  if (opts.orgId) leitura = await opts.lerVersoes(opts.orgId);

  const prompts = await opts.lerPrompts();
  const versaoOk = leitura?.status === "ok" ? leitura.versoes.prompts_versao : null;
  return {
    prompts,
    origem: leitura?.status === "ok" && !opts.versaoSuja ? "firestore" : "firestore-sem-versao",
    leuDocumentoPrompts: true,
    versao: versaoOk && versaoOk > 0 ? versaoOk : null,
  };
}
