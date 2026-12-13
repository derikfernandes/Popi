import type {
  DefinicaoAnteriorDaFusao,
  EntidadeCatalogo,
  FusaoDaEntidade,
  PassoFusaoRelacao,
  PontaDaFusao,
} from "../types/catalogo.js";
import { VERSAO_FUSAO } from "../types/catalogo.js";
import type { RelacaoCatalogo } from "../types/relacao.js";
import type { MembroOrganizacao, UserProfile } from "../types.js";
import {
  podeAdministrarCatalogo,
  tipoCatalogoRestrito,
} from "./catalogoEntidades.js";
import {
  planejarDefinicaoDaFusao,
  planejarRestauracaoDaDefinicao,
  precisaEscolherDefinicao,
  type EscolhaDeDefinicao,
  type SituacaoDaDefinicaoNoDesfazer,
} from "./definicaoNaFusao.js";
import { normalizeEntityStem, normalizePlainText } from "./entityNormalization.js";
import { chaveRef, fundirRelacao } from "./relacoesCatalogo.js";

/**
 * Fusão de dois documentos do mesmo tipo e da mesma organização que são a mesma coisa.
 * O documento escolhido para ficar recebe nome, sinônimos, POPIs e ligações do outro; o outro
 * vira um registro "mesclado" que só guarda para onde foi e o que foi mudado (para desfazer).
 *
 * Tudo aqui é lógica pura: nada fala com o Firestore.
 */

// A fusão é gravada de uma vez só (lote de até 500 escritas): duas para as entidades e até
// duas por ligação. O limite deixa folga, e o registro de desfazer precisa caber no documento.
export const MAX_RELACOES_NA_FUSAO = 150;
export const LIMITE_TAMANHO_REGISTRO_FUSAO = 600_000;
const MAX_SINONIMOS = 100;
const MAX_POPIS = 2000;
const MAX_SECRETARIAS = 50;

export type ResultadoPermissao = { ok: true } | { ok: false; motivo: string };

function contidoEm(itens: readonly string[] | undefined, alvo: readonly string[]): boolean {
  return (itens || []).every((i) => alvo.includes(i));
}

function mesmoConjunto(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && contidoEm(a, b);
}

function pontaDe(ent: Pick<EntidadeCatalogo, "tipo" | "id" | "nome">): PontaDaFusao {
  return { tipo: ent.tipo, id: ent.id, nome: ent.nome.slice(0, 256) };
}

/**
 * Quem pode fundir: o admin da organização, qualquer par do mesmo tipo; usuário comum só quando
 * as duas entidades aparecem apenas em secretarias dele. Risco, controle e dado de usuário comum
 * só se fundem quando aparecem exatamente nas mesmas secretarias (a fusão nunca alarga a visibilidade).
 */
export function podeFundirEntidades(
  perfil: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined,
  fica: EntidadeCatalogo,
  duplicado: EntidadeCatalogo
): ResultadoPermissao {
  if (fica.organizacao_id !== duplicado.organizacao_id) {
    return { ok: false, motivo: "Entidades de organizações diferentes nunca se misturam." };
  }
  if (fica.tipo !== duplicado.tipo) {
    return { ok: false, motivo: 'Só dá para fundir entidades do mesmo tipo. Para mudar o tipo, use "Mudar tipo".' };
  }
  if (fica.tipo === "procedimento") {
    return { ok: false, motivo: "Procedimentos são os próprios POPIs e não se fundem." };
  }
  if (fica.id === duplicado.id) {
    return { ok: false, motivo: "Escolha duas entidades diferentes." };
  }
  if (fica.status_registro !== "ativo" || duplicado.status_registro !== "ativo") {
    return { ok: false, motivo: "Só entidades ativas podem ser fundidas." };
  }
  for (const ent of [fica, duplicado]) {
    if (ent.validacao?.status === "rejeitada") {
      return {
        ok: false,
        motivo: `"${ent.nome}" está rejeitada. Volte para "a validar" antes de fundir.`,
      };
    }
  }
  if (podeAdministrarCatalogo(perfil, membro)) return { ok: true };
  if (!membro || !membro.active) {
    return { ok: false, motivo: "Você não tem permissão para fundir entidades." };
  }
  const minhas = membro.secretaria_ids || [];
  if (!contidoEm(fica.secretaria_ids, minhas) || !contidoEm(duplicado.secretaria_ids, minhas)) {
    return {
      ok: false,
      motivo:
        "Você só pode fundir entidades que aparecem apenas nas suas secretarias. Peça a um administrador da organização.",
    };
  }
  if (tipoCatalogoRestrito(fica.tipo) && !mesmoConjunto(fica.secretaria_ids, duplicado.secretaria_ids)) {
    return {
      ok: false,
      motivo:
        "Risco, controle e dado de secretarias diferentes só podem ser fundidos por um administrador da organização.",
    };
  }
  return { ok: true };
}

