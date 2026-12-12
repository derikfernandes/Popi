import assert from "node:assert/strict";
import type { EntidadeCatalogo } from "../types/catalogo";
import type { ExtractedPopiEntity, ExtractedPopiRelation, KgCrossRelationDoc, PopiIntelligenceDoc } from "../types/intelligence";
import { assembleKnowledgeGraph } from "./knowledgeGraph.ts";
import type { POPI } from "../types";
import { agruparCatalogoPorTipo, planejarMigracaoCatalogo } from "./catalogoEntidades.ts";
import {
  aproveitarIdsExistentes,
  redirecionarPontasDasRelacoes,
  camposDeValidacaoDaRelacao,
  chaveDoGrafoDaRef,
  chaveNoDoGrafo,
  chaveNoDoProcedimento,
  criarRelacao,
  fundirRelacao,
  idRelacao,
  indexarCatalogo,
  mapaDeRefsDoPopi,
  montarBuscaPorChave,
  montarEquivalencias,
  podeValidarRelacao,
  refDaChaveDoGrafo,
  relacaoDeCruzada,
  relacoesDoPopi,
  removerPopiDaRelacao,
  resolverEntidadeFinal,
  restringirEscopo,
} from "./relacoesCatalogo.ts";

const agora = "2026-03-01T10:00:00.000Z";
const ctx = { organizacaoId: "org-a", uid: "u1", agoraIso: agora };

function entidade(nome: string, tipo: ExtractedPopiEntity["entity_type"], extra: Partial<ExtractedPopiEntity> = {}): ExtractedPopiEntity {
  return {
    local_id: `loc_${nome}`,
    normalized_key: `ent_${tipo}_${nome.toLowerCase().replace(/\s+/g, "-")}`,
    name: nome,
    entity_type: tipo,
    description: `Descrição de ${nome}`,
    confidence: 0.9,
    evidences: [],
    ...extra,
  };
}

function relacao(source: string, target: string, tipo: ExtractedPopiRelation["relation_type"], popiId = "popi-1"): ExtractedPopiRelation {
  return {
    local_id: `r_${source}_${target}`,
    source_key: source,
    target_key: target,
    relation_type: tipo,
    origin_kind: "documented",
    description: "desc",
    justification: "just",
    confidence: 0.9,
    evidences: [
      {
        popi_id: popiId,
        popi_report_number: "001/2026",
        popi_title: "Abertura",
        secretaria_id: "sec-1",
        secretaria_name: "Administração",
        source_field: "Etapas",
        snippet: "trecho do POPI",
      },
    ],
  };
}

function intel(extra: Partial<PopiIntelligenceDoc> = {}): PopiIntelligenceDoc {
  return {
    popi_id: "popi-1",
    secretaria_id: "sec-1",
    secretaria_name: "Administração",
    organizacao_id: "org-a",
    department: "Compras",
    division: "",
    report_number: "001/2026",
    popi_title: "Abertura de licitação",
    popi_status: "aprovado",
    source_hash: "h1",
    popi_updated_at: "2026-02-01T00:00:00.000Z",
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u1",
    model_used: "m",
    summary_digest: "Resumo",
    entities: [
      entidade("ADMC", "sistema"),
      entidade("Risco de atraso", "risco"),
      entidade("Controle de prazo", "controle"),
    ],
    relations: [
      relacao("procedimento_atual", "loc_ADMC", "UTILIZA"),
      relacao("loc_Risco de atraso", "procedimento_atual", "IMPACTA"),
      relacao("loc_Controle de prazo", "loc_Risco de atraso", "MITIGA_RISCO"),
      relacao("loc_ADMC", "chave-que-nao-existe", "RELACIONADO_A"),
      relacao("loc_ADMC", "loc_ADMC", "RELACIONADO_A"),
    ],
    improvement_signals: [],
    ...extra,
  };
}

function catalogoDe(analises: PopiIntelligenceDoc[]) {
  const { catalogoPorOrganizacao } = planejarMigracaoCatalogo(analises, agora);
  return agruparCatalogoPorTipo(catalogoPorOrganizacao["org-a"] || []);
}

