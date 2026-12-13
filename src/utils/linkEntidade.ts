import { KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../types/intelligence";

/**
 * Link permanente de uma entidade do catálogo. Abre a aba Catálogo da inteligência já com a entidade
 * aberta. O link leva a organização: quem abre numa organização diferente da do link não vê a entidade
 * (cada organização tem o seu catálogo), só um aviso. O acesso continua sendo o das regras do banco.
 */

export const CAMINHO_DA_INTELIGENCIA = "/inteligencia";

export interface LinkDeEntidade {
  organizacaoId: string;
  tipo: KnowledgeEntityType;
  id: string;
}

const MAX_ID = 300;

export function montarLinkDeEntidade(link: LinkDeEntidade, caminho: string = CAMINHO_DA_INTELIGENCIA): string {
  const params = new URLSearchParams({ vista: "catalogo", org: link.organizacaoId, tipo: link.tipo, id: link.id });
  return `${caminho}?${params.toString()}`;
}

/** Endereço da aba Catálogo sem entidade aberta. */
export function linkDoCatalogo(caminho: string = CAMINHO_DA_INTELIGENCIA): string {
  return `${caminho}?vista=catalogo`;
}

export function linkEhDoCatalogo(search: string): boolean {
  return new URLSearchParams(search).get("vista") === "catalogo";
}

/** Lê `?vista=catalogo&org=...&tipo=...&id=...`. Devolve null se faltar algo ou o tipo não existir. */
export function lerLinkDeEntidade(search: string): LinkDeEntidade | null {
  const params = new URLSearchParams(search);
  if (params.get("vista") !== "catalogo") return null;
  const tipo = params.get("tipo") || "";
  const id = params.get("id") || "";
  const organizacaoId = params.get("org") || "";
  if (!(KNOWLEDGE_ENTITY_TYPES as readonly string[]).includes(tipo)) return null;
  if (!id || id.length > MAX_ID || !organizacaoId || organizacaoId.length > MAX_ID) return null;
  return { organizacaoId, tipo: tipo as KnowledgeEntityType, id };
}
