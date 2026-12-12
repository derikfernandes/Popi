import assert from "node:assert/strict";
import {
  ENTITY_DISAMBIGUATION_GROUPS,
  ENTITY_TYPE_DEFINITIONS,
  ENTITY_TYPE_SHORT_LABEL,
  formatEntityTypeTooltip,
} from "./entityTypeDefinitions.ts";
import { ENTITY_TYPE_META, KNOWLEDGE_ENTITY_TYPES } from "../types/intelligence.ts";
import {
  EXTRACTABLE_ENTITY_TYPES,
  buildEntityDisambiguationGuide,
  buildEntityTypeGuide,
  buildExtractPopiPrompt,
} from "./intelligencePromptGuide.ts";

assert.equal(KNOWLEDGE_ENTITY_TYPES.length, 14, "são 14 tipos");
assert.ok(
  !(KNOWLEDGE_ENTITY_TYPES as readonly string[]).includes("entrada") &&
    !(KNOWLEDGE_ENTITY_TYPES as readonly string[]).includes("saida"),
  "Entrada e Saída são um tipo só (entrada_saida)"
);

const termosProibidos = [/fase\s+[ab]\b/i, /data architecture/i, /an[aá]lise de dados/i];

for (const type of KNOWLEDGE_ENTITY_TYPES) {
  const def = ENTITY_TYPE_DEFINITIONS[type];
  assert.ok(def, `definição de ${type}`);
  assert.ok(def.definicao.length >= 30 && def.definicao.length <= 260, `${type}: definição curta`);
  assert.ok(def.perguntaTeste.trim().endsWith("?"), `${type}: pergunta-teste termina com ?`);
  assert.ok(def.exemplos.length >= 2, `${type}: pelo menos 2 exemplos`);
  assert.ok(def.naoConfundirCom.length > 10, `${type}: diz do que diferenciar`);
  assert.equal(ENTITY_TYPE_META[type].description, def.definicao, `${type}: legenda usa a mesma definição`);
  assert.ok(ENTITY_TYPE_SHORT_LABEL[type].length > 0, `${type}: rótulo curto`);

  const tooltip = formatEntityTypeTooltip(type, ENTITY_TYPE_META[type].label);
  assert.ok(tooltip.includes(def.definicao) && tooltip.includes(def.perguntaTeste), `${type}: dica completa`);

  const todoTexto = [def.definicao, def.perguntaTeste, def.naoConfundirCom, ...def.exemplos].join(" ");
  for (const re of termosProibidos) assert.ok(!re.test(todoTexto), `${type}: sem jargão (${re})`);
}

assert.equal(ENTITY_TYPE_SHORT_LABEL.entrada_saida, "Entrada/Saída");
assert.ok(
  ENTITY_TYPE_DEFINITIONS.entrada_saida.definicao.includes("entrada") &&
    ENTITY_TYPE_DEFINITIONS.entrada_saida.definicao.includes("saída"),
  "Entrada/Saída explica as duas pontas"
);

const gruposEsperados = [
  ["procedimento", "processo", "atividade"],
  ["setor", "cargo", "responsabilidade"],
  ["documento", "dado", "entrada_saida"],
  ["risco", "controle"],
];
for (const esperado of gruposEsperados) {
  assert.ok(
    ENTITY_DISAMBIGUATION_GROUPS.some((g) => esperado.every((t) => (g.tipos as readonly string[]).includes(t))),
    `existe regra de diferença para ${esperado.join(", ")}`
  );
}

const guiaTipos = buildEntityTypeGuide();
for (const type of EXTRACTABLE_ENTITY_TYPES) {
  const def = ENTITY_TYPE_DEFINITIONS[type];
  assert.ok(guiaTipos.includes(def.definicao), `prompt tem a definição de ${type}`);
  assert.ok(guiaTipos.includes(def.perguntaTeste), `prompt tem a pergunta-teste de ${type}`);
}
assert.ok(guiaTipos.includes("subtype 'entrada'") && guiaTipos.includes("'saida'"), "prompt explica o papel entrada/saída");

const guiaDiferencas = buildEntityDisambiguationGuide();
for (const g of ENTITY_DISAMBIGUATION_GROUPS) assert.ok(guiaDiferencas.includes(g.titulo));

const prompt = buildExtractPopiPrompt("{{popi_context}}");
assert.ok(prompt.includes(guiaTipos) && prompt.includes(guiaDiferencas), "prompt usa as definições");
for (const re of termosProibidos) assert.ok(!re.test(prompt), `prompt sem jargão (${re})`);

console.log("entityTypeDefinitions.test.ts: OK");
