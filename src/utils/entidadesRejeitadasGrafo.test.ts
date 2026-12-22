import assert from "node:assert/strict";
import type { POPI } from "../types";
import type { EntidadeCatalogo, StatusValidacaoEntidade } from "../types/catalogo";
import {
  KNOWLEDGE_ENTITY_TYPES,
  TIPO_TODOS,
  type ExtractedPopiEntity,
  type ExtractedPopiRelation,
  type KnowledgeEntityType,
  type PopiIntelligenceDoc,
} from "../types/intelligence";
import {
  agruparCatalogoPorTipo,
  criarEntidadeCatalogo,
  idEntidadeCatalogo,
  montarValidacao,
} from "./catalogoEntidades.ts";
import { buildNormalizedEntityKey, normalizeEntityStem } from "./entityNormalization.ts";
import {
  assembleKnowledgeGraph,
  createDefaultGraphFilterState,
  grauParaFiltroDeLigacoes,
  grausVisiveisSemRejeitadas,
  projectFilteredGraph,
} from "./knowledgeGraph.ts";
import { CONSULTA_PADRAO, consultarCatalogo } from "./consultaCatalogo.ts";
import { montarIndiceDeLigacoes } from "./explorarCatalogo.ts";
import { criarRelacao } from "./relacoesCatalogo.ts";

const agora = "2026-03-01T10:00:00.000Z";
const semSelecao = { nodeId: null, edgeId: null };

