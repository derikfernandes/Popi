import {
  formatarCatalogoParaAnalise,
  formatarCatalogoParaNomes,
  sanearContextoRecebido,
  type ContextoCatalogoIA,
  type FluxoCatalogo,
} from "../src/utils/catalogoContexto.js";
import { requireSingleOrganizacaoId } from "./orgGuard.js";

export const MARCADOR_CATALOGO = "{{catalogo_organizacao}}";

/**
 * Confere e limita o catálogo recebido do navegador. Recusa (OrgMixError, 400) quando o
 * catálogo é de outra organização que a do restante do payload; nunca mistura organizações.
 * Sem catálogo utilizável devolve null e o fluxo segue como antes.
 */
export function resolverContextoCatalogo(
  bruto: unknown,
  fluxo: FluxoCatalogo,
  organizacoesDoPayload: Array<{ organizacao_id?: string | null }>
): ContextoCatalogoIA | null {
  if (bruto === undefined || bruto === null) return null;
  const contexto = sanearContextoRecebido(bruto, fluxo);
  if (!contexto) return null;
  requireSingleOrganizacaoId(
    [...organizacoesDoPayload, { organizacao_id: contexto.organizacao_id }],
    "dados do catálogo e do procedimento"
  );
  return contexto;
}

export function blocoDoCatalogo(contexto: ContextoCatalogoIA | null, fluxo: FluxoCatalogo): string {
  if (!contexto) return "";
  return fluxo === "analise"
    ? formatarCatalogoParaAnalise(contexto)
    : formatarCatalogoParaNomes(contexto, fluxo);
}

/**
 * Coloca o bloco do catálogo no prompt: no marcador `{{catalogo_organizacao}}` quando o
 * prompt personalizado o tiver; senão, no fim (prompts antigos continuam funcionando).
 * Sem bloco, o marcador some e o prompt fica como estava.
 */
export function aplicarCatalogoAoPrompt(prompt: string, bloco: string): string {
  if (prompt.includes(MARCADOR_CATALOGO)) {
    return prompt.split(MARCADOR_CATALOGO).join(bloco);
  }
  return bloco ? `${prompt}\n\n${bloco}` : prompt;
}
