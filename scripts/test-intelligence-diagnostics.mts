import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { filterPopisForUser } from "../src/permissions";
import type { UserProfile } from "../src/types";
import {
  PERSPECTIVE_META,
  PERSPECTIVE_ORDER,
  getPerspectivesForCategory,
} from "../src/constants/intelligencePerspectives";
import type {
  DiagnosticContext,
  KgDiagnosticDoc,
  KgValidationDoc,
} from "../src/types/intelligence";
import { buildDeterministicFirestoreId, buildScopeKey } from "../src/utils/entityNormalization";
import {
  assembleKnowledgeGraph,
  createDefaultGraphFilterState,
  projectFilteredGraph,
} from "../src/utils/knowledgeGraph";
import {
  EMPTY_DIAGNOSTIC_SCOPE,
  buildDiagnosticContext,
  buildDiagnosticScopeOptions,
  buildDiagnosticViews,
  buildScopedDiagnosticContext,
  resolveDiagnosticScope,
} from "../src/utils/organizationalDiagnostics";
import { computePerspectiveInsights, findRisksWithoutControl } from "../src/utils/perspectiveInsights";
import { registerIntelligenceRoutes } from "../api/intelligence";
import {
  FIXTURE_NOW,
  FIXTURE_ORG_ID,
  buildDiagnosticsFixture,
} from "./fixtures/intelligence-diagnostics";
import {
  MAX_DIAGNOSTIC_SECRETARIAS,
  sanitizeDiagnosticsOutput,
  validateDiagnosticContext,
} from "../api/intelligenceDiagnostics";

const NOW = FIXTURE_NOW;
const VALID_FIRESTORE_ID = /^[a-zA-Z0-9_\-]+$/;

function makeUser(secretarias: string[]): UserProfile {
  return {
    uid: "uid-user",
    email: "user@example.org",
    display_name: "Usuária",
    photo_url: null,
    role: "usuario",
    secretaria_ids: secretarias,
    active: true,
    created_at: NOW,
    updated_at: NOW,
  } as UserProfile;
}

