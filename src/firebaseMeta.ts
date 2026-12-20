/**
 * Metadados de cache da organização: versões e snapshots gzip.
 * Falha de permissão ou documento ausente nunca interrompe o fluxo principal.
 */
import {
  Bytes,
  doc,
  getDoc,
  increment,
  runTransaction,
  setDoc,
  type Firestore,
  type Transaction,
  type WriteBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import {
  CAMPOS_VERSAO,
  normalizarVersoes,
  snapshotPodeSobrescrever,
  versoesZeradas,
  type CampoVersao,
  type LeituraVersoes,
  type VersoesOrganizacao,
} from "./utils/orgMetaVersoes";
import {
  limparVersoesNaoConfiaveis,
  marcarVersoesNaoConfiaveis,
} from "./utils/versoesCacheEstado";
import {
  base64ParaBytes,
  bytesParaBase64,
  compactarJson,
  descompactarJson,
  fatiarBytes,
  juntarFatias,
  LIMITE_CHUNK_BYTES,
} from "./utils/snapshotGzip";
import { dedupeAsync } from "./utils/cache";

export type TipoSnapshot = "snapshot_catalogo" | "snapshot_relacoes";

const versoesMemoria = new Map<string, { lidoEm: number; leitura: LeituraVersoes }>();
const VERSOES_MEMORIA_MS = 15_000;

function codigoErro(err: unknown): string {
  return String((err as { code?: string } | null)?.code || "");
}

function ehPermissao(err: unknown): boolean {
  const code = codigoErro(err);
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return code === "permission-denied" || msg.includes("permission") || msg.includes("insufficient");
}

function caminhoVersoes(orgId: string, banco: Firestore = db) {
  return doc(banco, "organizacoes", orgId, "_meta", "versoes");
}

function camposDeBump(campos: CampoVersao[]): CampoVersao[] {
  return [...new Set(campos)].filter((c) => (CAMPOS_VERSAO as readonly string[]).includes(c));
}

/** Payload de incremento (+1) para entrar no mesmo batch ou transação da gravação. */
export function payloadIncrementoVersoes(campos: CampoVersao[]): Record<string, unknown> | null {
  const unicos = camposDeBump(campos);
  if (unicos.length === 0) return null;
  const payload: Record<string, unknown> = { atualizado_em: new Date().toISOString() };
  for (const campo of unicos) payload[campo] = increment(1);
  return payload;
}

export function anexarBumpNoBatch(
  batch: WriteBatch,
  orgId: string | null | undefined,
  campos: CampoVersao[],
  banco: Firestore = db
): void {
  if (!orgId) return;
  const payload = payloadIncrementoVersoes(campos);
  if (!payload) return;
  batch.set(caminhoVersoes(orgId, banco), payload, { merge: true });
}

export function anexarBumpNaTransacao(
  tx: Transaction,
  orgId: string | null | undefined,
  campos: CampoVersao[],
  banco: Firestore = db
): void {
  if (!orgId) return;
  const payload = payloadIncrementoVersoes(campos);
  if (!payload) return;
  tx.set(caminhoVersoes(orgId, banco), payload, { merge: true });
}

export function erroDePermissao(err: unknown): boolean {
  return ehPermissao(err);
}

/**
 * Tenta gravar junto com o bump. Se o commit conjunto falhar por permissão
 * (rules ainda sem `_meta`), grava só o dado principal e marca a versão como
 * não confiável, para a próxima leitura não reutilizar o cache antigo.
 */
export async function executarEscritaComBump<T>(opts: {
  orgId: string | null | undefined;
  campos: CampoVersao[];
  comBump: () => Promise<T>;
  semBump: () => Promise<T>;
  /** Quando a transação devolve falha de negócio sem gravar, não mexe no estado do cache. */
  gravou?: (resultado: T) => boolean;
}): Promise<T> {
  const { orgId, campos } = opts;
  if (!orgId || camposDeBump(campos).length === 0) return opts.semBump();
  const gravou = opts.gravou ?? (() => true);
  try {
    const resultado = await opts.comBump();
    if (gravou(resultado)) {
      limparVersoesNaoConfiaveis(orgId, camposDeBump(campos));
      invalidarVersoesMemoria(orgId);
    }
    return resultado;
  } catch (err) {
    if (!ehPermissao(err)) throw err;
    const resultado = await opts.semBump();
    if (gravou(resultado)) {
      marcarVersoesNaoConfiaveis(orgId, camposDeBump(campos));
      invalidarVersoesMemoria(orgId);
    }
    return resultado;
  }
}

export function invalidarVersoesMemoria(orgId?: string): void {
  if (!orgId) versoesMemoria.clear();
  else versoesMemoria.delete(orgId);
}

export async function lerVersoesOrganizacao(orgId: string): Promise<LeituraVersoes> {
  if (!orgId) return { status: "ausente" };
  const agora = Date.now();
  const cached = versoesMemoria.get(orgId);
  if (cached && agora - cached.lidoEm < VERSOES_MEMORIA_MS) return cached.leitura;

  return dedupeAsync(`meta-versoes:${orgId}`, async () => {
    try {
      const snap = await getDoc(caminhoVersoes(orgId));
      // Leitura permitida e documento ainda inexistente: versão base 0, cache pode valer.
      // A primeira edição cria o documento com 1 e invalida esse cache.
      const leitura: LeituraVersoes = snap.exists()
        ? { status: "ok", versoes: normalizarVersoes(snap.data() as Record<string, unknown>) }
        : { status: "ok", versoes: versoesZeradas() };
      versoesMemoria.set(orgId, { lidoEm: Date.now(), leitura });
      return leitura;
    } catch (err) {
      const leitura: LeituraVersoes = ehPermissao(err) ? { status: "negado" } : { status: "erro" };
      versoesMemoria.set(orgId, { lidoEm: Date.now(), leitura });
      return leitura;
    }
  });
}

/**
 * Sobe as versões pedidas em +1 depois de uma gravação que não cabe no mesmo commit.
 * Nunca lança. Se falhar, a versão antiga deixa de valer como cache.
 */
export async function bumpVersoesOrganizacao(
  orgId: string | null | undefined,
  campos: CampoVersao[]
): Promise<boolean> {
  if (!orgId || campos.length === 0) return true;
  const unicos = camposDeBump(campos);
  if (unicos.length === 0) return true;
  const payload = payloadIncrementoVersoes(unicos);
  if (!payload) return true;
  try {
    await setDoc(caminhoVersoes(orgId), payload, { merge: true });
    limparVersoesNaoConfiaveis(orgId, unicos);
    invalidarVersoesMemoria(orgId);
    return true;
  } catch (err) {
    marcarVersoesNaoConfiaveis(orgId, unicos);
    invalidarVersoesMemoria(orgId);
    console.warn("Cache: não foi possível atualizar as versões da organização.", err);
    return false;
  }
}

interface CabecaSnapshot {
  organizacao_id: string;
  tipo: TipoSnapshot;
  versao: number;
  chunks: number;
  encoding: "gzip-bytes" | "gzip-base64";
  atualizado_em: string;
  payload?: Bytes | string;
}

function caminhoSnapshot(orgId: string, docId: string) {
  return doc(db, "organizacoes", orgId, "_meta", docId);
}

function idChunk(tipo: TipoSnapshot, indice: number): string {
  return `${tipo}_${indice}`;
}

function bytesDoPayload(payload: unknown): Uint8Array | null {
  if (!payload) return null;
  if (payload instanceof Uint8Array) return payload;
  if (typeof payload === "string") return base64ParaBytes(payload);
  const maybe = payload as { toUint8Array?: () => Uint8Array; toBase64?: () => string };
  if (typeof maybe.toUint8Array === "function") return maybe.toUint8Array();
  if (typeof maybe.toBase64 === "function") return base64ParaBytes(maybe.toBase64());
  return null;
}

export async function lerSnapshotGzip<T>(
  orgId: string,
  tipo: TipoSnapshot,
  versaoEsperada: number
): Promise<T | null> {
  try {
    const cabecaSnap = await getDoc(caminhoSnapshot(orgId, tipo));
    if (!cabecaSnap.exists()) return null;
    const cabeca = cabecaSnap.data() as CabecaSnapshot;
    if (cabeca.organizacao_id !== orgId || cabeca.versao !== versaoEsperada) return null;
    const total = cabeca.chunks || 1;
    const partes: Array<{ indice: number; bytes: Uint8Array }> = [];
    if (total === 1 && cabeca.payload) {
      const bytes = bytesDoPayload(cabeca.payload);
      if (!bytes) return null;
      partes.push({ indice: 0, bytes });
    } else {
      for (let i = 0; i < total; i++) {
        const chunkSnap = await getDoc(caminhoSnapshot(orgId, idChunk(tipo, i)));
        if (!chunkSnap.exists()) return null;
        const chunk = chunkSnap.data() as CabecaSnapshot;
        if (chunk.versao !== versaoEsperada) return null;
        const bytes = bytesDoPayload(chunk.payload);
        if (!bytes) return null;
        partes.push({ indice: i, bytes });
      }
    }
    return await descompactarJson<T>(juntarFatias(partes));
  } catch (err) {
    if (!ehPermissao(err)) {
      console.warn("Cache: snapshot indisponível, seguindo com a leitura normal.", err);
    }
    return null;
  }
}

export async function gravarSnapshotGzip(
  orgId: string,
  tipo: TipoSnapshot,
  versao: number,
  valor: unknown
): Promise<boolean> {
  try {
    const gzip = await compactarJson(valor);
    const fatias = fatiarBytes(gzip, LIMITE_CHUNK_BYTES);
    const agora = new Date().toISOString();
    const encoding: CabecaSnapshot["encoding"] = "gzip-bytes";

    const payloadDe = (bytes: Uint8Array): Bytes | string => {
      try {
        return Bytes.fromUint8Array(bytes);
      } catch {
        return bytesParaBase64(bytes);
      }
    };

    const cabecaRef = caminhoSnapshot(orgId, tipo);
    const cabeca: CabecaSnapshot = fatias.length === 1
      ? {
          organizacao_id: orgId,
          tipo,
          versao,
          chunks: 1,
          encoding,
          atualizado_em: agora,
          payload: payloadDe(fatias[0].bytes),
        }
      : {
          organizacao_id: orgId,
          tipo,
          versao,
          chunks: fatias.length,
          encoding,
          atualizado_em: agora,
        };

    const gravouCabeca = await runTransaction(db, async (tx) => {
      const atual = await tx.get(cabecaRef);
      const versaoAtual = atual.exists() ? Number((atual.data() as CabecaSnapshot).versao) : null;
      if (!snapshotPodeSobrescrever(versao, versaoAtual)) return false;
      tx.set(cabecaRef, cabeca);
      return true;
    });
    if (!gravouCabeca) return false;

    if (fatias.length === 1) return true;

    for (const fatia of fatias) {
      const cabecaAgora = await getDoc(cabecaRef);
      const versaoCabeca = cabecaAgora.exists() ? Number((cabecaAgora.data() as CabecaSnapshot).versao) : null;
      if (versaoCabeca !== versao) return false;
      await setDoc(caminhoSnapshot(orgId, idChunk(tipo, fatia.indice)), {
        organizacao_id: orgId,
        tipo,
        versao,
        chunks: fatias.length,
        encoding,
        atualizado_em: agora,
        indice: fatia.indice,
        payload: payloadDe(fatia.bytes),
      });
    }
    return true;
  } catch (err) {
    console.warn("Cache: não foi possível gravar o snapshot (a gravação principal segue válida).", err);
    return false;
  }
}

export type { VersoesOrganizacao };
