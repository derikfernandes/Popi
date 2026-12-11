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

/** Organização que recebe dados legados sem `organizacao_id` (igual a src/utils/orgIsolation.ts). */
export const LEGACY_ORGANIZACAO_ID = "org-prefeitura-sjc";

/**
 * Exige que todos os itens pertençam à MESMA organização.
 * Item sem `organizacao_id` conta como legado (organização inicial), então um
 * legado misturado com outra organização também é recusado.
 */
export function requireSingleOrganizacaoId(
  items: Array<{ organizacao_id?: string | null }>,
  label = "itens"
): string {
  if (items.length === 0) {
    throw new OrgMixError(`Nenhum ${label} informado.`);
  }
  const ids = new Set(
    items.map((i) =>
      typeof i.organizacao_id === "string" && i.organizacao_id.trim()
        ? i.organizacao_id.trim()
        : LEGACY_ORGANIZACAO_ID
    )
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
