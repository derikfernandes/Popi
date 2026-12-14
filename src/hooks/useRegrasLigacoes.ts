import { useCallback, useMemo } from "react";
import { usePopIntelligence } from "../contexts/PopIntelligenceContext";
import type { TipoDaRegraDeLigacoes } from "../types/intelligence";
import { definirRegraDeLigacoes, normalizarRegrasDeLigacoes, removerRegraDeLigacoes } from "../utils/minimoLigacoes";

/**
 * Regras de "mínimo de ligações por tipo" em uso na Central POP Intelligence. As regras moram nos filtros do
 * grafo, então o Catálogo e o Grafo mostram as mesmas, e trocar de organização ou limpar os filtros zera tudo.
 */
export function useRegrasLigacoes() {
  const { filters, setFilters } = usePopIntelligence();
  const regras = useMemo(() => normalizarRegrasDeLigacoes(filters.regrasLigacoes), [filters.regrasLigacoes]);
  const adicionar = useCallback(
    (tipo: TipoDaRegraDeLigacoes, minimo: number) =>
      setFilters((prev) => ({ ...prev, regrasLigacoes: definirRegraDeLigacoes(prev.regrasLigacoes, tipo, minimo) })),
    [setFilters]
  );
  const remover = useCallback(
    (tipo: TipoDaRegraDeLigacoes) =>
      setFilters((prev) => ({ ...prev, regrasLigacoes: removerRegraDeLigacoes(prev.regrasLigacoes, tipo) })),
    [setFilters]
  );
  const limpar = useCallback(() => setFilters((prev) => ({ ...prev, regrasLigacoes: [] })), [setFilters]);
  return { regras, adicionar, remover, limpar };
}
