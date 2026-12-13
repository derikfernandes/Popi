import type { DefinicaoAnteriorDaFusao, EntidadeCatalogo, ValidacaoEntidade } from "../types/catalogo.js";
import { montarValidacao } from "./catalogoEntidades.js";

/**
 * O que acontece com a definição quando duas entidades são fundidas.
 * Só há o que escolher quando as duas têm definição e elas são diferentes. Mudou a definição de
 * quem fica? Ela volta para "a validar". Tudo aqui é lógica pura.
 */

export const MAX_DEFINICAO_NA_FUSAO = 1000;

export type OrigemDaDefinicao = "ia" | "humano" | "migracao";

/**
 *  - manter: continua a definição de quem fica (padrão);
 *  - outra: usa a definição da entidade que sai;
 *  - texto: um texto final escrito ou revisado pela pessoa (inclusive o sugerido pela IA).
 *    `origem` é "ia" só quando o texto é exatamente o que a IA sugeriu.
 */
export type EscolhaDeDefinicao =
  | { modo: "manter" }
  | { modo: "outra" }
  | { modo: "texto"; texto: string; origem: "ia" | "humano" };

export const ESCOLHA_PADRAO: EscolhaDeDefinicao = { modo: "manter" };

function limpa(texto: string | null | undefined): string {
  return (texto || "").trim();
}

/** As duas têm definição e são diferentes: só então a pessoa escolhe. */
export function precisaEscolherDefinicao(fica: Pick<EntidadeCatalogo, "definicao">, duplicado: Pick<EntidadeCatalogo, "definicao">): boolean {
  const a = limpa(fica.definicao);
  const b = limpa(duplicado.definicao);
  return a !== "" && b !== "" && a !== b;
}

export type DefinicaoDaFusao =
  | { ok: false; motivo: string }
  | {
      ok: true;
      /** Texto final da definição de quem fica. */
      texto: string;
      origem: OrigemDaDefinicao | null;
      muda: boolean;
    };

/** Resolve a escolha em um texto final, ou recusa quando ela não vale. */
export function resolverDefinicaoDaFusao(
  fica: Pick<EntidadeCatalogo, "definicao" | "definicao_origem">,
  duplicado: Pick<EntidadeCatalogo, "definicao" | "definicao_origem">,
  escolha: EscolhaDeDefinicao | null | undefined
): DefinicaoDaFusao {
  const atual = limpa(fica.definicao);
  const efetiva = escolha || ESCOLHA_PADRAO;
  if (efetiva.modo === "manter") return { ok: true, texto: atual, origem: fica.definicao_origem ?? null, muda: false };
  if (!precisaEscolherDefinicao(fica, duplicado)) {
    return { ok: false, motivo: "Não há duas definições diferentes para escolher entre elas." };
  }
  if (efetiva.modo === "outra") {
    const texto = limpa(duplicado.definicao);
    return { ok: true, texto, origem: duplicado.definicao_origem ?? "humano", muda: texto !== atual };
  }
  const texto = limpa(efetiva.texto);
  if (!texto) return { ok: false, motivo: "A definição final não pode ficar vazia." };
  if (texto.length > MAX_DEFINICAO_NA_FUSAO) {
    return { ok: false, motivo: `A definição final passou de ${MAX_DEFINICAO_NA_FUSAO} caracteres. Encurte o texto.` };
  }
  return { ok: true, texto, origem: efetiva.origem === "ia" ? "ia" : "humano", muda: texto !== atual };
}

export interface PlanoDaDefinicao {
  ok: true;
  /** Campos a gravar em quem fica (vazio quando a definição não muda). */
  campos: Record<string, unknown>;
  /** Para o Desfazer; só quando a definição mudou. */
  anterior: DefinicaoAnteriorDaFusao | null;
}

export function planejarDefinicaoDaFusao(
  fica: EntidadeCatalogo,
  duplicado: EntidadeCatalogo,
  escolha: EscolhaDeDefinicao | null | undefined,
  quem: { uid: string; nome: string },
  agoraIso: string
): PlanoDaDefinicao | { ok: false; motivo: string } {
  const final = resolverDefinicaoDaFusao(fica, duplicado, escolha);
  if (final.ok === false) return final;
  if (!final.muda) return { ok: true, campos: {}, anterior: null };

  const campos: Record<string, unknown> = { definicao: final.texto, definicao_origem: final.origem };
  const status = fica.validacao?.status || "pendente";
  if (status !== "pendente") campos.validacao = montarValidacao("pendente", quem, agoraIso);
  return {
    ok: true,
    campos,
    anterior: {
      definicao: fica.definicao || "",
      definicao_origem: fica.definicao_origem ?? null,
      validacao: fica.validacao,
      definicao_depois: final.texto,
    },
  };
}

/** Antes e depois, em texto, para a tela de confirmação (vale para as três opções). */
export interface AntesEDepoisDaDefinicao {
  eram: { fica: { nome: string; texto: string }; outra: { nome: string; texto: string } };
  vaiVirar: string;
  muda: boolean;
  voltaAValidar: boolean;
  /** Quando a escolha não vale (texto vazio ou comprido demais). */
  problema: string | null;
}

export function antesEDepoisDaDefinicao(
  fica: EntidadeCatalogo,
  duplicado: EntidadeCatalogo,
  escolha: EscolhaDeDefinicao | null | undefined
): AntesEDepoisDaDefinicao {
  const final = resolverDefinicaoDaFusao(fica, duplicado, escolha);
  const atual = limpa(fica.definicao);
  const eram = {
    fica: { nome: fica.nome, texto: atual },
    outra: { nome: duplicado.nome, texto: limpa(duplicado.definicao) },
  };
  if (final.ok === false) return { eram, vaiVirar: atual, muda: false, voltaAValidar: false, problema: final.motivo };
  return {
    eram,
    vaiVirar: final.texto,
    muda: final.muda,
    voltaAValidar: final.muda && (fica.validacao?.status || "pendente") !== "pendente",
    problema: null,
  };
}

