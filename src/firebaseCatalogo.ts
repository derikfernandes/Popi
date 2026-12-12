import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { KNOWLEDGE_ENTITY_TYPES, type PopiIntelligenceDoc } from "./types/intelligence";
import type { AcaoValidacao, CatalogoPorTipo, EntidadeCatalogo, ValidacaoEntidade } from "./types/catalogo";
import type { MembroOrganizacao, UserProfile } from "./types";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";
import { stripUndefinedDeep } from "./firebaseIntelligenceSync";
import {
  agruparCatalogoPorTipo,
  entradasDoPopi,
  montarValidacao,
  planejarEdicaoDefinicao,
  planejarGravacaoCatalogo,
  planejarReclassificacao,
  redirecionarEntradaReclassificada,
  tipoCatalogoRestrito,
  type EntradaCatalogo,
} from "./utils/catalogoEntidades";

const SECRETARIAS_POR_CONSULTA = 10;
const GRAVACOES_EM_PARALELO = 4;

export interface ResultadoSincronizacaoCatalogo {
  criadas: number;
  atualizadas: number;
  semMudanca: number;
  falhas: number;
}

function caminhoCatalogo(organizacaoId: string, tipo: string): string {
  return `organizacoes/${organizacaoId}/${tipo}`;
}

async function gravarEntrada(
  organizacaoId: string,
  entrada: EntradaCatalogo,
  uid: string
): Promise<"criada" | "atualizada" | "semMudanca"> {
  const ref = doc(db, caminhoCatalogo(organizacaoId, entrada.tipo), entrada.id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    let alvoRef = ref;
    let alvoEntrada = entrada;
    let existente = snap.exists() ? (snap.data() as EntidadeCatalogo) : null;
    const novoLugar = existente ? redirecionarEntradaReclassificada(existente, entrada) : null;
    if (novoLugar) {
      alvoEntrada = novoLugar;
      alvoRef = doc(db, caminhoCatalogo(organizacaoId, novoLugar.tipo), novoLugar.id);
      const snapNovo = await tx.get(alvoRef);
      existente = snapNovo.exists() ? (snapNovo.data() as EntidadeCatalogo) : null;
    }
    const plano = planejarGravacaoCatalogo(existente, alvoEntrada, {
      organizacaoId,
      uid,
      agoraIso: new Date().toISOString(),
    });
    if (plano.acao === "criar") {
      tx.set(alvoRef, stripUndefinedDeep(plano.dados));
      return "criada" as const;
    }
    if (plano.acao === "atualizar") {
      tx.update(alvoRef, stripUndefinedDeep(plano.campos));
      return "atualizada" as const;
    }
    return "semMudanca" as const;
  });
}

const DOCUMENTOS_POR_LOTE = 400;

export interface AlvoCatalogo {
  tipo: EntidadeCatalogo["tipo"];
  id: string;
}

/** Validar, rejeitar ou voltar para "a validar" várias entidades de uma vez. */
export async function atualizarValidacaoDeEntidades(
  organizacaoId: string,
  alvos: AlvoCatalogo[],
  acao: AcaoValidacao,
  quem: { uid: string; nome: string },
  observacao?: string | null
): Promise<{ validacao: ValidacaoEntidade; atualizado_em: string }> {
  const agoraIso = new Date().toISOString();
  const validacao = montarValidacao(acao, quem, agoraIso, observacao);
  for (let i = 0; i < alvos.length; i += DOCUMENTOS_POR_LOTE) {
    const lote = writeBatch(db);
    for (const alvo of alvos.slice(i, i + DOCUMENTOS_POR_LOTE)) {
      lote.update(doc(db, caminhoCatalogo(organizacaoId, alvo.tipo), alvo.id), {
        validacao,
        atualizado_em: agoraIso,
        atualizado_por: quem.uid,
      });
    }
    await lote.commit();
  }
  return { validacao, atualizado_em: agoraIso };
}

export async function salvarDefinicaoDaEntidade(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  novaDefinicao: string,
  validarJunto: boolean,
  quem: { uid: string; nome: string }
): Promise<Record<string, unknown>> {
  const campos = planejarEdicaoDefinicao(entidade, novaDefinicao, validarJunto, quem, new Date().toISOString());
  const ref = doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id);
  const lote = writeBatch(db);
  lote.update(ref, stripUndefinedDeep(campos));
  await lote.commit();
  return campos;
}

