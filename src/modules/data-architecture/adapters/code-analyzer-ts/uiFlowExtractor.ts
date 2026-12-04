/**
 * Extrai símbolos de UI (páginas/componentes/contextos/serviços),
 * chamadas fetch('/api/...') e referências a propriedades/campos conhecidos.
 * Roda apenas em Node/CLI — nunca no browser.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type {
  StaticFetchCall,
  StaticPropertyUsage,
  StaticUiSymbol,
} from "../../core/ports/codeAnalyzer.port.js";

function getStringLiteral(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node) && node.head) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      out += "{id}";
      out += span.literal.text;
    }
    return out;
  }
  return null;
}

function findEnclosingFunctionName(node: ts.Node): string | null {
  let current: ts.Node | undefined = node;
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
    if (ts.isMethodDeclaration(current) && current.name) return current.name.getText();
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) {
      return current.name.text;
    }
    if (ts.isFunctionExpression(current) || ts.isArrowFunction(current)) {
      const parent = current.parent;
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
        return parent.name.text;
      }
    }
    current = current.parent;
  }
  return null;
}

function classifyUiKind(
  relPath: string
): StaticUiSymbol["kind"] | null {
  const p = relPath.replace(/\\/g, "/");
  if (p.startsWith("src/pages/")) return "page";
  if (p.startsWith("src/contexts/")) return "context";
  if (
    p.startsWith("src/services/") ||
    p === "src/firebaseSync.ts" ||
    p === "src/firebaseIntelligenceSync.ts" ||
    p.endsWith("Sync.ts")
  ) {
    return "service";
  }
  if (p.startsWith("src/components/")) return "component";
  return null;
}

function isPascalCase(name: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/.test(name);
}

export function extractUiSymbolsFromSource(
  sourceText: string,
  filePath: string
): StaticUiSymbol[] {
  const kind = classifyUiKind(filePath);
  if (!kind) return [];

  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const out: StaticUiSymbol[] = [];
  const seen = new Set<string>();

  const push = (symbol_name: string, export_name: string | null, line: number) => {
    const key = `${symbol_name}|${export_name || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      symbol_name,
      kind,
      file_path: filePath,
      export_name,
      line,
    });
  };

  const visit = (node: ts.Node) => {
    // export default function Foo / export function Foo
    if (ts.isFunctionDeclaration(node) && node.name && isPascalCase(node.name.text)) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      const isDefault = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      push(node.name.text, isDefault ? "default" : node.name.text, line);
    }

    // export const Foo = (...) => / function
    if (
      ts.isVariableStatement(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !isPascalCase(decl.name.text)) continue;
        const init = decl.initializer;
        if (
          init &&
          (ts.isArrowFunction(init) ||
            ts.isFunctionExpression(init) ||
            ts.isCallExpression(init))
        ) {
          const line =
            sourceFile.getLineAndCharacterOfPosition(decl.getStart(sourceFile)).line + 1;
          push(decl.name.text, decl.name.text, line);
        }
      }
    }

    // export default Foo (identifier)
    if (ts.isExportAssignment(node) && !node.isExportEquals && ts.isIdentifier(node.expression)) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      push(node.expression.text, "default", line);
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  // Fallback: arquivo PascalCase sem export detectado → usa nome do arquivo
  if (out.length === 0) {
    const base = path.basename(filePath).replace(/\.[tj]sx?$/, "");
    if (isPascalCase(base) || kind === "service" || kind === "context") {
      push(base, kind === "page" || kind === "component" ? "default" : base, 1);
    }
  }

  return out;
}

function inferMethodFromCallee(calleeName: string): string | null {
  const lower = calleeName.toLowerCase();
  if (lower.includes("post")) return "POST";
  if (lower.includes("put")) return "PUT";
  if (lower.includes("patch")) return "PATCH";
  if (lower.includes("delete")) return "DELETE";
  if (lower.includes("get")) return "GET";
  return null;
}

export function extractFetchCallsFromSource(
  sourceText: string,
  filePath: string
): StaticFetchCall[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const out: StaticFetchCall[] = [];
  const seen = new Set<string>();

  const pushCall = (apiPathRaw: string, method: string | null, node: ts.Node) => {
    const api_path = (apiPathRaw.startsWith("http")
      ? apiPathRaw.replace(/^https?:\/\/[^/]+/, "")
      : apiPathRaw
    ).split("?")[0];
    if (!api_path.includes("/api/")) return;
    const line =
      sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const key = `${api_path}|${method || ""}|${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      method,
      api_path,
      file_path: filePath,
      function_name: findEnclosingFunctionName(node),
      line,
    });
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      let calleeName: string | null = null;
      if (ts.isIdentifier(node.expression)) calleeName = node.expression.text;
      else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
        calleeName = node.expression.name.text;
      }

      // fetch('/api/...') ou postJson('/api/...', ...) / getJson(...)
      if (calleeName && node.arguments.length > 0) {
        const url = getStringLiteral(node.arguments[0]);
        if (url && url.includes("/api/")) {
          let method: string | null = inferMethodFromCallee(calleeName);
          if (calleeName === "fetch") {
            method = null;
            const opts = node.arguments[1];
            if (opts && ts.isObjectLiteralExpression(opts)) {
              for (const prop of opts.properties) {
                if (
                  ts.isPropertyAssignment(prop) &&
                  ((ts.isIdentifier(prop.name) && prop.name.text === "method") ||
                    (ts.isStringLiteral(prop.name) && prop.name.text === "method"))
                ) {
                  method = getStringLiteral(prop.initializer);
                }
              }
            }
          }
          pushCall(url, method, node);
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return out;
}

const DEFAULT_TRACKED_PROPERTIES = [
  "secretaria_id",
  "secretaria_ids",
  "secretaria_name",
  "popi_id",
  "source_popi_ids",
  "focus_popi_id",
  "created_by",
  "created_by_email",
  "created_by_name",
  "updated_by",
  "passo_a_passo",
  "metas_indicadores",
  "participants",
  "norma_orientadora",
  "final_markdown",
  "flowchart_tobe_flow_mermaid",
  "flowchart_tobe_system_mermaid",
  "scope_key",
  "embedding",
  "source_hash",
];

export function extractPropertyUsagesFromSource(
  sourceText: string,
  filePath: string,
  trackedProperties: string[] = DEFAULT_TRACKED_PROPERTIES
): StaticPropertyUsage[] {
  const tracked = new Set(trackedProperties);
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const out: StaticPropertyUsage[] = [];
  const seen = new Set<string>();

  const push = (usage: StaticPropertyUsage) => {
    const key = `${usage.property_name}|${usage.file_path}|${usage.line}|${usage.access_kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(usage);
  };

  const visit = (node: ts.Node) => {
    // obj.secretaria_id / obj?.passo_a_passo
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.name) &&
      tracked.has(node.name.text)
    ) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      push({
        property_name: node.name.text,
        file_path: filePath,
        function_name: findEnclosingFunctionName(node),
        symbol_name: findEnclosingFunctionName(node),
        line,
        access_kind: "property_access",
      });
    }

    // { secretaria_id: ... } / { passo_a_passo }
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      let name: string | null = null;
      if (ts.isIdentifier(node.name)) name = node.name.text;
      else if (ts.isStringLiteral(node.name)) name = node.name.text;
      if (name && tracked.has(name)) {
        const line =
          sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        push({
          property_name: name,
          file_path: filePath,
          function_name: findEnclosingFunctionName(node),
          symbol_name: findEnclosingFunctionName(node),
          line,
          access_kind: "object_key",
        });
      }
    }

    // JSX prop secretaria_id={...}
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && tracked.has(node.name.text)) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      push({
        property_name: node.name.text,
        file_path: filePath,
        function_name: findEnclosingFunctionName(node),
        symbol_name: findEnclosingFunctionName(node),
        line,
        access_kind: "jsx_prop",
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return out;
}

export function extractUiFlowFromFiles(
  rootDir: string,
  absoluteFiles: string[],
  trackedProperties?: string[]
): {
  uiSymbols: StaticUiSymbol[];
  fetchCalls: StaticFetchCall[];
  propertyUsages: StaticPropertyUsage[];
} {
  const uiSymbols: StaticUiSymbol[] = [];
  const fetchCalls: StaticFetchCall[] = [];
  const propertyUsages: StaticPropertyUsage[] = [];

  for (const abs of absoluteFiles) {
    const rel = path.relative(rootDir, abs).replace(/\\/g, "/");
    const text = fs.readFileSync(abs, "utf8");
    uiSymbols.push(
      ...extractUiSymbolsFromSource(text, rel).map((s) => ({ ...s, file_path: rel }))
    );
    fetchCalls.push(
      ...extractFetchCallsFromSource(text, rel).map((c) => ({ ...c, file_path: rel }))
    );
    // Propriedades: foca em src/ e api/ (não em generated/)
    if (rel.startsWith("src/") || rel.startsWith("api/")) {
      propertyUsages.push(
        ...extractPropertyUsagesFromSource(text, rel, trackedProperties).map((u) => ({
          ...u,
          file_path: rel,
        }))
      );
    }
  }

  return { uiSymbols, fetchCalls, propertyUsages };
}

export { DEFAULT_TRACKED_PROPERTIES };
