import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
} from "firebase/firestore";
import { db } from "./firebase";
import { KNOWLEDGE_ENTITY_TYPES, type PopiIntelligenceDoc } from "./types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo } from "./types/catalogo";
import type { MembroOrganizacao, UserProfile } from "./types";
import { isGlobalAdmin, isOrgAdmin } from "./permissions";
import { stripUndefinedDeep } from "./firebaseIntelligenceSync";
import {
  agruparCatalogoPorTipo,
  entradasDoPopi,
  planejarGravacaoCatalogo,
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
    const existente = snap.exists() ? (snap.data() as EntidadeCatalogo) : null;
    const plano = planejarGravacaoCatalogo(existente, entrada, {
      organizacaoId,
      uid,
      agoraIso: new Date().toISOString(),
    });
    if (plano.acao === "criar") {
      tx.set(ref, stripUndefinedDeep(plano.dados));
      return "criada" as const;
    }
    if (plano.acao === "atualizar") {
      tx.update(ref, stripUndefinedDeep(plano.campos));
      return "atualizada" as const;
    }
    return "semMudanca" as const;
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