function achar(lista: EntidadeCatalogo[], nome: string): EntidadeCatalogo {
  const ent = lista.find((e) => e.nome === nome);
  assert.ok(ent, `entidade ${nome} não encontrada`);
  return ent!;
}

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

check("relações do POPI apontam para o catálogo, ignorando pontas desconhecidas e laços", () => {
  const rels = relacoesDoPopi(intel(), ctx);
  assert.equal(rels.length, 3);
  const uso = rels.find((r) => r.tipo_relacao === "UTILIZA")!;
  assert.deepEqual([uso.de.tipo, uso.de.id], ["procedimento", "popi-1"]);
  assert.deepEqual([uso.para.tipo, uso.para.id], ["sistema", "admc"]);
  assert.deepEqual(uso.entidades, ["procedimento/popi-1", "sistema/admc"]);
  assert.equal(uso.natureza, "documentada");
  assert.equal(uso.validacao.status, "pendente");
  assert.equal(uso.restrita, false);
  assert.deepEqual(uso.popi_ids, ["popi-1"]);
  assert.deepEqual(uso.secretaria_ids, ["sec-1"]);
  assert.equal(uso.evidencias.length, 1);
});

check("relação com risco ou controle é marcada como restrita", () => {
  const rels = relacoesDoPopi(intel(), ctx);
  const impacta = rels.find((r) => r.tipo_relacao === "IMPACTA")!;
  const mitiga = rels.find((r) => r.tipo_relacao === "MITIGA_RISCO")!;
  assert.equal(impacta.restrita, true);
  assert.equal(mitiga.restrita, true);
  assert.ok(impacta.de.id.endsWith("--sec-1"));
});

check("o id da relação só depende das pontas e do tipo, não do POPI nem da ordem", () => {
  const a = relacoesDoPopi(intel(), ctx).find((r) => r.tipo_relacao === "UTILIZA")!;
  const outro = intel({
    popi_id: "popi-1",
    entities: [entidade("Sistema ADMC", "sistema"), ...intel().entities.slice(1)],
    relations: [relacao("loc_Sistema ADMC", "procedimento_atual", "UTILIZA")],
  });
  const b = relacoesDoPopi(outro, ctx)[0];
  assert.notEqual(a.id, b.id);
  const c = relacoesDoPopi(intel(), ctx).find((r) => r.tipo_relacao === "UTILIZA")!;
  assert.equal(a.id, c.id);
  assert.equal(idRelacao(a.de, "UTILIZA", a.para), a.id);
  assert.ok(/^[a-zA-Z0-9_-]+$/.test(a.id) && a.id.length <= 120);
});

check("a mesma relação vinda de outro POPI soma o POPI e preserva a validação", () => {
  const existente = relacoesDoPopi(intel(), ctx).find((r) => r.tipo_relacao === "UTILIZA")!;
  existente.validacao = { status: "validada", validado_por_uid: "u9", validado_por_nome: "Ana", validado_em: agora, observacao: "ok", origem: "humano" };
  const segundo = intel({ popi_id: "popi-2", secretaria_id: "sec-2", entities: [entidade("ADMC", "sistema")], relations: [relacao("procedimento_atual", "loc_ADMC", "UTILIZA", "popi-2")] });
  const nova = relacoesDoPopi(segundo, { ...ctx, agoraIso: "2026-04-01T00:00:00.000Z" })[0];
  assert.equal(nova.para.id, existente.para.id);
  assert.notEqual(nova.de.id, existente.de.id);

  const mesmaPonta = { ...nova, de: existente.de, entidades: existente.entidades, id: existente.id };
  const plano = fundirRelacao(existente, mesmaPonta, "2026-04-01T00:00:00.000Z", "u2");
  assert.equal(plano.acao, "atualizar");
  if (plano.acao === "atualizar") {
    assert.deepEqual(plano.campos.popi_ids, ["popi-1", "popi-2"]);
    assert.deepEqual(plano.campos.secretaria_ids, ["sec-1", "sec-2"]);
    assert.equal("validacao" in plano.campos, false);
    assert.equal("de" in plano.campos, false);
    assert.equal("status_registro" in plano.campos, false);
  }
  assert.equal(fundirRelacao(existente, existente, agora, "u1").acao, "nada");
});