/** Entidades que a pessoa pode escolher para fundir com esta (mesmo tipo, mesma organização). */
export function candidatosParaFundir(
  perfil: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined,
  entidade: EntidadeCatalogo,
  lista: EntidadeCatalogo[]
): EntidadeCatalogo[] {
  return lista.filter((e) => e.id !== entidade.id && podeFundirEntidades(perfil, membro, entidade, e).ok);
}

/** Avisos em linguagem simples para mostrar antes da pessoa confirmar. */
export function avisosDaFusao(fica: EntidadeCatalogo, duplicado: EntidadeCatalogo): string[] {
  const avisos: string[] = [];
  const novas = (duplicado.secretaria_ids || []).filter((s) => !(fica.secretaria_ids || []).includes(s));
  const novasDoQueFica = (fica.secretaria_ids || []).filter((s) => !(duplicado.secretaria_ids || []).includes(s));
  if (tipoCatalogoRestrito(fica.tipo) && (novas.length > 0 || novasDoQueFica.length > 0)) {
    avisos.push(
      "Esta entidade só aparece para as secretarias onde é citada. Depois da fusão, ela passa a aparecer para as secretarias das duas."
    );
  }
  const a = fica.validacao?.status || "pendente";
  const b = duplicado.validacao?.status || "pendente";
  if (a !== b) {
    avisos.push(
      `"${fica.nome}" está ${rotuloStatus(a)} e "${duplicado.nome}" está ${rotuloStatus(b)}. A que fica mantém a própria situação.`
    );
  }
  if ((duplicado.definicao || "").trim() && !precisaEscolherDefinicao(fica, duplicado) && (duplicado.definicao || "").trim() !== (fica.definicao || "").trim()) {
    avisos.push("A definição da outra entidade não é aproveitada. Ela fica guardada caso a fusão seja desfeita.");
  }
  return avisos;
}

function rotuloStatus(status: string): string {
  return status === "validada" ? "validada" : status === "rejeitada" ? "rejeitada" : "a validar";
}

// --- Entidades ---------------------------------------------------------------------------

export interface PlanoFusaoEntidades {
  ok: true;
  camposDoQueFica: Record<string, unknown>;
  camposDoDuplicadoSemRegistro: Record<string, unknown>;
  adicionados: Pick<
    FusaoDaEntidade,
    "sinonimos_adicionados" | "sinonimos_normalizados_adicionados" | "popis_adicionados" | "secretarias_adicionadas"
  >;
  /** Só quando a fusão mudou a definição de quem fica. */
  definicaoAnterior: DefinicaoAnteriorDaFusao | null;
}

export type ResultadoPlanoFusaoEntidades = PlanoFusaoEntidades | { ok: false; motivo: string };

/**
 * O nome do duplicado e os sinônimos dele viram sinônimos do que fica; POPIs e secretarias se somam.
 * O que fica mantém nome, definição e validação, a menos que a pessoa escolha outra definição (aí a
 * validação volta para "a validar"; ver `definicaoNaFusao`). Recusa quando passaria dos limites dos documentos
 * (nada é cortado em silêncio, senão a IA recriaria o duplicado).
 */
