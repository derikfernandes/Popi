import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { ExtractedPopiEntity, KnowledgeEntityType, PopiIntelligenceDoc } from "../types/intelligence";
import {
  aplicarCatalogoAoPrompt,
  blocoDoCatalogo,
  resolverContextoCatalogo,
} from "../../api/catalogoIA.ts";
import { OrgMixError } from "../../api/orgGuard.ts";
import { sanitizeExtractedPopiResult } from "../../api/intelligence.ts";
import {
  LIMITES_CONTEXTO_CATALOGO,
  decidirReuso,
  formatarCatalogoParaAnalise,
  formatarCatalogoParaNomes,
  itensDoCatalogo,
  montarContextoDoCatalogo,
  nomesParecidos,
  sanearContextoRecebido,
  type OpcoesContextoCatalogo,
} from "./catalogoContexto.ts";
import {
  agruparCatalogoPorTipo,
  criarEntidadeCatalogo,
  entradasDoPopi,
  idEntidadeCatalogo,
  montarValidacao,
  planejarGravacaoCatalogo,
} from "./catalogoEntidades.ts";
import { normalizeEntityStem } from "./entityNormalization.ts";

const agora = "2026-03-01T10:00:00.000Z";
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
  validada?: boolean;
  rejeitada?: boolean;
  sinonimos?: string[];
  definicao?: string;
  totalPopis?: number;
  arquivada?: boolean;
}

function ent(tipo: KnowledgeEntityType, nome: string, extra: Extra = {}): EntidadeCatalogo {
  const secretarias = extra.secretarias || ["sec-1"];
  const id = idEntidadeCatalogo(tipo, nome, secretarias[0]);
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id,
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: extra.definicao ?? `Definição de ${nome}`,
      popiId: "popi-x",
      secretariaId: secretarias[0],
    },
    { organizacaoId: extra.org || "org-a", uid: "u1", agoraIso: agora }
  );
  return {
    ...base,
    secretaria_ids: secretarias,
    sinonimos: extra.sinonimos || [],
    total_popis: extra.totalPopis ?? 1,
    status_registro: extra.arquivada ? "arquivado" : "ativo",
    validacao: extra.validada
      ? montarValidacao("validar", pessoa, agora)
      : extra.rejeitada
        ? montarValidacao("rejeitar", pessoa, agora)
        : base.validacao,
  };
}

const opcoes = (extra: Partial<OpcoesContextoCatalogo> = {}): OpcoesContextoCatalogo => ({
  organizacaoId: "org-a",
  fluxo: "analise",
  secretariaIds: ["sec-1"],
  pessoaSecretariaIds: ["sec-1"],
  admin: false,
  texto: "",
  ...extra,
});

const nomes = (itens: { nome: string }[]) => itens.map((i) => i.nome);

check("isolamento: entidades de outra organização nunca entram no contexto", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("sistema", "SEI", { org: "org-a" }),
    ent("sistema", "SAP", { org: "org-empresa" }),
  ]);
  const ctx = montarContextoDoCatalogo(catalogo, opcoes());
  assert.deepEqual(nomes(ctx.itens), ["SEI"]);
  assert.equal(ctx.organizacao_id, "org-a");
  const outra = montarContextoDoCatalogo(catalogo, opcoes({ organizacaoId: "org-empresa" }));
  assert.deepEqual(nomes(outra.itens), ["SAP"]);
  const nenhuma = montarContextoDoCatalogo(catalogo, opcoes({ organizacaoId: "org-nao-existe" }));
  assert.equal(nenhuma.itens.length, 0);
});

check("visibilidade: risco, controle e dado só das secretarias da pessoa; admin vê os da secretaria do tema", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("risco", "Atraso na entrega", { secretarias: ["sec-1"] }),
    ent("controle", "Dupla conferência", { secretarias: ["sec-2"] }),
    ent("dado", "CPF do servidor", { secretarias: ["sec-1"] }),
  ]);
  const comum = montarContextoDoCatalogo(catalogo, opcoes({ pessoaSecretariaIds: ["sec-1"] }));
  assert.deepEqual(nomes(comum.itens).sort(), ["Atraso na entrega", "CPF do servidor"]);
  const semAcesso = montarContextoDoCatalogo(catalogo, opcoes({ pessoaSecretariaIds: ["sec-9"], admin: false }));
  assert.equal(semAcesso.itens.length, 0);
  const admin = montarContextoDoCatalogo(
    catalogo,
    opcoes({ admin: true, pessoaSecretariaIds: [], secretariaIds: ["sec-2"] })
  );
  assert.deepEqual(nomes(admin.itens), ["Dupla conferência"]);
});

