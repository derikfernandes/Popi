import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import { criarEntidadeCatalogo, idEntidadeCatalogo, montarValidacao } from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";
import {
  ESTADO_INICIAL_DA_ESCOLHA,
  MAX_DEFINICAO_NA_FUSAO,
  antesEDepoisDaDefinicao,
  escolhaDoEstado,
  fraseDoDesfazerSobreDefinicao,
  pedirSugestaoDeJuncao,
  planejarDefinicaoDaFusao,
  planejarRestauracaoDaDefinicao,
  precisaEscolherDefinicao,
  resolverDefinicaoDaFusao,
  type PedidoParaIA,
} from "./definicaoNaFusao.ts";
import { avisosDaFusao, planejarDesfazerEntidades, planejarFusao } from "./fusaoEntidades.ts";

const agora = "2026-03-01T10:00:00.000Z";
const depois = "2026-03-02T10:00:00.000Z";
const maria = { uid: "u9", nome: "Maria" };
const admin = { uid: "u1", nome: "Admin" };

let ok = 0;
function check(nome: string, fn: () => void | Promise<void>) {
  const r = fn();
  if (r instanceof Promise) return r.then(() => { ok++; console.log(`  ok  ${nome}`); });
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(nome: string, definicao: string, extra: { validada?: boolean; org?: string; origem?: "ia" | "humano" } = {}): EntidadeCatalogo {
  const id = idEntidadeCatalogo("sistema", nome, "sec-1");
  const base = criarEntidadeCatalogo(
    { tipo: "sistema", id, nome, nomeNormalizado: normalizeEntityStem(nome, "sistema"), definicao, popiId: "popi-1", secretariaId: "sec-1" },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  const comOrigem: EntidadeCatalogo = extra.origem ? { ...base, definicao_origem: extra.origem } : base;
  return extra.validada ? { ...comOrigem, validacao: montarValidacao("validar", admin, agora) } : comOrigem;
}

function fundir(fica: EntidadeCatalogo, dup: EntidadeCatalogo, definicao: Parameters<typeof planejarFusao>[0]["definicao"], quando = depois) {
  const plano = planejarFusao({ fica, duplicado: dup, relacoesDoDuplicado: [], existentes: [], quem: maria, agoraIso: quando, definicao });
  if (plano.ok === false) throw new Error(plano.motivo);
  return {
    plano,
    fica: { ...fica, ...plano.camposDoQueFica } as EntidadeCatalogo,
    dup: { ...dup, ...plano.camposDoDuplicado } as EntidadeCatalogo,
  };
}

function desfazer(fica: EntidadeCatalogo, registro: EntidadeCatalogo) {
  const r = planejarDesfazerEntidades(fica, registro, maria, "2026-03-03T10:00:00.000Z", { admin: false });
  if (r.ok === false) throw new Error(r.motivo);
  return { fica: { ...fica, ...r.camposDoQueFica } as EntidadeCatalogo, situacao: r.definicao, campos: r.camposDoQueFica };
}

async function main() {
  console.log("\n== Definição na fusão: quando há o que escolher ==");

  check("só escolhe quando as duas têm definição e são diferentes", () => {
    assert.equal(precisaEscolherDefinicao({ definicao: "A" }, { definicao: "B" }), true);
    assert.equal(precisaEscolherDefinicao({ definicao: "A" }, { definicao: "  A " }), false);
    assert.equal(precisaEscolherDefinicao({ definicao: "" }, { definicao: "B" }), false);
    assert.equal(precisaEscolherDefinicao({ definicao: "A" }, { definicao: "   " }), false);
  });

  check("sem escolha, o padrão é manter a definição atual e nada muda (nem a validação)", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true });
    const dup = ent("Admc Web", "Portal de compras.");
    const { plano, fica: depoisFica } = fundir(fica, dup, undefined);
    assert.equal(depoisFica.definicao, "Sistema de compras.");
    assert.equal(depoisFica.validacao.status, "validada");
    assert.equal(plano.registro.definicao_anterior, undefined);
    assert.equal("validacao" in plano.camposDoQueFica, false);
    const explicito = fundir(fica, dup, { modo: "manter" });
    assert.equal(explicito.fica.validacao.status, "validada");
  });

  console.log("\n== Definição na fusão: as três opções ==");

  check("usar a da outra: a definição muda, a entidade volta para 'a validar' e o registro guarda como era", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true, origem: "humano" });
    const dup = ent("Admc Web", "Portal de compras.", { origem: "ia" });
    const r = fundir(fica, dup, { modo: "outra" });
    assert.equal(r.fica.definicao, "Portal de compras.");
    assert.equal(r.fica.definicao_origem, "ia");
    assert.equal(r.fica.validacao.status, "pendente");
    const ant = r.dup.fusao!.definicao_anterior!;
    assert.equal(ant.definicao, "Sistema de compras.");
    assert.equal(ant.definicao_origem, "humano");
    assert.equal(ant.validacao.status, "validada");
    assert.equal(ant.validacao.validado_por_uid, "u1");
    assert.equal(ant.definicao_depois, "Portal de compras.");
  });

  check("texto final (IA sem editar = origem ia; editado = humano) e validação pendente", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true });
    const dup = ent("Admc Web", "Portal de compras.");
    const ia = fundir(fica, dup, { modo: "texto", texto: "  Sistema e portal de compras.  ", origem: "ia" });
    assert.equal(ia.fica.definicao, "Sistema e portal de compras.");
    assert.equal(ia.fica.definicao_origem, "ia");
    assert.equal(ia.fica.validacao.status, "pendente");
    const humano = fundir(fica, dup, { modo: "texto", texto: "Texto meu.", origem: "humano" });
    assert.equal(humano.fica.definicao_origem, "humano");
  });

  check("quem já estava 'a validar' continua assim; texto igual ao atual não muda nada", () => {
    const fica = ent("ADMC", "Sistema de compras.");
    const dup = ent("Admc Web", "Portal de compras.");
    const r = fundir(fica, dup, { modo: "outra" });
    assert.equal(r.fica.validacao.status, "pendente");
    assert.equal("validacao" in r.plano.camposDoQueFica, false);
    assert.equal(r.dup.fusao!.definicao_anterior!.validacao.status, "pendente");
    const igual = fundir(fica, dup, { modo: "texto", texto: "Sistema de compras.", origem: "humano" });
    assert.equal(igual.plano.registro.definicao_anterior, undefined);
  });

  check("escolhas inválidas são recusadas: texto vazio, grande demais, e escolher quando não há duas definições", () => {
    const fica = ent("ADMC", "Sistema de compras.");
    const dup = ent("Admc Web", "Portal de compras.");
    assert.equal(resolverDefinicaoDaFusao(fica, dup, { modo: "texto", texto: "   ", origem: "humano" }).ok, false);
    assert.equal(resolverDefinicaoDaFusao(fica, dup, { modo: "texto", texto: "x".repeat(MAX_DEFINICAO_NA_FUSAO + 1), origem: "ia" }).ok, false);
    assert.equal(resolverDefinicaoDaFusao(fica, dup, { modo: "texto", texto: "x".repeat(MAX_DEFINICAO_NA_FUSAO), origem: "ia" }).ok, true);
    const vazia = ent("Outro", "");
    assert.equal(resolverDefinicaoDaFusao(vazia, dup, { modo: "outra" }).ok, false);
    const plano = planejarFusao({ fica: vazia, duplicado: dup, relacoesDoDuplicado: [], existentes: [], quem: maria, agoraIso: depois, definicao: { modo: "outra" } });
    assert.equal(plano.ok, false);
  });

  check("aviso de definição descartada só aparece quando a tela não deixa escolher", () => {
    const dup = ent("Admc Web", "Portal de compras.");
    assert.equal(avisosDaFusao(ent("ADMC", "Sistema de compras."), dup).some((a) => /não é aproveitada/.test(a)), false);
    assert.equal(avisosDaFusao(ent("ADMC", ""), dup).some((a) => /não é aproveitada/.test(a)), true);
  });

  console.log("\n== Definição na fusão: antes e depois (as três opções) ==");

  check("'As definições eram estas' / 'Vão virar esta' valem para as três opções", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true });
    const dup = ent("Admc Web", "Portal de compras.");
    const manter = antesEDepoisDaDefinicao(fica, dup, { modo: "manter" });
    const outra = antesEDepoisDaDefinicao(fica, dup, { modo: "outra" });
    const texto = antesEDepoisDaDefinicao(fica, dup, { modo: "texto", texto: "Os dois.", origem: "ia" });
    for (const r of [manter, outra, texto]) {
      assert.equal(r.eram.fica.texto, "Sistema de compras.");
      assert.equal(r.eram.outra.texto, "Portal de compras.");
      assert.equal(r.eram.fica.nome, "ADMC");
      assert.equal(r.eram.outra.nome, "Admc Web");
      assert.equal(r.problema, null);
    }
    assert.deepEqual([manter.vaiVirar, manter.muda, manter.voltaAValidar], ["Sistema de compras.", false, false]);
    assert.deepEqual([outra.vaiVirar, outra.muda, outra.voltaAValidar], ["Portal de compras.", true, true]);
    assert.deepEqual([texto.vaiVirar, texto.muda, texto.voltaAValidar], ["Os dois.", true, true]);
    assert.ok(antesEDepoisDaDefinicao(fica, dup, { modo: "texto", texto: " ", origem: "humano" }).problema);
  });

  console.log("\n== Definição na fusão: Desfazer ==");

  check("desfazer restaura definição, origem e validação originais", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true, origem: "humano" });
    const dup = ent("Admc Web", "Portal de compras.");
    const r = fundir(fica, dup, { modo: "texto", texto: "Os dois.", origem: "ia" });
    const d = desfazer(r.fica, r.dup);
    assert.equal(d.situacao, "restaurada");
    assert.equal(d.fica.definicao, "Sistema de compras.");
    assert.equal(d.fica.definicao_origem, "humano");
    assert.deepEqual(d.fica.validacao, fica.validacao);
    assert.equal(d.campos.desfeita_fusao_id, dup.id);
  });

  check("se a validação de antes já era 'a validar', não há ponteiro de restauração", () => {
    const fica = ent("ADMC", "Sistema de compras.");
    const dup = ent("Admc Web", "Portal de compras.");
    const r = fundir(fica, dup, { modo: "outra" });
    const d = desfazer(r.fica, r.dup);
    assert.equal(d.fica.definicao, "Sistema de compras.");
    assert.equal("desfeita_fusao_id" in d.campos, false);
  });

  check("definição editada depois da fusão é mantida (nunca apagada pelo Desfazer)", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true });
    const dup = ent("Admc Web", "Portal de compras.");
    const r = fundir(fica, dup, { modo: "outra" });
    const editada = { ...r.fica, definicao: "Editada à mão depois." };
    const d = desfazer(editada, r.dup);
    assert.equal(d.situacao, "mantida");
    assert.equal(d.fica.definicao, "Editada à mão depois.");
    assert.equal(d.fica.validacao.status, "pendente");
    assert.equal("validacao" in d.campos, false);
  });

  check("fusão antiga (sem definição guardada) continua desfazendo como antes", () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true });
    const dup = ent("Admc Web", "Portal de compras.");
    const r = fundir(fica, dup, { modo: "manter" });
    const semCampo = { ...r.dup, fusao: { ...r.dup.fusao!, definicao_anterior: undefined } } as EntidadeCatalogo;
    delete (semCampo.fusao as { definicao_anterior?: unknown }).definicao_anterior;
    const d = desfazer(r.fica, semCampo);
    assert.equal(d.situacao, "nenhuma");
    assert.equal(d.fica.definicao, "Sistema de compras.");
    assert.equal(d.fica.validacao.status, "validada");
    assert.deepEqual(planejarRestauracaoDaDefinicao(fica, null, "x"), { situacao: "nenhuma", campos: {} });
  });

  check("duas fusões na mesma entidade: desfazer em qualquer ordem não perde nada", () => {
    const fica = ent("ADMC", "Definição original.", { validada: true });
    const a = ent("Admc A", "Definição da A.");
    const b = ent("Admc B", "Definição da B.");
    const f1 = fundir(fica, a, { modo: "outra" });
    const f2 = fundir(f1.fica, b, { modo: "outra" });
    assert.equal(f2.fica.definicao, "Definição da B.");

    // do mais novo para o mais velho: volta tudo
    const d2 = desfazer(f2.fica, f2.dup);
    assert.equal(d2.fica.definicao, "Definição da A.");
    const d1 = desfazer(d2.fica, f1.dup);
    assert.equal(d1.fica.definicao, "Definição original.");
    assert.equal(d1.fica.validacao.status, "validada");

    // do mais velho para o mais novo: a edição da segunda fusão não é pisada
    const o1 = desfazer(f2.fica, f1.dup);
    assert.equal(o1.situacao, "mantida");
    assert.equal(o1.fica.definicao, "Definição da B.");
    const o2 = desfazer(o1.fica, f2.dup);
    assert.equal(o2.situacao, "restaurada");
    assert.equal(o2.fica.definicao, "Definição da A.");
  });

  check("frases do Desfazer", () => {
    assert.match(fraseDoDesfazerSobreDefinicao("restaurada"), /voltaram/);
    assert.match(fraseDoDesfazerSobreDefinicao("mantida"), /editada depois/);
    assert.equal(fraseDoDesfazerSobreDefinicao("nenhuma"), "");
    assert.equal(fraseDoDesfazerSobreDefinicao(undefined), "");
  });

  console.log("\n== Definição na fusão: IA ==");

  check("a opção da IA só vale depois de ter texto; sugestão editada vira origem humano", () => {
    assert.equal(escolhaDoEstado(ESTADO_INICIAL_DA_ESCOLHA)?.modo, "manter");
    assert.equal(escolhaDoEstado({ modo: "ia", textoIA: "  ", sugestaoIA: null }), null);
    assert.deepEqual(escolhaDoEstado({ modo: "ia", textoIA: "Texto IA", sugestaoIA: "Texto IA" }), { modo: "texto", texto: "Texto IA", origem: "ia" });
    assert.deepEqual(escolhaDoEstado({ modo: "ia", textoIA: "Texto IA!", sugestaoIA: "Texto IA" }), { modo: "texto", texto: "Texto IA!", origem: "humano" });
    assert.deepEqual(escolhaDoEstado({ modo: "outra", textoIA: "x", sugestaoIA: null }), { modo: "outra" });
  });

  await check("a IA recebe só tipo, nome, definição e organização das duas (nada mais)", async () => {
    const fica = ent("ADMC", " Sistema de compras. ");
    const dup = ent("Admc Web", "Portal de compras.");
    let recebido: PedidoParaIA | null = null;
    const r = await pedirSugestaoDeJuncao(fica, dup, async (pedido) => {
      recebido = pedido;
      return { definicao: " Sistema e portal. " };
    });
    assert.deepEqual(r, { ok: true, texto: "Sistema e portal." });
    assert.deepEqual(recebido, {
      tipo: "sistema",
      a: { organizacao_id: "org-a", nome: "ADMC", definicao: "Sistema de compras." },
      b: { organizacao_id: "org-a", nome: "Admc Web", definicao: "Portal de compras." },
    });
    assert.deepEqual(Object.keys(recebido!.a).sort(), ["definicao", "nome", "organizacao_id"]);
  });

  await check("erro da IA vira mensagem (não lança) e não atrapalha as opções 1 e 2", async () => {
    const fica = ent("ADMC", "Sistema de compras.", { validada: true });
    const dup = ent("Admc Web", "Portal de compras.");
    const falha = await pedirSugestaoDeJuncao(fica, dup, async () => {
      throw new Error("HTTP 502");
    });
    assert.equal(falha.ok, false);
    if (falha.ok === false) assert.match(falha.motivo, /manter a definição atual ou usar a da outra/);
    const vazia = await pedirSugestaoDeJuncao(fica, dup, async () => ({ definicao: "   " }));
    assert.equal(vazia.ok, false);
    const longa = await pedirSugestaoDeJuncao(fica, dup, async () => ({ definicao: "x".repeat(MAX_DEFINICAO_NA_FUSAO + 1) }));
    assert.equal(longa.ok, false);
    // depois da falha, as opções 1 e 2 seguem funcionando
    assert.equal(fundir(fica, dup, { modo: "manter" }).fica.definicao, "Sistema de compras.");
    assert.equal(fundir(fica, dup, { modo: "outra" }).fica.definicao, "Portal de compras.");
  });

  await check("a IA nunca é chamada com entidades de organizações diferentes", async () => {
    const fica = ent("ADMC", "Sistema de compras.");
    const dup = ent("Admc Web", "Portal de compras.", { org: "org-b" });
    let chamou = false;
    const r = await pedirSugestaoDeJuncao(fica, dup, async () => {
      chamou = true;
      return { definicao: "x" };
    });
    assert.equal(r.ok, false);
    assert.equal(chamou, false);
  });

  console.log(`\n${ok} verificações de definição na fusão passaram.`);
}

void main();
