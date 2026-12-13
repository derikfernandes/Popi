import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType, KnowledgeRelationType } from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import { CONSULTA_PADRAO, consultarCatalogo } from "./consultaCatalogo.ts";
import { montarIndiceDeLigacoes } from "./explorarCatalogo.ts";
import { criarRelacao } from "./relacoesCatalogo.ts";
import {
  compararEntidades,
  filtrarHistorico,
  historicoDoCatalogo,
  paresDeDuplicatas,
  resumoPorTipo,
  totalDoResumo,
} from "./visaoCatalogo.ts";
import { lerLinkDeEntidade, linkEhDoCatalogo, montarLinkDeEntidade } from "./linkEntidade.ts";
import { KNOWLEDGE_ENTITY_TYPES } from "../types/intelligence.ts";

const agora = "2026-03-01T10:00:00.000Z";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

interface Extra {
  secretaria?: string;
  definicao?: string;
  sinonimos?: string[];
  popis?: string[];
  duplicataDe?: EntidadeCatalogo;
  validada?: boolean;
  status?: "ativo" | "arquivado" | "mesclado";
  atualizado?: string;
}

function ent(tipo: KnowledgeEntityType, nome: string, extra: Extra = {}): EntidadeCatalogo {
  const secretaria = extra.secretaria || "sec-1";
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id: idEntidadeCatalogo(tipo, nome, secretaria),
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: extra.definicao === undefined ? `Definição de ${nome}` : extra.definicao,
      popiId: "popi-1",
      secretariaId: secretaria,
    },
    { organizacaoId: "org-a", uid: "u1", agoraIso: agora }
  );
  const popis = extra.popis || ["p1"];
  return {
    ...base,
    sinonimos: extra.sinonimos || [],
    popi_ids: popis,
    total_popis: popis.length,
    status_registro: extra.status || "ativo",
    atualizado_em: extra.atualizado || agora,
    possivel_duplicata_de: extra.duplicataDe
      ? { id: extra.duplicataDe.id, tipo: extra.duplicataDe.tipo, nome: extra.duplicataDe.nome, motivo: "nomes parecidos" }
      : null,
    validacao: extra.validada ? montarValidacao("validar", { uid: "u9", nome: "Maria" }, agora) : base.validacao,
  };
}

function rel(de: EntidadeCatalogo, para: EntidadeCatalogo, tipo: KnowledgeRelationType) {
  return criarRelacao(
    {
      de: { tipo: de.tipo, id: de.id, nome: de.nome },
      para: { tipo: para.tipo, id: para.id, nome: para.nome },
      tipoRelacao: tipo,
      natureza: "documentada",
      descricao: "d",
      justificativa: "j",
      confianca: 0.8,
      evidencias: [],
      entrePopis: false,
      popiIds: ["popi-1"],
      secretariaIds: ["sec-1"],
    },
    { organizacaoId: "org-a", uid: "u1", agoraIso: agora, geradaPor: "analise_popi" }
  )!;
}

const sap = ent("sistema", "SAP", { validada: true, popis: ["p1", "p2", "p3"] });
const sapErp = ent("sistema", "SAP ERP", { definicao: "", popis: ["p2", "p3"], sinonimos: ["SAP"], duplicataDe: sap });
const planilha = ent("sistema", "Planilha", { popis: [] });
const compras = ent("setor", "Compras", { popis: ["p1"] });
const comprasMun = ent("setor", "Compras Municipais", { popis: ["p1"], duplicataDe: compras });
const antigo = ent("sistema", "SAP antigo", {
  status: "mesclado",
  atualizado: "2026-03-02T00:00:00.000Z",
});
const antigoFundido: EntidadeCatalogo = {
  ...antigo,
  mesclado_em: { tipo: "sistema", id: sap.id },
  fusao: {
    versao: 1,
    feita_em: "2026-03-05T00:00:00.000Z",
    feita_por_uid: "u9",
    feita_por_nome: "Maria",
    fica: { tipo: "sistema", id: sap.id, nome: "SAP" },
    sinonimos_adicionados: [],
    sinonimos_normalizados_adicionados: [],
    popis_adicionados: [],
    secretarias_adicionadas: [],
    relacoes: [],
  },
};
const extinto = ent("setor", "Setor extinto", { status: "arquivado", atualizado: "2026-02-01T00:00:00.000Z" });
const movida: EntidadeCatalogo = {
  ...ent("risco", "Fila de espera", { status: "arquivado", atualizado: "2026-02-15T00:00:00.000Z" }),
  reclassificado_para: { tipo: "controle", id: "fila-de-espera--sec-1" },
};
const controle = ent("controle", "Fila de espera");