check("setor e cargo de outra secretaria não entram; sistemas e legislação valem para a organização toda", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("setor", "Financeiro", { secretarias: ["sec-1"] }),
    ent("setor", "Financeiro", { secretarias: ["sec-2"] }),
    ent("cargo", "Fiscal", { secretarias: ["sec-2"] }),
    ent("sistema", "SEI", { secretarias: ["sec-2"] }),
    ent("legislacao", "Lei 14.133", { secretarias: ["sec-2"] }),
  ]);
  const ctx = montarContextoDoCatalogo(catalogo, opcoes());
  assert.deepEqual(nomes(ctx.itens).sort(), ["Financeiro", "Lei 14.133", "SEI"]);
  assert.equal(ctx.itens.filter((i) => i.tipo === "setor").length, 1);
});

check("rejeitadas, arquivadas e procedimentos não entram como contexto positivo; rejeitadas viram só a lista de 'não crie'", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("sistema", "SEI"),
    ent("sistema", "Sistema Antigo", { rejeitada: true }),
    ent("sistema", "Sistema Morto", { arquivada: true }),
    { ...ent("sistema", "POP de compras"), tipo: "procedimento" as const },
  ]);
  const analise = montarContextoDoCatalogo(catalogo, opcoes());
  assert.deepEqual(nomes(analise.itens), ["SEI"]);
  assert.deepEqual(analise.rejeitadas.map((r) => r.nome), ["Sistema Antigo"]);
  const gerador = montarContextoDoCatalogo(catalogo, opcoes({ fluxo: "gerador" }));
  assert.deepEqual(nomes(gerador.itens), ["SEI"]);
  assert.equal(gerador.rejeitadas.length, 0);
  const texto = formatarCatalogoParaAnalise(analise) + formatarCatalogoParaNomes(gerador, "gerador");
  assert.ok(!texto.includes("Sistema Morto"));
  assert.ok(texto.includes("Sistema Antigo"), "a rejeitada aparece só na lista de não criar");
  assert.ok(!formatarCatalogoParaNomes(gerador, "gerador").includes("Sistema Antigo"));
});

check("gerador só leva tipos de nomes (setor, cargo, sistema, documento, legislação, indicador, entrada/saída)", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("setor", "Compras"),
    ent("risco", "Fraude"),
    ent("atividade", "Conferir nota"),
    ent("legislacao", "Lei 8.666"),
  ]);
  const ctx = montarContextoDoCatalogo(catalogo, opcoes({ fluxo: "gerador", admin: true }));
  assert.deepEqual(nomes(ctx.itens).sort(), ["Compras", "Lei 8.666"]);
});

check("prioridade: validadas vêm antes; quando falta espaço, as não validadas e menos relevantes ficam de fora", () => {
  const todas = Array.from({ length: LIMITES_CONTEXTO_CATALOGO.gerador.maxItens + 30 }, (_, i) =>
    ent("sistema", `Sistema ${String(i).padStart(3, "0")} X`, { validada: i >= 140 })
  );
  const ctx = montarContextoDoCatalogo(agruparCatalogoPorTipo(todas), opcoes({ fluxo: "gerador" }));
  assert.ok(ctx.itens.length <= LIMITES_CONTEXTO_CATALOGO.gerador.maxItens);
  assert.ok(ctx.itens.length < todas.length);
  assert.ok(ctx.itens.slice(0, 10).every((i) => i.validada));
  assert.equal(ctx.itens.filter((i) => i.validada).length, 10, "as 10 validadas estão todas dentro");
});

check("relevância: quem aparece no texto do tema ganha de quem não aparece", () => {
  const todas = Array.from({ length: 150 }, (_, i) => ent("sistema", `Plataforma ${i}`));
  todas.push(ent("sistema", "Siafem"));
  const ctx = montarContextoDoCatalogo(
    agruparCatalogoPorTipo(todas),
    opcoes({ fluxo: "gerador", texto: "Lançamos o empenho no Siafem todos os dias." })
  );
  assert.equal(ctx.itens[0].nome, "Siafem");
});

