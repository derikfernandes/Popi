import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VisaoGeralCatalogo from "./VisaoGeralCatalogo";
import type { ResumoDoTipo } from "../../utils/visaoCatalogo";
import { KNOWLEDGE_ENTITY_TYPES } from "../../types/intelligence";

const resumo: ResumoDoTipo[] = KNOWLEDGE_ENTITY_TYPES.map((tipo) => ({
  tipo,
  ativas: tipo === "sistema" ? 4 : 0,
  validadas: tipo === "sistema" ? 1 : 0,
  pendentes: tipo === "sistema" ? 3 : 0,
  rejeitadas: 0,
  semDefinicao: tipo === "sistema" ? 2 : 0,
  semRelacao: 0,
  semPopi: 0,
  duplicatas: tipo === "sistema" ? 1 : 0,
  noHistorico: 0,
}));

const html = renderToStaticMarkup(
  <VisaoGeralCatalogo
    resumo={resumo}
    quantidadeDePares={1}
    quantidadeNoHistorico={2}
    aoAbrirTipo={() => {}}
    aoVerDuplicatas={() => {}}
    aoVerHistorico={() => {}}
  />
);

assert.ok(html.includes('data-testid="visao-geral-sistema-todas"'), "número de ativas é clicável");
assert.ok(html.includes('data-testid="visao-geral-sistema-semDefinicao"'), "lacuna é clicável");
assert.ok(!html.includes('data-testid="visao-geral-risco-todas"'), "zero não vira botão");
assert.ok(html.includes("1 possível duplicata"), "mostra o total de pares no singular");
assert.ok(html.includes("2 no histórico"));
assert.ok(!/fase/i.test(html), "sem jargão");
assert.ok(!html.includes("visao-geral-minimo-ligacoes"), "sem filtro, sem aviso");

const comFiltro = renderToStaticMarkup(
  <VisaoGeralCatalogo
    resumo={resumo}
    quantidadeDePares={1}
    quantidadeNoHistorico={2}
    regrasLigacoes={[{ tipo: "sistema", minimo: 3 }]}
    aoAbrirTipo={() => {}}
    aoVerDuplicatas={() => {}}
    aoVerHistorico={() => {}}
  />
);
assert.ok(comFiltro.includes('data-testid="visao-geral-minimo-ligacoes"'), "avisa que os números estão filtrados");
assert.ok(comFiltro.includes("Sistemas e Ferramentas: pelo menos 3 relações ativas"));
assert.ok(comFiltro.includes("Tipos sem regra não são filtrados"));
assert.ok(renderToStaticMarkup(
  <VisaoGeralCatalogo resumo={resumo} quantidadeDePares={0} quantidadeNoHistorico={0} regrasLigacoes={[{ tipo: "todos", minimo: 1 }]} aoAbrirTipo={() => {}} aoVerDuplicatas={() => {}} aoVerHistorico={() => {}} />
).includes("Todos os tipos: pelo menos 1 relação ativa"), "singular");
console.log("Visão geral: renderização ok.");
