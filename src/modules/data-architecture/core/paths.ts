/**
 * Caminhos canônicos e chaves estáveis.
 *
 * Coleção canônica: segmentos de documento viram `*` → `popis/*\/inputs`.
 * As chaves são estáveis entre versões para preservar a curadoria manual.
 */

export function splitPath(path: string): string[] {
  return String(path || "")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);
}

/** Converte um caminho concreto de coleção (`popis/abc/inputs`) para canônico. */
export function canonicalCollectionPath(path: string): string {
  const segs = splitPath(path);
  return segs.map((s, i) => (i % 2 === 1 ? "*" : s)).join("/");
}

/** Normaliza templates vindos de rules/código (`popis/{popiId}/inputs`, `popis/{id}`). */
export function canonicalFromTemplate(path: string): string {
  const segs = splitPath(path).map((s) => (/^\{.*\}$/.test(s) || s === "*" ? "*" : s));
  return segs.map((s, i) => (i % 2 === 1 ? "*" : s)).join("/");
}

export function collectionId(path: string): string {
  const segs = splitPath(path);
  return segs[segs.length - 1] || path;
}

export function parentCollection(path: string): string | null {
  const segs = splitPath(path);
  if (segs.length < 3) return null;
  return segs.slice(0, segs.length - 2).join("/");
}

export function isSubcollectionPath(path: string): boolean {
  return splitPath(path).length >= 3;
}

export function displayPath(path: string): string {
  return splitPath(path)
    .map((s, i) => (i % 2 === 1 ? "{id}" : s))
    .join("/");
}

export function slug(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\*/g, "_")
    .replace(/\[\]/g, "_arr")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);
}

function hash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Id de documento Firestore seguro (regex das rules: ^[a-zA-Z0-9_\-]+$, ≤128). */
export function safeDocId(prefix: string, raw: string): string {
  const base = `${prefix}${slug(raw)}`;
  if (base.length <= 110) return base;
  return `${base.slice(0, 100)}-${hash(raw)}`;
}

export function collectionKey(path: string): string {
  return `col:${path}`;
}

export function fieldKey(collection: string, fieldPath: string): string {
  return `fld:${collection}#${fieldPath}`;
}

export function relationshipKey(type: string, source: string, target: string, via: string | null): string {
  return `rel:${type}:${source}->${target}${via ? `#${via}` : ""}`;
}

export function issueKey(detector: string, subject: string): string {
  return `iss:${detector}:${subject}`;
}

/** Documento Firestore onde a curadoria de um item é guardada. */
export function overlayDocId(key: string): string {
  return safeDocId("m2-", key);
}

export function observationDocId(collection: string): string {
  return safeDocId("obs-", collection);
}

export function fieldName(path: string): string {
  const parts = path.split(".");
  return (parts[parts.length - 1] || path).replace(/\[\]$/, "");
}

export function parentFieldPath(path: string): string | null {
  const idx = path.lastIndexOf(".");
  if (idx < 0) return null;
  return path.slice(0, idx).replace(/\[\]$/, "");
}

export function fieldDepth(path: string): number {
  return path.split(".").length - 1;
}