async function runTests() {
  const fx = buildDiagnosticsFixture();

  console.log("1. Perspectivas de análise: lentes sobre a mesma base de conhecimento...");
  assert.equal(PERSPECTIVE_ORDER.length, 6);
  for (const id of PERSPECTIVE_ORDER) {
    const meta = PERSPECTIVE_META[id];
    if (id === "geral") {
      assert.equal(meta.entityTypes.length, 0, "Visão geral não restringe categorias");
    } else {
      assert.ok(meta.entityTypes.includes("procedimento"), `${id} mantém procedimento como âncora`);
    }
  }
  assert.ok(getPerspectivesForCategory("ausencia_controle").includes("riscos"));
  assert.ok(getPerspectivesForCategory("oportunidade_integracao").includes("sistemas"));

  const graph = assembleKnowledgeGraph({
    visiblePopis: fx.popis,
    extractions: fx.extractions,
    crossRelations: [fx.redundancy],
    resolutions: [],
  });

  const baseline = projectFilteredGraph(graph, createDefaultGraphFilterState(), { nodeId: null, edgeId: null });
  const geral = projectFilteredGraph(
    graph,
    { ...createDefaultGraphFilterState(), perspective: "geral" },
    { nodeId: null, edgeId: null }
  );
  assert.equal(geral.nodes.length, baseline.nodes.length, "Visão geral equivale ao comportamento da Fase 1");
  assert.equal(geral.edges.length, baseline.edges.length);

  const riscosView = projectFilteredGraph(
    graph,
    { ...createDefaultGraphFilterState(), perspective: "riscos" },
    { nodeId: null, edgeId: null }
  );
  const allowedTypes = new Set<string>(PERSPECTIVE_META.riscos.entityTypes);
  const allowedRelations = new Set<string>(PERSPECTIVE_META.riscos.relationTypes);
  assert.ok(riscosView.nodes.length > 0 && riscosView.nodes.length < graph.nodes.length);
  assert.ok(riscosView.nodes.every((n) => allowedTypes.has(n.entity_type)), "Perspectiva de riscos só exibe suas categorias");
  assert.ok(riscosView.edges.every((e) => allowedRelations.has(e.relation_type)), "Perspectiva de riscos só exibe suas relações");
  assert.ok(riscosView.nodes.some((n) => n.entity_type === "risco"));
  assert.ok(!riscosView.nodes.some((n) => n.entity_type === "sistema"));

  const seiNode = graph.nodesById.get(fx.seiKey)!;
  assert.deepEqual(seiNode.source_popi_ids.sort(), ["p1", "p2", "p3", "p4"], "SEI compartilhado por 4 procedimentos");

  const multiHighlight = projectFilteredGraph(graph, createDefaultGraphFilterState(), {
    nodeId: null,
    edgeId: null,
    highlightNodeIds: [fx.riskKey, fx.risk2Key],
  });
  assert.ok(multiHighlight.highlightedNodeIds.has(fx.riskKey) && multiHighlight.highlightedNodeIds.has(fx.risk2Key));
  assert.ok(multiHighlight.highlightedEdgeIds.size > 0, "Destaque múltiplo realça conexões dos nós de partida");

  const riscoInsights = computePerspectiveInsights(graph, [], "riscos");
  const semControle = riscoInsights.find((i) => i.id === "sem-controle")!;
  assert.equal(semControle.value, "1", "Apenas 'Perda de prazo' fica sem controle; 'Divergência cadastral' tem controle");
  assert.deepEqual(findRisksWithoutControl(graph).map((n) => n.id), [fx.riskKey]);
  assert.deepEqual(computePerspectiveInsights(graph, [], "geral"), []);

  console.log("2. Indícios estruturais determinísticos com evidências reais...");
  const context = buildDiagnosticContext({
    graph,
    extractions: fx.extractions,
    visiblePopis: fx.popis,
  });
  const categories = new Set(context.signals.map((s) => s.category));
  for (const expected of [
    "duplicidade",
    "concentracao_responsabilidade",
    "risco_compartilhado",
    "ausencia_controle",
    "impacto_alteracao",
    "oportunidade_automacao",
    "lacuna_documental",
  ] as const) {
    assert.ok(categories.has(expected), `Indício da categoria ${expected} esperado`);
  }
  assert.equal(context.focus_popi_ref, null);
  assert.ok(context.coverage.analyzed_popis === 4);

  const popiRefs = new Set(context.popis.map((p) => p.ref));
  const nodeRefs = new Set(context.nodes.map((n) => n.ref));
  const evRefs = new Map(context.evidences.map((e) => [e.ref, e]));
  for (const signal of context.signals) {
    assert.ok(signal.evidence_refs.length > 0, `Indício ${signal.ref} precisa de evidência`);
    assert.ok(signal.popi_refs.every((r) => popiRefs.has(r)));
    assert.ok(signal.node_refs.every((r) => nodeRefs.has(r)));
    assert.ok(signal.evidence_refs.every((r) => evRefs.has(r)));
  }
  assert.ok(context.evidences.every((e) => e.snippet.length <= 240));

  const semControleSignals = context.signals.filter((s) => s.kind === "risco_sem_controle");
  assert.equal(semControleSignals.length, 1);
  assert.equal(semControleSignals[0].basis, "inferred", "Ausência é sempre inferência");
  const impacto = context.signals.find((s) => s.category === "impacto_alteracao" && /SEI/.test(s.summary))!;
  assert.equal(impacto.basis, "documented");
  assert.equal(impacto.popi_refs.length, 4);
  const concentracao = context.signals.find((s) => s.category === "concentracao_responsabilidade")!;
  assert.match(concentracao.summary, /Coordenador de Regulação/);

  console.log("3. Foco em um procedimento (THIS_POPI) e isolamento por permissão...");
  const focused = buildDiagnosticContext({
    graph,
    extractions: fx.extractions,
    visiblePopis: fx.popis,
    focusPopiId: "p1",
  });
  const focusPopi = focused.popis.find((p) => p.popi_id === "p1")!;
  assert.equal(focused.focus_popi_ref, focusPopi.ref);
  assert.ok(focused.signals.length > 0);
  assert.ok(focused.signals.every((s) => s.popi_refs.includes(focusPopi.ref)), "Todo indício envolve o procedimento de foco");

  const saudeUser = makeUser(["sec-saude"]);
  const saudePopis = filterPopisForUser(fx.popis, saudeUser, {
    uid: saudeUser.uid,
    organizacao_id: "org-prefeitura-sjc",
    email: saudeUser.email,
    display_name: saudeUser.display_name,
    role: "usuario",
    secretaria_ids: saudeUser.secretaria_ids,
    active: true,
    created_at: NOW,
    updated_at: NOW,
    added_by: "admin",
  });
  assert.equal(saudePopis.length, 3);
  const saudeGraph = assembleKnowledgeGraph({
    visiblePopis: saudePopis,
    extractions: fx.extractions,
    crossRelations: [fx.redundancy],
  });
  const saudeContext = buildDiagnosticContext({ graph: saudeGraph, extractions: fx.extractions, visiblePopis: saudePopis });
  assert.ok(!saudeContext.popis.some((p) => p.popi_id === "p4"), "Procedimento de outra secretaria não vaza para o contexto");
  const serializedContext = JSON.stringify(saudeContext);
  assert.ok(!serializedContext.includes("Liquidação"), "Nenhum título restrito no contexto");
  assert.ok(!serializedContext.includes("(p4)"), "Nenhuma evidência restrita no contexto");
  const saudeImpacto = saudeContext.signals.find((s) => s.category === "impacto_alteracao" && /SEI/.test(s.summary))!;
  assert.equal(saudeImpacto.popi_refs.length, 3, "Impacto do SEI considera só os procedimentos visíveis");

  console.log("3b. Área escolhida para o diagnóstico (secretaria e categoria da rotina)...");
  const scopeParams = {
    fullGraph: graph,
    visiblePopis: fx.popis,
    extractions: fx.extractions,
    resolutions: [],
    crossRelations: [fx.redundancy],
    validations: {},
  };
  const options = buildDiagnosticScopeOptions(fx.popis, fx.extractions);
  assert.deepEqual(
    options.secretarias.map((s) => [s.id, s.popiCount, s.analyzedCount]),
    [
      ["sec-gestao", 1, 1],
      ["sec-saude", 3, 3],
    ]
  );
  assert.deepEqual(options.categories, ["Atendimento"]);

  const noScope = buildScopedDiagnosticContext({ ...scopeParams, scope: EMPTY_DIAGNOSTIC_SCOPE });
  assert.equal(noScope.resolved.active, false);
  assert.equal(noScope.resolved.label, "Todas as áreas visíveis");
  assert.equal(noScope.context.popis.length, context.popis.length, "Sem área = escopo geral");

  const saudeScope = buildScopedDiagnosticContext({
    ...scopeParams,
    scope: { secretariaIds: ["sec-saude"], routineCategory: "" },
  });
  assert.equal(saudeScope.resolved.active, true);
  assert.equal(saudeScope.resolved.label, "Saúde");
  assert.equal(saudeScope.resolved.popis.length, 3);
  assert.ok(!saudeScope.context.popis.some((p) => p.popi_id === "p4"), "Só POPIs da área vão para a IA");
  const saudeSerialized = JSON.stringify(saudeScope.context);
  assert.ok(!saudeSerialized.includes("Liquidação") && !saudeSerialized.includes("(p4)"));
  const scopedSei = saudeScope.context.signals.find(
    (s) => s.category === "impacto_alteracao" && /SEI/.test(s.summary)
  )!;
  assert.equal(scopedSei.popi_refs.length, 3, "Contagens refletem apenas a área");
  assert.ok(
    saudeScope.context.signals.every((s) => s.popi_refs.length > 0),
    "Indícios existem somente com POPIs da área"
  );
  assert.ok(
    saudeScope.context.signals.some((s) => s.kind === "relacao_redundancia"),
    "Relações transversais internas à área são mantidas"
  );

  const gestaoScope = buildScopedDiagnosticContext({
    ...scopeParams,
    scope: { secretariaIds: ["sec-gestao"], routineCategory: "" },
  });
  assert.equal(gestaoScope.context.popis.every((p) => p.popi_id === "p4"), true);
  assert.equal(
    gestaoScope.context.signals.some((s) => s.kind === "relacao_redundancia"),
    false,
    "Relação transversal que depende de POPI fora da área não entra"
  );

  const categoryOther = resolveDiagnosticScope(fx.popis, { secretariaIds: [], routineCategory: "Outra" });
  assert.equal(categoryOther.popis.length, 0);
  assert.equal(categoryOther.label, "Rotina: Outra");
  const categoryMatch = resolveDiagnosticScope(fx.popis, {
    secretariaIds: ["sec-saude"],
    routineCategory: "Atendimento",
  });
  assert.equal(categoryMatch.popis.length, 3);
  assert.equal(categoryMatch.label, "Saúde · Rotina: Atendimento");

  const capped = resolveDiagnosticScope(fx.popis, {
    secretariaIds: ["sec-saude", "sec-gestao", "sec-a", "sec-b"],
    routineCategory: "",
  });
  assert.equal(capped.popis.length, 4, "Limite de secretarias por área é respeitado");

  const focusIgnoresScope = buildScopedDiagnosticContext({
    ...scopeParams,
    scope: { secretariaIds: ["sec-gestao"], routineCategory: "" },
    focusPopiId: "p1",
  });
  assert.ok(focusIgnoresScope.context.focus_popi_ref, "Diagnóstico focado ignora a área escolhida");
  assert.equal(focusIgnoresScope.resolved.active, false);

  console.log("4. Sanitização da resposta da IA: referências fechadas, evidências reais e escopo...");
  const refOf = (popiId: string) => context.popis.find((p) => p.popi_id === popiId)!.ref;
  const sigRisk = semControleSignals[0];
  const sigImpact = impacto;

  const aiOutput = {
    diagnostics: [
      {
        category: "ausencia_controle",
        title: "Risco de perda de prazo sem controle documentado",
        description: "O risco de perda de prazo por fila manual não tem controle registrado.",
        justification: "Constatado a partir dos dois procedimentos que citam a fila manual.",
        severity: "alta",
        origin_kind: "documented",
        probable_impacts: ["Atrasos no atendimento"],
        recommendations: ["Definir um controle de monitoramento da fila"],
        limitations_note: "",
        signal_refs: [sigRisk.ref],
        node_refs: sigRisk.node_refs,
        supporting_popi_refs: [refOf("p1"), refOf("p2")],
        evidence_refs: sigRisk.evidence_refs,
        confidence: 0.82,
      },
      {
        category: "impacto_alteracao",
        title: "Mudança no SEI afeta quatro procedimentos",
        description: "Quatro procedimentos tramitam no SEI.",
        justification: "Citado nos quatro procedimentos.",
        severity: "alta",
        origin_kind: "documented",
        probable_impacts: [],
        recommendations: [],
        limitations_note: "Não há detalhe sobre integrações.",
        signal_refs: [sigImpact.ref],
        node_refs: sigImpact.node_refs,
        supporting_popi_refs: sigImpact.popi_refs,
        evidence_refs: [],
        confidence: 0.9,
      },
      {
        category: "duplicidade",
        title: "Achado alucinado",
        description: "Cita referências inexistentes.",
        justification: "Sem sustentação.",
        severity: "media",
        origin_kind: "inferred",
        probable_impacts: [],
        recommendations: [],
        limitations_note: "",
        signal_refs: ["S999"],
        node_refs: ["N999"],
        supporting_popi_refs: ["P999"],
        evidence_refs: ["V999"],
        confidence: 0.99,
      },
      {
        category: "gargalo_recorrente",
        title: "Sem evidência própria",
        description: "Procedimento válido, mas nenhuma evidência real.",
        justification: "—",
        severity: "baixa",
        origin_kind: "inferred",
        probable_impacts: [],
        recommendations: [],
        limitations_note: "",
        signal_refs: [],
        node_refs: [],
        supporting_popi_refs: [refOf("p1")],
        evidence_refs: ["V999"],
        confidence: 0.6,
      },
      {
        category: "risco_compartilhado",
        title: "Risco documentado só por afirmação do modelo",
        description: "O modelo afirma documentado, mas o indício é inferido.",
        justification: "—",
        severity: "media",
        origin_kind: "documented",
        probable_impacts: [],
        recommendations: [],
        limitations_note: "",
        signal_refs: [sigRisk.ref],
        node_refs: sigRisk.node_refs,
        supporting_popi_refs: [refOf("p1")],
        evidence_refs: [sigRisk.evidence_refs[0]],
        confidence: 0.7,
      },
    ],
  };

  const sanitized = sanitizeDiagnosticsOutput(context, aiOutput, NOW, FIXTURE_ORG_ID);
  assert.equal(sanitized.diagnostics.length, 3, "Alucinado e sem evidência são descartados");
  assert.equal(sanitized.dropped.sem_evidencia_real, 2);

  const byTitle = new Map(sanitized.diagnostics.map((d) => [d.title, d]));
  const semControleDoc = byTitle.get("Risco de perda de prazo sem controle documentado")!;
  assert.equal(
    semControleDoc.origin_kind,
    "inferred",
    "Indício baseado em ausência nunca é 'documented', mesmo que a IA afirme"
  );
  assert.ok(semControleDoc.limitations_note, "Achado inferido sempre sinaliza limitações");
  assert.equal(semControleDoc.generated_by, "diagnostics");
  assert.equal(semControleDoc.severity, "alta");
  assert.deepEqual(semControleDoc.source_popi_ids, ["p1", "p2"]);
  assert.deepEqual(semControleDoc.secretaria_ids, ["sec-saude"]);
  assert.equal(semControleDoc.scope_key, "sec-saude");
  assert.ok(VALID_FIRESTORE_ID.test(semControleDoc.id), "ID compatível com as Firestore Rules");
  assert.ok(semControleDoc.evidences.every((e) => semControleDoc.source_popi_ids.includes(e.popi_id)));
  assert.ok(semControleDoc.related_entity_keys.includes(fx.riskKey));

  const impactoDoc = byTitle.get("Mudança no SEI afeta quatro procedimentos")!;
  assert.equal(impactoDoc.origin_kind, "documented", "Indício documentado + IA documented => documented");
  assert.deepEqual(impactoDoc.secretaria_ids, ["sec-gestao", "sec-saude"]);
  assert.equal(impactoDoc.scope_key, "sec-gestao__sec-saude");
  assert.ok(impactoDoc.evidences.length > 0, "Evidências herdadas dos indícios citados");
  assert.ok(impactoDoc.evidences.every((e) => e.snippet.length > 0 && impactoDoc.source_popi_ids.includes(e.popi_id)));

  const reprocessed = sanitizeDiagnosticsOutput(
    context,
    {
      diagnostics: [
        { ...aiOutput.diagnostics[0], title: "Outro título para o mesmo achado", confidence: 0.5 },
      ],
    },
    NOW,
    FIXTURE_ORG_ID
  );
  assert.equal(
    reprocessed.diagnostics[0].id,
    semControleDoc.id,
    "ID estável entre reprocessamentos preserva a validação humana"
  );

  // THIS_POPI
  const focusedSanitized = sanitizeDiagnosticsOutput(
    focused,
    {
      diagnostics: [
        {
          category: "lacuna_documental",
          title: "Procedimento sem indicador",
          description: "O procedimento de foco não registra indicador.",
          justification: "Nenhum indicador extraído.",
          severity: "baixa",
          origin_kind: "inferred",
          probable_impacts: [],
          recommendations: [],
          limitations_note: "",
          signal_refs: [],
          node_refs: [],
          supporting_popi_refs: ["THIS_POPI"],
          evidence_refs: [focused.signals[0].evidence_refs[0]],
          confidence: 0.6,
        },
      ],
    },
    NOW,
    FIXTURE_ORG_ID
  );
  assert.equal(focusedSanitized.diagnostics.length, 1);
  assert.ok(focusedSanitized.diagnostics[0].source_popi_ids.includes("p1"), "THIS_POPI resolve para o procedimento de foco");
  assert.equal(focusedSanitized.diagnostics[0].focus_popi_id, "p1");

  // Secretarias demais
  const many: DiagnosticContext = {
    organizacao_id: FIXTURE_ORG_ID,
    focus_popi_ref: null,
    popis: Array.from({ length: MAX_DIAGNOSTIC_SECRETARIAS + 1 }, (_, i) => ({
      ref: `P${i + 1}`,
      popi_id: `px${i}`,
      report_number: `X-${i}`,
      title: `Proc ${i}`,
      secretaria_id: `sec-${i}`,
      secretaria_name: `Sec ${i}`,
      department: "",
      summary_digest: "",
      organizacao_id: FIXTURE_ORG_ID,
    })),
    nodes: [],
    evidences: Array.from({ length: MAX_DIAGNOSTIC_SECRETARIAS + 1 }, (_, i) => ({
      ref: `V${i + 1}`,
      popi_ref: `P${i + 1}`,
      source_field: "Q1",
      snippet: `Trecho ${i}`,
    })),
    signals: [],
    coverage: { analyzed_popis: 4, eligible_popis: 4, entities: 0, connections: 0 },
  };
  const tooMany = sanitizeDiagnosticsOutput(
    many,
    {
      diagnostics: [
        {
          category: "duplicidade",
          title: "Muito abrangente",
          description: "Abrange secretarias demais.",
          severity: "media",
          origin_kind: "inferred",
          supporting_popi_refs: many.popis.map((p) => p.ref),
          evidence_refs: many.evidences.map((e) => e.ref),
          confidence: 0.7,
        },
      ],
    },
    NOW,
    FIXTURE_ORG_ID
  );
  assert.equal(tooMany.diagnostics.length, 0);
  assert.equal(tooMany.dropped.secretarias_demais, 1);

  assert.equal(validateDiagnosticContext(null), null);
  assert.equal(validateDiagnosticContext({ popis: [] }), null);
  const validated = validateDiagnosticContext(JSON.parse(JSON.stringify(context)))!;
  assert.equal(validated.signals.length, context.signals.length);

  console.log("5. Visões de diagnóstico, validação humana e permissões...");
  const crossDoc: KgDiagnosticDoc = impactoDoc;
  const validations: Record<string, KgValidationDoc> = {
    [semControleDoc.id]: {
      id: semControleDoc.id,
      target_kind: "diagnostic",
      target_id: semControleDoc.id,
      status: "validated",
      note: "Confirmado com a área.",
      source_popi_ids: semControleDoc.source_popi_ids,
      secretaria_ids: semControleDoc.secretaria_ids,
      scope_key: semControleDoc.scope_key,
      validated_by: "uid-user",
      validated_by_name: "Usuária",
      validated_at: NOW,
    },
  };
  const views = buildDiagnosticViews({
    diagnostics: [semControleDoc, crossDoc],
    validations,
    visiblePopis: fx.popis,
    nodesById: graph.nodesById,
  });
  assert.equal(views.length, 2);
  assert.equal(views[0].severity, "alta");
  const validatedView = views.find((v) => v.doc.id === semControleDoc.id)!;
  assert.equal(validatedView.validation_status, "validated");
  assert.equal(validatedView.validated_by_name, "Usuária");
  assert.ok(validatedView.related_nodes.some((n) => n.id === fx.riskKey));
  assert.ok(validatedView.perspectives.includes("riscos"));
  assert.equal(views.find((v) => v.doc.id === impactoDoc.id)!.validation_status, "pending");

  const saudeViews = buildDiagnosticViews({
    diagnostics: [semControleDoc, crossDoc],
    validations,
    visiblePopis: saudePopis,
    nodesById: saudeGraph.nodesById,
  });
  assert.deepEqual(
    saudeViews.map((v) => v.doc.id),
    [semControleDoc.id],
    "Diagnóstico que envolve secretaria inacessível não aparece"
  );

  const legacyDoc: KgDiagnosticDoc = {
    id: "diag_legado",
    category: "oportunidade_integracao",
    title: "Integração (Fase 1)",
    description: "Sem campos novos.",
    justification: "",
    probable_impacts: [],
    recommendations: [],
    limitations_note: null,
    related_entity_keys: [],
    source_popi_ids: ["p1"],
    secretaria_ids: ["sec-saude"],
    scope_key: "sec-saude",
    evidences: [],
    confidence: 0.7,
    confidence_level: "medio",
    analyzed_at: NOW,
  };
  const legacyView = buildDiagnosticViews({
    diagnostics: [legacyDoc],
    validations: {},
    visiblePopis: fx.popis,
    nodesById: graph.nodesById,
  })[0];
  assert.equal(legacyView.origin_kind, "inferred", "Registros da Fase 1 assumem origem inferida");
  assert.equal(legacyView.severity, "media");

  const withDiagnostics = assembleKnowledgeGraph({
    visiblePopis: fx.popis,
    extractions: fx.extractions,
    diagnostics: [semControleDoc],
    validations: {
      [semControleDoc.id]: { ...validations[semControleDoc.id], status: "rejected" },
    },
  });
  assert.equal(withDiagnostics.diagnostics.length, 0, "Diagnóstico rejeitado sai da base ativa");

  const { scopeKey } = buildScopeKey(semControleDoc.secretaria_ids);
  assert.equal(scopeKey, semControleDoc.scope_key);
  assert.ok(VALID_FIRESTORE_ID.test(buildDeterministicFirestoreId("run", "uid_diag_2026")));

  console.log("6. Contrato HTTP de POST /api/intelligence/diagnostics...");
  let receivedPrompt = "";
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  registerIntelligenceRoutes(app, {
    getVertexAccessToken: async () => {
      throw new Error("offline");
    },
    renderPrompt: (tpl) => tpl,
    generateContentWithFallback: async (params) => {
      receivedPrompt = String(params.contents || "");
      return { text: JSON.stringify(aiOutput) };
    },
  });
  const server = app.listen(0);
  try {
    const port = (server.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${port}/api/intelligence/diagnostics`;

    const bad = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context: { popis: [] } }),
    });
    assert.equal(bad.status, 400);

    const ok = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context }),
    });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { diagnostics: KgDiagnosticDoc[]; dropped: Record<string, number> };
    assert.equal(body.diagnostics.length, 3);
    assert.ok(body.diagnostics.every((d) => d.generated_by === "diagnostics"));
    assert.ok(receivedPrompt.includes("NÃO cite nomes de pessoas"), "Prompt proíbe citar pessoas");
    assert.ok(receivedPrompt.includes("origin_kind"), "Prompt exige documentado x inferido");
    assert.ok(receivedPrompt.includes("THIS_POPI"), "Prompt descreve THIS_POPI");
    assert.ok(!receivedPrompt.includes("popi_id"), "Identificadores internos não vão ao modelo");
    assert.ok(!receivedPrompt.includes("{{diagnostic_context}}"));

    const custom = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context,
        customPrompt: "Prompt editado pelo administrador: {{diagnostic_context}}",
      }),
    });
    assert.equal(custom.status, 200);
    assert.ok(receivedPrompt.startsWith("Prompt editado pelo administrador: {"));

    const emptySignals = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context: { ...context, signals: [] } }),
    });
    assert.equal(emptySignals.status, 200);
    const emptyBody = (await emptySignals.json()) as { diagnostics: unknown[]; note?: string };
    assert.equal(emptyBody.diagnostics.length, 0);
    assert.ok(emptyBody.note);
  } finally {
    server.close();
  }

  console.log("✅ TODOS OS TESTES DE DIAGNÓSTICOS E PERSPECTIVAS PASSARAM COM SUCESSO!");
}

runTests().catch((err) => {
  console.error("FALHA NOS TESTES:", err);
  process.exit(1);
});
