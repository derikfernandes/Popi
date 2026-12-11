import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { POPI, UserProfile } from "../src/types";
import { filterPopisForUser } from "../src/permissions";
import type {
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  KgEntityResolutionDoc,
  KgValidationDoc,
  PopiIntelligenceDoc,
} from "../src/types/intelligence";
import {
  buildAllowedScopeKeys,
  buildDeterministicFirestoreId,
  buildNormalizedEntityKey,
  buildScopeKey,
} from "../src/utils/entityNormalization";
import { computePopiContentHash, evaluatePopiIndexStatus } from "../src/utils/contentHash";
import {
  assembleKnowledgeGraph,
  createDefaultGraphFilterState,
  projectFilteredGraph,
} from "../src/utils/knowledgeGraph";
import { registerIntelligenceRoutes } from "../api/intelligence";

const VALID_FIRESTORE_ID = /^[a-zA-Z0-9_\-]+$/;

function makePopi(overrides: Partial<POPI> & Pick<POPI, "id" | "secretaria_id" | "secretaria_name" | "title" | "report_number">): POPI {
  return {
    sequential_number: 1,
    year: 2026,
    department: "Departamento Geral",
    division: "Divisão Técnica",
    status: "aprovado",
    routine_category: "Atendimento ao cidadão",
    improvement_categories: ["Integração entre sistemas"],
    created_by: "uid-admin",
    updated_by: "uid-admin",
    created_at: "2026-10-01T10:00:00.000Z",
    updated_at: "2026-10-05T10:00:00.000Z",
    approved_at: "2026-10-05T10:00:00.000Z",
    archived_at: null,
    ...overrides,
  };
}

