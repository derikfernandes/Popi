import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType, KnowledgeRelationType } from "../types/intelligence";
import type { RelacaoCatalogo } from "../types/relacao";
import type { MembroOrganizacao, UserProfile } from "../types";
import { criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import {
  MAX_RELACOES_NA_FUSAO,
  avisosDaFusao,
  candidatosParaFundir,
  chaveLogicaDaRelacao,
  planejarDesfazerEntidades,
  planejarDesfazerRelacoes,
  planejarFusao,
  podeDesfazerFusao,
  podeFundirEntidades,
} from "./fusaoEntidades.ts";
import { criarRelacao } from "./relacoesCatalogo.ts";

const agora = "2026-03-01T10:00:00.000Z";
const depois = "2026-03-02T10:00:00.000Z";
const pessoa = { uid: "u9", nome: "Maria" };

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

interface Extra {
  org?: string;
  secretarias?: string[];
  popis?: string[];
  sinonimos?: string[];
  validada?: boolean;
  rejeitada?: boolean;
}

function ent(tipo: KnowledgeEntityType, nome: string, extra: Extra = {}): EntidadeCatalogo {
  const secretarias = extra.secretarias || ["sec-1"];
  const popis = extra.popis || ["popi-1"];
  const id = idEntidadeCatalogo(tipo, nome, secretarias[0]);
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id,
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: `Definição de ${nome}`,
      popiId: popis[0],
      secretariaId: secretarias[0],
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  return {
    ...base,
    secretaria_ids: secretarias,
    popi_ids: popis,
    total_popis: popis.length,
    sinonimos: extra.sinonimos || [],
    sinonimos_normalizados: (extra.sinonimos || []).map((s) => normalizeEntityStem(s, tipo)),
    validacao: extra.validada
      ? montarValidacao("validar", pessoa, agora)
      : extra.rejeitada
        ? montarValidacao("rejeitar", pessoa, agora)
        : base.validacao,
  };
}

function rel(
  de: EntidadeCatalogo,
  para: EntidadeCatalogo,
  tipo: KnowledgeRelationType,
  extra: { popis?: string[]; secretarias?: string[]; validada?: boolean; org?: string } = {}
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
      popiIds: extra.popis || ["popi-1"],
      secretariaIds: extra.secretarias || ["sec-1"],
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora, geradaPor: "analise_popi" }
  )!;
  return extra.validada ? { ...r, validacao: montarValidacao("validar", pessoa, agora) } : r;
}

function aplicar<T extends { id: string }>(docs: T[], escritas: { id: string; campos: Record<string, unknown> }[]): T[] {
  return docs.map((d) => {
    const e = escritas.find((x) => x.id === d.id);
    return e ? ({ ...d, ...e.campos } as T) : d;
  });
}

const perfil = (role: "admin" | "usuario"): UserProfile =>
  ({ uid: "p", email: "p@x", display_name: "P", photo_url: null, role, active: true }) as unknown as UserProfile;
const membro = (role: "admin" | "usuario", secretarias: string[], org = "org-a"): MembroOrganizacao => ({
  uid: "p",
  organizacao_id: org,
  email: "p@x",
  display_name: "P",
  role,
  secretaria_ids: secretarias,
  active: true,
  created_at: agora,
  updated_at: agora,
  added_by: "x",
});

console.log("\n== Fusão de entidades: permissões ==");

check("admin da organização funde qualquer par do mesmo tipo", () => {
  const a = ent("sistema", "ADMC", { secretarias: ["sec-1"] });
  const b = ent("sistema", "Admc Web", { secretarias: ["sec-2"] });
  assert.equal(podeFundirEntidades(perfil("usuario"), membro("admin", []), a, b).ok, true);
  assert.equal(podeFundirEntidades(perfil("admin"), null, a, b).ok, true);
});

check("usuário comum só funde entidades 100% nas secretarias dele", () => {
  const a = ent("sistema", "ADMC", { secretarias: ["sec-1"] });
  const b = ent("sistema", "Admc Web", { secretarias: ["sec-1", "sec-2"] });
  const c = ent("sistema", "Outro", { secretarias: ["sec-1"] });
  assert.equal(podeFundirEntidades(perfil("usuario"), membro("usuario", ["sec-1"]), a, c).ok, true);
  assert.equal(podeFundirEntidades(perfil("usuario"), membro("usuario", ["sec-1"]), a, b).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), membro("usuario", ["sec-1", "sec-2"]), a, b).ok, true);
  assert.equal(podeFundirEntidades(perfil("usuario"), null, a, c).ok, false);
});

