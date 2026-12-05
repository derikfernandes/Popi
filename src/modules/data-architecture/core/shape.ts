/**
 * Extrai a FORMA de documentos (caminhos, tipos, formatos), nunca os valores.
 * Usado no servidor sobre a amostra lida com o Admin SDK.
 */
import type { ObservedField, StructuralKind } from "./types.js";

const MAX_DEPTH = 4;
const MAX_FIELDS = 400;
const MAP_KEY_THRESHOLD = 40;

function valueType(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  if (typeof v === "bigint") return "integer";
  if (Array.isArray(v)) return "array";
  if (typeof v === "object") {
    const o = v as Record<string, any>;
    if (typeof o.toDate === "function" && ("seconds" in o || "_seconds" in o)) return "timestamp";
    if (v instanceof Date) return "timestamp";
    if (typeof o.path === "string" && (o.firestore || o._firestore) && typeof o.id === "string") return "reference";
    if (typeof o.latitude === "number" && typeof o.longitude === "number") return "geopoint";
    if (typeof Uint8Array !== "undefined" && v instanceof Uint8Array) return "bytes";
    if (typeof o.toBase64 === "function" || typeof o.toUint8Array === "function") return "bytes";
    return "map";
  }
  return typeof v;
}

function stringFormat(s: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return "iso-datetime";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return "iso-date";
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) return "email";
  if (/^https?:\/\//i.test(s)) return "url";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return "uuid";
  if (s.length > 2000) return "long-text";
  return null;
}

interface Acc {
  kind: StructuralKind;
  types: Record<string, number>;
  present: number;
  formats: Set<string>;
}

function bump(acc: Map<string, Acc>, path: string, kind: StructuralKind, type: string, format: string | null, countPresence: boolean) {
  if (!acc.has(path) && acc.size >= MAX_FIELDS) return;
  const cur = acc.get(path) ?? { kind, types: {}, present: 0, formats: new Set<string>() };
  if (kind !== "scalar" || cur.kind === "scalar") cur.kind = kind === "scalar" ? cur.kind : kind;
  cur.types[type] = (cur.types[type] || 0) + 1;
  if (countPresence) cur.present += 1;
  if (format) cur.formats.add(format);
  acc.set(path, cur);
}

function walkObject(
  obj: Record<string, unknown>,
  prefix: string,
  depth: number,
  acc: Map<string, Acc>,
  seenInDoc: Set<string>
) {
  for (const [key, value] of Object.entries(obj)) {
    const path = `${prefix}${key}`;
    walkValue(value, path, depth, acc, seenInDoc);
  }
}

function walkValue(value: unknown, path: string, depth: number, acc: Map<string, Acc>, seenInDoc: Set<string>) {
  const t = valueType(value);
  const first = !seenInDoc.has(path);
  seenInDoc.add(path);
  if (t === "array") {
    const arr = value as unknown[];
    const objects = arr.filter((x) => valueType(x) === "map") as Record<string, unknown>[];
    const kind: StructuralKind = objects.length && objects.length === arr.length ? "array_of_objects" : "array";
    bump(acc, path, kind, "array", null, first);
    if (kind === "array_of_objects" && depth < MAX_DEPTH) {
      for (const item of objects.slice(0, 20)) walkObject(item, `${path}[].`, depth + 1, acc, seenInDoc);
    }
    return;
  }
  if (t === "map") {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o);
    const isMap = keys.length > MAP_KEY_THRESHOLD;
    bump(acc, path, isMap ? "map" : "object", "map", null, first);
    if (!isMap && depth < MAX_DEPTH) walkObject(o, `${path}.`, depth + 1, acc, seenInDoc);
    return;
  }
  bump(acc, path, "scalar", t, t === "string" ? stringFormat(value as string) : null, first);
}

/** Agrega a forma de uma lista de documentos (objetos já desserializados). */
export function extractShape(docs: Array<Record<string, unknown> | null | undefined>): ObservedField[] {
  const acc = new Map<string, Acc>();
  for (const doc of docs) {
    if (!doc || typeof doc !== "object") continue;
    walkObject(doc, "", 0, acc, new Set());
  }
  return [...acc.entries()]
    .map(([path, a]) => ({
      path,
      kind: a.kind,
      types: a.types,
      present: a.present,
      formats: [...a.formats].sort(),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}