check("reanalisar sem citar a relação tira só o POPI e as evidências dele", () => {
  const rel = relacoesDoPopi(intel(), ctx)[0];
  const campos = removerPopiDaRelacao({ ...rel, popi_ids: ["popi-1", "popi-2"] }, "popi-1", agora, "u1")!;
  assert.deepEqual(campos.popi_ids, ["popi-2"]);
  assert.deepEqual(campos.evidencias, []);
  assert.equal(removerPopiDaRelacao(rel, "popi-9", agora, "u1"), null);
});

check("relação de entidade para ela mesma, tipo inválido ou sem POPI não é criada", () => {
  const base = relacoesDoPopi(intel(), ctx)[0];
  const dados = { de: base.de, para: base.para, tipoRelacao: base.tipo_relacao, natureza: base.natureza, descricao: "", justificativa: "", confianca: 0.8, evidencias: [], entrePopis: false, popiIds: ["p"], secretariaIds: ["s"] };
  assert.ok(criarRelacao(dados, { ...ctx, geradaPor: "analise_popi" }));
  assert.equal(criarRelacao({ ...dados, para: base.de }, { ...ctx, geradaPor: "analise_popi" }), null);
  assert.equal(criarRelacao({ ...dados, tipoRelacao: "INVENTADA" as never }, { ...ctx, geradaPor: "analise_popi" }), null);
  assert.equal(criarRelacao({ ...dados, popiIds: [] }, { ...ctx, geradaPor: "analise_popi" }), null);
  assert.equal(criarRelacao({ ...dados, secretariaIds: [] }, { ...ctx, geradaPor: "analise_popi" }), null);
});

check("ponteiros: segue 'mesclado em' e 'reclassificado para', sem cair em ciclo", () => {
  const catalogo = catalogoDe([intel({ entities: [entidade("ADMC", "sistema"), entidade("Sistema Antigo", "sistema"), entidade("Manual", "documento")] })]);
  const indice = indexarCatalogo(catalogo);
  const admc = achar(catalogo.sistema, "ADMC");
  const antigo = achar(catalogo.sistema, "Sistema Antigo");
  const manual = achar(catalogo.documento, "Manual");

  antigo.status_registro = "mesclado";
  antigo.mesclado_em = { tipo: "sistema", id: admc.id };
  const final = resolverEntidadeFinal(indice, antigo);
  assert.equal(final.entidade?.id, admc.id);
  assert.equal(final.seguiuPonteiro, true);

  manual.status_registro = "arquivado";
  manual.reclassificado_para = { tipo: "sistema", id: admc.id };
  assert.equal(resolverEntidadeFinal(indice, manual).entidade?.id, admc.id);

  admc.mesclado_em = { tipo: "sistema", id: antigo.id };
  const ciclo = resolverEntidadeFinal(indice, admc);
  assert.ok(ciclo.entidade);
  assert.equal(resolverEntidadeFinal(indice, { tipo: "sistema", id: "nao-existe" }).entidade, null);
});

check("equivalências vêm do catálogo: nome, sinônimo e entidade mesclada", () => {
  const catalogo = catalogoDe([
    intel({ entities: [entidade("ADMC", "sistema"), entidade("Sistema de Compras", "sistema"), entidade("Financeiro", "setor")] }),
  ]);
  const admc = achar(catalogo.sistema, "ADMC");
  const compras = achar(catalogo.sistema, "Sistema de Compras");
  admc.sinonimos = ["ADMC web"];
  admc.sinonimos_normalizados = ["admc-web"];

  let mapa = montarEquivalencias(catalogo);
  assert.equal(mapa.get(chaveNoDoGrafo("sistema", admc.nome_normalizado))?.nome, "ADMC");
  assert.equal(mapa.get(chaveNoDoGrafo("sistema", "admc-web"))?.entidade.id, admc.id);
  assert.notEqual(mapa.get(chaveNoDoGrafo("sistema", compras.nome_normalizado))?.entidade.id, admc.id);

  compras.status_registro = "mesclado";
  compras.mesclado_em = { tipo: "sistema", id: admc.id };
  mapa = montarEquivalencias(catalogo);
  assert.equal(mapa.get(chaveNoDoGrafo("sistema", compras.nome_normalizado))?.entidade.id, admc.id);
  assert.equal(mapa.get(chaveNoDoGrafo("sistema", compras.nome_normalizado))?.nome, "ADMC");
});