export function planejarFusaoEntidades(
  fica: EntidadeCatalogo,
  duplicado: EntidadeCatalogo,
  quem: { uid: string; nome: string },
  agoraIso: string,
  escolhaDeDefinicao?: EscolhaDeDefinicao | null
): ResultadoPlanoFusaoEntidades {
  const definicao = planejarDefinicaoDaFusao(fica, duplicado, escolhaDeDefinicao, quem, agoraIso);
  if (definicao.ok === false) return definicao;

  const nomeFica = normalizePlainText(fica.nome);
  const conhecidos = new Set<string>([nomeFica, ...(fica.sinonimos || []).map(normalizePlainText)]);
  const sinonimosAdicionados: string[] = [];
  for (const nome of [duplicado.nome, ...(duplicado.sinonimos || [])]) {
    const chave = normalizePlainText(nome);
    if (!chave || conhecidos.has(chave)) continue;
    conhecidos.add(chave);
    sinonimosAdicionados.push(nome);
  }
  const sinonimos = [...(fica.sinonimos || []), ...sinonimosAdicionados];
  if (sinonimos.length > MAX_SINONIMOS) {
    return { ok: false, motivo: `Juntas, as duas teriam mais de ${MAX_SINONIMOS} sinônimos. Limpe alguns antes de fundir.` };
  }

  const normalizadosConhecidos = new Set<string>([fica.nome_normalizado, ...(fica.sinonimos_normalizados || [])]);
  const normalizadosAdicionados: string[] = [];
  const candidatos = [
    duplicado.nome_normalizado,
    ...(duplicado.sinonimos_normalizados || []),
    ...sinonimosAdicionados.map((s) => normalizeEntityStem(s, fica.tipo)),
  ];
  for (const n of candidatos) {
    if (!n || normalizadosConhecidos.has(n)) continue;
    normalizadosConhecidos.add(n);
    normalizadosAdicionados.push(n);
  }
  const sinonimosNormalizados = [...(fica.sinonimos_normalizados || []), ...normalizadosAdicionados];
  if (sinonimosNormalizados.length > MAX_SINONIMOS) {
    return { ok: false, motivo: `Juntas, as duas teriam mais de ${MAX_SINONIMOS} sinônimos. Limpe alguns antes de fundir.` };
  }

  const popisAdicionados = (duplicado.popi_ids || []).filter((id) => !(fica.popi_ids || []).includes(id));
  const popis = [...(fica.popi_ids || []), ...popisAdicionados];
  if (popis.length > MAX_POPIS) {
    return { ok: false, motivo: "Juntas, as duas aparecem em POPIs demais para caber em uma só entidade." };
  }
  const secretariasAdicionadas = (duplicado.secretaria_ids || []).filter((s) => !(fica.secretaria_ids || []).includes(s));
  const secretarias = [...(fica.secretaria_ids || []), ...secretariasAdicionadas];
  if (secretarias.length > MAX_SECRETARIAS) {
    return { ok: false, motivo: "Juntas, as duas aparecem em secretarias demais." };
  }

  const camposDoQueFica: Record<string, unknown> = {
    sinonimos,
    sinonimos_normalizados: sinonimosNormalizados,
    popi_ids: popis,
    total_popis: popis.length,
    secretaria_ids: secretarias,
    ultimo_uso_em: [fica.ultimo_uso_em, duplicado.ultimo_uso_em].filter(Boolean).sort().pop() || agoraIso,
    atualizado_em: agoraIso,
    atualizado_por: quem.uid,
  };
  if (fica.possivel_duplicata_de?.id === duplicado.id) camposDoQueFica.possivel_duplicata_de = null;
  Object.assign(camposDoQueFica, definicao.campos);

  return {
    ok: true,
    camposDoQueFica,
    camposDoDuplicadoSemRegistro: {
      status_registro: "mesclado",
      mesclado_em: { tipo: fica.tipo, id: fica.id },
      atualizado_em: agoraIso,
      atualizado_por: quem.uid,
    },
    adicionados: {
      sinonimos_adicionados: sinonimosAdicionados,
      sinonimos_normalizados_adicionados: normalizadosAdicionados,
      popis_adicionados: popisAdicionados,
      secretarias_adicionadas: secretariasAdicionadas,
    },
    definicaoAnterior: definicao.anterior,
  };
}

// --- Relações ----------------------------------------------------------------------------

/** Duas relações são "a mesma" quando ligam as mesmas pontas, na mesma direção, com o mesmo tipo. */
export function chaveLogicaDaRelacao(
  rel: Pick<RelacaoCatalogo, "de" | "para" | "tipo_relacao">
): string {
  return `${chaveRef(rel.de)}|${rel.tipo_relacao}|${chaveRef(rel.para)}`;
}

export function relacaoCitaEntidade(rel: Pick<RelacaoCatalogo, "entidades">, ent: { tipo: string; id: string }): boolean {
  return (rel.entidades || []).includes(chaveRef(ent));
}

