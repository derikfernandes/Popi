import { db } from './firebase';
import { 
  collection, collectionGroup, doc, getDocs, setDoc, deleteDoc, getDoc, writeBatch,
  query, where, updateDoc
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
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
} from './types';
import { handleFirestoreError, OperationType } from './firebaseErrors';
import {
  gerarSequenciaDeCriacao,
  reservarSequencia,
  type PedidoDeSequencia,
} from './firebaseNumeracao';
import { belongsToOrganizacao } from './utils/orgIsolation';
import { novaNumeracao } from './utils/sequentialNumber';
import { DEFAULT_PROMPTS } from './constants/defaultPrompts';
import { listPopisForOrg, listSecretariasForOrg, type OrgQueryOptions } from './orgQueries';
import {
  anexarBumpNoBatch,
  bumpVersoesOrganizacao,
  executarEscritaComBump,
  invalidarVersoesMemoria,
  lerVersoesOrganizacao,
} from './firebaseMeta';
import { gravarPromptsVersaoLocal } from './utils/promptsCache';
import { versaoNaoConfiavel } from './utils/versoesCacheEstado';
import { limparVersoesNaoConfiaveis } from './utils/versoesCacheEstado';

const PROMPT_METADATA_KEYS = new Set(['updated_at', 'updated_by']);

export function buildDefaultPromptsMap(): Record<string, string> {
  const initial: Record<string, string> = {};
  DEFAULT_PROMPTS.forEach((p) => {
    initial[p.id] = p.defaultTemplate;
  });
  return initial;
}

const POPI_SUBCOLLECTIONS = ['inputs', 'documents', 'classifications', 'versions'] as const;

/** Apaga todos os docs de uma subcoleção (Firestore não remove subcoleções ao deletar o pai). */
async function deleteSubcollection(popiId: string, subName: string): Promise<void> {
  const snap = await getDocs(collection(db, 'popis', popiId, subName));
  if (snap.empty) return;

  // Batches max ~500 ops; POPIs costumam ter poucos docs por subcoleção.
  let batch = writeBatch(db);
  let ops = 0;
  for (const d of snap.docs) {
    batch.delete(d.ref);
    ops++;
    if (ops >= 450) {
      await batch.commit();
      batch = writeBatch(db);
      ops = 0;
    }
  }
  if (ops > 0) await batch.commit();
}

