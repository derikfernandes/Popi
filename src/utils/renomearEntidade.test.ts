import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType } from "../types/intelligence";
import { agruparCatalogoPorTipo, criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import {
  antesEDepoisDoNome,
  conferirNomeNovo,
  fraseDoDesfazerSobreValidacao,
  planejarDesfazerRenomeacao,
  planejarRenomeacao,
  podeRenomearEntidade,
  renomeacaoQuePodeDesfazer,
} from "./renomearEntidade.ts";

const agora = "2026-03-01T10:00:00.000Z";
const depois = "2026-03-02T10:00:00.000Z";
const admin = { uid: "adm", nome: "Ana Admin" };
let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(
  tipo: KnowledgeEntityType,
  nome: string,
  extra: { secretaria?: string; org?: string; sinonimos?: string[]; validada?: boolean; status?: EntidadeCatalogo["status_registro"] } = {}
): EntidadeCatalogo {
  const secretaria = extra.secretaria || "sec-1";
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id: idEntidadeCatalogo(tipo, nome, secretaria),
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: `Definição de ${nome}`,
      popiId: "p1",
      secretariaId: secretaria,
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  const sinonimos = extra.sinonimos || [];
  return {
    ...base,
    sinonimos,
    sinonimos_normalizados: sinonimos.map((s) => normalizeEntityStem(s, tipo)),
    status_registro: extra.status || "ativo",
    validacao: extra.validada ? montarValidacao("validar", { uid: "adm", nome: "Ana Admin" }, agora) : base.validacao,
  };
}

console.log("\n== Renomear entidade: permissão ==");

check("só admin renomeia, e só entidade ativa que não é procedimento", () => {
  const e = ent("setor", "Compras");
  assert.equal(podeRenomearEntidade(true, e), true);
  assert.equal(podeRenomearEntidade(false, e), false);
  assert.equal(podeRenomearEntidade(true, ent("setor", "X", { status: "arquivado" })), false);
  assert.equal(podeRenomearEntidade(true, ent("procedimento", "POP 1")), false);
});

console.log("== Renomear entidade: conferência do nome ==");

check("nome vazio, igual ao atual, sem letra e grande demais são problemas", () => {
  const e = ent("sistema", "SAP");
  const cat = agruparCatalogoPorTipo([e]);
  assert.match(conferirNomeNovo(cat, e, "   ").problema || "", /Escreva/);
  assert.match(conferirNomeNovo(cat, e, "SAP").problema || "", /já é o nome atual/);
  assert.match(conferirNomeNovo(cat, e, "---").problema || "", /letra ou número/);
  assert.match(conferirNomeNovo(cat, e, "x".repeat(300)).problema || "", /256/);
  assert.equal(conferirNomeNovo(cat, e, "SAP ERP").problema, null);
});

check("nome já usado por outra entidade do mesmo tipo (nome ou sinônimo) é duplicata", () => {
  const a = ent("sistema", "SAP");
  const b = ent("sistema", "Protheus", { sinonimos: ["Totvs"] });
  const cat = agruparCatalogoPorTipo([a, b]);
  const porNome = conferirNomeNovo(cat, a, "protheus");
  assert.equal(porNome.mesmoTipo.length, 1);
  assert.equal(porNome.mesmoTipo[0].como, "nome");
  const porSinonimo = conferirNomeNovo(cat, a, "TOTVS");
  assert.equal(porSinonimo.mesmoTipo[0].como, "sinonimo");
  assert.equal(porSinonimo.mesmoTipo[0].entidade.id, b.id);
});

check("mesmo nome em outro tipo é só aviso", () => {
  const a = ent("sistema", "Portal");
  const outro = ent("setor", "Atendimento");
  const cat = agruparCatalogoPorTipo([a, outro]);
  const c = conferirNomeNovo(cat, a, "Atendimento");
  assert.equal(c.mesmoTipo.length, 0);
  assert.equal(c.outrosTipos.length, 1);
  assert.equal(c.outrosTipos[0].entidade.tipo, "setor");
});

check("procedimento com o mesmo nome não gera aviso", () => {
  const a = ent("sistema", "Portal");
  const proc = ent("procedimento", "Atendimento");
  const c = conferirNomeNovo(agruparCatalogoPorTipo([a, proc]), a, "Atendimento");
  assert.equal(c.outrosTipos.length, 0);
});

check("entidade arquivada ou fundida não conta como duplicata", () => {
  const a = ent("sistema", "SAP");
  const velha = ent("sistema", "Protheus", { status: "mesclado" });
  const c = conferirNomeNovo(agruparCatalogoPorTipo([a, velha]), a, "Protheus");
  assert.equal(c.mesmoTipo.length, 0);
  assert.equal(c.registroAntigo?.id, velha.id);
});

check("setores de secretarias diferentes podem ter o mesmo nome", () => {
  const a = ent("setor", "Compras", { secretaria: "sec-1" });
  const b = ent("setor", "Protocolo", { secretaria: "sec-2" });
  const c = conferirNomeNovo(agruparCatalogoPorTipo([a, b]), a, "Protocolo");
  assert.equal(c.mesmoTipo.length, 0);
  const mesma = ent("setor", "Protocolo", { secretaria: "sec-1" });
  assert.equal(conferirNomeNovo(agruparCatalogoPorTipo([a, mesma]), a, "Protocolo").mesmoTipo.length, 1);
});

check("entidades de outra organização são ignoradas", () => {
  const a = ent("sistema", "SAP", { org: "org-a" });
  const deOutra = ent("sistema", "Protheus", { org: "org-b" });
  const c = conferirNomeNovo(agruparCatalogoPorTipo([a, deOutra]), a, "Protheus");
  assert.equal(c.mesmoTipo.length, 0);
  assert.equal(c.outrosTipos.length, 0);
});

console.log("== Renomear entidade: planejamento ==");

check("nome novo vira principal, antigo vira sinônimo e validada volta para a validar", () => {
  const e = ent("setor", "Compras", { validada: true });
  const plano = planejarRenomeacao(e, "  Suprimentos  ", admin, depois);
  if (plano.ok === false) return;
  assert.equal(plano.campos.nome, "Suprimentos");
  assert.equal(plano.campos.nome_normalizado, normalizeEntityStem("Suprimentos", "setor"));
  assert.deepEqual(plano.campos.sinonimos, ["Compras"]);
  assert.deepEqual(plano.campos.sinonimos_normalizados, [normalizeEntityStem("Compras", "setor")]);
  assert.equal(plano.voltaAValidar, true);
  assert.equal((plano.campos.validacao as { status: string }).status, "pendente");
  assert.equal(plano.renomeada.nome_anterior, "Compras");
  assert.equal(plano.renomeada.validacao_anterior.status, "validada");
  assert.equal(plano.campos.id, undefined);
  assert.equal(plano.campos.relacoes, undefined);
});

check("entidade que já estava a validar continua assim, sem mexer na validação", () => {
  const plano = planejarRenomeacao(ent("setor", "Compras"), "Suprimentos", admin, depois);
  assert.equal(plano.ok && plano.voltaAValidar, false);
  assert.equal(plano.ok && "validacao" in plano.campos, false);
});

check("nome antigo que já é sinônimo não é repetido", () => {
  const e = ent("sistema", "SAP", { sinonimos: ["sap"] });
  const plano = planejarRenomeacao(e, "SAP ERP", admin, depois);
  if (plano.ok === false) return;
  assert.equal(plano.renomeada.sinonimo_adicionado, null);
  assert.equal(plano.campos.sinonimos, undefined);
});

check("troca só de maiúsculas ou acento atualiza o nome sem criar sinônimo repetido", () => {
  const plano = planejarRenomeacao(ent("sistema", "Sap"), "SAP", admin, depois);
  if (plano.ok === false) return;
  assert.equal(plano.campos.nome, "SAP");
  assert.equal(plano.campos.sinonimos, undefined);
});

check("recusa procedimento, entidade não ativa e limite de sinônimos", () => {
  assert.equal(planejarRenomeacao(ent("procedimento", "POP"), "Outro", admin, depois).ok, false);
  assert.equal(planejarRenomeacao(ent("setor", "A", { status: "arquivado" }), "B", admin, depois).ok, false);
  const cheio = ent("setor", "A", { sinonimos: Array.from({ length: 100 }, (_, i) => `sin ${i}`) });
  const r = planejarRenomeacao(cheio, "B", admin, depois);
  assert.equal(r.ok, false);
  assert.match(r.ok === false ? r.motivo : "", /máximo de sinônimos/);
});

check("a confirmação mostra o antes, o depois e o que muda", () => {
  const e = ent("setor", "Compras", { validada: true });
  assert.deepEqual(antesEDepoisDoNome(e, " Suprimentos "), {
    eraNome: "Compras",
    vaiVirar: "Suprimentos",
    nomeAntigoViraSinonimo: true,
    voltaAValidar: true,
  });
  assert.equal(antesEDepoisDoNome(ent("setor", "Compras"), "Suprimentos").voltaAValidar, false);
});

console.log("== Renomear entidade: desfazer ==");

function renomeada(e: EntidadeCatalogo, nome: string, quem = admin): EntidadeCatalogo {
  const plano = planejarRenomeacao(e, nome, quem, depois);
  if (plano.ok === false) throw new Error("plano");
  return { ...e, ...(plano.campos as Partial<EntidadeCatalogo>) };
}

check("desfazer devolve nome, tira o sinônimo e restaura a validação da própria pessoa", () => {
  const original = ent("setor", "Compras", { validada: true });
  const nova = renomeada(original, "Suprimentos");
  assert.ok(renomeacaoQuePodeDesfazer(nova));
  const plano = planejarDesfazerRenomeacao(nova, admin, "2026-03-03T10:00:00.000Z");
  if (plano.ok === false) return;
  assert.equal(plano.validacao, "restaurada");
  assert.equal(plano.campos.nome, "Compras");
  assert.equal(plano.campos.nome_normalizado, original.nome_normalizado);
  assert.deepEqual(plano.campos.sinonimos, []);
  assert.deepEqual(plano.campos.sinonimos_normalizados, []);
  assert.equal(plano.campos.renomeada, null);
  assert.equal((plano.campos.validacao as { status: string }).status, "validada");
});

check("validação dada por outra pessoa não volta: fica a validar e a frase explica", () => {
  const original = ent("setor", "Compras", { validada: true });
  const nova = renomeada(original, "Suprimentos");
  const plano = planejarDesfazerRenomeacao(nova, { uid: "outro", nome: "Beto" }, depois);
  assert.equal(plano.ok && plano.validacao, "outra_pessoa");
  assert.equal(plano.ok && plano.quemValidou, "Ana Admin");
  assert.match(fraseDoDesfazerSobreValidacao("outra_pessoa", "Ana Admin"), /Ana Admin/);
  assert.match(fraseDoDesfazerSobreValidacao("restaurada"), /voltou/);
  assert.match(fraseDoDesfazerSobreValidacao("a_validar"), /a validar/);
});

check("entidade que já era a validar: desfazer continua a validar", () => {
  const nova = renomeada(ent("setor", "Compras"), "Suprimentos");
  const plano = planejarDesfazerRenomeacao(nova, admin, depois);
  assert.equal(plano.ok && plano.validacao, "a_validar");
  assert.equal(plano.ok && "validacao" in plano.campos, false);
});

check("não desfaz se o nome mudou depois ou se nunca foi renomeada", () => {
  const nova = renomeada(ent("setor", "Compras"), "Suprimentos");
  const mudou = { ...nova, nome: "Outro nome" };
  assert.equal(renomeacaoQuePodeDesfazer(mudou), null);
  assert.equal(planejarDesfazerRenomeacao(mudou, admin, depois).ok, false);
  assert.equal(planejarDesfazerRenomeacao(ent("setor", "Compras"), admin, depois).ok, false);
});

check("registro 'renomeada' que não bate com o nome e os sinônimos não permite desfazer", () => {
  const nova = renomeada(ent("setor", "Compras"), "Suprimentos");
  assert.ok(nova.renomeada);
  const r = nova.renomeada!;
  assert.equal(renomeacaoQuePodeDesfazer({ ...nova, renomeada: { ...r, nome_anterior: "Qualquer coisa" } }), null);
  assert.equal(renomeacaoQuePodeDesfazer({ ...nova, sinonimos: [] }), null);
  assert.equal(renomeacaoQuePodeDesfazer({ ...nova, nome_normalizado: "outro" }), null);
});

console.log(`\n${ok} verificações ok`);
