import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePopiData } from "./PopiDataContext";
import { useCatalogoEstado } from "./CatalogoContext";
import {
  loadPOPIDocumentFromFirestore,
  loadPOPIInputFromFirestore,
} from "../firebaseSync";
import {
  deleteDiagnosticsFromFirestore,
  deleteValidationFromFirestore,
  loadIntelligenceStateFromFirestore,
  readLocalIntelligenceCache,
  saveKgRunToFirestore,
  savePopiIntelligenceToFirestore,
  saveTransversalKnowledgeToFirestore,
  saveValidationToFirestore,
  writeLocalIntelligenceCache,
} from "../firebaseIntelligenceSync";
import {
  carregarCatalogoDaOrganizacao,
  concluirLoteSincronizacao,
  iniciarLoteSincronizacao,
  loteSincronizacaoAtivo,
  montarContextoCatalogoParaIA,
  publicarRelacoesEmCache,
  sincronizarCatalogoDoPopi,
} from "../firebaseCatalogo";
import {
  carregarRelacoesDaOrganizacao,
  sincronizarRelacoesCruzadas,
  validarRelacaoDoGrafo,
} from "../firebaseRelacoes";
import type { RelacaoCatalogo } from "../types/relacao";
import {
  extractPopiIntelligence,
  generateOrganizationalDiagnostics,
  mensagemErroAnalise,
  resolveAndLinkKnowledge,
} from "../services/intelligenceApi";
import { RequestAbortedError } from "../services/popiApi";
import type {
  AssembledKnowledgeGraph,
  GraphEdge,
  GraphFilterState,
  GraphNode,
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  KgRunDoc,
  KgValidationDoc,
  KnowledgeEntityType,
  DiagnosticView,
  PerspectiveId,
  PopiIndexStatus,
  PopiIntelligenceDoc,
  ProjectedSubgraph,
} from "../types/intelligence";
import { PERSPECTIVE_META } from "../constants/intelligencePerspectives";
import { tipoCatalogoRestrito } from "../utils/catalogoEntidades";
import {
  EMPTY_DIAGNOSTIC_SCOPE,
  buildDiagnosticScopeOptions,
  buildDiagnosticViews,
  buildScopedDiagnosticContext,
  resolveDiagnosticScope,
  type DiagnosticScope,
  type DiagnosticScopeOptions,
} from "../utils/organizationalDiagnostics";
import { MAX_DIAGNOSTIC_SECRETARIAS } from "../constants/intelligencePerspectives";
import { computePopiContentHash, evaluatePopiIndexStatus } from "../utils/contentHash";
import {
  buildDeterministicFirestoreId,
  buildScopeKey,
} from "../utils/entityNormalization";
import {
  assembleKnowledgeGraph,
  createDefaultGraphFilterState,
  projectFilteredGraph,
} from "../utils/knowledgeGraph";
import { belongsToOrganizacao } from "../utils/orgIsolation";

export interface AnalysisProgressState {
  running: boolean;
  phase: "idle" | "extracting" | "linking" | "diagnosing";
  completedCount: number;
  totalCount: number;
  currentLabel: string;
  error: string | null;
}

interface PopIntelligenceContextValue {
  loading: boolean;
  graph: AssembledKnowledgeGraph;
  subgraph: ProjectedSubgraph;
  popiStatuses: PopiIndexStatus[];
  runs: KgRunDoc[];

  // Seleção e filtros
  filters: GraphFilterState;
  setFilters: React.Dispatch<React.SetStateAction<GraphFilterState>>;
  resetFilters: () => void;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  selectedNode: GraphNode | null;
  selectedEdge: GraphEdge | null;
  selectNode: (nodeId: string | null, options?: { noToggle?: boolean }) => void;
  selectEdge: (edgeId: string | null) => void;
  clearSelection: () => void;

  // Perspectivas de análise e diagnósticos organizacionais
  perspective: PerspectiveId;
  setPerspective: (perspective: PerspectiveId) => void;
  diagnosticViews: DiagnosticView[];
  highlightNodeIds: string[];
  highlightNodes: (nodeIds: string[]) => void;
  runDiagnostics: (options?: { focusPopiId?: string | null }) => Promise<void>;
  validateDiagnostic: (
    view: DiagnosticView,
    status: "validated" | "rejected",
    note?: string
  ) => Promise<void>;
  lastDiagnosticsNote: string | null;
  diagnosticScope: DiagnosticScope & {
    active: boolean;
    label: string;
    popiCount: number;
    analyzedCount: number;
    popiIds: Set<string>;
    maxSecretarias: number;
  };
  diagnosticScopeOptions: DiagnosticScopeOptions;
  setDiagnosticScope: (scope: DiagnosticScope) => void;

  // Execução de IA e curadoria humana
  progress: AnalysisProgressState;
  dismissProgressError: () => void;
  cancelAnalysis: () => void;
  analyzePopisByIds: (popiIds: string[], options?: { force?: boolean }) => Promise<void>;
  analyzePendingOrOutdatedPopis: () => Promise<void>;
  reprocessAllVisiblePopis: () => Promise<void>;
  runTransversalLinkingOnly: () => Promise<void>;
  validateRelation: (
    edge: GraphEdge,
    status: "validated" | "rejected",
    note?: string
  ) => Promise<void>;
  clearValidation: (targetId: string) => Promise<void>;
  /** Depois de fundir ou desfazer, as relações mudam de lugar: recarrega do banco. */
  recarregarRelacoes: () => Promise<void>;
  /** Aplica relações já em memória (após lote) sem reler o Firestore. */
  aplicarRelacoesEmMemoria: (lista: RelacaoCatalogo[]) => void;
  /** Relações do catálogo que a pessoa pode ver (as mesmas do grafo). */
  relacoes: RelacaoCatalogo[];
  /** Liga a carga da base de inteligência (a página chama na primeira visita). */
  ativar: () => void;
}

const PopIntelligenceContext = createContext<PopIntelligenceContextValue | null>(null);

