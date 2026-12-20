/**
 * Cache local de settings/prompts validado pelo `updated_at` do documento.
 * O TTL sozinho não basta: se o carimbo mudou, o cache local não vale.
 */

export const PROMPTS_UPDATED_AT_KEY = "popi_custom_prompts_updated_at";

export function promptsCacheConfere(
  localUpdatedAt: string | null | undefined,
  remotoUpdatedAt: string | null | undefined
): boolean {
  return !!localUpdatedAt && !!remotoUpdatedAt && localUpdatedAt === remotoUpdatedAt;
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
