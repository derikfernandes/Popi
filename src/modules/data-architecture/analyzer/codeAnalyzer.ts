/**
 * Analisador estático (Node, build/CI — nunca no browser).
 *
 * Usa o type checker do TypeScript para:
 * - resolver caminhos Firestore em collection()/doc()/collectionGroup()/query(),
 *   inclusive constantes, laços sobre arrays literais e parâmetros de função;
 * - classificar operações (getDoc, setDoc, updateDoc, batch.set, ...);
 * - associar coleções a tipos TS (dados gravados e casts `.data() as T`);
 * - registrar uso de campos por tipo (leitura/escrita) e o grafo de chamadas
 *   (página → componente → contexto → serviço → Firestore);
 * - rotas Express e chamadas fetch('/api/...').
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type {
  BlueprintEntity,
  CodeApiRoute,
  CodeCall,
  CodeFetchCall,
  CodeFieldDecl,
  CodeFieldUsage,
  CodeModel,
  CodeOperation,
  CodeSymbol,
  CodeTypeDecl,
  FirestoreOp,
  StructuralKind,
  SymbolKind,
} from "../core/types.js";
import { CODE_MODEL_SCHEMA_VERSION } from "../core/types.js";
import { parseFirestoreRules } from "../core/rulesParser.js";

export interface AnalyzeOptions {
  rootDir: string;
  include: string[];
  exclude: string[];
  rulesFile?: string;
  blueprintFile?: string;
  gitCommit?: string | null;
}

const OP_BY_FUNCTION: Record<string, FirestoreOp> = {
  getDoc: "read",
  getDocFromServer: "read",
  getDocFromCache: "read",
  getDocs: "query",
  getDocsFromServer: "query",
  getDocsFromCache: "query",
  onSnapshot: "listen",
  getCountFromServer: "count",
  setDoc: "set",
  addDoc: "create",
  updateDoc: "update",
  deleteDoc: "delete",
};

const BATCH_METHODS: Record<string, FirestoreOp> = {
  set: "set",
  update: "update",
  delete: "delete",
  get: "read",
  create: "create",
};

function rel(rootDir: string, file: string): string {
  return path.relative(rootDir, file).split(path.sep).join("/");
}

function globToRegExp(glob: string): RegExp {
  const esc = glob
    .split("**")
    .map((part) => part.split("*").map((s) => s.replace(/[.+^${}()|[\]\\?]/g, "\\$&")).join("[^/]*"))
    .join(".*");
  return new RegExp(`^${esc}$`);
}

function listFiles(rootDir: string, include: string[], exclude: string[]): string[] {
  const inc = include.map(globToRegExp);
  const exc = exclude.map(globToRegExp);
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "dist") continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        const r = rel(rootDir, abs);
        if (inc.some((re) => re.test(r)) && !exc.some((re) => re.test(r))) out.push(abs);
      }
    }
  };
  walk(rootDir);
  return out.sort();
}

function symbolKindForFile(file: string): SymbolKind {
  if (file.startsWith("api/") || file === "server.ts") return "api";
  if (file.startsWith("src/pages/")) return "page";
  if (file.startsWith("src/contexts/")) return "context";
  if (file.startsWith("src/services/") || /Sync\.ts$/.test(file) || file === "src/firebase.ts") return "service";
  if (file.startsWith("src/components/") || file.startsWith("src/layouts/") || file === "src/App.tsx") return "component";
  if (file.startsWith("src/utils/") || file.startsWith("src/constants/")) return "util";
  return "module";
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function stringLiteralValue(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

/** Nome do símbolo (função) que envolve o nó; callbacks anônimos herdam o nome externo. */
function namedContainer(node: ts.Node): { name: string; node: ts.Node } | null {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isFunctionDeclaration(cur) && cur.name) return { name: cur.name.text, node: cur };
    if (ts.isMethodDeclaration(cur) && cur.name && ts.isIdentifier(cur.name)) return { name: cur.name.text, node: cur };
    if ((ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) && cur.parent) {
      const p = cur.parent;
      if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return { name: p.name.text, node: cur };
      if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) return { name: p.name.text, node: cur };
      if (ts.isCallExpression(p)) {
        const route = expressRouteOf(p);
        if (route) return { name: `${route.method} ${route.path}`, node: cur };
        const gp = p.parent;
        if (gp && ts.isVariableDeclaration(gp) && ts.isIdentifier(gp.name)) return { name: gp.name.text, node: cur };
      }
    }
    cur = cur.parent;
  }
  return null;
}

