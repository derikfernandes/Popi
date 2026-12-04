/**
 * Scanner AST via TypeScript Compiler API.
 * Extrai interfaces/types e declarações de propriedades (incluindo aninhadas).
 * Roda apenas em Node/CLI — nunca no browser.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type {
  StaticFieldDecl,
  StaticTsEntity,
} from "../../core/ports/codeAnalyzer.port.js";
import type { StructuralKind } from "../../core/model/metadata.types.js";

function isExcluded(relPath: string, excludedGlobs: string[]): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  return excludedGlobs.some((glob) => {
    if (glob.endsWith("/**")) {
      const prefix = glob.slice(0, -3);
      return normalized === prefix || normalized.startsWith(prefix + "/");
    }
    if (glob.includes("*")) {
      const re = new RegExp(
        "^" +
          glob
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/\*\*/g, ".*")
            .replace(/\*/g, "[^/]*") +
          "$"
      );
      return re.test(normalized);
    }
    return normalized === glob || normalized.startsWith(glob);
  });
}

function collectSourceFiles(rootDir: string, excludedGlobs: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
        continue;
      }
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, "/");
      if (isExcluded(rel, excludedGlobs)) continue;
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        out.push(full);
      }
    }
  };
  walk(rootDir);
  return out;
}

function typeNodeToString(typeNode: ts.TypeNode | undefined): string {
  if (!typeNode) return "unknown";
  try {
    const text = typeNode.getText();
    if (text) return text;
  } catch {
    /* nós sintéticos sem SourceFile */
  }
  return ts.SyntaxKind[typeNode.kind] || "unknown";
}

function classifyStructural(
  typeNode: ts.TypeNode | undefined
): { kind: StructuralKind; elementType?: ts.TypeNode; objectType?: ts.TypeLiteralNode } {
  if (!typeNode) return { kind: "scalar" };

  if (ts.isUnionTypeNode(typeNode)) {
    const nonNull = typeNode.types.filter(
      (t) =>
        !(
          t.kind === ts.SyntaxKind.NullKeyword ||
          t.kind === ts.SyntaxKind.UndefinedKeyword ||
          (ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword)
        )
    );
    if (nonNull.length === 1) return classifyStructural(nonNull[0]);
    return { kind: "scalar" };
  }

  if (ts.isArrayTypeNode(typeNode)) {
    const el = typeNode.elementType;
    if (ts.isTypeLiteralNode(el) || ts.isTypeReferenceNode(el)) {
      return { kind: "array_of_objects", elementType: el };
    }
    return { kind: "array_of_scalars", elementType: el };
  }

  if (
    ts.isTypeReferenceNode(typeNode) &&
    ts.isIdentifier(typeNode.typeName) &&
    typeNode.typeName.text === "Array" &&
    typeNode.typeArguments?.[0]
  ) {
    const el = typeNode.typeArguments[0];
    if (ts.isTypeLiteralNode(el) || ts.isTypeReferenceNode(el)) {
      return { kind: "array_of_objects", elementType: el };
    }
    return { kind: "array_of_scalars", elementType: el };
  }

  if (ts.isTypeLiteralNode(typeNode)) {
    return { kind: "nested_object", objectType: typeNode };
  }

  if (
    ts.isTypeReferenceNode(typeNode) &&
    ts.isIdentifier(typeNode.typeName) &&
    typeNode.typeName.text === "Record"
  ) {
    return { kind: "map" };
  }

  return { kind: "scalar" };
}

function isNullable(typeNode: ts.TypeNode | undefined): boolean {
  if (!typeNode || !ts.isUnionTypeNode(typeNode)) return false;
  return typeNode.types.some(
    (t) =>
      t.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword)
  );
}

