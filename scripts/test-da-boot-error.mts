#!/usr/bin/env tsx
/**
 * Garante que falhas text/plain (FUNCTION_INVOCATION_FAILED) e JSON 503
 * com private_key_debug aparecem na mensagem da UI — nunca só "HTTP 500".
 */
import assert from "node:assert/strict";
import { readFetchFailure } from "../src/modules/data-architecture/adapters/firestore-client/firestoreMetadataClient.ts";

function mockResponse(init: {
  status: number;
  body: string;
  headers?: Record<string, string>;
}): Response {
  return new Response(init.body, {
    status: init.status,
    headers: init.headers,
  });
}

async function run() {
  console.log("1. text/plain FUNCTION_INVOCATION_FAILED...");
  {
    const msg = await readFetchFailure(
      mockResponse({
        status: 500,
        body: "An error occurred with this application.\n\nFUNCTION_INVOCATION_FAILED\n",
        headers: {
          "content-type": "text/plain",
          "x-vercel-error": "FUNCTION_INVOCATION_FAILED",
          "x-vercel-id": "iad1::abc",
        },
      })
    );
    assert.match(msg, /FUNCTION_INVOCATION_FAILED/);
    assert.match(msg, /x-vercel-error/);
    assert.match(msg, /content-type=text\/plain/);
    assert.notEqual(msg, "HTTP 500");
  }

  console.log("2. JSON 503 com private_key_debug...");
  {
    const msg = await readFetchFailure(
      mockResponse({
        status: 503,
        body: JSON.stringify({
          error: "FIREBASE_ADMIN_PRIVATE_KEY inválida",
          detail: "PEM markers missing",
          private_key_debug: {
            length: 12,
            starts_with_quote: true,
            has_begin_marker: false,
          },
        }),
        headers: { "content-type": "application/json" },
      })
    );
    assert.match(msg, /FIREBASE_ADMIN_PRIVATE_KEY/);
    assert.match(msg, /PEM markers missing/);
    assert.match(msg, /private_key_debug=/);
    assert.match(msg, /starts_with_quote/);
  }

  console.log("3. Corpo vazio → HTTP status explícito...");
  {
    const msg = await readFetchFailure(
      mockResponse({ status: 500, body: "", headers: { "content-type": "text/plain" } })
    );
    assert.match(msg, /HTTP 500/);
  }

  console.log("OK — readFetchFailure.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
