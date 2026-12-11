import type { POPI, Secretaria, UserProfile } from "../types";

/**
 * Resolve o `organizacao_id` a gravar num POPI.
 * Ordem: valor já no POPI → secretaria → última organização do perfil.
 * Evita writes sem o campo quando as rules (fase A pós-migração / fase B)
 * exigem `organizacao_id` presente e imutável.
 */
export function resolveOrganizacaoId(opts: {
  existingOrgId?: string | null;
  secretaria?: Pick<Secretaria, "organizacao_id"> | null;
  ultimaOrganizacaoId?: string | null;
}): string | undefined {
  const fromExisting = opts.existingOrgId?.trim();
  if (fromExisting) return fromExisting;
  const fromSec = opts.secretaria?.organizacao_id?.trim();
  if (fromSec) return fromSec;
  const fromProfile = opts.ultimaOrganizacaoId?.trim();
  if (fromProfile) return fromProfile;
  return undefined;
}

/** Garante `organizacao_id` no payload do POPI quando há fonte confiável. */
export function withOrganizacaoId(
  popi: POPI,
  secretarias: Secretaria[],
  profile: UserProfile | null | undefined
): POPI {
  const orgId = resolveOrganizacaoId({
    existingOrgId: popi.organizacao_id,
    secretaria: secretarias.find((s) => s.id === popi.secretaria_id) ?? null,
    ultimaOrganizacaoId: profile?.ultima_organizacao_id,
  });
  if (!orgId || popi.organizacao_id === orgId) return popi;
  return { ...popi, organizacao_id: orgId };
}