check("risco, controle e dado: usuário comum só com as mesmas secretarias; admin pode sempre", () => {
  const a = ent("risco", "Atraso", { secretarias: ["sec-1"] });
  const b = ent("risco", "Demora", { secretarias: ["sec-1", "sec-2"] });
  const comum = membro("usuario", ["sec-1", "sec-2"]);
  assert.equal(podeFundirEntidades(perfil("usuario"), comum, a, b).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), membro("admin", []), a, b).ok, true);
  const c = ent("risco", "Atraso na entrega", { secretarias: ["sec-1"] });
  assert.equal(podeFundirEntidades(perfil("usuario"), comum, a, c).ok, true);
});

check("nunca mistura organizações, tipos, procedimentos, rejeitadas, arquivadas ou ela mesma", () => {
  const a = ent("sistema", "ADMC");
  const adm = membro("admin", []);
  assert.equal(podeFundirEntidades(perfil("usuario"), adm, a, ent("sistema", "ADMC", { org: "org-b" })).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), adm, a, ent("setor", "Compras")).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), adm, ent("procedimento", "P1"), ent("procedimento", "P2")).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), adm, a, ent("sistema", "Admc2", { rejeitada: true })).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), adm, a, { ...ent("sistema", "Admc3"), status_registro: "arquivado" }).ok, false);
  assert.equal(podeFundirEntidades(perfil("usuario"), adm, a, a).ok, false);
});

check("admin global de outra organização não passa por 'mesma org' falsa: tipos de orgs diferentes são barrados antes", () => {
  const a = ent("sistema", "ADMC", { org: "org-a" });
  const b = ent("sistema", "ADMC", { org: "org-b" });
  const r = podeFundirEntidades(perfil("admin"), null, a, b);
  assert.equal(r.ok, false);
});

check("candidatos: só o mesmo tipo e o que a pessoa pode fundir", () => {
  const a = ent("sistema", "ADMC");
  const lista = [a, ent("sistema", "Admc Web"), ent("setor", "Compras"), ent("sistema", "Fora", { secretarias: ["sec-9"] })];
  const nomes = candidatosParaFundir(perfil("usuario"), membro("usuario", ["sec-1"]), a, lista).map((e) => e.nome);
  assert.deepEqual(nomes, ["Admc Web"]);
});

check("avisos: restritos alargam visibilidade, validações diferentes; definição só avisa quando não dá para escolher", () => {
  const a = ent("risco", "Atraso", { secretarias: ["sec-1"], validada: true });
  const b = ent("risco", "Demora", { secretarias: ["sec-2"] });
  const avisos = avisosDaFusao(a, b);
  assert.equal(avisos.length, 2, "as duas têm definição diferente: a tela deixa escolher, sem aviso de descarte");
  assert.match(avisos[0], /secretarias das duas/);
  const semDefinicao = avisosDaFusao({ ...a, definicao: "" }, b);
  assert.equal(semDefinicao.length, 3);
  assert.match(semDefinicao[2], /não é aproveitada/);
});

console.log("\n== Fusão de entidades: o que muda nas duas ==");

check("nome e sinônimos do duplicado viram sinônimos do que fica; POPIs e secretarias se somam", () => {
  const fica = ent("sistema", "ADMC", { sinonimos: ["Admc Antigo"], popis: ["p1", "p2"] });
  const dup = ent("sistema", "Admc Web", { sinonimos: ["ADMC online", "admc antigo"], popis: ["p2", "p3"], secretarias: ["sec-2"] });
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.deepEqual(plano.camposDoQueFica.sinonimos, ["Admc Antigo", "Admc Web", "ADMC online"]);
  assert.deepEqual(plano.camposDoQueFica.popi_ids, ["p1", "p2", "p3"]);
  assert.equal(plano.camposDoQueFica.total_popis, 3);
  assert.deepEqual(plano.camposDoQueFica.secretaria_ids, ["sec-1", "sec-2"]);
  assert.equal((plano.camposDoQueFica.sinonimos_normalizados as string[]).includes(dup.nome_normalizado), true);
  assert.equal(plano.camposDoDuplicado.status_registro, "mesclado");
  assert.deepEqual(plano.camposDoDuplicado.mesclado_em, { tipo: "sistema", id: fica.id });
  assert.deepEqual(plano.registro.popis_adicionados, ["p3"]);
  assert.deepEqual(plano.registro.secretarias_adicionadas, ["sec-2"]);
  assert.equal(plano.registro.fica.id, fica.id);
});