check("limite de caracteres: definições enormes são cortadas e o total respeita o teto", () => {
  const longa = "palavra ".repeat(500);
  const todas = Array.from({ length: 280 }, (_, i) => ent("sistema", `Sistema numero ${i} com nome razoavelmente longo`, { definicao: longa, validada: true, sinonimos: ["a".repeat(300), "b", "c", "d", "e", "f"] }));
  const ctx = montarContextoDoCatalogo(agruparCatalogoPorTipo(todas), opcoes());
  assert.ok(ctx.itens.length <= LIMITES_CONTEXTO_CATALOGO.analise.maxItens);
  assert.ok(ctx.itens.every((i) => i.definicao.length <= 140 && i.sinonimos.length <= 4 && i.sinonimos.every((s) => s.length <= 80)));
  assert.ok(formatarCatalogoParaAnalise(ctx).length <= LIMITES_CONTEXTO_CATALOGO.analise.maxCaracteres + 4000);
});

check("o contexto da análise marca validadas e leva id; o do gerador só leva nomes", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("sistema", "SEI", { validada: true, sinonimos: ["Sistema Eletrônico de Informações"] }),
    ent("sistema", "Planilha X"),
  ]);
  const analise = formatarCatalogoParaAnalise(montarContextoDoCatalogo(catalogo, opcoes()));
  assert.match(analise, /id=sei \| SEI \(também: Sistema Eletrônico de Informações\) \[validada\]/);
  assert.ok(analise.includes("catalogo_id"));
  const nomesTxt = formatarCatalogoParaNomes(montarContextoDoCatalogo(catalogo, opcoes({ fluxo: "gerador" })), "gerador");
  assert.ok(!nomesTxt.includes("id="));
  assert.ok(nomesTxt.includes("- SEI"));
  assert.match(nomesTxt, /Planilha X \(ainda não validado\)/);
});

check("servidor: refaz os limites e descarta tipos e campos inválidos", () => {
  const muitos = Array.from({ length: 500 }, (_, i) => ({
    id: `s${i}`,
    tipo: "sistema",
    nome: `Sistema ${i}`,
    sinonimos: ["x".repeat(500)],
    definicao: "y".repeat(5000),
    validada: i % 2 === 0,
  }));
  const bruto = {
    organizacao_id: "org-a",
    itens: [
      ...muitos,
      { id: "p1", tipo: "procedimento", nome: "POP", sinonimos: [], definicao: "", validada: true },
      { id: "z", tipo: "tipo-inventado", nome: "Z" },
    ],
    rejeitadas: Array.from({ length: 100 }, (_, i) => ({ tipo: "sistema", nome: `R${i}` })),
  };
  const ctx = sanearContextoRecebido(bruto, "analise")!;
  assert.ok(ctx.itens.length <= 300);
  assert.ok(ctx.itens.every((i) => i.tipo === "sistema" && i.definicao.length <= 140));
  assert.ok(ctx.rejeitadas.length <= 30);
  const gerador = sanearContextoRecebido(bruto, "gerador")!;
  assert.equal(gerador.rejeitadas.length, 0);
  assert.equal(sanearContextoRecebido({ itens: [] }, "analise"), null);
  assert.equal(sanearContextoRecebido("texto", "analise"), null);
  assert.equal(sanearContextoRecebido({ organizacao_id: "org-a", itens: [] }, "analise"), null);
});

check("servidor recusa catálogo de outra organização que a do POPI (Empresa e Prefeitura não se misturam)", () => {
  const bruto = {
    organizacao_id: "org-empresa",
    itens: [{ id: "sei", tipo: "sistema", nome: "SEI", sinonimos: [], definicao: "", validada: true }],
  };
  assert.throws(() => resolverContextoCatalogo(bruto, "analise", [{ organizacao_id: "org-prefeitura-sjc" }]), OrgMixError);
  assert.throws(() => resolverContextoCatalogo(bruto, "gerador", [{ organizacao_id: "org-a" }]), OrgMixError);
  assert.throws(() => resolverContextoCatalogo(bruto, "diagnostico", [{}]), OrgMixError, "POPI legado é da Prefeitura");
  const certo = resolverContextoCatalogo(bruto, "analise", [{ organizacao_id: "org-empresa" }]);
  assert.equal(certo?.itens.length, 1);
  assert.equal(resolverContextoCatalogo(undefined, "analise", [{ organizacao_id: "org-a" }]), null);
});

