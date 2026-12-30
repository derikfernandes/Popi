import assert from "node:assert/strict";
import { comNumeracaoAtual, numeracaoAoSalvar } from "./sequentialNumber.ts";
import type { POPI, Secretaria } from "../types";

const agora = "2026-05-10T12:00:00.000Z";

const secretarias: Secretaria[] = ["Saúde", "Gestão"].map((name, i) => ({
  id: `sec-${i + 1}`,
  name,
  official_name: name,
  acronym: name.slice(0, 2),
  active: true,
  created_at: agora,
  updated_at: agora,
  organizacao_id: "org-a",
}));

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
const popis = [popi("popi-0", 6, 2026), de2026];
const base = { secretarias, popis, secretariaId: "sec-1" };

// Editar em 2027 um POPI de 2026 mantém ano, sequência e número (as rules recusam a troca).
assert.deepEqual(
  numeracaoAoSalvar({ ...base, isNew: false, existing: de2026, anoAtual: 2027 }),
  { report_number: "Secretaria Saúde - Nº 007 - 2026", sequential_number: 7, year: 2026 }
);

// Trocar a secretaria na edição também não renumera.
assert.deepEqual(
  numeracaoAoSalvar({ ...base, secretariaId: "sec-2", isNew: false, existing: de2026, anoAtual: 2027 }),
  { report_number: "Secretaria Saúde - Nº 007 - 2026", sequential_number: 7, year: 2026 }
);

// Criar no mesmo ano continua a sequência; em ano novo ou em outra secretaria, recomeça do 001.
assert.deepEqual(
  numeracaoAoSalvar({ ...base, isNew: true, existing: undefined, anoAtual: 2026 }),
  { report_number: "Secretaria Saúde - Nº 008 - 2026", sequential_number: 8, year: 2026 }
);
assert.deepEqual(
  numeracaoAoSalvar({ ...base, isNew: true, existing: undefined, anoAtual: 2027 }),
  { report_number: "Secretaria Saúde - Nº 001 - 2027", sequential_number: 1, year: 2027 }
);
assert.deepEqual(
  numeracaoAoSalvar({ ...base, secretariaId: "sec-2", isNew: true, existing: undefined, anoAtual: 2026 }),
  { report_number: "Secretaria Gestão - Nº 001 - 2026", sequential_number: 1, year: 2026 }
);

// Restaurar uma versão gravada com o ano errado volta o conteúdo, mas mantém a numeração atual.
const snapshotComAnoErrado = { ...de2026, title: "Título antigo", year: 2027 };
const restaurado = comNumeracaoAtual(snapshotComAnoErrado, de2026);
assert.equal(restaurado.title, "Título antigo");
assert.equal(restaurado.year, 2026);
assert.equal(restaurado.sequential_number, 7);
assert.equal(restaurado.report_number, de2026.report_number);
assert.equal(comNumeracaoAtual(snapshotComAnoErrado, undefined), snapshotComAnoErrado);

console.log("sequentialNumber: ok");