check("nome do que fica e nome repetido não viram sinônimo; a validação do que fica não muda", () => {
  const fica = ent("sistema", "ADMC", { validada: true });
  const dup = ent("sistema", "admc");
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.deepEqual(plano.camposDoQueFica.sinonimos, []);
  assert.equal("validacao" in plano.camposDoQueFica, false);
  assert.equal("nome" in plano.camposDoQueFica, false);
  assert.equal("definicao" in plano.camposDoQueFica, false);
});

check("a reanálise não recria o duplicado: o nome dele passa a apontar para o que ficou", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.equal((plano.camposDoQueFica.sinonimos_normalizados as string[]).includes(normalizeEntityStem("Admc Web", "sistema")), true);
});

check("limites: sinônimos, POPIs e ligações demais recusam a fusão em vez de cortar", () => {
  const muitos = Array.from({ length: 100 }, (_, i) => `Nome ${i}`);
  const a = ent("sistema", "ADMC", { sinonimos: muitos });
  const b = ent("sistema", "Admc Web");
  const r1 = planejarFusao({ fica: a, duplicado: b, relacoesDoDuplicado: [], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(r1.ok, false);
  const popis = Array.from({ length: 2000 }, (_, i) => `p${i}`);
  const c = ent("sistema", "Cheio", { popis });
  const r2 = planejarFusao({ fica: c, duplicado: ent("sistema", "Outro", { popis: ["novo"] }), relacoesDoDuplicado: [], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(r2.ok, false);
  const fica = ent("sistema", "Fica");
  const dup = ent("sistema", "Dup");
  const alvos = Array.from({ length: MAX_RELACOES_NA_FUSAO + 1 }, (_, i) => ent("setor", `Setor ${i}`));
  const rels = alvos.map((s) => rel(dup, s, "UTILIZA"));
  const r3 = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: rels, existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(r3.ok, false);
});

check("possível duplicata apontando para o duplicado é limpa", () => {
  const dup = ent("sistema", "Admc Web");
  const fica = { ...ent("sistema", "ADMC"), possivel_duplicata_de: { id: dup.id, motivo: "nome parecido" } };
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok && plano.camposDoQueFica.possivel_duplicata_de === null, true);
});

console.log("\n== Fusão de entidades: relações ==");

check("relação do duplicado passa a apontar para o que fica; a validação continua", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const setor = ent("setor", "Compras");
  const r = rel(dup, setor, "UTILIZA", { validada: true });
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [r], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.equal(plano.resumo.repontadas, 1);
  const [e] = plano.relacoes;
  assert.equal(e.id, r.id);
  assert.deepEqual((e.campos.de as { id: string }).id, fica.id);
  assert.deepEqual(e.campos.entidades, [`sistema/${fica.id}`, `setor/${setor.id}`]);
  assert.equal("validacao" in e.campos, false);
  assert.equal(plano.registro.relacoes[0].acao, "repontada");
});

check("relação entre as duas entidades da fusão é arquivada", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const r = rel(dup, fica, "DEPENDE_DE");
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [r], existentes: [r], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.equal(plano.resumo.arquivadas, 1);
  assert.equal(plano.relacoes[0].campos.status_registro, "arquivado");
});

check("relação igual já existente: as duas viram uma, soma POPIs e secretarias e guarda mesclado_em", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const setor = ent("setor", "Compras");
  const naFica = rel(fica, setor, "UTILIZA", { popis: ["p1"], secretarias: ["sec-1"] });
  const noDup = rel(dup, setor, "UTILIZA", { popis: ["p2"], secretarias: ["sec-2"] });
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [noDup], existentes: [naFica, noDup], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  assert.equal(plano.resumo.unidas, 1);
  const depoisDoFim = aplicar([naFica, noDup], plano.relacoes);
  assert.deepEqual(depoisDoFim[0].popi_ids, ["p1", "p2"]);
  assert.deepEqual(depoisDoFim[0].secretaria_ids, ["sec-1", "sec-2"]);
  assert.equal(depoisDoFim[0].status_registro, "ativo");
  assert.equal(depoisDoFim[1].status_registro, "mesclado");
  assert.deepEqual(depoisDoFim[1].mesclado_em, { id: naFica.id });
});

