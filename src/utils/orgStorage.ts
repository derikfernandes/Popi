/**
 * Chaves de cache/localStorage isoladas por usuário e organização.
 * Evita vazamento de dados ao trocar de organização no mesmo navegador.
 */

const DATA_KEYS = [
  "popi_list",
  "popi_inputs",
  "popi_documents",
  "popi_classifications",
  "popi_versions",
  "popi_secretarias",
] as const;

export type OrgScopedDataKey = (typeof DATA_KEYS)[number];

export function orgScopedKey(
  base: OrgScopedDataKey | string,
  uid: string | undefined | null,
  orgId: string | undefined | null
): string {
  if (!uid || !orgId) return base;
  return `${base}_${uid}_${orgId}`;
}

export function secretariasMemoryCacheKey(orgId?: string | null): string {
  return orgId ? `secretarias:${orgId}` : "secretarias";
}

export function intelligenceLocalCacheKey(
  uid: string | undefined | null,
  orgId?: string | null
): string {
  if (!uid) return "popi_intel_store_v2";
  if (!orgId) return `popi_intel_store_v2_${uid}`;
  return `popi_intel_store_v2_${uid}_${orgId}`;
}

/** Remove chaves legadas (globais) e as com escopo de organização do usuário. */
export function clearOrgScopedLocalStorage(uid?: string | null): void {
  try {
    for (const base of DATA_KEYS) {
      localStorage.removeItem(base);
    }
    // Legado do Intelligence (pré-org)
    if (uid) {
      localStorage.removeItem(`popi_intel_store_v1_${uid}`);
    }
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const isData =
        DATA_KEYS.some((base) => key === base || key.startsWith(`${base}_`)) ||
        key.startsWith("popi_intel_store_v1_") ||
        key.startsWith("popi_intel_store_v2_");
      if (isData) toRemove.push(key);
    }
    for (const key of toRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // private mode / quota
  }
}
