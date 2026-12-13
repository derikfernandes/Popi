import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType, KnowledgeRelationType } from "../types/intelligence";
import { KNOWLEDGE_ENTITY_TYPES } from "../types/intelligence.ts";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import {
  CONSULTA_PADRAO,
  consultarCatalogo,
  contarFiltrosLigados,
  contarPorTipo,
  secretariasDoCatalogo,
  type ConsultaCatalogo,
} from "./consultaCatalogo.ts";
import { montarIndiceDeLigacoes } from "./explorarCatalogo.ts";
import { criarRelacao } from "./relacoesCatalogo.ts";

const agora = "2026-03-01T10:00:00.000Z";

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

interface Extra {
  org?: string;
  secretaria?: string;
  definicao?: string;
  sinonimos?: string[];
  popis?: number;
  uso?: string;
  duplicataDe?: EntidadeCatalogo;
  validada?: boolean;
  status?: "ativo" | "arquivado" | "mesclado";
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
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  const popis = extra.popis ?? 1;
  return {
    ...base,
    sinonimos: extra.sinonimos || [],
    popi_ids: Array.from({ length: popis }, (_, i) => `p${i}`),
    total_popis: popis,
    ultimo_uso_em: extra.uso || agora,
    status_registro: extra.status || "ativo",
    possivel_duplicata_de: extra.duplicataDe
      ? { id: extra.duplicataDe.id, tipo: extra.duplicataDe.tipo, nome: extra.duplicataDe.nome, motivo: "parecido" }
      : null,
    validacao: extra.validada ? montarValidacao("validar", { uid: "u9", nome: "Maria" }, agora) : base.validacao,
  };
}

function rel(de: EntidadeCatalogo, para: EntidadeCatalogo, tipo: KnowledgeRelationType, org = "org-a") {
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
    { organizacaoId: org, uid: "u1", agoraIso: agora, geradaPor: "analise_popi" }
  )!;
}

const sap = ent("sistema", "SAP", { definicao: "Sistema de gestão da prefeitura", sinonimos: ["ERP Municipal"], popis: 5, uso: "2026-03-05T00:00:00.000Z" });
const planilha = ent("sistema", "Planilha de compras", { definicao: "", popis: 0, secretaria: "sec-2", uso: "2026-01-01T00:00:00.000Z" });
const compras = ent("setor", "Compras", { definicao: "Cuida da compra de materiais", popis: 3, validada: true, uso: "2026-02-01T00:00:00.000Z" });
const fiscal = ent("setor", "Fiscal", { popis: 2 });
const velho = ent("sistema", "SAP antigo", { status: "mesclado" });
const arquivado = ent("setor", "Setor extinto", { status: "arquivado" });
const dupla = ent("setor", "Compras Municipais", { duplicataDe: compras });

const catalogo = agruparCatalogoPorTipo([sap, planilha, compras, fiscal, velho, arquivado, dupla]);
const indice = montarIndiceDeLigacoes(
  catalogo,
  [rel(compras, sap, "UTILIZA"), rel(fiscal, sap, "UTILIZA"), rel(fiscal, compras, "DEPENDE_DE"), rel(fiscal, planilha, "UTILIZA", "org-b")],
  "org-a"
);
const todosOsTipos = [...KNOWLEDGE_ENTITY_TYPES];

function consultar(extra: Partial<ConsultaCatalogo> = {}) {
  return consultarCatalogo(catalogo, indice, { ...CONSULTA_PADRAO, tipos: todosOsTipos, ...extra });
}
const nomes = (linhas: ReturnType<typeof consultar>) => linhas.map((l) => l.entidade.nome);

console.log("== Consulta do catálogo: busca ==");

check("busca global acha por nome, sinônimo e definição, em todos os tipos", () => {
  assert.deepEqual(nomes(consultar({ busca: "sap" })), ["SAP"]);
  assert.deepEqual(nomes(consultar({ busca: "erp municipal" })), ["SAP"]);
  assert.deepEqual(nomes(consultar({ busca: "compra" })), ["Compras", "Compras Municipais", "Planilha de compras"].sort((a, b) => a.localeCompare(b, "pt-BR")));
  assert.deepEqual(nomes(consultar({ busca: "prefeitura" })), ["SAP"]);
});

check("a busca ignora acento e maiúscula, e exige todas as palavras", () => {
  assert.deepEqual(nomes(consultar({ busca: "SISTEMA GESTÃO" })), ["SAP"]);
  assert.deepEqual(nomes(consultar({ busca: "gestao sap" })), ["SAP"]);
  assert.deepEqual(nomes(consultar({ busca: "gestao fiscal" })), []);
});

check("agrupa por tipo, na ordem do catálogo, e conta por tipo", () => {
  const linhas = consultar({ busca: "compra", agruparPorTipo: true });
  const tipos = linhas.map((l) => l.entidade.tipo);
  assert.deepEqual([...new Set(tipos)], tipos.filter((t, i) => tipos.indexOf(t) === i));
  assert.equal(tipos[0] === "setor" || tipos[0] === "sistema", true);
  const primeiroSistema = tipos.indexOf("sistema");
  assert.equal(tipos.slice(primeiroSistema).every((t) => t === "sistema"), true);
  assert.deepEqual(contarPorTipo(linhas), { setor: 2, sistema: 1 });
});