function expressRouteOf(call: ts.CallExpression): { method: string; path: string } | null {
  if (!ts.isPropertyAccessExpression(call.expression)) return null;
  const method = call.expression.name.text.toLowerCase();
  if (!["get", "post", "put", "patch", "delete"].includes(method)) return null;
  const first = call.arguments[0];
  const p = first ? stringLiteralValue(first) : null;
  if (!p || !p.startsWith("/")) return null;
  const recv = call.expression.expression;
  if (!ts.isIdentifier(recv) || !/^(app|router|r)$/i.test(recv.text)) return null;
  return { method: method.toUpperCase(), path: p };
}

interface RefInfo {
  /** Cada segmento: valores possíveis (vazio = dinâmico). */
  segments: string[][];
  group: boolean;
  where: string[];
  order: string[];
}

export function analyzeCode(options: AnalyzeOptions): CodeModel {
  const { rootDir } = options;
  const files = listFiles(rootDir, options.include, options.exclude);
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: false,
    skipLibCheck: true,
    noEmit: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    strict: false,
  });
  const checker = program.getTypeChecker();
  const projectFiles = new Set(files.map((f) => path.resolve(f)));
  const isProjectNode = (n: ts.Node | undefined) => !!n && projectFiles.has(path.resolve(n.getSourceFile().fileName));
  const notes: string[] = [];

  const operations: CodeOperation[] = [];
  const fieldUsages = new Map<string, CodeFieldUsage>();
  const symbols = new Map<string, CodeSymbol>();
  const calls = new Map<string, CodeCall>();
  const apiRoutes: CodeApiRoute[] = [];
  const fetchCalls: CodeFetchCall[] = [];
  const readCasts: Array<{ fnNode: ts.Node; type: string }> = [];

  const symbolIdFor = (node: ts.Node): string | null => {
    const sf = node.getSourceFile();
    const c = namedContainer(node);
    const file = rel(rootDir, sf.fileName);
    if (!c) return `${file}#<module>`;
    const id = `${file}#${c.name}`;
    if (!symbols.has(id)) {
      symbols.set(id, { id, name: c.name, file, line: lineOf(sf, c.node), kind: symbolKindForFile(file) });
    }
    return id;
  };

  // ------------------------------------------------------------------ strings
  const callSitesCache = new Map<ts.Node, ts.CallExpression[]>();
  const allCalls: ts.CallExpression[] = [];
  for (const sf of program.getSourceFiles()) {
    if (!projectFiles.has(path.resolve(sf.fileName))) continue;
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) allCalls.push(n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  const declOf = (expr: ts.Expression): ts.Declaration | undefined => {
    let sym = checker.getSymbolAtLocation(expr);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    return sym?.valueDeclaration ?? sym?.declarations?.[0];
  };

  const callSitesOf = (fn: ts.Node): ts.CallExpression[] => {
    if (callSitesCache.has(fn)) return callSitesCache.get(fn)!;
    const out = allCalls.filter((c) => {
      const d = declOf(c.expression);
      if (!d) return false;
      if (d === fn) return true;
      return ts.isVariableDeclaration(d) && d.initializer === fn;
    });
    callSitesCache.set(fn, out);
    return out;
  };

  const resolveStrings = (expr: ts.Expression | undefined, depth = 0): string[] => {
    if (!expr || depth > 10) return [];
    const lit = stringLiteralValue(expr);
    if (lit !== null) return [lit];
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) return resolveStrings(expr.expression, depth + 1);
    if (ts.isConditionalExpression(expr)) {
      return [...resolveStrings(expr.whenTrue, depth + 1), ...resolveStrings(expr.whenFalse, depth + 1)];
    }
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr)) {
      const decl = declOf(expr);
      if (!decl) return [];
      if (ts.isVariableDeclaration(decl)) {
        if (decl.initializer && ts.isIdentifier(decl.name)) {
          const v = resolveStrings(decl.initializer, depth + 1);
          if (v.length) return v;
        }
        // for (const x of ["a", "b"]) / for (const x of CONST_ARRAY)
        const list = decl.parent;
        const stmt = list?.parent;
        if (stmt && ts.isForOfStatement(stmt)) return resolveArray(stmt.expression, depth + 1);
        return [];
      }
      if (ts.isPropertyAssignment(decl)) return resolveStrings(decl.initializer, depth + 1);
      if (ts.isEnumMember(decl) && decl.initializer) return resolveStrings(decl.initializer, depth + 1);
      if (ts.isParameter(decl)) {
        const fn = decl.parent;
        const idx = fn.parameters.indexOf(decl);
        const values = new Set<string>();
        for (const site of callSitesOf(fn)) {
          for (const v of resolveStrings(site.arguments[idx], depth + 1)) values.add(v);
        }
        // Parâmetro de callback de .forEach/.map sobre array literal
        if (!values.size && fn.parent && ts.isCallExpression(fn.parent) && ts.isPropertyAccessExpression(fn.parent.expression)) {
          const m = fn.parent.expression.name.text;
          if (["forEach", "map", "flatMap", "filter"].includes(m) && idx === 0) {
            for (const v of resolveArray(fn.parent.expression.expression, depth + 1)) values.add(v);
          }
        }
        return [...values];
      }
    }
    return [];
  };

  const resolveArray = (expr: ts.Expression, depth: number): string[] => {
    if (depth > 10) return [];
    if (ts.isAsExpression(expr) || ts.isParenthesizedExpression(expr)) return resolveArray(expr.expression, depth + 1);
    if (ts.isArrayLiteralExpression(expr)) return expr.elements.flatMap((e) => resolveStrings(e as ts.Expression, depth + 1));
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr)) {
      const d = declOf(expr);
      if (d && ts.isVariableDeclaration(d) && d.initializer) return resolveArray(d.initializer, depth + 1);
    }
    return [];
  };

  // ------------------------------------------------------------------ refs
  const calleeName = (call: ts.CallExpression): string | null => {
    const e = call.expression;
    if (ts.isIdentifier(e)) return e.text;
    return null;
  };

  const resolveRef = (expr: ts.Expression | undefined, depth = 0): RefInfo | null => {
    if (!expr || depth > 6) return null;
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isAwaitExpression(expr)) {
      return resolveRef(expr.expression, depth + 1);
    }
    if (ts.isCallExpression(expr)) {
      const name = calleeName(expr);
      if (name === "collection" || name === "doc") {
        const [first, ...rest] = expr.arguments;
        const base = first ? resolveRef(first, depth + 1) : null;
        const segs = rest.map((a) => resolveStrings(a));
        if (name === "doc" && rest.length === 0 && base) {
          return { ...base, segments: [...base.segments, []] };
        }
        return {
          segments: [...(base?.segments ?? []), ...segs],
          group: base?.group ?? false,
          where: base?.where ?? [],
          order: base?.order ?? [],
        };
      }
      if (name === "collectionGroup") {
        return { segments: [resolveStrings(expr.arguments[1])], group: true, where: [], order: [] };
      }
      if (name === "query") {
        const base = resolveRef(expr.arguments[0], depth + 1);
        if (!base) return null;
        const where = [...base.where];
        const order = [...base.order];
        for (const c of expr.arguments.slice(1)) {
          if (ts.isCallExpression(c)) {
            const cn = calleeName(c);
            const f = c.arguments[0] ? resolveStrings(c.arguments[0]) : [];
            if (cn === "where") where.push(...f);
            if (cn === "orderBy") order.push(...f);
          }
        }
        return { ...base, where, order };
      }
      return null;
    }
    if (ts.isPropertyAccessExpression(expr) && expr.name.text === "ref" && ts.isIdentifier(expr.expression)) {
      // for (const d of snap.docs) batch.delete(d.ref), com snap = await getDocs(ref)
      const d = declOf(expr.expression);
      const stmt = d && ts.isVariableDeclaration(d) ? d.parent?.parent : undefined;
      if (stmt && ts.isForOfStatement(stmt) && ts.isPropertyAccessExpression(stmt.expression) && stmt.expression.name.text === "docs") {
        const snapDecl = declOf(stmt.expression.expression);
        if (snapDecl && ts.isVariableDeclaration(snapDecl) && snapDecl.initializer) {
          let init: ts.Expression = snapDecl.initializer;
          if (ts.isAwaitExpression(init)) init = init.expression;
          if (ts.isCallExpression(init) && /^getDocs/.test(calleeName(init) || "")) {
            const base = resolveRef(init.arguments[0], depth + 1);
            if (base) return { ...base, segments: [...base.segments, []], where: [], order: [] };
          }
        }
      }
      return null;
    }
    if (ts.isIdentifier(expr)) {
      const d = declOf(expr);
      if (d && ts.isVariableDeclaration(d) && d.initializer) return resolveRef(d.initializer, depth + 1);
      return null;
    }
    return null;
  };

  const expandPaths = (ref: RefInfo): Array<{ collection: string; doc_id: string | null; dynamic: boolean }> => {
    let segs = ref.segments;
    if (!segs.length) return [];
    const isDoc = !ref.group && segs.length % 2 === 0;
    const docSeg = isDoc ? segs[segs.length - 1] : null;
    if (isDoc) segs = segs.slice(0, -1);
    let combos: Array<{ parts: string[]; dynamic: boolean }> = [{ parts: [], dynamic: false }];
    segs.forEach((values, i) => {
      const isDocPos = !ref.group && i % 2 === 1;
      const next: typeof combos = [];
      for (const c of combos) {
        if (isDocPos) next.push({ parts: [...c.parts, "*"], dynamic: c.dynamic });
        else if (!values.length) next.push({ parts: [...c.parts, "?"], dynamic: true });
        else for (const v of values.slice(0, 12)) next.push({ parts: [...c.parts, v], dynamic: c.dynamic });
      }
      combos = next.slice(0, 40);
    });
    const docId = docSeg && docSeg.length === 1 ? docSeg[0] : null;
    return combos
      .filter((c) => !c.parts.includes("?") || c.parts.length > 1)
      .map((c) => ({ collection: c.parts.join("/"), doc_id: docId, dynamic: c.dynamic || c.parts.includes("?") }));
  };

  // ------------------------------------------------------------------ types
  const typeNameOf = (type: ts.Type | undefined): string | null => {
    if (!type) return null;
    const t = checker.getNonNullableType(type);
    const sym = t.aliasSymbol ?? t.getSymbol();
    if (!sym) return null;
    const decl = sym.declarations?.[0];
    if (!decl || !isProjectNode(decl)) return null;
    if (!(ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl))) return null;
    return sym.getName();
  };

  const objectKeys = (expr: ts.Expression | undefined): string[] => {
    if (!expr) return [];
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) return objectKeys(expr.expression);
    if (ts.isObjectLiteralExpression(expr)) {
      return expr.properties
        .map((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null))
        .filter((x): x is string => !!x);
    }
    if (ts.isCallExpression(expr) && expr.arguments[0]) return objectKeys(expr.arguments[0]);
    return [];
  };

  const dataTypeOf = (expr: ts.Expression | undefined): string | null => {
    if (!expr) return null;
    const direct = typeNameOf(checker.getTypeAtLocation(expr));
    if (direct) return direct;
    if (ts.isCallExpression(expr) && expr.arguments[0]) return dataTypeOf(expr.arguments[0]);
    if (ts.isObjectLiteralExpression(expr)) {
      const spread = expr.properties.find(ts.isSpreadAssignment);
      if (spread) return dataTypeOf(spread.expression);
    }
    return null;
  };

  // ------------------------------------------------------------------ visit
  for (const sf of program.getSourceFiles()) {
    if (!projectFiles.has(path.resolve(sf.fileName))) continue;
    const file = rel(rootDir, sf.fileName);

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        handleCall(node, sf, file);
      } else if (ts.isAsExpression(node)) {
        const inner = node.expression;
        const isDataCall = (e: ts.Expression): boolean =>
          (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "data") ||
          (ts.isObjectLiteralExpression(e) &&
            e.properties.some((p) => ts.isSpreadAssignment(p) && isDataCall(p.expression)));
        if (isDataCall(inner)) {
          const tn = typeNameOf(checker.getTypeFromTypeNode(node.type));
          const fn = namedContainer(node);
          if (tn && fn) readCasts.push({ fnNode: fn.node, type: tn });
        }
      } else if (ts.isPropertyAccessExpression(node) && !ts.isCallExpression(node.parent)) {
        const tn = typeNameOf(checker.getTypeAtLocation(node.expression));
        if (tn) {
          const p = node.parent;
          const isWrite =
            ts.isBinaryExpression(p) && p.left === node && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
          recordUsage(tn, node.name.text, isWrite ? "write" : "read", sf, node);
        }
      } else if (ts.isObjectLiteralExpression(node)) {
        const ctx = checker.getContextualType(node);
        const tn = ctx ? typeNameOf(ctx) : null;
        if (tn) {
          for (const p of node.properties) {
            if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
              recordUsage(tn, p.name.text, "write", sf, p);
            }
          }
        }
      } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName;
        if (ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text)) {
          const d = declOf(tag);
          if (d && isProjectNode(d)) {
            const from = symbolIdFor(node);
            const to = declSymbolId(d);
            if (from && to && from !== to) calls.set(`${from}>${to}`, { from, to });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  function declSymbolId(d: ts.Declaration): string | null {
    const sf = d.getSourceFile();
    const file = rel(rootDir, sf.fileName);
    let name: string | null = null;
    let node: ts.Node = d;
    if ((ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) && d.name && ts.isIdentifier(d.name)) name = d.name.text;
    else if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name)) name = d.name.text;
    else if ((ts.isPropertySignature(d) || ts.isMethodSignature(d)) && ts.isIdentifier(d.name)) {
      // Propriedade de interface *ContextValue → implementação homônima no mesmo arquivo.
      return `?${file}#${d.name.text}`;
    } else if (ts.isBindingElement(d) && ts.isIdentifier(d.name)) {
      const t = checker.getTypeAtLocation(d);
      const prop = t.getSymbol()?.declarations?.[0];
      void prop;
      name = d.name.text;
      const parentType = checker.getTypeAtLocation(d.parent);
      const propSym = parentType.getProperty(name);
      const propDecl = propSym?.declarations?.[0];
      if (propDecl && propDecl !== d && isProjectNode(propDecl)) return declSymbolId(propDecl);
      return null;
    }
    if (!name) return null;
    const id = `${file}#${name}`;
    if (!symbols.has(id)) {
      symbols.set(id, { id, name, file, line: lineOf(sf, node), kind: symbolKindForFile(file) });
    }
    return id;
  }

  function recordUsage(typeName: string, field: string, access: "read" | "write", sf: ts.SourceFile, node: ts.Node) {
    const symbol = symbolIdFor(node);
    const file = rel(rootDir, sf.fileName);
    const key = `${typeName}|${field}|${access}|${file}|${symbol}`;
    if (!fieldUsages.has(key)) {
      fieldUsages.set(key, { type_name: typeName, field, access, file, line: lineOf(sf, node), symbol });
    }
  }

  function handleCall(node: ts.CallExpression, sf: ts.SourceFile, file: string) {
    const route = expressRouteOf(node);
    if (route && file.startsWith("api/")) {
      const symbol = `${file}#${route.method} ${route.path}`;
      symbols.set(symbol, { id: symbol, name: `${route.method} ${route.path}`, file, line: lineOf(sf, node), kind: "api" });
      apiRoutes.push({ ...route, file, line: lineOf(sf, node), symbol });
    }

    const name = calleeName(node);
    let op: FirestoreOp | null = name ? OP_BY_FUNCTION[name] ?? null : null;
    let refArg: ts.Expression | undefined = node.arguments[0];
    let dataArg: ts.Expression | undefined = node.arguments[1];

    if (!op && ts.isPropertyAccessExpression(node.expression)) {
      const m = node.expression.name.text;
      if (BATCH_METHODS[m]) {
        const recvType = checker.getTypeAtLocation(node.expression.expression);
        const recvName = recvType.getSymbol()?.getName() || "";
        if (/^(WriteBatch|Transaction)$/.test(recvName)) {
          op = BATCH_METHODS[m];
          refArg = node.arguments[0];
          dataArg = node.arguments[1];
        }
      }
    }

    if (op) {
      const ref = resolveRef(refArg);
      const symbol = symbolIdFor(node);
      if (ref) {
        const typeName = ["create", "set", "update"].includes(op) ? dataTypeOf(dataArg) : null;
        for (const p of expandPaths(ref)) {
          operations.push({
            collection: p.collection,
            op,
            doc_id: p.doc_id,
            collection_group: ref.group,
            dynamic: p.dynamic,
            file,
            line: lineOf(sf, node),
            symbol,
            type_name: typeName,
            where_fields: [...new Set(ref.where)],
            order_fields: [...new Set(ref.order)],
            written_fields: ["create", "set", "update"].includes(op) ? objectKeys(dataArg) : [],
          });
        }
        if (!expandPaths(ref).length) notes.push(`Caminho Firestore não resolvido em ${file}:${lineOf(sf, node)}`);
      } else if (refArg) {
        notes.push(`Referência Firestore dinâmica (${op}) em ${file}:${lineOf(sf, node)}`);
      }
    }

    // fetch('/api/...') e helpers postJson('/api/...')
    const first = node.arguments[0];
    const firstText = first
      ? stringLiteralValue(first) ??
        (ts.isTemplateExpression(first) ? first.head.text : null)
      : null;
    if (firstText && /^\/api\//.test(firstText)) {
      const calleeText = node.expression.getText(sf);
      if (/fetch|post|get|request|call/i.test(calleeText)) {
        let method: string | null = /post/i.test(calleeText) ? "POST" : null;
        const init = node.arguments[1];
        if (init && ts.isObjectLiteralExpression(init)) {
          const mp = init.properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === "method");
          if (mp && ts.isPropertyAssignment(mp)) method = stringLiteralValue(mp.initializer) ?? method;
        }
        fetchCalls.push({ method, path: firstText.replace(/\?.*$/, ""), file, line: lineOf(sf, node), symbol: symbolIdFor(node) });
      }
    }

    // Grafo de chamadas (apenas funções do projeto)
    const d = declOf(node.expression);
    if (d && isProjectNode(d)) {
      const from = symbolIdFor(node);
      const to = declSymbolId(d);
      if (from && to && from !== to) calls.set(`${from}>${to}`, { from, to });
    }
  }

  // Propriedades de interface *ContextValue → implementação homônima no mesmo arquivo.
  for (const [key, c] of [...calls.entries()]) {
    if (!c.to.startsWith("?")) continue;
    calls.delete(key);
    const impl = symbols.get(c.to.slice(1));
    if (impl && impl.id !== c.from) calls.set(`${c.from}>${impl.id}`, { from: c.from, to: impl.id });
  }

  // fetch → rota API
  for (const f of fetchCalls) {
    const route = apiRoutes.find((r) => r.path === f.path || (r.path.includes(":") && new RegExp(`^${r.path.replace(/:[^/]+/g, "[^/]+")}$`).test(f.path)));
    if (route && f.symbol) calls.set(`${f.symbol}>${route.symbol}`, { from: f.symbol, to: route.symbol });
  }

  // ------------------------------------------------------------------ collection types
  const collectionTypes: Record<string, Set<string>> = {};
  const addType = (col: string, t: string) => {
    (collectionTypes[col] ??= new Set()).add(t);
  };
  for (const op of operations) if (op.type_name && !op.dynamic) addType(op.collection, op.type_name);
  for (const cast of readCasts) {
    const fnFile = rel(rootDir, cast.fnNode.getSourceFile().fileName);
    const fnStart = cast.fnNode.getStart();
    const fnEnd = cast.fnNode.getEnd();
    const inFn = operations.filter((o) => {
      if (o.file !== fnFile || o.dynamic) return false;
      const sf = cast.fnNode.getSourceFile();
      const pos = sf.getPositionOfLineAndCharacter(o.line - 1, 0);
      return pos >= sf.getLineStarts()[sf.getLineAndCharacterOfPosition(fnStart).line] && pos <= fnEnd;
    });
    const cols = [...new Set(inFn.filter((o) => ["read", "query", "listen"].includes(o.op)).map((o) => o.collection))];
    if (cols.length === 1) addType(cols[0], cast.type);
  }

  // ------------------------------------------------------------------ type decls
  const wanted = new Set<string>();
  for (const set of Object.values(collectionTypes)) for (const t of set) wanted.add(t);
  const types: CodeTypeDecl[] = [];
  const done = new Set<string>();
  const queue = [...wanted];
  const typeDeclByName = new Map<string, ts.Declaration>();
  for (const sf of program.getSourceFiles()) {
    if (!projectFiles.has(path.resolve(sf.fileName))) continue;
    for (const st of sf.statements) {
      if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && !typeDeclByName.has(st.name.text)) {
        typeDeclByName.set(st.name.text, st);
      }
    }
  }

  const nestedOf: Record<string, Array<{ root: string; prefix: string }>> = {};
  const flatten = (
    type: ts.Type,
    prefix: string,
    depth: number,
    out: CodeFieldDecl[],
    nestedNames: Set<string>,
    root: string
  ) => {
    if (depth > 4) return;
    for (const prop of checker.getPropertiesOfType(type)) {
      const decl = prop.valueDeclaration ?? prop.declarations?.[0];
      if (!decl) continue;
      const propType = checker.getTypeOfSymbolAtLocation(prop, decl);
      const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
      const nullable = propType.isUnion() && propType.types.some((t) => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined));
      const nn = checker.getNonNullableType(propType);
      const typeText = checker.typeToString(propType, undefined, ts.TypeFormatFlags.NoTruncation).slice(0, 160);
      const path = `${prefix}${prop.getName()}`;
      let kind: StructuralKind = "scalar";
      let child: ts.Type | null = null;
      if (checker.isArrayType(nn)) {
        const el = (checker.getTypeArguments(nn as ts.TypeReference)[0]) as ts.Type | undefined;
        if (el && isPlainObject(el)) {
          kind = "array_of_objects";
          child = el;
        } else kind = "array";
      } else if (isPlainObject(nn)) {
        const idx = nn.getStringIndexType();
        if (idx && !checker.getPropertiesOfType(nn).length) kind = "map";
        else {
          kind = "object";
          child = nn;
        }
      }
      out.push({ path, type: typeText, optional, nullable, kind });
      if (child) {
        const cn = typeNameOf(child);
        const childPrefix = kind === "array_of_objects" ? `${path}[].` : `${path}.`;
        if (cn) {
          nestedNames.add(cn);
          (nestedOf[cn] ??= []).push({ root, prefix: childPrefix });
        }
        flatten(child, childPrefix, depth + 1, out, nestedNames, root);
      }
    }
  };

  const isPlainObject = (t: ts.Type): boolean => {
    if (!(t.flags & ts.TypeFlags.Object)) return false;
    if (checker.isArrayType(t)) return false;
    const sym = t.getSymbol();
    const name = sym?.getName() || "";
    if (["Date", "Timestamp", "Function", "Promise", "Map", "Set"].includes(name)) return false;
    if (t.getCallSignatures().length) return false;
    const decl = sym?.declarations?.[0];
    if (decl && !isProjectNode(decl) && name !== "__type" && name !== "__object") return false;
    return true;
  };

  while (queue.length) {
    const name = queue.shift()!;
    if (done.has(name)) continue;
    done.add(name);
    const decl = typeDeclByName.get(name);
    if (!decl) continue;
    const type = checker.getTypeAtLocation(decl);
    const fields: CodeFieldDecl[] = [];
    const nested = new Set<string>();
    flatten(type, "", 0, fields, nested, name);
    const sf = decl.getSourceFile();
    types.push({ name, file: rel(rootDir, sf.fileName), line: lineOf(sf, decl), fields });
  }

  // ------------------------------------------------------------------ rules / blueprint
  let rules = parseFirestoreRules("");
  if (options.rulesFile && fs.existsSync(options.rulesFile)) {
    rules = parseFirestoreRules(fs.readFileSync(options.rulesFile, "utf8"));
  } else notes.push("firestore.rules não encontrado");

  const blueprint: BlueprintEntity[] = [];
  if (options.blueprintFile && fs.existsSync(options.blueprintFile)) {
    try {
      const raw = JSON.parse(fs.readFileSync(options.blueprintFile, "utf8"));
      for (const [name, ent] of Object.entries<any>(raw?.entities || {})) {
        const properties: BlueprintEntity["properties"] = {};
        for (const [p, def] of Object.entries<any>(ent?.properties || {})) {
          properties[p] = {
            type: String(def?.type || "unknown"),
            format: def?.format ?? null,
            enum: Array.isArray(def?.enum) ? def.enum.map(String) : null,
          };
        }
        blueprint.push({
          name,
          description: String(ent?.description || ""),
          properties,
          required: Array.isArray(ent?.required) ? ent.required.map(String) : [],
        });
      }
    } catch (err) {
      notes.push(`firebase-blueprint.json inválido: ${(err as Error).message}`);
    }
  }

  // Usos de campos só para tipos de dados (raiz ou aninhados) — reduz ruído.
  const usages: CodeFieldUsage[] = [];
  const seenUsage = new Set<string>();
  const pushUsage = (u: CodeFieldUsage) => {
    const k = `${u.type_name}|${u.field}|${u.access}|${u.file}|${u.symbol}`;
    if (seenUsage.has(k)) return;
    seenUsage.add(k);
    usages.push(u);
  };
  for (const u of fieldUsages.values()) {
    if (done.has(u.type_name)) pushUsage(u);
    for (const n of nestedOf[u.type_name] || []) pushUsage({ ...u, type_name: n.root, field: `${n.prefix}${u.field}` });
  }

  const usedSymbols = new Set<string>();
  for (const c of calls.values()) {
    usedSymbols.add(c.from);
    usedSymbols.add(c.to);
  }
  for (const o of operations) if (o.symbol) usedSymbols.add(o.symbol);
  for (const u of usages) if (u.symbol) usedSymbols.add(u.symbol);

  return {
    schema_version: CODE_MODEL_SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    git_commit: options.gitCommit ?? null,
    files_scanned: files.length,
    types: types.sort((a, b) => a.name.localeCompare(b.name)),
    collection_types: Object.fromEntries(
      Object.entries(collectionTypes).map(([k, v]) => [k, [...v].sort()])
    ),
    operations,
    field_usages: usages,
    symbols: [...symbols.values()].filter((s) => usedSymbols.has(s.id)),
    calls: [...calls.values()],
    api_routes: apiRoutes,
    fetch_calls: fetchCalls,
    rules,
    blueprint,
    notes: [...new Set(notes)].slice(0, 200),
  };
}
