import assert from "node:assert/strict";
import { isUsableExtractPayload, parseModelJson, repairTruncatedJson } from "./parseModelJson.ts";
import { thinkingConfigForModel } from "./vertexJsonConfig.ts";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

console.log("\n== parseModelJson ==");

check("JSON válido passa direto", () => {
  const parsed = parseModelJson('{"summary_digest":"ok","entities":[],"relations":[]}');
  assert.equal(parsed.repaired, false);
  assert.equal((parsed.value as any).summary_digest, "ok");
});

check("tira cerca de markdown", () => {
  const parsed = parseModelJson('```json\n{"a":1}\n```');
  assert.deepEqual(parsed.value, { a: 1 });
});

check("JSON cortado no meio da string é reparado", () => {
  const cortado =
    '{"summary_digest":"Resumo do procedimento.","entities":[{"local_id":"e1","name":"SEI","entity_type":"sistema","description":"Sistema usado no protocolo';
  const parsed = parseModelJson(cortado);
  assert.equal(parsed.repaired, true);
  assert.equal(isUsableExtractPayload(parsed.value), true);
  const entities = (parsed.value as any).entities;
  assert.equal(entities[0].name, "SEI");
});

check("JSON cortado depois de vírgula descarta o pedaço incompleto", () => {
  const cortado =
    '{"summary_digest":"Ok.","entities":[{"local_id":"e1","name":"Protocolo","entity_type":"atividade"},{"local_id":"e2","name":"SE';
  const parsed = parseModelJson(cortado);
  assert.equal(parsed.repaired, true);
  const entities = (parsed.value as any).entities;
  assert.ok(entities.length >= 1);
  assert.equal(entities[0].name, "Protocolo");
});

check("repairTruncatedJson devolve null quando não há JSON", () => {
  assert.equal(repairTruncatedJson("sem estrutura"), null);
});

check("thinking LOW no Gemini 3.5 Flash e budget 0 no 2.5 Flash", () => {
  assert.deepEqual(thinkingConfigForModel("gemini-3.5-flash", "fast"), { thinkingLevel: "LOW" });
  assert.deepEqual(thinkingConfigForModel("gemini-2.5-flash", "fast"), { thinkingBudget: 0 });
  assert.equal(thinkingConfigForModel("gemini-3.5-flash", undefined), undefined);
});

console.log(`\n${ok} verificações de JSON do modelo passaram.`);
