/**
 * Parser tolerante de firestore.rules: blocos `match` aninhados, `allow`,
 * funções auxiliares e validadores `isValid*` (campos obrigatórios, tipos, enums).
 * Nunca lança: regras malformadas resultam em modelo parcial.
 */
import type { RulesMatch, RulesModel, RulesValidator } from "./types.js";
import { canonicalFromTemplate, splitPath } from "./paths.js";

const DOCUMENTS_PREFIX = /^\/databases\/\{[^}]+\}\/documents/;

function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += n ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      i += 1;
      continue;
    }
    if (c === "/" && n === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) if (source[i] === "\n") line += 1;
  return line;
}

function findMatchingBrace(source: string, openIndex: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIndex; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\") {
        i += 1;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return source.length - 1;
}

function pathToCollection(rawPath: string): {
  collection: string;
  doc_id: string | null;
  collection_group: boolean;
} | null {
  const segs = splitPath(rawPath);
  if (!segs.length) return null;
  const wildcardIdx = segs.findIndex((s) => /^\{[^}]+=\*\*\}$/.test(s));
  if (wildcardIdx >= 0) {
    const rest = segs.slice(wildcardIdx + 1);
    if (rest.length < 1) return null;
    const group = rest.length % 2 === 0 ? rest[rest.length - 2] : rest[rest.length - 1];
    return { collection: group, doc_id: null, collection_group: true };
  }
  if (segs.length % 2 === 1) {
    return { collection: canonicalFromTemplate(segs.join("/")), doc_id: null, collection_group: false };
  }
  const last = segs[segs.length - 1];
  const docId = /^\{.*\}$/.test(last) ? null : last;
  return {
    collection: canonicalFromTemplate(segs.slice(0, -1).join("/")),
    doc_id: docId,
    collection_group: false,
  };
}

function parseValidator(name: string, body: string, line: number): RulesValidator {
  const required = new Set<string>();
  const field_types: Record<string, string> = {};
  const enums: Record<string, string[]> = {};
  const max_sizes: Record<string, number> = {};

  const hasAll = body.match(/keys\(\)\s*\.\s*hasAll\(\s*\[([^\]]*)\]/);
  if (hasAll) {
    for (const m of hasAll[1].matchAll(/['"]([^'"]+)['"]/g)) required.add(m[1]);
  }
  for (const m of body.matchAll(/\bdata\.([a-zA-Z_][\w]*)\s+is\s+([a-z]+)/g)) {
    const optional = new RegExp(`!\\(\\s*['"]${m[1]}['"]\\s+in\\s+data\\s*\\)`).test(body);
    if (!field_types[m[1]]) field_types[m[1]] = m[2];
    if (!optional) required.add(m[1]);
  }
  for (const m of body.matchAll(/\bdata\.([a-zA-Z_][\w]*)\s+in\s+\[([^\]]*)\]/g)) {
    enums[m[1]] = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
  }
  for (const m of body.matchAll(/\bdata\.([a-zA-Z_][\w]*)\.size\(\)\s*<=\s*(\d+)/g)) {
    max_sizes[m[1]] = Number(m[2]);
  }
  return {
    name,
    line,
    required_fields: [...required].sort(),
    field_types,
    enums,
    max_sizes,
  };
}

export function parseFirestoreRules(source: string): RulesModel {
  const empty: RulesModel = { matches: [], validators: [], functions: [], line_count: 0 };
  if (typeof source !== "string" || !source.trim()) return empty;
  try {
    const clean = stripComments(source);
    const functions: string[] = [];
    const validators: RulesValidator[] = [];

    for (const m of clean.matchAll(/function\s+([a-zA-Z_]\w*)\s*\(([^)]*)\)\s*\{/g)) {
      const name = m[1];
      functions.push(name);
      const open = (m.index ?? 0) + m[0].length - 1;
      const close = findMatchingBrace(clean, open);
      if (/^isValid/.test(name)) {
        validators.push(parseValidator(name, clean.slice(open + 1, close), lineAt(clean, m.index ?? 0)));
      }
    }

    const matches: RulesMatch[] = [];
    const fnSet = new Set(functions);
    const validatorSet = new Set(validators.map((v) => v.name));

    const walk = (start: number, end: number, prefix: string) => {
      const re = /match\s+(\S+)\s*\{/g;
      re.lastIndex = start;
      let m: RegExpExecArray | null;
      while ((m = re.exec(clean)) && m.index < end) {
        const open = m.index + m[0].length - 1;
        const close = findMatchingBrace(clean, open);
        const fullPath = `${prefix}${m[1]}`.replace(DOCUMENTS_PREFIX, "");
        const ownBody = removeNestedBlocks(clean, open + 1, close);
        if (fullPath && fullPath !== prefix.replace(DOCUMENTS_PREFIX, "")) {
          const target = pathToCollection(fullPath);
          if (target) {
            const allows = [...ownBody.text.matchAll(/allow\s+([a-z ,]+?)\s*:\s*if\s+([\s\S]*?);/g)].map((a) => ({
              ops: a[1].split(",").map((s) => s.trim()).filter(Boolean),
              condition: a[2].replace(/\s+/g, " ").trim(),
              line: lineAt(clean, ownBody.offsetOf(a.index ?? 0)),
            }));
            const conditionText = allows.map((a) => a.condition).join(" ");
            const called = [...conditionText.matchAll(/([a-zA-Z_]\w*)\s*\(/g)].map((c) => c[1]);
            matches.push({
              raw_path: fullPath,
              collection: target.collection,
              doc_id: target.doc_id,
              collection_group: target.collection_group,
              line: lineAt(clean, m.index),
              allows,
              helpers: [...new Set(called.filter((c) => fnSet.has(c) && !validatorSet.has(c)))],
              validators: [...new Set(called.filter((c) => validatorSet.has(c)))],
            });
          }
        }
        walk(open + 1, close, fullPath.startsWith("/") ? fullPath : `/${fullPath}`);
        re.lastIndex = close + 1;
      }
    };

    const root = /match\s+\/databases\/\{[^}]+\}\/documents\s*\{/.exec(clean);
    if (root) {
      const open = root.index + root[0].length - 1;
      walk(open + 1, findMatchingBrace(clean, open), "");
    } else {
      walk(0, clean.length, "");
    }

    return {
      matches,
      validators,
      functions,
      line_count: source.split("\n").length,
    };
  } catch {
    return { ...empty, line_count: source.split("\n").length };
  }
}

/** Texto do bloco sem os blocos `match` filhos (para não atribuir `allow` ao pai). */
function removeNestedBlocks(
  source: string,
  start: number,
  end: number
): { text: string; offsetOf: (i: number) => number } {
  const pieces: Array<{ from: number; text: string }> = [];
  const re = /match\s+\S+\s*\{/g;
  re.lastIndex = start;
  let cursor = start;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) && m.index < end) {
    pieces.push({ from: cursor, text: source.slice(cursor, m.index) });
    const close = findMatchingBrace(source, m.index + m[0].length - 1);
    cursor = close + 1;
    re.lastIndex = cursor;
  }
  pieces.push({ from: cursor, text: source.slice(cursor, end) });
  const text = pieces.map((p) => p.text).join("");
  return {
    text,
    offsetOf(i: number) {
      let acc = 0;
      for (const p of pieces) {
        if (i < acc + p.text.length) return p.from + (i - acc);
        acc += p.text.length;
      }
      return end;
    },
  };
}
