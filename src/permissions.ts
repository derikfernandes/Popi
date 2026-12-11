import {
  MembroOrganizacao,
  POPI,
  UserProfile,
  UserRole,
} from "./types";

/** Admin global da plataforma (`users.role == admin`). */
export function isGlobalAdmin(
  profile: UserProfile | null | undefined
): boolean {
  return !!profile && profile.active && profile.role === "admin";
}

/** @deprecated Use isGlobalAdmin ou isOrgAdmin. Mantido para compat. */
export function isAdminProfile(
  profile: UserProfile | null | undefined
): boolean {
  return isGlobalAdmin(profile);
}

export function isOrgAdmin(
  membro: MembroOrganizacao | null | undefined
): boolean {
  return !!membro && membro.active && membro.role === "admin";
}

export function isActiveUser(
  profile: UserProfile | null | undefined
): boolean {
  return !!profile && profile.active;
}

export function canApprovePopi(
  profile: UserProfile | null | undefined,
  membro?: MembroOrganizacao | null
): boolean {
  return isGlobalAdmin(profile) || isOrgAdmin(membro);
}

export function canManageUsers(
  profile: UserProfile | null | undefined,
  membro?: MembroOrganizacao | null
): boolean {
  return isGlobalAdmin(profile) || isOrgAdmin(membro);
}

export function canManageSecretarias(
  profile: UserProfile | null | undefined,
  membro?: MembroOrganizacao | null
): boolean {
  return isGlobalAdmin(profile) || isOrgAdmin(membro);
}

/** Prompts globais: só admin global (decisão D6 do plano). */
export function canManagePrompts(
  profile: UserProfile | null | undefined
): boolean {
  return isGlobalAdmin(profile);
}

/** Qualquer admin global cria/gerencia organizações (decisão do usuário). */
export function canManageOrganizacoes(
  profile: UserProfile | null | undefined
): boolean {
  return isGlobalAdmin(profile);
}

/** Acesso ao painel admin: global ou admin da organização ativa. */
export function canAccessAdminPanel(
  profile: UserProfile | null | undefined,
  membro?: MembroOrganizacao | null
): boolean {
  return (
    canManageOrganizacoes(profile) ||
    canManageSecretarias(profile, membro) ||
    canManageUsers(profile, membro) ||
    canManagePrompts(profile)
  );
}

export function canAccessSecretaria(
  profile: UserProfile | null | undefined,
  secretariaId: string,
  membro?: MembroOrganizacao | null
): boolean {
  if (!profile || !profile.active) return false;
  if (isGlobalAdmin(profile) || isOrgAdmin(membro)) return true;
  if (!membro) return false;
  return membro.secretaria_ids.includes(secretariaId);
}

export function filterPopisForUser(
  popis: POPI[],
  profile: UserProfile | null | undefined,
  membro?: MembroOrganizacao | null
): POPI[] {
  if (!profile || !profile.active) return [];
  if (isGlobalAdmin(profile) || isOrgAdmin(membro)) return popis;
  if (!membro) return [];
  const allowed = new Set(membro.secretaria_ids);
  return popis.filter((p) => allowed.has(p.secretaria_id));
}

/** Só admin global pode mover POPI entre organizações. */
export function canMovePopiOrganizacao(
  profile: UserProfile | null | undefined
): boolean {
  return isGlobalAdmin(profile);
}

export function roleLabel(role: UserRole): string {
  return role === "admin" ? "Administrador" : "Usuário";
}

export function orgRoleLabel(
  profile: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined
): string {
  if (isGlobalAdmin(profile)) return "Admin global";
  if (isOrgAdmin(membro)) return "Admin da organização";
  return roleLabel(membro?.role || profile?.role || "usuario");
}
