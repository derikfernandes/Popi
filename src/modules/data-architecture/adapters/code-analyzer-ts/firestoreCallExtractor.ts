/**
 * Extrai chamadas ao Firebase Firestore SDK e rotas Express via AST.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type {
  StaticApiRoute,
  StaticFirestoreUsage,
} from "../../core/ports/codeAnalyzer.port.js";

function getStringLiteral(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node) && node.head) {
    // Template com substituições: reconstrói com placeholders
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
    if (
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current)
    ) {
      const parent = current.parent;
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
        return parent.name.text;
      }
    }
    current = current.parent;
  }
  return null;
}

function mapCallToOperation(fnName: string): StaticFirestoreUsage["operation"] {
  switch (fnName) {
    case "getDoc":
    case "getDocs":
      return "read";
    case "setDoc":
      return "create";
    case "updateDoc":
      return "update";
    case "deleteDoc":
      return "delete";
    case "query":
    case "where":
      return "query";
    case "collection":
    case "collectionGroup":
    case "doc":
      return "list";
    case "writeBatch":
      return "update";
    default:
      return "unknown";
  }
}

function extractPathFromCollectionArgs(
  args: ts.NodeArray<ts.Expression>
): string | null {
  // collection(db, 'popis') | collection(db, 'popis', id, 'inputs') | doc(db, 'users', uid)
  const parts: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const lit = getStringLiteral(args[i]);
    if (lit != null) parts.push(lit);
    else parts.push("{id}");
  }
  return parts.length ? parts.join("/") : null;
}

export function extractFirestoreUsagesFromSource(
  sourceText: string,
  filePath: string
): StaticFirestoreUsage[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const usages: StaticFirestoreUsage[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const fnName = node.expression.text;
      const firestoreFns = new Set([
        "collection",
        "collectionGroup",
        "doc",
        "getDoc",
        "getDocs",
        "setDoc",
        "updateDoc",
        "deleteDoc",
        "writeBatch",
        "query",
        "where",
      ]);
      if (firestoreFns.has(fnName)) {
        const line =
          sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        let collection_path_literal: string | null = null;
        let is_collection_group = fnName === "collectionGroup";
        const where_fields: string[] = [];

        if (fnName === "collection" || fnName === "doc" || fnName === "collectionGroup") {
          collection_path_literal = extractPathFromCollectionArgs(node.arguments);
          if (fnName === "collectionGroup" && node.arguments[1]) {
            collection_path_literal = getStringLiteral(node.arguments[1]);
          }
        }

        if (fnName === "where" && node.arguments[0]) {
          const field = getStringLiteral(node.arguments[0]);
          if (field) where_fields.push(field);
        }

        usages.push({
          operation: mapCallToOperation(fnName),
          collection_path_literal,
          is_collection_group,
          where_fields,
          file_path: filePath,
          function_name: findEnclosingFunctionName(node),
          line,
        });
      }
    }

    // app.get('/api/...', ...) / app.post(...)
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return usages;
}

export function extractExpressRoutesFromSource(
  sourceText: string,
  filePath: string
): StaticApiRoute[] {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS
  );
  const routes: StaticApiRoute[] = [];

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      ["get", "post", "put", "patch", "delete"].includes(node.expression.name.text)
    ) {
      const method = node.expression.name.text;
      const pathLit = getStringLiteral(node.arguments[0]);
      if (pathLit && pathLit.startsWith("/")) {
        const line =
          sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        routes.push({
          method,
          path: pathLit,
          file_path: filePath,
          line,
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return routes;
}

export function extractFirestoreAndRoutesFromFiles(
  rootDir: string,
  absoluteFiles: string[]
): { usages: StaticFirestoreUsage[]; routes: StaticApiRoute[] } {
  const usages: StaticFirestoreUsage[] = [];
  const routes: StaticApiRoute[] = [];
  for (const abs of absoluteFiles) {
    const rel = path.relative(rootDir, abs).replace(/\\/g, "/");
    const text = fs.readFileSync(abs, "utf8");
    usages.push(
      ...extractFirestoreUsagesFromSource(text, rel).map((u) => ({
        ...u,
        file_path: rel,
      }))
    );
    if (rel.startsWith("api/") || rel === "server.ts") {
      routes.push(
        ...extractExpressRoutesFromSource(text, rel).map((r) => ({
          ...r,
          file_path: rel,
        }))
      );
    }
  }
  return { usages, routes };
}
