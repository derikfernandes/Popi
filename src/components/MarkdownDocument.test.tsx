import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType } from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo } from "../utils/catalogoEntidades";
import { montarIndiceDeDestaques, segmentarTexto } from "../utils/destaqueEntidades";
import { lerLinkDeEntidade } from "../utils/linkEntidade";
import DestaqueDeEntidade from "./DestaqueDeEntidade";
import MarkdownDocument from "./MarkdownDocument";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

const PREFEITURA = "org-prefeitura-sjc";
const EMPRESA = "org-emplog-mxjng87z";
const POP = "pop-1";

function ent(tipo: KnowledgeEntityType, id: string, nome: string, extra: Partial<EntidadeCatalogo> = {}, org = PREFEITURA) {
  return {
    ...criarEntidadeCatalogo(
      { tipo, id, nome, nomeNormalizado: id, definicao: "d", popiId: POP, secretariaId: "sec-1" },
      { organizacaoId: org, uid: "u1", agoraIso: "2026-03-01T10:00:00.000Z" }
    ),
    ...extra,
  };
}

const indice = (lista: EntidadeCatalogo[], org = PREFEITURA) =>
  montarIndiceDeDestaques(agruparCatalogoPorTipo(lista), { popiId: POP, organizacaoId: org });
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

const catalogo = [
  ent("sistema", "sei", "Sistema Eletrônico de Informações", { sinonimos: ["SEI"] }),
  ent("setor", "dci--sec-1", "Divisão de Controle Interno", { sinonimos: ["DCI"] }),
  ent("setor", "compras--sec-1", "Compras"),
  ent("cargo", "compras-cargo", "Compras"),
  ent("sistema", "sap", "SAP", {}, EMPRESA),
  ent("setor", "antigo", "Almoxarifado Velho", { status_registro: "mesclado", mesclado_em: { tipo: "setor", id: "dci--sec-1" } }),
];

console.log("\n== MarkdownDocument com destaques ==");

check("sem destaques, o texto sai como antes (sem links)", () => {
  const h = html(<MarkdownDocument content="Enviar à DCI pelo SEI." />);
  assert.doesNotMatch(h, /md-entidade/);
  assert.match(h, /Enviar à DCI pelo SEI\./);
});

check("nome e sigla viram link permanente do catálogo (o mesmo do detalhe da entidade)", () => {
  const h = html(<MarkdownDocument content="Enviar à DCI pelo SEI." destaques={indice(catalogo)} />);
  const links = [...h.matchAll(/<a href="([^"]+)" class="md-entidade"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  assert.equal(links.length, 2);
  const lido = links.map((l) => lerLinkDeEntidade(l.slice(l.indexOf("?"))));
  assert.deepEqual(lido.map((l) => [l?.tipo, l?.id, l?.organizacaoId]), [
    ["setor", "dci--sec-1", PREFEITURA],
    ["sistema", "sei", PREFEITURA],
  ]);
  assert.match(h, />DCI<\/a> pelo <a/);
});

check("funciona em negrito, itálico, lista, título e tabela", () => {
  const md = "# Uso da DCI\n\n**SEI** e _SEI_\n\n- passo com DCI\n\n| Campo | Valor |\n| --- | --- |\n| Sistema | SEI |";
  const h = html(<MarkdownDocument content={md} destaques={indice(catalogo)} />);
  assert.equal((h.match(/class="md-entidade"/g) || []).length, 5);
});

check("não destaca dentro de código em linha nem em bloco de código", () => {
  const md = "Use `SEI` na DCI.\n\n```\nSEI DCI Compras\n```";
  const h = html(<MarkdownDocument content={md} destaques={indice(catalogo)} />);
  assert.match(h, /<code class="md-inline-code">SEI<\/code>/);
  assert.match(h, /<pre class="md-pre"><code>SEI DCI Compras<\/code><\/pre>/);
  assert.equal((h.match(/class="md-entidade"/g) || []).length, 1);
});

check("não destaca dentro de outras palavras", () => {
  const h = html(<MarkdownDocument content="DCIA, SEIS e Comprasnet" destaques={indice(catalogo)} />);
  assert.doesNotMatch(h, /md-entidade/);
});

check("nome em duas entidades vira botão que mostra as opções (tipo de cada uma)", () => {
  const h = html(<MarkdownDocument content="Falar com Compras." destaques={indice(catalogo)} />);
  assert.match(h, /<button[^>]*class="md-entidade md-entidade-ambigua"[^>]*aria-expanded="false"[^>]*>Compras<\/button>/);
  assert.doesNotMatch(h, /destaque-opcoes/);
  const alvos = segmentarTexto("Compras", indice(catalogo)).find((t) => t.alvos)!.alvos!;
  const aberto = html(
    <DestaqueDeEntidade texto="Compras" alvos={alvos} abertoInicialmente secretariasPorId={new Map([["sec-1", "Secretaria de Finanças"]])} />
  );
  assert.match(aberto, /aria-expanded="true"/);
  assert.equal((aberto.match(/data-testid="destaque-opcao"/g) || []).length, 2);
  assert.match(aberto, /Cargo \/ Função · Secretaria de Finanças/);
  assert.match(aberto, /Setor \/ Departamento · Secretaria de Finanças/);
  assert.match(aberto, /tipo=cargo&amp;id=compras-cargo/);
  assert.match(aberto, /tipo=setor&amp;id=compras--sec-1/);
});

check("entidade de outra organização e entidade mesclada não aparecem", () => {
  const h = html(<MarkdownDocument content="SAP e Almoxarifado Velho" destaques={indice(catalogo)} />);
  assert.doesNotMatch(h, /md-entidade/);
  const daEmpresa = html(<MarkdownDocument content="SAP" destaques={indice(catalogo, EMPRESA)} />);
  assert.match(daEmpresa, /org=org-emplog-mxjng87z/);
  assert.doesNotMatch(daEmpresa, /org-prefeitura-sjc/);
});

console.log(`\n${ok} verificações ok`);
