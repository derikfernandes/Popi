/**
 * Parser declarativo de firestore.rules, firebase-blueprint.json e indexes.
 */
import fs from "node:fs";
import path from "node:path";
import type { StaticRulesMatcher } from "../../core/ports/codeAnalyzer.port.js";

export function parseFirestoreRules(rulesText: string): StaticRulesMatcher[] {
  const matchers: StaticRulesMatcher[] = [];
  const matchRe = /match\s+(\/[^\s{]+)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = matchRe.exec(rulesText)) !== null) {
    const path_pattern = m[1];
    const start = m.index + m[0].length;
    // Janela aproximada até o próximo match no mesmo nível (heurística)
    const window = rulesText.slice(start, start + 800);
    const helpers = Array.from(
      window.matchAll(/\b(is[A-Z]\w+|canAccess\w+|hasProfile|userProfile|isValid\w+)\s*\(/g)
    ).map((x) => x[1]);
    const validators = helpers.filter((h) => h.startsWith("isValid"));
    matchers.push({
      path_pattern,
      helpers_referenced: Array.from(new Set(helpers)),
      validators_referenced: Array.from(new Set(validators)),
    });
  }
  return matchers;
}

export function parseBlueprintEntityNames(blueprintJson: unknown): string[] {
  if (!blueprintJson || typeof blueprintJson !== "object") return [];
  const entities = (blueprintJson as { entities?: Record<string, unknown> }).entities;
  if (!entities || typeof entities !== "object") return [];
  return Object.keys(entities);
}

export function loadProjectStaticArtifacts(rootDir: string): {
  rulesMatchers: StaticRulesMatcher[];
  blueprintEntityNames: string[];
  notes: string[];
} {
  const notes: string[] = [];
  let rulesMatchers: StaticRulesMatcher[] = [];
  let blueprintEntityNames: string[] = [];

  const rulesPath = path.join(rootDir, "firestore.rules");
  if (fs.existsSync(rulesPath)) {
    rulesMatchers = parseFirestoreRules(fs.readFileSync(rulesPath, "utf8"));
  } else {
    notes.push("firestore.rules ausente");
  }

  const blueprintPath = path.join(rootDir, "firebase-blueprint.json");
  if (fs.existsSync(blueprintPath)) {
    try {
      blueprintEntityNames = parseBlueprintEntityNames(
        JSON.parse(fs.readFileSync(blueprintPath, "utf8"))
      );
    } catch (err) {
      notes.push(`falha ao parsear firebase-blueprint.json: ${String(err)}`);
    }
  } else {
    notes.push("firebase-blueprint.json ausente");
  }

  const indexesPath = path.join(rootDir, "firestore.indexes.json");
  if (!fs.existsSync(indexesPath)) {
    notes.push("firestore.indexes.json ausente (índices compostos não verificados)");
  }

  return { rulesMatchers, blueprintEntityNames, notes };
}
