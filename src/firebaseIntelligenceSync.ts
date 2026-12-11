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
import { isGlobalAdmin, isActiveUser, isOrgAdmin } from "./permissions";
import type { MembroOrganizacao, UserProfile } from "./types";
import type {
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  KgEntityResolutionDoc,
  KgRunDoc,
  KgValidationDoc,
  PopiIntelligenceDoc,
} from "./types/intelligence";
import { buildAllowedScopeKeys } from "./utils/entityNormalization";
import { intelligenceLocalCacheKey } from "./utils/orgStorage";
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
  resolutions: KgEntityResolutionDoc[];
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
    resolutions: [],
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
      resolutions: Array.isArray(parsed.resolutions) ? parsed.resolutions : [],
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
    const q = query(
      collection(db, collectionName),
      where("organizacao_id", "==", organizacaoId)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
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
export async function loadIntelligenceStateFromFirestore(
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
      resolutions: snap.resolutions.filter(
        (r) =>
          sameOrg(r.organizacao_id) &&
          r.source_popi_ids?.every((id) => visibleSet.has(id))
      ),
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
        const q = query(
          collection(db, "popi_intelligence"),
          where("organizacao_id", "==", organizacaoId)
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

      const [resolutions, crossRelations, validationList, diagnostics, runs] =
        await Promise.all([
          queryByOrgAndScopeKeys<KgEntityResolutionDoc>(
            "kg_entity_resolutions",
            profile,
            scope
          ),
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
        resolutions: resolutions.filter(
          (r) =>
            belongsToOrganizacao(r.organizacao_id, organizacaoId) &&
            r.source_popi_ids?.every((id) => visibleSet.has(id)) &&
            singleOrgSources(r.source_popi_ids)
        ),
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

export async function savePopiIntelligenceToFirestore(
  docData: PopiIntelligenceDoc
): Promise<void> {
  const clean = stripUndefinedDeep(docData);

  if (!topLevelCollectionsBlocked) {
    try {
      await setDoc(doc(db, "popi_intelligence", clean.popi_id), clean);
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
    await setDoc(
      doc(db, "popis", clean.popi_id, "classifications", FALLBACK_CLASSIFICATION_DOC_ID),
      compact
    );
  } catch (err) {
    console.warn("Aviso ao salvar fallback kg_extraction no Firestore:", err);
  }
}

export async function saveTransversalKnowledgeToFirestore(params: {
  resolutions: KgEntityResolutionDoc[];
  crossRelations: KgCrossRelationDoc[];
  diagnostics: KgDiagnosticDoc[];
  /** Quando informado, documentos de outra organização são recusados. */
  organizacaoId?: string | null;
}): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  if (params.organizacaoId) {
    const orgId = params.organizacaoId;
    const foreign = [
      ...params.resolutions,
      ...params.crossRelations,
      ...params.diagnostics,
    ].filter((d) => !belongsToOrganizacao(d.organizacao_id, orgId));
    if (foreign.length > 0) {
      console.warn(
        `POP Intelligence: ${foreign.length} documento(s) de outra organização recusado(s).`
      );
      params = {
        ...params,
        resolutions: params.resolutions.filter((d) => belongsToOrganizacao(d.organizacao_id, orgId)),
        crossRelations: params.crossRelations.filter((d) => belongsToOrganizacao(d.organizacao_id, orgId)),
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

    for (const r of params.resolutions) {
      batch.set(doc(db, "kg_entity_resolutions", r.id), stripUndefinedDeep(r));
      ops++;
      await flushIfNeeded();
    }
    for (const rel of params.crossRelations) {
      batch.set(doc(db, "kg_cross_relations", rel.id), stripUndefinedDeep(rel));
      ops++;
      await flushIfNeeded();
    }
    for (const diag of params.diagnostics) {
      batch.set(doc(db, "kg_diagnostics", diag.id), stripUndefinedDeep(diag));
      ops++;
      await flushIfNeeded();
    }

    if (ops > 0) {
      await batch.commit();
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
    await setDoc(doc(db, "kg_validations", validation.id), stripUndefinedDeep(validation));
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    } else {
      console.warn("Aviso ao salvar validação no Firestore:", err);
    }
  }
}

export async function deleteValidationFromFirestore(
  validationId: string
): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    await deleteDoc(doc(db, "kg_validations", validationId));
  } catch (err) {
    if (!isPermissionDeniedError(err)) {
      console.warn("Aviso ao remover validação do Firestore:", err);
    }
  }
}

export async function saveKgRunToFirestore(run: KgRunDoc): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    await setDoc(doc(db, "kg_runs", run.id), stripUndefinedDeep(run));
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    }
  }
}

export async function deletePopiIntelligenceFromFirestore(popiId: string): Promise<void> {
  if (topLevelCollectionsBlocked) return;
  try {
    await deleteDoc(doc(db, "popi_intelligence", popiId));
  } catch {
    // Best-effort cleanup
  }
}

/** Remove diagnósticos substituídos por uma nova geração (as validações humanas são preservadas). */
export async function deleteDiagnosticsFromFirestore(diagnosticIds: string[]): Promise<void> {
  if (topLevelCollectionsBlocked || diagnosticIds.length === 0) return;
  try {
    for (let i = 0; i < diagnosticIds.length; i += 400) {
      const batch = writeBatch(db);
      for (const id of diagnosticIds.slice(i, i + 400)) {
        batch.delete(doc(db, "kg_diagnostics", id));
      }
      await batch.commit();
    }
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      topLevelCollectionsBlocked = true;
    } else {
      console.warn("Aviso ao remover diagnósticos substituídos do Firestore:", err);
    }
  }
}
