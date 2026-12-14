import type { CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo";
import { KNOWLEDGE_ENTITY_TYPES } from "../types/intelligence";
import type { RelacaoCatalogo } from "../types/relacao";
import { ligacoesDaEntidade, montarIndiceDeLigacoes, type IndiceDeLigacoes } from "./explorarCatalogo";
import { chaveRef } from "./relacoesCatalogo";

/**
 * Filtro "mínimo de ligações": mostra só as entidades com pelo menos N relações ativas.
 *
 * Tudo é calculado em memória com o catálogo e as relações que a tela já carregou (nenhuma leitura
 * nova no banco). A organização e a visibilidade de Risco, Controle e Dado são as do índice de ligações.
 */

/** Teto para o campo: nenhuma entidade chega perto disto e evita números absurdos digitados sem querer. */
export const MAX_MINIMO_LIGACOES = 999;

/**
 * Lê o que a pessoa digitou ou o valor guardado. Vazio, 0, negativo, texto ou NaN = sem filtro (0).
 * Decimais são arredondados para baixo.
 */
export function normalizarMinimoLigacoes(valor: unknown): number {
  const numero = typeof valor === "number" ? valor : typeof valor === "string" ? Number(valor.trim().replace(",", ".")) : NaN;
  if (!Number.isFinite(numero) || numero <= 0) return 0;
  return Math.min(Math.floor(numero), MAX_MINIMO_LIGACOES);
}

export function minimoLigacoesLigado(minimo: number): boolean {
  return normalizarMinimoLigacoes(minimo) > 0;
}

/** Sem filtro (0) deixa passar tudo, até quem não tem nenhuma relação. */
export function passaMinimoDeLigacoes(contagem: number, minimo: number): boolean {
  const n = normalizarMinimoLigacoes(minimo);
  return n === 0 || contagem >= n;
}

/**
 * Quantas relações ativas a entidade tem. Entra na conta a relação ativa (não fundida) cuja outra ponta é
 * uma entidade ativa que a pessoa vê. Ficam de fora: a relação ligada a entidade arquivada ou fora do
 * catálogo, e a de Risco, Controle ou Dado que a pessoa não enxerga. Entidade fundida ou arquivada tem 0.
 */
export function contarLigacoesAtivas(
  indice: IndiceDeLigacoes,
  entidade: Pick<EntidadeCatalogo, "tipo" | "id" | "status_registro">
): number {
  if (entidade.status_registro !== "ativo") return 0;
  return ligacoesDaEntidade(indice, entidade).filter((l) => !l.oculta && l.outra.entidade !== null).length;
}

/**
 * Conta de uma vez todas as entidades ativas do catálogo (chave "tipo/id"), para telas que não têm o
 * índice de ligações. Relações de outra organização não entram.
 */
export function contagemDeLigacoesAtivas(
  catalogo: CatalogoPorTipo,
  relacoes: RelacaoCatalogo[],
  organizacaoId?: string
): Map<string, number> {
  const indice = montarIndiceDeLigacoes(catalogo, relacoes, organizacaoId);
  const contagem = new Map<string, number>();
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    for (const e of catalogo[tipo] || []) {
      if (organizacaoId && e.organizacao_id !== organizacaoId) continue;
      contagem.set(chaveRef(e), contarLigacoesAtivas(indice, e));
    }
  }
  return contagem;
}

/** Mantém só os itens com pelo menos `minimo` relações ativas. Mínimo vazio ou 0 devolve a lista como está. */
export function filtrarPorMinimoDeLigacoes<T>(itens: T[], minimo: number, contar: (item: T) => number): T[] {
  if (!minimoLigacoesLigado(minimo)) return itens;
  return itens.filter((item) => passaMinimoDeLigacoes(contar(item), minimo));
}
