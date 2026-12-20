import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { listOrgDocs } from "./orgQueries";
import { shouldIncludeLegacyDocs } from "./utils/orgScope";
import { isGlobalAdmin, isActiveUser, isOrgAdmin } from "./permissions";
import type { MembroOrganizacao, UserProfile } from "./types";
import type {
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  KgRunDoc,
  KgValidationDoc,
  PopiIntelligenceDoc,
} from "./types/intelligence";
import { buildAllowedScopeKeys } from "./utils/entityNormalization";
import { intelligenceLocalCacheKey } from "./utils/orgStorage";
import {
  anexarBumpNoBatch,
  bumpVersoesOrganizacao,
  executarEscritaComBump,
} from "./firebaseMeta";
import { lerColecaoComCache } from "./utils/leituraCacheada";
import { chaveConjuntoIds } from "./utils/orgMetaVersoes";
import {
  belongsToOrganizacao,
  effectiveOrganizacaoId,
} from "./utils/orgIsolation";

const FALLBACK_CLASSIFICATION_DOC_ID = "kg_extraction";
/** Prefixo legado (pré-organizações). Novas gravações usam `intelligenceLocalCacheKey`. */
const LOCAL_CACHE_PREFIX_LEGACY = "popi_intel_store_v1_";

let topLevelCollectionsBlocked = false;

export interface LocalIntelligenceSnapshot {
  extractions: Record<string, PopiIntelligenceDoc>;
  crossRelations: KgCrossRelationDoc[];
  validations: Record<string, KgValidationDoc>;
  diagnostics: KgDiagnosticDoc[];
  runs: KgRunDoc[];
}

export interface IntelligenceLoadScope {
  organizacaoId: string;
  membro?: MembroOrganizacao | null;
}

function emptySnapshot(): LocalIntelligenceSnapshot {
  return {
    extractions: {},
    crossRelations: [],
    validations: {},
    diagnostics: [],
    runs: [],
  };
}

/** Remove recursivamente chaves com valor `undefined` (rejeitadas pelo Firestore SDK). */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        clean[k] = stripUndefinedDeep(v);
      }
    }
    return clean as T;
  }
  return value;
}

function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes("permission") || msg.includes("insufficient");
}

function canReadAllInOrg(
  profile: UserProfile,
  membro?: MembroOrganizacao | null
): boolean {
  return isGlobalAdmin(profile) || isOrgAdmin(membro);
}

function secretariaIdsForQuery(
  _profile: UserProfile,
  membro?: MembroOrganizacao | null
): string[] {
  return membro?.secretaria_ids || [];
}

export function readLocalIntelligenceCache(
  uid: string | undefined,
  organizacaoId?: string | null
): LocalIntelligenceSnapshot {
  if (!uid) return emptySnapshot();
  try {
    const scopedKey = intelligenceLocalCacheKey(uid, organizacaoId);
    const raw =
      localStorage.getItem(scopedKey) ||
      (!organizacaoId
        ? localStorage.getItem(`${LOCAL_CACHE_PREFIX_LEGACY}${uid}`)
        : null);
    if (!raw) return emptySnapshot();
    const parsed = JSON.parse(raw) as Partial<LocalIntelligenceSnapshot>;
    return {
      extractions: parsed.extractions || {},
      crossRelations: Array.isArray(parsed.crossRelations) ? parsed.crossRelations : [],
      validations: parsed.validations || {},
      diagnostics: Array.isArray(parsed.diagnostics) ? parsed.diagnostics : [],
      runs: Array.isArray(parsed.runs) ? parsed.runs : [],
    };
  } catch {
    return emptySnapshot();
  }
}

export function writeLocalIntelligenceCache(
  uid: string | undefined,
  snapshot: LocalIntelligenceSnapshot,
  organizacaoId?: string | null
): void {
  if (!uid) return;
  try {
    const compactExtractions: Record<string, PopiIntelligenceDoc> = {};
    for (const [k, ext] of Object.entries(snapshot.extractions)) {
      const { embedding: _emb, ...rest } = ext;
      compactExtractions[k] = rest;
    }
    localStorage.setItem(
      intelligenceLocalCacheKey(uid, organizacaoId),
      JSON.stringify({
        ...snapshot,
        extractions: compactExtractions,
      })
    );
  } catch {
    // Ignora estouro de quota em modo privado
  }
}

