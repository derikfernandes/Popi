import { KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../types/intelligence.js";
import {
  VERSAO_RENOMEACAO,
  type CatalogoPorTipo,
  type EntidadeCatalogo,
  type RenomeacaoDaEntidade,
} from "../types/catalogo.js";
import { idEntidadeCatalogo, montarValidacao, tipoCatalogoTemSufixoSecretaria } from "./catalogoEntidades.js";
import { normalizeEntityStem, normalizePlainText } from "./entityNormalization.js";

/**
 * Renomear uma entidade do catálogo (só administrador da organização). Tudo aqui é lógica pura.
 *
 * O id do documento nunca muda (ligações, relações e POPIs apontam por ele). O nome novo vira o nome
 * principal, o nome antigo vira sinônimo (a busca e os POPs que citam o nome antigo continuam ligados)
 * e a entidade volta para "a validar". As relações não são reescritas: elas apontam pelo id.
 */

export const MAX_NOME_DA_ENTIDADE = 256;
const MAX_SINONIMOS = 100;

export function podeRenomearEntidade(ehAdmin: boolean, entidade: EntidadeCatalogo): boolean {
  return ehAdmin && entidade.tipo !== "procedimento" && entidade.status_registro === "ativo";
}

/** Tira espaços nas pontas e repetidos no meio. */
export function limparNome(nome: string): string {
  return String(nome || "").replace(/\s+/g, " ").trim();
}

function temLetraOuNumero(texto: string): boolean {
  return /[\p{L}\p{N}]/u.test(texto);
}

export interface ColisaoDeNome {
  entidade: EntidadeCatalogo;
  /** Como o nome novo aparece lá: nome principal ou sinônimo. */
  como: "nome" | "sinonimo";
}

export interface ConferenciaDoNome {
  /** Nome inválido (vazio, grande demais, igual ao atual...). Quando existe, não dá para salvar. */
  problema: string | null;
  /** Já existe outra entidade ativa do mesmo tipo com esse nome ou sinônimo: o caminho é fundir. */
  mesmoTipo: ColisaoDeNome[];
  /** Mesmo nome em outro tipo: só aviso. */
  outrosTipos: ColisaoDeNome[];
  /** Registro antigo (arquivado ou já fundido) que ocupa o endereço desse nome no mesmo tipo. */
  registroAntigo: EntidadeCatalogo | null;
}

function colide(e: EntidadeCatalogo, normalizado: string): ColisaoDeNome | null {
  if (e.nome_normalizado === normalizado) return { entidade: e, como: "nome" };
  if ((e.sinonimos_normalizados || []).includes(normalizado)) return { entidade: e, como: "sinonimo" };
  return null;
}

/** Entidades que dividem alguma secretaria (tipos separados por secretaria só colidem dentro da mesma). */
function mesmoEscopo(a: EntidadeCatalogo, b: EntidadeCatalogo): boolean {
  if (!tipoCatalogoTemSufixoSecretaria(a.tipo)) return true;
  const secs = new Set(a.secretaria_ids || []);
  return (b.secretaria_ids || []).some((s) => secs.has(s));
}

function mesmaOrganizacao(a: EntidadeCatalogo, b: EntidadeCatalogo): boolean {
  return !a.organizacao_id || !b.organizacao_id || a.organizacao_id === b.organizacao_id;
}

/**
 * Confere o nome novo com o catálogo já carregado (só entidades da mesma organização).
 * Mesmo tipo + mesma secretaria (nos tipos separados por secretaria) = duplicata: sugerir fusão.
 * Outro tipo = só aviso.
 */
export function conferirNomeNovo(
  catalogo: CatalogoPorTipo,
  entidade: EntidadeCatalogo,
  nomeNovo: string
): ConferenciaDoNome {
  const nome = limparNome(nomeNovo);
  const vazio: ConferenciaDoNome = { problema: null, mesmoTipo: [], outrosTipos: [], registroAntigo: null };
  if (!nome) return { ...vazio, problema: "Escreva o nome novo." };
  if (nome.length > MAX_NOME_DA_ENTIDADE) {
    return { ...vazio, problema: `O nome pode ter no máximo ${MAX_NOME_DA_ENTIDADE} caracteres.` };
  }
  if (!temLetraOuNumero(nome)) return { ...vazio, problema: "O nome precisa ter pelo menos uma letra ou número." };
  if (nome === entidade.nome) return { ...vazio, problema: "Este já é o nome atual." };

  const normalizado = normalizeEntityStem(nome, entidade.tipo);
  const mesmoTipo: ColisaoDeNome[] = [];
  let registroAntigo: EntidadeCatalogo | null = null;
  const idNovo =
    entidade.secretaria_ids.length === 1 || !tipoCatalogoTemSufixoSecretaria(entidade.tipo)
      ? idEntidadeCatalogo(entidade.tipo, nome, entidade.secretaria_ids[0] || "")
      : null;
  for (const e of catalogo[entidade.tipo] || []) {
    if (e.id === entidade.id || !mesmaOrganizacao(entidade, e)) continue;
    if (e.status_registro === "ativo") {
      const c = colide(e, normalizado);
      if (c && mesmoEscopo(entidade, e)) mesmoTipo.push(c);
    } else if (idNovo && e.id === idNovo) {
      registroAntigo = e;
    }
  }

  const outrosTipos: ColisaoDeNome[] = [];
  for (const tipo of KNOWLEDGE_ENTITY_TYPES as readonly KnowledgeEntityType[]) {
    if (tipo === entidade.tipo || tipo === "procedimento") continue;
    const alvo = normalizeEntityStem(nome, tipo);
    for (const e of catalogo[tipo] || []) {
      if (e.status_registro !== "ativo" || !mesmaOrganizacao(entidade, e)) continue;
      const c = colide(e, alvo);
      if (c) outrosTipos.push(c);
    }
  }
  return { problema: null, mesmoTipo, outrosTipos, registroAntigo };
}

export type AntesEDepoisDoNome = {
  eraNome: string;
  vaiVirar: string;
  /** O nome antigo passa a aparecer como "também aparece como". */
  nomeAntigoViraSinonimo: boolean;
  voltaAValidar: boolean;
};

export function antesEDepoisDoNome(entidade: EntidadeCatalogo, nomeNovo: string): AntesEDepoisDoNome {
  const vaiVirar = limparNome(nomeNovo);
  return {
    eraNome: entidade.nome,
    vaiVirar,
    nomeAntigoViraSinonimo: precisaAdicionarSinonimo(entidade, vaiVirar),
    voltaAValidar: (entidade.validacao?.status || "pendente") !== "pendente",
  };
}

function precisaAdicionarSinonimo(entidade: EntidadeCatalogo, nomeNovo: string): boolean {
  const antigo = entidade.nome;
  if (normalizePlainText(antigo) === normalizePlainText(nomeNovo)) return false;
  return !(entidade.sinonimos || []).some((s) => normalizePlainText(s) === normalizePlainText(antigo));
}

export type PlanoRenomeacao =
  | { ok: true; campos: Record<string, unknown>; renomeada: RenomeacaoDaEntidade; voltaAValidar: boolean }
  | { ok: false; motivo: string };

/** Campos a gravar no documento. Não confere duplicata (isso é com `conferirNomeNovo`, que precisa do catálogo). */
export function planejarRenomeacao(
  entidade: EntidadeCatalogo,
  nomeNovo: string,
  quem: { uid: string; nome: string },
  agoraIso: string
): PlanoRenomeacao {
  if (entidade.tipo === "procedimento") {
    return { ok: false, motivo: "O nome de um procedimento é o título do POPI e não pode ser editado aqui." };
  }
  if (entidade.status_registro !== "ativo") return { ok: false, motivo: "Só entidades ativas podem ser renomeadas." };
  const nome = limparNome(nomeNovo);
  if (!nome) return { ok: false, motivo: "Escreva o nome novo." };
  if (nome.length > MAX_NOME_DA_ENTIDADE) {
    return { ok: false, motivo: `O nome pode ter no máximo ${MAX_NOME_DA_ENTIDADE} caracteres.` };
  }
  if (!temLetraOuNumero(nome)) return { ok: false, motivo: "O nome precisa ter pelo menos uma letra ou número." };
  if (nome === entidade.nome) return { ok: false, motivo: "Este já é o nome atual." };

  const sinonimos = entidade.sinonimos || [];
  const sinonimosNormalizados = entidade.sinonimos_normalizados || [];
  const adicionaSinonimo = precisaAdicionarSinonimo(entidade, nome);
  if (adicionaSinonimo && sinonimos.length >= MAX_SINONIMOS) {
    return { ok: false, motivo: "Esta entidade já tem o máximo de sinônimos. Remova algum antes de renomear." };
  }

  const nomeNormalizadoAntigo = entidade.nome_normalizado || normalizeEntityStem(entidade.nome, entidade.tipo);
  const nomeNormalizadoNovo = normalizeEntityStem(nome, entidade.tipo);
  const antigoNormalizadoJaExiste = sinonimosNormalizados.includes(nomeNormalizadoAntigo);

  const renomeada: RenomeacaoDaEntidade = {
    versao: VERSAO_RENOMEACAO,
    feita_em: agoraIso,
    feita_por_uid: quem.uid,
    feita_por_nome: quem.nome ? quem.nome.slice(0, 256) : null,
    nome_anterior: entidade.nome,
    nome_normalizado_anterior: nomeNormalizadoAntigo,
    nome_depois: nome,
    nome_normalizado_depois: nomeNormalizadoNovo,
    sinonimo_adicionado: adicionaSinonimo ? entidade.nome : null,
    sinonimo_normalizado_adicionado:
      adicionaSinonimo && !antigoNormalizadoJaExiste && nomeNormalizadoAntigo !== nomeNormalizadoNovo
        ? nomeNormalizadoAntigo
        : null,
    validacao_anterior: entidade.validacao || montarValidacao("pendente", quem, agoraIso),
  };

  const campos: Record<string, unknown> = {
    nome,
    nome_normalizado: nomeNormalizadoNovo,
    renomeada,
    atualizado_em: agoraIso,
    atualizado_por: quem.uid,
  };
  if (renomeada.sinonimo_adicionado) campos.sinonimos = [...sinonimos, renomeada.sinonimo_adicionado];
  if (renomeada.sinonimo_normalizado_adicionado) {
    campos.sinonimos_normalizados = [...sinonimosNormalizados, renomeada.sinonimo_normalizado_adicionado];
  }
  const voltaAValidar = (entidade.validacao?.status || "pendente") !== "pendente";
  if (voltaAValidar) campos.validacao = montarValidacao("pendente", quem, agoraIso);
  return { ok: true, campos, renomeada, voltaAValidar };
}

/** O que acontece com a validação quando a renomeação é desfeita. */
export type SituacaoDaValidacaoNoDesfazer = "restaurada" | "a_validar" | "outra_pessoa";

export type PlanoDesfazerRenomeacao =
  | { ok: true; campos: Record<string, unknown>; validacao: SituacaoDaValidacaoNoDesfazer; nomeRestaurado: string; quemValidou: string | null }
  | { ok: false; motivo: string };

/** A renomeação mais recente que ainda dá para desfazer (o nome atual é o que ela colocou). */
export function renomeacaoQuePodeDesfazer(entidade: EntidadeCatalogo): RenomeacaoDaEntidade | null {
  const r = entidade.renomeada;
  if (!r || entidade.status_registro !== "ativo" || entidade.tipo === "procedimento") return null;
  if (limparNome(entidade.nome) !== limparNome(r.nome_depois)) return null;
  // As regras do banco deixam um membro da secretaria gravar o campo `renomeada` sem mexer no nome;
  // por isso só se oferece desfazer quando o registro bate com o nome atual e com o nome de antes.
  if (entidade.nome_normalizado !== r.nome_normalizado_depois) return null;
  if (normalizeEntityStem(r.nome_anterior, entidade.tipo) !== r.nome_normalizado_anterior) return null;
  if (r.sinonimo_adicionado && !(entidade.sinonimos || []).includes(r.sinonimo_adicionado)) return null;
  return r;
}

/**
 * Devolve o nome e os sinônimos de antes. A validação só volta se foi o próprio administrador que está
 * desfazendo quem a tinha dado (as regras do banco só aceitam validação com o nome de quem a faz); nos
 * outros casos a entidade fica "a validar" e a tela diz isso.
 */
export function planejarDesfazerRenomeacao(
  entidade: EntidadeCatalogo,
  quem: { uid: string; nome: string },
  agoraIso: string
): PlanoDesfazerRenomeacao {
  const r = entidade.renomeada;
  if (!r) return { ok: false, motivo: "Esta entidade não foi renomeada." };
  if (entidade.status_registro !== "ativo") return { ok: false, motivo: "Só entidades ativas podem ter a renomeação desfeita." };
  if (!renomeacaoQuePodeDesfazer(entidade)) {
    return {
      ok: false,
      motivo: "O nome mudou depois dessa renomeação. Para voltar ao nome antigo, renomeie de novo.",
    };
  }
  const campos: Record<string, unknown> = {
    nome: r.nome_anterior,
    nome_normalizado: r.nome_normalizado_anterior,
    renomeada: null,
    atualizado_em: agoraIso,
    atualizado_por: quem.uid,
  };
  if (r.sinonimo_adicionado) {
    campos.sinonimos = (entidade.sinonimos || []).filter((s) => s !== r.sinonimo_adicionado);
  }
  if (r.sinonimo_normalizado_adicionado) {
    campos.sinonimos_normalizados = (entidade.sinonimos_normalizados || []).filter(
      (s) => s !== r.sinonimo_normalizado_adicionado
    );
  }

  const antes = r.validacao_anterior;
  const atual = entidade.validacao?.status || "pendente";
  let situacao: SituacaoDaValidacaoNoDesfazer;
  if (!antes || antes.status === "pendente") {
    situacao = "a_validar";
    if (atual !== "pendente") campos.validacao = montarValidacao("pendente", quem, agoraIso);
  } else if (antes.validado_por_uid && antes.validado_por_uid === quem.uid) {
    situacao = "restaurada";
    campos.validacao = antes;
  } else {
    situacao = "outra_pessoa";
    if (atual !== "pendente") campos.validacao = montarValidacao("pendente", quem, agoraIso);
  }
  return { ok: true, campos, validacao: situacao, nomeRestaurado: r.nome_anterior, quemValidou: antes?.validado_por_nome || null };
}

export function fraseDoDesfazerSobreValidacao(situacao: SituacaoDaValidacaoNoDesfazer, quemValidou?: string | null): string {
  if (situacao === "restaurada") return " A validação de antes também voltou.";
  if (situacao === "outra_pessoa") {
    return ` A entidade continua "a validar": a validação de antes era de ${quemValidou || "outra pessoa"} e precisa ser dada de novo.`;
  }
  return ' A entidade continua "a validar".';
}
