/**
 * Regras de separação total entre organizações.
 *
 * - Todo dado de trabalho (POPI, secretaria, Intelligence) pertence a UMA organização.
 * - Dados legados sem `organizacao_id` pertencem à organização inicial da migração
 *   (Prefeitura de São José dos Campos).
 * - Nenhuma entidade, relação, vínculo ou ligação pode unir POPIs de organizações
 *   diferentes, mesmo quando o nome da entidade é igual.
 */

/** Organização que recebe os dados legados sem `organizacao_id` (script de migração). */
export const LEGACY_ORGANIZACAO_ID = "org-prefeitura-sjc";

export function effectiveOrganizacaoId(
  value: string | null | undefined
): string {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : LEGACY_ORGANIZACAO_ID;
}

/** Verdadeiro quando o documento pertence à organização ativa. */
export function belongsToOrganizacao(
  docOrgId: string | null | undefined,
  activeOrgId: string | null | undefined
): boolean {
  if (!activeOrgId) return false;
  return effectiveOrganizacaoId(docOrgId) === activeOrgId;
}

export function filterByOrganizacao<T extends { organizacao_id?: string | null }>(
  items: T[],
  activeOrgId: string | null | undefined
): T[] {
  if (!activeOrgId) return [];
  return items.filter((item) => belongsToOrganizacao(item.organizacao_id, activeOrgId));
}

/**
 * Verdadeiro quando todos os POPIs informados existem no mapa e pertencem à
 * mesma organização. Usado para descartar qualquer ligação entre organizações.
 */
export function popiIdsShareSingleOrganizacao(
  popiIds: readonly string[] | undefined,
  popiOrgById: Map<string, string>
): boolean {
  if (!popiIds || popiIds.length === 0) return false;
  let org: string | null = null;
  for (const id of popiIds) {
    const current = popiOrgById.get(id);
    if (!current) return false;
    if (org === null) org = current;
    else if (org !== current) return false;
  }
  return true;
}