check("prompt: marcador no prompt personalizado, anexo no fim para prompts antigos, nada sem catálogo", () => {
  const ctx = sanearContextoRecebido(
    { organizacao_id: "org-a", itens: [{ id: "sei", tipo: "sistema", nome: "SEI", sinonimos: [], definicao: "", validada: true }] },
    "gerador"
  );
  const bloco = blocoDoCatalogo(ctx, "gerador");
  assert.ok(bloco.includes("SEI"));
  const comMarcador = aplicarCatalogoAoPrompt("Antes\n{{catalogo_organizacao}}\nDepois", bloco);
  assert.ok(comMarcador.startsWith("Antes\nNOMES JÁ USADOS"));
  assert.ok(!comMarcador.includes("{{catalogo_organizacao}}"));
  const antigo = aplicarCatalogoAoPrompt("Prompt antigo sem marcador", bloco);
  assert.ok(antigo.startsWith("Prompt antigo sem marcador\n\n") && antigo.endsWith(bloco));
  assert.equal(aplicarCatalogoAoPrompt("Prompt antigo", ""), "Prompt antigo");
  assert.equal(aplicarCatalogoAoPrompt("A {{catalogo_organizacao}} B", ""), "A  B");
  assert.equal(blocoDoCatalogo(null, "analise"), "");
});

const itensA = itensDoCatalogo(
  agruparCatalogoPorTipo([
    ent("sistema", "SEI", { validada: true, sinonimos: ["Sistema Eletrônico de Informações"] }),
    ent("sistema", "Sistema de Protocolo Municipal"),
    ent("documento", "Parecer jurídico", { validada: true }),
    ent("setor", "Departamento Financeiro", { validada: true }),
    ent("sistema", "Sistema Velho", { rejeitada: true }),
  ]),
  { organizacaoId: "org-a", secretariaIds: ["sec-1"], pessoaSecretariaIds: ["sec-1"], admin: false }
);

check("reuso: mesmo nome, sinônimo ou o id certo reaproveitam o item do catálogo", () => {
  assert.equal(decidirReuso({ name: "Sistema SEI", entity_type: "sistema" }, itensA.itens).acao, "reutilizar");
  const sinonimo = decidirReuso({ name: "sistema eletronico de informacoes", entity_type: "sistema" }, itensA.itens);
  assert.equal(sinonimo.acao === "reutilizar" && sinonimo.item.nome, "SEI");
  const porId = decidirReuso({ name: "Nome totalmente diferente", entity_type: "sistema", catalogo_id: "sei" }, itensA.itens);
  assert.equal(porId.acao === "reutilizar" && porId.item.id, "sei");
  const setor = decidirReuso({ name: "Setor Financeiro", entity_type: "setor" }, itensA.itens);
  assert.equal(setor.acao, "reutilizar");
});

check("reuso: id inventado ou de outro tipo é ignorado e a entidade vira nova", () => {
  assert.equal(decidirReuso({ name: "Planilha Orçamentária", entity_type: "sistema", catalogo_id: "id-que-nao-existe" }, itensA.itens).acao, "nova");
  assert.equal(
    decidirReuso({ name: "Planilha Orçamentária", entity_type: "documento", catalogo_id: "sei" }, itensA.itens).acao,
    "nova"
  );
  assert.equal(decidirReuso({ name: "Gerente", entity_type: "cargo" }, []).acao, "nova");
});