check("sinônimo de uma entidade nunca engole o nome principal de outra entidade ativa", () => {
  const catalogo = catalogoDe([intel({ entities: [entidade("ADMC", "sistema"), entidade("Compras Web", "sistema")] })]);
  const admc = achar(catalogo.sistema, "ADMC");
  const web = achar(catalogo.sistema, "Compras Web");
  admc.sinonimos_normalizados = [web.nome_normalizado];
  const mapa = montarEquivalencias(catalogo);
  assert.equal(mapa.get(chaveNoDoGrafo("sistema", web.nome_normalizado))?.entidade.id, web.id);
});

check("aviso de possível duplicata aparece como 'revisar' enquanto está pendente", () => {
  const catalogo = catalogoDe([intel({ entities: [entidade("ADMC", "sistema")] })]);
  const admc = achar(catalogo.sistema, "ADMC");
  admc.possivel_duplicata_de = { id: "outro", motivo: "parece" };
  assert.equal(montarEquivalencias(catalogo).get(chaveNoDoGrafo("sistema", admc.nome_normalizado))?.revisarDuplicata, true);
  admc.validacao = { ...admc.validacao, status: "validada" };
  assert.equal(montarEquivalencias(catalogo).get(chaveNoDoGrafo("sistema", admc.nome_normalizado))?.revisarDuplicata, false);
});

check("chave do grafo de uma ponta segue o ponteiro; procedimento usa o id do POPI", () => {
  const catalogo = catalogoDe([intel()]);
  const indice = indexarCatalogo(catalogo);
  const admc = achar(catalogo.sistema, "ADMC");
  assert.equal(chaveDoGrafoDaRef(indice, { tipo: "sistema", id: admc.id, nome: "ADMC" }), chaveNoDoGrafo("sistema", admc.nome_normalizado));
  assert.equal(chaveDoGrafoDaRef(indice, { tipo: "procedimento", id: "popi-1", nome: "x" }), chaveNoDoProcedimento("popi-1"));
  assert.equal(chaveDoGrafoDaRef(indice, { tipo: "sistema", id: "sumiu", nome: "x" }), null);
});

