/**
 * Cache persistente por usuário + organização + escopo.
 * IndexedDB no navegador; memória quando IndexedDB não existe (testes / SSR).
 */

export interface RegistroCache<T = unknown> {
  chave: string;
  uid: string;
  orgId: string;
  escopo: string;
  tipo: string;
  versao: number;
  dados: T;
  salvoEm: number;
  /**
   * Maior `atualizado_em` conhecido nos dados. Base da leitura incremental
   * quando a versão local fica atrás da atual.
   */
  watermark?: string | null;
}

const DB_NAME = "popi-org-cache-v1";
const STORE = "entradas";

const memoria = new Map<string, RegistroCache>();

function temIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function abrir(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "chave" });
        store.createIndex("uid", "uid", { unique: false });
        store.createIndex("orgId", "orgId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function pedido<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet<T>(chave: string): Promise<RegistroCache<T> | null> {
  if (!temIndexedDb()) {
    return (memoria.get(chave) as RegistroCache<T> | undefined) || null;
  }
  try {
    const db = await abrir();
    const tx = db.transaction(STORE, "readonly");
    const valor = await pedido(tx.objectStore(STORE).get(chave));
    db.close();
    return (valor as RegistroCache<T> | undefined) || null;
  } catch {
    return (memoria.get(chave) as RegistroCache<T> | undefined) || null;
  }
}

export async function idbSet<T>(registro: RegistroCache<T>): Promise<void> {
  memoria.set(registro.chave, registro as RegistroCache);
  if (!temIndexedDb()) return;
  try {
    const db = await abrir();
    const tx = db.transaction(STORE, "readwrite");
    await pedido(tx.objectStore(STORE).put(registro));
    db.close();
  } catch {
    // quota / modo privado: a memória da sessão ainda serve
  }
}

export async function idbDelete(chave: string): Promise<void> {
  memoria.delete(chave);
  if (!temIndexedDb()) return;
  try {
    const db = await abrir();
    const tx = db.transaction(STORE, "readwrite");
    await pedido(tx.objectStore(STORE).delete(chave));
    db.close();
  } catch {
    // ignore
  }
}

async function apagarPorIndice(indice: "uid" | "orgId", valor: string): Promise<void> {
  for (const [chave, reg] of memoria) {
    if (reg[indice] === valor) memoria.delete(chave);
  }
  if (!temIndexedDb()) return;
  try {
    const db = await abrir();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const idx = store.index(indice);
    const chaves = await pedido(idx.getAllKeys(valor));
    for (const chave of chaves) store.delete(chave);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function idbLimparUsuario(uid: string): Promise<void> {
  if (!uid) return;
  await apagarPorIndice("uid", uid);
}

export async function idbLimparOrg(orgId: string): Promise<void> {
  if (!orgId) return;
  await apagarPorIndice("orgId", orgId);
}

export async function idbLimparTudo(): Promise<void> {
  memoria.clear();
  if (!temIndexedDb()) return;
  try {
    const db = await abrir();
    const tx = db.transaction(STORE, "readwrite");
    await pedido(tx.objectStore(STORE).clear());
    db.close();
  } catch {
    // ignore
  }
}

/**
 * Logout: limpa só o espelho em memória desta sessão.
 * O IndexedDB permanece, isolado por `uid` na chave — o próximo login
 * do mesmo usuário pode reaproveitar se a versão ainda bater.
 */
export function idbLimparMemoriaSessao(): void {
  memoria.clear();
}

/** Só para testes. */
export function idbMemoriaTamanho(): number {
  return memoria.size;
}
