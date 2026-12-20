import {
  collection,
  getDocs,
  query,
  where,
  type Firestore,
} from "firebase/firestore";
import type { POPI, Secretaria } from "./types";
import { belongsToOrganizacao } from "./utils/orgIsolation";

/**
 * Consultas por organização com degradação segura. Recebem o `Firestore` para
 * poderem ser testadas contra o emulador com as rules reais.
 *
 * Regra de ouro: o resultado SEMPRE é filtrado no cliente por
 * `belongsToOrganizacao`, então uma consulta mais ampla nunca mistura
 * organizações (documento sem `organizacao_id` = Prefeitura de SJC).
 */

export interface OrgQueryOptions {
  /**
   * Admin global na organização inicial: lista a coleção inteira (permitido
   * pelas rules) para incluir documentos antigos sem `organizacao_id`.
   */
  includeLegacy?: boolean;
}

/** Executa as tentativas em ordem; devolve a primeira que não falhar. */
export async function firstSuccessful<T>(
  attempts: Array<() => Promise<T>>,
  onFallback?: (error: unknown) => void
): Promise<T> {
  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
      onFallback?.(error);
    }
  }
  throw lastError;
}

function warnFallback(label: string) {
  return (error: unknown) => {
    console.warn(`Firestore: consulta "${label}" falhou, tentando alternativa mais simples.`, error);
  };
}

/**
 * Lista documentos de uma coleção que pertencem à organização.
 * `includeLegacy`: lista tudo e filtra no cliente; senão, `where organizacao_id ==`.
 * Se a listagem inteira falhar, cai para o filtro por organização.
 */
export async function listOrgDocs<T extends { organizacao_id?: string | null }>(
  db: Firestore,
  collectionName: string,
  orgId: string,
  options: OrgQueryOptions = {}
): Promise<T[]> {
  const filtered = async () => {
    const snap = await getDocs(
      query(collection(db, collectionName), where("organizacao_id", "==", orgId))
    );
    return snap.docs.map((d) => d.data() as T);
  };
  const scanAll = async () => {
    const snap = await getDocs(collection(db, collectionName));
    return snap.docs.map((d) => d.data() as T);
  };

  // Com organizacao_id na organização ativa, a consulta já filtra no servidor
  // e não lê documentos de outras organizações.
  if (!options.includeLegacy) {
    const rows = await filtered();
    return rows.filter((row) => belongsToOrganizacao(row.organizacao_id, orgId));
  }

  // Organização inicial: ainda pode haver legado SEM organizacao_id. A varredura
  // é o único jeito de achá-los; o cliente descarta qualquer outra organização.
  const rows = await firstSuccessful([scanAll, filtered], warnFallback(`${collectionName}:scan`));
  return rows.filter((row) => belongsToOrganizacao(row.organizacao_id, orgId));
}

export async function listSecretariasForOrg(
  db: Firestore,
  orgId: string,
  options: OrgQueryOptions = {}
): Promise<Secretaria[]> {
  if (!orgId) return [];
  return listOrgDocs<Secretaria>(db, "secretarias", orgId, options);
}

/**
 * Admin (global ou da org): `secretariaIds === "all"`.
 * Usuário comum: por secretarias (lotes de 10, limite do `in`). Se a consulta
 * `in` falhar (ex.: índice composto ausente), repete com uma consulta de
 * igualdade por secretaria — aceita pelas rules e atendida pelos índices simples.
 */
export async function listPopisForOrg(
  db: Firestore,
  secretariaIds: string[] | "all",
  orgId: string,
  options: OrgQueryOptions = {}
): Promise<POPI[]> {
  if (!orgId) return [];
  if (secretariaIds === "all") {
    return listOrgDocs<POPI>(db, "popis", orgId, options);
  }
  if (secretariaIds.length === 0) return [];

  const byId = new Map<string, POPI>();
  const collect = (docs: { data: () => unknown }[]) => {
    for (const d of docs) {
      const popi = d.data() as POPI;
      if (popi?.id && belongsToOrganizacao(popi.organizacao_id, orgId)) {
        byId.set(popi.id, popi);
      }
    }
  };

  const uniqueIds = [...new Set(secretariaIds)];
  for (let i = 0; i < uniqueIds.length; i += 10) {
    const chunk = uniqueIds.slice(i, i + 10);
    const withIn = async () => {
      const snap = await getDocs(
        query(
          collection(db, "popis"),
          where("organizacao_id", "==", orgId),
          where("secretaria_id", "in", chunk)
        )
      );
      return snap.docs;
    };
    const perSecretaria = async () => {
      const snaps = await Promise.all(
        chunk.map((secId) =>
          getDocs(
            query(
              collection(db, "popis"),
              where("organizacao_id", "==", orgId),
              where("secretaria_id", "==", secId)
            )
          )
        )
      );
      return snaps.flatMap((s) => s.docs);
    };
    collect(await firstSuccessful([withIn, perSecretaria], warnFallback("popis:in")));
  }
  return [...byId.values()];
}