export function PopIntelligenceProvider({ children }: { children: ReactNode }) {
  const {
    currentUser,
    userProfile,
    visiblePopis,
    inputs,
    documents,
    versions,
    customPrompts,
    ensurePopiDetails,
    ensurePromptsLoaded,
    organizacaoAtiva,
    membroAtivo,
  } = usePopiData();

  const uid = userProfile?.uid || currentUser?.uid;
  const orgId = organizacaoAtiva?.id || null;
  const [ativo, setAtivo] = useState(false);
  const ativar = useCallback(() => setAtivo(true), []);

  const [loading, setLoading] = useState(false);
  const [extractions, setExtractions] = useState<Record<string, PopiIntelligenceDoc>>(
    () => readLocalIntelligenceCache(uid, orgId).extractions
  );
  const [relacoes, setRelacoes] = useState<RelacaoCatalogo[]>([]);
  const {
    catalogo,
    recarregar: recarregarCatalogo,
    aplicarCatalogoEmMemoria,
    carregando: carregandoCatalogo,
    tiposComFalha: tiposCatalogoComFalha,
    ehAdmin: ehAdminCatalogo,
    solicitarCatalogo,
  } = useCatalogoEstado();

  useEffect(() => {
    if (!ativo) return;
    solicitarCatalogo();
  }, [ativo, solicitarCatalogo]);
  const sincronizacoesPendentesRef = useRef<Promise<unknown>[]>([]);
  const [crossRelations, setCrossRelations] = useState<KgCrossRelationDoc[]>(
    () => readLocalIntelligenceCache(uid, orgId).crossRelations
  );
  const [validations, setValidations] = useState<Record<string, KgValidationDoc>>(
    () => readLocalIntelligenceCache(uid, orgId).validations
  );
  const [diagnostics, setDiagnostics] = useState<KgDiagnosticDoc[]>(
    () => readLocalIntelligenceCache(uid, orgId).diagnostics
  );
  const [runs, setRuns] = useState<KgRunDoc[]>(
    () => readLocalIntelligenceCache(uid, orgId).runs
  );

  const [filters, setFilters] = useState<GraphFilterState>(() =>
    createDefaultGraphFilterState()
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [highlightNodeIds, setHighlightNodeIds] = useState<string[]>([]);
  const [lastDiagnosticsNote, setLastDiagnosticsNote] = useState<string | null>(null);
  const [scopeSelection, setScopeSelection] = useState<DiagnosticScope>(EMPTY_DIAGNOSTIC_SCOPE);

  const [progress, setProgress] = useState<AnalysisProgressState>({
    running: false,
    phase: "idle",
    completedCount: 0,
    totalCount: 0,
    currentLabel: "",
    error: null,
  });

  const abortRef = useRef<AbortController | null>(null);
  const inputsRef = useRef(inputs);
  const documentsRef = useRef(documents);
  const versionsRef = useRef(versions);
  const extractionsRef = useRef(extractions);
  const relacoesRef = useRef(relacoes);
  const crossRelationsRef = useRef(crossRelations);
  const validationsRef = useRef(validations);
  const diagnosticsRef = useRef(diagnostics);
  const runsRef = useRef(runs);
  const customPromptsRef = useRef(customPrompts);

  inputsRef.current = inputs;
  documentsRef.current = documents;
  versionsRef.current = versions;
  extractionsRef.current = extractions;
  relacoesRef.current = relacoes;
  crossRelationsRef.current = crossRelations;
  validationsRef.current = validations;
  diagnosticsRef.current = diagnostics;
  runsRef.current = runs;
  customPromptsRef.current = customPrompts;

  const visiblePopiIdsKey = useMemo(
    () =>
      visiblePopis
        .map((p) => p.id)
        .sort()
        .join(","),
    [visiblePopis]
  );

  // Troca de organização: aborta análise e limpa estado em memória
  const prevOrgRef = useRef<string | null>(orgId);
  useEffect(() => {
    if (prevOrgRef.current === orgId) return;
    prevOrgRef.current = orgId;
    abortRef.current?.abort();
    abortRef.current = null;
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHighlightNodeIds([]);
    setFilters(createDefaultGraphFilterState());
    setScopeSelection(EMPTY_DIAGNOSTIC_SCOPE);
    setLastDiagnosticsNote(null);
    setProgress({
      running: false,
      phase: "idle",
      completedCount: 0,
      totalCount: 0,
      currentLabel: "",
      error: null,
    });
    const local = readLocalIntelligenceCache(uid, orgId);
    setExtractions(local.extractions);
    setRelacoes([]);
    setCrossRelations(local.crossRelations);
    setValidations(local.validations);
    setDiagnostics(local.diagnostics);
    setRuns(local.runs);
  }, [orgId, uid]);

  // Hidrata base de conhecimento da organização ativa
  useEffect(() => {
    let cancelled = false;
    if (!ativo) {
      setLoading(false);
      return;
    }
    void ensurePromptsLoaded();

    if (!userProfile || !orgId) {
      setExtractions({});
      setRelacoes([]);
      setCrossRelations([]);
      setValidations({});
      setDiagnostics([]);
      setRuns([]);
      setLoading(false);
      return;
    }

    const ids = visiblePopiIdsKey ? visiblePopiIdsKey.split(",").filter(Boolean) : [];
    setLoading(true);

    loadIntelligenceStateFromFirestore(userProfile, ids, {
      organizacaoId: orgId,
      membro: membroAtivo,
    })
      .then((snap) => {
        if (cancelled) return;
        setExtractions(snap.extractions);
        setCrossRelations(snap.crossRelations);
        setValidations(snap.validations);
        setDiagnostics(snap.diagnostics);
        setRuns(snap.runs);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ativo, userProfile, visiblePopiIdsKey, ensurePromptsLoaded, orgId, membroAtivo]);

  const recarregarRelacoes = useCallback(async () => {
    if (!userProfile || !orgId) return;
    try {
      const lista = await carregarRelacoesDaOrganizacao(orgId, userProfile, membroAtivo);
      setRelacoes(lista);
    } catch (err) {
      console.warn("Relações: não foi possível carregar.", err);
    }
  }, [userProfile, orgId, membroAtivo]);

  const aplicarRelacoesEmMemoria = useCallback((lista: RelacaoCatalogo[]) => {
    setRelacoes(lista);
  }, []);

  useEffect(() => {
    if (!ativo) return;
    void recarregarRelacoes();
  }, [ativo, recarregarRelacoes]);

  // Mantém cache local sincronizado por UID + organização
  useEffect(() => {
    if (!uid || !orgId) return;
    writeLocalIntelligenceCache(
      uid,
      {
        extractions,
        crossRelations,
        validations,
        diagnostics,
        runs,
      },
      orgId
    );
  }, [uid, orgId, extractions, crossRelations, validations, diagnostics, runs]);

  const popiStatuses = useMemo<PopiIndexStatus[]>(
    () =>
      visiblePopis.map((popi) =>
        evaluatePopiIndexStatus(
          popi,
          extractions[popi.id],
          inputs[popi.id],
          documents[popi.id]
        )
      ),
    [visiblePopis, extractions, inputs, documents]
  );

  const cobreTipoDoCatalogo = useCallback(
    (tipo: KnowledgeEntityType) =>
      !carregandoCatalogo &&
      !tiposCatalogoComFalha.includes(tipo) &&
      (ehAdminCatalogo || !tipoCatalogoRestrito(tipo)),
    [carregandoCatalogo, tiposCatalogoComFalha, ehAdminCatalogo]
  );

  const graph = useMemo<AssembledKnowledgeGraph>(
    () =>
      assembleKnowledgeGraph({
        visiblePopis,
        extractions,
        catalogo,
        relacoes,
        crossRelations,
        validations,
        diagnostics,
        loadedInputs: inputs,
        loadedDocuments: documents,
        organizacaoId: orgId,
        cobreTipoDoCatalogo,
      }),
    [
      cobreTipoDoCatalogo,
      orgId,
      visiblePopis,
      extractions,
      catalogo,
      relacoes,
      crossRelations,
      validations,
      diagnostics,
      inputs,
      documents,
    ]
  );

  const selection = useMemo(
    () => ({ nodeId: selectedNodeId, edgeId: selectedEdgeId, highlightNodeIds }),
    [selectedNodeId, selectedEdgeId, highlightNodeIds]
  );

  const diagnosticScopeOptions = useMemo(
    () => buildDiagnosticScopeOptions(visiblePopis, extractions),
    [visiblePopis, extractions]
  );

  // Descarta secretarias ou categoria que deixaram de estar visíveis ao usuário
  const effectiveScope = useMemo<DiagnosticScope>(() => {
    const visibleSecretarias = new Set(diagnosticScopeOptions.secretarias.map((s) => s.id));
    return {
      secretariaIds: scopeSelection.secretariaIds.filter((id) => visibleSecretarias.has(id)),
      routineCategory: diagnosticScopeOptions.categories.includes(scopeSelection.routineCategory)
        ? scopeSelection.routineCategory
        : "",
    };
  }, [scopeSelection, diagnosticScopeOptions]);

  const diagnosticScope = useMemo(() => {
    const resolved = resolveDiagnosticScope(visiblePopis, effectiveScope);
    return {
      ...effectiveScope,
      active: resolved.active,
      label: resolved.label,
      popiCount: resolved.popis.length,
      analyzedCount: resolved.popis.filter((p) => Boolean(extractions[p.id])).length,
      popiIds: resolved.popiIds,
      maxSecretarias: MAX_DIAGNOSTIC_SECRETARIAS,
    };
  }, [visiblePopis, effectiveScope, extractions]);

  const setDiagnosticScope = useCallback((next: DiagnosticScope) => {
    setScopeSelection({
      secretariaIds: Array.from(new Set(next.secretariaIds)).slice(0, MAX_DIAGNOSTIC_SECRETARIAS),
      routineCategory: next.routineCategory,
    });
  }, []);

  const diagnosticViews = useMemo<DiagnosticView[]>(() => {
    const visibleIds = new Set(visiblePopis.map((p) => p.id));
    const orgDiagnostics = diagnostics.filter(
      (d) =>
        belongsToOrganizacao(d.organizacao_id, orgId) &&
        d.source_popi_ids?.every((id) => visibleIds.has(id))
    );
    return buildDiagnosticViews({
      diagnostics: orgDiagnostics,
      validations,
      visiblePopis,
      nodesById: graph.nodesById,
    });
  }, [diagnostics, validations, visiblePopis, graph.nodesById, orgId]);

  const subgraph = useMemo<ProjectedSubgraph>(
    () => projectFilteredGraph(graph, filters, selection),
    [graph, filters, selection]
  );

  const selectedNode = useMemo(
    () => (selectedNodeId ? graph.nodesById.get(selectedNodeId) || null : null),
    [graph, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? graph.edgesById.get(selectedEdgeId) || null : null),
    [graph, selectedEdgeId]
  );

  // Limpa seleção caso o elemento selecionado deixe de existir
  useEffect(() => {
    if (selectedNodeId && !graph.nodesById.has(selectedNodeId)) {
      setSelectedNodeId(null);
    }
    if (selectedEdgeId && !graph.edgesById.has(selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [graph, selectedNodeId, selectedEdgeId]);

  const selectNode = useCallback(
    (nodeId: string | null, options?: { noToggle?: boolean }) => {
      setSelectedEdgeId(null);
      setHighlightNodeIds([]);
      setSelectedNodeId((prev) =>
        options?.noToggle ? nodeId : prev === nodeId ? null : nodeId
      );
    },
    []
  );

  const selectEdge = useCallback((edgeId: string | null) => {
    setSelectedNodeId(null);
    setHighlightNodeIds([]);
    setSelectedEdgeId((prev) => (prev === edgeId ? null : edgeId));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHighlightNodeIds([]);
  }, []);

  const highlightNodes = useCallback((nodeIds: string[]) => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setHighlightNodeIds(nodeIds);
  }, []);

  const perspective = filters.perspective;

  const setPerspective = useCallback(
    (next: PerspectiveId) => {
      const meta = PERSPECTIVE_META[next];
      setFilters((prev) => ({ ...prev, perspective: next }));
      if (meta.entityTypes.length > 0) {
        const allowed = new Set<string>(meta.entityTypes);
        const selected = selectedNodeId ? graph.nodesById.get(selectedNodeId) : null;
        if (selected && !allowed.has(selected.entity_type)) setSelectedNodeId(null);
        if (selectedEdgeId) setSelectedEdgeId(null);
      }
    },
    [graph.nodesById, selectedNodeId, selectedEdgeId]
  );

  const resetFilters = useCallback(() => {
    setFilters(createDefaultGraphFilterState());
  }, []);

  const dismissProgressError = useCallback(() => {
    setProgress((prev) => ({ ...prev, error: null }));
  }, []);

  const cancelAnalysis = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress((prev) => ({
      ...prev,
      running: false,
      phase: "idle",
      currentLabel: "",
    }));
  }, []);

  const executeTransversalStage = useCallback(
    async (
      latestExtractionsMap: Record<string, PopiIntelligenceDoc>,
      signal: AbortSignal
    ) => {
      const visibleSet = new Set(visiblePopis.map((p) => p.id));
      if (!orgId) return;
      // Só extrações da organização ativa entram no cruzamento. Legado sem
      // organizacao_id pertence à organização inicial (migração).
      const allVisibleExtractions = Object.values(latestExtractionsMap)
        .filter(
          (e) =>
            visibleSet.has(e.popi_id) && belongsToOrganizacao(e.organizacao_id, orgId)
        )
        .map((e) => ({ ...e, organizacao_id: orgId }));
      if (allVisibleExtractions.length < 2) return;
      // O servidor também recusa lote com organizações misturadas.
      const batchIds = new Set(allVisibleExtractions.map((e) => e.popi_id));
      const foreign = visiblePopis.some(
        (p) => batchIds.has(p.id) && !belongsToOrganizacao(p.organizacao_id, orgId)
      );
      if (foreign) {
        throw new Error(
          "Análise bloqueada: procedimentos de organizações diferentes não podem ser cruzados."
        );
      }

      setProgress((prev) => ({
        ...prev,
        phase: "linking",
        currentLabel: `Cruzando entidades equivalentes e relações entre ${allVisibleExtractions.length} procedimentos...`,
      }));

      // O catálogo de cada procedimento precisa estar gravado antes de registrar as relações.
      const pendentes = sincronizacoesPendentesRef.current;
      sincronizacoesPendentesRef.current = [];
      await Promise.allSettled(pendentes);

      const linked = await resolveAndLinkKnowledge({
        extractions: allVisibleExtractions,
        customPrompt: customPromptsRef.current["intelligence-resolve-and-link"],
        signal,
      });

      const analyzedPopiSet = new Set(allVisibleExtractions.map((e) => e.popi_id));

      // As relações novas vão para o catálogo; o formato antigo fica só para leitura.
      const nextCrossRelations = crossRelationsRef.current.filter(
        (r) => !r.source_popi_ids.every((id) => analyzedPopiSet.has(id))
      );
      const nextDiagnostics = [
        ...diagnosticsRef.current.filter(
          (d) =>
            d.generated_by === "diagnostics" ||
            !d.source_popi_ids.every((id) => analyzedPopiSet.has(id))
        ),
        ...linked.diagnostics,
      ];

      setCrossRelations(nextCrossRelations);
      setDiagnostics(nextDiagnostics);

      await saveTransversalKnowledgeToFirestore({
        diagnostics: linked.diagnostics,
        organizacaoId: orgId,
      });

      if (userProfile && linked.cross_relations.length > 0) {
        try {
          const lote = loteSincronizacaoAtivo();
          const catalogoAtual = lote?.catalogo
            ?? (await carregarCatalogoDaOrganizacao(orgId, userProfile, membroAtivo)).catalogo;
          const relacoesExistentes = lote?.relacoes
            ?? (await carregarRelacoesDaOrganizacao(orgId, userProfile, membroAtivo));
          const popiPorId = new Map(visiblePopis.map((p) => [p.id, p]));
          const gravado = await sincronizarRelacoesCruzadas(linked.cross_relations, {
            organizacaoId: orgId,
            uid: userProfile.uid,
            catalogo: catalogoAtual,
            procedimentos: new Map(visiblePopis.map((p) => [p.id, { titulo: p.title }])),
            secretariaDoPopi: (popiId) => popiPorId.get(popiId)?.secretaria_id,
            relacoesExistentes,
            semBump: Boolean(lote),
          });
          if (lote) {
            for (const rel of gravado.gravadas) {
              const idx = lote.relacoes.findIndex((r) => r.id === rel.id);
              if (idx < 0) lote.relacoes.push(rel);
              else lote.relacoes[idx] = rel;
            }
            if (gravado.criadas + gravado.atualizadas > 0) lote.mudouRelacoes = true;
          }
        } catch (err) {
          console.warn("Relações: a análise foi concluída, mas as relações entre procedimentos não foram gravadas.", err);
        }
      }
      // Em lote a UI recebe as relações no concluirLote; fora do lote recarrega.
      if (!loteSincronizacaoAtivo()) await recarregarRelacoes();
    },
    [visiblePopis, orgId, userProfile, membroAtivo, recarregarRelacoes]
  );

  const analyzePopisByIds = useCallback(
    async (targetIds: string[], options?: { force?: boolean }) => {
      if (!userProfile || progress.running) return;
      const visibleMap = new Map(visiblePopis.map((p) => [p.id, p]));
      const popiList = targetIds
        .map((id) => visibleMap.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p && p.status !== "arquivado"));

      if (popiList.length === 0) return;

      await ensurePromptsLoaded();

      const controller = new AbortController();
      abortRef.current = controller;
      const startedAt = new Date().toISOString();

      setProgress({
        running: true,
        phase: "extracting",
        completedCount: 0,
        totalCount: popiList.length,
        currentLabel: `Preparando análise de ${popiList.length} procedimento(s)...`,
        error: null,
      });

      const workingExtractions: Record<string, PopiIntelligenceDoc> = {
        ...extractionsRef.current,
      };
      const processedIds: string[] = [];
      let totalEntitiesExtracted = 0;
      let totalRelationsExtracted = 0;
      let lastError: string | null = null;

      let loteAtivoLocal: Awaited<ReturnType<typeof iniciarLoteSincronizacao>> | null = null;
      try {
        if (orgId && userProfile) {
          try {
            loteAtivoLocal = await iniciarLoteSincronizacao(orgId, {
              perfil: userProfile,
              membro: membroAtivo,
            });
          } catch (err) {
            console.warn("Catálogo: não foi possível abrir o lote em memória; seguindo sem ele.", err);
          }
        }

        const CONCURRENCY = 2;
        let completed = 0;
        let cursor = 0;

        const worker = async () => {
          while (cursor < popiList.length) {
            if (controller.signal.aborted) return;
            const myIndex = cursor++;
            const popi = popiList[myIndex];

            setProgress((prev) => ({
              ...prev,
              currentLabel: `Analisando "${popi.title}" (${myIndex + 1}/${popiList.length})...`,
            }));

            // Hidrata inputs e documento diretamente das fontes para evitar closure defasado
            let inputData = inputsRef.current[popi.id] || null;
            let docData = documentsRef.current[popi.id] || null;
            if (!inputData && !docData) {
              const [cloudInp, cloudDoc] = await Promise.all([
                loadPOPIInputFromFirestore(popi.id),
                loadPOPIDocumentFromFirestore(popi.id),
              ]);
              inputData = cloudInp;
              docData = cloudDoc;
              void ensurePopiDetails(popi.id);
            }

            const currentHash = computePopiContentHash(popi, inputData, docData);
            const existingExt = workingExtractions[popi.id];
            if (
              !options?.force &&
              existingExt &&
              existingExt.source_hash === currentHash
            ) {
              completed++;
              setProgress((prev) => ({ ...prev, completedCount: completed }));
              continue;
            }

            const catalogoParaIA =
              orgId && belongsToOrganizacao(popi.organizacao_id, orgId)
                ? await montarContextoCatalogoParaIA({
                    organizacaoId: orgId,
                    acesso: { perfil: userProfile, membro: membroAtivo },
                    fluxo: "analise",
                    secretariaIds: [popi.secretaria_id],
                    texto: [
                      popi.title,
                      popi.department,
                      JSON.stringify(inputData || {}),
                      String(docData?.final_markdown || "").slice(0, 20000),
                    ].join("\n"),
                  })
                : null;

            let aiResult;
            try {
              aiResult = await extractPopiIntelligence({
                popi,
                inputs: inputData,
                document: docData,
                customPrompt: customPromptsRef.current["intelligence-extract-popi"],
                catalogo: catalogoParaIA,
                signal: controller.signal,
              });
            } catch (err: any) {
              if (controller.signal.aborted || err instanceof RequestAbortedError) throw err;
              console.error("Erro ao extrair conhecimento do procedimento:", err);
              lastError = mensagemErroAnalise(
                err?.message || `Não foi possível analisar "${popi.title}".`
              );
              completed++;
              setProgress((prev) => ({ ...prev, completedCount: completed }));
              continue;
            }

            const nowIso = new Date().toISOString();
            // POPI de outra organização nunca é analisado dentro da organização ativa.
            if (!orgId || !belongsToOrganizacao(popi.organizacao_id, orgId)) {
              completed++;
              setProgress((prev) => ({ ...prev, completedCount: completed }));
              continue;
            }
            const intelOrgId = orgId;
            const intelDoc: PopiIntelligenceDoc = {
              popi_id: popi.id,
              secretaria_id: popi.secretaria_id,
              secretaria_name: popi.secretaria_name,
              ...(intelOrgId ? { organizacao_id: intelOrgId } : {}),
              department: popi.department || "",
              division: popi.division || "",
              report_number: popi.report_number,
              popi_title: popi.title,
              popi_status: popi.status,
              source_hash: currentHash,
              popi_updated_at: popi.updated_at,
              popi_version_count: versionsRef.current[popi.id]?.length || 1,
              analyzed_at: nowIso,
              analyzed_by: userProfile.uid,
              model_used: aiResult.model_used,
              summary_digest: aiResult.summary_digest,
              embedding: aiResult.embedding,
              entities: aiResult.entities,
              relations: aiResult.relations,
              improvement_signals: aiResult.improvement_signals,
            };

            workingExtractions[popi.id] = intelDoc;
            processedIds.push(popi.id);
            totalEntitiesExtracted += intelDoc.entities.length;
            totalRelationsExtracted += intelDoc.relations.length;

            setExtractions((prev) => ({ ...prev, [popi.id]: intelDoc }));
            await savePopiIntelligenceToFirestore(intelDoc);
            sincronizacoesPendentesRef.current.push(
              sincronizarCatalogoDoPopi(intelDoc, intelOrgId, userProfile.uid, {
                perfil: userProfile,
                membro: membroAtivo,
              }).catch((err) => {
                console.warn("Catálogo: a análise foi salva, mas o catálogo não foi atualizado.", err);
              })
            );

            completed++;
            setProgress((prev) => ({ ...prev, completedCount: completed }));
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(CONCURRENCY, popiList.length) }, () => worker())
        );

        // Relações cruzadas precisam do catálogo/relações já gravados no lote.
        const pendentesAntesDoCruzamento = sincronizacoesPendentesRef.current;
        sincronizacoesPendentesRef.current = [];
        await Promise.allSettled(pendentesAntesDoCruzamento);

        if (!controller.signal.aborted) {
          await executeTransversalStage(workingExtractions, controller.signal);
        }
      } catch (err: any) {
        if (!(err instanceof RequestAbortedError)) {
          console.error("Erro durante análise do POP Intelligence:", err);
          lastError = mensagemErroAnalise(
            err?.message || "Não foi possível concluir a análise de inteligência."
          );
        }
      } finally {
        abortRef.current = null;
        const finishedAt = new Date().toISOString();
        // Sai do loading antes de esperar o catálogo, para a tela não ficar presa.
        setProgress({
          running: false,
          phase: "idle",
          completedCount: 0,
          totalCount: 0,
          currentLabel: "",
          error: lastError,
        });
        const pendentesFinais = sincronizacoesPendentesRef.current;
        sincronizacoesPendentesRef.current = [];
        await Promise.allSettled(pendentesFinais);
        // Publica memória na versão nova do bump — sem recarregar coleções.
        if (loteAtivoLocal) {
          try {
            const publicado = await concluirLoteSincronizacao(loteAtivoLocal);
            aplicarCatalogoEmMemoria(publicado.catalogo);
            aplicarRelacoesEmMemoria(publicado.relacoes);
          } catch (err) {
            console.warn(
              "Catálogo: snapshot/IndexedDB do lote falhou; versões já novas — outros clientes não ficam com dados velhos.",
              err
            );
            aplicarCatalogoEmMemoria(loteAtivoLocal.catalogo);
            aplicarRelacoesEmMemoria(loteAtivoLocal.relacoes);
          }
        }

        if (processedIds.length > 0 && userProfile) {
          const { secretariaIds, scopeKey } = buildScopeKey(
            processedIds
              .map((pid) => visibleMap.get(pid)?.secretaria_id || "")
              .filter(Boolean)
          );
          if (secretariaIds.length > 0) {
            const runDoc: KgRunDoc = {
              id: buildDeterministicFirestoreId(
                "run",
                `${orgId || "noorg"}__${userProfile.uid}_${startedAt}`
              ),
              run_type: popiList.length === 1 ? "single" : "batch",
              triggered_by: userProfile.uid,
              triggered_by_name: userProfile.display_name || userProfile.email,
              secretaria_ids: secretariaIds,
              ...(orgId ? { organizacao_id: orgId } : {}),
              scope_key: scopeKey,
              popi_ids: processedIds,
              entities_count: totalEntitiesExtracted,
              relations_count: totalRelationsExtracted,
              status: lastError ? "partial" : "completed",
              started_at: startedAt,
              finished_at: finishedAt,
              error_message: lastError,
            };
            setRuns((prev) => [runDoc, ...prev].slice(0, 30));
            void saveKgRunToFirestore(runDoc);
          }
        }
      }
    },
    [
      userProfile,
      progress.running,
      visiblePopis,
      ensurePromptsLoaded,
      ensurePopiDetails,
      executeTransversalStage,
      orgId,
      membroAtivo,
      aplicarCatalogoEmMemoria,
      aplicarRelacoesEmMemoria,
    ]
  );

  const analyzePendingOrOutdatedPopis = useCallback(async () => {
    const ids = popiStatuses
      .filter((s) => s.eligible && (s.state === "not_analyzed" || s.state === "outdated"))
      .map((s) => s.popi.id);

    if (ids.length > 0) {
      await analyzePopisByIds(ids, { force: true });
    } else if (Object.keys(extractionsRef.current).length >= 2) {
      // Se todos já estão extraídos, atualiza o cruzamento transversal
      const controller = new AbortController();
      abortRef.current = controller;
      setProgress({
        running: true,
        phase: "linking",
        completedCount: 0,
        totalCount: 1,
        currentLabel: "Atualizando conexões transversais...",
        error: null,
      });
      try {
        await executeTransversalStage(extractionsRef.current, controller.signal);
        setProgress({
          running: false,
          phase: "idle",
          completedCount: 0,
          totalCount: 0,
          currentLabel: "",
          error: null,
        });
      } catch (err: any) {
        setProgress({
          running: false,
          phase: "idle",
          completedCount: 0,
          totalCount: 0,
          currentLabel: "",
          error: mensagemErroAnalise(err?.message || "Falha ao atualizar conexões transversais."),
        });
      } finally {
        abortRef.current = null;
      }
    }
  }, [popiStatuses, analyzePopisByIds, executeTransversalStage]);

  const reprocessAllVisiblePopis = useCallback(async () => {
    const ids = popiStatuses.filter((s) => s.eligible).map((s) => s.popi.id);
    await analyzePopisByIds(ids, { force: true });
  }, [popiStatuses, analyzePopisByIds]);

  const runTransversalLinkingOnly = useCallback(async () => {
    if (progress.running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress({
      running: true,
      phase: "linking",
      completedCount: 0,
      totalCount: 1,
      currentLabel: "Reprocessando equivalências e conexões transversais...",
      error: null,
    });
    try {
      await ensurePromptsLoaded();
      await executeTransversalStage(extractionsRef.current, controller.signal);
      setProgress({
        running: false,
        phase: "idle",
        completedCount: 0,
        totalCount: 0,
        currentLabel: "",
        error: null,
      });
    } catch (err: any) {
      setProgress({
        running: false,
        phase: "idle",
        completedCount: 0,
        totalCount: 0,
        currentLabel: "",
        error: err instanceof RequestAbortedError ? null : mensagemErroAnalise(err?.message || "Erro na análise transversal."),
      });
    } finally {
      abortRef.current = null;
    }
  }, [progress.running, ensurePromptsLoaded, executeTransversalStage]);

  const runDiagnostics = useCallback(
    async (options?: { focusPopiId?: string | null }) => {
      if (!userProfile || progress.running) return;
      const focusPopiId = options?.focusPopiId || null;

      const { context, resolved: resolvedScope } = buildScopedDiagnosticContext({
        fullGraph: graph,
        visiblePopis,
        extractions: extractionsRef.current,
        catalogo,
        relacoes: relacoesRef.current,
        crossRelations: crossRelationsRef.current,
        validations: validationsRef.current,
        scope: effectiveScope,
        focusPopiId,
      });

      if (context.coverage.analyzed_popis === 0) {
        setProgress((prev) => ({
          ...prev,
          error: resolvedScope.active
            ? `Nenhum procedimento analisado na área escolhida (${resolvedScope.label}). Analise os procedimentos dessa área antes de gerar o diagnóstico.`
            : "Analise ao menos um procedimento antes de gerar o diagnóstico organizacional.",
        }));
        return;
      }

      await ensurePromptsLoaded();

      const controller = new AbortController();
      abortRef.current = controller;
      const startedAt = new Date().toISOString();
      setLastDiagnosticsNote(null);
      setProgress({
        running: true,
        phase: "diagnosing",
        completedCount: 0,
        totalCount: 1,
        currentLabel: focusPopiId
          ? "Gerando diagnóstico do procedimento selecionado..."
          : `Gerando diagnóstico de ${resolvedScope.label} a partir de ${context.signals.length} indício(s)...`,
        error: null,
      });

      let errorMessage: string | null = null;
      let generatedCount = 0;
      try {
        const catalogoParaIA = orgId
          ? await montarContextoCatalogoParaIA({
              organizacaoId: orgId,
              acesso: { perfil: userProfile, membro: membroAtivo },
              fluxo: "diagnostico",
              secretariaIds: Array.from(new Set(context.popis.map((p) => p.secretaria_id).filter(Boolean))),
              texto: [
                ...context.popis.map((p) => `${p.title} ${p.summary_digest}`),
                ...context.nodes.flatMap((n) => [n.name, ...n.aliases]),
              ].join("\n"),
            })
          : null;

        const result = await generateOrganizationalDiagnostics({
          context,
          customPrompt: customPromptsRef.current["intelligence-diagnostics"],
          catalogo: catalogoParaIA,
          signal: controller.signal,
        });

        const fresh = result.diagnostics;
        generatedCount = fresh.length;
        const freshIds = new Set(fresh.map((d) => d.id));
        const validationsNow = validationsRef.current;

        // Substitui apenas diagnósticos gerados antes, ainda sem validação humana,
        // do mesmo escopo e da mesma organização
        const staleIds: string[] = [];
        const kept = diagnosticsRef.current.filter((d) => {
          if (freshIds.has(d.id)) return false;
          const sameOrg =
            !orgId || !d.organizacao_id || d.organizacao_id === orgId;
          const sameScope =
            sameOrg &&
            d.generated_by === "diagnostics" &&
            (d.focus_popi_id || null) === focusPopiId &&
            (focusPopiId || !resolvedScope.active ||
              d.source_popi_ids.every((id) => resolvedScope.popiIds.has(id))) &&
            !validationsNow[d.id];
          if (sameScope) {
            staleIds.push(d.id);
            return false;
          }
          return true;
        });

        setDiagnostics([...kept, ...fresh]);
        await saveTransversalKnowledgeToFirestore({
          diagnostics: fresh,
          organizacaoId: orgId,
        });
        await deleteDiagnosticsFromFirestore(staleIds, orgId);

        const droppedTotal = Object.values(result.dropped || {}).reduce((a, b) => a + b, 0);
        const notes: string[] = [];
        if (result.note) notes.push(result.note);
        else if (fresh.length === 0) {
          notes.push("A IA não encontrou diagnósticos suficientemente sustentados pelas evidências.");
        }
        if (droppedTotal > 0 && result.dropped) {
          const unsupported =
            (result.dropped.sem_evidencia_real || 0) +
            (result.dropped.sem_procedimento || 0) +
            (result.dropped.secretarias_demais || 0);
          if (unsupported > 0) {
            notes.push(
              `${unsupported} achado(s) foram descartados por não terem evidência verificável ou por abrangerem secretarias demais.`
            );
          }
        }
        setLastDiagnosticsNote(notes.join(" ") || null);
      } catch (err: any) {
        if (!(err instanceof RequestAbortedError)) {
          console.error("Erro ao gerar diagnóstico organizacional:", err);
          errorMessage = err?.message || "Não foi possível gerar o diagnóstico organizacional.";
        }
      } finally {
        abortRef.current = null;
        const { secretariaIds, scopeKey } = buildScopeKey(
          context.popis.map((p) => p.secretaria_id)
        );
        if (!errorMessage && secretariaIds.length > 0) {
          const runDoc: KgRunDoc = {
            id: buildDeterministicFirestoreId(
              "run",
              `${orgId || "noorg"}__${userProfile.uid}_diag_${startedAt}`
            ),
            run_type: "diagnostics",
            triggered_by: userProfile.uid,
            triggered_by_name: userProfile.display_name || userProfile.email,
            secretaria_ids: secretariaIds,
            ...(orgId ? { organizacao_id: orgId } : {}),
            scope_key: scopeKey,
            popi_ids: context.popis.map((p) => p.popi_id),
            entities_count: context.nodes.length,
            relations_count: generatedCount,
            status: "completed",
            started_at: startedAt,
            finished_at: new Date().toISOString(),
            error_message: null,
          };
          setRuns((prev) => [runDoc, ...prev].slice(0, 30));
          void saveKgRunToFirestore(runDoc);
        }
        setProgress({
          running: false,
          phase: "idle",
          completedCount: 0,
          totalCount: 0,
          currentLabel: "",
          error: errorMessage,
        });
      }
    },
    [userProfile, progress.running, graph, visiblePopis, effectiveScope, ensurePromptsLoaded, orgId, membroAtivo, catalogo]
  );

  const validateDiagnostic = useCallback(
    async (view: DiagnosticView, status: "validated" | "rejected", note?: string) => {
      if (!userProfile) return;
      const { doc } = view;
      const { secretariaIds, scopeKey } = buildScopeKey(doc.secretaria_ids);
      if (secretariaIds.length === 0) return;

      const valDoc: KgValidationDoc = {
        id: doc.id,
        target_kind: "diagnostic",
        target_id: doc.id,
        status,
        note: note?.trim() || null,
        source_popi_ids: doc.source_popi_ids,
        secretaria_ids: secretariaIds,
        ...(doc.organizacao_id || orgId
          ? { organizacao_id: doc.organizacao_id || orgId! }
          : {}),
        scope_key: scopeKey,
        validated_by: userProfile.uid,
        validated_by_name: userProfile.display_name || userProfile.email,
        validated_at: new Date().toISOString(),
      };

      setValidations((prev) => ({ ...prev, [valDoc.target_id]: valDoc }));
      await saveValidationToFirestore(valDoc);
    },
    [userProfile, orgId]
  );

  const validateRelation = useCallback(
    async (edge: GraphEdge, status: "validated" | "rejected", note?: string) => {
      if (!userProfile) return;
      const { secretariaIds, scopeKey } = buildScopeKey(edge.secretaria_ids);
      if (secretariaIds.length === 0) return;

      if (orgId) {
        const popiPorId = new Map(visiblePopis.map((p) => [p.id, p]));
        const relacaoExistente = edge.relacao_id
          ? relacoesRef.current.find((r) => r.id === edge.relacao_id) || null
          : null;
        const nodes = graph.nodes;
        try {
          const resultado = await validarRelacaoDoGrafo({
            organizacaoId: orgId,
            aresta: edge,
            origem: nodes.find((n) => n.id === edge.source),
            destino: nodes.find((n) => n.id === edge.target),
            relacaoExistente,
            acao: status === "validated" ? "validar" : "rejeitar",
            quem: { uid: userProfile.uid, nome: userProfile.display_name || userProfile.email },
            observacao: note?.trim() || null,
            catalogo,
            secretariaDoPopi: (popiId) => popiPorId.get(popiId)?.secretaria_id,
          });
          if (resultado.ok) {
            const proximas = [
              ...relacoesRef.current.filter((r) => r.id !== resultado.relacao.id),
              resultado.relacao,
            ];
            relacoesRef.current = proximas;
            setRelacoes(proximas);
            void publicarRelacoesEmCache(
              orgId,
              { perfil: userProfile, membro: membroAtivo },
              proximas
            );
            return;
          }
        } catch (err) {
          console.warn("Relações: não foi possível gravar a validação no catálogo.", err);
        }
      }

      // Relação antiga, ainda fora do catálogo: mantém o registro no formato anterior.
      const valDoc: KgValidationDoc = {
        id: edge.validation_target_id,
        target_kind: "relation",
        target_id: edge.validation_target_id,
        status,
        note: note?.trim() || null,
        source_popi_ids: edge.source_popi_ids,
        secretaria_ids: secretariaIds,
        ...(orgId ? { organizacao_id: orgId } : {}),
        scope_key: scopeKey,
        validated_by: userProfile.uid,
        validated_by_name: userProfile.display_name || userProfile.email,
        validated_at: new Date().toISOString(),
      };

      setValidations((prev) => ({
        ...prev,
        [valDoc.target_id]: valDoc,
      }));
      await saveValidationToFirestore(valDoc);
    },
    [userProfile, orgId, visiblePopis, catalogo, graph, membroAtivo]
  );

  const clearValidation = useCallback(
    async (targetId: string) => {
      const aresta = graph.edges.find((e) => e.validation_target_id === targetId);
      const relacao = aresta?.relacao_id ? relacoesRef.current.find((r) => r.id === aresta.relacao_id) : null;
      if (aresta && relacao && orgId && userProfile) {
        try {
          const resultado = await validarRelacaoDoGrafo({
            organizacaoId: orgId,
            aresta,
            origem: undefined,
            destino: undefined,
            relacaoExistente: relacao,
            acao: "pendente",
            quem: { uid: userProfile.uid, nome: userProfile.display_name || userProfile.email },
            catalogo,
            secretariaDoPopi: () => undefined,
          });
          if (resultado.ok) {
            const proximas = [
              ...relacoesRef.current.filter((r) => r.id !== resultado.relacao.id),
              resultado.relacao,
            ];
            relacoesRef.current = proximas;
            setRelacoes(proximas);
            void publicarRelacoesEmCache(
              orgId,
              { perfil: userProfile, membro: membroAtivo },
              proximas
            );
          }
        } catch (err) {
          console.warn("Relações: não foi possível limpar a validação.", err);
        }
      }
      setValidations((prev) => {
        if (!prev[targetId]) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      await deleteValidationFromFirestore(targetId, orgId);
    },
    [graph, orgId, userProfile, catalogo, membroAtivo]
  );

  const value = useMemo<PopIntelligenceContextValue>(
    () => ({
      loading,
      graph,
      subgraph,
      popiStatuses,
      runs,
      filters,
      setFilters,
      resetFilters,
      selectedNodeId,
      selectedEdgeId,
      selectedNode,
      selectedEdge,
      selectNode,
      selectEdge,
      clearSelection,
      perspective,
      setPerspective,
      diagnosticViews,
      highlightNodeIds,
      highlightNodes,
      runDiagnostics,
      validateDiagnostic,
      lastDiagnosticsNote,
      diagnosticScope,
      diagnosticScopeOptions,
      setDiagnosticScope,
      progress,
      dismissProgressError,
      cancelAnalysis,
      analyzePopisByIds,
      analyzePendingOrOutdatedPopis,
      reprocessAllVisiblePopis,
      runTransversalLinkingOnly,
      validateRelation,
      clearValidation,
      recarregarRelacoes,
      aplicarRelacoesEmMemoria,
      relacoes,
      ativar,
    }),
    [
      loading,
      graph,
      subgraph,
      popiStatuses,
      runs,
      filters,
      resetFilters,
      selectedNodeId,
      selectedEdgeId,
      selectedNode,
      selectedEdge,
      selectNode,
      selectEdge,
      clearSelection,
      perspective,
      setPerspective,
      diagnosticViews,
      highlightNodeIds,
      highlightNodes,
      runDiagnostics,
      validateDiagnostic,
      lastDiagnosticsNote,
      diagnosticScope,
      diagnosticScopeOptions,
      setDiagnosticScope,
      progress,
      dismissProgressError,
      cancelAnalysis,
      analyzePopisByIds,
      analyzePendingOrOutdatedPopis,
      reprocessAllVisiblePopis,
      runTransversalLinkingOnly,
      validateRelation,
      clearValidation,
      recarregarRelacoes,
      aplicarRelacoesEmMemoria,
      relacoes,
      ativar,
    ]
  );

  return (
    <PopIntelligenceContext.Provider value={value}>
      {children}
    </PopIntelligenceContext.Provider>
  );
}

export function usePopIntelligence(): PopIntelligenceContextValue {
  const ctx = useContext(PopIntelligenceContext);
  if (!ctx) {
    throw new Error(
      "usePopIntelligence deve ser usado dentro de <PopIntelligenceProvider>."
    );
  }
  return ctx;
}
