import type { CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo";
import {
  ENTITY_TYPE_META,
  KNOWLEDGE_ENTITY_TYPES,
  TIPO_TODOS,
  type KnowledgeEntityType,
  type RegraMinimoLigacoes,
  type TipoDaRegraDeLigacoes,
} from "../types/intelligence";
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

// --- Regras por tipo de entidade ------------------------------------------------------------------

export { TIPO_TODOS };
export type { RegraMinimoLigacoes, TipoDaRegraDeLigacoes };

function tipoDeRegraValido(tipo: unknown): tipo is TipoDaRegraDeLigacoes {
  return tipo === TIPO_TODOS || (KNOWLEDGE_ENTITY_TYPES as readonly unknown[]).includes(tipo);
}

/**
 * Limpa uma lista de regras vinda de fora: ignora tipo desconhecido e mínimo vazio, 0 ou inválido, e
 * deixa uma regra só por tipo (a última vence). A ordem em que as regras foram criadas é mantida.
 */
export function normalizarRegrasDeLigacoes(valor: unknown): RegraMinimoLigacoes[] {
  if (!Array.isArray(valor)) return [];
  const porTipo = new Map<TipoDaRegraDeLigacoes, RegraMinimoLigacoes>();
  for (const item of valor) {
    if (!item || typeof item !== "object") continue;
    const { tipo, minimo } = item as Partial<RegraMinimoLigacoes>;
    if (!tipoDeRegraValido(tipo)) continue;
    const n = normalizarMinimoLigacoes(minimo);
    if (n === 0) continue;
    porTipo.set(tipo, { tipo, minimo: n });
  }
  return [...porTipo.values()];
}

/** Cria a regra do tipo ou troca o mínimo se ela já existe. Mínimo vazio ou 0 tira a regra. */
export function definirRegraDeLigacoes(
  regras: readonly RegraMinimoLigacoes[],
  tipo: TipoDaRegraDeLigacoes,
  minimo: unknown
): RegraMinimoLigacoes[] {
  const n = normalizarMinimoLigacoes(minimo);
  const jaExiste = regras.some((r) => r.tipo === tipo);
  if (n === 0) return removerRegraDeLigacoes(regras, tipo);
  if (!tipoDeRegraValido(tipo)) return normalizarRegrasDeLigacoes(regras);
  if (jaExiste) return normalizarRegrasDeLigacoes(regras.map((r) => (r.tipo === tipo ? { tipo, minimo: n } : r)));
  return normalizarRegrasDeLigacoes([...regras, { tipo, minimo: n }]);
}

export function removerRegraDeLigacoes(regras: readonly RegraMinimoLigacoes[], tipo: TipoDaRegraDeLigacoes): RegraMinimoLigacoes[] {
  return normalizarRegrasDeLigacoes(regras.filter((r) => r.tipo !== tipo));
}

export function regrasDeLigacoesLigadas(regras: readonly RegraMinimoLigacoes[] | undefined): boolean {
  return normalizarRegrasDeLigacoes(regras).length > 0;
}

/**
 * Mínimo que vale para entidades do tipo: a regra do próprio tipo e a de "Todos os tipos" valem juntas,
 * então prevalece a maior. 0 quando nenhuma regra alcança o tipo.
 */
export function minimoDoTipo(regras: readonly RegraMinimoLigacoes[] | undefined, tipo: KnowledgeEntityType): number {
  let minimo = 0;
  for (const r of normalizarRegrasDeLigacoes(regras)) {
    if (r.tipo === TIPO_TODOS || r.tipo === tipo) minimo = Math.max(minimo, r.minimo);
  }
  return minimo;
}

/** Tipos sem regra (e sem regra para todos) não são filtrados. */
export function passaRegrasDeLigacoes(
  contagem: number,
  tipo: KnowledgeEntityType,
  regras: readonly RegraMinimoLigacoes[] | undefined
): boolean {
  return passaMinimoDeLigacoes(contagem, minimoDoTipo(regras, tipo));
}

/** Mantém só os itens que cumprem as regras do tipo deles. Sem regras, devolve a lista como está. */
export function filtrarPorRegrasDeLigacoes<T>(
  itens: T[],
  regras: readonly RegraMinimoLigacoes[] | undefined,
  tipoDe: (item: T) => KnowledgeEntityType,
  contar: (item: T) => number
): T[] {
  if (!regrasDeLigacoesLigadas(regras)) return itens;
  const normalizadas = normalizarRegrasDeLigacoes(regras);
  return itens.filter((item) => passaRegrasDeLigacoes(contar(item), tipoDe(item), normalizadas));
}

export function nomeDoTipoDaRegra(tipo: TipoDaRegraDeLigacoes): string {
  if (tipo === TIPO_TODOS) return "Todos os tipos";
  return tipo === "entrada_saida" ? "Entradas e saídas" : ENTITY_TYPE_META[tipo].pluralLabel;
}

export function descreverMinimo(minimo: number): string {
  return minimo === 1 ? "pelo menos 1 relação ativa" : `pelo menos ${minimo} relações ativas`;
}

/** Texto único com todas as regras, para os avisos das telas: "Sistemas e Ferramentas: pelo menos 3 relações ativas". */
export function descreverRegrasDeLigacoes(regras: readonly RegraMinimoLigacoes[] | undefined): string {
  return normalizarRegrasDeLigacoes(regras)
    .map((r) => `${nomeDoTipoDaRegra(r.tipo)}: ${descreverMinimo(r.minimo)}`)
    .join("; ");
}
