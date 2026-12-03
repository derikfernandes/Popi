/**
 * Guarda de organização única em payloads da API Intelligence.
 * Impede mistura acidental entre organizações (defesa no servidor).
 */

export class OrgMixError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "OrgMixError";
  }
}

/** Exige que todos os itens tenham o mesmo `organizacao_id` não vazio. */
export function requireSingleOrganizacaoId(
  items: Array<{ organizacao_id?: string | null }>,
  label = "itens"
): string {
  const ids = new Set(
    items
      .map((i) => (typeof i.organizacao_id === "string" ? i.organizacao_id.trim() : ""))
      .filter(Boolean)
  );
  if (ids.size === 0) {
    throw new OrgMixError(
      `Todos os ${label} precisam ter organizacao_id. Atualize o cliente ou rode a migração.`
    );
  }
  if (ids.size > 1) {
    throw new OrgMixError(
      `Payload mistura organizações distintas (${Array.from(ids).join(", ")}).`
    );
  }
  return Array.from(ids)[0];
}

export function withOrganizacaoId<T extends Record<string, unknown>>(
  doc: T,
  organizacaoId: string
): T & { organizacao_id: string } {
  return { ...doc, organizacao_id: organizacaoId };
}
