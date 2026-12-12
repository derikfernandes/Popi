import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType, KnowledgeRelationType } from "../types/intelligence";
import type { RelacaoCatalogo } from "../types/relacao";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import {
  abrirNoHistorico,
  agruparLigacoes,
  comecarHistorico,
  contarLigacoesVisiveis,
  ligacoesDaEntidade,
  montarIndiceDeLigacoes,
  tiposDasOutrasPontas,
  voltarNoHistorico,
} from "./explorarCatalogo.ts";
import { criarRelacao } from "./relacoesCatalogo.ts";

const agora = "2026-03-01T10:00:00.000Z";
const pessoa = { uid: "u9", nome: "Maria" };

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(tipo: KnowledgeEntityType, nome: string, extra: { org?: string; secretarias?: string[] } = {}): EntidadeCatalogo {
  const secretarias = extra.secretarias || ["sec-1"];
  const id = idEntidadeCatalogo(tipo, nome, secretarias[0]);
  return criarEntidadeCatalogo(
    {
      tipo,
      id,
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: `Definição de ${nome}`,
      popiId: "popi-1",
      secretariaId: secretarias[0],
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
}

function rel(
  de: EntidadeCatalogo,
  para: EntidadeCatalogo,
  tipo: KnowledgeRelationType,
  extra: { org?: string; validada?: boolean } = {}
): RelacaoCatalogo {
  const r = criarRelacao(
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
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora, geradaPor: "analise_popi" }
  )!;
  return extra.validada ? { ...r, validacao: montarValidacao("validar", pessoa, agora) } : r;
}

const sap = ent("sistema", "SAP");
const planilha = ent("sistema", "Planilha de compras");
const compras = ent("setor", "Compras");
const fiscal = ent("setor", "Fiscal");
const risco = ent("risco", "Fraude em pagamentos");

console.log("== Explorar o catálogo: ligações ==");

check("a ligação aparece nas duas entidades, cada uma com a direção certa", () => {
  const catalogo = agruparCatalogoPorTipo([sap, compras]);
  const indice = montarIndiceDeLigacoes(catalogo, [rel(compras, sap, "UTILIZA")], "org-a");
  const doSetor = ligacoesDaEntidade(indice, compras);
  const doSistema = ligacoesDaEntidade(indice, sap);
  assert.equal(doSetor.length, 1);
  assert.equal(doSetor[0].direcao, "sai");
  assert.equal(doSetor[0].outra.nome, "SAP");
  assert.equal(doSistema.length, 1);
  assert.equal(doSistema[0].direcao, "chega");
  assert.equal(doSistema[0].outra.nome, "Compras");
  assert.equal(doSistema[0].outra.entidade?.id, compras.id);
});

check("relação arquivada, unida a outra ou de outra organização não aparece", () => {
  const catalogo = agruparCatalogoPorTipo([sap, compras]);
  const base = rel(compras, sap, "UTILIZA");
  const lista = [
    { ...base, id: "a", status_registro: "arquivado" as const },
    { ...base, id: "b", mesclado_em: { id: "outra" } },
    { ...base, id: "c", organizacao_id: "org-b" },
  ];
  const indice = montarIndiceDeLigacoes(catalogo, lista, "org-a");
  assert.equal(ligacoesDaEntidade(indice, sap).length, 0);
  assert.equal(contarLigacoesVisiveis(indice, compras), 0);
});

check("entidade fundida: a ligação aparece na que ficou, com o nome dela", () => {
  const velha = { ...ent("sistema", "SAP ERP"), status_registro: "mesclado" as const, mesclado_em: { tipo: "sistema" as const, id: sap.id } };
  const catalogo = agruparCatalogoPorTipo([sap, velha, compras]);
  const indice = montarIndiceDeLigacoes(catalogo, [rel(compras, velha, "UTILIZA")], "org-a");
  assert.equal(ligacoesDaEntidade(indice, velha).length, 0);
  const doSistema = ligacoesDaEntidade(indice, sap);
  assert.equal(doSistema.length, 1);
  const doSetor = ligacoesDaEntidade(indice, compras);
  assert.equal(doSetor[0].outra.nome, "SAP");
  assert.equal(doSetor[0].outra.entidade?.id, sap.id);
});

check("depois da fusão, ligação que ficaria de uma entidade para ela mesma é ignorada", () => {
  const velha = { ...ent("sistema", "SAP ERP"), status_registro: "mesclado" as const, mesclado_em: { tipo: "sistema" as const, id: sap.id } };
  const catalogo = agruparCatalogoPorTipo([sap, velha]);
  const indice = montarIndiceDeLigacoes(catalogo, [rel(sap, velha, "DEPENDE_DE")], "org-a");
  assert.equal(ligacoesDaEntidade(indice, sap).length, 0);
});

check("Risco que a pessoa não enxerga: a linha some, não conta e o aviso discreto liga", () => {
  const catalogo = agruparCatalogoPorTipo([compras]);
  const indice = montarIndiceDeLigacoes(catalogo, [rel(risco, compras, "IMPACTA"), rel(compras, sap, "UTILIZA")], "org-a");
  const grupos = agruparLigacoes(ligacoesDaEntidade(indice, compras));
  assert.equal(grupos.temOcultas, true);
  assert.equal(grupos.chega.length, 0);
  assert.equal(contarLigacoesVisiveis(indice, compras), 1);
  assert.equal(grupos.sai[0].ligacoes[0].outra.entidade, null);
  assert.equal(grupos.sai[0].ligacoes[0].outra.nome, "SAP");
});

check("Risco que a pessoa enxerga aparece normalmente e abre", () => {
  const catalogo = agruparCatalogoPorTipo([compras, risco]);
  const indice = montarIndiceDeLigacoes(catalogo, [rel(risco, compras, "IMPACTA")], "org-a");
  const grupos = agruparLigacoes(ligacoesDaEntidade(indice, compras));
  assert.equal(grupos.temOcultas, false);
  assert.equal(grupos.chega[0].ligacoes[0].outra.entidade?.id, risco.id);
});

console.log("== Explorar o catálogo: grupos e filtros ==");

check("agrupa por tipo de relação, separando o que sai do que chega, em ordem de nome", () => {
  const catalogo = agruparCatalogoPorTipo([compras, fiscal, sap, planilha]);
  const indice = montarIndiceDeLigacoes(
    catalogo,
    [rel(compras, planilha, "UTILIZA"), rel(compras, sap, "UTILIZA"), rel(fiscal, compras, "DEPENDE_DE")],
    "org-a"
  );
  const g = agruparLigacoes(ligacoesDaEntidade(indice, compras));
  assert.equal(g.total, 3);
  assert.equal(g.sai.length, 1);
  assert.equal(g.sai[0].rotulo, "Utiliza");
  assert.deepEqual(
    g.sai[0].ligacoes.map((l) => l.outra.nome),
    ["Planilha de compras", "SAP"]
  );
  assert.equal(g.chega.length, 1);
  assert.equal(g.chega[0].ligacoes[0].outra.nome, "Fiscal");
});

check("filtra pelo tipo da outra ponta e pela situação, e informa o total sem filtro", () => {
  const catalogo = agruparCatalogoPorTipo([compras, fiscal, sap]);
  const indice = montarIndiceDeLigacoes(
    catalogo,
    [rel(compras, sap, "UTILIZA", { validada: true }), rel(fiscal, compras, "DEPENDE_DE")],
    "org-a"
  );
  const todas = ligacoesDaEntidade(indice, compras);
  assert.deepEqual(tiposDasOutrasPontas(todas), ["setor", "sistema"]);
  const soSistemas = agruparLigacoes(todas, { tipoDaOutra: "sistema" });
  assert.equal(soSistemas.total, 1);
  assert.equal(soSistemas.totalSemFiltro, 2);
  const soPendentes = agruparLigacoes(todas, { situacao: "pendente" });
  assert.equal(soPendentes.total, 1);
  assert.equal(soPendentes.chega.length, 1);
  assert.equal(agruparLigacoes(todas, { tipoDaOutra: "sistema", situacao: "pendente" }).total, 0);
});

console.log("== Explorar o catálogo: trilha e Voltar ==");

check("abrir pela ligação acrescenta à trilha; voltar retira; repetir a mesma não duplica", () => {
  const a = { tipo: "setor" as const, id: "a" };
  const b = { tipo: "sistema" as const, id: "b" };
  let h = comecarHistorico(a);
  h = abrirNoHistorico(h, b);
  h = abrirNoHistorico(h, b);
  assert.deepEqual(h, [a, b]);
  h = voltarNoHistorico(h);
  assert.deepEqual(h, [a]);
  assert.deepEqual(voltarNoHistorico(h), [a]);
});

check("a trilha tem tamanho máximo", () => {
  let h = comecarHistorico({ tipo: "setor", id: "0" });
  for (let i = 1; i < 100; i++) h = abrirNoHistorico(h, { tipo: "setor", id: String(i) });
  assert.equal(h.length, 30);
  assert.equal(h[h.length - 1].id, "99");
});

console.log(`${ok} verificações de exploração do catálogo passaram.`);
