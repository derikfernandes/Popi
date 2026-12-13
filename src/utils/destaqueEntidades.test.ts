import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType } from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo } from "./catalogoEntidades";
import { montarIndiceDeDestaques, segmentarTexto } from "./destaqueEntidades";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

const EMPRESA = "org-emplog-mxjng87z";
const PREFEITURA = "org-prefeitura-sjc";
const POP = "pop-1";

function ent(
  tipo: KnowledgeEntityType,
  id: string,
  nome: string,
  extra: Partial<EntidadeCatalogo> = {},
  org = PREFEITURA
): EntidadeCatalogo {
  const base = criarEntidadeCatalogo(
    { tipo, id, nome, nomeNormalizado: id, definicao: "d", popiId: POP, secretariaId: "sec-1" },
    { organizacaoId: org, uid: "u1", agoraIso: "2026-03-01T10:00:00.000Z" }
  );
  return { ...base, ...extra };
}

function indice(entidades: EntidadeCatalogo[], org: string = PREFEITURA, popiId = POP) {
  return montarIndiceDeDestaques(agruparCatalogoPorTipo(entidades), { popiId, organizacaoId: org });
}

function destacados(texto: string, ind: ReturnType<typeof indice>): string[] {
  return segmentarTexto(texto, ind)
    .filter((t) => t.alvos)
    .map((t) => t.texto);
}

console.log("\n== Destaque de entidades no texto do POP ==");

check("destaca nome e sinônimo, ignorando acento e caixa, e devolve o texto original", () => {
  const ind = indice([ent("sistema", "sei", "Sistema Eletrônico de Informações", { sinonimos: ["SEI"] })]);
  const trechos = segmentarTexto("Registrar no sistema eletronico de informacoes e no sei.", ind);
  assert.deepEqual(
    trechos.filter((t) => t.alvos).map((t) => t.texto),
    ["sistema eletronico de informacoes", "sei"]
  );
  assert.equal(trechos.map((t) => t.texto).join(""), "Registrar no sistema eletronico de informacoes e no sei.");
});

check("só palavra inteira: não casa dentro de outras palavras", () => {
  const ind = indice([ent("setor", "compras", "Compras")]);
  assert.deepEqual(destacados("Compras e Comprasnet, descompras, Compra", ind), ["Compras"]);
});

check("sigla curta 'DCI' casa sozinha, mas não dentro de DCIA, ADCI ou DCI2", () => {
  const ind = indice([ent("setor", "dci", "Divisão de Controle Interno", { sinonimos: ["DCI"] })]);
  assert.deepEqual(destacados("Enviar à DCI. Depois à dci!", ind), ["DCI", "dci"]);
  assert.deepEqual(destacados("DCIA ADCI DCI2 (DCI)", ind), ["DCI"]);
});

check("não casa palavras separadas por vírgula ou ponto final", () => {
  const ind = indice([ent("setor", "saude-publica", "Saúde Pública")]);
  assert.deepEqual(destacados("Saúde Pública atende.", ind), ["Saúde Pública"]);
  assert.deepEqual(destacados("Cuidar da saúde, pública ou privada. Saúde. Pública.", ind), []);
});

check("sobreposição: vence o nome mais longo, qualquer que seja a ordem no texto", () => {
  const ind = indice([
    ent("setor", "saude", "Saúde"),
    ent("setor", "sec-saude", "Secretaria de Saúde"),
    ent("setor", "publica", "Saúde Pública"),
  ]);
  assert.deepEqual(destacados("Falar com a Secretaria de Saúde hoje", ind), ["Secretaria de Saúde"]);
  assert.deepEqual(destacados("Falar com a Saúde Pública hoje", ind), ["Saúde Pública"]);
  assert.deepEqual(destacados("A Saúde e a Secretaria de Saúde", ind), ["Saúde", "Secretaria de Saúde"]);
});

check("ambiguidade: o mesmo nome em duas entidades devolve as duas opções, sem repetir a mesma", () => {
  const ind = indice([
    ent("setor", "compras--sec-1", "Compras"),
    ent("cargo", "compras-cargo", "Compras", { sinonimos: ["Compras", "Suprimentos"] }),
  ]);
  const trecho = segmentarTexto("Falar com Compras.", ind).find((t) => t.alvos);
  assert.equal(trecho?.alvos?.length, 2);
  assert.deepEqual(trecho?.alvos?.map((a) => a.tipo).sort(), ["cargo", "setor"]);
  assert.equal(segmentarTexto("Suprimentos", ind).find((t) => t.alvos)?.alvos?.length, 1);
});