check("com um só tipo, só procura nele", () => {
  assert.deepEqual(nomes(consultar({ tipos: ["setor"], busca: "compra" })), ["Compras", "Compras Municipais"]);
});

console.log("== Consulta do catálogo: filtros ==");

check("por padrão só entram as ativas; fundidas e arquivadas aparecem se pedido", () => {
  assert.equal(nomes(consultar()).includes("SAP antigo"), false);
  assert.equal(nomes(consultar()).includes("Setor extinto"), false);
  const todas = nomes(consultar({ incluirInativas: true }));
  assert.equal(todas.includes("SAP antigo"), true);
  assert.equal(todas.includes("Setor extinto"), true);
});

check("situação: validadas, a validar e possíveis duplicatas", () => {
  assert.deepEqual(nomes(consultar({ situacao: "validada" })), ["Compras"]);
  assert.equal(nomes(consultar({ situacao: "pendente" })).includes("Compras"), false);
  assert.deepEqual(nomes(consultar({ situacao: "duplicata" })), ["Compras Municipais"]);
});

check("duplicata cujo alvo já foi fundido deixa de valer", () => {
  const alvoFundido = { ...compras, status_registro: "mesclado" as const };
  const cat = agruparCatalogoPorTipo([alvoFundido, dupla]);
  const linhas = consultarCatalogo(cat, new Map(), { ...CONSULTA_PADRAO, tipos: todosOsTipos, situacao: "duplicata" });
  assert.equal(linhas.length, 0);
});

check("por secretaria", () => {
  assert.deepEqual(nomes(consultar({ secretariaId: "sec-2" })), ["Planilha de compras"]);
  assert.deepEqual(secretariasDoCatalogo(catalogo).sort(), ["sec-1", "sec-2"]);
});

check("sem definição, sem POPI e sem relação", () => {
  assert.deepEqual(nomes(consultar({ semDefinicao: true })), ["Planilha de compras"]);
  assert.deepEqual(nomes(consultar({ semPopi: true })), ["Planilha de compras"]);
  const semRelacao = nomes(consultar({ semRelacao: true }));
  assert.equal(semRelacao.includes("Planilha de compras"), true);
  assert.equal(semRelacao.includes("SAP"), false);
  assert.equal(semRelacao.includes("Fiscal"), false);
});

check("relação de outra organização não conta como ligação", () => {
  const planilhaLinha = consultar().find((l) => l.entidade.nome === "Planilha de compras");
  assert.equal(planilhaLinha?.ligacoes, 0);
});

check("os filtros se combinam", () => {
  assert.deepEqual(nomes(consultar({ tipos: ["sistema"], semDefinicao: true, secretariaId: "sec-2" })), ["Planilha de compras"]);
  assert.deepEqual(nomes(consultar({ tipos: ["sistema"], semDefinicao: true, secretariaId: "sec-1" })), []);
});

check("conta quantos filtros estão ligados", () => {
  assert.equal(contarFiltrosLigados(CONSULTA_PADRAO), 0);
  assert.equal(contarFiltrosLigados({ ...CONSULTA_PADRAO, situacao: "pendente", semPopi: true, incluirInativas: true }), 3);
});

console.log("== Consulta do catálogo: ordem e visibilidade ==");

check("ordena por nome, mais citadas, mais ligadas e mais recentes", () => {
  const sistemas = (ordem: ConsultaCatalogo["ordem"]) => nomes(consultar({ tipos: ["setor", "sistema"], ordem }));
  assert.deepEqual(sistemas("nome").slice(0, 2), ["Compras", "Compras Municipais"]);
  assert.equal(sistemas("citadas")[0], "SAP");
  assert.equal(sistemas("citadas")[1], "Compras");
  const ligadas = consultar({ ordem: "ligadas" });
  assert.equal(ligadas[0].ligacoes >= ligadas[1].ligacoes, true);
  assert.equal(ligadas[0].ligacoes, 2);
  assert.deepEqual(nomes(consultar({ ordem: "ligadas", tipos: ["sistema"] })), ["SAP", "Planilha de compras"]);
  assert.equal(nomes(consultar({ ordem: "recentes" }))[0], "SAP");
  assert.equal(nomes(consultar({ ordem: "recentes" })).slice(-1)[0], "Planilha de compras");
});

check("Risco, Controle e Dado que a pessoa não pode ler não estão no catálogo, então não entram na busca", () => {
  const riscoVisivel = ent("risco", "Fraude em pagamentos", { secretaria: "sec-1" });
  const comRisco = agruparCatalogoPorTipo([sap, riscoVisivel]);
  const semRisco = agruparCatalogoPorTipo([sap]);
  const q = { ...CONSULTA_PADRAO, tipos: todosOsTipos, busca: "fraude" };
  assert.equal(consultarCatalogo(comRisco, new Map(), q).length, 1);
  assert.equal(consultarCatalogo(semRisco, new Map(), q).length, 0);
});

console.log(`${ok} verificações de busca e filtros do catálogo passaram.`);
