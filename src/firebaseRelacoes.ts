import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import type { KgCrossRelationDoc, PopiIntelligenceDoc } from "./types/intelligence";
import type { AcaoValidacao, CatalogoPorTipo, EntidadeCatalogo } from "./types/catalogo";
import type { MembroOrganizacao, UserProfile } from "./types";
import type { RefEntidade, RelacaoCatalogo } from "./types/relacao";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";
import { stripUndefinedDeep } from "./firebaseIntelligenceSync";
import {
  aproveitarIdsExistentes,
  camposDeValidacaoDaRelacao,
  criarRelacao,
  fundirRelacao,
  indexarCatalogo,
  montarBuscaPorChave,
  redirecionarPontasDasRelacoes,
  relacaoDeCruzada,
  relacoesDoPopi,
  removerPopiDaRelacao,
  resolverEntidadeFinal,
  restringirEscopo,
} from "./utils/relacoesCatalogo";
import { MAX_SALTOS_DE_REDIRECIONAMENTO } from "./utils/catalogoEntidades";
import type { GraphEdge, GraphNode } from "./types/intelligence";
import {
  anexarBumpNaTransacao,
  anexarBumpNoBatch,
  bumpVersoesOrganizacao,
  executarEscritaComBump,
} from "./firebaseMeta";
import { lerColecaoComCache } from "./utils/leituraCacheada";
import { maxAtualizadoEm, mesclarPorId, subtrairSkewIso } from "./utils/leituraIncremental";

const SECRETARIAS_POR_CONSULTA = 10;
const GRAVACOES_EM_PARALELO = 4;

export interface ResultadoGravacaoRelacoes {
  criadas: number;
  atualizadas: number;
  semMudanca: number;
  falhas: number;
}

function caminhoRelacoes(organizacaoId: string): string {
  return `organizacoes/${organizacaoId}/relacao`;
}

function erroDePermissao(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { code?: string }).code === "permission-denied");
}

/**
 * Lê as relações que a pessoa pode ver. Admin da organização lê a coleção inteira; os demais
 * consultam por secretaria (as regras só liberam a consulta com esse filtro).
 */
async function carregarRelacoesDireto(
  organizacaoId: string,
  perfil: UserProfile | null,
  membro: MembroOrganizacao | null
): Promise<RelacaoCatalogo[]> {
  if (!organizacaoId) return [];
  const colecao = collection(db, caminhoRelacoes(organizacaoId));
  const verTudo = isGlobalAdmin(perfil) || isOrgAdmin(membro);
  try {
    const unicas = new Map<string, RelacaoCatalogo>();
    if (verTudo) {
      const resposta = await getDocs(colecao);
      for (const d of resposta.docs) unicas.set(d.id, d.data() as RelacaoCatalogo);
    } else {
      const secretarias = (membro?.secretaria_ids || []).slice(0, SECRETARIAS_POR_CONSULTA);
      const respostas = await Promise.all(
        secretarias.map((secId) => getDocs(query(colecao, where("secretaria_ids", "array-contains", secId))))
      );
      for (const resposta of respostas) {
        for (const d of resposta.docs) unicas.set(d.id, d.data() as RelacaoCatalogo);
      }
    }
    return [...unicas.values()].filter((r) => r.organizacao_id === organizacaoId);
  } catch (err) {
    console.warn("Relações: não foi possível ler.", err);
    throw err;
  }
}

async function carregarRelacoesIncrementalAdmin(
  organizacaoId: string,
  watermark: string,
  base: RelacaoCatalogo[]
): Promise<RelacaoCatalogo[]> {
  const limite = subtrairSkewIso(watermark);
  const colecao = collection(db, caminhoRelacoes(organizacaoId));
  const resposta = await getDocs(query(colecao, where("atualizado_em", ">", limite)));
  const delta = resposta.docs
    .map((d) => d.data() as RelacaoCatalogo)
    .filter((r) => r.organizacao_id === organizacaoId);
  return mesclarPorId(base, delta);
}