check("reuso: parecido, dúvida da IA ou mesmo nome em outro tipo cria nova com aviso, sem fundir", () => {
  const parecida = decidirReuso({ name: "Sistema de Protocolo", entity_type: "sistema" }, itensA.itens);
  assert.ok(parecida.acao === "duvida" && parecida.duplicata.id.includes("protocolo"));
  const duvidaIA = decidirReuso({ name: "Ferramenta interna", entity_type: "sistema", em_duvida: true, candidato_id: "sei" }, itensA.itens);
  assert.ok(duvidaIA.acao === "duvida" && duvidaIA.duplicata.id === "sei");
  const outroTipo = decidirReuso({ name: "Parecer jurídico", entity_type: "sistema" }, itensA.itens);
  assert.ok(outroTipo.acao === "duvida" && outroTipo.duplicata.tipo === "documento");
  assert.ok(nomesParecidos("Secretaria de Obras Públicas", "Obras Publicas"));
  assert.ok(!nomesParecidos("Protocolo", "Protocolo Geral"));
  assert.ok(!nomesParecidos("Sistema de Compras", "Sistema de Saúde"));
});

check("reuso: entre duas iguais, prefere a validada; rejeitada nunca é recriada", () => {
  const pendente = { id: "a", tipo: "sistema" as const, nome: "SIGA", sinonimos: [], definicao: "", validada: false };
  const validada = { id: "b", tipo: "sistema" as const, nome: "Siga", sinonimos: [], definicao: "", validada: true };
  const d = decidirReuso({ name: "SIGA", entity_type: "sistema" }, [pendente, validada]);
  assert.ok(d.acao === "reutilizar" && d.item.id === "b");
  assert.equal(decidirReuso({ name: "Sistema Velho", entity_type: "sistema" }, itensA.itens, itensA.rejeitadas).acao, "rejeitada");
  assert.ok(!itensA.itens.some((i) => i.nome === "Sistema Velho"));
});

function resposta(entities: unknown[], relations: unknown[] = []) {
  return { summary_digest: "resumo", entities, relations, improvement_signals: [] };
}
const popiBase = { id: "popi-1", title: "Protocolar documentos", report_number: "001/2026", secretaria_id: "sec-1", secretaria_name: "Administração" };

check("extração: usa o nome do catálogo, guarda o nome do texto e liga as relações pelo nome antigo", () => {
  const ctx = resolverContextoCatalogo(
    {
      organizacao_id: "org-a",
      itens: itensA.itens,
      rejeitadas: itensA.rejeitadas,
    },
    "analise",
    [{ organizacao_id: "org-a" }]
  );
  const r = sanitizeExtractedPopiResult(
    popiBase,
    resposta(
      [
        { local_id: "e1", name: "Sistema SEI", entity_type: "sistema", catalogo_id: "sei", nome_no_texto: "Sistema SEI", description: "Usa o SEI", confidence: 0.9 },
        { local_id: "e2", name: "Sistema de Protocolo", entity_type: "sistema", description: "d", confidence: 0.8 },
        { local_id: "e3", name: "Sistema Velho", entity_type: "sistema", description: "d", confidence: 0.8 },
        { local_id: "e4", name: "Ferramenta nova", entity_type: "sistema", catalogo_id: "id-inventado", description: "d", confidence: 0.8 },
      ],
      [{ source_ref: "e1", target_ref: "Ferramenta nova", relation_type: "RELACIONADO_A", origin_kind: "documented" }]
    ),
    ctx
  );
  const porNome = new Map(r.entities.map((e) => [e.name, e]));
  const sei = porNome.get("SEI")!;
  assert.deepEqual(sei.catalogo_ref, { tipo: "sistema", id: "sei" });
  assert.equal(sei.nome_no_texto, "Sistema SEI");
  assert.ok(!porNome.has("Sistema Velho"), "rejeitada não é recriada");
  const protocolo = porNome.get("Sistema de Protocolo")!;
  assert.equal(protocolo.catalogo_ref, undefined);
  assert.equal(protocolo.possivel_duplicata_de?.id, itensA.itens.find((i) => i.nome === "Sistema de Protocolo Municipal")!.id);
  const nova = porNome.get("Ferramenta nova")!;
  assert.equal(nova.catalogo_ref, undefined);
  assert.equal(nova.possivel_duplicata_de, undefined);
  assert.equal(r.relations.length, 1);
  assert.equal(r.relations[0].source_key, sei.normalized_key);
});

