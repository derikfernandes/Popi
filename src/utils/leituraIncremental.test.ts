import assert from "node:assert/strict";
import {
  maxAtualizadoEm,
  mesclarPorId,
  MARGEM_CLOCK_SKEW_MS,
  podeTentarIncremental,
  subtrairSkewIso,
} from "./leituraIncremental.ts";

function check(nome: string, fn: () => void) {
  try {
    fn();
    console.log(`ok — ${nome}`);
  } catch (err) {
    console.error(`falhou — ${nome}`);
    throw err;
  }
}

check("skew subtrai a margem e preserva ISO", () => {
  const base = "2026-06-15T12:00:00.000Z";
  const comSkew = subtrairSkewIso(base);
  assert.equal(Date.parse(base) - Date.parse(comSkew), MARGEM_CLOCK_SKEW_MS);
});

check("incremental exige watermark e versão local atrás", () => {
  assert.equal(
    podeTentarIncremental({ versaoLocal: 3, versaoAtual: 5, watermark: "2026-01-01T00:00:00.000Z" }),
    true
  );
  assert.equal(
    podeTentarIncremental({ versaoLocal: 5, versaoAtual: 5, watermark: "2026-01-01T00:00:00.000Z" }),
    false
  );
  assert.equal(
    podeTentarIncremental({ versaoLocal: 3, versaoAtual: 5, watermark: null }),
    false
  );
  assert.equal(
    podeTentarIncremental({ versaoLocal: undefined, versaoAtual: 5, watermark: "x" }),
    false
  );
});

check("mesclarPorId substitui e acrescenta sem duplicar", () => {
  const base = [
    { id: "a", n: 1 },
    { id: "b", n: 1 },
  ];
  const delta = [
    { id: "b", n: 2 },
    { id: "c", n: 3 },
  ];
  const mesclado = mesclarPorId(base, delta);
  assert.equal(mesclado.length, 3);
  assert.equal(mesclado.find((x) => x.id === "b")?.n, 2);
  assert.equal(mesclado.find((x) => x.id === "c")?.n, 3);
});

check("maxAtualizadoEm escolhe o maior ISO", () => {
  assert.equal(
    maxAtualizadoEm(["2026-01-01T00:00:00.000Z", "2026-02-01T00:00:00.000Z", null]),
    "2026-02-01T00:00:00.000Z"
  );
  assert.equal(maxAtualizadoEm([null, undefined]), null);
});

console.log("leituraIncremental: ok");