function extractFieldsFromMembers(
  members: ts.NodeArray<ts.TypeElement> | readonly ts.TypeElement[],
  sourceFile: ts.SourceFile,
  relPath: string,
  typeAliasResolver: (name: string) => {
    typeNode?: ts.TypeNode;
    members?: readonly ts.TypeElement[];
  },
  depth = 0
): StaticFieldDecl[] {
  if (depth > 4) return [];
  const fields: StaticFieldDecl[] = [];

  for (const member of members) {
    if (!ts.isPropertySignature(member) || !member.name) continue;
    const name = member.name.getText(sourceFile).replace(/['"]/g, "");
    const optional = !!member.questionToken;
    const nullable = isNullable(member.type);
    const classified = classifyStructural(member.type);
    const line =
      sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile)).line + 1;

    const field: StaticFieldDecl = {
      name,
      ts_type: typeNodeToString(member.type),
      optional,
      nullable,
      structural_kind: classified.kind,
      evidence: {
        kind: "typescript",
        path: relPath,
        line,
        detail: `property ${name}: ${typeNodeToString(member.type)}`,
      },
    };

    if (classified.kind === "nested_object" && classified.objectType) {
      field.nested = extractFieldsFromMembers(
        classified.objectType.members,
        sourceFile,
        relPath,
        typeAliasResolver,
        depth + 1
      );
    } else if (classified.kind === "array_of_objects" && classified.elementType) {
      const el = classified.elementType;
      if (ts.isTypeLiteralNode(el)) {
        field.nested = extractFieldsFromMembers(
          el.members,
          sourceFile,
          relPath,
          typeAliasResolver,
          depth + 1
        );
      } else if (ts.isTypeReferenceNode(el) && ts.isIdentifier(el.typeName)) {
        const resolved = typeAliasResolver(el.typeName.text);
        if (resolved.typeNode && ts.isTypeLiteralNode(resolved.typeNode)) {
          field.nested = extractFieldsFromMembers(
            resolved.typeNode.members,
            sourceFile,
            relPath,
            typeAliasResolver,
            depth + 1
          );
        } else if (resolved.members) {
          field.nested = extractFieldsFromMembers(
            resolved.members,
            sourceFile,
            relPath,
            typeAliasResolver,
            depth + 1
          );
        } else {
          field.nested = [
            {
              name: "_ref",
              ts_type: el.typeName.text,
              optional: false,
              nullable: false,
              structural_kind: "scalar",
              evidence: {
                kind: "typescript",
                path: relPath,
                line,
                detail: `array item type ref ${el.typeName.text}`,
              },
            },
          ];
        }
      }
    }

    fields.push(field);
  }

  return fields;
}

function buildTypeAliasResolver(
  sourceFile: ts.SourceFile
): (name: string) => { typeNode?: ts.TypeNode; members?: readonly ts.TypeElement[] } {
  const map = new Map<string, ts.TypeNode>();
  const interfaceMembers = new Map<string, readonly ts.TypeElement[]>();

  const visit = (node: ts.Node) => {
    if (ts.isTypeAliasDeclaration(node) && node.type) {
      map.set(node.name.text, node.type);
    } else if (ts.isInterfaceDeclaration(node)) {
      interfaceMembers.set(node.name.text, node.members);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return (name: string) => {
    if (map.has(name)) return { typeNode: map.get(name) };
    const members = interfaceMembers.get(name);
    if (members) return { members };
    return {};
  };
}

function extractEntitiesFromFile(
  sourceFile: ts.SourceFile,
  rootDir: string
): StaticTsEntity[] {
  const relPath = path.relative(rootDir, sourceFile.fileName).replace(/\\/g, "/");
  const resolver = buildTypeAliasResolver(sourceFile);
  const entities: StaticTsEntity[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isInterfaceDeclaration(node)) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      entities.push({
        symbol_name: node.name.text,
        kind: "interface",
        file_path: relPath,
        fields: extractFieldsFromMembers(
          node.members,
          sourceFile,
          relPath,
          resolver
        ),
        evidence: {
          kind: "typescript",
          path: relPath,
          line,
          detail: `interface ${node.name.text}`,
        },
      });
    } else if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) {
      const line =
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
      entities.push({
        symbol_name: node.name.text,
        kind: "type",
        file_path: relPath,
        fields: extractFieldsFromMembers(
          node.type.members,
          sourceFile,
          relPath,
          resolver
        ),
        evidence: {
          kind: "typescript",
          path: relPath,
          line,
          detail: `type ${node.name.text}`,
        },
      });
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return entities;
}

export function scanTsProgram(options: {
  rootDir: string;
  excludedGlobs: string[];
  includePathPrefixes?: string[];
}): StaticTsEntity[] {
  const allFiles = collectSourceFiles(options.rootDir, options.excludedGlobs);
  const files = options.includePathPrefixes?.length
    ? allFiles.filter((f) => {
        const rel = path.relative(options.rootDir, f).replace(/\\/g, "/");
        return options.includePathPrefixes!.some(
          (p) => rel === p || rel.startsWith(p.replace(/\/$/, "") + "/") || rel.startsWith(p)
        );
      })
    : allFiles;

  const program = ts.createProgram({
    rootNames: files,
    options: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      allowJs: false,
      noEmit: true,
    },
  });

  const entities: StaticTsEntity[] = [];
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    const rel = path.relative(options.rootDir, sf.fileName).replace(/\\/g, "/");
    if (rel.startsWith("..")) continue;
    if (isExcluded(rel, options.excludedGlobs)) continue;
    if (
      options.includePathPrefixes?.length &&
      !options.includePathPrefixes.some(
        (p) => rel === p || rel.startsWith(p.replace(/\/$/, "") + "/") || rel.startsWith(p)
      )
    ) {
      continue;
    }
    entities.push(...extractEntitiesFromFile(sf, options.rootDir));
  }

  return entities;
}

export function listProjectSourceFiles(
  rootDir: string,
  excludedGlobs: string[]
): string[] {
  return collectSourceFiles(rootDir, excludedGlobs);
}