check("relação cruzada vira relação do catálogo e risco fica só nas secretarias onde aparece", () => {
  const popi1 = intel();
  const popi2 = intel({ popi_id: "popi-2", secretaria_id: "sec-2", popi_title: "Pagamento", entities: [entidade("ADMC", "sistema")], relations: [] });
  const catalogo = catalogoDe([popi1, popi2]);
  const indice = indexarCatalogo(catalogo);
  const busca = montarBuscaPorChave(catalogo);
  const procedimentos = new Map([["popi-1", { titulo: popi1.popi_title }], ["popi-2", { titulo: popi2.popi_title }]]);
  const secretariaDoPopi = (id: string) => (id === "popi-1" ? "sec-1" : id === "popi-2" ? "sec-2" : undefined);
  const base = { busca, indice, procedimentos, secretariaDoPopi };

  const cruzada: KgCrossRelationDoc = {
    id: "xrel_1",
    source_canonical_key: chaveNoDoProcedimento("popi-2"),
    source_name: "Pagamento",
    source_type: "procedimento",
    target_canonical_key: chaveNoDoGrafo("sistema", "admc"),
    target_name: "ADMC",
    target_type: "sistema",
    relation_type: "UTILIZA",
    origin_kind: "inferred",
    description: "d",
    justification: "j",
    source_popi_ids: ["popi-1", "popi-2"],
    secretaria_ids: ["sec-1", "sec-2"],
    organizacao_id: "org-a",
    scope_key: "sec-1__sec-2",
    evidences: [],
    confidence: 0.8,
    confidence_level: "alto",
    analyzed_at: agora,
  };
  const rel = relacaoDeCruzada(cruzada, base, { ...ctx, geradaPor: "analise_transversal" })!;
  assert.deepEqual([rel.de.tipo, rel.de.id], ["procedimento", "popi-2"]);
  assert.deepEqual([rel.para.tipo, rel.para.id], ["sistema", "admc"]);
  assert.equal(rel.natureza, "inferida");
  assert.equal(rel.entre_popis, true);
  assert.deepEqual(rel.secretaria_ids, ["sec-1", "sec-2"]);

  const risco = achar(catalogo.risco, "Risco de atraso");
  const comRisco = relacaoDeCruzada(
    { ...cruzada, id: "xrel_2", source_canonical_key: chaveNoDoGrafo("risco", risco.nome_normalizado), source_type: "risco", target_canonical_key: chaveNoDoProcedimento("popi-2"), target_type: "procedimento" },
    base,
    { ...ctx, geradaPor: "analise_transversal" }
  )!;
  assert.equal(comRisco.restrita, true);
  assert.deepEqual(comRisco.secretaria_ids, ["sec-1"]);
  assert.deepEqual(comRisco.popi_ids, ["popi-1"]);

  assert.equal(relacaoDeCruzada({ ...cruzada, target_canonical_key: "ent_sistema_que-nao-existe" }, base, { ...ctx, geradaPor: "analise_transversal" }), null);
});

check("restringir escopo descarta a relação quando a ponta restrita não aparece em nenhuma secretaria dela", () => {
  const catalogo = catalogoDe([intel()]);
  const indice = indexarCatalogo(catalogo);
  const impacta = relacoesDoPopi(intel(), ctx).find((r) => r.tipo_relacao === "IMPACTA")!;
  assert.ok(restringirEscopo(impacta, indice, () => "sec-1"));
  assert.equal(restringirEscopo({ ...impacta, secretaria_ids: ["sec-9"], popi_ids: ["popi-9"] }, indice, () => "sec-9"), null);
  assert.equal(restringirEscopo({ ...impacta, de: { ...impacta.de, id: "sumiu" } }, indice, () => "sec-1"), null);
});

check("refDaChaveDoGrafo prefere a entidade que aparece nos POPIs da relação", () => {
  const popi1 = intel({ entities: [entidade("Financeiro", "setor")] });
  const popi2 = intel({ popi_id: "popi-2", secretaria_id: "sec-2", entities: [entidade("Financeiro", "setor")], relations: [] });
  const catalogo = catalogoDe([popi1, popi2]);
  const busca = montarBuscaPorChave(catalogo);
  const ref = refDaChaveDoGrafo(busca, chaveNoDoGrafo("setor", "financeiro"), "setor", ["popi-2"], new Map());
  assert.equal(ref?.id, "financeiro--sec-2");
});

check("o mapa de refs do POPI cobre os nomes que a IA usa para o procedimento", () => {
  const refs = mapaDeRefsDoPopi(intel());
  for (const chave of ["procedimento_atual", "popi-1"]) assert.equal(refs.get(chave)?.id, "popi-1");
  assert.equal(refs.get("loc_ADMC")?.tipo, "sistema");
});

check("validação: admin ou membro da secretaria; grava no próprio documento", () => {
  const rel = relacoesDoPopi(intel(), ctx)[0];
  const membro = { active: true, role: "member", secretaria_ids: ["sec-1"] } as never;
  const estranho = { active: true, role: "member", secretaria_ids: ["sec-2"] } as never;
  const admin = { active: true, role: "admin", secretaria_ids: [] } as never;
  assert.equal(podeValidarRelacao(null, membro, rel), true);
  assert.equal(podeValidarRelacao(null, estranho, rel), false);
  assert.equal(podeValidarRelacao(null, admin, rel), true);
  const campos = camposDeValidacaoDaRelacao("validar", { uid: "u1", nome: "Ana" }, agora, "confere") as { validacao: { status: string; validado_por_uid: string } };
  assert.equal(campos.validacao.status, "validada");
  assert.equal(campos.validacao.validado_por_uid, "u1");
});

