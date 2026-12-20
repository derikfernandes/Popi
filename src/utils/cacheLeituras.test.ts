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
import { lerColecaoComCache, type DependenciasLeituraCache } from "./leituraCacheada.ts";
import type { LeituraVersoes, VersoesOrganizacao } from "./orgMetaVersoes.ts";
import { versoesZeradas } from "./orgMetaVersoes.ts";
import type { RegistroCache } from "./idbCache.ts";
import type { UserProfile } from "../types.ts";
import {
  podeUsarCacheLocalDePrompts,
  resolverPromptsComCache,
} from "./promptsCache.ts";
import {
  limparEstadoVersoesParaTeste,
  marcarVersoesNaoConfiaveis,
  versaoNaoConfiavel,
} from "./versoesCacheEstado.ts";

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
    const sobeVersao =
      trecho.includes("bumpVersoesOrganizacao") ||
      trecho.includes("anexarBumpNoBatch") ||
      trecho.includes("anexarBumpNaTransacao") ||
      trecho.includes("executarEscritaComBump") ||
      trecho.includes("anexarBumpFusao") ||
      trecho.includes("catalogo_versao: increment");
    assert.ok(sobeVersao, `${ponto.simbolo} em ${ponto.arquivo} não sobe a versão`);
    for (const campo of ponto.campos) {
      const cobreCampo = trecho.includes(campo) || trecho.includes("anexarBumpFusao");
      assert.ok(cobreCampo, `${ponto.simbolo} deveria subir ${campo}`);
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

  // Fluxo de lerColecaoComCache: hit, miss e fallback.
  const perfilAdmin = { uid: "u-cache", active: true, role: "admin" } as UserProfile;
  const acesso = { uid: "u-cache", perfil: perfilAdmin, membro: null };

  function versoesOk(catalogo: number): LeituraVersoes {
    const versoes: VersoesOrganizacao = { ...versoesZeradas(), catalogo_versao: catalogo };
    return { status: "ok", versoes };
  }

  function depsDeTeste(opts: {
    leitura: LeituraVersoes;
    idb?: Map<string, RegistroCache>;
    incerto?: boolean;
  }): DependenciasLeituraCache & { idb: Map<string, RegistroCache> } {
    const idb = opts.idb ?? new Map<string, RegistroCache>();
    return {
      idb,
      lerVersoes: async () => opts.leitura,
      lerIdb: async <T,>(chave: string) => (idb.get(chave) as RegistroCache<T> | undefined) ?? null,
      gravarIdb: async (registro) => {
        idb.set(registro.chave, registro);
      },
      lerSnapshot: async () => null,
      versaoNaoConfiavel: () => !!opts.incerto,
    };
  }

  let leituras = 0;
  const carregar = async () => {
    leituras += 1;
    return { itens: ["fresco"] };
  };

  const hitDeps = depsDeTeste({ leitura: versoesOk(3) });
  const chaveHit = "u-cache|org-prefeitura-sjc|admin|catalogo-hit";
  hitDeps.idb.set(chaveHit, {
    chave: chaveHit,
    uid: "u-cache",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo-hit",
    versao: 3,
    dados: { itens: ["cache"] },
    salvoEm: Date.now(),
  });
  leituras = 0;
  const hitFluxo = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-hit",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    hitDeps
  );
  assert.equal(hitFluxo.origem, "idb");
  assert.equal(hitFluxo.leiturasColecao, false);
  assert.deepEqual(hitFluxo.dados, { itens: ["cache"] });
  assert.equal(leituras, 0);

  const missDeps = depsDeTeste({ leitura: versoesOk(4), idb: hitDeps.idb });
  leituras = 0;
  const missFluxo = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-hit",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    missDeps
  );
  assert.equal(missFluxo.origem, "firestore");
  assert.equal(missFluxo.leiturasColecao, true);
  assert.deepEqual(missFluxo.dados, { itens: ["fresco"] });
  assert.equal(leituras, 1);

  leituras = 0;
  const fallbackAusente = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-ausente",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    depsDeTeste({ leitura: { status: "ausente" } })
  );
  assert.equal(fallbackAusente.origem, "firestore-sem-versao");
  assert.equal(fallbackAusente.leiturasColecao, true);
  assert.equal(leituras, 1);

  leituras = 0;
  const negado = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-negado",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    depsDeTeste({ leitura: { status: "negado" } })
  );
  assert.equal(negado.origem, "firestore-sem-versao");
  assert.equal(negado.leiturasColecao, true);
  assert.equal(leituras, 1);

  // Versão antiga depois de bump falho não vale como hit.
  limparEstadoVersoesParaTeste();
  marcarVersoesNaoConfiaveis("org-prefeitura-sjc", ["catalogo_versao"]);
  assert.equal(versaoNaoConfiavel("org-prefeitura-sjc", "catalogo_versao"), true);
  const sujoDeps = depsDeTeste({ leitura: versoesOk(3), idb: hitDeps.idb, incerto: true });
  leituras = 0;
  const sujo = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-hit",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    sujoDeps
  );
  assert.equal(sujo.leiturasColecao, true);
  assert.equal(leituras, 1);
  limparEstadoVersoesParaTeste();

  const versoesPrompts = (promptsVersao: number): LeituraVersoes => ({
    status: "ok",
    versoes: { ...versoesZeradas(), prompts_versao: promptsVersao },
  });
  assert.equal(
    podeUsarCacheLocalDePrompts({
      temCacheLocal: true,
      versaoLocal: 2,
      leitura: versoesPrompts(2),
      versaoSuja: false,
    }),
    true
  );
  assert.equal(
    podeUsarCacheLocalDePrompts({
      temCacheLocal: true,
      versaoLocal: 2,
      leitura: versoesPrompts(3),
      versaoSuja: false,
    }),
    false
  );

  let leuPrompts = 0;
  const orgsLidas: string[] = [];
  // A org que não estava ativa no save não pode servir prompt velho só porque a versão local bate.
  const outraOrg = await resolverPromptsComCache({
    orgId: "org-emplog-mxjng87z",
    cacheLocal: { geracao: "local" },
    versaoLocal: 2,
    versaoSuja: false,
    lerVersoes: async (orgId) => {
      orgsLidas.push(orgId);
      return versoesPrompts(2);
    },
    lerPrompts: async () => {
      leuPrompts += 1;
      return { geracao: "nuvem" };
    },
  });
  assert.deepEqual(orgsLidas, ["org-emplog-mxjng87z"]);
  assert.equal(outraOrg.leuDocumentoPrompts, true);
  assert.equal(leuPrompts, 1);
  assert.deepEqual(outraOrg.prompts, { geracao: "nuvem" });

  leuPrompts = 0;
  const missPrompts = await resolverPromptsComCache({
    orgId: "org-prefeitura-sjc",
    cacheLocal: { geracao: "local" },
    versaoLocal: 2,
    versaoSuja: false,
    lerVersoes: async () => versoesPrompts(3),
    lerPrompts: async () => {
      leuPrompts += 1;
      return { geracao: "nuvem" };
    },
  });
  assert.equal(missPrompts.leuDocumentoPrompts, true);
  assert.equal(leuPrompts, 1);
  assert.deepEqual(missPrompts.prompts, { geracao: "nuvem" });

  for (const status of ["ausente", "negado"] as const) {
    leuPrompts = 0;
    const fallback = await resolverPromptsComCache({
      orgId: "org-prefeitura-sjc",
      cacheLocal: { geracao: "local" },
      versaoLocal: 2,
      versaoSuja: false,
      lerVersoes: async () => ({ status }),
      lerPrompts: async () => {
        leuPrompts += 1;
        return { geracao: "nuvem" };
      },
    });
    assert.equal(fallback.origem, "firestore-sem-versao");
    assert.equal(fallback.leuDocumentoPrompts, true);
    assert.equal(leuPrompts, 1);
  }

  const catalogoFonte = readFileSync(resolve(process.cwd(), "src/contexts/CatalogoContext.tsx"), "utf8");
  assert.equal(catalogoFonte.includes("if (!solicitado || !organizacaoId) return;"), true);
  assert.equal(/useEffect\(\(\) => \{\s*void recarregar\(\);/.test(catalogoFonte), false);
  const intelFonte = readFileSync(resolve(process.cwd(), "src/contexts/PopIntelligenceContext.tsx"), "utf8");
  assert.equal(intelFonte.includes("useCatalogoEstado"), true);
  assert.equal(intelFonte.includes("if (!ativo) return;\n    solicitarCatalogo();"), true);
  const promptsFonte = readFileSync(resolve(process.cwd(), "src/contexts/PopiDataContext.tsx"), "utf8");
  assert.equal(promptsFonte.includes("PROMPTS_TTL_MS"), false);
  assert.equal(promptsFonte.includes("resolverPromptsComCache"), true);
  assert.equal(promptsFonte.includes("loadGlobalPromptsDocFromFirestore"), true);
  const hydrateIdx = promptsFonte.indexOf("const hydratePromptsFromCloud");
  const hydrateTrecho = promptsFonte.slice(hydrateIdx, hydrateIdx + 2500);
  assert.equal(hydrateTrecho.indexOf("resolverPromptsComCache") < hydrateTrecho.indexOf("loadGlobalPromptsDocFromFirestore"), true);
  const syncPrompts = readFileSync(resolve(process.cwd(), "src/firebaseSync.ts"), "utf8");
  const saveIdx = syncPrompts.indexOf("export async function saveGlobalPromptsToFirestore");
  const saveTrecho = syncPrompts.slice(saveIdx, saveIdx + 1800);
  assert.equal(saveTrecho.includes("prompts_versao"), true);
  assert.equal(saveTrecho.includes("loadAllOrganizacoesFromFirestore"), false);
  assert.equal(saveTrecho.includes("org-emplog-mxjng87z"), false);
  assert.equal(saveTrecho.includes("bumpVersoesOrganizacao"), false);

  // Não há exclusão de secretaria no app; criar e editar passam por saveSecretariaToFirestore.
  const syncFonte = readFileSync(resolve(process.cwd(), "src/firebaseSync.ts"), "utf8");
  assert.equal(syncFonte.includes("deleteSecretaria"), false);
  const secretariasAdmin = readFileSync(resolve(process.cwd(), "src/components/SecretariaAdmin.tsx"), "utf8");
  assert.equal(/excluir|deleteSecretaria|apagar secretaria/i.test(secretariasAdmin), false);

  console.log("cacheLeituras: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