async function runTests() {
  console.log("1. Testando normalização semântica e IDs compatíveis com Firestore Rules...");

  const fin1 = buildNormalizedEntityKey("setor", "Departamento Financeiro");
  const fin2 = buildNormalizedEntityKey("setor", "Setor Financeiro");
  const fin3 = buildNormalizedEntityKey("setor", "Divisão Financeira");
  const fin4 = buildNormalizedEntityKey("setor", "Financeiro");
  assert.equal(fin1, fin2, "Departamento Financeiro == Setor Financeiro");
  assert.equal(fin2, fin3, "Setor Financeiro == Divisão Financeira");
  assert.equal(fin3, fin4, "Divisão Financeira == Financeiro");

  const sys1 = buildNormalizedEntityKey("sistema", "Sistema CROSS");
  const sys2 = buildNormalizedEntityKey("sistema", "CROSS");
  assert.equal(sys1, sys2, "Sistema CROSS == CROSS");

  const sams1 = buildNormalizedEntityKey("sistema", "Sistema E-SAMS");
  const sams2 = buildNormalizedEntityKey("sistema", "ESAMS");
  assert.equal(sams1, sams2, "Sistema E-SAMS == ESAMS");

  const lei1 = buildNormalizedEntityKey("legislacao", "Lei Municipal nº 1.234/2020");
  const lei2 = buildNormalizedEntityKey("legislacao", "Lei 1234/2020");
  assert.equal(lei1, lei2, "Lei Municipal nº 1.234/2020 == Lei 1234/2020");

  const detId = buildDeterministicFirestoreId("rel", `${fin1}__UTILIZA__${sys1}::extra/long/texto`);
  assert.ok(VALID_FIRESTORE_ID.test(detId), `ID válido para Firestore: ${detId}`);
  assert.ok(detId.length <= 128, "ID respeita limite <= 128 chars");

  console.log("2. Testando compartilhamento de entidades, documentadas vs inferidas e BFS em k-saltos...");

  const popiSaude1 = makePopi({
    id: "popi-saude-1",
    report_number: "Secretaria Saúde - Nº 001 - 2026",
    secretaria_id: "sec-saude",
    secretaria_name: "Saúde",
    department: "Central de Agendamentos",
    title: "Agendamento de Consultas Especializadas",
  });

  const popiSaude2 = makePopi({
    id: "popi-saude-2",
    report_number: "Secretaria Saúde - Nº 002 - 2026",
    secretaria_id: "sec-saude",
    secretaria_name: "Saúde",
    department: "Regulação Médica",
    title: "Regulação de Vagas de Exames",
  });

  const popiFin1 = makePopi({
    id: "popi-fin-1",
    report_number: "Secretaria Finanças - Nº 001 - 2026",
    secretaria_id: "sec-gestao",
    secretaria_name: "Gestão Administrativa e Finanças",
    department: "Contabilidade",
    title: "Liquidação de Convênios de Saúde",
  });

  const allPopis = [popiSaude1, popiSaude2, popiFin1];

  const procKeyS1 = buildNormalizedEntityKey("procedimento", popiSaude1.title, popiSaude1.id);
  const procKeyS2 = buildNormalizedEntityKey("procedimento", popiSaude2.title, popiSaude2.id);
  const procKeyF1 = buildNormalizedEntityKey("procedimento", popiFin1.title, popiFin1.id);

  const extractions: Record<string, PopiIntelligenceDoc> = {
    [popiSaude1.id]: {
      popi_id: popiSaude1.id,
      secretaria_id: "sec-saude",
      secretaria_name: "Saúde",
      department: popiSaude1.department,
      division: popiSaude1.division,
      report_number: popiSaude1.report_number,
      popi_title: popiSaude1.title,
      popi_status: "aprovado",
      source_hash: computePopiContentHash(popiSaude1),
      popi_updated_at: popiSaude1.updated_at,
      popi_version_count: 1,
      analyzed_at: "2026-10-06T12:00:00.000Z",
      analyzed_by: "uid-admin",
      model_used: "gemini-2.5-flash",
      summary_digest: "Rotina de oferta e marcação de vagas ambulatoriais usando CROSS e SAMS.",
      entities: [
        {
          local_id: "e1",
          normalized_key: buildNormalizedEntityKey("sistema", "Sistema CROSS"),
          name: "Sistema CROSS",
          entity_type: "sistema",
          description: "Portal estadual de oferta de vagas.",
          confidence: 0.96,
          evidences: [
            {
              popi_id: popiSaude1.id,
              popi_report_number: popiSaude1.report_number,
              popi_title: popiSaude1.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q11 - Sistemas",
              snippet: "Consulta diária de vagas liberadas no Sistema CROSS.",
            },
          ],
        },
        {
          local_id: "e2",
          normalized_key: buildNormalizedEntityKey("setor", "Departamento Financeiro"),
          name: "Departamento Financeiro",
          entity_type: "setor",
          description: "Valida cota orçamentária mensal.",
          confidence: 0.88,
          evidences: [
            {
              popi_id: popiSaude1.id,
              popi_report_number: popiSaude1.report_number,
              popi_title: popiSaude1.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q8 - Participantes",
              snippet: "Departamento Financeiro informa teto de agendamento.",
            },
          ],
        },
        {
          local_id: "e3",
          normalized_key: buildNormalizedEntityKey("risco", "Retrabalho em planilhas paralelas"),
          name: "Retrabalho em planilhas paralelas",
          entity_type: "risco",
          description: "Risco de divergência cadastral por exportação manual.",
          confidence: 0.74,
          evidences: [
            {
              popi_id: popiSaude1.id,
              popi_report_number: popiSaude1.report_number,
              popi_title: popiSaude1.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q14 - Gargalos",
              snippet: "Exportação manual de listas gera controles paralelos.",
            },
          ],
        },
      ],
      relations: [
        {
          local_id: "r1",
          source_key: procKeyS1,
          target_key: buildNormalizedEntityKey("sistema", "Sistema CROSS"),
          relation_type: "UTILIZA",
          origin_kind: "documented",
          description: "Agendamento utiliza o Sistema CROSS.",
          justification: "Declarado na pergunta 11.",
          confidence: 0.96,
          evidences: [
            {
              popi_id: popiSaude1.id,
              popi_report_number: popiSaude1.report_number,
              popi_title: popiSaude1.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q11 - Sistemas",
              snippet: "Utiliza o Sistema CROSS.",
            },
          ],
        },
        {
          local_id: "r2",
          source_key: procKeyS1,
          target_key: buildNormalizedEntityKey("risco", "Retrabalho em planilhas paralelas"),
          relation_type: "POSSUI_RISCO",
          origin_kind: "inferred",
          description: "Risco operacional inferido pelo uso de planilhas paralelas.",
          justification: "Inferido a partir do relato de exportação manual.",
          confidence: 0.74,
          evidences: [
            {
              popi_id: popiSaude1.id,
              popi_report_number: popiSaude1.report_number,
              popi_title: popiSaude1.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q14 - Gargalos",
              snippet: "Controles paralelos em planilha.",
            },
          ],
        },
      ],
      improvement_signals: [
        {
          id: "sig-1",
          title: "Integração via API com CROSS",
          category: "Integração entre sistemas",
          description: "Eliminar exportação manual de planilhas.",
          snippet: "Integração por APIs.",
        },
      ],
    },
    [popiSaude2.id]: {
      popi_id: popiSaude2.id,
      secretaria_id: "sec-saude",
      secretaria_name: "Saúde",
      department: popiSaude2.department,
      division: popiSaude2.division,
      report_number: popiSaude2.report_number,
      popi_title: popiSaude2.title,
      popi_status: "aprovado",
      source_hash: computePopiContentHash(popiSaude2),
      popi_updated_at: popiSaude2.updated_at,
      popi_version_count: 1,
      analyzed_at: "2026-10-06T12:05:00.000Z",
      analyzed_by: "uid-admin",
      model_used: "gemini-2.5-flash",
      summary_digest: "Classificação clínica e liberação de vagas de exames no CROSS.",
      entities: [
        {
          local_id: "e1",
          normalized_key: buildNormalizedEntityKey("sistema", "CROSS"),
          name: "CROSS",
          entity_type: "sistema",
          description: "Sistema onde as vagas reguladas são disponibilizadas.",
          confidence: 0.95,
          evidences: [
            {
              popi_id: popiSaude2.id,
              popi_report_number: popiSaude2.report_number,
              popi_title: popiSaude2.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q11 - Sistemas",
              snippet: "Publicação de cotas reguladas no CROSS.",
            },
          ],
        },
        {
          local_id: "e2",
          normalized_key: buildNormalizedEntityKey("legislacao", "Lei Federal 8080/1990"),
          name: "Lei Federal 8080/1990",
          entity_type: "legislacao",
          description: "Lei Orgânica da Saúde.",
          confidence: 0.92,
          evidences: [
            {
              popi_id: popiSaude2.id,
              popi_report_number: popiSaude2.report_number,
              popi_title: popiSaude2.title,
              secretaria_id: "sec-saude",
              secretaria_name: "Saúde",
              source_field: "Q9 - Normas",
              snippet: "Lei 8080/1990.",
            },
          ],
        },
      ],
      relations: [
        {
          local_id: "r1",
          source_key: procKeyS2,
          target_key: buildNormalizedEntityKey("sistema", "CROSS"),
          relation_type: "UTILIZA",
          origin_kind: "documented",
          description: "Regulação publica vagas no CROSS.",
          justification: "Documentado no passo a passo.",
          confidence: 0.95,
          evidences: [],
        },
      ],
      improvement_signals: [],
    },
    [popiFin1.id]: {
      popi_id: popiFin1.id,
      secretaria_id: "sec-gestao",
      secretaria_name: "Gestão Administrativa e Finanças",
      department: popiFin1.department,
      division: popiFin1.division,
      report_number: popiFin1.report_number,
      popi_title: popiFin1.title,
      popi_status: "aprovado",
      source_hash: computePopiContentHash(popiFin1),
      popi_updated_at: popiFin1.updated_at,
      popi_version_count: 1,
      analyzed_at: "2026-10-06T12:10:00.000Z",
      analyzed_by: "uid-admin",
      model_used: "gemini-2.5-flash",
      summary_digest: "Liquidação financeira no SEI mediante relatório sigiloso de empenho.",
      entities: [
        {
          local_id: "e1",
          normalized_key: buildNormalizedEntityKey("setor", "Setor Financeiro"),
          name: "Setor Financeiro",
          entity_type: "setor",
          description: "Efetua liquidação contábil da despesa.",
          confidence: 0.94,
          evidences: [
            {
              popi_id: popiFin1.id,
              popi_report_number: popiFin1.report_number,
              popi_title: popiFin1.title,
              secretaria_id: "sec-gestao",
              secretaria_name: "Gestão Administrativa e Finanças",
              source_field: "Q8 - Participantes",
              snippet: "TRECHO CONFIDENCIAL FINANCAS: Setor Financeiro confere nota fiscal.",
            },
          ],
        },
        {
          local_id: "e2",
          normalized_key: buildNormalizedEntityKey("sistema", "Sistema SEI"),
          name: "Sistema SEI",
          entity_type: "sistema",
          description: "Tramitação de processos financeiros.",
          confidence: 0.97,
          evidences: [
            {
              popi_id: popiFin1.id,
              popi_report_number: popiFin1.report_number,
              popi_title: popiFin1.title,
              secretaria_id: "sec-gestao",
              secretaria_name: "Gestão Administrativa e Finanças",
              source_field: "Q11 - Sistemas",
              snippet: "Processo eletrônico exclusivo no Sistema SEI.",
            },
          ],
        },
      ],
      relations: [],
      improvement_signals: [],
    },
  };

  const crossSaudeScope = buildScopeKey(["sec-saude"]);
  const crossMultiScope = buildScopeKey(["sec-saude", "sec-gestao"]);

  const crossRelations: KgCrossRelationDoc[] = [
    {
      id: buildDeterministicFirestoreId("xrel", `${procKeyS1}__DEPENDE_DE__${procKeyS2}`),
      source_canonical_key: procKeyS1,
      source_name: popiSaude1.title,
      source_type: "procedimento",
      target_canonical_key: procKeyS2,
      target_name: popiSaude2.title,
      target_type: "procedimento",
      relation_type: "DEPENDE_DE",
      origin_kind: "inferred",
      description: "O agendamento depende da prévia liberação de vagas pela Regulação.",
      justification: "A saída da Regulação no CROSS alimenta o gatilho do Agendamento.",
      source_popi_ids: [popiSaude1.id, popiSaude2.id],
      secretaria_ids: crossSaudeScope.secretariaIds,
      scope_key: crossSaudeScope.scopeKey,
      evidences: [],
      confidence: 0.86,
      confidence_level: "alto",
      analyzed_at: "2026-10-06T12:15:00.000Z",
    },
    {
      id: buildDeterministicFirestoreId("xrel", `${procKeyF1}__DEPENDE_DE__${procKeyS2}`),
      source_canonical_key: procKeyF1,
      source_name: popiFin1.title,
      source_type: "procedimento",
      target_canonical_key: procKeyS2,
      target_name: popiSaude2.title,
      target_type: "procedimento",
      relation_type: "DEPENDE_DE",
      origin_kind: "inferred",
      description: "Liquidação depende de ateste de produção da Regulação.",
      justification: "Cruzamento entre faturamento e produção regulada.",
      source_popi_ids: [popiFin1.id, popiSaude2.id],
      secretaria_ids: crossMultiScope.secretariaIds,
      scope_key: crossMultiScope.scopeKey,
      evidences: [],
      confidence: 0.81,
      confidence_level: "alto",
      analyzed_at: "2026-10-06T12:15:00.000Z",
    },
  ];

  const resolutions: KgEntityResolutionDoc[] = [];
  const diagnostics: KgDiagnosticDoc[] = [
    {
      id: "diag_cross_secretaria",
      category: "oportunidade_integracao",
      title: "Integração SEI e CROSS",
      description: "Automatizar envio de produção para liquidação no SEI.",
      justification: "Reduz conferência manual entre Saúde e Finanças.",
      probable_impacts: ["Redução de prazo"],
      recommendations: ["Integrar via webhook"],
      limitations_note: null,
      related_entity_keys: [sys1],
      source_popi_ids: [popiSaude2.id, popiFin1.id],
      secretaria_ids: crossMultiScope.secretariaIds,
      scope_key: crossMultiScope.scopeKey,
      evidences: [],
      confidence: 0.8,
      confidence_level: "alto",
      analyzed_at: "2026-10-06T12:15:00.000Z",
    },
  ];

  // Visão Admin (acesso total)
  const adminGraph = assembleKnowledgeGraph({
    visiblePopis: allPopis,
    extractions,
    resolutions,
    crossRelations,
    diagnostics,
  });

  assert.equal(adminGraph.metrics.analyzedProceduresCount, 3);
  const crossNodeAdmin = adminGraph.nodesById.get(sys1);
  assert.ok(crossNodeAdmin, "Nó unificado do Sistema CROSS deve existir");
  assert.equal(crossNodeAdmin.shared_across_popis, true, "CROSS compartilhado entre 2 POPIs");
  assert.equal(crossNodeAdmin.source_popi_ids.length, 2);

  const finSectorAdmin = adminGraph.nodesById.get(fin1);
  assert.ok(finSectorAdmin, "Setor/Departamento Financeiro unificado deve existir");
  assert.equal(finSectorAdmin.source_popi_ids.length, 2, "Compartilhado entre Saúde e Finanças para Admin");
  assert.ok(adminGraph.metrics.documentedConnectionsCount >= 4);
  assert.ok(adminGraph.metrics.inferredConnectionsCount >= 3);

  // Teste de profundidade BFS (1 salto vs 2 saltos)
  const leiKey = buildNormalizedEntityKey("legislacao", "Lei Federal 8080/1990");
  const filterDepth1 = { ...createDefaultGraphFilterState(), maxDepth: 1 as const };
  const subDepth1 = projectFilteredGraph(adminGraph, filterDepth1, {
    nodeId: procKeyS1,
    edgeId: null,
  });
  assert.ok(
    !subDepth1.nodes.some((n) => n.id === leiKey),
    "Lei 8080 (a 2 saltos de popi-saude-1) não deve aparecer em maxDepth=1"
  );

  const filterDepth2 = { ...createDefaultGraphFilterState(), maxDepth: 2 as const };
  const subDepth2 = projectFilteredGraph(adminGraph, filterDepth2, {
    nodeId: procKeyS1,
    edgeId: null,
  });
  assert.ok(
    subDepth2.nodes.some((n) => n.id === leiKey),
    "Lei 8080 (conectada a popi-saude-2, vizinho de popi-saude-1) deve aparecer em maxDepth=2"
  );

  console.log("3. Testando validação e rejeição humana persistente após reanálise...");
  const inferredRiskEdge = adminGraph.edges.find(
    (e) => e.relation_type === "POSSUI_RISCO" && e.origin_kind === "inferred"
  );
  assert.ok(inferredRiskEdge, "Aresta inferida POSSUI_RISCO deve existir");

  const validations: Record<string, KgValidationDoc> = {
    [inferredRiskEdge.validation_target_id]: {
      id: inferredRiskEdge.validation_target_id,
      target_kind: "relation",
      target_id: inferredRiskEdge.validation_target_id,
      status: "rejected",
      note: "Falso positivo revisado pela área",
      source_popi_ids: inferredRiskEdge.source_popi_ids,
      secretaria_ids: ["sec-saude"],
      scope_key: "sec-saude",
      validated_by: "uid-admin",
      validated_by_name: "Gestor Teste",
      validated_at: "2026-10-07T09:00:00.000Z",
    },
  };

  // Simula reprocessamento da extração (novo timestamp) mantendo kg_validations intacta
  const reprocessedExtractions = {
    ...extractions,
    [popiSaude1.id]: {
      ...extractions[popiSaude1.id],
      analyzed_at: "2026-10-08T15:00:00.000Z",
    },
  };

  const graphAfterReject = assembleKnowledgeGraph({
    visiblePopis: allPopis,
    extractions: reprocessedExtractions,
    resolutions,
    crossRelations,
    validations,
    diagnostics,
  });

  assert.equal(
    graphAfterReject.metrics.connectionsCount,
    adminGraph.metrics.connectionsCount - 1,
    "Conexão rejeitada deve ser descontada dos indicadores ativos"
  );

  const projectedDefault = projectFilteredGraph(
    graphAfterReject,
    createDefaultGraphFilterState(),
    { nodeId: null, edgeId: null }
  );
  assert.ok(
    !projectedDefault.edges.some((e) => e.id === inferredRiskEdge.id),
    "Conexão rejeitada fica oculta por padrão"
  );

  const projectedWithRejected = projectFilteredGraph(
    graphAfterReject,
    { ...createDefaultGraphFilterState(), showRejected: true },
    { nodeId: null, edgeId: null }
  );
  assert.ok(
    projectedWithRejected.edges.some(
      (e) => e.id === inferredRiskEdge.id && e.validation_status === "rejected"
    ),
    "Conexão rejeitada continua auditável quando showRejected=true mesmo após reprocessar POPI"
  );

  console.log("4. Testando isolamento rigoroso de permissões entre secretarias...");

  const saudeOnlyUser: UserProfile = {
    uid: "uid-saude",
    email: "servidor@saude.gov.br",
    display_name: "Servidor Saúde",
    photo_url: null,
    role: "usuario",
    secretaria_ids: ["sec-saude"],
    active: true,
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
  };

  const allowedKeysSaude = buildAllowedScopeKeys(saudeOnlyUser.secretaria_ids);
  assert.deepEqual(allowedKeysSaude, ["sec-saude"]);
  assert.ok(
    !allowedKeysSaude.includes(crossMultiScope.scopeKey),
    "Usuário exclusivo da Saúde jamais consulta scope_key cruzada sec-gestao__sec-saude"
  );

  const membroSaude = {
    uid: saudeOnlyUser.uid,
    organizacao_id: "org-prefeitura-sjc",
    email: saudeOnlyUser.email,
    display_name: saudeOnlyUser.display_name,
    role: "usuario" as const,
    secretaria_ids: ["sec-saude"],
    active: true,
    created_at: saudeOnlyUser.created_at,
    updated_at: saudeOnlyUser.updated_at,
    added_by: "admin",
  };
  const visibleForSaude = filterPopisForUser(allPopis, saudeOnlyUser, membroSaude);
  // Sem vínculo de membro, o usuário comum não vê procedimento algum.
  assert.equal(filterPopisForUser(allPopis, saudeOnlyUser).length, 0);
  assert.equal(visibleForSaude.length, 2);

  // Mesmo se todos os artefatos globais estivessem em memória, assembleKnowledgeGraph isola 100%:
  const saudeGraph = assembleKnowledgeGraph({
    visiblePopis: visibleForSaude,
    extractions,
    resolutions,
    crossRelations,
    diagnostics,
  });

  assert.equal(saudeGraph.metrics.analyzedProceduresCount, 2);
  assert.ok(
    !saudeGraph.nodes.some((n) => n.name.includes("SEI") || n.popi_id === "popi-fin-1"),
    "Nenhum nó exclusivo da Secretaria de Finanças pode vazar para usuário da Saúde"
  );
  assert.ok(
    !saudeGraph.edges.some((e) => e.source_popi_ids.includes("popi-fin-1")),
    "Nenhuma relação envolvendo POPI inacessível pode aparecer"
  );
  assert.equal(
    saudeGraph.diagnostics.length,
    0,
    "Diagnóstico cruzado com Finanças não pode vazar para usuário restrito à Saúde"
  );

  const finNodeInSaudeView = saudeGraph.nodesById.get(fin1);
  assert.ok(finNodeInSaudeView, "Menção local ao Departamento Financeiro feita dentro do POPI da Saúde permanece visível");
  assert.deepEqual(finNodeInSaudeView.source_popi_ids, ["popi-saude-1"]);
  assert.ok(
    finNodeInSaudeView.evidences.every((ev) => !ev.snippet.includes("CONFIDENCIAL FINANCAS")),
    "Trecho de evidência de Finanças jamais vaza no nó compartilhado!"
  );

  // Usuário sem secretarias atribuídas vê zero dados
  const unassignedUser: UserProfile = {
    ...saudeOnlyUser,
    uid: "uid-empty",
    secretaria_ids: [],
  };
  const emptyGraph = assembleKnowledgeGraph({
    visiblePopis: filterPopisForUser(allPopis, unassignedUser, { ...membroSaude, uid: "uid-empty", secretaria_ids: [] }),
    extractions,
    resolutions,
    crossRelations,
    diagnostics,
  });
  assert.equal(emptyGraph.nodes.length, 0);
  assert.equal(emptyGraph.edges.length, 0);
  assert.equal(emptyGraph.metrics.analyzedProceduresCount, 0);

  // Detecção de desatualização por edição posterior do POPI
  const editedPopi = { ...popiSaude1, updated_at: "2026-10-12T10:00:00.000Z" };
  const idxStatus = evaluatePopiIndexStatus(editedPopi, extractions[popiSaude1.id]);
  assert.equal(idxStatus.state, "outdated", "POPI editado após análise deve ser sinalizado como outdated");

  console.log("5. Testando contratos HTTP das rotas /api/intelligence/* com sanitização pós-IA...");
  const testApp = express();
  testApp.use(express.json());
  registerIntelligenceRoutes(testApp, {
    getVertexAccessToken: async () => {
      throw new Error("Offline test — usar fallback local de embeddings");
    },
    renderPrompt: (tpl, vals) => tpl.replace("{{popi_context}}", String(vals.popi_context || "")),
    generateContentWithFallback: async (params) => {
      const promptStr = String(params.contents || "");
      if (promptStr.includes("CATÁLOGO E RESUMOS")) {
        return {
          text: JSON.stringify({
            entity_resolutions: [
              {
                canonical_name: "Sistema Estadual CROSS",
                entity_type: "sistema",
                member_keys: [sys1, "chave_inexistente_ignorada"],
                justification: "Ambos referenciam o mesmo sistema.",
                confidence: 0.91,
                needs_human_review: false,
              },
            ],
            cross_relations: [
              {
                source_key: procKeyS1,
                target_key: procKeyS2,
                relation_type: "DEPENDE_DE",
                origin_kind: "inferred",
                description: "Fluxo sequencial entre regulação e agendamento.",
                justification: "A vaga regulada antecede a marcação.",
                confidence: 0.89,
                evidences: [
                  {
                    popi_id: popiSaude1.id,
                    source_field: "Resumo",
                    snippet: "Marcação no CROSS.",
                  },
                ],
              },
            ],
            diagnostics: [],
          }),
        };
      }
      return {
        text: JSON.stringify({
          summary_digest: "Resumo extraído com sucesso.",
          entities: [
            {
              local_id: "e1",
              name: "Sistema CROSS",
              entity_type: "sistema",
              subtype: "",
              description: "Sistema de regulação.",
              confidence: 0.95,
              source_field: "Q11",
              evidence_snippet: "Uso diário do CROSS.",
            },
          ],
          relations: [
            {
              source_ref: "THIS_POPI",
              target_ref: "e1",
              relation_type: "UTILIZA",
              origin_kind: "documented",
              description: "Utiliza CROSS.",
              justification: "Declarado em Q11.",
              confidence: 0.95,
              source_field: "Q11",
              evidence_snippet: "Uso diário do CROSS.",
            },
          ],
          improvement_signals: [],
        }),
      };
    },
  });

  const server = testApp.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const extRes = await fetch(`http://127.0.0.1:${port}/api/intelligence/extract-popi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ popi: popiSaude1, inputs: { routine_name: popiSaude1.title } }),
    });
    assert.equal(extRes.status, 200);
    const extBody = (await extRes.json()) as any;
    assert.equal(extBody.entities.length, 1);
    assert.equal(extBody.entities[0].normalized_key, sys1);
    assert.equal(extBody.relations.length, 1);
    assert.equal(extBody.relations[0].origin_kind, "documented");
    assert.equal(extBody.embedding.length, 128, "Fallback determinístico de embedding de 128 dims ativo");

    const linkRes = await fetch(`http://127.0.0.1:${port}/api/intelligence/resolve-and-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        extractions: [extractions[popiSaude1.id], extractions[popiSaude2.id]],
      }),
    });
    assert.equal(linkRes.status, 200);
    const linkBody = (await linkRes.json()) as any;
    assert.equal(
      linkBody.entity_resolutions.length,
      0,
      "Resolução com <2 member_keys válidos após filtragem de chave inexistente deve ser descartada com segurança"
    );
    assert.equal(linkBody.cross_relations.length, 1);
    assert.equal(linkBody.cross_relations[0].scope_key, "sec-saude");
  } finally {
    server.close();
  }

  console.log("✅ TODOS OS TESTES DO POP INTELLIGENCE PASSARAM COM SUCESSO!");
}

runTests().catch((err) => {
  console.error("FALHA NOS TESTES:", err);
  process.exit(1);
});
