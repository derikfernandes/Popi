import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { User } from "firebase/auth";
import { onAuthStateChanged } from "firebase/auth";
import {
  Secretaria,
  POPI,
  POPIInput,
  POPIDocument,
  POPIClassification,
  POPIVersion,
  UserProfile,
  Organizacao,
  MembroOrganizacao,
} from "../types";
import { auth } from "../firebase";
import {
  saveSecretariaToFirestore,
  loadSecretariasFromFirestore,
  savePOPIToFirestore,
  loadPOPIsFromFirestore,
  deletePOPIFromFirestore,
  purgeOrphanPopiTreesFromFirestore,
  savePOPIInputToFirestore,
  loadPOPIInputFromFirestore,
  savePOPIDocumentToFirestore,
  loadPOPIDocumentFromFirestore,
  savePOPIClassificationToFirestore,
  loadPOPIClassificationFromFirestore,
  savePOPIVersionToFirestore,
  loadPOPIVersionsFromFirestore,
  saveGlobalPromptsToFirestore,
  loadGlobalPromptsDocFromFirestore,
  loadLegacyUserPromptsFromFirestore,
  buildDefaultPromptsMap,
  ensureUserProfile,
  loadAllOrganizacoesFromFirestore,
  loadMembershipsForUser,
  loadOrganizacaoFromFirestore,
  updateUltimaOrganizacaoId,
} from "../firebaseSync";
import { setFirestoreErrorObserver } from "../firebaseErrors";
import {
  isGlobalAdmin,
  canApprovePopi,
  canAccessSecretaria,
  filterPopisForUser,
  isOrgAdmin,
} from "../permissions";
import { generateSequentialNumberAndReportNumber } from "../utils/sequentialNumber";
import { withOrganizacaoId } from "../utils/organizacaoId";
import {
  buildDocumentFromGeneration,
  emptyPopiDocument,
} from "../utils/popiDocument";
import {
  generatePopiDocumentDeduped,
  runPopiQa,
  suggestPopiCategories,
  type QaPopiResponse,
} from "../services/popiApi";
import { cacheGet, cacheSet, cacheInvalidate, dedupeAsync } from "../utils/cache";
import { lerColecaoComCache } from "../utils/leituraCacheada";
import {
  gravarPromptsUpdatedAtLocal,
  gravarPromptsVersaoLocal,
  lerPromptsLocaisBrutos,
  lerPromptsVersaoLocal,
  resolverPromptsComCache,
} from "../utils/promptsCache";
import { idbLimparTudo } from "../utils/idbCache";
import { invalidarVersoesMemoria, lerVersoesOrganizacao } from "../firebaseMeta";
import { versaoNaoConfiavel } from "../utils/versoesCacheEstado";
import {
  orgScopedKey,
  secretariasMemoryCacheKey,
  clearOrgScopedLocalStorage,
} from "../utils/orgStorage";
import { belongsToOrganizacao } from "../utils/orgIsolation";
import { montarContextoCatalogoParaIA } from "../firebaseCatalogo";
import {
  selectActiveOrganizacao,
  shouldIncludeLegacyDocs,
  withOrganizacaoInicialParaAdminGlobal,
} from "../utils/orgScope";

const SECRETARIAS_CACHE_KEY = secretariasMemoryCacheKey();
const PROMPTS_CACHE_KEY = "global-prompts";
const SECRETARIAS_TTL_MS = 5 * 60 * 1000;
/** Prompts não expiram por tempo: o `updated_at` do documento decide se o cache local vale. */
const PROMPTS_MEMORIA_MS = 24 * 60 * 60 * 1000;
const ORPHAN_PURGE_KEY = "popi_orphan_purged_at";
const ORPHAN_PURGE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

const EMPTY_POPI_INPUT: POPIInput = {
  role_or_position: "",
  routine_name: "",
  routine_goal: "",
  routine_type: "Rotina interna",
  routine_type_detail: "",
  start_trigger: "",
  frequency: "",
  frequency_detail: "",
  participants: [],
  participants_free: "",
  norma_orientadora: "",
  passo_a_passo: [],
  passo_a_passo_free: "",
  sistemas_documentos_utilizados: "",
  informacoes_indispensaveis: "",
  tempo_medio: "",
  gargalos_dificuldades: "",
  melhorias_automacoes_sugeridas: "",
  metas_indicadores: [],
  metas_indicadores_free: "",
  comprovantes_gerados_armazenamento: "",
  additional_notes: null,
};

function mergeDefaultPrompts(
  stored: Record<string, string> | null
): Record<string, string> {
  return {
    ...buildDefaultPromptsMap(),
    ...(stored || {}),
  };
}

export interface PopiFormMeta {
  title: string;
  secretariaId: string;
  department: string;
  division: string;
}

interface PopiDataContextValue {
  // Auth
  currentUser: User | null;
  userProfile: UserProfile | null;
  authLoading: boolean;
  syncingCloud: boolean;
  cloudSynced: boolean;
  cloudError: string | null;
  profileError: string | null;
  isAdmin: boolean;
  setCloudError: Dispatch<SetStateAction<string | null>>;

  // Organização
  organizacoes: Organizacao[];
  organizacaoAtiva: Organizacao | null;
  membroAtivo: MembroOrganizacao | null;
  orgReady: boolean;
  orgNeedsChoice: boolean;
  trocarOrganizacao: (orgId: string) => Promise<void>;
  refreshOrganizacoes: () => Promise<void>;

  // Data
  secretarias: Secretaria[];
  popis: POPI[];
  inputs: Record<string, POPIInput>;
  documents: Record<string, POPIDocument>;
  classifications: Record<string, POPIClassification>;
  versions: Record<string, POPIVersion[]>;
  customPrompts: Record<string, string>;
  setCustomPrompts: Dispatch<SetStateAction<Record<string, string>>>;

  // Derived
  visiblePopis: POPI[];
  formSecretarias: Secretaria[];
  metrics: {
    total: number;
    approved: number;
    inReview: number;
    rascunho: number;
  };

  // Handlers
  handleAddSecretaria: (
    newSec: Omit<Secretaria, "id" | "created_at" | "updated_at" | "organizacao_id">
  ) => Promise<void>;
  handleUpdateSecretaria: (
    id: string,
    patch: Pick<Secretaria, "name" | "official_name" | "acronym" | "active">
  ) => Promise<void>;
  handleSavePOPIForm: (
    formInputs: POPIInput,
    meta: PopiFormMeta,
    selectedPopiId: string | null
  ) => Promise<string>;
  handleUpdateStatus: (id: string, status: POPI["status"]) => Promise<void>;
  handleGeneratePOPIWithIA: (id: string) => Promise<void>;
  handleRunQAInspection: (id: string) => Promise<QaPopiResponse | undefined>;
  handleSaveManualEdit: (
    id: string,
    popMarkdown: string,
    reportMarkdown: string,
    flowchartMermaid?: string,
    flowchartTobeFlow?: string,
    flowchartTobeSystem?: string
  ) => Promise<void>;
  handleRestoreVersion: (id: string, versionId: string) => Promise<void>;
  handleDeletePopi: (id: string) => Promise<void>;
  handleSuggestClassification: (id: string) => Promise<void>;
  handleSaveClassification: (
    id: string,
    category: string,
    improvements: string[]
  ) => Promise<void>;

