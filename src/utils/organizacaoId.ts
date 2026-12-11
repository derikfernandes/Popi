import type { POPI, Secretaria, UserProfile } from "../types";
import { LEGACY_ORGANIZACAO_ID } from "./orgIsolation";

/**
 * Resolve o `organizacao_id` a gravar num POPI.
 * Ordem: valor já no POPI → secretaria → organização ativa do perfil
 * (`ultima_organizacao_id`) → organização inicial (Prefeitura de São José dos Campos).
 */
export function resolveOrganizacaoId(opts: {
  existingOrgId?: string | null;
  secretaria?: Pick<Secretaria, "organizacao_id"> | null;
  ultimaOrganizacaoId?: string | null;
}): string {
  const fromExisting = opts.existingOrgId?.trim();
  if (fromExisting) return fromExisting;
  const fromSec = opts.secretaria?.organizacao_id?.trim();
  if (fromSec) return fromSec;
  const fromProfile = opts.ultimaOrganizacaoId?.trim();
  if (fromProfile) return fromProfile;
  return LEGACY_ORGANIZACAO_ID;
}

/** Garante `organizacao_id` no payload do POPI. */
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
  if (popi.organizacao_id === orgId) return popi;
  return { ...popi, organizacao_id: orgId };
}