/**
 * Lê as relações que a pessoa pode ver. Admin da organização lê a coleção inteira; os demais
 * consultam por secretaria (as regras só liberam a consulta com esse filtro).
 * Reusa IndexedDB quando a versão bate; snapshot gzip só para admin.
 * Com versão local atrás e watermark, tenta incremental (admin) antes do reload completo.
 *
 * Nota: o app não usa `deleteDoc` em relações — só soft-delete (`status_registro`).
 * Incremental assume isso; sem watermark cai no fallback completo.
 */
export async function carregarRelacoesDaOrganizacao(
  organizacaoId: string,
  perfil: UserProfile | null,
  membro: MembroOrganizacao | null
): Promise<RelacaoCatalogo[]> {
  const uid = perfil?.uid || "";
  try {
    if (!uid || !organizacaoId) return await carregarRelacoesDireto(organizacaoId, perfil, membro);
    const verTudo = isGlobalAdmin(perfil) || isOrgAdmin(membro);
    const resultado = await lerColecaoComCache<RelacaoCatalogo[]>({
      orgId: organizacaoId,
      acesso: { uid, perfil, membro },
      tipo: "relacoes",
      campoVersao: "relacoes_versao",
      snapshot: "snapshot_relacoes",
      snapshotSomenteAdmin: true,
      carregarFirestore: () => carregarRelacoesDireto(organizacaoId, perfil, membro),
      watermarkDe: (lista) => maxAtualizadoEm(lista.map((r) => r.atualizado_em)),
      carregarIncremental: verTudo
        ? async ({ watermark, dadosLocais }) => {
            try {
              const mesclado = await carregarRelacoesIncrementalAdmin(organizacaoId, watermark, dadosLocais);
              return {
                ok: true,
                dados: mesclado,
                watermark: maxAtualizadoEm(mesclado.map((r) => r.atualizado_em)),
              };
            } catch {
              return { ok: false, motivo: "erro" };
            }
          }
        : async () => ({ ok: false, motivo: "inseguro" }),
    });
    return resultado.dados;
  } catch (err) {
    console.warn("Relações: leitura falhou; o cache não será gravado.", err);
    return [];
  }
}

/**
 * Resolve a ponta pelo catálogo em memória. getDoc só como fallback raro
 * (entidade fora do recorte carregado).
 */
async function pontaQueValeHoje(
  organizacaoId: string,
  ref: RefEntidade,
  cache: Map<string, Promise<RefEntidade | null>>,
  indiceCatalogo?: ReturnType<typeof indexarCatalogo>
): Promise<RefEntidade | null> {
  if (ref.tipo === "procedimento") return null;
  const chave = `${ref.tipo}/${ref.id}`;
  const guardada = cache.get(chave);
  if (guardada) return guardada;
  const tarefa = (async () => {
    if (indiceCatalogo) {
      const { entidade, seguiuPonteiro } = resolverEntidadeFinal(indiceCatalogo, ref);
      if (entidade && seguiuPonteiro) {
        return { tipo: entidade.tipo, id: entidade.id, nome: entidade.nome } as RefEntidade;
      }
      if (entidade) return null;
      // Fora do catálogo em memória: fallback getDoc.
    }
    let atual: { tipo: string; id: string } = ref;
    let nome = ref.nome;
    let mudou = false;
    for (let salto = 0; salto < MAX_SALTOS_DE_REDIRECIONAMENTO; salto++) {
      let ent: EntidadeCatalogo | null = null;
      try {
        const snap = await getDoc(doc(db, `organizacoes/${organizacaoId}/${atual.tipo}`, atual.id));
        ent = snap.exists() ? (snap.data() as EntidadeCatalogo) : null;
      } catch {
        break;
      }
      if (!ent) break;
      const destino = ent.reclassificado_para || (ent.status_registro === "mesclado" ? ent.mesclado_em : null);
      if (!destino) {
        if (mudou) nome = ent.nome;
        break;
      }
      atual = destino;
      mudou = true;
    }
    return mudou ? ({ tipo: atual.tipo, id: atual.id, nome } as RefEntidade) : null;
  })();
  cache.set(chave, tarefa);
  return tarefa;
}