/** Só admin: muda o tipo da entidade. A nova fica "a validar"; a antiga fica arquivada. */
export async function reclassificarEntidade(
  organizacaoId: string,
  entidade: EntidadeCatalogo,
  novoTipo: EntidadeCatalogo["tipo"],
  uid: string
): Promise<void> {
  const plano = planejarReclassificacao(entidade, novoTipo, uid, new Date().toISOString());
  if (plano.ok === false) throw new Error(plano.motivo);
  const refAntiga = doc(db, caminhoCatalogo(organizacaoId, entidade.tipo), entidade.id);
  const refNova = doc(db, caminhoCatalogo(organizacaoId, plano.novoTipo), plano.nova.id);
  await runTransaction(db, async (tx) => {
    const [snapAntiga, snapNova] = await Promise.all([tx.get(refAntiga), tx.get(refNova)]);
    if (!snapAntiga.exists() || (snapAntiga.data() as EntidadeCatalogo).status_registro !== "ativo") {
      throw new Error("Esta entidade mudou enquanto você olhava. Atualize a lista e tente de novo.");
    }
    if (snapNova.exists()) {
      throw new Error("Já existe uma entidade com este nome no tipo escolhido. Valide ou mescle por lá.");
    }
    tx.set(refNova, stripUndefinedDeep(plano.nova));
    tx.update(refAntiga, stripUndefinedDeep(plano.camposDaAntiga));
  });
}

/**
 * Registra no catálogo da organização as entidades de um POPI recém-analisado.
 * Nunca interrompe a análise: falhas são contadas e devolvidas, não lançadas.
 */
export async function sincronizarCatalogoDoPopi(
  intel: PopiIntelligenceDoc,
  organizacaoId: string,
  uid: string
): Promise<ResultadoSincronizacaoCatalogo> {
  const resultado: ResultadoSincronizacaoCatalogo = { criadas: 0, atualizadas: 0, semMudanca: 0, falhas: 0 };
  const entradas = entradasDoPopi(intel);
  const fila = [...entradas];

  const trabalhador = async () => {
    for (let entrada = fila.shift(); entrada; entrada = fila.shift()) {
      try {
        const feito = await gravarEntrada(organizacaoId, entrada, uid);
        if (feito === "criada") resultado.criadas++;
        else if (feito === "atualizada") resultado.atualizadas++;
        else resultado.semMudanca++;
      } catch (err) {
        resultado.falhas++;
        console.warn(`Catálogo: não foi possível registrar ${entrada.tipo}/${entrada.id}.`, err);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(GRAVACOES_EM_PARALELO, entradas.length) }, trabalhador));
  return resultado;
}

export interface ResultadoCarregamentoCatalogo {
  catalogo: CatalogoPorTipo;
  /** Tipos que não puderam ser lidos (por exemplo, por falta de permissão). */
  tiposComFalha: string[];
}

/**
 * Lê o catálogo visível para a pessoa. Risco, controle e dado são lidos por secretaria
 * (as regras só liberam a consulta com o filtro); os demais tipos vêm inteiros.
 */
export async function carregarCatalogoDaOrganizacao(
  organizacaoId: string,
  perfil: UserProfile | null,
  membro: MembroOrganizacao | null
): Promise<ResultadoCarregamentoCatalogo> {
  const verTudo = isGlobalAdmin(perfil) || isOrgAdmin(membro);
  const secretarias = membro?.secretaria_ids || [];
  const todas: EntidadeCatalogo[] = [];
  const tiposComFalha: string[] = [];

  await Promise.all(
    KNOWLEDGE_ENTITY_TYPES.map(async (tipo) => {
      try {
        const colecao = collection(db, caminhoCatalogo(organizacaoId, tipo));
        if (tipoCatalogoRestrito(tipo) && !verTudo) {
          const consultas = secretarias
            .slice(0, SECRETARIAS_POR_CONSULTA)
            .map((secId) => getDocs(query(colecao, where("secretaria_ids", "array-contains", secId))));
          const respostas = await Promise.all(consultas);
          for (const resposta of respostas) {
            for (const d of resposta.docs) todas.push(d.data() as EntidadeCatalogo);
          }
          return;
        }
        const resposta = await getDocs(colecao);
        for (const d of resposta.docs) todas.push(d.data() as EntidadeCatalogo);
      } catch (err) {
        tiposComFalha.push(tipo);
        console.warn(`Catálogo: não foi possível ler ${tipo}.`, err);
      }
    })
  );

  const unicas = new Map<string, EntidadeCatalogo>();
  for (const ent of todas) unicas.set(`${ent.tipo}:${ent.id}`, ent);
  return { catalogo: agruparCatalogoPorTipo([...unicas.values()]), tiposComFalha };
}