function popiBasico(id: string, titulo: string, secretaria = "sec-1"): POPI {
  return {
    id,
    report_number: "001/2026",
    sequential_number: 1,
    year: 2026,
    secretaria_id: secretaria,
    secretaria_name: secretaria,
    organizacao_id: "org-a",
    title: titulo,
    department: "Compras",
    division: "",
    status: "aprovado",
    routine_category: "",
    improvement_categories: [],
    created_by: "u",
    updated_by: "u",
    created_at: agora,
    updated_at: agora,
    approved_at: null,
    archived_at: null,
  } as POPI;
}

check("grafo usa as relações do catálogo e a validação mora no documento da relação", () => {
  const analise = intel();
  const catalogo = catalogoDe([analise]);
  const relacoes = relacoesDoPopi(analise, ctx);
  const popis = [popiBasico("popi-1", analise.popi_title)];
  const montar = () =>
    assembleKnowledgeGraph({ visiblePopis: popis, extractions: { "popi-1": analise }, catalogo, relacoes, organizacaoId: "org-a" });

  let grafo = montar();
  const uso = relacoes.find((r) => r.tipo_relacao === "UTILIZA")!;
  const aresta = grafo.edges.find((e) => e.relacao_id === uso.id);
  assert.ok(aresta, "a aresta aponta para o documento da relação");
  assert.equal(aresta!.validation_status, "pending");
  const no = grafo.nodes.find((n) => n.catalogo_ref?.id === "admc");
  assert.equal(no?.catalogo_ref?.tipo, "sistema");

  uso.validacao = { status: "validada", validado_por_uid: "u9", validado_por_nome: "Ana", validado_em: agora, observacao: null, origem: "humano" };
  grafo = montar();
  assert.equal(grafo.edges.find((e) => e.relacao_id === uso.id)?.validation_status, "validated");
  uso.validacao = { ...uso.validacao, status: "rejeitada" };
  grafo = montar();
  assert.equal(grafo.edges.find((e) => e.relacao_id === uso.id)?.validation_status, "rejected");
});

check("grafo: dois nomes do catálogo ligados por sinônimo viram um nó; entidades ativas diferentes ficam separadas", () => {
  const analise = intel({ entities: [entidade("ADMC", "sistema"), entidade("ADMC Web", "sistema"), entidade("Compras Web", "sistema")], relations: [] });
  const catalogo = catalogoDe([analise]);
  const admc = achar(catalogo.sistema, "ADMC");
  const web = achar(catalogo.sistema, "ADMC Web");
  admc.sinonimos = ["ADMC Web"];
  admc.sinonimos_normalizados = [web.nome_normalizado];
  web.status_registro = "mesclado";
  web.mesclado_em = { tipo: "sistema", id: admc.id };
  const grafo = assembleKnowledgeGraph({
    visiblePopis: [popiBasico("popi-1", analise.popi_title)],
    extractions: { "popi-1": analise },
    catalogo,
    organizacaoId: "org-a",
  });
  const sistemas = grafo.nodes.filter((n) => n.entity_type === "sistema").map((n) => n.name).sort();
  assert.deepEqual(sistemas, ["ADMC", "Compras Web"]);
});

