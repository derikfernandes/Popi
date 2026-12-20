/** Compactação gzip e fatiamento de snapshots do catálogo/relações. */

export const LIMITE_CHUNK_BYTES = 700 * 1024;
export const LIMITE_DOC_FIRESTORE = 1024 * 1024;

export interface SnapshotFatia {
  indice: number;
  total: number;
  bytes: Uint8Array;
}

async function gzipComStream(dados: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([dados as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzipComStream(dados: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([dados as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function compactarGzip(dados: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") {
    throw new Error("Este ambiente não compacta gzip.");
  }
  return gzipComStream(dados);
}

export async function descompactarGzip(dados: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Este ambiente não descompacta gzip.");
  }
  return gunzipComStream(dados);
}

export function fatiarBytes(bytes: Uint8Array, limite = LIMITE_CHUNK_BYTES): SnapshotFatia[] {
  if (bytes.byteLength === 0) return [{ indice: 0, total: 1, bytes: new Uint8Array() }];
  const total = Math.ceil(bytes.byteLength / limite);
  const fatias: SnapshotFatia[] = [];
  for (let i = 0; i < total; i++) {
    fatias.push({
      indice: i,
      total,
      bytes: bytes.subarray(i * limite, Math.min(bytes.byteLength, (i + 1) * limite)),
    });
  }
  return fatias;
}

export function juntarFatias(fatias: Array<{ indice: number; bytes: Uint8Array }>): Uint8Array {
  const ordenadas = [...fatias].sort((a, b) => a.indice - b.indice);
  const tamanho = ordenadas.reduce((acc, f) => acc + f.bytes.byteLength, 0);
  const saida = new Uint8Array(tamanho);
  let offset = 0;
  for (const fatia of ordenadas) {
    saida.set(fatia.bytes, offset);
    offset += fatia.bytes.byteLength;
  }
  return saida;
}

export function textoParaBytes(texto: string): Uint8Array {
  return new TextEncoder().encode(texto);
}

export function bytesParaTexto(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export async function compactarJson(valor: unknown): Promise<Uint8Array> {
  return compactarGzip(textoParaBytes(JSON.stringify(valor)));
}

export async function descompactarJson<T>(bytes: Uint8Array): Promise<T> {
  const texto = bytesParaTexto(await descompactarGzip(bytes));
  return JSON.parse(texto) as T;
}

/** Base64 seguro para ambientes sem Bytes do Firestore (testes). */
export function bytesParaBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ParaBytes(texto: string): Uint8Array {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(texto, "base64"));
  const bin = atob(texto);
  const saida = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) saida[i] = bin.charCodeAt(i);
  return saida;
}