check("na união, a relação com decisão humana é a que fica (mesmo vinda do duplicado)", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const setor = ent("setor", "Compras");
  const naFica = rel(fica, setor, "UTILIZA", { popis: ["p1"] });
  const noDup = rel(dup, setor, "UTILIZA", { popis: ["p2"], validada: true });
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [noDup], existentes: [naFica, noDup], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok, true);
  if (!plano.ok) return;
  const fim = aplicar([naFica, noDup], plano.relacoes);
  assert.equal(fim[1].status_registro, "ativo");
  assert.equal(fim[1].validacao.status, "validada");
  assert.equal(fim[1].de.id, fica.id);
  assert.deepEqual(fim[1].popi_ids.sort(), ["p1", "p2"]);
  assert.equal(fim[0].status_registro, "mesclado");
  assert.deepEqual(fim[0].mesclado_em, { id: noDup.id });
});

check("relações de tipo diferente entre as mesmas pontas não se juntam", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const setor = ent("setor", "Compras");
  const outraNaFica = rel(fica, setor, "DEPENDE_DE");
  const noDup = rel(dup, setor, "UTILIZA");
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [noDup], existentes: [outraNaFica], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok && plano.resumo.repontadas === 1 && plano.resumo.unidas === 0, true);
});

check("relação já fundida ou arquivada não é tocada", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const setor = ent("setor", "Compras");
  const velha = { ...rel(dup, setor, "UTILIZA"), status_registro: "arquivado" as const };
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [velha], existentes: [], quem: pessoa, agoraIso: depois });
  assert.equal(plano.ok && plano.relacoes.length === 0, true);
});

console.log("\n== Fusão de entidades: desfazer ==");

function fundirTudo(fica: EntidadeCatalogo, dup: EntidadeCatalogo, relacoes: RelacaoCatalogo[]) {
  const plano = planejarFusao({
    fica,
    duplicado: dup,
    relacoesDoDuplicado: relacoes.filter((r) => r.entidades.includes(`${dup.tipo}/${dup.id}`)),
    existentes: relacoes,
    quem: pessoa,
    agoraIso: depois,
  });
  assert.equal(plano.ok, true);
  if (!plano.ok) throw new Error("plano inválido");
  return {
    plano,
    ficaDepois: { ...fica, ...plano.camposDoQueFica } as EntidadeCatalogo,
    dupDepois: { ...dup, ...plano.camposDoDuplicado } as EntidadeCatalogo,
    relDepois: aplicar(relacoes, plano.relacoes),
  };
}

check("desfazer devolve entidades e relações ao que eram (volta e meia)", () => {
  const fica = ent("sistema", "ADMC", { sinonimos: ["Admc Antigo"], popis: ["p1", "p2"] });
  const dup = ent("sistema", "Admc Web", { sinonimos: ["ADMC online"], popis: ["p2", "p3"], secretarias: ["sec-2"] });
  const setor = ent("setor", "Compras");
  const setor2 = ent("setor", "Obras");
  const relacoes = [
    rel(fica, setor, "UTILIZA", { popis: ["p1"] }),
    rel(dup, setor, "UTILIZA", { popis: ["p3"], secretarias: ["sec-2"] }),
    rel(dup, setor2, "UTILIZA", { popis: ["p3"], secretarias: ["sec-2"], validada: true }),
    rel(dup, fica, "DEPENDE_DE", { popis: ["p3"], secretarias: ["sec-2"] }),
  ];
  const fim = fundirTudo(fica, dup, relacoes);
  assert.equal(fim.plano.resumo.unidas, 1);
  assert.equal(fim.plano.resumo.repontadas, 1);
  assert.equal(fim.plano.resumo.arquivadas, 1);

  const permissao = podeDesfazerFusao(perfil("usuario"), membro("admin", []), fim.dupDepois, fim.ficaDepois);
  assert.equal(permissao.ok, true);
  const ents = planejarDesfazerEntidades(fim.ficaDepois, fim.dupDepois, { uid: "u9" }, agora, { admin: true });
  assert.equal(ents.ok, true);
  if (!ents.ok) return;
  const ficaVolta = { ...fim.ficaDepois, ...ents.camposDoQueFica } as EntidadeCatalogo;
  const dupVolta = { ...fim.dupDepois, ...ents.camposDoRegistro } as EntidadeCatalogo;
  assert.deepEqual(ficaVolta.sinonimos, fica.sinonimos);
  assert.deepEqual(ficaVolta.sinonimos_normalizados, fica.sinonimos_normalizados);
  assert.deepEqual(ficaVolta.popi_ids, fica.popi_ids);
  assert.equal(ficaVolta.total_popis, fica.total_popis);
  assert.deepEqual(ficaVolta.secretaria_ids, fica.secretaria_ids);
  assert.equal(dupVolta.status_registro, "ativo");
  assert.equal(dupVolta.mesclado_em, null);
  assert.equal(dupVolta.fusao, null);

  const atuais = new Map(fim.relDepois.map((r) => [r.id, r]));
  const rels = planejarDesfazerRelacoes(fim.dupDepois.fusao!.relacoes, atuais, { uid: "u9" }, agora, { admin: true });
  assert.equal(rels.ignorados, 0);
  const relVolta = aplicar(fim.relDepois, rels.escritas);
  for (let i = 0; i < relacoes.length; i++) {
    const antes = relacoes[i];
    const volta = relVolta[i];
    assert.equal(volta.status_registro, antes.status_registro);
    assert.deepEqual(volta.de, antes.de);
    assert.deepEqual(volta.para, antes.para);
    assert.deepEqual(volta.popi_ids, antes.popi_ids);
    assert.deepEqual(volta.secretaria_ids, antes.secretaria_ids);
    assert.equal(volta.mesclado_em, null);
  }
});