async function queryByOrgAndScopeKeys<T extends { id?: string; organizacao_id?: string }>(
  collectionName: string,
  profile: UserProfile,
  scope: IntelligenceLoadScope
): Promise<T[]> {
  const { organizacaoId, membro } = scope;

  if (canReadAllInOrg(profile, membro)) {
    return listOrgDocs<T>(db, collectionName, organizacaoId, {
      includeLegacy: shouldIncludeLegacyDocs(profile, organizacaoId),
    });
  }

  const allowedKeys = buildAllowedScopeKeys(secretariaIdsForQuery(profile, membro));
  if (allowedKeys.length === 0) return [];

  const results: T[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < allowedKeys.length; i += 10) {
    const chunk = allowedKeys.slice(i, i + 10);
    const q = query(
      collection(db, collectionName),
      where("organizacao_id", "==", organizacaoId),
      where("scope_key", "in", chunk)
    );
    const snap = await getDocs(q);
    snap.forEach((docSnap) => {
      if (!seen.has(docSnap.id)) {
        seen.add(docSnap.id);
        results.push(docSnap.data() as T);
      }
    });
  }
  return results;
}

async function loadFallbackExtractionsForPopis(
  popiIds: string[],
  organizacaoId?: string
): Promise<Record<string, PopiIntelligenceDoc>> {
  const map: Record<string, PopiIntelligenceDoc> = {};
  const CONCURRENCY = 8;

  for (let i = 0; i < popiIds.length; i += CONCURRENCY) {
    const slice = popiIds.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (popiId) => {
        try {
          const snap = await getDoc(
            doc(db, "popis", popiId, "classifications", FALLBACK_CLASSIFICATION_DOC_ID)
          );
          if (snap.exists()) {
            const data = snap.data() as PopiIntelligenceDoc;
            if (
              data &&
              data.popi_id === popiId &&
              Array.isArray(data.entities) &&
              (!organizacaoId ||
                belongsToOrganizacao(data.organizacao_id, organizacaoId))
            ) {
              map[popiId] = data;
            }
          }
        } catch {
          // Ignora item inacessível ou inexistente
        }
      })
    );
  }
  return map;
}

/**
 * Carrega a base de conhecimento da organização ativa.
 */