export interface EscritaDeRelacao {
  id: string;
  campos: Record<string, unknown>;
}

export interface PlanoFusaoRelacoes {
  passos: PassoFusaoRelacao[];
  escritas: EscritaDeRelacao[];
  resumo: { repontadas: number; unidas: number; arquivadas: number };
}

function trocarPonta(ponta: PontaDaFusao, de: EntidadeCatalogo, para: EntidadeCatalogo): PontaDaFusao {
  return ponta.tipo === de.tipo && ponta.id === de.id ? pontaDe(para) : ponta;
}

function pontasOriginais(rel: RelacaoCatalogo): { de: PontaDaFusao; para: PontaDaFusao } {
  return { de: { ...rel.de }, para: { ...rel.para } };
}

function decidida(rel: RelacaoCatalogo): boolean {
  return (rel.validacao?.status || "pendente") !== "pendente";
}

/**
 * Das relações que citam o que fica, as que podem ser "a mesma" de alguma relação do duplicado
 * depois de repontada. Só essas precisam ser relidas dentro da transação.
 */
export function relacoesCandidatasAUniao(
  fica: EntidadeCatalogo,
  duplicado: EntidadeCatalogo,
  doDuplicado: RelacaoCatalogo[],
  daFica: RelacaoCatalogo[]
): RelacaoCatalogo[] {
  const chaves = new Set<string>();
  for (const rel of doDuplicado) {
    chaves.add(
      chaveLogicaDaRelacao({
        tipo_relacao: rel.tipo_relacao,
        de: trocarPonta(rel.de, duplicado, fica),
        para: trocarPonta(rel.para, duplicado, fica),
      })
    );
  }
  return daFica.filter((r) => r.status_registro === "ativo" && chaves.has(chaveLogicaDaRelacao(r)));
}

export interface EntradaFusaoRelacoes {
  fica: EntidadeCatalogo;
  duplicado: EntidadeCatalogo;
  /** Relações ativas que citam o duplicado (já lidas de novo, dentro da transação). */
  relacoes: RelacaoCatalogo[];
  /** Relações ativas que podem ser a "mesma" de alguma acima (em geral, as que citam o que fica). */
  existentes: RelacaoCatalogo[];
  quem: { uid: string };
  agoraIso: string;
}

/**
 * Decide o que acontece com cada relação que citava o duplicado:
 *  - sem igual na entidade que fica: a própria relação passa a apontar para ela;
 *  - com igual: as duas viram uma só. Fica a que já tem decisão humana (validada ou rejeitada);
 *    se nenhuma tem, a que já estava na entidade que fica. A outra guarda `mesclado_em`;
 *  - ligava as duas entidades da fusão: é arquivada.
 * A validação humana nunca se perde e nenhum POPI ou evidência é descartado.
 */