async function redirecionarPontas(
  organizacaoId: string,
  relacoes: RelacaoCatalogo[],
  agoraIso: string,
  uid: string,
  catalogo?: CatalogoPorTipo
): Promise<RelacaoCatalogo[]> {
  const cache = new Map<string, Promise<RefEntidade | null>>();
  const resolvidas = new Map<string, RefEntidade | null>();
  const refs = new Map<string, RefEntidade>();
  const indice = catalogo ? indexarCatalogo(catalogo) : undefined;
  for (const rel of relacoes) {
    refs.set(`${rel.de.tipo}/${rel.de.id}`, rel.de);
    refs.set(`${rel.para.tipo}/${rel.para.id}`, rel.para);
  }
  await Promise.all(
    [...refs.entries()].map(async ([chave, ref]) => {
      resolvidas.set(chave, await pontaQueValeHoje(organizacaoId, ref, cache, indice));
    })
  );
  if ([...resolvidas.values()].every((v) => v === null)) return relacoes;
  return redirecionarPontasDasRelacoes(relacoes, (ref) => resolvidas.get(`${ref.tipo}/${ref.id}`) ?? null, agoraIso, uid);
}

type Resultado = "criada" | "atualizada" | "semMudanca";

/**
 * Grava uma relação sem nunca apagar a validação humana nem mexer nas pontas. Se a relação já
 * existe numa secretaria que a pessoa não enxerga, soma só o POPI e a própria secretaria.
 */
async function gravarRelacao(
  organizacaoId: string,
  nova: RelacaoCatalogo,
  uid: string,
  agoraIso: string
): Promise<{ resultado: Resultado; relacao: RelacaoCatalogo | null }> {
  const ref = doc(db, caminhoRelacoes(organizacaoId), nova.id);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        tx.set(ref, stripUndefinedDeep(nova));
        return { resultado: "criada" as const, relacao: nova };
      }
      const existente = snap.data() as RelacaoCatalogo;
      const plano = fundirRelacao(existente, nova, agoraIso, uid);
      if (plano.acao !== "atualizar") return { resultado: "semMudanca" as const, relacao: existente };
      tx.update(ref, stripUndefinedDeep(plano.campos));
      return {
        resultado: "atualizada" as const,
        relacao: { ...existente, ...plano.campos } as RelacaoCatalogo,
      };
    });
  } catch (err) {
    if (!erroDePermissao(err)) throw err;
  }
  await updateDoc(ref, {
    popi_ids: arrayUnion(...nova.popi_ids),
    secretaria_ids: arrayUnion(...nova.secretaria_ids),
    ultima_analise_em: agoraIso,
    atualizado_em: agoraIso,
    atualizado_por: uid,
  });
  return { resultado: "atualizada", relacao: null };
}