  /** Carrega input/documento/classificação/versões só quando a página precisa. */
  ensurePopiDetails: (id: string, options?: { force?: boolean }) => Promise<void>;
  detailsLoadingId: string | null;
  /** Carrega prompts globais sob demanda (form/workspace/admin). */
  ensurePromptsLoaded: () => Promise<void>;
  promptsReady: boolean;
  /** Limpeza de órfãos (admin), no máximo uma vez por semana, ou sob demanda. */
  runOrphanPurgeOnce: (opts?: { force?: boolean }) => Promise<void>;
}

const PopiDataContext = createContext<PopiDataContextValue | null>(null);

export function PopiDataProvider({ children }: { children: ReactNode }) {
  // Estado inicial vazio: a fonte da verdade é o Firestore.
  // As chaves legadas globais do localStorage NÃO são lidas: elas não têm
  // usuário nem organização e mostrariam dados de outra organização.
  const [secretarias, setSecretarias] = useState<Secretaria[]>([]);

  const [popis, setPopis] = useState<POPI[]>([]);
  const [inputs, setInputs] = useState<Record<string, POPIInput>>({});
  const [documents, setDocuments] = useState<Record<string, POPIDocument>>({});
  const [classifications, setClassifications] = useState<
    Record<string, POPIClassification>
  >({});
  const [versions, setVersions] = useState<Record<string, POPIVersion[]>>({});

  const [customPrompts, setCustomPrompts] = useState<Record<string, string>>(
    () => {
      const saved = localStorage.getItem("popi_custom_prompts");
      if (saved) {
        try {
          return JSON.parse(saved) as Record<string, string>;
        } catch {
          // fallback
        }
      }
      return buildDefaultPromptsMap();
    }
  );

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [detailsLoadingId, setDetailsLoadingId] = useState<string | null>(null);
  const [promptsReady, setPromptsReady] = useState(false);
  const [organizacoes, setOrganizacoes] = useState<Organizacao[]>([]);
  const [organizacaoAtiva, setOrganizacaoAtiva] = useState<Organizacao | null>(
    null
  );
  const [membroAtivo, setMembroAtivo] = useState<MembroOrganizacao | null>(
    null
  );
  const [memberships, setMemberships] = useState<MembroOrganizacao[]>([]);
  const [orgReady, setOrgReady] = useState(false);
  const [orgNeedsChoice, setOrgNeedsChoice] = useState(false);
  const loadedDetailsRef = useRef(new Set<string>());
  const promptsLoadGenRef = useRef(0);
  const promptsReadyRef = useRef(false);
  const promptsOrgRef = useRef<string | null>(null);
  const promptsHydrateInflightRef = useRef<Promise<void> | null>(null);
  const orgLoadGenRef = useRef(0);
  const currentUserRef = useRef(currentUser);
  const userProfileRef = useRef(userProfile);
  const customPromptsRef = useRef(customPrompts);
  const organizacaoAtivaRef = useRef(organizacaoAtiva);
  const membroAtivoRef = useRef(membroAtivo);
  currentUserRef.current = currentUser;
  userProfileRef.current = userProfile;
  customPromptsRef.current = customPrompts;
  organizacaoAtivaRef.current = organizacaoAtiva;
  membroAtivoRef.current = membroAtivo;

  const isAdmin =
    isGlobalAdmin(userProfile) || isOrgAdmin(membroAtivo);

  const persistPromptsLocally = useCallback((prompts: Record<string, string>, updatedAt?: string | null) => {
    cacheSet(PROMPTS_CACHE_KEY, prompts, PROMPTS_MEMORIA_MS);
    try {
      localStorage.setItem("popi_custom_prompts", JSON.stringify(prompts));
    } catch {
      // quota / private mode
    }
    if (updatedAt !== undefined) gravarPromptsUpdatedAtLocal(updatedAt);
  }, []);

  const readLocalPromptsFallback = useCallback((): Record<string, string> => {
    const cached = cacheGet<Record<string, string>>(PROMPTS_CACHE_KEY);
    if (cached) return mergeDefaultPrompts(cached);
    try {
      const raw = localStorage.getItem("popi_custom_prompts");
      if (raw) {
        return mergeDefaultPrompts(JSON.parse(raw) as Record<string, string>);
      }
    } catch {
      // ignore
    }
    return buildDefaultPromptsMap();
  }, []);

  /** Fonte da verdade = Firestore. Nunca bloqueia a UI em writes. */
  const hydratePromptsFromCloud = useCallback(
    async (user: User, profile: UserProfile, loadGen: number, orgIdPedido?: string | null) => {
      const orgId =
        orgIdPedido ||
        organizacaoAtivaRef.current?.id ||
        profile.ultima_organizacao_id ||
        null;
      if (
        promptsHydrateInflightRef.current &&
        loadGen === promptsLoadGenRef.current
      ) {
        await promptsHydrateInflightRef.current;
        if (promptsOrgRef.current === orgId && promptsReadyRef.current) return;
      }

      const run = (async () => {
        try {
          const promptsLocais = lerPromptsLocaisBrutos();
          const resolvido = await resolverPromptsComCache({
            orgId,
            cacheLocal: promptsLocais
              ? { prompts: promptsLocais, updated_at: null }
              : null,
            versaoLocal: orgId ? lerPromptsVersaoLocal(orgId) : null,
            versaoSuja: orgId ? versaoNaoConfiavel(orgId, "prompts_versao") : false,
            lerVersoes: lerVersoesOrganizacao,
            lerPrompts: () =>
              Promise.race([
                loadGlobalPromptsDocFromFirestore(),
                new Promise<null>((_, reject) =>
                  setTimeout(
                    () => reject(new Error("Timeout ao carregar prompts")),
                    15000
                  )
                ),
              ]),
          });
          if (loadGen !== promptsLoadGenRef.current) return;

          if (resolvido.origem === "cache" && resolvido.prompts) {
            const merged = mergeDefaultPrompts(resolvido.prompts.prompts);
            setCustomPrompts(merged);
            customPromptsRef.current = merged;
            persistPromptsLocally(merged);
            promptsOrgRef.current = orgId;
            return;
          }

          const cloudDoc = resolvido.prompts;
          if (cloudDoc) {
            const cloudPrompts = cloudDoc.prompts;
            const merged = mergeDefaultPrompts(cloudPrompts);
            setCustomPrompts(merged);
            customPromptsRef.current = merged;
            persistPromptsLocally(merged, cloudDoc.updated_at);
            if (orgId) gravarPromptsVersaoLocal(orgId, resolvido.versao);
            promptsOrgRef.current = orgId;
            if (
              profile.role === "admin" &&
              Object.keys(merged).length !== Object.keys(cloudPrompts).length
            ) {
              void saveGlobalPromptsToFirestore(merged, user.uid, orgId).catch((err) =>
                console.error(err)
              );
            }
          } else if (profile.role === "admin") {
            let legacyPrompts: Record<string, string> | null = null;
            try {
              legacyPrompts = await Promise.race([
                loadLegacyUserPromptsFromFirestore(user.uid),
                new Promise<null>((resolve) =>
                  setTimeout(() => resolve(null), 5000)
                ),
              ]);
            } catch {
              legacyPrompts = null;
            }
            if (loadGen !== promptsLoadGenRef.current) return;
            const toSeed = mergeDefaultPrompts(legacyPrompts);
            setCustomPrompts(toSeed);
            customPromptsRef.current = toSeed;
            persistPromptsLocally(toSeed);
            promptsOrgRef.current = orgId;
            void saveGlobalPromptsToFirestore(toSeed, user.uid, orgId).catch((err) =>
              console.error(err)
            );
          } else {
            const defaults = buildDefaultPromptsMap();
            setCustomPrompts(defaults);
            customPromptsRef.current = defaults;
            persistPromptsLocally(defaults);
            promptsOrgRef.current = orgId;
          }
        } catch (err) {
          if (loadGen !== promptsLoadGenRef.current) return;
          console.error("Erro ao carregar prompts globais:", err);
          const fallback = readLocalPromptsFallback();
          setCustomPrompts(fallback);
          customPromptsRef.current = fallback;
        } finally {
          if (loadGen === promptsLoadGenRef.current) {
            promptsReadyRef.current = true;
            setPromptsReady(true);
          }
        }
      })();

      promptsHydrateInflightRef.current = run;
      try {
        await run;
      } finally {
        if (promptsHydrateInflightRef.current === run) {
          promptsHydrateInflightRef.current = null;
        }
      }
    },
    [persistPromptsLocally, readLocalPromptsFallback]
  );

  const hydratePromptsFromCloudRef = useRef(hydratePromptsFromCloud);
  hydratePromptsFromCloudRef.current = hydratePromptsFromCloud;
  const readLocalPromptsFallbackRef = useRef(readLocalPromptsFallback);
  readLocalPromptsFallbackRef.current = readLocalPromptsFallback;

  const clearWorkspaceState = useCallback(() => {
    loadedDetailsRef.current.clear();
    setSecretarias([]);
    setPopis([]);
    setInputs({});
    setDocuments({});
    setClassifications({});
    setVersions({});
    cacheInvalidate("secretarias");
  }, []);

  const loadOrgScopedData = useCallback(
    async (
      profile: UserProfile,
      org: Organizacao,
      membro: MembroOrganizacao | null,
      loadGen: number
    ) => {
      const cacheKey = secretariasMemoryCacheKey(org.id);
      const cachedSecs = cacheGet<Secretaria[]>(cacheKey);
      if (cachedSecs && cachedSecs.length > 0) {
        setSecretarias(cachedSecs);
      }

      const includeLegacy = shouldIncludeLegacyDocs(profile, org.id);
      const acesso = { uid: profile.uid, perfil: profile, membro };
      const cloudSecs = (
        await lerColecaoComCache<Secretaria[]>({
          orgId: org.id,
          acesso,
          tipo: "secretarias",
          campoVersao: "secretarias_versao",
          carregarFirestore: () =>
            dedupeAsync(
              `load-secretarias:${org.id}:${includeLegacy ? "legacy" : "org"}`,
              () => loadSecretariasFromFirestore(org.id, { includeLegacy })
            ),
        })
      ).dados;
      if (loadGen !== orgLoadGenRef.current) return;
      if (cloudSecs.length > 0) {
        setSecretarias(
          cloudSecs.filter((s) => belongsToOrganizacao(s.organizacao_id, org.id))
        );
        cacheSet(cacheKey, cloudSecs, SECRETARIAS_TTL_MS);
      } else {
        setSecretarias([]);
        cacheInvalidate(cacheKey);
      }

      const asOrgAdmin = isGlobalAdmin(profile) || isOrgAdmin(membro);
      const popiScope = asOrgAdmin
        ? ("all" as const)
        : membro?.secretaria_ids || [];
      const cloudPopis = (
        await lerColecaoComCache<POPI[]>({
          orgId: org.id,
          acesso,
          tipo: "popis",
          campoVersao: "popis_versao",
          carregarFirestore: () =>
            dedupeAsync(
              `load-popis:${profile.uid}:${org.id}:${asOrgAdmin ? "admin" : "user"}:${includeLegacy ? "legacy" : "org"}`,
              () => loadPOPIsFromFirestore(popiScope, org.id, { includeLegacy })
            ),
        })
      ).dados;
      if (loadGen !== orgLoadGenRef.current) return;
      if (cloudPopis.length > 0) {
        setPopis(
          cloudPopis.filter((p) => belongsToOrganizacao(p.organizacao_id, org.id))
        );
      } else {
        setPopis([]);
        setInputs({});
        setDocuments({});
        setClassifications({});
        setVersions({});
      }
    },
    []
  );

  const resolveOrganizacoes = useCallback(
    async (profile: UserProfile, preferredOrgId?: string | null) => {
      const globalAdmin = isGlobalAdmin(profile);
      const [membershipList, allOrgs] = await Promise.all([
        loadMembershipsForUser(profile.uid),
        globalAdmin ? loadAllOrganizacoesFromFirestore() : Promise.resolve([]),
      ]);

      const activeMemberships = membershipList.filter((m) => m.active);
      setMemberships(activeMemberships);

      let orgs: Organizacao[] = [];
      if (globalAdmin) {
        orgs = allOrgs.filter((o) => o.active);
      } else {
        const loaded: Organizacao[] = [];
        for (const m of activeMemberships) {
          const o = await loadOrganizacaoFromFirestore(m.organizacao_id);
          if (o && o.active) loaded.push(o);
        }
        orgs = loaded.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      }
      // Admin global não depende de vínculo nem de o documento da org inicial existir.
      orgs = withOrganizacaoInicialParaAdminGlobal(orgs, profile);
      setOrganizacoes(orgs);

      const selection = selectActiveOrganizacao({
        orgs,
        preferredId: preferredOrgId || profile.ultima_organizacao_id,
        profile,
      });

      if (selection.kind === "none") {
        setOrganizacaoAtiva(null);
        setMembroAtivo(null);
        setOrgNeedsChoice(false);
        setOrgReady(true);
        return { org: null as Organizacao | null, membro: null as MembroOrganizacao | null, needsChoice: false };
      }

      if (selection.kind === "choose") {
        setOrganizacaoAtiva(null);
        setMembroAtivo(null);
        setOrgNeedsChoice(true);
        setOrgReady(true);
        return { org: null, membro: null, needsChoice: true };
      }

      const match = selection.org;
      const membro =
        activeMemberships.find((m) => m.organizacao_id === match.id) || null;
      setOrganizacaoAtiva(match);
      setMembroAtivo(membro);
      setOrgNeedsChoice(false);
      setOrgReady(true);
      return { org: match, membro, needsChoice: false };
    },
    []
  );

  const trocarOrganizacao = useCallback(
    async (orgId: string) => {
      const user = currentUserRef.current;
      const profile = userProfileRef.current;
      if (!user || !profile) return;

      orgLoadGenRef.current += 1;
      const loadGen = orgLoadGenRef.current;
      setSyncingCloud(true);
      clearWorkspaceState();
      invalidarVersoesMemoria();

      try {
        // Só troca para uma organização que o usuário pode ver (vínculo ou admin global).
        if (!organizacoes.some((o) => o.id === orgId)) return;
        const org = organizacoes.find((o) => o.id === orgId) || null;
        if (!org || loadGen !== orgLoadGenRef.current) return;
        // Usuário comum só entra em organização da qual é membro ativo.
        if (
          !isGlobalAdmin(profile) &&
          !memberships.some((m) => m.organizacao_id === orgId && m.active)
        ) {
          return;
        }

        await hydratePromptsFromCloudRef.current(user, profile, promptsLoadGenRef.current, orgId);
        const membro =
          memberships.find((m) => m.organizacao_id === orgId) || null;
        setOrganizacaoAtiva(org);
        setMembroAtivo(membro);
        setOrgNeedsChoice(false);
        // Garante que a tela não fique presa em "Carregando organização..."
        // se o efeito de auth invalidar o orgGen no meio da troca.
        setOrgReady(true);
        setUserProfile((prev) =>
          prev ? { ...prev, ultima_organizacao_id: orgId } : prev
        );
        void updateUltimaOrganizacaoId(user.uid, orgId).catch(console.error);
        await loadOrgScopedData(profile, org, membro, loadGen);
        if (loadGen !== orgLoadGenRef.current) return;
        setCloudSynced(true);
        setOrgReady(true);
        // Volta ao mapeamento após troca
        if (typeof window !== "undefined") {
          window.history.pushState(null, "", "/");
          window.dispatchEvent(new PopStateEvent("popstate"));
        }
      } finally {
        if (loadGen === orgLoadGenRef.current) setSyncingCloud(false);
      }
    },
    [organizacoes, memberships, clearWorkspaceState, loadOrgScopedData]
  );

  const refreshOrganizacoes = useCallback(async () => {
    const profile = userProfileRef.current;
    if (!profile) return;
    await resolveOrganizacoes(
      profile,
      organizacaoAtivaRef.current?.id || profile.ultima_organizacao_id
    );
  }, [resolveOrganizacoes]);

  useEffect(() => {
    setFirestoreErrorObserver((_info, friendlyMessage) => {
      setCloudError(friendlyMessage);
    });
    return () => setFirestoreErrorObserver(null);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setAuthLoading(false);

      if (user) {
        setSyncingCloud(true);
        setCloudError(null);
        setProfileError(null);
        loadedDetailsRef.current.clear();
        promptsLoadGenRef.current += 1;
        orgLoadGenRef.current += 1;
        const loadGen = promptsLoadGenRef.current;
        const orgGen = orgLoadGenRef.current;
        promptsReadyRef.current = false;
        setPromptsReady(false);
        setOrgReady(false);
        setOrgNeedsChoice(false);
        cacheInvalidate(PROMPTS_CACHE_KEY);

        try {
          const profile = await ensureUserProfile(user);
          if (cancelled || loadGen !== promptsLoadGenRef.current) return;
          setUserProfile(profile);

          void hydratePromptsFromCloudRef.current(
            user,
            profile,
            loadGen,
            profile.ultima_organizacao_id || null
          );

          if (!profile.active) {
            setCloudSynced(false);
            setOrgReady(true);
            return;
          }

          const resolved = await resolveOrganizacoes(profile);
          if (cancelled || orgGen !== orgLoadGenRef.current) {
            // Outra carga (ex.: troca de organização) assumiu o controle.
            if (organizacaoAtivaRef.current) setOrgReady(true);
            return;
          }

          if (resolved.needsChoice || !resolved.org) {
            clearWorkspaceState();
            setCloudSynced(!!resolved.org);
            return;
          }

          await hydratePromptsFromCloudRef.current(
            user,
            profile,
            loadGen,
            resolved.org.id
          );
          await loadOrgScopedData(
            profile,
            resolved.org,
            resolved.membro,
            orgGen
          );
          if (cancelled || orgGen !== orgLoadGenRef.current) {
            if (organizacaoAtivaRef.current) setOrgReady(true);
            return;
          }
          setCloudSynced(true);
          setOrgReady(true);
        } catch (err) {
          if (cancelled || loadGen !== promptsLoadGenRef.current) return;
          console.error("Erro ao sincronizar Firestore ao autenticar:", err);
          const msg =
            err instanceof Error
              ? err.message
              : "Falha ao carregar perfil de acesso no Firestore.";
          setProfileError(
            msg.includes("permission") || msg.includes("Permission")
              ? "Sem permissão para criar/ler seu perfil. Publique as Firestore rules atualizadas (firebase deploy --only firestore:rules) ou verifique se settings/bootstrap.initialized_by é o seu UID."
              : msg
          );
          setOrgReady(true);
          if (!promptsReadyRef.current) {
            const fallback = readLocalPromptsFallbackRef.current();
            setCustomPrompts(fallback);
            customPromptsRef.current = fallback;
            promptsReadyRef.current = true;
            setPromptsReady(true);
          }
        } finally {
          if (!cancelled) setSyncingCloud(false);
        }
      } else {
        setUserProfile(null);
        setProfileError(null);
        setCloudSynced(false);
        setOrganizacoes([]);
        setOrganizacaoAtiva(null);
        setMembroAtivo(null);
        setMemberships([]);
        setOrgReady(false);
        setOrgNeedsChoice(false);
        loadedDetailsRef.current.clear();
        promptsLoadGenRef.current += 1;
        orgLoadGenRef.current += 1;
        promptsReadyRef.current = false;
        setPromptsReady(false);
        cacheInvalidate(PROMPTS_CACHE_KEY);
        clearOrgScopedLocalStorage(undefined);
        clearWorkspaceState();
        invalidarVersoesMemoria();
        void idbLimparTudo();
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [resolveOrganizacoes, loadOrgScopedData, clearWorkspaceState]);

  // Persistência local com chave escopada por uid + organização ATIVA
  // (não pela última salva no perfil, que pode estar defasada na troca).
  const persistScopeUid = currentUser?.uid;
  const persistScopeOrg = organizacaoAtiva?.id;
  const canPersist = Boolean(persistScopeUid && persistScopeOrg);

  useEffect(() => {
    if (!canPersist) return;
    localStorage.setItem(
      orgScopedKey("popi_secretarias", persistScopeUid, persistScopeOrg),
      JSON.stringify(secretarias)
    );
  }, [secretarias, persistScopeUid, persistScopeOrg, canPersist]);

  useEffect(() => {
    if (!canPersist) return;
    localStorage.setItem(
      orgScopedKey("popi_list", persistScopeUid, persistScopeOrg),
      JSON.stringify(popis)
    );
  }, [popis, persistScopeUid, persistScopeOrg, canPersist]);

  useEffect(() => {
    if (!canPersist) return;
    localStorage.setItem(
      orgScopedKey("popi_inputs", persistScopeUid, persistScopeOrg),
      JSON.stringify(inputs)
    );
  }, [inputs, persistScopeUid, persistScopeOrg, canPersist]);

  useEffect(() => {
    if (!canPersist) return;
    localStorage.setItem(
      orgScopedKey("popi_documents", persistScopeUid, persistScopeOrg),
      JSON.stringify(documents)
    );
  }, [documents, persistScopeUid, persistScopeOrg, canPersist]);

  useEffect(() => {
    if (!canPersist) return;
    localStorage.setItem(
      orgScopedKey("popi_classifications", persistScopeUid, persistScopeOrg),
      JSON.stringify(classifications)
    );
  }, [classifications, persistScopeUid, persistScopeOrg, canPersist]);

  useEffect(() => {
    if (!canPersist) return;
    localStorage.setItem(
      orgScopedKey("popi_versions", persistScopeUid, persistScopeOrg),
      JSON.stringify(versions)
    );
  }, [versions, persistScopeUid, persistScopeOrg, canPersist]);

  const handleAddSecretaria = useCallback(
    async (
      newSec: Omit<Secretaria, "id" | "created_at" | "updated_at" | "organizacao_id">
    ) => {
      const orgId = organizacaoAtivaRef.current?.id;
      if (!orgId) {
        setCloudError("Selecione uma organização antes de criar secretarias.");
        return;
      }
      const sec: Secretaria = {
        ...newSec,
        id: `sec-${newSec.acronym.toLowerCase()}-${Date.now()}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...(orgId ? { organizacao_id: orgId } : {}),
      };
      setSecretarias((prev) => [...prev, sec]);
      cacheInvalidate(secretariasMemoryCacheKey(orgId));
      if (currentUser) {
        await saveSecretariaToFirestore(sec);
      }
    },
    [currentUser]
  );

  const handleUpdateSecretaria = useCallback(
    async (
      id: string,
      patch: Pick<Secretaria, "name" | "official_name" | "acronym" | "active">
    ) => {
      const existing = secretarias.find((s) => s.id === id);
      if (!existing) return;

      const updated: Secretaria = {
        ...existing,
        ...patch,
        updated_at: new Date().toISOString(),
      };

      setSecretarias((prev) => prev.map((s) => (s.id === id ? updated : s)));
      cacheInvalidate(
        secretariasMemoryCacheKey(organizacaoAtivaRef.current?.id)
      );

      if (existing.name !== patch.name) {
        const touched = popis
          .filter((p) => p.secretaria_id === id)
          .map((p) => ({
            ...p,
            secretaria_name: patch.name,
            updated_at: new Date().toISOString(),
          }));

        if (touched.length > 0) {
          const byId = new Map(touched.map((p) => [p.id, p]));
          setPopis((prev) => prev.map((p) => byId.get(p.id) || p));
          if (currentUser) {
            for (const p of touched) {
              await savePOPIToFirestore(
                withOrganizacaoId(p, secretarias, userProfile)
              );
            }
          }
        }
      }

      if (currentUser) {
        await saveSecretariaToFirestore(updated);
      }
    },
    [secretarias, popis, currentUser, userProfile]
  );

  /** Grava POPI na nuvem sempre anexando organizacao_id. */
  const persistPopiToCloud = useCallback(
    async (popi: POPI) => {
      const enriched = withOrganizacaoId(popi, secretarias, userProfile);
      if (
        currentUser &&
        !enriched.organizacao_id &&
        (userProfile?.ultima_organizacao_id ||
          secretarias.some((s) => s.organizacao_id))
      ) {
        // Inconsistência local: há org no ambiente, mas não resolvemos para este POPI.
        setCloudError(
          "Não foi possível determinar a organização deste POPI para sincronizar com a nuvem. Recarregue a página ou escolha de novo a secretaria."
        );
      }
      await savePOPIToFirestore(enriched);
      return enriched;
    },
    [secretarias, userProfile, currentUser]
  );

  const handleSavePOPIForm = useCallback(
    async (
      formInputs: POPIInput,
      meta: PopiFormMeta,
      selectedPopiId: string | null
    ): Promise<string> => {
      if (!canAccessSecretaria(userProfile, meta.secretariaId, membroAtivoRef.current)) {
        setCloudError("Você não tem acesso a esta secretaria.");
        throw new Error("Sem acesso à secretaria");
      }

      const currentYear = new Date().getFullYear();
      const isNew = !selectedPopiId;
      const targetId = selectedPopiId || `popi-gen-${Date.now()}`;
      const matchedSec = secretarias.find((s) => s.id === meta.secretariaId);
      const secName = matchedSec ? matchedSec.name : "Geral";

      let reportNumber = "";
      let seqNo = 1;

      if (isNew) {
        const calc = generateSequentialNumberAndReportNumber(
          secretarias,
          popis,
          meta.secretariaId,
          currentYear
        );
        reportNumber = calc.reportNo;
        seqNo = calc.seq;
      } else {
        const existing = popis.find((p) => p.id === targetId);
        reportNumber = existing?.report_number || "";
        seqNo = existing?.sequential_number || 1;
      }

      const existing = !isNew
        ? popis.find((p) => p.id === targetId)
        : undefined;
      const creatorUid = currentUser ? currentUser.uid : "user-current";
      const creatorEmail = currentUser?.email || "";
      const creatorName =
        currentUser?.displayName || currentUser?.email || "Servidor Municipal";

      const activeOrgId = organizacaoAtivaRef.current?.id;
      if (!activeOrgId) {
        setCloudError("Selecione uma organização antes de salvar o POPI.");
        throw new Error("Sem organização ativa");
      }
      if (!matchedSec || !belongsToOrganizacao(matchedSec.organizacao_id, activeOrgId)) {
        setCloudError("A secretaria escolhida não pertence à organização ativa.");
        throw new Error("Secretaria de outra organização");
      }
      if (
        existing?.organizacao_id &&
        !belongsToOrganizacao(existing.organizacao_id, activeOrgId)
      ) {
        setCloudError("Este POPI pertence a outra organização.");
        throw new Error("POPI de outra organização");
      }

      // Garante organizacao_id no write (legado resolve para a org ativa / perfil).
      const popiObj: POPI = withOrganizacaoId(
        {
          id: targetId,
          report_number: reportNumber,
          sequential_number: seqNo,
          year: currentYear,
          secretaria_id: meta.secretariaId,
          secretaria_name: secName,
          title: meta.title,
          department: meta.department,
          division: meta.division,
          status: "rascunho",
          routine_category: existing?.routine_category || "",
          improvement_categories: existing?.improvement_categories || [],
          created_by: existing?.created_by || creatorUid,
          created_by_email: isNew
            ? creatorEmail
            : existing?.created_by_email || "",
          created_by_name: isNew
            ? creatorName
            : existing?.created_by_name || "",
          updated_by: creatorUid,
          created_at: isNew
            ? new Date().toISOString()
            : existing?.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
          approved_at: null,
          archived_at: null,
          organizacao_id: existing?.organizacao_id || activeOrgId,
        },
        secretarias,
        userProfile
      );

      setInputs((prev) => ({ ...prev, [targetId]: formInputs }));
      setPopis((prev) =>
        isNew ? [...prev, popiObj] : prev.map((p) => (p.id === targetId ? popiObj : p))
      );

      const newVersion: POPIVersion = {
        id: `ver-${targetId}-${Date.now()}`,
        popi_id: targetId,
        version_number: (versions[targetId]?.length || 0) + 1,
        changed_by: currentUser
          ? currentUser.displayName || "Servidor Municipal"
          : "Servidor Municipal",
        change_type: "manual",
        status_at_change: "rascunho",
        changed_fields: ["inputs"],
        snapshot: {
          popi: popiObj,
          input: formInputs,
          document: documents[targetId] ?? emptyPopiDocument(),
          classification: classifications[targetId] || null,
        },
        note: isNew
          ? "Criação do rascunho de mapeamento."
          : "Alteração manual dos dados das 17 perguntas.",
        created_at: new Date().toISOString(),
      };

      setVersions((prev) => ({
        ...prev,
        [targetId]: [...(prev[targetId] || []), newVersion],
      }));

      if (currentUser) {
        await persistPopiToCloud(popiObj);
        await savePOPIInputToFirestore(targetId, formInputs);
        await savePOPIVersionToFirestore(targetId, newVersion);
      }

      loadedDetailsRef.current.add(targetId);
      return targetId;
    },
    [
      userProfile,
      secretarias,
      popis,
      versions,
      documents,
      classifications,
      currentUser,
      persistPopiToCloud,
    ]
  );

  const handleUpdateStatus = useCallback(
    async (id: string, status: POPI["status"]) => {
      if (status === "aprovado" && !canApprovePopi(userProfile, membroAtivoRef.current)) {
        setCloudError("Somente administradores podem aprovar POPIs.");
        return;
      }

      let targetPopiObj: POPI | null = null;
      const matchedPopi = popis.find((p) => p.id === id);

      setPopis((prev) =>
        prev.map((p) => {
          if (p.id === id) {
            targetPopiObj = {
              ...p,
              status,
              approved_at:
                status === "aprovado"
                  ? new Date().toISOString()
                  : status === "em_revisao"
                    ? null
                    : p.approved_at,
              updated_at: new Date().toISOString(),
            };
            return targetPopiObj;
          }
          return p;
        })
      );

      if (matchedPopi && targetPopiObj) {
        const newVer: POPIVersion = {
          id: `ver-${id}-status-${Date.now()}`,
          popi_id: id,
          version_number: (versions[id]?.length || 0) + 1,
          changed_by: isAdmin
            ? currentUser?.displayName || "Gestor de Processos"
            : currentUser?.displayName || "Servidor Municipal",
          change_type: "manual",
          status_at_change: status,
          changed_fields: ["status"],
          snapshot: {
            popi: targetPopiObj,
            input: inputs[id] ?? EMPTY_POPI_INPUT,
            // Sem documento gerado ainda, Firestore rejeita `undefined` — usar vazio.
            document: documents[id] ?? emptyPopiDocument(),
            classification: classifications[id] || null,
          },
          note: `Documentação alterada para status de ${status.toUpperCase()}.`,
          created_at: new Date().toISOString(),
        };
        setVersions((prev) => ({
          ...prev,
          [id]: [...(prev[id] || []), newVer],
        }));

        if (currentUser) {
          await persistPopiToCloud(targetPopiObj);
          await savePOPIVersionToFirestore(id, newVer);
        }
      }
    },
    [
      userProfile,
      popis,
      versions,
      isAdmin,
      currentUser,
      inputs,
      documents,
      classifications,
      persistPopiToCloud,
    ]
  );

  const handleGeneratePOPIWithIA = useCallback(
    async (id: string) => {
      const popiObj = popis.find((p) => p.id === id);
      const popiInput = inputs[id];
      if (!popiObj || !popiInput) return;

      // Classificação automática antes da geração (usa o resultado direto no prompt).
      const classData = await suggestPopiCategories({
        inputs: popiInput,
        customPrompt: customPrompts["suggest-categories"],
      });

      const classObj: POPIClassification = {
        id: `class-${id}-${Date.now()}`,
        popi_id: id,
        routine_category: classData.categoria_rotina,
        routine_category_justification: classData.justificativa_categoria_rotina,
        improvement_categories: classData.categorias_melhoria,
        confidence_level: classData.nivel_confianca,
        classification_gaps: classData.lacunas_para_classificacao,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const classifiedPopi: POPI = {
        ...popiObj,
        routine_category: classData.categoria_rotina,
        improvement_categories: classData.categorias_melhoria.map((m) => m.category),
        updated_at: new Date().toISOString(),
      };

      setClassifications((prev) => ({ ...prev, [id]: classObj }));
      setPopis((prev) => prev.map((p) => (p.id === id ? classifiedPopi : p)));

      if (currentUser) {
        await persistPopiToCloud(classifiedPopi);
        await savePOPIClassificationToFirestore(id, classObj);
      }

      const orgIdDoPopi = organizacaoAtiva?.id || null;
      const catalogoParaIA =
        orgIdDoPopi && belongsToOrganizacao(classifiedPopi.organizacao_id, orgIdDoPopi)
          ? await montarContextoCatalogoParaIA({
              organizacaoId: orgIdDoPopi,
              acesso: { perfil: userProfile, membro: membroAtivo },
              fluxo: "gerador",
              secretariaIds: [classifiedPopi.secretaria_id],
              texto: [classifiedPopi.title, classifiedPopi.department, JSON.stringify(popiInput)].join("\n"),
            })
          : null;

      const data = await generatePopiDocumentDeduped({
        popi: classifiedPopi,
        inputs: popiInput,
        customPrompt: customPrompts["generate-popi"],
        catalogo: catalogoParaIA,
      });

      const docObj: POPIDocument = buildDocumentFromGeneration(data.final_markdown);
      setDocuments((prev) => ({ ...prev, [id]: docObj }));

      const updatedPopi = {
        ...classifiedPopi,
        status: "gerado" as const,
        updated_at: new Date().toISOString(),
      };
      setPopis((prev) => prev.map((p) => (p.id === id ? updatedPopi : p)));

      const newVersion: POPIVersion = {
        id: `ver-${id}-gen-${Date.now()}`,
        popi_id: id,
        version_number: (versions[id]?.length || 0) + 1,
        changed_by: "Serviço IA",
        change_type: "ai",
        status_at_change: "gerado",
        changed_fields: ["document", "classification"],
        snapshot: {
          popi: updatedPopi,
          input: popiInput,
          document: docObj,
          classification: classObj,
        },
        note: "Classificação automática e geração completa conduzidas pelo robô de IA.",
        created_at: new Date().toISOString(),
      };

      setVersions((prev) => ({
        ...prev,
        [id]: [...(prev[id] || []), newVersion],
      }));

      if (currentUser) {
        await persistPopiToCloud(updatedPopi);
        await savePOPIDocumentToFirestore(id, docObj);
        await savePOPIVersionToFirestore(id, newVersion);
      }
    },
    [popis, inputs, customPrompts, versions, currentUser, persistPopiToCloud, organizacaoAtiva, userProfile, membroAtivo]
  );

  const handleRunQAInspection = useCallback(
    async (id: string): Promise<QaPopiResponse | undefined> => {
      const documentObj = documents[id];
      const inputObj = inputs[id];
      if (!documentObj) return undefined;

      return runPopiQa({
        inputs: inputObj,
        documentMarkdown: documentObj.final_markdown,
        customPrompt: customPrompts["qa-popi"],
      });
    },
    [documents, inputs, customPrompts]
  );

  const handleSaveManualEdit = useCallback(
    async (
      id: string,
      popMarkdown: string,
      reportMarkdown: string,
      flowchartMermaid?: string,
      flowchartTobeFlow?: string,
      flowchartTobeSystem?: string
    ) => {
      const existingDoc = documents[id];
      const updatedDoc: POPIDocument = {
        ...existingDoc,
        pop_markdown: popMarkdown,
        intelligent_report_markdown: reportMarkdown,
        flowchart_mermaid:
          flowchartMermaid !== undefined
            ? flowchartMermaid
            : existingDoc?.flowchart_mermaid || "",
        flowchart_tobe_flow_mermaid:
          flowchartTobeFlow !== undefined
            ? flowchartTobeFlow
            : existingDoc?.flowchart_tobe_flow_mermaid || "",
        flowchart_tobe_system_mermaid:
          flowchartTobeSystem !== undefined
            ? flowchartTobeSystem
            : existingDoc?.flowchart_tobe_system_mermaid || "",
        final_markdown: `${popMarkdown}\n\n---\n\n${reportMarkdown}`,
        last_manual_edit_at: new Date().toISOString(),
      };

      setDocuments((prev) => ({ ...prev, [id]: updatedDoc }));

      const matchedPopi = popis.find((p) => p.id === id);
      if (matchedPopi) {
        const snapPopi = {
          ...matchedPopi,
          status: "em_edicao" as const,
          updated_at: new Date().toISOString(),
        };
        setPopis((prev) => prev.map((p) => (p.id === id ? snapPopi : p)));

        const newVer: POPIVersion = {
          id: `ver-${id}-manual-${Date.now()}`,
          popi_id: id,
          version_number: (versions[id]?.length || 0) + 1,
          changed_by: "Servidor Municipal",
          change_type: "manual",
          status_at_change: "em_edicao",
          changed_fields: ["document"],
          snapshot: {
            popi: snapPopi,
            input: inputs[id] ?? EMPTY_POPI_INPUT,
            document: updatedDoc,
            classification: classifications[id] || null,
          },
          note: "Edição manual de trechos no editor técnico corporativo.",
          created_at: new Date().toISOString(),
        };

        setVersions((prev) => ({
          ...prev,
          [id]: [...(prev[id] || []), newVer],
        }));

        if (currentUser) {
          await persistPopiToCloud(snapPopi);
          await savePOPIDocumentToFirestore(id, updatedDoc);
          await savePOPIVersionToFirestore(id, newVer);
        }
      }
    },
    [
      documents,
      popis,
      versions,
      inputs,
      classifications,
      currentUser,
      persistPopiToCloud,
    ]
  );

  const handleRestoreVersion = useCallback(
    async (id: string, versionId: string) => {
      const matchedVersions = versions[id] || [];
      const targetVer = matchedVersions.find((v) => v.id === versionId);
      if (!targetVer) return;

      const snap = targetVer.snapshot;
      const currentPopi = popis.find((p) => p.id === id);
      // Versões antigas podem não ter organizacao_id; preserva do POPI/secretaria/perfil.
      const restoredPopi: POPI = withOrganizacaoId(
        {
          ...snap.popi,
          ...(currentPopi?.organizacao_id
            ? { organizacao_id: currentPopi.organizacao_id }
            : snap.popi.organizacao_id
              ? { organizacao_id: snap.popi.organizacao_id }
              : {}),
        },
        secretarias,
        userProfile
      );
      const restoredSnap = { ...snap, popi: restoredPopi };

      setPopis((prev) => prev.map((p) => (p.id === id ? restoredPopi : p)));
      setInputs((prev) => ({ ...prev, [id]: snap.input }));
      setDocuments((prev) => ({ ...prev, [id]: snap.document }));
      if (snap.classification) {
        setClassifications((prev) => ({ ...prev, [id]: snap.classification! }));
      }

      const newVer: POPIVersion = {
        id: `ver-${id}-restore-${Date.now()}`,
        popi_id: id,
        version_number: matchedVersions.length + 1,
        changed_by: "Sistema de Restauração",
        change_type: "restore",
        status_at_change: restoredPopi.status,
        changed_fields: ["all"],
        snapshot: restoredSnap,
        note: `Versão restaurada com sucesso de volta para o Snapshot da Versão #${targetVer.version_number}.`,
        created_at: new Date().toISOString(),
      };

      setVersions((prev) => ({
        ...prev,
        [id]: [...matchedVersions, newVer],
      }));

      if (currentUser) {
        await persistPopiToCloud(restoredPopi);
        await savePOPIInputToFirestore(id, snap.input);
        await savePOPIDocumentToFirestore(id, snap.document);
        if (snap.classification) {
          await savePOPIClassificationToFirestore(id, snap.classification);
        }
        await savePOPIVersionToFirestore(id, newVer);
      }

      alert(
        `Snapshot da Versão #${targetVer.version_number} restaurado na área corporativa de trabalho.`
      );
    },
    [
      versions,
      popis,
      currentUser,
      secretarias,
      userProfile,
      persistPopiToCloud,
    ]
  );

  const handleDeletePopi = useCallback(
    async (id: string) => {
      const matched = popis.find((p) => p.id === id);
      if (!matched) return;

      setPopis((prev) => prev.filter((p) => p.id !== id));
      setInputs((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setDocuments((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setClassifications((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setVersions((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      loadedDetailsRef.current.delete(id);

      if (currentUser) {
        await deletePOPIFromFirestore(id);
      }
    },
    [popis, currentUser]
  );

  const handleSuggestClassification = useCallback(
    async (id: string) => {
      const matchedInputs = inputs[id];
      if (!matchedInputs) return;

      const data = await suggestPopiCategories({
        inputs: matchedInputs,
        customPrompt: customPrompts["suggest-categories"],
      });

      const classObj: POPIClassification = {
        id: `class-${id}-${Date.now()}`,
        popi_id: id,
        routine_category: data.categoria_rotina,
        routine_category_justification: data.justificativa_categoria_rotina,
        improvement_categories: data.categorias_melhoria,
        confidence_level: data.nivel_confianca,
        classification_gaps: data.lacunas_para_classificacao,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      setClassifications((prev) => ({ ...prev, [id]: classObj }));

      const matchedPopi = popis.find((p) => p.id === id);
      if (matchedPopi) {
        const updatedPopi: POPI = {
          ...matchedPopi,
          routine_category: data.categoria_rotina,
          improvement_categories: data.categorias_melhoria.map((m) => m.category),
          updated_at: new Date().toISOString(),
        };
        setPopis((prev) => prev.map((p) => (p.id === id ? updatedPopi : p)));

        if (currentUser) {
          await persistPopiToCloud(updatedPopi);
          await savePOPIClassificationToFirestore(id, classObj);
        }
      }
    },
    [inputs, customPrompts, popis, currentUser, persistPopiToCloud]
  );

  const handleSaveClassification = useCallback(
    async (id: string, category: string, improvements: string[]) => {
      const matchedPopi = popis.find((p) => p.id === id);
      if (matchedPopi) {
        const updatedPopi: POPI = {
          ...matchedPopi,
          routine_category: category,
          improvement_categories: improvements,
          updated_at: new Date().toISOString(),
        };
        setPopis((prev) => prev.map((p) => (p.id === id ? updatedPopi : p)));

        if (currentUser) {
          await persistPopiToCloud(updatedPopi);
        }
      }
    },
    [popis, currentUser, persistPopiToCloud]
  );

  const ensurePopiDetails = useCallback(
    async (id: string, options?: { force?: boolean }) => {
      if (!id) return;
      if (!options?.force && loadedDetailsRef.current.has(id)) return;

      await dedupeAsync(`popi-details:${id}`, async () => {
        setDetailsLoadingId(id);
        try {
          const [inp, docData, cls, vList] = await Promise.all([
            loadPOPIInputFromFirestore(id),
            loadPOPIDocumentFromFirestore(id),
            loadPOPIClassificationFromFirestore(id),
            loadPOPIVersionsFromFirestore(id),
          ]);

          if (inp) {
            setInputs((prev) => ({ ...prev, [id]: inp }));
          }
          if (docData) {
            setDocuments((prev) => ({ ...prev, [id]: docData }));
          }
          if (cls) {
            setClassifications((prev) => ({ ...prev, [id]: cls }));
          }
          if (vList && vList.length > 0) {
            setVersions((prev) => ({ ...prev, [id]: vList }));
          }

          loadedDetailsRef.current.add(id);
        } finally {
          setDetailsLoadingId((current) => (current === id ? null : current));
        }
      });
    },
    []
  );

  const ensurePromptsLoaded = useCallback(async () => {
    if (promptsReadyRef.current) return;
    if (promptsHydrateInflightRef.current) {
      await promptsHydrateInflightRef.current;
      return;
    }
    const user = currentUserRef.current;
    const profile = userProfileRef.current;
    if (!user || !profile) return;
    await hydratePromptsFromCloud(user, profile, promptsLoadGenRef.current);
  }, [hydratePromptsFromCloud]);

  const runOrphanPurgeOnce = useCallback(async (opts?: { force?: boolean }) => {
    if (!isGlobalAdmin(userProfile)) return;
    if (!opts?.force) {
      const last = Number(localStorage.getItem(ORPHAN_PURGE_KEY) || 0);
      if (last && Date.now() - last < ORPHAN_PURGE_INTERVAL_MS) return;
    }

    await dedupeAsync("purge-orphan-popis", async () => {
      await purgeOrphanPopiTreesFromFirestore();
      localStorage.setItem(ORPHAN_PURGE_KEY, String(Date.now()));
    });
  }, [userProfile]);

  // Defesa extra: só POPIs e secretarias da organização ativa chegam às telas.
  const orgPopis = useMemo(() => {
    const orgId = organizacaoAtiva?.id;
    if (!orgId) return [];
    return popis.filter((p) => belongsToOrganizacao(p.organizacao_id, orgId));
  }, [popis, organizacaoAtiva]);

  const orgSecretarias = useMemo(() => {
    const orgId = organizacaoAtiva?.id;
    if (!orgId) return [];
    return secretarias.filter((s) => belongsToOrganizacao(s.organizacao_id, orgId));
  }, [secretarias, organizacaoAtiva]);

  const visiblePopis = useMemo(
    () => filterPopisForUser(orgPopis, userProfile, membroAtivo),
    [orgPopis, userProfile, membroAtivo]
  );

  const formSecretarias = useMemo(() => {
    if (!userProfile) return [];
    if (isGlobalAdmin(userProfile) || isOrgAdmin(membroAtivo)) {
      return orgSecretarias.filter((s) => s.active !== false);
    }
    const allowed = new Set(membroAtivo ? membroAtivo.secretaria_ids : []);
    return orgSecretarias.filter(
      (s) => s.active !== false && allowed.has(s.id)
    );
  }, [orgSecretarias, userProfile, membroAtivo]);

  const metrics = useMemo(
    () => ({
      total: visiblePopis.length,
      approved: visiblePopis.filter((p) => p.status === "aprovado").length,
      inReview: visiblePopis.filter((p) => p.status === "em_revisao").length,
      rascunho: visiblePopis.filter((p) => p.status === "rascunho").length,
    }),
    [visiblePopis]
  );

  const updateCustomPrompts = useCallback(
    (action: SetStateAction<Record<string, string>>) => {
      const prev = customPromptsRef.current;
      const next = typeof action === "function" ? action(prev) : action;
      customPromptsRef.current = next;
      setCustomPrompts(next);
      persistPromptsLocally(next);
      const user = currentUserRef.current;
      const profile = userProfileRef.current;
      if (user && isGlobalAdmin(profile)) {
        void saveGlobalPromptsToFirestore(
          next,
          user.uid,
          organizacaoAtivaRef.current?.id || null
        ).catch((err) => console.error(err));
      }
    },
    [persistPromptsLocally]
  );

  const value = useMemo<PopiDataContextValue>(
    () => ({
      currentUser,
      userProfile,
      authLoading,
      syncingCloud,
      cloudSynced,
      cloudError,
      profileError,
      isAdmin,
      setCloudError,
      organizacoes,
      organizacaoAtiva,
      membroAtivo,
      orgReady,
      orgNeedsChoice,
      trocarOrganizacao,
      refreshOrganizacoes,
      secretarias: orgSecretarias,
      popis: orgPopis,
      inputs,
      documents,
      classifications,
      versions,
      customPrompts,
      setCustomPrompts: updateCustomPrompts,
      visiblePopis,
      formSecretarias,
      metrics,
      handleAddSecretaria,
      handleUpdateSecretaria,
      handleSavePOPIForm,
      handleUpdateStatus,
      handleGeneratePOPIWithIA,
      handleRunQAInspection,
      handleSaveManualEdit,
      handleRestoreVersion,
      handleDeletePopi,
      handleSuggestClassification,
      handleSaveClassification,
      ensurePopiDetails,
      detailsLoadingId,
      ensurePromptsLoaded,
      promptsReady,
      runOrphanPurgeOnce,
    }),
    [
      currentUser,
      userProfile,
      authLoading,
      syncingCloud,
      cloudSynced,
      cloudError,
      profileError,
      isAdmin,
      organizacoes,
      organizacaoAtiva,
      membroAtivo,
      orgReady,
      orgNeedsChoice,
      trocarOrganizacao,
      refreshOrganizacoes,
      orgSecretarias,
      orgPopis,
      inputs,
      documents,
      classifications,
      versions,
      customPrompts,
      updateCustomPrompts,
      visiblePopis,
      formSecretarias,
      metrics,
      handleAddSecretaria,
      handleUpdateSecretaria,
      handleSavePOPIForm,
      handleUpdateStatus,
      handleGeneratePOPIWithIA,
      handleRunQAInspection,
      handleSaveManualEdit,
      handleRestoreVersion,
      handleDeletePopi,
      handleSuggestClassification,
      handleSaveClassification,
      ensurePopiDetails,
      detailsLoadingId,
      ensurePromptsLoaded,
      promptsReady,
      runOrphanPurgeOnce,
      formSecretarias,
      metrics,
    ]
  );

  return (
    <PopiDataContext.Provider value={value}>{children}</PopiDataContext.Provider>
  );
}

export function usePopiData(): PopiDataContextValue {
  const ctx = useContext(PopiDataContext);
  if (!ctx) {
    throw new Error("usePopiData deve ser usado dentro de <PopiDataProvider>.");
  }
  return ctx;
}