check("grafo: relação entre procedimentos só aparece se todos os POPIs forem visíveis", () => {
  const a = intel({ popi_id: "popi-a", entities: [], relations: [] });
  const b = intel({ popi_id: "popi-b", popi_title: "Outro", entities: [], relations: [] });
  const catalogo = catalogoDe([a, b]);
  const rel = criarRelacao(
    {
      de: { tipo: "procedimento", id: "popi-a", nome: "A" },
      para: { tipo: "procedimento", id: "popi-b", nome: "B" },
      tipoRelacao: "DEPENDE_DE",
      natureza: "inferida",
      descricao: "d",
      justificativa: "j",
      confianca: 0.8,
      evidencias: [],
      entrePopis: true,
      popiIds: ["popi-a", "popi-b"],
      secretariaIds: ["sec-1"],
    },
    { ...ctx, geradaPor: "analise_transversal" }
  )!;
  const extractions = { "popi-a": a, "popi-b": b };
  const comAmbos = assembleKnowledgeGraph({ visiblePopis: [popiBasico("popi-a", "x"), popiBasico("popi-b", "y")], extractions, catalogo, relacoes: [rel], organizacaoId: "org-a" });
  assert.equal(comAmbos.edges.some((e) => e.relacao_id === rel.id), true);
  const soUm = assembleKnowledgeGraph({ visiblePopis: [popiBasico("popi-a", "x")], extractions, catalogo, relacoes: [rel], organizacaoId: "org-a" });
  assert.equal(soUm.edges.some((e) => e.relacao_id === rel.id), false);
});

check("reanálise: pontas de entidade fundida vão para quem ficou e relações iguais se juntam", () => {
  const mk = (de: { tipo: string; id: string }, para: { tipo: string; id: string }, popi: string) =>
    criarRelacao(
      {
        de: { ...de, nome: de.id } as never,
        para: { ...para, nome: para.id } as never,
        tipoRelacao: "UTILIZA",
        natureza: "inferida",
        descricao: "d",
        justificativa: "j",
        confianca: 0.8,
        evidencias: [],
        entrePopis: false,
        popiIds: [popi],
        secretariaIds: ["sec-1"],
      },
      { ...ctx, geradaPor: "analise_popi" }
    )!;
  const setor = { tipo: "setor", id: "financeiro--sec-1" };
  const dup = { tipo: "sistema", id: "sei" };
  const fica = { tipo: "sistema", id: "sistema-sei" };
  const aDup = mk(setor, dup, "popi-1");
  const aFica = mk(setor, fica, "popi-2");
  const resolver = (ref: { tipo: string; id: string }) => (ref.id === "sei" ? ({ ...fica, nome: "Sistema SEI" } as never) : null);
  const saida = redirecionarPontasDasRelacoes([aDup, aFica], resolver, agora, "u1");
  assert.equal(saida.length, 1);
  assert.equal(saida[0].id, aFica.id);
  assert.deepEqual([...saida[0].popi_ids].sort(), ["popi-1", "popi-2"]);
  const sozinha = redirecionarPontasDasRelacoes([aDup], resolver, agora, "u1");
  assert.equal(sozinha[0].para.id, "sistema-sei");
  assert.equal(sozinha[0].id, idRelacao(setor, "UTILIZA", fica));
  assert.deepEqual(sozinha[0].entidades, ["setor/financeiro--sec-1", "sistema/sistema-sei"]);
  const consigo = redirecionarPontasDasRelacoes([mk(dup, fica, "popi-1")], resolver, agora, "u1");
  assert.equal(consigo.length, 0, "uma coisa ligada a ela mesma não é relação");
});

check("reanálise: relação repontada por fusão mantém o documento antigo, sem duplicar", () => {
  const setor = { tipo: "setor" as const, id: "financeiro--sec-1", nome: "Financeiro" };
  const fica = { tipo: "sistema" as const, id: "sistema-sei", nome: "Sistema SEI" };
  const nova = criarRelacao(
    { de: setor, para: fica, tipoRelacao: "UTILIZA", natureza: "inferida", descricao: "d", justificativa: "j", confianca: 0.8, evidencias: [], entrePopis: false, popiIds: ["popi-1"], secretariaIds: ["sec-1"] },
    { ...ctx, geradaPor: "analise_popi" }
  )!;
  const antiga = { ...nova, id: "rel-id-antigo" };
  const [aproveitada] = aproveitarIdsExistentes([nova], [antiga]);
  assert.equal(aproveitada.id, "rel-id-antigo");
  const [arquivada] = aproveitarIdsExistentes([nova], [{ ...antiga, status_registro: "arquivado" as const }]);
  assert.equal(arquivada.id, nova.id);
});

console.log(`\n${ok} verificações de relações do catálogo passaram.`);
