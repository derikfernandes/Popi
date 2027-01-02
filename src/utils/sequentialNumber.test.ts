import assert from "node:assert/strict";
import {
  comNumeracaoAtual,
  maiorSequencia,
  novaNumeracao,
  numeracaoDaEdicao,
} from "./sequentialNumber.ts";
import type { POPI } from "../types";

const agora = "2026-05-10T12:00:00.000Z";

function popi(id: string, seq: number, year: number, secretariaId = "sec-1"): POPI {
  return {
    id,
    report_number: `Secretaria Saúde - Nº ${String(seq).padStart(3, "0")} - ${year}`,
    sequential_number: seq,
    year,
    secretaria_id: secretariaId,
    secretaria_name: "Saúde",
    organizacao_id: "org-a",
    title: id,
    department: "",
    division: "",
    status: "gerado",
    routine_category: "",
    improvement_categories: [],
    created_by: "u1",
    updated_by: "u1",
    created_at: agora,
    updated_at: agora,
    approved_at: null,
    archived_at: null,
  };
}

const de2026 = popi("popi-1", 7, 2026);

// Editar em 2027 um POPI de 2026 mantém ano, sequência e número (as rules recusam a troca).
assert.deepEqual(numeracaoDaEdicao(de2026, 2027), {
  report_number: "Secretaria Saúde - Nº 007 - 2026",
  sequential_number: 7,
  year: 2026,
});

// A maior sequência é por secretaria e ano, e não depende da ordem da lista.
const popis = [de2026, popi("popi-0", 6, 2026), popi("popi-2", 40, 2025), popi("popi-3", 12, 2026, "sec-2")];
assert.equal(maiorSequencia(popis, "sec-1", 2026), 7);
assert.equal(maiorSequencia(popis, "sec-2", 2026), 12);
assert.equal(maiorSequencia(popis, "sec-1", 2027), 0);

assert.deepEqual(novaNumeracao("Gestão", 1, 2027), {
  report_number: "Secretaria Gestão - Nº 001 - 2027",
  sequential_number: 1,
  year: 2027,
});
assert.equal(novaNumeracao("Gestão", 1234, 2027).report_number, "Secretaria Gestão - Nº 1234 - 2027");

// Restaurar uma versão gravada com o ano errado volta o conteúdo, mas mantém a numeração atual.
const snapshotComAnoErrado = { ...de2026, title: "Título antigo", year: 2027 };
const restaurado = comNumeracaoAtual(snapshotComAnoErrado, de2026);
assert.equal(restaurado.title, "Título antigo");
assert.equal(restaurado.year, 2026);
assert.equal(restaurado.sequential_number, 7);
assert.equal(restaurado.report_number, de2026.report_number);
assert.equal(comNumeracaoAtual(snapshotComAnoErrado, undefined), snapshotComAnoErrado);

console.log("sequentialNumber: ok");
