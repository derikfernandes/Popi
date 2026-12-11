import type { Organizacao, UserProfile } from "../types";
import { isGlobalAdmin } from "../permissions";
import { LEGACY_ORGANIZACAO_ID } from "./orgIsolation";

/**
 * Organização inicial (Prefeitura de São José dos Campos). Mesmos valores que o
 * script de migração grava em `organizacoes/org-prefeitura-sjc`.
 */
export const ORGANIZACAO_INICIAL: Organizacao = {
  id: LEGACY_ORGANIZACAO_ID,
  nome: "Prefeitura de São José dos Campos",
  nome_oficial: "Prefeitura Municipal de São José dos Campos",
  sigla: "PMSJC",
  tipo: "prefeitura",
  active: true,
  created_at: "1970-01-01T00:00:00.000Z",
  updated_at: "1970-01-01T00:00:00.000Z",
  created_by: "migration-script",
};

/**
 * Admin global sempre enxerga a organização inicial, mesmo que o documento
 * `organizacoes/org-prefeitura-sjc` ainda não exista (migração não rodou).
 * Nada é gravado: é só uma entrada em memória para a lista de organizações.
 */
export function withOrganizacaoInicialParaAdminGlobal(
  orgs: Organizacao[],
  profile: UserProfile | null | undefined
): Organizacao[] {
  if (!isGlobalAdmin(profile)) return orgs;
  if (orgs.some((o) => o.id === LEGACY_ORGANIZACAO_ID)) return orgs;
  return [ORGANIZACAO_INICIAL, ...orgs].sort((a, b) =>
    a.nome.localeCompare(b.nome, "pt-BR")
  );
}

export type OrgSelection =
  | { kind: "none" }
  | { kind: "choose" }
  | { kind: "org"; org: Organizacao };

/**
 * Escolhe a organização ativa:
 * 1. a preferida (última usada), se ainda estiver disponível;
 * 2. a única disponível;
 * 3. admin global: a organização inicial (onde estão os dados legados);
 * 4. senão, o usuário precisa escolher.
 */
export function selectActiveOrganizacao(opts: {
  orgs: Organizacao[];
  preferredId?: string | null;
  profile: UserProfile | null | undefined;
}): OrgSelection {
  const { orgs, preferredId, profile } = opts;
  if (orgs.length === 0) return { kind: "none" };

  const preferred = preferredId ? orgs.find((o) => o.id === preferredId) : null;
  if (preferred) return { kind: "org", org: preferred };

  if (orgs.length === 1) return { kind: "org", org: orgs[0] };

  if (isGlobalAdmin(profile)) {
    const initial = orgs.find((o) => o.id === LEGACY_ORGANIZACAO_ID);
    if (initial) return { kind: "org", org: initial };
  }
  return { kind: "choose" };
}

/**
 * Só o admin global pode listar coleções inteiras nas rules. É assim que ele
 * enxerga dados antigos SEM `organizacao_id` (o Firestore não casa documento
 * sem o campo com `where("organizacao_id", "==", ...)`).
 */
export function shouldIncludeLegacyDocs(
  profile: UserProfile | null | undefined,
  orgId: string
): boolean {
  return isGlobalAdmin(profile) && orgId === LEGACY_ORGANIZACAO_ID;
}