const catalogo = agruparCatalogoPorTipo([sap, sapErp, planilha, compras, comprasMun, antigoFundido, extinto, movida, controle]);
const indice = montarIndiceDeLigacoes(
  catalogo,
  [rel(compras, sap, "UTILIZA"), rel(comprasMun, sap, "UTILIZA"), rel(compras, planilha, "UTILIZA")],
  "org-a"
);

console.log("== Visão geral por tipo ==");

check("conta ativas, situação, lacunas e duplicatas por tipo", () => {
  const resumo = resumoPorTipo(catalogo, indice);
  assert.equal(resumo.length, KNOWLEDGE_ENTITY_TYPES.length);
  const sistemas = resumo.find((r) => r.tipo === "sistema")!;
  assert.equal(sistemas.ativas, 3);
  assert.equal(sistemas.validadas, 1);
  assert.equal(sistemas.pendentes, 2);
  assert.equal(sistemas.semDefinicao, 1);
  assert.equal(sistemas.semPopi, 1);
  assert.equal(sistemas.duplicatas, 1);
  assert.equal(sistemas.noHistorico, 1);
  const setores = resumo.find((r) => r.tipo === "setor")!;
  assert.equal(setores.ativas, 2);
  assert.equal(setores.duplicatas, 1);
  assert.equal(setores.noHistorico, 1);
});

check("os números da visão geral batem com a lista filtrada", () => {
  const resumo = resumoPorTipo(catalogo, indice);
  for (const r of resumo) {
    const q = (extra: object) =>
      consultarCatalogo(catalogo, indice, { ...CONSULTA_PADRAO, tipos: [r.tipo], ...extra }).length;
    assert.equal(r.ativas, q({}), `ativas de ${r.tipo}`);
    assert.equal(r.validadas, q({ situacao: "validada" }));
    assert.equal(r.pendentes, q({ situacao: "pendente" }));
    assert.equal(r.rejeitadas, q({ situacao: "rejeitada" }));
    assert.equal(r.semDefinicao, q({ semDefinicao: true }));
    assert.equal(r.semRelacao, q({ semRelacao: true }));
    assert.equal(r.semPopi, q({ semPopi: true }));
    assert.equal(r.duplicatas, q({ situacao: "duplicata" }));
  }
});

check("total soma todos os tipos", () => {
  const total = totalDoResumo(resumoPorTipo(catalogo, indice));
  assert.equal(total.ativas, 6);
  assert.equal(total.duplicatas, 2);
  assert.equal(total.noHistorico, 3);
});

console.log("== Possíveis duplicatas de todos os tipos ==");

check("uma lista só, com pares de vários tipos, em ordem de tipo e nome", () => {
  const pares = paresDeDuplicatas(catalogo);
  assert.deepEqual(
    pares.map((p) => [p.entidade.tipo, p.entidade.nome, p.nomeDoAlvo]),
    [
      ["setor", "Compras Municipais", "Compras"],
      ["sistema", "SAP ERP", "SAP"],
    ]
  );
  assert.equal(pares[0].alvo?.id, compras.id);
  assert.equal(pares[0].motivo, "nomes parecidos");
});

check("par apontado nos dois sentidos aparece uma vez", () => {
  const sapApontando = { ...sap, possivel_duplicata_de: { id: sapErp.id, tipo: "sistema" as const, nome: "SAP ERP", motivo: "m" } };
  const cat = agruparCatalogoPorTipo([sapApontando, sapErp]);
  assert.equal(paresDeDuplicatas(cat).length, 1);
});

check("alvo fundido ou arquivado tira o aviso; alvo fora de vista mantém sem comparação", () => {
  const alvoFundido = { ...sap, status_registro: "mesclado" as const };
  assert.equal(paresDeDuplicatas(agruparCatalogoPorTipo([alvoFundido, sapErp])).length, 0);
  const semAlvo = paresDeDuplicatas(agruparCatalogoPorTipo([sapErp]));
  assert.equal(semAlvo.length, 1);
  assert.equal(semAlvo[0].alvo, null);
  assert.equal(semAlvo[0].nomeDoAlvo, "SAP");
});

console.log("== Comparar ==");

check("mostra o que as duas têm em comum", () => {
  const c = compararEntidades(sapErp, sap, indice);
  assert.deepEqual(c.popisEmComum, ["p2", "p3"]);
  assert.deepEqual(c.secretariasEmComum, ["sec-1"]);
  assert.deepEqual(c.sinonimosEmComum, ["sap"]);
  assert.equal(c.ligacoesA, 0);
  assert.equal(c.ligacoesB, 2);
  const pareSetores = compararEntidades(comprasMun, compras, indice);
  assert.deepEqual(pareSetores.ligadasAsDuas, ["SAP"]);
});

console.log("== Histórico ==");

