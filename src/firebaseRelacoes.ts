import {
  arrayUnion,
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import type { KgCrossRelationDoc, PopiIntelligenceDoc } from "./types/intelligence";
import type { AcaoValidacao, CatalogoPorTipo } from "./types/catalogo";
import type { MembroOrganizacao, UserProfile } from "./types";
import type { RelacaoCatalogo } from "./types/relacao";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";
import { stripUndefinedDeep } from "./firebaseIntelligenceSync";
import {
  camposDeValidacaoDaRelacao,
  criarRelacao,
  fundirRelacao,
  indexarCatalogo,
  montarBuscaPorChave,
  relacaoDeCruzada,
  relacoesDoPopi,
  removerPopiDaRelacao,
  restringirEscopo,
} from "./utils/relacoesCatalogo";
import type { GraphEdge, GraphNode } from "./types/intelligence";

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
export async function carregarRelacoesDaOrganizacao(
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
    return [];
  }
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

/**
 * Registra as relações de um POPI recém-analisado. Deve rodar depois de gravar as entidades
 * (as regras conferem se as pontas de risco, controle e dado existem). Nunca interrompe a análise.
 * Relações que o POPI deixou de citar perdem só o POPI e as evidências dele; a validação fica.
 */
export async function sincronizarRelacoesDoPopi(
  intel: PopiIntelligenceDoc,
  organizacaoId: string,
  uid: string
): Promise<ResultadoGravacaoRelacoes> {
  const agoraIso = new Date().toISOString();
  const resultado: ResultadoGravacaoRelacoes = { criadas: 0, atualizadas: 0, semMudanca: 0, falhas: 0 };
  try {
    const novas = relacoesDoPopi({ ...intel, organizacao_id: organizacaoId }, { organizacaoId, uid, agoraIso });
    const gravado = await gravarVarias(organizacaoId, novas, uid, agoraIso);
    resultado.criadas = gravado.criadas;
    resultado.atualizadas = gravado.atualizadas;
    resultado.semMudanca = gravado.semMudanca;
    resultado.falhas = gravado.falhas;

    const idsNovos = new Set(novas.map((r) => r.id));
    const resposta = await getDocs(
      query(collection(db, caminhoRelacoes(organizacaoId)), where("secretaria_ids", "array-contains", intel.secretaria_id))
    );
    for (const d of resposta.docs) {
      const existente = d.data() as RelacaoCatalogo;
      if (idsNovos.has(existente.id) || existente.origem?.gerada_por !== "analise_popi") continue;
      const campos = removerPopiDaRelacao(existente, intel.popi_id, agoraIso, uid);
      if (!campos) continue;
      try {
        await updateDoc(d.ref, stripUndefinedDeep(campos));
        resultado.atualizadas++;
      } catch (err) {
        resultado.falhas++;
        console.warn(`Relações: não foi possível retirar o POPI de ${existente.id}.`, err);
      }
    }
  } catch (err) {
    resultado.falhas++;
    console.warn("Relações: falha ao registrar as relações do POPI.", err);
  }
  return resultado;
}

export interface ContextoCruzadas {
  organizacaoId: string;
  uid: string;
  catalogo: CatalogoPorTipo;
  procedimentos: Map<string, { titulo: string }>;
  secretariaDoPopi: (popiId: string) => string | undefined;
}

/** Registra as relações que a análise transversal encontrou entre procedimentos. */
export async function sincronizarRelacoesCruzadas(
  cruzadas: KgCrossRelationDoc[],
  contexto: ContextoCruzadas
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
  return gravarVarias(contexto.organizacaoId, relacoes, contexto.uid, agoraIso);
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
    await updateDoc(ref, stripUndefinedDeep(campos));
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
  await runTransaction(db, async (tx) => {
    const ref = doc(db, caminhoRelacoes(pedido.organizacaoId), relacao.id);
    const snap = await tx.get(ref);
    if (snap.exists()) tx.update(ref, stripUndefinedDeep(campos));
    else tx.set(ref, stripUndefinedDeep(relacao));
  });
  return { ok: true, relacao };
}
