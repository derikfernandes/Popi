/**
 * Numeração dos POPIs: um contador por secretaria e ano em `counters/{secretariaId}_{ano}`.
 * O contador só sobe, então duas pessoas criando ao mesmo tempo recebem números diferentes e o
 * número de um POPI excluído não volta a ser usado. Recebe o `Firestore` para poder ser testado
 * contra o emulador com as rules reais.
 */
import { doc, getDoc, runTransaction, type Firestore } from "firebase/firestore";
import type { Counter } from "./types";
import { listPopisForOrg } from "./orgQueries";
import { maiorSequencia } from "./utils/sequentialNumber";

export interface PedidoDeSequencia {
  organizacaoId: string;
  secretariaId: string;
  ano: number;
  /** Maior sequência que o app já conhece para a secretaria no ano. */
  maiorConhecido?: number;
}

/** As rules publicadas ainda não liberam `counters`. */
export class ContadorIndisponivelError extends Error {
  constructor() {
    super(
      "O contador de numeração não está liberado no banco. Publique as regras do Firestore atualizadas (firebase deploy --only firestore:rules)."
    );
    this.name = "ContadorIndisponivelError";
  }
}

const MAX_TENTATIVAS = 10;

function codigoDoErro(err: unknown): string {
  return String((err as { code?: string } | null)?.code || "");
}

async function maiorSequenciaNoBanco(banco: Firestore, pedido: PedidoDeSequencia): Promise<number> {
  const popis = await listPopisForOrg(banco, [pedido.secretariaId], pedido.organizacaoId);
  return Math.max(
    pedido.maiorConhecido ?? 0,
    maiorSequencia(popis, pedido.secretariaId, pedido.ano)
  );
}

/** Reserva o próximo número da secretaria no ano. Cada número é entregue uma única vez. */
export async function reservarSequencia(
  banco: Firestore,
  pedido: PedidoDeSequencia
): Promise<number> {
  const { organizacaoId, secretariaId, ano } = pedido;
  const id = `${secretariaId}_${ano}`;
  const ref = doc(banco, "counters", id);

  let contadorExiste: boolean;
  try {
    contadorExiste = (await getDoc(ref)).exists();
  } catch (err) {
    if (codigoDoErro(err) === "permission-denied") throw new ContadorIndisponivelError();
    throw err;
  }

  // Só o primeiro uso do contador consulta os POPIs: ele começa depois do maior número existente.
  const piso = contadorExiste
    ? pedido.maiorConhecido ?? 0
    : await maiorSequenciaNoBanco(banco, pedido);

  for (let tentativa = 1; ; tentativa++) {
    try {
      return await runTransaction(banco, async (tx) => {
        const snap = await tx.get(ref);
        const ultimo = snap.exists() ? (snap.data() as Counter).last_number : 0;
        const proximo = Math.max(ultimo, piso) + 1;
        const contador: Counter = {
          id,
          organizacao_id: organizacaoId,
          secretaria_id: secretariaId,
          year: ano,
          last_number: proximo,
          updated_at: new Date().toISOString(),
        };
        tx.set(ref, contador);
        return proximo;
      });
    } catch (err) {
      // Quem perde a disputa pelo mesmo número recebe "permission-denied" (as rules só
      // aceitam o contador subindo), e o SDK não repete a transação nesse caso.
      const disputa = ["permission-denied", "aborted", "failed-precondition"].includes(
        codigoDoErro(err)
      );
      if (!disputa || tentativa >= MAX_TENTATIVAS) throw err;
      await new Promise((ok) => setTimeout(ok, Math.random() * 100 * tentativa));
    }
  }
}

/**
 * Sequência para um POPI novo. Enquanto as rules com `counters` não forem publicadas, usa o maior
 * número do banco: continua criando POPI, mas sem garantia contra duas criações simultâneas.
 */
export async function gerarSequenciaDeCriacao(
  banco: Firestore,
  pedido: PedidoDeSequencia
): Promise<number> {
  try {
    return await reservarSequencia(banco, pedido);
  } catch (err) {
    if (!(err instanceof ContadorIndisponivelError)) throw err;
    console.warn("Numeração sem contador:", err.message);
    return (await maiorSequenciaNoBanco(banco, pedido)) + 1;
  }
}