check("separa fundidas, movidas e arquivadas, da mais nova para a mais antiga", () => {
  const h = historicoDoCatalogo(catalogo);
  assert.deepEqual(
    h.map((i) => [i.entidade.nome, i.evento]),
    [
      ["SAP antigo", "fundida"],
      ["Fila de espera", "movida"],
      ["Setor extinto", "arquivada"],
    ]
  );
  assert.equal(h[0].destino?.nome, "SAP");
  assert.equal(h[0].por, "Maria");
  assert.equal(h[0].quando, "2026-03-05T00:00:00.000Z");
  assert.equal(h[1].destino?.tipo, "controle");
  assert.equal(h[1].destino?.nome, "Fila de espera");
  assert.equal(h[2].destino, null);
});

check("filtra por evento, tipo e busca", () => {
  const h = historicoDoCatalogo(catalogo);
  assert.equal(filtrarHistorico(h, { evento: "fundida", tipo: "", busca: "" }).length, 1);
  assert.equal(filtrarHistorico(h, { evento: "todos", tipo: "setor", busca: "" }).length, 1);
  assert.equal(filtrarHistorico(h, { evento: "todos", tipo: "", busca: "sap" }).length, 1);
  assert.equal(filtrarHistorico(h, { evento: "todos", tipo: "", busca: "" }).length, 3);
  assert.equal(filtrarHistorico(h, { evento: "movida", tipo: "setor", busca: "" }).length, 0);
});

check("renomeações aparecem no histórico e as ativas sem renomeação não", () => {
  const base = ent("setor", "Suprimentos");
  const renomeadaEnt: EntidadeCatalogo = {
    ...base,
    renomeada: {
      versao: 1,
      feita_em: "2026-03-09T00:00:00.000Z",
      feita_por_uid: "adm",
      feita_por_nome: "Ana",
      nome_anterior: "Compras",
      nome_normalizado_anterior: normalizeEntityStem("Compras", "setor"),
      nome_depois: "Suprimentos",
      nome_normalizado_depois: base.nome_normalizado,
      sinonimo_adicionado: "Compras",
      sinonimo_normalizado_adicionado: normalizeEntityStem("Compras", "setor"),
      validacao_anterior: base.validacao,
    },
  };
  const h = historicoDoCatalogo(agruparCatalogoPorTipo([renomeadaEnt, ent("setor", "Protocolo")]));
  assert.equal(h.length, 1);
  assert.equal(h[0].evento, "renomeada");
  assert.deepEqual(h[0].renomeacao, { de: "Compras", para: "Suprimentos" });
  assert.equal(h[0].por, "Ana");
  assert.equal(filtrarHistorico(h, { evento: "renomeada", tipo: "", busca: "compras" }).length, 1);
  assert.equal(filtrarHistorico(h, { evento: "fundida", tipo: "", busca: "" }).length, 0);
});

console.log("== Link permanente ==");

check("monta e lê o link, incluindo ids com caracteres especiais", () => {
  const link = { organizacaoId: "org-emplog-mxjng87z", tipo: "sistema" as const, id: "sap erp--sec/1&x=y" };
  const url = montarLinkDeEntidade(link);
  assert.equal(url.startsWith("/inteligencia?"), true);
  const search = url.slice(url.indexOf("?"));
  assert.equal(linkEhDoCatalogo(search), true);
  assert.deepEqual(lerLinkDeEntidade(search), link);
});

check("link malformado ou de tipo desconhecido é ignorado", () => {
  assert.equal(lerLinkDeEntidade(""), null);
  assert.equal(lerLinkDeEntidade("?vista=grafo&org=a&tipo=sistema&id=x"), null);
  assert.equal(lerLinkDeEntidade("?vista=catalogo&org=a&tipo=outra&id=x"), null);
  assert.equal(lerLinkDeEntidade("?vista=catalogo&org=a&tipo=sistema"), null);
  assert.equal(lerLinkDeEntidade("?vista=catalogo&tipo=sistema&id=x"), null);
  assert.equal(lerLinkDeEntidade(`?vista=catalogo&org=a&tipo=sistema&id=${"x".repeat(400)}`), null);
});

check("o link de uma organização carrega a organização, para não abrir na outra", () => {
  const a = lerLinkDeEntidade(montarLinkDeEntidade({ organizacaoId: "org-emplog-mxjng87z", tipo: "setor", id: "x" }).replace("/inteligencia", ""));
  const b = lerLinkDeEntidade(montarLinkDeEntidade({ organizacaoId: "org-prefeitura-sjc", tipo: "setor", id: "x" }).replace("/inteligencia", ""));
  assert.equal(a?.organizacaoId, "org-emplog-mxjng87z");
  assert.equal(b?.organizacaoId, "org-prefeitura-sjc");
  assert.notEqual(a?.organizacaoId, b?.organizacaoId);
});

console.log(`${ok} verificações das visões do catálogo passaram.`);