check("usuário comum desfaz sem remover secretarias; admin tira só as que não têm mais POPI", () => {
  const fica = ent("sistema", "ADMC", { popis: ["p1"] });
  const dup = ent("sistema", "Admc Web", { popis: ["p3"], secretarias: ["sec-2"] });
  const fim = fundirTudo(fica, dup, []);
  const comum = planejarDesfazerEntidades(fim.ficaDepois, fim.dupDepois, { uid: "u" }, agora, { admin: false });
  assert.equal(comum.ok && "secretaria_ids" in comum.camposDoQueFica, false);
  const adm = planejarDesfazerEntidades(fim.ficaDepois, fim.dupDepois, { uid: "u" }, agora, {
    admin: true,
    secretariaDoPopi: (id) => (id === "p1" ? "sec-1" : "sec-2"),
  });
  assert.deepEqual(adm.ok && adm.camposDoQueFica.secretaria_ids, ["sec-1"]);
  const adm2 = planejarDesfazerEntidades({ ...fim.ficaDepois, popi_ids: ["p1", "p3", "p9"] }, fim.dupDepois, { uid: "u" }, agora, {
    admin: true,
    secretariaDoPopi: () => "sec-2",
  });
  assert.equal(adm2.ok && adm2.camposDoQueFica.secretaria_ids !== undefined, true);
});

check("não desfaz quando o que ficou foi movido, e usuário de fora não desfaz", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web", { secretarias: ["sec-2"] });
  const fim = fundirTudo(fica, dup, []);
  assert.equal(podeDesfazerFusao(perfil("usuario"), membro("admin", []), fim.dupDepois, { ...fim.ficaDepois, status_registro: "mesclado" }).ok, false);
  assert.equal(podeDesfazerFusao(perfil("usuario"), membro("admin", []), fim.dupDepois, null).ok, false);
  assert.equal(podeDesfazerFusao(perfil("usuario"), membro("usuario", ["sec-1"]), fim.dupDepois, fim.ficaDepois).ok, false);
  assert.equal(podeDesfazerFusao(perfil("usuario"), membro("usuario", ["sec-1", "sec-2"]), fim.dupDepois, fim.ficaDepois).ok, true);
  assert.equal(podeDesfazerFusao(perfil("usuario"), membro("admin", []), fica, fica).ok, false);
});

check("desfazer ignora relação que não existe mais, sem quebrar", () => {
  const fica = ent("sistema", "ADMC");
  const dup = ent("sistema", "Admc Web");
  const setor = ent("setor", "Compras");
  const r = rel(dup, setor, "UTILIZA");
  const fim = fundirTudo(fica, dup, [r]);
  const r2 = planejarDesfazerRelacoes(fim.dupDepois.fusao!.relacoes, new Map(), { uid: "u" }, agora, { admin: true });
  assert.equal(r2.ignorados, 1);
  assert.equal(r2.escritas.length, 0);
});

check("chave lógica distingue direção e tipo", () => {
  const a = ent("sistema", "A");
  const b = ent("setor", "B");
  assert.notEqual(chaveLogicaDaRelacao(rel(a, b, "UTILIZA")), chaveLogicaDaRelacao(rel(b, a, "UTILIZA")));
  assert.notEqual(chaveLogicaDaRelacao(rel(a, b, "UTILIZA")), chaveLogicaDaRelacao(rel(a, b, "DEPENDE_DE")));
});

console.log(`\n${ok} verificações de fusão de entidades passaram.`);
