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
import { isAdminProfile, isActiveUser } from "./permissions";
import type { UserProfile } from "./types";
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

export function readLocalIntelligenceCache(
  uid: string | undefined,
  organizacaoId?: string | null
): LocalIntelligenceSnapshot {
  if (!uid) return emptySnapshot();
  try {
    const scopedKey = intelligenceLocalCacheKey(uid, organizacaoId);
    const raw =
      localStorage.getItem(scopedKey) ||
      // Fallback legado até o PR de contexto gravar só chaves por organização
      localStorage.getItem(`${LOCAL_CACHE_PREFIX_LEGACY}${uid}`);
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
    // Evita gravar vetores grandes de embedding no localStorage para poupar quota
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

async function queryByScopeKeys<T extends { id?: string }>(
  collectionName: string,
  profile: UserProfile
): Promise<T[]> {
  if (isAdminProfile(profile)) {
    const snap = await getDocs(collection(db, collectionName));
    return snap.docs.map((d) => d.data() as T);
  }

  const allowedKeys = buildAllowedScopeKeys(profile.secretaria_ids);
  if (allowedKeys.length === 0) return [];

  const results: T[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < allowedKeys.length; i += 10) {
    const chunk = allowedKeys.slice(i, i + 10);
    const q = query(collection(db, collectionName), where("scope_key", "in", chunk));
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
  popiIds: string[]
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
            if (data && data.popi_id === popiId && Array.isArray(data.entities)) {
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
 * Carrega toda a base de conhecimento visível ao usuário autenticado a partir do Firestore,
 * respeitando `secretaria_ids` / `scope_key` e operando fallback compatível se necessário.
 */
export async function loadIntelligenceStateFromFirestore(
  profile: UserProfile | null,
  visiblePopiIds: string[]
): Promise<LocalIntelligenceSnapshot> {
  if (!profile || !isActiveUser(profile)) {
    return emptySnapshot();
  }

  const visibleSet = new Set(visiblePopiIds);
  const localFallback = readLocalIntelligenceCache(profile.uid);

  const filterLocalToVisible = (snap: LocalIntelligenceSnapshot): LocalIntelligenceSnapshot => {
    const filteredExtractions: Record<string, PopiIntelligenceDoc> = {};
    for (const [pid, ext] of Object.entries(snap.extractions)) {
      if (visibleSet.has(pid)) filteredExtractions[pid] = ext;
    }
    const filteredValidations: Record<string, KgValidationDoc> = {};
    for (const [vid, val] of Object.entries(snap.validations)) {
      if (val.source_popi_ids?.every((id) => visibleSet.has(id))) {
        filteredValidations[vid] = val;
      }
    }
    return {
      extractions: filteredExtractions,
      resolutions: snap.resolutions.filter((r) =>
        r.source_popi_ids?.every((id) => visibleSet.has(id))
      ),
      crossRelations: snap.crossRelations.filter((r) =>
        r.source_popi_ids?.every((id) => visibleSet.has(id))
      ),
      validations: filteredValidations,
      diagnostics: snap.diagnostics.filter((d) =>
        d.source_popi_ids?.every((id) => visibleSet.has(id))
      ),
      runs: snap.runs.filter((r) => r.popi_ids?.every((id) => visibleSet.has(id))),
    };
  };

  if (visiblePopiIds.length === 0) {
    return emptySnapshot();
  }

  // 1. Tenta carregar coleções dedicadas de topo
  if (!topLevelCollectionsBlocked) {
    try {
      const extractionsMap: Record<string, PopiIntelligenceDoc> = {};

      if (isAdminProfile(profile)) {
        const snap = await getDocs(collection(db, "popi_intelligence"));
        snap.forEach((d) => {
          const data = d.data() as PopiIntelligenceDoc;
          if (data?.popi_id && visibleSet.has(data.popi_id)) {
            extractionsMap[data.popi_id] = data;
          }
        });
      } else if (profile.secretaria_ids.length > 0) {
        for (let i = 0; i < profile.secretaria_ids.length; i += 10) {
          const chunk = profile.secretaria_ids.slice(i, i + 10);
          const q = query(
            collection(db, "popi_intelligence"),
            where("secretaria_id", "in", chunk)
          );
          const snap = await getDocs(q);
          snap.forEach((d) => {
            const data = d.data() as PopiIntelligenceDoc;
            if (data?.popi_id && visibleSet.has(data.popi_id)) {
              extractionsMap[data.popi_id] = data;
            }
          });
        }
      }

      const [resolutions, crossRelations, validationList, diagnostics, runs] =
        await Promise.all([
          queryByScopeKeys<KgEntityResolutionDoc>("kg_entity_resolutions", profile),
          queryByScopeKeys<KgCrossRelationDoc>("kg_cross_relations", profile),
          queryByScopeKeys<KgValidationDoc>("kg_validations", profile),
          queryByScopeKeys<KgDiagnosticDoc>("kg_diagnostics", profile),
          queryByScopeKeys<KgRunDoc>("kg_runs", profile),
        ]);

      const validations: Record<string, KgValidationDoc> = {};
      for (const v of validationList) {
        if (v?.target_id && v.source_popi_ids?.every((id) => visibleSet.has(id))) {
          validations[v.target_id] = v;
        }
      }

      const snapshot: LocalIntelligenceSnapshot = {
        extractions: extractionsMap,
        resolutions: resolutions.filter((r) =>
          r.source_popi_ids?.every((id) => visibleSet.has(id))
        ),
        crossRelations: crossRelations.filter((r) =>
          r.source_popi_ids?.every((id) => visibleSet.has(id))
        ),
        validations,
        diagnostics: diagnostics.filter((d) =>
          d.source_popi_ids?.every((id) => visibleSet.has(id))
        ),
        runs: runs
          .filter((r) => r.popi_ids?.every((id) => visibleSet.has(id)))
          .sort((a, b) => b.started_at.localeCompare(a.started_at)),
      };

      writeLocalIntelligenceCache(profile.uid, snapshot);
      return snapshot;
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        topLevelCollectionsBlocked = true;
      } else {
        console.warn("Falha ao ler coleções POP Intelligence do Firestore, usando cache local:", err);
        return filterLocalToVisible(localFallback);
      }
    }
  }

  // 2. Fallback transparente (antes do deploy das novas rules no Firebase Console)
  const cloudFallbackExtractions = await loadFallbackExtractionsForPopis(visiblePopiIds);
  const merged = filterLocalToVisible({
    ...localFallback,
    extractions: {
      ...localFallback.extractions,
      ...cloudFallbackExtractions,
    },
  });
  writeLocalIntelligenceCache(profile.uid, merged);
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

  // Fallback na subcoleção já autorizada pelas rules de produção (`canAccessPopiDoc`)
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
}): Promise<void> {
  if (topLevelCollectionsBlocked) return;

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
