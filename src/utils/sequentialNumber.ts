import type { POPI, Secretaria } from "../types";

export function generateSequentialNumberAndReportNumber(
  secretarias: Secretaria[],
  popis: POPI[],
  secId: string,
  year: number
): { seq: number; reportNo: string } {
  const matchedSec = secretarias.find((s) => s.id === secId);
  const acronym = matchedSec ? matchedSec.name : "Geral";

  const matchedPopis = popis.filter(
    (p) => p.secretaria_id === secId && p.year === year
  );
  const maxSeq = matchedPopis.reduce(
    (max, curr) => (curr.sequential_number > max ? curr.sequential_number : max),
    0
  );
  const nextSeq = maxSeq + 1;

  const formattedNum = String(nextSeq).padStart(3, "0");
  const reportNo = `Secretaria ${acronym} - Nº ${formattedNum} - ${year}`;

  return { seq: nextSeq, reportNo };
}

export type NumeracaoPopi = Pick<POPI, "report_number" | "sequential_number" | "year">;

/**
 * Numeração a gravar ao salvar o formulário. O ano e a sequência são definidos na criação e
 * nunca mudam: as rules recusam a edição que troca qualquer um dos dois, mesmo na virada do ano.
 */
export function numeracaoAoSalvar(opts: {
  isNew: boolean;
  /** POPI em edição, como está salvo. */
  existing: NumeracaoPopi | undefined;
  secretarias: Secretaria[];
  popis: POPI[];
  secretariaId: string;
  anoAtual: number;
}): NumeracaoPopi {
  const { isNew, existing, secretarias, popis, secretariaId, anoAtual } = opts;
  if (isNew) {
    const { seq, reportNo } = generateSequentialNumberAndReportNumber(
      secretarias,
      popis,
      secretariaId,
      anoAtual
    );
    return { report_number: reportNo, sequential_number: seq, year: anoAtual };
  }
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