export function planejarFusaoRelacoes(entrada: EntradaFusaoRelacoes): PlanoFusaoRelacoes {
  const { fica, duplicado, quem, agoraIso } = entrada;
  const passos: PassoFusaoRelacao[] = [];
  const escritas = new Map<string, Record<string, unknown>>();
  const resumo = { repontadas: 0, unidas: 0, arquivadas: 0 };

  const porChave = new Map<string, RelacaoCatalogo>();
  for (const rel of entrada.existentes) {
    if (rel.status_registro === "ativo") porChave.set(chaveLogicaDaRelacao(rel), rel);
  }
  const marcaDeAtualizacao = { atualizado_em: agoraIso, atualizado_por: quem.uid };
  const juntar = (id: string, campos: Record<string, unknown>) =>
    escritas.set(id, { ...(escritas.get(id) || {}), ...campos, ...marcaDeAtualizacao });

  const ordenadas = [...entrada.relacoes].sort((a, b) => a.id.localeCompare(b.id));
  for (const rel of ordenadas) {
    if (rel.status_registro !== "ativo") continue;
    const novaDe = trocarPonta(rel.de, duplicado, fica);
    const novaPara = trocarPonta(rel.para, duplicado, fica);

    if (chaveRef(novaDe) === chaveRef(novaPara)) {
      passos.push({ acao: "arquivada", id: rel.id });
      juntar(rel.id, { status_registro: "arquivado" });
      resumo.arquivadas++;
      continue;
    }

    const repontada: RelacaoCatalogo = {
      ...rel,
      de: novaDe,
      para: novaPara,
      entidades: [chaveRef(novaDe), chaveRef(novaPara)],
    };
    const chave = chaveLogicaDaRelacao(repontada);
    const igual = porChave.get(chave);

    if (!igual || igual.id === rel.id) {
      passos.push({ acao: "repontada", id: rel.id, ...pontasOriginais(rel) });
      juntar(rel.id, { de: novaDe, para: novaPara, entidades: repontada.entidades });
      porChave.set(chave, repontada);
      resumo.repontadas++;
      continue;
    }

    const troca = decidida(rel) && !decidida(igual);
    const mantida = troca ? repontada : igual;
    const absorvida = troca ? igual : rel;
    const plano = fundirRelacao(mantida, absorvida, agoraIso, quem.uid);

    const camposDaMantida: Record<string, unknown> = plano.acao === "atualizar" ? { ...plano.campos } : {};
    if (troca) {
      camposDaMantida.de = novaDe;
      camposDaMantida.para = novaPara;
      camposDaMantida.entidades = repontada.entidades;
    }
    if (Object.keys(camposDaMantida).length > 0) juntar(mantida.id, camposDaMantida);

    passos.push({
      acao: "absorvida",
      id: absorvida.id,
      mantida: mantida.id,
      mantida_antes: {
        popi_ids: [...(troca ? rel : igual).popi_ids],
        secretaria_ids: [...(troca ? rel : igual).secretaria_ids],
      },
      ...(troca ? { mantida_pontas_antes: pontasOriginais(rel) } : {}),
    });
    juntar(absorvida.id, { status_registro: "mesclado", mesclado_em: { id: mantida.id } });

    const depois = { ...mantida, ...(plano.acao === "atualizar" ? plano.campos : {}) } as RelacaoCatalogo;
    porChave.set(chave, troca ? { ...depois, de: novaDe, para: novaPara, entidades: repontada.entidades } : depois);
    resumo.unidas++;
  }

  return {
    passos,
    escritas: [...escritas.entries()].map(([id, campos]) => ({ id, campos })),
    resumo,
  };
}

// --- Registro da fusão -----------------------------------------------------------------------

export function montarRegistroDaFusao(
  fica: EntidadeCatalogo,
  entidades: PlanoFusaoEntidades,
  relacoes: PlanoFusaoRelacoes,
  quem: { uid: string; nome: string },
  agoraIso: string
): FusaoDaEntidade {
  return {
    versao: VERSAO_FUSAO,
    feita_em: agoraIso,
    feita_por_uid: quem.uid,
    feita_por_nome: (quem.nome || "").slice(0, 256) || null,
    fica: pontaDe(fica),
    ...entidades.adicionados,
    relacoes: relacoes.passos,
    ...(entidades.definicaoAnterior ? { definicao_anterior: entidades.definicaoAnterior } : {}),
  };
}

export type PlanoDaFusao =
  | {
      ok: true;
      camposDoQueFica: Record<string, unknown>;
      camposDoDuplicado: Record<string, unknown>;
      relacoes: EscritaDeRelacao[];
      resumo: PlanoFusaoRelacoes["resumo"];
      registro: FusaoDaEntidade;
    }
  | { ok: false; motivo: string };

