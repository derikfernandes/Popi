/**
 * Cache curto do perfil admin (users/{uid}) para não martelar Firestore
 * a cada POST /scan no Spark.
 */

export type CachedDaUser = {
  uid: string;
  email: string | null;
  display_name: string | null;
};

type CacheEntry = {
  user: CachedDaUser;
  /** Token fingerprint — invalida se o ID token mudar. */
  tokenFp: string;
  expiresAt: number;
};

const TTL_MS = 5 * 60_000;
const byUid = new Map<string, CacheEntry>();

export function tokenFingerprint(token: string): string {
  if (token.length < 24) return token;
  return `${token.slice(0, 12)}…${token.slice(-8)}`;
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
  return hit.user;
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
