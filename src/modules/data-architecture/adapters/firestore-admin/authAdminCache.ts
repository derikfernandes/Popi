/**
 * Cache do perfil admin para não ler users/{uid} a cada POST /scan no Spark.
 * Preferir allowlist de e-mail (zero reads Firestore) quando configurada.
 */

export type CachedDaUser = {
  uid: string;
  email: string | null;
  display_name: string | null;
  /** Como o admin foi resolvido — diagnóstico. */
  auth_source: "cache" | "allowlist" | "users_doc";
};

type CacheEntry = {
  user: CachedDaUser;
  tokenFp: string;
  expiresAt: number;
};

/** 60 min — code_only / collection repetidos sem reler users/{uid}. */
const TTL_MS = 60 * 60_000;
const byUid = new Map<string, CacheEntry>();

export function tokenFingerprint(token: string): string {
  if (token.length < 24) return token;
  return `${token.slice(0, 12)}…${token.slice(-8)}`;
}

export function parseAdminEmailAllowlist(): string[] {
  return (process.env.DATA_ARCH_ADMIN_EMAILS || process.env.DATA_ARCH_TECH_ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function getCachedAdminUser(
  uid: string,
  tokenFp: string
): CachedDaUser | null {
  const hit = byUid.get(uid);
  if (!hit) return null;
  if (hit.expiresAt < Date.now() || hit.tokenFp !== tokenFp) {
    byUid.delete(uid);
    return null;
  }
  return { ...hit.user, auth_source: "cache" };
}

export function setCachedAdminUser(
  uid: string,
  tokenFp: string,
  user: CachedDaUser
): void {
  byUid.set(uid, {
    user,
    tokenFp,
    expiresAt: Date.now() + TTL_MS,
  });
}

/** Só testes. */
export function clearAdminAuthCache(): void {
  byUid.clear();
}
