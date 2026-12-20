/**
 * Metadados de cache da organização: versões e snapshots gzip.
 * Falha de permissão ou documento ausente nunca interrompe o fluxo principal.
 */
import {
  Bytes,
  doc,
  getDoc,
  increment,
  setDoc,
} from "firebase/firestore";
import { db } from "./firebase";
import {
  CAMPOS_VERSAO,
  normalizarVersoes,
  type CampoVersao,
  type LeituraVersoes,
  type VersoesOrganizacao,
} from "./utils/orgMetaVersoes";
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

function caminhoVersoes(orgId: string) {
  return doc(db, "organizacoes", orgId, "_meta", "versoes");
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
      const leitura: LeituraVersoes = snap.exists()
        ? { status: "ok", versoes: normalizarVersoes(snap.data() as Record<string, unknown>) }
        : { status: "ausente" };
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
 * Sobe as versões pedidas em +1. Cria o documento se ainda não existir.
 * Nunca lança: a gravação principal já aconteceu.
 */
export async function bumpVersoesOrganizacao(
  orgId: string | null | undefined,
  campos: CampoVersao[]
): Promise<void> {
  if (!orgId || campos.length === 0) return;
  const unicos = [...new Set(campos)].filter((c) => (CAMPOS_VERSAO as readonly string[]).includes(c));
  if (unicos.length === 0) return;
  const payload: Record<string, unknown> = { atualizado_em: new Date().toISOString() };
  for (const campo of unicos) payload[campo] = increment(1);
  try {
    await setDoc(caminhoVersoes(orgId), payload, { merge: true });
    invalidarVersoesMemoria(orgId);
  } catch (err) {
    console.warn("Cache: não foi possível atualizar as versões da organização.", err);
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
        const bytes = bytesDoPayload((chunkSnap.data() as CabecaSnapshot).payload);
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

    if (fatias.length === 1) {
      await setDoc(caminhoSnapshot(orgId, tipo), {
        organizacao_id: orgId,
        tipo,
        versao,
        chunks: 1,
        encoding,
        atualizado_em: agora,
        payload: payloadDe(fatias[0].bytes),
      } satisfies CabecaSnapshot);
      return true;
    }

    await setDoc(caminhoSnapshot(orgId, tipo), {
      organizacao_id: orgId,
      tipo,
      versao,
      chunks: fatias.length,
      encoding,
      atualizado_em: agora,
    } satisfies CabecaSnapshot);

    for (const fatia of fatias) {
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
