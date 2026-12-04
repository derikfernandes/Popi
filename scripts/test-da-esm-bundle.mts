#!/usr/bin/env tsx
/**
 * Valida bundle ESM do Data Architecture para o serverless Vercel.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import express from "express";

async function run() {
  console.log("1. coverageCalculator import usa extensão .js...");
  const scanner = fs.readFileSync(
    "src/modules/data-architecture/adapters/firestore-admin/firestoreStructureScanner.ts",
    "utf8"
  );
  assert.match(
    scanner,
    /from ["']\.\.\/\.\.\/core\/discovery\/coverageCalculator\.js["']/
  );

  console.log("2. gerando bundle esbuild...");
  const build = spawnSync("npm", ["run", "da:bundle-api"], {
    encoding: "utf8",
    shell: true,
  });
  if (build.status !== 0) {
    console.error(build.stdout, build.stderr);
    throw new Error("da:bundle-api falhou");
  }
  const bundledPath = path.resolve("api/dataArchitecture.bundled.js");
  assert.ok(fs.existsSync(bundledPath), "bundle ausente");
  const bundled = fs.readFileSync(bundledPath, "utf8");
  assert.match(bundled, /registerDataArchitectureRoutes/);
  assert.match(bundled, /computeCoverageMode/);
  assert.doesNotMatch(
    bundled,
    /\/src\/modules\/data-architecture\/core\/discovery\/coverageCalculator["']/
  );

  console.log("3. import do bundle + rota manifest-status → JSON...");
  const mod = await import(pathToFileURL(bundledPath).href);
  assert.equal(typeof mod.registerDataArchitectureRoutes, "function");

  const app = express();
  const router = express.Router();
  mod.registerDataArchitectureRoutes(router, {});
  app.use("/api/data-architecture", router);

  const server = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  try {
    const port = (server.address() as { port: number }).port;
    const res = await fetch(
      `http://127.0.0.1:${port}/api/data-architecture/manifest-status`
    );
    const ctype = res.headers.get("content-type") || "";
    const body = await res.text();
    console.log("   status", res.status, ctype);
    assert.ok(
      ctype.includes("json"),
      `esperava JSON, veio ${ctype}: ${body.slice(0, 200)}`
    );
    assert.notEqual(res.status, 500);
  } finally {
    server.close();
  }

  console.log("OK — esm bundle.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