let ok = 0;
function check(nome: string, fn: () => void) {
  fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

function ent(tipo: KnowledgeEntityType, nome: string, status: StatusValidacaoEntidade = "pendente"): EntidadeCatalogo {
  const base = criarEntidadeCatalogo(
    {
      tipo,
      id: idEntidadeCatalogo(tipo, nome, "sec-1"),
      nome,
      nomeNormalizado: normalizeEntityStem(nome, tipo),
      definicao: `Definição de ${nome}`,
      popiId: "popi-1",
      secretariaId: "sec-1",
    },
    { organizacaoId: "org-a", uid: "u1", agoraIso: agora }
  );
  if (status === "pendente") return base;
  return {
    ...base,
    validacao: montarValidacao(status === "validada" ? "validar" : "rejeitar", { uid: "u9", nome: "Ana" }, agora),
  };
}

function mencao(tipo: KnowledgeEntityType, nome: string): ExtractedPopiEntity {
  return {
    local_id: `loc_${tipo}_${nome}`,
    normalized_key: buildNormalizedEntityKey(tipo, nome),
    name: nome,
    entity_type: tipo,
    description: `Descrição de ${nome}`,
    confidence: 0.9,
    evidences: [],
  };
}

function ligacao(de: ExtractedPopiEntity, para: ExtractedPopiEntity | "procedimento_atual"): ExtractedPopiRelation {
  return {
    local_id: `r_${de.local_id}_${para === "procedimento_atual" ? "proc" : para.local_id}`,
    source_key: de.local_id,
    target_key: para === "procedimento_atual" ? para : para.local_id,
    relation_type: "UTILIZA",
    origin_kind: "documented",
    description: "desc",
    justification: "just",
    confidence: 0.9,
    evidences: [
      {
        popi_id: "popi-1",
        popi_report_number: "001/2026",
        popi_title: "Abertura",
        secretaria_id: "sec-1",
        secretaria_name: "Administração",
        source_field: "Etapas",
        snippet: "trecho",
      },
    ],
  };
}

function popi(): POPI {
  return {
    id: "popi-1",
    report_number: "001/2026",
    sequential_number: 1,
    year: 2026,
    secretaria_id: "sec-1",
    secretaria_name: "Administração",
    organizacao_id: "org-a",
    title: "Abertura",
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

const sei = mencao("sistema", "SEI");
const risco = mencao("risco", "Atraso");

function analise(): PopiIntelligenceDoc {
  return {
    popi_id: "popi-1",
    secretaria_id: "sec-1",
    secretaria_name: "Administração",
    organizacao_id: "org-a",
    department: "Compras",
    division: "",
    report_number: "001/2026",
    popi_title: "Abertura",
    popi_status: "aprovado",
    source_hash: "h",
    popi_updated_at: agora,
    popi_version_count: 1,
    analyzed_at: agora,
    analyzed_by: "u1",
    model_used: "m",
    summary_digest: "Resumo",
    entities: [sei, risco],
    relations: [ligacao(sei, "procedimento_atual"), ligacao(risco, sei)],
    improvement_signals: [],
  } as PopiIntelligenceDoc;
}

function montar(catalogo: EntidadeCatalogo[], analiseUsada: PopiIntelligenceDoc = analise()) {
  return assembleKnowledgeGraph({
    visiblePopis: [popi()],
    extractions: { "popi-1": analiseUsada },
    catalogo: agruparCatalogoPorTipo(catalogo),
    organizacaoId: "org-a",
  });
}

function noPorNome(grafo: ReturnType<typeof montar>, nome: string) {
  const no = grafo.nodes.find((n) => n.name === nome);
  assert.ok(no, `nó ${nome} precisa existir no grafo montado`);
  return no!;
}

const catalogoBase = () => [ent("sistema", "SEI"), ent("risco", "Atraso"), ent("setor", "Compras")];

check("entidade rejeitada some do recorte com showRejected false e as relações no catálogo ficam intactas", () => {
  const seiEnt = ent("sistema", "SEI", "rejeitada");
  const catalogo = [seiEnt, ent("risco", "Atraso"), ent("setor", "Compras")];
  const relacao = criarRelacao(
    {
      de: { tipo: "sistema", id: seiEnt.id, nome: seiEnt.nome },
      para: { tipo: "risco", id: catalogo[1].id, nome: catalogo[1].nome },
      tipoRelacao: "UTILIZA",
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
  );
  assert.ok(relacao, "a relação de catálogo precisa existir para provar que rejeitar a entidade não a altera");
  const relacaoAntes = JSON.stringify(relacao);
  const grafo = assembleKnowledgeGraph({
    visiblePopis: [popi()],
    extractions: { "popi-1": analise() },
    catalogo: agruparCatalogoPorTipo(catalogo),
    relacoes: [relacao!],
    organizacaoId: "org-a",
  });
  const noSei = noPorNome(grafo, "SEI");
  assert.equal(noSei.validation_status, "rejected");
  assert.ok(grafo.nodes.some((n) => n.id === noSei.id), "o nó continua no grafo montado, só some na visualização");
  assert.ok(
    grafo.edges.some((e) => e.source === noSei.id || e.target === noSei.id),
    "as ligações da entidade rejeitada continuam no grafo montado"
  );

  const recorte = projectFilteredGraph(grafo, createDefaultGraphFilterState(), semSelecao);
  assert.equal(recorte.nodes.some((n) => n.id === noSei.id), false);
  assert.equal(
    recorte.edges.some((e) => e.source === noSei.id || e.target === noSei.id),
    false
  );
  assert.ok(recorte.nodes.some((n) => n.name === "Atraso"));
  assert.equal(JSON.stringify(relacao), relacaoAntes, "rejeitar a entidade não altera a relação");
});

check("com showRejected true a entidade rejeitada e as ligações dela voltam ao recorte", () => {
  const grafo = montar([ent("sistema", "SEI", "rejeitada"), ent("risco", "Atraso"), ent("setor", "Compras")]);
  const noSei = noPorNome(grafo, "SEI");
  const recorte = projectFilteredGraph(
    grafo,
    { ...createDefaultGraphFilterState(), showRejected: true },
    semSelecao
  );
  assert.ok(recorte.nodes.some((n) => n.id === noSei.id));
  assert.ok(recorte.edges.some((e) => e.source === noSei.id || e.target === noSei.id));
});

check("voltar a pendente ou validar restaura a entidade e as ligações no grafo", () => {
  const rejeitada = montar([ent("sistema", "SEI", "rejeitada"), ent("risco", "Atraso"), ent("setor", "Compras")]);
  const idSei = noPorNome(rejeitada, "SEI").id;
  assert.equal(
    projectFilteredGraph(rejeitada, createDefaultGraphFilterState(), semSelecao).nodes.some((n) => n.id === idSei),
    false
  );

  for (const status of ["pendente", "validada"] as const) {
    const restaurada = montar([ent("sistema", "SEI", status), ent("risco", "Atraso"), ent("setor", "Compras")]);
    const no = noPorNome(restaurada, "SEI");
    assert.equal(no.validation_status, status === "validada" ? "validated" : "pending");
    const recorte = projectFilteredGraph(restaurada, createDefaultGraphFilterState(), semSelecao);
    assert.ok(recorte.nodes.some((n) => n.id === no.id), `${status} devolve o nó`);
    assert.ok(
      recorte.edges.some((e) => e.source === no.id || e.target === no.id),
      `${status} devolve as ligações`
    );
  }
});

check("contadores e graus ativos não incluem entidade rejeitada nem as ligações dela", () => {
  const base = montar(catalogoBase());
  const rejeitada = montar([ent("sistema", "SEI", "rejeitada"), ent("risco", "Atraso"), ent("setor", "Compras")]);
  assert.equal(rejeitada.metrics.entitiesCount, base.metrics.entitiesCount - 1);
  assert.ok(rejeitada.metrics.connectionsCount < base.metrics.connectionsCount);
  assert.equal(
    rejeitada.metrics.connectionsCount,
    rejeitada.edges.filter((e) => {
      if (e.validation_status === "rejected") return false;
      const origem = rejeitada.nodesById.get(e.source);
      const destino = rejeitada.nodesById.get(e.target);
      return origem?.validation_status !== "rejected" && destino?.validation_status !== "rejected";
    }).length
  );
  const setor = noPorNome(rejeitada, "Compras");
  assert.ok(setor);
  assert.equal(rejeitada.metrics.relatedSectorsCount, base.metrics.relatedSectorsCount);
});

check("mínimo 2 usa o grau visível: 1 ligação visível + 1 com rejeitada sai com showRejected false e fica com true", () => {
  const analiseGrau = analise();
  analiseGrau.relations = [
    ligacao(sei, "procedimento_atual"),
    ligacao(risco, sei),
    ligacao(risco, "procedimento_atual"),
  ];
  const grafo = montar(
    [ent("sistema", "SEI", "rejeitada"), ent("risco", "Atraso"), ent("setor", "Compras")],
    analiseGrau
  );
  const noAtraso = noPorNome(grafo, "Atraso");
  assert.ok(noAtraso.degree >= 2, "o grau montado ainda soma a ligação com a entidade rejeitada");
  const grausVisiveis = grausVisiveisSemRejeitadas(grafo);
  assert.equal(grauParaFiltroDeLigacoes(noAtraso, false, grausVisiveis), 1);
  assert.equal(grauParaFiltroDeLigacoes(noAtraso, true, null), noAtraso.degree);

  const minimoDois = [{ tipo: TIPO_TODOS, minimo: 2 }];
  const semRejeitadas = projectFilteredGraph(
    grafo,
    { ...createDefaultGraphFilterState(), regrasLigacoes: minimoDois },
    semSelecao
  );
  assert.equal(
    semRejeitadas.nodes.some((n) => n.id === noAtraso.id),
    false,
    "com showRejected false o mínimo 2 não conta a ligação escondida"
  );

  const comRejeitadas = projectFilteredGraph(
    grafo,
    { ...createDefaultGraphFilterState(), showRejected: true, regrasLigacoes: minimoDois },
    semSelecao
  );
  assert.ok(
    comRejeitadas.nodes.some((n) => n.id === noAtraso.id),
    "com showRejected true o filtro mínimo continua usando node.degree"
  );
});

check("catálogo continua listando a entidade rejeitada no filtro Rejeitadas", () => {
  const catalogo = agruparCatalogoPorTipo([
    ent("sistema", "SEI", "rejeitada"),
    ent("risco", "Atraso"),
    ent("setor", "Compras"),
  ]);
  const linhas = consultarCatalogo(catalogo, montarIndiceDeLigacoes(catalogo, []), {
    ...CONSULTA_PADRAO,
    tipos: [...KNOWLEDGE_ENTITY_TYPES],
    situacao: "rejeitada",
  });
  assert.deepEqual(
    linhas.map((l) => l.entidade.nome),
    ["SEI"]
  );
});

console.log(`entidades rejeitadas no grafo: ${ok} ok`);
