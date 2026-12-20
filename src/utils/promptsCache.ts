/**
 * Cache local de settings/prompts validado por `prompts_versao` em `_meta/versoes`.
 * Se a versão local bate, a leitura do documento de prompts é dispensada.
 * Sem `_meta/versoes`, ou com permission-denied, o fluxo segue lendo o documento.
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
 * Decide se o cache local basta. `lerPrompts` só roda quando a versão não autoriza o hit.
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
  if (opts.orgId) {
    leitura = await opts.lerVersoes(opts.orgId);
    if (
      podeUsarCacheLocalDePrompts({
        temCacheLocal: opts.cacheLocal != null,
        versaoLocal: opts.versaoLocal,
        leitura,
        versaoSuja: opts.versaoSuja,
      })
    ) {
      return {
        prompts: opts.cacheLocal,
        origem: "cache",
        leuDocumentoPrompts: false,
        versao: opts.versaoLocal,
      };
    }
  }

  const prompts = await opts.lerPrompts();
  const versaoOk = leitura?.status === "ok" ? leitura.versoes.prompts_versao : null;
  return {
    prompts,
    origem: leitura?.status === "ok" && !opts.versaoSuja ? "firestore" : "firestore-sem-versao",
    leuDocumentoPrompts: true,
    versao: versaoOk && versaoOk > 0 ? versaoOk : null,
  };
}