async function loadIntelligenceStateDireto(
  profile: UserProfile | null,
  visiblePopiIds: string[],
  scope?: IntelligenceLoadScope | null
): Promise<LocalIntelligenceSnapshot> {
  if (!profile || !isActiveUser(profile) || !scope?.organizacaoId) {
    return emptySnapshot();
  }

  const { organizacaoId } = scope;
  const visibleSet = new Set(visiblePopiIds);
  const localFallback = readLocalIntelligenceCache(profile.uid, organizacaoId);

  const filterLocalToVisible = (snap: LocalIntelligenceSnapshot): LocalIntelligenceSnapshot => {
    const sameOrg = (docOrg: string | undefined) =>
      belongsToOrganizacao(docOrg, organizacaoId);
    const filteredExtractions: Record<string, PopiIntelligenceDoc> = {};
    for (const [pid, ext] of Object.entries(snap.extractions)) {
      if (visibleSet.has(pid) && sameOrg(ext.organizacao_id)) {
        filteredExtractions[pid] = ext;
      }
    }
    const filteredValidations: Record<string, KgValidationDoc> = {};
    for (const [vid, val] of Object.entries(snap.validations)) {
      if (
        sameOrg(val.organizacao_id) &&
        val.source_popi_ids?.every((id) => visibleSet.has(id))
      ) {
        filteredValidations[vid] = val;
      }
    }
    return {
      extractions: filteredExtractions,
      crossRelations: snap.crossRelations.filter(
        (r) =>
          sameOrg(r.organizacao_id) &&
          r.source_popi_ids?.every((id) => visibleSet.has(id))
      ),
      validations: filteredValidations,
      diagnostics: snap.diagnostics.filter(
        (d) =>
          sameOrg(d.organizacao_id) &&
          d.source_popi_ids?.every((id) => visibleSet.has(id))
      ),
      runs: snap.runs.filter(
        (r) =>
          sameOrg(r.organizacao_id) &&
          r.popi_ids?.every((id) => visibleSet.has(id))
      ),
    };
  };

  if (visiblePopiIds.length === 0) {
    return emptySnapshot();
  }

  if (!topLevelCollectionsBlocked) {
    try {
      const extractionsMap: Record<string, PopiIntelligenceDoc> = {};

      if (canReadAllInOrg(profile, scope.membro)) {
        const docs = await listOrgDocs<PopiIntelligenceDoc>(
          db,
          "popi_intelligence",
          organizacaoId,
          { includeLegacy: shouldIncludeLegacyDocs(profile, organizacaoId) }
        );
        for (const data of docs) {
          if (data?.popi_id && visibleSet.has(data.popi_id)) {
            extractionsMap[data.popi_id] = data;
          }
        }
      } else {
        const secs = secretariaIdsForQuery(profile, scope.membro);
        for (let i = 0; i < secs.length; i += 10) {
          const chunk = secs.slice(i, i + 10);
          const q = query(
            collection(db, "popi_intelligence"),
            where("organizacao_id", "==", organizacaoId),
            where("secretaria_id", "in", chunk)
          );
          const snap = await getDocs(q);
          snap.forEach((d) => {
            const data = d.data() as PopiIntelligenceDoc;
            if (
              data?.popi_id &&
              visibleSet.has(data.popi_id) &&
              belongsToOrganizacao(data.organizacao_id, organizacaoId)
            ) {
              extractionsMap[data.popi_id] = data;
            }
          });
        }
      }

      // Formato antigo das relações entre procedimentos: só leitura, até a migração para
      // `organizacoes/{org}/relacao`. As equivalências antigas (`kg_entity_resolutions`) não são mais lidas.
      const [crossRelations, validationList, diagnostics, runs] =
        await Promise.all([
          queryByOrgAndScopeKeys<KgCrossRelationDoc>(
            "kg_cross_relations",
            profile,
            scope
          ),
          queryByOrgAndScopeKeys<KgValidationDoc>("kg_validations", profile, scope),
          queryByOrgAndScopeKeys<KgDiagnosticDoc>("kg_diagnostics", profile, scope),
          queryByOrgAndScopeKeys<KgRunDoc>("kg_runs", profile, scope),
        ]);

      // Mapa POPI -> organização, para descartar qualquer ligação entre organizações.
      const popiOrg = new Map<string, string>();
      for (const [pid, ext] of Object.entries(extractionsMap)) {
        popiOrg.set(pid, effectiveOrganizacaoId(ext.organizacao_id));
      }
      const singleOrgSources = (ids: string[] | undefined) => {
        if (!ids || ids.length === 0) return false;
        const known = ids.map((id) => popiOrg.get(id)).filter(Boolean);
        return known.every((o) => o === organizacaoId) && new Set(known).size <= 1;
      };

      const validations: Record<string, KgValidationDoc> = {};
      for (const v of validationList) {
        if (
          v?.target_id &&
          belongsToOrganizacao(v.organizacao_id, organizacaoId) &&
          v.source_popi_ids?.every((id) => visibleSet.has(id))
        ) {
          validations[v.target_id] = v;
        }
      }

      const snapshot: LocalIntelligenceSnapshot = {
        extractions: extractionsMap,
        crossRelations: crossRelations.filter(
          (r) =>
            belongsToOrganizacao(r.organizacao_id, organizacaoId) &&
            r.source_popi_ids?.every((id) => visibleSet.has(id)) &&
            singleOrgSources(r.source_popi_ids)
        ),
        validations,
        diagnostics: diagnostics.filter(
          (d) =>
            belongsToOrganizacao(d.organizacao_id, organizacaoId) &&
            d.source_popi_ids?.every((id) => visibleSet.has(id)) &&
            singleOrgSources(d.source_popi_ids)
        ),
        runs: runs
          .filter(
            (r) =>
              belongsToOrganizacao(r.organizacao_id, organizacaoId) &&
              r.popi_ids?.every((id) => visibleSet.has(id))
          )
          .sort((a, b) => b.started_at.localeCompare(a.started_at)),
      };

      writeLocalIntelligenceCache(profile.uid, snapshot, organizacaoId);
      return snapshot;
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        topLevelCollectionsBlocked = true;
      } else {
        console.warn(
          "Falha ao ler coleções POP Intelligence do Firestore, usando cache local:",
          err
        );
        return filterLocalToVisible(localFallback);
      }
    }
  }

  const cloudFallbackExtractions = await loadFallbackExtractionsForPopis(
    visiblePopiIds,
    organizacaoId
  );
  const merged = filterLocalToVisible({
    ...localFallback,
    extractions: {
      ...localFallback.extractions,
      ...cloudFallbackExtractions,
    },
  });
  writeLocalIntelligenceCache(profile.uid, merged, organizacaoId);
  return merged;
}