/** Junta tudo: o que gravar nas duas entidades e nas relações, com o registro para desfazer. */
export function planejarFusao(entrada: {
  fica: EntidadeCatalogo;
  duplicado: EntidadeCatalogo;
  relacoesDoDuplicado: RelacaoCatalogo[];
  existentes: RelacaoCatalogo[];
  quem: { uid: string; nome: string };
  agoraIso: string;
  definicao?: EscolhaDeDefinicao | null;
}): PlanoDaFusao {
  const { fica, duplicado, quem, agoraIso } = entrada;
  const ativasDoDuplicado = entrada.relacoesDoDuplicado.filter(
    (r) => r.status_registro === "ativo" && relacaoCitaEntidade(r, duplicado)
  );
  if (ativasDoDuplicado.length > MAX_RELACOES_NA_FUSAO) {
    return {
      ok: false,
      motivo: `Esta entidade tem ${ativasDoDuplicado.length} ligações. Para a fusão ser feita de uma vez só, o limite é ${MAX_RELACOES_NA_FUSAO}.`,
    };
  }
  const entidades = planejarFusaoEntidades(fica, duplicado, quem, agoraIso, entrada.definicao);
  if (entidades.ok === false) return entidades;
  const relacoes = planejarFusaoRelacoes({
    fica,
    duplicado,
    relacoes: ativasDoDuplicado,
    existentes: entrada.existentes.filter((r) => !relacaoCitaEntidade(r, duplicado)),
    quem,
    agoraIso,
  });
  const registro = montarRegistroDaFusao(fica, entidades, relacoes, quem, agoraIso);
  if (JSON.stringify(registro).length > LIMITE_TAMANHO_REGISTRO_FUSAO) {
    return { ok: false, motivo: "Há dados demais nesta fusão para guardar o registro de desfazer." };
  }
  return {
    ok: true,
    camposDoQueFica: entidades.camposDoQueFica,
    camposDoDuplicado: { ...entidades.camposDoDuplicadoSemRegistro, fusao: registro },
    relacoes: relacoes.escritas,
    resumo: relacoes.resumo,
    registro,
  };
}

// --- Desfazer -----------------------------------------------------------------------------------

/** Quem pode desfazer é quem poderia fundir o par. */
export function podeDesfazerFusao(
  perfil: UserProfile | null | undefined,
  membro: MembroOrganizacao | null | undefined,
  registro: EntidadeCatalogo,
  fica: EntidadeCatalogo | null | undefined
): ResultadoPermissao {
  if (registro.status_registro !== "mesclado" || !registro.fusao || !registro.mesclado_em) {
    return { ok: false, motivo: "Esta entidade não foi fundida." };
  }
  if (!fica || fica.status_registro !== "ativo") {
    return {
      ok: false,
      motivo: "A entidade que ficou foi movida ou fundida de novo. Desfaça primeiro a fusão mais recente.",
    };
  }
  if (fica.organizacao_id !== registro.organizacao_id || fica.tipo !== registro.tipo) {
    return { ok: false, motivo: "Entidades de organizações diferentes nunca se misturam." };
  }
  if (podeAdministrarCatalogo(perfil, membro)) return { ok: true };
  if (!membro || !membro.active) return { ok: false, motivo: "Você não tem permissão para desfazer esta fusão." };
  const minhas = membro.secretaria_ids || [];
  if (!contidoEm(fica.secretaria_ids, minhas) || !contidoEm(registro.secretaria_ids, minhas)) {
    return { ok: false, motivo: "Só quem acessa as secretarias das duas entidades, ou um administrador, pode desfazer." };
  }
  return { ok: true };
}

export interface OpcoesDesfazer {
  /** Admin pode tirar secretarias (e POPIs das relações); usuário comum nunca remove secretaria. */
  admin: boolean;
  /** Secretaria de cada POPI, para não tirar uma secretaria que ainda tem POPI na entidade. */
  secretariaDoPopi?: (popiId: string) => string | undefined;
}

export type PlanoDesfazerEntidades =
  | {
      ok: true;
      camposDoQueFica: Record<string, unknown>;
      camposDoRegistro: Record<string, unknown>;
      /** O que o Desfazer fez com a definição: devolveu, deixou como está (foi editada depois) ou nada a fazer. */
      definicao: SituacaoDaDefinicaoNoDesfazer;
    }
  | { ok: false; motivo: string };