// --- ORGANIZAÇÕES ---
export async function saveOrganizacaoToFirestore(org: Organizacao): Promise<void> {
  const path = `organizacoes/${org.id}`;
  try {
    await setDoc(doc(db, 'organizacoes', org.id), org);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function loadOrganizacaoFromFirestore(orgId: string): Promise<Organizacao | null> {
  const path = `organizacoes/${orgId}`;
  try {
    const snap = await getDoc(doc(db, 'organizacoes', orgId));
    return snap.exists() ? (snap.data() as Organizacao) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

export async function loadAllOrganizacoesFromFirestore(): Promise<Organizacao[]> {
  const path = 'organizacoes';
  try {
    const snap = await getDocs(collection(db, 'organizacoes'));
    return snap.docs
      .map((d) => d.data() as Organizacao)
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

export async function saveMembroOrganizacaoToFirestore(
  membro: MembroOrganizacao
): Promise<void> {
  const path = `organizacoes/${membro.organizacao_id}/membros/${membro.uid}`;
  try {
    await setDoc(
      doc(db, 'organizacoes', membro.organizacao_id, 'membros', membro.uid),
      membro
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function loadMembroOrganizacaoFromFirestore(
  orgId: string,
  uid: string
): Promise<MembroOrganizacao | null> {
  const path = `organizacoes/${orgId}/membros/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'organizacoes', orgId, 'membros', uid));
    return snap.exists() ? (snap.data() as MembroOrganizacao) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

export async function loadMembrosOrganizacaoFromFirestore(
  orgId: string
): Promise<MembroOrganizacao[]> {
  const path = `organizacoes/${orgId}/membros`;
  try {
    const snap = await getDocs(collection(db, 'organizacoes', orgId, 'membros'));
    return snap.docs
      .map((d) => d.data() as MembroOrganizacao)
      .sort((a, b) => a.display_name.localeCompare(b.display_name, 'pt-BR'));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

/** Descobre vínculos do usuário via collection group `membros`. */
export async function loadMembershipsForUser(
  uid: string
): Promise<MembroOrganizacao[]> {
  const path = 'membros (collectionGroup)';
  try {
    const q = query(collectionGroup(db, 'membros'), where('uid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as MembroOrganizacao);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

export async function updateUltimaOrganizacaoId(
  uid: string,
  organizacaoId: string | null
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ultima_organizacao_id: organizacaoId,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

// --- SECRETARIAS ---
export async function saveSecretariaToFirestore(sec: Secretaria): Promise<void> {
  const path = `secretarias/${sec.id}`;
  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.set(doc(db, 'secretarias', sec.id), sec);
      if (comBump) anexarBumpNoBatch(lote, sec.organizacao_id, ['secretarias_versao']);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: sec.organizacao_id,
      campos: ['secretarias_versao'],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Lista secretarias de uma organização. Com `includeLegacy` (admin global na
 * organização inicial) também traz as antigas, sem `organizacao_id`.
 */
export async function loadSecretariasFromFirestore(
  organizacaoId: string,
  options: OrgQueryOptions = {}
): Promise<Secretaria[]> {
  const path = `secretarias?organizacao_id=${organizacaoId}`;
  if (!organizacaoId) return [];
  try {
    return await listSecretariasForOrg(db, organizacaoId, options);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

// --- POPI MASTER ---
/** Próximo número da secretaria no ano, para um POPI novo. */
export function gerarSequenciaPopi(pedido: PedidoDeSequencia): Promise<number> {
  return gerarSequenciaDeCriacao(db, pedido);
}

export async function savePOPIToFirestore(popi: POPI): Promise<void> {
  const path = `popis/${popi.id}`;
  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.set(doc(db, 'popis', popi.id), popi);
      if (comBump) anexarBumpNoBatch(lote, popi.organizacao_id, ['popis_versao', 'intelligence_versao']);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: popi.organizacao_id,
      campos: ['popis_versao', 'intelligence_versao'],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Admin: `secretariaIds === 'all'` + organizacaoId.
 * Usuário: filtra por secretaria_ids (lotes de 10, com alternativa sem índice composto).
 * Com `includeLegacy` (admin global na organização inicial) inclui POPIs antigos
 * sem `organizacao_id`. Sempre exige `organizacaoId`.
 */
export async function loadPOPIsFromFirestore(
  secretariaIds: string[] | 'all',
  organizacaoId: string,
  options: OrgQueryOptions = {}
): Promise<POPI[]> {
  const path = `popis?organizacao_id=${organizacaoId}`;
  if (!organizacaoId) return [];
  try {
    return await listPopisForOrg(db, secretariaIds, organizacaoId, options);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

export async function loadPOPIByIdFromFirestore(
  popiId: string
): Promise<POPI | null> {
  const path = `popis/${popiId}`;
  try {
    const snap = await getDoc(doc(db, 'popis', popiId));
    return snap.exists() ? (snap.data() as POPI) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

/**
 * Move um POPI para outra organização (só admin global nas rules).
 * Atualiza secretaria + organizacao_id e, se existir, `popi_intelligence`.
 * O POPI recebe um número novo na secretaria de destino, no mesmo ano.
 * Documentos kg_* antigos ficam órfãos da org origem — próxima análise regenera.
 */
export async function movePopiToOrganizacao(params: {
  popiId: string;
  targetOrganizacaoId: string;
  targetSecretaria: Pick<Secretaria, 'id' | 'name' | 'organizacao_id'>;
  updatedBy: string;
}): Promise<POPI> {
  const { popiId, targetOrganizacaoId, targetSecretaria, updatedBy } = params;
  if (targetSecretaria.organizacao_id !== targetOrganizacaoId) {
    throw new Error(
      'A secretaria de destino não pertence à organização escolhida.'
    );
  }

  const path = `popis/${popiId}`;
  const existing = await loadPOPIByIdFromFirestore(popiId);
  if (!existing) {
    throw new Error('POPI não encontrado.');
  }

  const numeracao = belongsToOrganizacao(existing.organizacao_id, targetOrganizacaoId)
    ? {}
    : novaNumeracao(
        targetSecretaria.name,
        await reservarSequencia(db, {
          organizacaoId: targetOrganizacaoId,
          secretariaId: targetSecretaria.id,
          ano: existing.year,
        }),
        existing.year
      );

  const updated: POPI = {
    ...existing,
    ...numeracao,
    organizacao_id: targetOrganizacaoId,
    secretaria_id: targetSecretaria.id,
    secretaria_name: targetSecretaria.name,
    updated_by: updatedBy,
    updated_at: new Date().toISOString(),
  };

  try {
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.set(doc(db, 'popis', popiId), updated);
      if (comBump) {
        anexarBumpNoBatch(lote, existing.organizacao_id, ['popis_versao', 'intelligence_versao']);
        if (targetOrganizacaoId !== existing.organizacao_id) {
          anexarBumpNoBatch(lote, targetOrganizacaoId, ['popis_versao', 'intelligence_versao']);
        }
      }
      await lote.commit();
    };
    // Duas organizações no mesmo batch: se o bump de uma falhar, o fallback grava só o POPI.
    try {
      await gravar(true);
      limparVersoesNaoConfiaveis(existing.organizacao_id, ['popis_versao', 'intelligence_versao']);
      limparVersoesNaoConfiaveis(targetOrganizacaoId, ['popis_versao', 'intelligence_versao']);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code !== 'permission-denied') throw err;
      await gravar(false);
      await bumpVersoesOrganizacao(existing.organizacao_id, ['popis_versao', 'intelligence_versao']);
      if (targetOrganizacaoId !== existing.organizacao_id) {
        await bumpVersoesOrganizacao(targetOrganizacaoId, ['popis_versao', 'intelligence_versao']);
      }
    }

    const intelRef = doc(db, 'popi_intelligence', popiId);
    const intelSnap = await getDoc(intelRef);
    if (intelSnap.exists()) {
      await updateDoc(intelRef, {
        organizacao_id: targetOrganizacaoId,
        secretaria_id: targetSecretaria.id,
        report_number: updated.report_number,
      });
    }

    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function deletePOPIFromFirestore(popiId: string): Promise<void> {
  const path = `popis/${popiId}`;
  try {
    const master = await getDoc(doc(db, 'popis', popiId));
    const orgId = master.exists()
      ? ((master.data() as POPI).organizacao_id || null)
      : null;
    // Remove nested data first — otherwise o console ainda mostra o ID (documento órfão).
    for (const sub of POPI_SUBCOLLECTIONS) {
      await deleteSubcollection(popiId, sub);
    }
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.delete(doc(db, 'popis', popiId));
      lote.delete(doc(db, 'popi_intelligence', popiId));
      if (comBump) anexarBumpNoBatch(lote, orgId, ['popis_versao', 'intelligence_versao']);
      await lote.commit();
    };
    try {
      await executarEscritaComBump({
        orgId,
        campos: ['popis_versao', 'intelligence_versao'],
        comBump: () => gravar(true),
        semBump: () => gravar(false),
      });
    } catch {
      // A extração pode não existir ou a coleção ainda não estar liberada: apaga o POPI e sobe a versão depois.
      await deleteDoc(doc(db, 'popis', popiId));
      try {
        await deleteDoc(doc(db, 'popi_intelligence', popiId));
      } catch {
        // Ignora caso a coleção ainda não exista ou não haja extração
      }
      await bumpVersoesOrganizacao(orgId, ['popis_versao', 'intelligence_versao']);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Remove árvores órfãs: IDs que ainda aparecem no console porque restaram
 * subcoleções após o pai ter sido apagado (comum no delete antigo).
 */
export async function purgeOrphanPopiTreesFromFirestore(): Promise<number> {
  const orphanIds = new Set<string>();

  try {
    for (const sub of POPI_SUBCOLLECTIONS) {
      const snap = await getDocs(collectionGroup(db, sub));
      for (const d of snap.docs) {
        // path: popis/{popiId}/{sub}/{docId}
        const popiRef = d.ref.parent.parent;
        if (!popiRef || popiRef.parent.id !== 'popis') continue;
        orphanIds.add(popiRef.id);
      }
    }

    // Só limpa se o documento mestre realmente não existe.
    let purged = 0;
    for (const popiId of orphanIds) {
      const master = await getDoc(doc(db, 'popis', popiId));
      if (master.exists()) continue;
      for (const sub of POPI_SUBCOLLECTIONS) {
        await deleteSubcollection(popiId, sub);
      }
      purged++;
    }
    if (purged > 0) {
      console.log(`Firestore: removidos ${purged} POPI(s) órfão(s).`);
    }
    return purged;
  } catch (error) {
    // Limpeza é best-effort; não deve acionar o banner vermelho da UI
    console.warn('Firestore orphan purge skipped:', error);
    return 0;
  }
}

// --- POPI INPUTS ---
export async function savePOPIInputToFirestore(popiId: string, input: POPIInput): Promise<void> {
  const path = `popis/${popiId}/inputs/current`;
  try {
    await setDoc(doc(db, 'popis', popiId, 'inputs', 'current'), input);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadPOPIInputFromFirestore(popiId: string): Promise<POPIInput | null> {
  const path = `popis/${popiId}/inputs/current`;
  try {
    const docSnap = await getDoc(doc(db, 'popis', popiId, 'inputs', 'current'));
    return docSnap.exists() ? (docSnap.data() as POPIInput) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

// --- POPI DOCUMENTS ---
export async function savePOPIDocumentToFirestore(popiId: string, docData: POPIDocument): Promise<void> {
  const path = `popis/${popiId}/documents/current`;
  try {
    await setDoc(doc(db, 'popis', popiId, 'documents', 'current'), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadPOPIDocumentFromFirestore(popiId: string): Promise<POPIDocument | null> {
  const path = `popis/${popiId}/documents/current`;
  try {
    const docSnap = await getDoc(doc(db, 'popis', popiId, 'documents', 'current'));
    return docSnap.exists() ? (docSnap.data() as POPIDocument) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

// --- POPI CLASSIFICATIONS ---
export async function savePOPIClassificationToFirestore(popiId: string, classification: POPIClassification): Promise<void> {
  const path = `popis/${popiId}/classifications/current`;
  try {
    await setDoc(doc(db, 'popis', popiId, 'classifications', 'current'), classification);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadPOPIClassificationFromFirestore(popiId: string): Promise<POPIClassification | null> {
  const path = `popis/${popiId}/classifications/current`;
  try {
    const docSnap = await getDoc(doc(db, 'popis', popiId, 'classifications', 'current'));
    return docSnap.exists() ? (docSnap.data() as POPIClassification) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

// --- POPI HISTORICAL VERSIONS ---
export async function savePOPIVersionToFirestore(popiId: string, version: POPIVersion): Promise<void> {
  const path = `popis/${popiId}/versions/${version.id}`;
  try {
    await setDoc(doc(db, 'popis', popiId, 'versions', version.id), version);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadPOPIVersionsFromFirestore(popiId: string): Promise<POPIVersion[]> {
  const path = `popis/${popiId}/versions`;
  try {
    const querySnapshot = await getDocs(collection(db, 'popis', popiId, 'versions'));
    const list: POPIVersion[] = [];
    querySnapshot.forEach((docSnap) => {
      list.push(docSnap.data() as POPIVersion);
    });
    return list.sort((a, b) => a.version_number - b.version_number);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

function sanitizePhotoUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Evita rejeição das rules (limite de tamanho da string)
  return url.length > 4000 ? url.slice(0, 4000) : url;
}

// --- USER PROFILES / ACCESS CONTROL ---
export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const now = new Date().toISOString();
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);

    if (snap.exists()) {
      const existing = snap.data() as UserProfile;
      const nextEmail = user.email || existing.email;
      const nextName = user.displayName || existing.display_name;
      const nextPhoto = sanitizePhotoUrl(user.photoURL ?? existing.photo_url);
      if (
        nextEmail !== existing.email ||
        nextName !== existing.display_name ||
        nextPhoto !== existing.photo_url
      ) {
        try {
          await updateDoc(ref, {
            email: nextEmail,
            display_name: nextName,
            photo_url: nextPhoto,
            updated_at: now,
          });
          return {
            ...existing,
            email: nextEmail,
            display_name: nextName,
            photo_url: nextPhoto,
            updated_at: now,
          };
        } catch {
          // Metadados cosméticos — não bloquear o login
          return existing;
        }
      }
      return existing;
    }

    const bootstrapRef = doc(db, 'settings', 'bootstrap');
    const bootstrapSnap = await getDoc(bootstrapRef);
    const bootstrapData = bootstrapSnap.exists() ? bootstrapSnap.data() : null;
    // Sem bootstrap = primeiro admin; OU bootstrap aponta para este UID (perfil foi apagado)
    const isBootstrapAdmin =
      !bootstrapSnap.exists() || bootstrapData?.initialized_by === user.uid;

    const profile: UserProfile = {
      uid: user.uid,
      email: user.email || '',
      display_name: user.displayName || user.email || 'Usuário',
      photo_url: sanitizePhotoUrl(user.photoURL),
      role: isBootstrapAdmin ? 'admin' : 'usuario',
      secretaria_ids: [],
      active: isBootstrapAdmin,
      created_at: now,
      updated_at: now,
    };

    await setDoc(ref, profile);

    if (!bootstrapSnap.exists()) {
      await setDoc(bootstrapRef, {
        initialized_by: user.uid,
        initialized_at: now,
      });
    }

    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function loadAllUserProfiles(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs
      .map((d) => d.data() as UserProfile)
      .sort((a, b) => a.display_name.localeCompare(b.display_name, 'pt-BR'));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return [];
  }
}

export async function updateUserProfileAccess(
  uid: string,
  patch: Pick<UserProfile, 'role' | 'secretaria_ids' | 'active'>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      role: patch.role,
      secretaria_ids: patch.secretaria_ids,
      active: patch.active,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function setUserGlobalRole(
  uid: string,
  role: 'admin' | 'usuario'
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      role,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

// --- GLOBAL PROMPTS (admin define; todos os usuários consomem) ---
export async function saveGlobalPromptsToFirestore(
  prompts: Record<string, string>,
  updatedBy?: string,
  organizacaoId?: string | null
): Promise<void> {
  const path = 'settings/prompts';
  const payload = {
    ...prompts,
    updated_at: new Date().toISOString(),
    ...(updatedBy ? { updated_by: updatedBy } : {}),
  };
  try {
    const gravar = async (comBump: boolean) => {
      if (!comBump || !organizacaoId) {
        await setDoc(doc(db, 'settings', 'prompts'), payload);
        return;
      }
      const lote = writeBatch(db);
      lote.set(doc(db, 'settings', 'prompts'), payload);
      anexarBumpNoBatch(lote, organizacaoId, ['prompts_versao']);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: organizacaoId,
      campos: ['prompts_versao'],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
    // Só a organização ativa sobe prompts_versao. As outras não são lidas nem gravadas:
    // na próxima carga elas leem settings/prompts, porque a versão delas não mudou.
    if (organizacaoId) {
      if (!versaoNaoConfiavel(organizacaoId, 'prompts_versao')) {
        invalidarVersoesMemoria(organizacaoId);
        const leitura = await lerVersoesOrganizacao(organizacaoId);
        if (leitura.status === 'ok') {
          gravarPromptsVersaoLocal(organizacaoId, leitura.versoes.prompts_versao);
        }
      } else {
        gravarPromptsVersaoLocal(organizacaoId, null);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface PromptsGlobaisDoc {
  prompts: Record<string, string>;
  updated_at: string | null;
}

export async function loadGlobalPromptsDocFromFirestore(): Promise<PromptsGlobaisDoc | null> {
  const path = 'settings/prompts';
  try {
    const docSnap = await getDoc(doc(db, 'settings', 'prompts'));
    if (!docSnap.exists()) return null;

    const data = docSnap.data();
    const prompts: Record<string, string> = {};
    for (const [key, value] of Object.entries(data)) {
      if (!PROMPT_METADATA_KEYS.has(key) && typeof value === 'string') {
        prompts[key] = value;
      }
    }
    if (Object.keys(prompts).length === 0) return null;
    return {
      prompts,
      updated_at: typeof data.updated_at === 'string' ? data.updated_at : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    // Propaga para o caller não confundir falha de rede com "documento vazio"
    // (senão admin pode re-semear defaults e apagar prompts válidos).
    throw error;
  }
}

export async function loadGlobalPromptsFromFirestore(): Promise<Record<string, string> | null> {
  const docPrompts = await loadGlobalPromptsDocFromFirestore();
  return docPrompts?.prompts ?? null;
}

/** Legado: prompts por usuário (migração única para settings/prompts). */
export async function loadLegacyUserPromptsFromFirestore(userId: string): Promise<Record<string, string> | null> {
  const path = `users/${userId}/prompts/current`;
  try {
    const docSnap = await getDoc(doc(db, 'users', userId, 'prompts', 'current'));
    return docSnap.exists() ? (docSnap.data() as Record<string, string>) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
    return null;
  }
}