/**
 * Carrega a base de conhecimento da organização ativa.
 * Com `_meta/versoes` estável, reusa o IndexedDB e não relê as coleções.
 */
export async function loadIntelligenceStateFromFirestore(
  profile: UserProfile | null,
  visiblePopiIds: string[],
  scope?: IntelligenceLoadScope | null
): Promise<LocalIntelligenceSnapshot> {
  if (!profile || !isActiveUser(profile) || !scope?.organizacaoId) {
    return emptySnapshot();
  }
  const resultado = await lerColecaoComCache<LocalIntelligenceSnapshot>({
    orgId: scope.organizacaoId,
    acesso: { uid: profile.uid, perfil: profile, membro: scope.membro || null },
    tipo: `intelligence:${chaveConjuntoIds(visiblePopiIds)}`,
    campoVersao: "intelligence_versao",
    carregarFirestore: () => loadIntelligenceStateDireto(profile, visiblePopiIds, scope),
  });
  const visibleSet = new Set(visiblePopiIds);
  const snap = resultado.dados;
  const extractions: Record<string, PopiIntelligenceDoc> = {};
  for (const [id, ext] of Object.entries(snap.extractions || {})) {
    if (visibleSet.has(id)) extractions[id] = ext;
  }
  return {
    extractions,
    crossRelations: (snap.crossRelations || []).filter((r) => r.source_popi_ids?.every((id) => visibleSet.has(id))),
    validations: Object.fromEntries(
      Object.entries(snap.validations || {}).filter(([, v]) => v.source_popi_ids?.every((id) => visibleSet.has(id)))
    ),
    diagnostics: (snap.diagnostics || []).filter((d) => d.source_popi_ids?.every((id) => visibleSet.has(id))),
    runs: (snap.runs || []).filter((r) => r.popi_ids?.every((id) => visibleSet.has(id))),
  };
}

export async function savePopiIntelligenceToFirestore(
  docData: PopiIntelligenceDoc
): Promise<void> {
  const clean = stripUndefinedDeep(docData);

  if (!topLevelCollectionsBlocked) {
    try {
      const gravar = async (comBump: boolean) => {
        const lote = writeBatch(db);
        lote.set(doc(db, "popi_intelligence", clean.popi_id), clean);
        if (comBump) anexarBumpNoBatch(lote, clean.organizacao_id, ["intelligence_versao"]);
        await lote.commit();
      };
      await executarEscritaComBump({
        orgId: clean.organizacao_id,
        campos: ["intelligence_versao"],
        comBump: () => gravar(true),
        semBump: () => gravar(false),
      });
      return;
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        topLevelCollectionsBlocked = true;
      } else {
        console.warn("Aviso ao salvar popi_intelligence no Firestore:", err);
      }
    }
  }

  try {
    const { embedding: _emb, ...compact } = clean;
    const gravarFallback = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.set(
        doc(db, "popis", clean.popi_id, "classifications", FALLBACK_CLASSIFICATION_DOC_ID),
        compact
      );
      if (comBump) anexarBumpNoBatch(lote, clean.organizacao_id, ["intelligence_versao"]);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: clean.organizacao_id,
      campos: ["intelligence_versao"],
      comBump: () => gravarFallback(true),
      semBump: () => gravarFallback(false),
    });
  } catch (err) {
    console.warn("Aviso ao salvar fallback kg_extraction no Firestore:", err);
  }
}