check("sinônimo igual ao nome da própria entidade não duplica a opção", () => {
  const ind = indice([ent("sistema", "sei", "SEI", { sinonimos: ["sei", "S.E.I."] })]);
  assert.equal(segmentarTexto("usar o SEI", ind).find((t) => t.alvos)?.alvos?.length, 1);
});

check("isolamento por organização: Empresa e Prefeitura nunca se misturam", () => {
  const daEmpresa = ent("sistema", "sap", "SAP", {}, EMPRESA);
  const daPrefeitura = ent("sistema", "sei", "SEI", {}, PREFEITURA);
  const ambas = [daEmpresa, daPrefeitura];
  assert.deepEqual(destacados("SAP e SEI", indice(ambas, PREFEITURA)), ["SEI"]);
  assert.deepEqual(destacados("SAP e SEI", indice(ambas, EMPRESA)), ["SAP"]);
  const mesmoNome = [ent("sistema", "x-emp", "Protocolo", {}, EMPRESA), ent("sistema", "x-pref", "Protocolo", {}, PREFEITURA)];
  const alvos = segmentarTexto("Protocolo", indice(mesmoNome, PREFEITURA)).find((t) => t.alvos)?.alvos;
  assert.equal(alvos?.length, 1);
  assert.equal(alvos?.[0].id, "x-pref");
  assert.equal(alvos?.[0].organizacaoId, PREFEITURA);
});

check("POP sem organização é tratado como o da Prefeitura (dados legados)", () => {
  const e = ent("sistema", "sei", "SEI", {}, PREFEITURA);
  const ind = montarIndiceDeDestaques(agruparCatalogoPorTipo([e]), { popiId: POP, organizacaoId: undefined });
  assert.deepEqual(destacados("SEI", ind), ["SEI"]);
});

check("só entram entidades ligadas a este POP (popi_ids contém o id)", () => {
  const outro = ent("sistema", "sei", "SEI", { popi_ids: ["pop-2"] });
  const deste = ent("sistema", "sap", "SAP", { popi_ids: ["pop-2", POP] });
  assert.deepEqual(destacados("SEI e SAP", indice([outro, deste])), ["SAP"]);
});

check("entidade mesclada não é destacada nem aparece como opção; vale o sinônimo da que ficou", () => {
  const fica = ent("setor", "financas", "Finanças", { sinonimos: ["Financeiro"] });
  const mesclada = ent("setor", "financeiro", "Financeiro", {
    status_registro: "mesclado",
    mesclado_em: { tipo: "setor", id: "financas" },
  });
  const so = indice([mesclada]);
  assert.deepEqual(destacados("Financeiro", so), []);
  const ind = indice([fica, mesclada]);
  const alvos = segmentarTexto("Financeiro", ind).find((t) => t.alvos)?.alvos;
  assert.equal(alvos?.length, 1);
  assert.equal(alvos?.[0].id, "financas");
});

check("entidade arquivada também fica de fora", () => {
  assert.deepEqual(destacados("Compras", indice([ent("setor", "compras", "Compras", { status_registro: "arquivado" })])), []);
});

check("a entidade 'procedimento' (o próprio POP) não é destacada", () => {
  const proc = ent("procedimento", POP, "Pagamento de fornecedores");
  assert.deepEqual(destacados("Pagamento de fornecedores", indice([proc])), []);
});

check("só usa o que veio no catálogo: risco/controle/dado que a pessoa não vê (fora do catálogo carregado) não aparecem", () => {
  const visivel = ent("risco", "atraso", "Atraso no pagamento");
  const ind = indice([visivel]);
  assert.deepEqual(destacados("Atraso no pagamento e Fraude documental", ind), ["Atraso no pagamento"]);
});

check("nomes com número e barra (legislação) e hífen (E-SAMS)", () => {
  const ind = indice([
    ent("legislacao", "lei", "Lei 1.234/2020"),
    ent("sistema", "esams", "E-SAMS"),
  ]);
  assert.deepEqual(destacados("Conforme Lei 1.234/2020 no e-sams.", ind), ["Lei 1.234/2020", "e-sams"]);
  assert.deepEqual(destacados("Lei 1234 e esams", ind), []);
});

check("termos muito curtos ou sem letra são ignorados", () => {
  const ind = indice([ent("atividade", "a", "A", { sinonimos: ["1", "12"] })]);
  assert.equal(ind.termos.size, 0);
  assert.deepEqual(destacados("A 1 12", ind), []);
});

check("texto sem entidades ou índice vazio devolve o texto inteiro", () => {
  assert.deepEqual(segmentarTexto("nada aqui", indice([])), [{ texto: "nada aqui" }]);
  assert.deepEqual(segmentarTexto("", indice([ent("setor", "x", "Compras")])), [{ texto: "" }]);
});

console.log(`\n${ok} verificações ok`);