/** Tira do que ficou exatamente o que a fusão trouxe e devolve o duplicado à vida. */
export function planejarDesfazerEntidades(
  fica: EntidadeCatalogo,
  registro: EntidadeCatalogo,
  quem: { uid: string },
  agoraIso: string,
  opcoes: OpcoesDesfazer
): PlanoDesfazerEntidades {
  const fusao = registro.fusao;
  if (!fusao || registro.status_registro !== "mesclado") return { ok: false, motivo: "Esta entidade não foi fundida." };

  const sinonimosTirados = new Set(fusao.sinonimos_adicionados.map(normalizePlainText));
  const normalizadosTirados = new Set(fusao.sinonimos_normalizados_adicionados);
  const popisTirados = new Set(fusao.popis_adicionados);
  const popis = (fica.popi_ids || []).filter((id) => !popisTirados.has(id));

  const campos: Record<string, unknown> = {
    sinonimos: (fica.sinonimos || []).filter((s) => !sinonimosTirados.has(normalizePlainText(s))),
    sinonimos_normalizados: (fica.sinonimos_normalizados || []).filter((n) => !normalizadosTirados.has(n)),
    popi_ids: popis,
    total_popis: popis.length,
    atualizado_em: agoraIso,
    atualizado_por: quem.uid,
  };

  const definicao = planejarRestauracaoDaDefinicao(fica, fusao.definicao_anterior, registro.id);
  Object.assign(campos, definicao.campos);

  if (opcoes.admin && fusao.secretarias_adicionadas.length > 0) {
    const aindaUsadas = new Set<string>();
    if (opcoes.secretariaDoPopi) {
      for (const id of popis) {
        const sec = opcoes.secretariaDoPopi(id);
        if (sec) aindaUsadas.add(sec);
      }
    }
    const tiradas = new Set(fusao.secretarias_adicionadas.filter((s) => !aindaUsadas.has(s)));
    const secretarias = (fica.secretaria_ids || []).filter((s) => !tiradas.has(s));
    if (secretarias.length > 0) campos.secretaria_ids = secretarias;
  }

  return {
    ok: true,
    camposDoQueFica: campos,
    definicao: definicao.situacao,
    camposDoRegistro: {
      status_registro: "ativo",
      mesclado_em: null,
      fusao: null,
      atualizado_em: agoraIso,
      atualizado_por: quem.uid,
    },
  };
}

export interface PlanoDesfazerRelacoes {
  escritas: EscritaDeRelacao[];
  /** Passos que não puderam ser desfeitos porque a relação não existe mais. */
  ignorados: number;
}

/** Devolve as relações ao que eram antes da fusão. `atuais` traz o que está gravado agora. */
export function planejarDesfazerRelacoes(
  passos: PassoFusaoRelacao[],
  atuais: Map<string, RelacaoCatalogo>,
  quem: { uid: string },
  agoraIso: string,
  opcoes: { admin: boolean }
): PlanoDesfazerRelacoes {
  const escritas = new Map<string, Record<string, unknown>>();
  let ignorados = 0;
  const marca = { atualizado_em: agoraIso, atualizado_por: quem.uid };
  const juntar = (id: string, campos: Record<string, unknown>) =>
    escritas.set(id, { ...(escritas.get(id) || {}), ...campos, ...marca });

  for (const passo of passos) {
    const rel = atuais.get(passo.id);
    if (!rel) {
      ignorados++;
      continue;
    }
    if (passo.acao === "arquivada") {
      juntar(rel.id, { status_registro: "ativo" });
    } else if (passo.acao === "repontada") {
      juntar(rel.id, { de: passo.de, para: passo.para, entidades: [chaveRef(passo.de), chaveRef(passo.para)] });
    } else {
      juntar(rel.id, { status_registro: "ativo", mesclado_em: null });
      const mantida = atuais.get(passo.mantida);
      if (!mantida) continue;
      const popisAntes = new Set(passo.mantida_antes.popi_ids);
      const secretariasAntes = new Set(passo.mantida_antes.secretaria_ids);
      const popisTirados = new Set((rel.popi_ids || []).filter((id) => !popisAntes.has(id)));
      const secretariasTiradas = new Set((rel.secretaria_ids || []).filter((s) => !secretariasAntes.has(s)));
      const campos: Record<string, unknown> = {};
      if (opcoes.admin) {
        const popis = (mantida.popi_ids || []).filter((id) => !popisTirados.has(id));
        if (popis.length !== (mantida.popi_ids || []).length && popis.length > 0) campos.popi_ids = popis;
        const secretarias = (mantida.secretaria_ids || []).filter((s) => !secretariasTiradas.has(s));
        if (secretarias.length !== (mantida.secretaria_ids || []).length && secretarias.length > 0) {
          campos.secretaria_ids = secretarias;
        }
      }
      if (passo.mantida_pontas_antes) {
        campos.de = passo.mantida_pontas_antes.de;
        campos.para = passo.mantida_pontas_antes.para;
        campos.entidades = [chaveRef(passo.mantida_pontas_antes.de), chaveRef(passo.mantida_pontas_antes.para)];
      }
      if (Object.keys(campos).length > 0) juntar(mantida.id, campos);
    }
  }
  return { escritas: [...escritas.entries()].map(([id, campos]) => ({ id, campos })), ignorados };
}
