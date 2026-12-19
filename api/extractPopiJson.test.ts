import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { registerIntelligenceRoutes } from "./intelligence.ts";

const popi = {
  id: "popi-grande-1",
  title: "Protocolo de processo complexo",
  secretaria_id: "sec-1",
  secretaria_name: "Secretaria Teste",
  report_number: "001",
};

const jsonCompleto = {
  summary_digest: "Procedimento de protocolo com conferência e arquivo.",
  entities: [
    {
      local_id: "e1",
      name: "SEI",
      entity_type: "sistema",
      subtype: "",
      description: "Sistema de protocolo.",
      confidence: 0.9,
      source_field: "Q11",
      evidence_snippet: "Registro no SEI.",
    },
  ],
  relations: [
    {
      source_ref: "THIS_POPI",
      target_ref: "e1",
      relation_type: "UTILIZA",
      origin_kind: "documented",
      description: "Usa o SEI.",
      justification: "Declarado em Q11.",
      confidence: 0.9,
      source_field: "Q11",
      evidence_snippet: "Registro no SEI.",
    },
  ],
  improvement_signals: [],
};

const jsonCortado =
  '{"summary_digest":"Procedimento de protocolo com conferência e arquivo.","entities":[{"local_id":"e1","name":"SEI","entity_type":"sistema","subtype":"","description":"Sistema de protocolo usado no atendimento';

async function withServer(
  generate: (params: { contents: any }) => Promise<{ text: string; finishReason?: string | null }>,
  fn: (url: string) => Promise<void>
) {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  registerIntelligenceRoutes(app, {
    getVertexAccessToken: async () => {
      throw new Error("offline");
    },
    renderPrompt: (tpl) => tpl,
    generateContentWithFallback: async (params) => generate(params),
  });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/intelligence/extract-popi`;
  try {
    await fn(url);
  } finally {
    server.close();
  }
}

async function post(url: string) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ popi, inputs: { routine_name: popi.title } }),
  });
}

let ok = 0;
async function check(nome: string, fn: () => Promise<void>) {
  await fn();
  ok++;
  console.log(`  ok  ${nome}`);
}

async function main() {
  console.log("\n== extract-popi JSON cortado ==");

  await check("JSON completo segue 200", async () => {
    await withServer(async () => ({ text: JSON.stringify(jsonCompleto) }), async (url) => {
      const res = await post(url);
      assert.equal(res.status, 200);
      const body = (await res.json()) as any;
      assert.equal(body.entities[0].name, "SEI");
    });
  });

  await check("JSON cortado na 1ª tentativa e completo na 2ª devolve 200", async () => {
    let chamadas = 0;
    await withServer(
      async () => {
        chamadas++;
        if (chamadas === 1) return { text: jsonCortado, finishReason: "MAX_TOKENS" };
        return { text: JSON.stringify(jsonCompleto), finishReason: "STOP" };
      },
      async (url) => {
        const res = await post(url);
        assert.equal(res.status, 200);
        const body = (await res.json()) as any;
        assert.equal(body.entities.length, 1);
        assert.equal(chamadas, 2);
      }
    );
  });

  await check("se a 2ª também vier cortada, repara o JSON e não devolve 500", async () => {
    await withServer(async () => ({ text: jsonCortado, finishReason: "MAX_TOKENS" }), async (url) => {
      const res = await post(url);
      assert.equal(res.status, 200);
      const body = (await res.json()) as any;
      assert.equal(body.entities[0].name, "SEI");
    });
  });

  await check("lixo nas duas tentativas devolve 502 com mensagem clara", async () => {
    await withServer(async () => ({ text: "isto não é json {{{" }), async (url) => {
      const res = await post(url);
      assert.equal(res.status, 502);
      const body = (await res.json()) as { error: string };
      assert.match(body.error, /resposta incompleta/i);
      assert.doesNotMatch(body.error, /Unterminated string/i);
    });
  });

  console.log(`\n${ok} verificações de extract-popi passaram.`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
