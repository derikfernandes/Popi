import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  chaveCache,
  escopoDeCache,
  normalizarVersoes,
  PONTOS_DE_ESCRITA,
  versaoBate,
} from "./orgMetaVersoes.ts";
import { idbGet, idbLimparTudo, idbLimparUsuario, idbSet } from "./idbCache.ts";
import {
  compactarJson,
  descompactarJson,
  fatiarBytes,
  juntarFatias,
  LIMITE_CHUNK_BYTES,
} from "./snapshotGzip.ts";
import type { CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo.ts";
import { emptyCatalogoPorTipo } from "./catalogoEntidades.ts";

function entidade(parcial: Partial<EntidadeCatalogo> & Pick<EntidadeCatalogo, "id" | "nome" | "status_registro">): EntidadeCatalogo {
  return {
    tipo: "setor",
    organizacao_id: "org-prefeitura-sjc",
    nome_normalizado: parcial.nome.toLowerCase(),
    sinonimos: [],
    sinonimos_normalizados: [],
    definicao: "",
    popi_ids: [],
    secretaria_ids: ["sec-a"],
    total_popis: 0,
    validacao: {
      status: "pendente",
      validado_por_uid: null,
      validado_por_nome: null,
      validado_em: null,
      observacao: null,
      origem: null,
    },
    criado_em: "2026-01-01T00:00:00.000Z",
    atualizado_em: "2026-01-01T00:00:00.000Z",
    atualizado_por: "u1",
    versao_schema: 1,
    ...parcial,
  } as EntidadeCatalogo;
}

async function main() {
  // Hit de versão: mesma versão reaproveita; versão nova invalida.
  assert.equal(versaoBate(3, 3), true);
  assert.equal(versaoBate(3, 4), false);
  assert.equal(versaoBate(0, 0), false);
  assert.equal(versaoBate(undefined, 2), false);

  // Fallback conceitual: documento ausente não produz versão utilizável.
  const ausente = normalizarVersoes(null);
  assert.equal(ausente.catalogo_versao, 0);
  assert.equal(versaoBate(1, ausente.catalogo_versao), false);

  // Escopo admin vs membro restrito.
  assert.equal(escopoDeCache({ admin: true, secretariaIds: ["sec-b", "sec-a"] }), "admin");
  assert.equal(escopoDeCache({ admin: false, secretariaIds: ["sec-b", "sec-a"] }), "membro:sec-a,sec-b");
  assert.notEqual(
    escopoDeCache({ admin: false, secretariaIds: ["sec-a"] }),
    escopoDeCache({ admin: true })
  );

  // Isolamento entre organizações e usuários.
  const chaveSjc = chaveCache({ uid: "u1", orgId: "org-prefeitura-sjc", escopo: "admin", tipo: "catalogo" });
  const chaveEmp = chaveCache({ uid: "u1", orgId: "org-emplog-mxjng87z", escopo: "admin", tipo: "catalogo" });
  const chaveOutro = chaveCache({ uid: "u2", orgId: "org-prefeitura-sjc", escopo: "admin", tipo: "catalogo" });
  assert.notEqual(chaveSjc, chaveEmp);
  assert.notEqual(chaveSjc, chaveOutro);

  await idbLimparTudo();
  await idbSet({
    chave: chaveSjc,
    uid: "u1",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo",
    versao: 4,
    dados: { ok: true },
    salvoEm: Date.now(),
  });
  const hit = await idbGet<{ ok: boolean }>(chaveSjc);
  assert.equal(hit?.versao, 4);
  assert.equal(hit?.dados.ok, true);
  assert.equal(await idbGet(chaveEmp), null);

  // Miss quando a versão muda: o registro antigo continua no IDB, mas a versão não bate.
  assert.equal(versaoBate(hit?.versao, 5), false);

  // Logout limpa o cache do usuário.
  await idbLimparUsuario("u1");
  assert.equal(await idbGet(chaveSjc), null);

  // Snapshot gzip inclui mescladas e arquivadas e volta idêntico.
  const catalogo: CatalogoPorTipo = emptyCatalogoPorTipo();
  catalogo.setor = [
    entidade({ id: "s1", nome: "Ativo", status_registro: "ativo" }),
    entidade({ id: "s2", nome: "Arquivo", status_registro: "arquivado" }),
    entidade({
      id: "s3",
      nome: "Mesclado",
      status_registro: "mesclado",
      mesclado_em: { tipo: "setor", id: "s1" },
    }),
  ];
  const gzip = await compactarJson(catalogo);
  const volta = await descompactarJson<CatalogoPorTipo>(gzip);
  assert.equal(volta.setor.length, 3);
  assert.equal(volta.setor.some((e) => e.status_registro === "arquivado"), true);
  assert.equal(volta.setor.some((e) => e.status_registro === "mesclado"), true);

  // Chunking quando o gzip passa do limite.
  const grande = new Uint8Array(LIMITE_CHUNK_BYTES + 50);
  grande.fill(7);
  const fatias = fatiarBytes(grande, LIMITE_CHUNK_BYTES);
  assert.equal(fatias.length, 2);
  assert.equal(fatias[0].bytes.byteLength, LIMITE_CHUNK_BYTES);
  const junto = juntarFatias(fatias);
  assert.equal(junto.byteLength, grande.byteLength);
  assert.equal(junto[0], 7);

  // Todo ponto de escrita listado chama o bump de versão.
  const raiz = resolve(process.cwd());
  for (const ponto of PONTOS_DE_ESCRITA) {
    const fonte = readFileSync(resolve(raiz, ponto.arquivo), "utf8");
    const idx = fonte.indexOf(`function ${ponto.simbolo}`) >= 0
      ? fonte.indexOf(`function ${ponto.simbolo}`)
      : fonte.indexOf(`async function ${ponto.simbolo}`);
    const idxExport = fonte.indexOf(`export async function ${ponto.simbolo}`);
    const inicio = idxExport >= 0 ? idxExport : idx;
    assert.ok(inicio >= 0, `não achei ${ponto.simbolo} em ${ponto.arquivo}`);
    const trecho = fonte.slice(inicio, inicio + 8000);
    assert.ok(
      trecho.includes("bumpVersoesOrganizacao"),
      `${ponto.simbolo} em ${ponto.arquivo} não chama bumpVersoesOrganizacao`
    );
    for (const campo of ponto.campos) {
      assert.ok(trecho.includes(campo), `${ponto.simbolo} deveria subir ${campo}`);
    }
  }

  // Troca de org: chaves diferentes não vazam.
  await idbSet({
    chave: chaveSjc,
    uid: "u1",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo",
    versao: 1,
    dados: { org: "sjc" },
    salvoEm: Date.now(),
  });
  await idbSet({
    chave: chaveEmp,
    uid: "u1",
    orgId: "org-emplog-mxjng87z",
    escopo: "admin",
    tipo: "catalogo",
    versao: 1,
    dados: { org: "emp" },
    salvoEm: Date.now(),
  });
  assert.equal((await idbGet<{ org: string }>(chaveSjc))?.dados.org, "sjc");
  assert.equal((await idbGet<{ org: string }>(chaveEmp))?.dados.org, "emp");

  console.log("cacheLeituras: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