export type SituacaoDaDefinicaoNoDesfazer = "restaurada" | "mantida" | "nenhuma";

export interface RestauracaoDaDefinicao {
  situacao: SituacaoDaDefinicaoNoDesfazer;
  campos: Record<string, unknown>;
}

function mesmaValidacao(a: ValidacaoEntidade | undefined, b: ValidacaoEntidade | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * O que o Desfazer faz com a definição. Fusões antigas (sem registro da definição) não mexem em nada.
 * Se a definição foi editada depois da fusão, ela é mantida: o Desfazer nunca apaga uma edição feita
 * depois. `desfeitaDe` é o id do registro, que as regras do banco conferem ao aceitar a validação de volta.
 */
export function planejarRestauracaoDaDefinicao(
  fica: Pick<EntidadeCatalogo, "definicao" | "validacao">,
  anterior: DefinicaoAnteriorDaFusao | null | undefined,
  desfeitaDe: string
): RestauracaoDaDefinicao {
  if (!anterior) return { situacao: "nenhuma", campos: {} };
  if (limpa(fica.definicao) !== limpa(anterior.definicao_depois)) return { situacao: "mantida", campos: {} };
  const campos: Record<string, unknown> = {
    definicao: anterior.definicao,
    definicao_origem: anterior.definicao_origem ?? null,
  };
  if (!mesmaValidacao(fica.validacao, anterior.validacao)) {
    campos.validacao = anterior.validacao;
    campos.desfeita_fusao_id = desfeitaDe;
  }
  return { situacao: "restaurada", campos };
}

/** O que a tela guarda enquanto a pessoa decide sobre a definição. */
export interface EstadoDaEscolhaDeDefinicao {
  modo: "manter" | "outra" | "ia";
  /** Texto da caixa editável da opção da IA (começa com a sugestão). */
  textoIA: string;
  /** Última sugestão recebida da IA; serve para saber se a pessoa editou o texto. */
  sugestaoIA: string | null;
}

export const ESTADO_INICIAL_DA_ESCOLHA: EstadoDaEscolhaDeDefinicao = { modo: "manter", textoIA: "", sugestaoIA: null };

/** Escolha pronta para a fusão, ou null enquanto a opção da IA ainda não tem texto. */
export function escolhaDoEstado(estado: EstadoDaEscolhaDeDefinicao): EscolhaDeDefinicao | null {
  if (estado.modo === "manter") return { modo: "manter" };
  if (estado.modo === "outra") return { modo: "outra" };
  const texto = estado.textoIA.trim();
  if (!texto) return null;
  return { modo: "texto", texto, origem: estado.sugestaoIA !== null && texto === estado.sugestaoIA.trim() ? "ia" : "humano" };
}

export type RespostaDaJuncao = { ok: true; texto: string } | { ok: false; motivo: string };

export interface PedidoParaIA {
  tipo: string;
  a: { organizacao_id: string; nome: string; definicao: string };
  b: { organizacao_id: string; nome: string; definicao: string };
}

/**
 * Pede à IA uma definição única. Só vão para a IA o tipo, o nome e a definição das duas entidades
 * (e a organização de cada uma, para o servidor recusar mistura). Qualquer falha vira uma mensagem;
 * nunca lança, para as opções "manter" e "usar a outra" continuarem funcionando.
 */
export async function pedirSugestaoDeJuncao(
  fica: Pick<EntidadeCatalogo, "tipo" | "organizacao_id" | "nome" | "definicao">,
  sai: Pick<EntidadeCatalogo, "tipo" | "organizacao_id" | "nome" | "definicao">,
  chamar: (pedido: PedidoParaIA) => Promise<{ definicao: string }>
): Promise<RespostaDaJuncao> {
  if (fica.organizacao_id !== sai.organizacao_id || fica.tipo !== sai.tipo) {
    return { ok: false, motivo: "Entidades de organizações ou tipos diferentes nunca se misturam." };
  }
  try {
    const resposta = await chamar({
      tipo: fica.tipo,
      a: { organizacao_id: fica.organizacao_id, nome: fica.nome, definicao: limpa(fica.definicao) },
      b: { organizacao_id: sai.organizacao_id, nome: sai.nome, definicao: limpa(sai.definicao) },
    });
    const texto = limpa(resposta?.definicao);
    if (!texto) return { ok: false, motivo: "A IA não devolveu um texto. Escolha uma das duas definições ou tente de novo." };
    if (texto.length > MAX_DEFINICAO_NA_FUSAO) {
      return { ok: false, motivo: "A IA devolveu um texto longo demais. Escolha uma das duas definições ou tente de novo." };
    }
    return { ok: true, texto };
  } catch (err) {
    const detalhe = err instanceof Error && err.message ? ` (${err.message})` : "";
    return { ok: false, motivo: `Não foi possível sugerir a junção com a IA${detalhe}. Você ainda pode manter a definição atual ou usar a da outra.` };
  }
}

/** Frase simples sobre a definição para mostrar depois de desfazer. */
export function fraseDoDesfazerSobreDefinicao(situacao: SituacaoDaDefinicaoNoDesfazer | undefined): string {
  if (situacao === "restaurada") return " A definição e a situação de validação voltaram ao que eram antes da fusão.";
  if (situacao === "mantida") return " A definição foi editada depois da fusão, então foi mantida como está.";
  return "";
}