/**
 * Grava os diagnósticos. As relações entre procedimentos vão para o catálogo
 * (`organizacoes/{org}/relacao`, ver `firebaseRelacoes.ts`) e as equivalências entre nomes
 * viraram sinônimos das entidades do catálogo; nada disso é gravado aqui.
 */
export async function saveTransversalKnowledgeToFirestore(params: {
  diagnostics: KgDiagnosticDoc[];
  /** Quando informado, documentos de outra organização são recusados. */
  organizacaoId?: string | null;
}): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  if (params.organizacaoId) {
    const orgId = params.organizacaoId;
    const foreign = params.diagnostics.filter((d) => !belongsToOrganizacao(d.organizacao_id, orgId));
    if (foreign.length > 0) {
      console.warn(
        `POP Intelligence: ${foreign.length} documento(s) de outra organização recusado(s).`
      );
      params = {
        ...params,
        diagnostics: params.diagnostics.filter((d) => belongsToOrganizacao(d.organizacao_id, orgId)),
      };
    }
  }

  try {
    let batch = writeBatch(db);
    let ops = 0;

    const flushIfNeeded = async () => {
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    };

    for (const diag of params.diagnostics) {
      batch.set(doc(db, "kg_diagnostics", diag.id), stripUndefinedDeep(diag));
      ops++;
      await flushIfNeeded();
    }

    if (ops > 0) {
      await batch.commit();
    }
    const orgBump =
      params.organizacaoId ||
      params.diagnostics.find((d) => d.organizacao_id)?.organizacao_id ||
      null;
    if (params.diagnostics.length > 0) {
      await bumpVersoesOrganizacao(orgBump, ["intelligence_versao"]);
    }
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    } else {
      console.warn("Aviso ao salvar conhecimento transversal no Firestore:", err);
    }
  }
}

export async function saveValidationToFirestore(
  validation: KgValidationDoc
): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.set(doc(db, "kg_validations", validation.id), stripUndefinedDeep(validation));
      if (comBump) anexarBumpNoBatch(lote, validation.organizacao_id, ["intelligence_versao"]);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: validation.organizacao_id,
      campos: ["intelligence_versao"],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    } else {
      console.warn("Aviso ao salvar validação no Firestore:", err);
    }
  }
}

export async function deleteValidationFromFirestore(
  validationId: string,
  organizacaoId?: string | null
): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.delete(doc(db, "kg_validations", validationId));
      if (comBump) anexarBumpNoBatch(lote, organizacaoId, ["intelligence_versao"]);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: organizacaoId,
      campos: ["intelligence_versao"],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn("Aviso ao remover validação do Firestore:", err);
    }
  }
}

export async function saveKgRunToFirestore(run: KgRunDoc): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.set(doc(db, "kg_runs", run.id), stripUndefinedDeep(run));
      if (comBump) anexarBumpNoBatch(lote, run.organizacao_id, ["intelligence_versao"]);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: run.organizacao_id,
      campos: ["intelligence_versao"],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    }
  }
}

export async function deletePopiIntelligenceFromFirestore(
  popiId: string,
  organizacaoId?: string | null
): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.delete(doc(db, "popi_intelligence", popiId));
      if (comBump) anexarBumpNoBatch(lote, organizacaoId, ["intelligence_versao"]);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: organizacaoId,
      campos: ["intelligence_versao"],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
  } catch {
    // Best-effort cleanup
  }
}

/** Remove diagnósticos substituídos por uma nova geração (as validações humanas são preservadas). */
export async function deleteDiagnosticsFromFirestore(
  diagnosticIds: string[],
  organizacaoId?: string | null
): Promise<void> {
  if (topLevelCollectionsBlocked || diagnosticIds.length === 0) return;
  try {
    for (let i = 0; i < diagnosticIds.length; i += 400) {
      const batch = writeBatch(db);
      for (const id of diagnosticIds.slice(i, i + 400)) {
        batch.delete(doc(db, "kg_diagnostics", id));
      }
      await batch.commit();
    }
    await bumpVersoesOrganizacao(organizacaoId, ["intelligence_versao"]);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    } else {
      console.warn("Aviso ao remover diagnósticos substituídos do Firestore:", err);
    }
  }
}