check("extração: duas menções à mesma entidade do catálogo viram uma só", () => {
  const ctx = resolverContextoCatalogo({ organizacao_id: "org-a", itens: itensA.itens }, "analise", [{ organizacao_id: "org-a" }]);
  const r = sanitizeExtractedPopiResult(
    popiBase,
    resposta([
      { local_id: "e1", name: "SEI", entity_type: "sistema", description: "d", confidence: 0.7 },
      { local_id: "e2", name: "Sistema SEI", entity_type: "sistema", catalogo_id: "sei", description: "d", confidence: 0.9 },
    ]),
    ctx
  );
  assert.equal(r.entities.filter((e) => e.entity_type === "sistema").length, 1);
  assert.equal(r.entities[0].evidences.length, 2);
});

check("extração sem catálogo continua igual à de antes", () => {
  const r = sanitizeExtractedPopiResult(
    popiBase,
    resposta([{ local_id: "e1", name: "Sistema SEI", entity_type: "sistema", catalogo_id: "sei", description: "d", confidence: 0.9 }])
  );
  assert.equal(r.entities[0].name, "Sistema SEI");
  assert.equal(r.entities[0].catalogo_ref, undefined);
});

function intelComEntidades(entities: ExtractedPopiEntity[]): PopiIntelligenceDoc {
  return {
    popi_id: "popi-2",
    secretaria_id: "sec-1",
    secretaria_name: "Administração",
    organizacao_id: "org-a",
    department: "Compras",
    division: "",
    report_number: "002/2026",
    popi_title: "Outro procedimento",
    popi_status: "aprovado",
    source_hash: "h",
    popi_updated_at: agora,
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u1",
    model_used: "m",
    summary_digest: "r",
    entities,
    relations: [],
    improvement_signals: [],
  };
}
const e = (name: string, extra: Partial<ExtractedPopiEntity> = {}): ExtractedPopiEntity => ({
  local_id: name,
  normalized_key: name,
  name,
  entity_type: "sistema",
  description: "d",
  confidence: 0.9,
  evidences: [],
  ...extra,
});

check("catálogo: entidade com referência grava no id do catálogo e o nome do texto vira sinônimo", () => {
  const sei = ent("sistema", "SEI", { validada: true });
  const entradas = entradasDoPopi(
    intelComEntidades([e("SEI", { catalogo_ref: { tipo: "sistema", id: "sei" }, nome_no_texto: "Sistema SEI" })])
  ).filter((x) => x.tipo === "sistema");
  assert.equal(entradas.length, 1);
  assert.equal(entradas[0].id, "sei");
  const plano = planejarGravacaoCatalogo(sei, entradas[0], { organizacaoId: "org-a", uid: "u1", agoraIso: agora });
  assert.ok(plano.acao === "atualizar");
  const campos = (plano as { campos: Record<string, unknown> }).campos;
  assert.deepEqual(campos.sinonimos, ["Sistema SEI"]);
  assert.equal(campos.validacao, undefined, "validação não muda");
  assert.equal(campos.nome, undefined, "nome não muda");
});

check("catálogo: possível duplicata nasce pendente com aviso; existente não ganha aviso nem muda", () => {
  const dup = { tipo: "sistema" as const, id: "sei", nome: "SEI", motivo: "Nome parecido com SEI" };
  const entrada = entradasDoPopi(intelComEntidades([e("SEI Eletrônico", { possivel_duplicata_de: dup })])).find((x) => x.tipo === "sistema")!;
  const criada = planejarGravacaoCatalogo(null, entrada, { organizacaoId: "org-a", uid: "u1", agoraIso: agora });
  assert.ok(criada.acao === "criar");
  const dados = (criada as { dados: EntidadeCatalogo }).dados;
  assert.equal(dados.validacao.status, "pendente");
  assert.equal(dados.possivel_duplicata_de?.id, "sei");
  assert.equal(dados.possivel_duplicata_de?.motivo, "Nome parecido com SEI");
  assert.equal(dados.status_registro, "ativo", "não é fundida");
  const jaExiste = planejarGravacaoCatalogo(dados, { ...entrada, popiId: "outro" }, { organizacaoId: "org-a", uid: "u1", agoraIso: agora });
  assert.ok(jaExiste.acao === "atualizar");
  assert.equal((jaExiste as { campos: Record<string, unknown> }).campos.possivel_duplicata_de, undefined);
});

console.log(`\n${ok} verificações passaram.`);
