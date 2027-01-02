import type { POPI } from "../types";

export type NumeracaoPopi = Pick<POPI, "report_number" | "sequential_number" | "year">;

/** Maior sequência já usada pela secretaria no ano; 0 quando ainda não há POPI. */
export function maiorSequencia(popis: POPI[], secretariaId: string, ano: number): number {
  return popis
    .filter((p) => p.secretaria_id === secretariaId && p.year === ano)
    .reduce((maior, p) => Math.max(maior, p.sequential_number || 0), 0);
}

/** Numeração de um POPI que acabou de receber a sequência (criação ou troca de organização). */
export function novaNumeracao(nomeSecretaria: string, sequencia: number, ano: number): NumeracaoPopi {
  const numero = String(sequencia).padStart(3, "0");
  return {
    report_number: `Secretaria ${nomeSecretaria} - Nº ${numero} - ${ano}`,
    sequential_number: sequencia,
    year: ano,
  };
}

/**
 * Numeração a gravar ao editar. O ano e a sequência são definidos na criação e não mudam na
 * edição: as rules recusam a troca de qualquer um dos dois, mesmo na virada do ano.
 */
export function numeracaoDaEdicao(
  existing: NumeracaoPopi | undefined,
  anoAtual: number
): NumeracaoPopi {
  return {
    report_number: existing?.report_number || "",
    sequential_number: existing?.sequential_number || 1,
    year: existing?.year || anoAtual,
  };
}

/** Mantém no POPI restaurado a numeração atual, caso o snapshot da versão traga outra. */
export function comNumeracaoAtual(restaurado: POPI, atual: NumeracaoPopi | undefined): POPI {
  if (!atual) return restaurado;
  return {
    ...restaurado,
    report_number: atual.report_number,
    sequential_number: atual.sequential_number,
    year: atual.year,
  };
}
