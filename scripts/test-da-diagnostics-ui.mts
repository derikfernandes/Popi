#!/usr/bin/env tsx
/**
 * Smoke da aba Diagnósticos (Fase 4A).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const shell = fs.readFileSync(
  path.join(root, "src/modules/data-architecture/ui/layout/DataArchitectureShell.tsx"),
  "utf8"
);
assert.ok(shell.includes("DiagnosticsTab"), "Shell deve montar DiagnosticsTab");
assert.ok(shell.includes('activeTab === "diagnostics"'));

const ctx = fs.readFileSync(
  path.join(root, "src/modules/data-architecture/ui/context/DataArchitectureContext.tsx"),
  "utf8"
);
assert.ok(ctx.includes('"diagnostics"'));
assert.ok(ctx.includes("enrichSemantics"));
assert.ok(ctx.includes("reviewIssue"));

const tab = fs.readFileSync(
  path.join(root, "src/modules/data-architecture/ui/tabs/DiagnosticsTab.tsx"),
  "utf8"
);
assert.ok(tab.includes("Enriquecer com IA"));
assert.ok(tab.includes("detector_code"));

const api = fs.readFileSync(path.join(root, "api/dataArchitecture.ts"), "utf8");
assert.ok(api.includes("/api/data-architecture/enrich-semantics"));
assert.ok(api.includes("runArchitectureDiagnostics"));

const prompts = fs.readFileSync(path.join(root, "src/constants/defaultPrompts.ts"), "utf8");
assert.ok(prompts.includes("da-semantic-enrichment"));

console.log("OK test-da-diagnostics-ui");