async function gravarVarias(
  organizacaoId: string,
  relacoes: RelacaoCatalogo[],
  uid: string,
  agoraIso: string
): Promise<ResultadoGravacaoRelacoes & { gravadas: RelacaoCatalogo[] }> {
  const saida: ResultadoGravacaoRelacoes & { gravadas: RelacaoCatalogo[] } = {
    criadas: 0,
    atualizadas: 0,
    semMudanca: 0,
    falhas: 0,
    gravadas: [],
  };
  const fila = [...relacoes];
  const trabalhador = async () => {
    for (let rel = fila.shift(); rel; rel = fila.shift()) {
      try {
        const feito = await gravarRelacao(organizacaoId, rel, uid, agoraIso);
        if (feito.resultado === "criada") saida.criadas++;
        else if (feito.resultado === "atualizada") saida.atualizadas++;
        else saida.semMudanca++;
        if (feito.relacao) saida.gravadas.push(feito.relacao);
      } catch (err) {
        saida.falhas++;
        console.warn(`Relações: não foi possível registrar ${rel.id}.`, err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(GRAVACOES_EM_PARALELO, relacoes.length) }, trabalhador));
  return saida;
}

export interface OpcoesSincronizacaoRelacoes {
  /** Catálogo em memória do lote — resolve pontas sem getDoc. */
  catalogo?: CatalogoPorTipo;
  /** Lista de relações do lote; evita getDocs por POPI. */
  relacoes?: RelacaoCatalogo[];
  /** Em lote: o bump fica para o fim. */
  semBump?: boolean;
  /** Atualiza a lista em memória após gravações. */
  aoAtualizarLista?: (lista: RelacaoCatalogo[]) => void;
}

function aplicarRelacaoNaLista(lista: RelacaoCatalogo[], relacao: RelacaoCatalogo): RelacaoCatalogo[] {
  const idx = lista.findIndex((r) => r.id === relacao.id);
  if (idx < 0) return [...lista, relacao];
  const proxima = [...lista];
  proxima[idx] = relacao;
  return proxima;
}

/**
 * Registra as relações de um POPI recém-analisado. Deve rodar depois de gravar as entidades
 * (as regras conferem se as pontas de risco, controle e dado existem). Nunca interrompe a análise.
 * Relações que o POPI deixou de citar perdem só o POPI e as evidências dele; a validação fica.
 *
 * Com `opcoes.relacoes` / `opcoes.catalogo` (lote): reusa memória, sem query por secretaria
 * nem getDoc nas pontas (fallback raro se a entidade não estiver no catálogo).
 */
export async function sincronizarRelacoesDoPopi(
  intel: PopiIntelligenceDoc,
  organizacaoId: string,
  uid: string,
  opcoes?: OpcoesSincronizacaoRelacoes
): Promise<ResultadoGravacaoRelacoes> {
  const agoraIso = new Date().toISOString();
  const resultado: ResultadoGravacaoRelacoes = { criadas: 0, atualizadas: 0, semMudanca: 0, falhas: 0 };
  let listaMemoria = opcoes?.relacoes ? [...opcoes.relacoes] : null;
  try {
    const geradas = relacoesDoPopi({ ...intel, organizacao_id: organizacaoId }, { organizacaoId, uid, agoraIso });
    const redirecionadas = await redirecionarPontas(
      organizacaoId,
      geradas,
      agoraIso,
      uid,
      opcoes?.catalogo
    );
    let existentes: RelacaoCatalogo[];
    let docsPorId: Map<string, { ref: ReturnType<typeof doc>; data: RelacaoCatalogo }> | null = null;
    if (listaMemoria) {
      existentes = listaMemoria.filter((r) => (r.secretaria_ids || []).includes(intel.secretaria_id));
    } else {
      const resposta = await getDocs(
        query(collection(db, caminhoRelacoes(organizacaoId)), where("secretaria_ids", "array-contains", intel.secretaria_id))
      );
      existentes = resposta.docs.map((d) => d.data() as RelacaoCatalogo);
      docsPorId = new Map(
        resposta.docs.map((d) => [d.id, { ref: d.ref, data: d.data() as RelacaoCatalogo }])
      );
    }
    const novas = aproveitarIdsExistentes(redirecionadas, existentes);
    const gravado = await gravarVarias(organizacaoId, novas, uid, agoraIso);
    resultado.criadas = gravado.criadas;
    resultado.atualizadas = gravado.atualizadas;
    resultado.semMudanca = gravado.semMudanca;
    resultado.falhas = gravado.falhas;
    if (listaMemoria) {
      for (const rel of gravado.gravadas) listaMemoria = aplicarRelacaoNaLista(listaMemoria, rel);
    }

    const idsNovos = new Set(novas.map((r) => r.id));
    const candidatasRemocao = listaMemoria
      ? listaMemoria.filter(
          (existente) =>
            existente.status_registro === "ativo" &&
            !idsNovos.has(existente.id) &&
            existente.origem?.gerada_por === "analise_popi" &&
            (existente.secretaria_ids || []).includes(intel.secretaria_id) &&
            (existente.popi_ids || []).includes(intel.popi_id)
        )
      : [...(docsPorId?.values() || [])]
          .map((x) => x.data)
          .filter(
            (existente) =>
              existente.status_registro === "ativo" &&
              !idsNovos.has(existente.id) &&
              existente.origem?.gerada_por === "analise_popi"
          );

    for (const existente of candidatasRemocao) {
      const campos = removerPopiDaRelacao(existente, intel.popi_id, agoraIso, uid);
      if (!campos) continue;
      try {
        const refDoc = docsPorId?.get(existente.id)?.ref
          ?? doc(db, caminhoRelacoes(organizacaoId), existente.id);
        await updateDoc(refDoc, stripUndefinedDeep(campos));
        resultado.atualizadas++;
        if (listaMemoria) {
          listaMemoria = aplicarRelacaoNaLista(listaMemoria, { ...existente, ...campos } as RelacaoCatalogo);
        }
      } catch (err) {
        resultado.falhas++;
        console.warn(`Relações: não foi possível retirar o POPI de ${existente.id}.`, err);
      }
    }
    if (listaMemoria && opcoes?.aoAtualizarLista) opcoes.aoAtualizarLista(listaMemoria);
  } catch (err) {
    resultado.falhas++;
    console.warn("Relações: falha ao registrar as relações do POPI.", err);
  }
  if (resultado.criadas + resultado.atualizadas > 0 && !opcoes?.semBump) {
    await bumpVersoesOrganizacao(organizacaoId, ["relacoes_versao"]);
  }
  return resultado;
}

export interface ContextoCruzadas {
  organizacaoId: string;
  uid: string;
  catalogo: CatalogoPorTipo;
  procedimentos: Map<string, { titulo: string }>;
  secretariaDoPopi: (popiId: string) => string | undefined;
  /** Relações já carregadas, para reaproveitar o documento de quem foi repontada por uma fusão. */
  relacoesExistentes?: RelacaoCatalogo[];
}

export interface ContextoCruzadasComLote extends ContextoCruzadas {
  /** Em lote de análise: o bump fica para o fim. */
  semBump?: boolean;
}

/** Registra as relações que a análise transversal encontrou entre procedimentos. */
export async function sincronizarRelacoesCruzadas(
  cruzadas: KgCrossRelationDoc[],
  contexto: ContextoCruzadasComLote
): Promise<ResultadoGravacaoRelacoes & { gravadas: RelacaoCatalogo[] }> {
  const agoraIso = new Date().toISOString();
  const base = {
    busca: montarBuscaPorChave(contexto.catalogo),
    indice: indexarCatalogo(contexto.catalogo),
    procedimentos: contexto.procedimentos,
    secretariaDoPopi: contexto.secretariaDoPopi,
  };
  const relacoes: RelacaoCatalogo[] = [];
  for (const cruzada of cruzadas) {
    const rel = relacaoDeCruzada(cruzada, base, {
      organizacaoId: contexto.organizacaoId,
      uid: contexto.uid,
      agoraIso,
      geradaPor: "analise_transversal",
    });
    if (rel) relacoes.push(rel);
  }
  const aproveitadas = aproveitarIdsExistentes(relacoes, contexto.relacoesExistentes || []);
  const gravado = await gravarVarias(contexto.organizacaoId, aproveitadas, contexto.uid, agoraIso);
  if (gravado.criadas + gravado.atualizadas > 0 && !contexto.semBump) {
    await bumpVersoesOrganizacao(contexto.organizacaoId, ["relacoes_versao"]);
  }
  return gravado;
}

export interface PedidoValidacaoRelacao {
  organizacaoId: string;
  aresta: GraphEdge;
  origem: GraphNode | undefined;
  destino: GraphNode | undefined;
  relacaoExistente: RelacaoCatalogo | null;
  acao: AcaoValidacao;
  quem: { uid: string; nome: string };
  observacao?: string | null;
  catalogo: CatalogoPorTipo;
  secretariaDoPopi: (popiId: string) => string | undefined;
}

export type ResultadoValidacaoRelacao =
  | { ok: true; relacao: RelacaoCatalogo }
  | { ok: false; motivo: "sem_catalogo" };

/**
 * Valida ou rejeita uma relação do grafo, gravando no próprio documento da relação.
 * Se ela ainda não existe no catálogo, cria já com a decisão. Devolve `sem_catalogo` quando
 * alguma ponta ainda não foi registrada no catálogo (aí a tela usa o formato antigo).
 */
export async function validarRelacaoDoGrafo(pedido: PedidoValidacaoRelacao): Promise<ResultadoValidacaoRelacao> {
  const agoraIso = new Date().toISOString();
  const campos = camposDeValidacaoDaRelacao(pedido.acao, pedido.quem, agoraIso, pedido.observacao);
  const existente = pedido.relacaoExistente;
  if (existente) {
    const ref = doc(db, caminhoRelacoes(pedido.organizacaoId), existente.id);
    const gravar = async (comBump: boolean) => {
      const lote = writeBatch(db);
      lote.update(ref, stripUndefinedDeep(campos));
      if (comBump) anexarBumpNoBatch(lote, pedido.organizacaoId, ["relacoes_versao"]);
      await lote.commit();
    };
    await executarEscritaComBump({
      orgId: pedido.organizacaoId,
      campos: ["relacoes_versao"],
      comBump: () => gravar(true),
      semBump: () => gravar(false),
    });
    return { ok: true, relacao: { ...existente, ...campos } as RelacaoCatalogo };
  }

  const de = pedido.origem?.catalogo_ref;
  const para = pedido.destino?.catalogo_ref;
  if (!de || !para || !pedido.origem || !pedido.destino) return { ok: false, motivo: "sem_catalogo" };
  const criada = criarRelacao(
    {
      de: { tipo: de.tipo, id: de.id, nome: pedido.origem.name.slice(0, 256) },
      para: { tipo: para.tipo, id: para.id, nome: pedido.destino.name.slice(0, 256) },
      tipoRelacao: pedido.aresta.relation_type,
      natureza: pedido.aresta.origin_kind === "documented" ? "documentada" : "inferida",
      descricao: pedido.aresta.description,
      justificativa: pedido.aresta.justification,
      confianca: pedido.aresta.confidence,
      evidencias: pedido.aresta.evidences,
      entrePopis: pedido.aresta.is_cross_popi,
      popiIds: pedido.aresta.source_popi_ids,
      secretariaIds: pedido.aresta.secretaria_ids,
      popiOrigem: null,
    },
    { organizacaoId: pedido.organizacaoId, uid: pedido.quem.uid, agoraIso, geradaPor: "validacao" }
  );
  if (!criada) return { ok: false, motivo: "sem_catalogo" };
  const restrita = restringirEscopo(criada, indexarCatalogo(pedido.catalogo), pedido.secretariaDoPopi);
  if (!restrita) return { ok: false, motivo: "sem_catalogo" };
  const relacao: RelacaoCatalogo = { ...restrita, ...(campos as Partial<RelacaoCatalogo>) };
  const gravar = (comBump: boolean) =>
    runTransaction(db, async (tx) => {
      const ref = doc(db, caminhoRelacoes(pedido.organizacaoId), relacao.id);
      const snap = await tx.get(ref);
      if (snap.exists()) tx.update(ref, stripUndefinedDeep(campos));
      else tx.set(ref, stripUndefinedDeep(relacao));
      if (comBump) anexarBumpNaTransacao(tx, pedido.organizacaoId, ["relacoes_versao"]);
    });
  await executarEscritaComBump({
    orgId: pedido.organizacaoId,
    campos: ["relacoes_versao"],
    comBump: () => gravar(true),
    semBump: () => gravar(false),
  });
  return { ok: true, relacao };
}
