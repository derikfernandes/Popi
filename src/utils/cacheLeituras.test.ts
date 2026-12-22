import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  chaveCache,
  chaveConjuntoIds,
  escopoDeCache,
  normalizarVersoes,
  PONTOS_DE_ESCRITA,
  snapshotPodeSobrescrever,
  versaoBate,
} from "./orgMetaVersoes.ts";
import { idbGet, idbLimparMemoriaSessao, idbLimparTudo, idbLimparUsuario, idbMemoriaTamanho, idbSet } from "./idbCache.ts";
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
import { mesclarPorId, podeTentarIncremental } from "./leituraIncremental.ts";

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
  assert.equal(versaoBate(0, 0), true);
  assert.equal(versaoBate(undefined, 2), false);

  // Documento ausente equivale à versão base 0. A primeira edição sobe para 1 e invalida.
  const ausente = normalizarVersoes(null);
  assert.equal(ausente.catalogo_versao, 0);
  assert.equal(versaoBate(0, ausente.catalogo_versao), true);
  assert.equal(versaoBate(1, ausente.catalogo_versao), false);

  assert.equal(chaveConjuntoIds(["p2", "p1", "p2"]), "p1,p2");
  assert.equal(chaveConjuntoIds(["p1", "p2"]), chaveConjuntoIds(["p2", "p1"]));
  assert.notEqual(chaveConjuntoIds(["p1"]), chaveConjuntoIds(["p1", "p2"]));

  assert.equal(snapshotPodeSobrescrever(2, null), true);
  assert.equal(snapshotPodeSobrescrever(2, 2), true);
  assert.equal(snapshotPodeSobrescrever(3, 2), true);
  assert.equal(snapshotPodeSobrescrever(1, 2), false);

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

  // Limpeza por uid remove só aquele usuário (isolamento estrito).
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
    snapshot?: unknown;
  }): DependenciasLeituraCache & {
    idb: Map<string, RegistroCache>;
    snapshotsGravados: Array<{ versao: number; dados: unknown }>;
  } {
    const idb = opts.idb ?? new Map<string, RegistroCache>();
    const snapshotsGravados: Array<{ versao: number; dados: unknown }> = [];
    return {
      idb,
      snapshotsGravados,
      lerVersoes: async () => opts.leitura,
      lerIdb: async <T,>(chave: string) => (idb.get(chave) as RegistroCache<T> | undefined) ?? null,
      gravarIdb: async (registro) => {
        idb.set(registro.chave, registro);
      },
      lerSnapshot: async () => (opts.snapshot as never) ?? null,
      gravarSnapshot: async (_orgId, _tipo, versao, dados) => {
        snapshotsGravados.push({ versao, dados });
      },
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

  // _meta/versoes ausente: versão base 0, grava IndexedDB e a leitura seguinte é hit.
  const ausenteDeps = depsDeTeste({ leitura: { status: "ausente" } });
  leituras = 0;
  const fallbackAusente = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-ausente",
      campoVersao: "catalogo_versao",
      snapshot: "snapshot_catalogo",
      snapshotSomenteAdmin: true,
      carregarFirestore: carregar,
    },
    ausenteDeps
  );
  assert.equal(fallbackAusente.origem, "firestore");
  assert.equal(fallbackAusente.leiturasColecao, true);
  assert.equal(leituras, 1);
  assert.equal(ausenteDeps.idb.size, 1);
  assert.equal([...ausenteDeps.idb.values()][0]?.versao, 0);
  for (let i = 0; i < 20 && ausenteDeps.snapshotsGravados.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(ausenteDeps.snapshotsGravados.length, 1);
  assert.equal(ausenteDeps.snapshotsGravados[0]?.versao, 0);
  assert.deepEqual(ausenteDeps.snapshotsGravados[0]?.dados, { itens: ["fresco"] });

  leituras = 0;
  const hitAusente = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-ausente",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    ausenteDeps
  );
  assert.equal(hitAusente.origem, "idb");
  assert.equal(hitAusente.leiturasColecao, false);
  assert.equal(leituras, 0);

  const snapZeroDeps = depsDeTeste({ leitura: { status: "ausente" }, snapshot: { itens: ["snap0"] } });
  leituras = 0;
  const snapZero = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-snap0",
      campoVersao: "catalogo_versao",
      snapshot: "snapshot_catalogo",
      snapshotSomenteAdmin: true,
      carregarFirestore: carregar,
    },
    snapZeroDeps
  );
  assert.equal(snapZero.origem, "snapshot");
  assert.equal(snapZero.leiturasColecao, false);
  assert.deepEqual(snapZero.dados, { itens: ["snap0"] });
  assert.equal(leituras, 0);

  // Primeira edição sobe a versão para 1 e o cache da versão 0 deixa de valer.
  const depoisDaEdicao = depsDeTeste({ leitura: versoesOk(1), idb: ausenteDeps.idb });
  leituras = 0;
  const missVersao1 = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-ausente",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    depoisDaEdicao
  );
  assert.equal(missVersao1.origem, "firestore");
  assert.equal(missVersao1.leiturasColecao, true);
  assert.equal(leituras, 1);

  leituras = 0;
  const negadoDeps = depsDeTeste({ leitura: { status: "negado" } });
  const negado = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-negado",
      campoVersao: "catalogo_versao",
      snapshot: "snapshot_catalogo",
      carregarFirestore: carregar,
    },
    negadoDeps
  );
  assert.equal(negado.origem, "firestore-sem-versao");
  assert.equal(negado.leiturasColecao, true);
  assert.equal(leituras, 1);
  assert.equal(negadoDeps.idb.size, 0);
  assert.equal(negadoDeps.snapshotsGravados.length, 0);

  leituras = 0;
  const negadoDeNovo = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-negado",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
    },
    negadoDeps
  );
  assert.equal(negadoDeNovo.leiturasColecao, true);
  assert.equal(leituras, 1);
  assert.equal(negadoDeps.idb.size, 0);

  // Leitura que falha não grava IndexedDB nem snapshot.
  const falhaDeps = depsDeTeste({ leitura: versoesOk(2) });
  await assert.rejects(
    () =>
      lerColecaoComCache(
        {
          orgId: "org-prefeitura-sjc",
          acesso,
          tipo: "relacoes-falha",
          campoVersao: "relacoes_versao",
          snapshot: "snapshot_relacoes",
          snapshotSomenteAdmin: true,
          carregarFirestore: async () => {
            throw new Error("falha de leitura");
          },
        },
        falhaDeps
      ),
    /falha de leitura/
  );
  assert.equal(falhaDeps.idb.size, 0);
  assert.equal(falhaDeps.snapshotsGravados.length, 0);

  const naoCacheavel = depsDeTeste({ leitura: versoesOk(2) });
  leituras = 0;
  await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "relacoes-vazias",
      campoVersao: "relacoes_versao",
      snapshot: "snapshot_relacoes",
      carregarFirestore: async () => {
        leituras += 1;
        return [] as string[];
      },
      cacheavel: () => false,
    },
    naoCacheavel
  );
  assert.equal(leituras, 1);
  assert.equal(naoCacheavel.idb.size, 0);
  assert.equal(naoCacheavel.snapshotsGravados.length, 0);

  // Miss de admin reaproveita os dados lidos; não há segunda leitura para o snapshot.
  const missAdmin = depsDeTeste({ leitura: versoesOk(4) });
  leituras = 0;
  await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-miss-admin",
      campoVersao: "catalogo_versao",
      snapshot: "snapshot_catalogo",
      snapshotSomenteAdmin: true,
      carregarFirestore: carregar,
    },
    missAdmin
  );
  assert.equal(leituras, 1);
  for (let i = 0; i < 20 && missAdmin.snapshotsGravados.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(missAdmin.snapshotsGravados.length, 1);
  assert.deepEqual(missAdmin.snapshotsGravados[0]?.dados, { itens: ["fresco"] });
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
  // A carga de prompts lê o documento e não consulta _meta/versoes.
  const promptsLidos = await resolverPromptsComCache({
    lerPrompts: async () => {
      leuPrompts += 1;
      return { geracao: "nuvem" };
    },
  });
  assert.equal(promptsLidos.leuDocumentoPrompts, true);
  assert.equal(leuPrompts, 1);
  assert.deepEqual(promptsLidos.prompts, { geracao: "nuvem" });
  assert.equal(promptsLidos.versao, null);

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
  assert.equal(hydrateTrecho.includes("lerVersoesOrganizacao"), false);
  assert.equal(hydrateTrecho.includes("lerVersoes"), false);
  const promptsCacheFonte = readFileSync(resolve(process.cwd(), "src/utils/promptsCache.ts"), "utf8");
  const resolverIdx = promptsCacheFonte.indexOf("export async function resolverPromptsComCache");
  const resolverTrecho = promptsCacheFonte.slice(resolverIdx, resolverIdx + 700);
  assert.equal(resolverTrecho.includes("lerVersoes"), false);
  const intelSync = readFileSync(resolve(process.cwd(), "src/firebaseIntelligenceSync.ts"), "utf8");
  const intelLoadIdx = intelSync.indexOf("export async function loadIntelligenceStateFromFirestore");
  const intelLoad = intelSync.slice(intelLoadIdx, intelLoadIdx + 900);
  assert.equal(intelLoad.includes("chaveConjuntoIds(visiblePopiIds)"), true);
  const syncPopiFonte = readFileSync(resolve(process.cwd(), "src/firebaseSync.ts"), "utf8");
  const savePopiIdx = syncPopiFonte.indexOf("export async function savePOPIToFirestore");
  const savePopiTrecho = syncPopiFonte.slice(savePopiIdx, savePopiIdx + 900);
  assert.equal(savePopiTrecho.includes("intelligence_versao"), true);
  const relFonte = readFileSync(resolve(process.cwd(), "src/firebaseRelacoes.ts"), "utf8");
  const relDiretoIdx = relFonte.indexOf("async function carregarRelacoesDireto");
  const relDireto = relFonte.slice(relDiretoIdx, relFonte.indexOf("export async function carregarRelacoesDaOrganizacao"));
  const relCatch = relDireto.slice(relDireto.indexOf("} catch (err)"));
  assert.equal(relCatch.includes("throw err"), true);
  assert.equal(relCatch.includes("return []"), false);
  const metaFonte = readFileSync(resolve(process.cwd(), "src/firebaseMeta.ts"), "utf8");
  const gravarSnapIdx = metaFonte.indexOf("export async function gravarSnapshotGzip");
  const gravarSnap = metaFonte.slice(gravarSnapIdx, gravarSnapIdx + 2200);
  assert.equal(gravarSnap.includes("runTransaction"), true);
  assert.equal(gravarSnap.includes("snapshotPodeSobrescrever"), true);
  const catalogoLoad = readFileSync(resolve(process.cwd(), "src/firebaseCatalogo.ts"), "utf8");
  assert.equal(catalogoLoad.includes("carregarCompletoAdmin"), false);
  assert.equal(relFonte.includes("carregarCompletoAdmin"), false);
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

  // Fase 3: logout não apaga IndexedDB; só memória de sessão.
  const popiDataFonte = readFileSync(resolve(process.cwd(), "src/contexts/PopiDataContext.tsx"), "utf8");
  assert.equal(popiDataFonte.includes("idbLimparTudo"), false);
  assert.equal(popiDataFonte.includes("idbLimparMemoriaSessao"), true);
  assert.equal(popiDataFonte.includes("invalidarCacheCatalogo"), true);

  // Fase 3: sem recarga pós-análise nem setTimeout 1,5s.
  const intelCtxFonte = readFileSync(resolve(process.cwd(), "src/contexts/PopIntelligenceContext.tsx"), "utf8");
  assert.equal(intelCtxFonte.includes("iniciarLoteSincronizacao"), true);
  assert.equal(intelCtxFonte.includes("concluirLoteSincronizacao"), true);
  assert.equal(intelCtxFonte.includes("aplicarCatalogoEmMemoria"), true);
  const finallyIdx = intelCtxFonte.indexOf("const pendentesFinais = sincronizacoesPendentesRef.current");
  const finallyTrecho = intelCtxFonte.slice(finallyIdx, finallyIdx + 1200);
  assert.equal(finallyTrecho.includes("recarregarCatalogo"), false);
  assert.equal(finallyTrecho.includes("recarregarRelacoes()"), false);

  // Ajuste 1: drenar sincronizações ANTES do estágio transversal; dreno permanece no finally.
  const idxDrenoAntes = intelCtxFonte.indexOf("pendentesAntesDoCruzamento");
  const idxTransversal = intelCtxFonte.indexOf("await executeTransversalStage(workingExtractions, controller.signal)");
  assert.ok(idxDrenoAntes >= 0, "falta o dreno antes do cruzamento");
  assert.ok(idxTransversal > idxDrenoAntes, "o dreno deve ocorrer antes de executeTransversalStage");
  assert.ok(finallyIdx > idxTransversal, "o dreno do finally permanece para erro/abort");
  assert.equal(intelCtxFonte.includes("Promise.allSettled(pendentesAntesDoCruzamento)"), true);
  assert.equal(intelCtxFonte.includes("Promise.allSettled(pendentesFinais)"), true);

  // Ajuste 2: obterCatalogoParaIA usa o lote ativo mesmo com cache curto expirado.
  const catalogoFonteIA = readFileSync(resolve(process.cwd(), "src/firebaseCatalogo.ts"), "utf8");
  const obterIdx = catalogoFonteIA.indexOf("export async function obterCatalogoParaIA");
  const obterTrecho = catalogoFonteIA.slice(obterIdx, obterIdx + 700);
  assert.equal(obterTrecho.includes("loteAtivo && loteAtivo.organizacaoId === organizacaoId"), true);
  const idxLote = obterTrecho.indexOf("return loteAtivo.catalogo");
  const idxTtl = obterTrecho.indexOf("VALIDADE_CACHE_MS");
  assert.ok(idxLote >= 0 && idxTtl > idxLote, "lote ativo deve ser consultado antes do TTL de 5 min");

  // Ajuste 3: snapshot antes do incremental.
  const leituraFonte = readFileSync(resolve(process.cwd(), "src/utils/leituraCacheada.ts"), "utf8");
  const leituraIdx = leituraFonte.indexOf("export async function lerColecaoComCache");
  const leituraTrecho = leituraFonte.slice(leituraIdx);
  const idxSnap = leituraTrecho.indexOf("deps.lerSnapshot");
  const idxInc = leituraTrecho.indexOf("opts.carregarIncremental");
  assert.ok(idxSnap >= 0 && idxInc > idxSnap, "snapshot deve ser tentado antes do incremental");
  const pageFonte = readFileSync(resolve(process.cwd(), "src/pages/PopIntelligencePage.tsx"), "utf8");
  assert.equal(pageFonte.includes("setTimeout(() => void recarregarCatalogo"), false);
  assert.equal(pageFonte.includes("1500"), false);

  // Fase 3: lote em memória — sem invalidarCache entre POPIs na sincronização.
  const catalogoSync = readFileSync(resolve(process.cwd(), "src/firebaseCatalogo.ts"), "utf8");
  const syncAgoraIdx = catalogoSync.indexOf("async function sincronizarAgora");
  const syncAgora = catalogoSync.slice(syncAgoraIdx, syncAgoraIdx + 3500);
  assert.equal(syncAgora.includes("invalidarCacheCatalogo()"), false);
  assert.equal(syncAgora.includes("loteAtivo"), true);
  assert.equal(catalogoSync.includes("iniciarLoteSincronizacao"), true);
  assert.equal(catalogoSync.includes("concluirLoteSincronizacao"), true);

  // Fase 3: relações usam catálogo em memória; getDoc é fallback.
  const relSync = readFileSync(resolve(process.cwd(), "src/firebaseRelacoes.ts"), "utf8");
  assert.equal(relSync.includes("OpcoesSincronizacaoRelacoes"), true);
  assert.equal(relSync.includes("resolverEntidadeFinal"), true);
  assert.equal(relSync.includes("carregarRelacoesIncrementalAdmin"), true);
  assert.equal(catalogoSync.includes("carregarCatalogoIncrementalAdmin"), true);
  // Sem deleteDoc de entidades/relações no app (só soft-delete / status_registro).
  assert.equal(/\bdeleteDoc\s*\(/.test(catalogoSync), false);
  assert.equal(/\bdeleteDoc\s*\(/.test(relSync), false);

  // Incremental: merge sem duplicar; fallback sem watermark.
  const baseInc = [
    entidade({ id: "e1", nome: "A", status_registro: "ativo", atualizado_em: "2026-01-01T00:00:00.000Z" }),
    entidade({ id: "e2", nome: "B", status_registro: "ativo", atualizado_em: "2026-01-02T00:00:00.000Z" }),
  ];
  const deltaInc = [
    entidade({ id: "e2", nome: "B2", status_registro: "ativo", atualizado_em: "2026-01-03T00:00:00.000Z" }),
    entidade({ id: "e3", nome: "C", status_registro: "arquivado", atualizado_em: "2026-01-03T00:00:00.000Z" }),
  ];
  const mescladoInc = mesclarPorId(baseInc, deltaInc);
  assert.equal(mescladoInc.length, 3);
  assert.equal(mescladoInc.find((e) => e.id === "e2")?.nome, "B2");
  assert.equal(mescladoInc.find((e) => e.id === "e3")?.status_registro, "arquivado");
  assert.equal(podeTentarIncremental({ versaoLocal: 1, versaoAtual: 2, watermark: null }), false);

  // Fluxo incremental no lerColecaoComCache.
  const incDeps = depsDeTeste({ leitura: versoesOk(5) });
  const chaveInc = "u-cache|org-prefeitura-sjc|admin|catalogo-inc";
  incDeps.idb.set(chaveInc, {
    chave: chaveInc,
    uid: "u-cache",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo-inc",
    versao: 3,
    dados: { itens: ["velho"] },
    salvoEm: Date.now(),
    watermark: "2026-01-01T00:00:00.000Z",
  });
  leituras = 0;
  let incrementalChamado = 0;
  const fluxoInc = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-inc",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
      carregarIncremental: async ({ dadosLocais }) => {
        incrementalChamado += 1;
        return {
          ok: true as const,
          dados: { itens: [...(dadosLocais as { itens: string[] }).itens, "novo"] },
          watermark: "2026-01-02T00:00:00.000Z",
        };
      },
    },
    incDeps
  );
  assert.equal(fluxoInc.origem, "incremental");
  assert.equal(incrementalChamado, 1);
  assert.equal(leituras, 0);
  assert.deepEqual(fluxoInc.dados, { itens: ["velho", "novo"] });
  assert.equal(incDeps.idb.get(chaveInc)?.versao, 5);
  assert.equal(incDeps.idb.get(chaveInc)?.watermark, "2026-01-02T00:00:00.000Z");

  // Fallback seguro quando incremental recusa (sem watermark / inseguro).
  const fallbackDeps = depsDeTeste({ leitura: versoesOk(6) });
  const chaveFb = "u-cache|org-prefeitura-sjc|admin|catalogo-fb";
  fallbackDeps.idb.set(chaveFb, {
    chave: chaveFb,
    uid: "u-cache",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo-fb",
    versao: 4,
    dados: { itens: ["x"] },
    salvoEm: Date.now(),
    // sem watermark → podeTentarIncremental false → leitura completa
  });
  leituras = 0;
  const fluxoFb = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-fb",
      campoVersao: "catalogo_versao",
      carregarFirestore: carregar,
      carregarIncremental: async () => ({ ok: false as const, motivo: "sem_watermark" as const }),
    },
    fallbackDeps
  );
  assert.equal(fluxoFb.origem, "firestore");
  assert.equal(leituras, 1);

  // Ajuste 3: com snapshot válido, admin não chama incremental nem a coleção.
  const snapAntesInc = depsDeTeste({ leitura: versoesOk(8), snapshot: { itens: ["snap-novo"] } });
  const chaveSnapInc = "u-cache|org-prefeitura-sjc|admin|catalogo-snap-inc";
  snapAntesInc.idb.set(chaveSnapInc, {
    chave: chaveSnapInc,
    uid: "u-cache",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo-snap-inc",
    versao: 7,
    dados: { itens: ["velho"] },
    salvoEm: Date.now(),
    watermark: "2026-01-01T00:00:00.000Z",
  });
  leituras = 0;
  let incrementalNaoDeveRodar = 0;
  const fluxoSnapAntes = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-snap-inc",
      campoVersao: "catalogo_versao",
      snapshot: "snapshot_catalogo",
      snapshotSomenteAdmin: true,
      carregarFirestore: carregar,
      carregarIncremental: async () => {
        incrementalNaoDeveRodar += 1;
        return { ok: true as const, dados: { itens: ["delta"] }, watermark: "x" };
      },
    },
    snapAntesInc
  );
  assert.equal(fluxoSnapAntes.origem, "snapshot");
  assert.equal(fluxoSnapAntes.leiturasColecao, false);
  assert.deepEqual(fluxoSnapAntes.dados, { itens: ["snap-novo"] });
  assert.equal(incrementalNaoDeveRodar, 0);
  assert.equal(leituras, 0);

  // Sem snapshot, o incremental continua valendo.
  const semSnap = depsDeTeste({ leitura: versoesOk(9) });
  const chaveSemSnap = "u-cache|org-prefeitura-sjc|admin|catalogo-sem-snap";
  semSnap.idb.set(chaveSemSnap, {
    chave: chaveSemSnap,
    uid: "u-cache",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo-sem-snap",
    versao: 8,
    dados: { itens: ["base"] },
    salvoEm: Date.now(),
    watermark: "2026-01-01T00:00:00.000Z",
  });
  let incrementalDepoisSnap = 0;
  const fluxoSemSnap = await lerColecaoComCache(
    {
      orgId: "org-prefeitura-sjc",
      acesso,
      tipo: "catalogo-sem-snap",
      campoVersao: "catalogo_versao",
      snapshot: "snapshot_catalogo",
      snapshotSomenteAdmin: true,
      carregarFirestore: carregar,
      carregarIncremental: async ({ dadosLocais }) => {
        incrementalDepoisSnap += 1;
        return {
          ok: true as const,
          dados: { itens: [...(dadosLocais as { itens: string[] }).itens, "delta"] },
          watermark: "2026-01-02T00:00:00.000Z",
        };
      },
    },
    semSnap
  );
  assert.equal(fluxoSemSnap.origem, "incremental");
  assert.equal(incrementalDepoisSnap, 1);
  assert.deepEqual(fluxoSemSnap.dados, { itens: ["base", "delta"] });

  // Isolamento uid após "logout" (só memória de sessão): IndexedDB de outro uid intacto.
  await idbSet({
    chave: chaveOutro,
    uid: "u2",
    orgId: "org-prefeitura-sjc",
    escopo: "admin",
    tipo: "catalogo",
    versao: 1,
    dados: { dono: "u2" },
    salvoEm: Date.now(),
  });
  assert.ok(idbMemoriaTamanho() >= 1);
  idbLimparMemoriaSessao();
  assert.equal(idbMemoriaTamanho(), 0);
  // Chaves diferentes por uid — u2 não lê cache de u1.
  assert.notEqual(chaveSjc, chaveOutro);

  console.log("cacheLeituras: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
