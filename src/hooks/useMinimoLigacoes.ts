import { useCallback } from "react";
import { usePopIntelligence } from "../contexts/PopIntelligenceContext";
import { normalizarMinimoLigacoes } from "../utils/minimoLigacoes";

/**
 * Mínimo de ligações em uso na Central POP Intelligence. O valor mora nos filtros do grafo, então o
 * Catálogo e o Grafo mostram o mesmo número, e trocar de organização ou limpar os filtros zera o campo.
 */
export function useMinimoLigacoes() {
  const { filters, setFilters } = usePopIntelligence();
  const minimo = normalizarMinimoLigacoes(filters.minLigacoes);
  const setMinimo = useCallback(
    (valor: number) => setFilters((prev) => ({ ...prev, minLigacoes: normalizarMinimoLigacoes(valor) })),
    [setFilters]
  );
  return { minimo, setMinimo };
}
