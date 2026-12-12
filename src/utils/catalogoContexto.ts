import {
  KNOWLEDGE_ENTITY_TYPES,
  type KnowledgeEntityType,
} from "../types/intelligence.js";
import type { CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo.js";
import { normalizeEntityStem, normalizePlainText } from "./entityNormalization.js";

/**
 * Contexto do catálogo para a IA. Este módulo é puro e roda no navegador (que monta o
 * contexto com o que a pessoa pode ver) e no servidor (que confere e limita de novo).
 * Nunca mistura organizações: o contexto sempre carrega o id de uma única organização.
 */

export type FluxoCatalogo = "analise" | "gerador" | "diagnostico";

export interface ItemContextoCatalogo {
  id: string;
  tipo: KnowledgeEntityType;
  nome: string;
  sinonimos: string[];
  definicao: string;
  validada: boolean;
}

export interface RejeitadaContextoCatalogo {
  tipo: KnowledgeEntityType;
  nome: string;
}

export interface ContextoCatalogoIA {
  organizacao_id: string;
  itens: ItemContextoCatalogo[];
  rejeitadas: RejeitadaContextoCatalogo[];
}

export interface LimitesContextoCatalogo {
  maxItens: number;
  maxCaracteres: number;
  maxRejeitadas: number;
}

export const LIMITES_CONTEXTO_CATALOGO: Record<FluxoCatalogo, LimitesContextoCatalogo> = {
  analise: { maxItens: 300, maxCaracteres: 20000, maxRejeitadas: 30 },
  gerador: { maxItens: 120, maxCaracteres: 8000, maxRejeitadas: 0 },
  diagnostico: { maxItens: 120, maxCaracteres: 8000, maxRejeitadas: 0 },
};

const MAX_NOME = 120;
const MAX_SINONIMOS = 4;
const MAX_SINONIMO = 80;
const MAX_DEFINICAO_VALIDADA = 140;
const MAX_DEFINICAO_PENDENTE = 80;
const MAX_ID = 120;
const MAX_TEXTO_TEMA = 40000;

const TIPOS_DO_GERADOR: readonly KnowledgeEntityType[] = [
  "setor",
  "cargo",
  "sistema",
  "documento",
  "legislacao",
  "indicador",
  "entrada_saida",
];

/** Tipos em que o mesmo nome em secretarias diferentes é outra entidade. */
const TIPOS_POR_SECRETARIA: readonly KnowledgeEntityType[] = ["setor", "cargo", "risco", "controle", "dado"];
const TIPOS_RESTRITOS: readonly KnowledgeEntityType[] = ["risco", "controle", "dado"];

const TIPOS_VALIDOS = new Set<string>(KNOWLEDGE_ENTITY_TYPES);

export function tiposDoFluxo(fluxo: FluxoCatalogo): KnowledgeEntityType[] {
  const base = KNOWLEDGE_ENTITY_TYPES.filter((t) => t !== "procedimento");
  return fluxo === "gerador" ? base.filter((t) => TIPOS_DO_GERADOR.includes(t)) : base;
}

export interface OpcoesContextoCatalogo {
  organizacaoId: string;
  fluxo: FluxoCatalogo;
  /** Secretarias do tema (a do POPI, ou as dos POPIs do diagnóstico). */
  secretariaIds: string[];
  /** Secretarias da pessoa que usa o sistema. */
  pessoaSecretariaIds: string[];
  /** Admin da organização (ou admin global). */
  admin: boolean;
  /** Texto do tema, usado para ordenar por relevância. */
  texto?: string;
}

function cortar(valor: unknown, max: number): string {
  return String(valor ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function interseccao(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a || a.length === 0 || b.length === 0) return false;
  return a.some((x) => b.includes(x));
}

function entidadeVisivel(ent: EntidadeCatalogo, op: OpcoesContextoCatalogo): boolean {
  if (ent.organizacao_id !== op.organizacaoId) return false;
  if (ent.status_registro !== "ativo") return false;
  if (!TIPOS_VALIDOS.has(ent.tipo) || ent.tipo === "procedimento") return false;
  if (TIPOS_RESTRITOS.includes(ent.tipo) && !op.admin && !interseccao(ent.secretaria_ids, op.pessoaSecretariaIds)) {
    return false;
  }
  if (TIPOS_POR_SECRETARIA.includes(ent.tipo) && op.secretariaIds.length > 0) {
    return interseccao(ent.secretaria_ids, op.secretariaIds);
  }
  return true;
}

function nomesDaEntidade(ent: Pick<EntidadeCatalogo, "nome" | "sinonimos">): string[] {
  return [ent.nome, ...(ent.sinonimos || [])].filter(Boolean);
}

function acertoNoTexto(ent: EntidadeCatalogo, textoNorm: string): boolean {
  if (!textoNorm) return false;
  const cobertura = ` ${textoNorm} `;
  return nomesDaEntidade(ent).some((n) => {
    const norm = normalizePlainText(n);
    return norm.length >= 3 && cobertura.includes(` ${norm} `);
  });
}

function pontuacao(ent: EntidadeCatalogo, op: OpcoesContextoCatalogo, textoNorm: string): number {
  let pontos = 0;
  if (ent.validacao?.status === "validada") pontos += 100;
  if (acertoNoTexto(ent, textoNorm)) pontos += 60;
  if (interseccao(ent.secretaria_ids, op.secretariaIds)) pontos += 40;
  pontos += Math.min(20, Number(ent.total_popis) || 0);
  return pontos;
}

function paraItem(ent: EntidadeCatalogo): ItemContextoCatalogo {
  const validada = ent.validacao?.status === "validada";
  return {
    id: cortar(ent.id, MAX_ID),
    tipo: ent.tipo,
    nome: cortar(ent.nome, MAX_NOME),
    sinonimos: (ent.sinonimos || [])
      .map((s) => cortar(s, MAX_SINONIMO))
      .filter(Boolean)
      .slice(0, MAX_SINONIMOS),
    definicao: cortar(ent.definicao, validada ? MAX_DEFINICAO_VALIDADA : MAX_DEFINICAO_PENDENTE),
    validada,
  };
}

function tamanhoDoItem(item: ItemContextoCatalogo): number {
  return item.id.length + item.nome.length + item.sinonimos.join(", ").length + item.definicao.length + 24;
}

/**
 * Escolhe o que vale a pena mandar à IA: só o que a pessoa pode ver, da organização
 * certa, relevante para a secretaria e o tema. Validadas têm prioridade; rejeitadas
 * nunca entram como itens (só viram a lista curta de "não criar" na análise).
 */
export function montarContextoDoCatalogo(
  catalogo: Partial<CatalogoPorTipo> | null | undefined,
  op: OpcoesContextoCatalogo
): ContextoCatalogoIA {
  const vazio: ContextoCatalogoIA = { organizacao_id: op.organizacaoId, itens: [], rejeitadas: [] };
  if (!catalogo || !op.organizacaoId) return vazio;

  const limites = LIMITES_CONTEXTO_CATALOGO[op.fluxo];
  const tipos = new Set<KnowledgeEntityType>(tiposDoFluxo(op.fluxo));
  const textoNorm = normalizePlainText((op.texto || "").slice(0, MAX_TEXTO_TEMA));

  const candidatas: Array<{ ent: EntidadeCatalogo; pontos: number }> = [];
  const rejeitadas: Array<{ ent: EntidadeCatalogo; pontos: number }> = [];

  for (const tipo of tipos) {
    for (const ent of catalogo[tipo] || []) {
      if (ent.tipo !== tipo || !entidadeVisivel(ent, op)) continue;
      const status = ent.validacao?.status;
      if (status === "rejeitada") {
        rejeitadas.push({ ent, pontos: pontuacao(ent, op, textoNorm) });
        continue;
      }
      candidatas.push({ ent, pontos: pontuacao(ent, op, textoNorm) });
    }
  }

  const ordem = (a: { ent: EntidadeCatalogo; pontos: number }, b: { ent: EntidadeCatalogo; pontos: number }) =>
    b.pontos - a.pontos ||
    (Number(b.ent.total_popis) || 0) - (Number(a.ent.total_popis) || 0) ||
    a.ent.nome.localeCompare(b.ent.nome, "pt-BR");
  candidatas.sort(ordem);
  rejeitadas.sort(ordem);

  const itens: ItemContextoCatalogo[] = [];
  let caracteres = 0;
  for (const { ent } of candidatas) {
    if (itens.length >= limites.maxItens) break;
    const item = paraItem(ent);
    if (!item.nome || !item.id) continue;
    const tamanho = tamanhoDoItem(item);
    if (caracteres + tamanho > limites.maxCaracteres) break;
    caracteres += tamanho;
    itens.push(item);
  }

  return {
    organizacao_id: op.organizacaoId,
    itens,
    rejeitadas: rejeitadas.slice(0, limites.maxRejeitadas).map(({ ent }) => ({
      tipo: ent.tipo,
      nome: cortar(ent.nome, MAX_NOME),
    })),
  };
}

/**
 * Defesa do servidor: aceita só o formato esperado e aplica os limites outra vez, sem
 * confiar no que o navegador mandou. Devolve null quando não há contexto utilizável.
 */
export function sanearContextoRecebido(raw: unknown, fluxo: FluxoCatalogo): ContextoCatalogoIA | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const organizacaoId = cortar(obj.organizacao_id, MAX_ID);
  if (!organizacaoId) return null;

  const limites = LIMITES_CONTEXTO_CATALOGO[fluxo];
  const tiposPermitidos = new Set<string>(tiposDoFluxo(fluxo));
  const itens: ItemContextoCatalogo[] = [];
  const vistos = new Set<string>();
  let caracteres = 0;

  for (const bruto of Array.isArray(obj.itens) ? obj.itens : []) {
    if (itens.length >= limites.maxItens) break;
    const it = (bruto ?? {}) as Record<string, unknown>;
    const tipo = String(it.tipo ?? "");
    if (!tiposPermitidos.has(tipo)) continue;
    const id = cortar(it.id, MAX_ID);
    const nome = cortar(it.nome, MAX_NOME);
    if (!id || !nome) continue;
    const chave = `${tipo}:${id}`;
    if (vistos.has(chave)) continue;
    const validada = it.validada === true;
    const item: ItemContextoCatalogo = {
      id,
      tipo: tipo as KnowledgeEntityType,
      nome,
      sinonimos: (Array.isArray(it.sinonimos) ? it.sinonimos : [])
        .map((s) => cortar(s, MAX_SINONIMO))
        .filter(Boolean)
        .slice(0, MAX_SINONIMOS),
      definicao: cortar(it.definicao, validada ? MAX_DEFINICAO_VALIDADA : MAX_DEFINICAO_PENDENTE),
      validada,
    };
    const tamanho = tamanhoDoItem(item);
    if (caracteres + tamanho > limites.maxCaracteres) break;
    caracteres += tamanho;
    vistos.add(chave);
    itens.push(item);
  }

  const rejeitadas: RejeitadaContextoCatalogo[] = [];
  for (const bruto of Array.isArray(obj.rejeitadas) ? obj.rejeitadas : []) {
    if (rejeitadas.length >= limites.maxRejeitadas) break;
    const r = (bruto ?? {}) as Record<string, unknown>;
    const tipo = String(r.tipo ?? "");
    const nome = cortar(r.nome, MAX_NOME);
    if (!tiposPermitidos.has(tipo) || !nome) continue;
    rejeitadas.push({ tipo: tipo as KnowledgeEntityType, nome });
  }

  if (itens.length === 0 && rejeitadas.length === 0) return null;
  return { organizacao_id: organizacaoId, itens, rejeitadas };
}

const ROTULO_TIPO: Record<KnowledgeEntityType, string> = {
  procedimento: "procedimentos",
  processo: "processos",
  atividade: "atividades",
  setor: "setores",
  cargo: "cargos",
  responsabilidade: "responsabilidades",
  sistema: "sistemas",
  documento: "documentos",
  legislacao: "legislação",
  dado: "dados",
  risco: "riscos",
  controle: "controles",
  indicador: "indicadores",
  entrada_saida: "entradas e saídas",
};

function agruparPorTipo(itens: ItemContextoCatalogo[]): Array<[KnowledgeEntityType, ItemContextoCatalogo[]]> {
  const mapa = new Map<KnowledgeEntityType, ItemContextoCatalogo[]>();
  for (const item of itens) {
    const lista = mapa.get(item.tipo) || [];
    lista.push(item);
    mapa.set(item.tipo, lista);
  }
  return KNOWLEDGE_ENTITY_TYPES.filter((t) => mapa.has(t)).map((t) => [t, mapa.get(t)!]);
}

/** Bloco da análise do POP Intelligence: com id, para a IA apontar o que reaproveita. */
export function formatarCatalogoParaAnalise(ctx: ContextoCatalogoIA): string {
  if (ctx.itens.length === 0 && ctx.rejeitadas.length === 0) return "";
  const partes: string[] = [];
  if (ctx.itens.length > 0) {
    partes.push("CATÁLOGO DA ORGANIZAÇÃO (entidades que já existem; as marcadas com [validada] foram confirmadas por uma pessoa):");
    for (const [tipo, itens] of agruparPorTipo(ctx.itens)) {
      partes.push(`\n[${tipo}]`);
      for (const it of itens) {
        const sin = it.sinonimos.length ? ` (também: ${it.sinonimos.join("; ")})` : "";
        const marca = it.validada ? " [validada]" : "";
        const def = it.definicao ? ` — ${it.definicao}` : "";
        partes.push(`- id=${it.id} | ${it.nome}${sin}${marca}${def}`);
      }
    }
  }
  if (ctx.rejeitadas.length > 0) {
    partes.push(
      "\nENTIDADES REJEITADAS PELA ORGANIZAÇÃO (não crie estas entidades; ignore-as mesmo que apareçam no texto):"
    );
    for (const r of ctx.rejeitadas) partes.push(`- [${r.tipo}] ${r.nome}`);
  }
  partes.push(
    [
      "",
      "COMO USAR O CATÁLOGO:",
      "- Quando uma entidade do procedimento for a MESMA coisa de uma entidade do catálogo (mesmo tipo), copie o id dela em \"catalogo_id\", escreva em \"name\" o nome do catálogo e guarde em \"nome_no_texto\" como aparece no procedimento.",
      "- Entre duas entidades parecidas, prefira a marcada como [validada].",
      "- Se a entidade for nova, deixe \"catalogo_id\" vazio. Nunca invente ids e nunca use ids de outro tipo.",
      "- Se tiver dúvida real se é a mesma coisa, marque \"em_duvida\": true e coloque o id parecido em \"candidato_id\". A entidade será criada como nova para uma pessoa revisar; nunca una entidades na dúvida.",
      "- O catálogo serve só para reaproveitar nomes. Não crie entidades que o procedimento não menciona.",
    ].join("\n")
  );
  return partes.join("\n");
}

/** Bloco do Gerador e do diagnóstico: só nomes, sem ids. */
export function formatarCatalogoParaNomes(ctx: ContextoCatalogoIA, fluxo: "gerador" | "diagnostico"): string {
  if (ctx.itens.length === 0) return "";
  const instrucao =
    fluxo === "gerador"
      ? "NOMES JÁ USADOS PELA ORGANIZAÇÃO. Quando as respostas do usuário se referirem a algum destes itens, escreva o nome exatamente como está na lista, sem criar variações. Se um item não for citado ou não se aplicar, ignore-o. Não invente nomes nem acrescente itens da lista que as respostas não mencionam; o que não estiver na lista deve ser escrito como o usuário informou."
      : "NOMES JÁ USADOS PELA ORGANIZAÇÃO. Ao citar setores, cargos, sistemas, documentos, leis e outros itens nos achados, use exatamente os nomes desta lista quando for a mesma coisa. Use a lista só para padronizar nomes: ela não é evidência e não justifica nenhum achado.";
  const linhas: string[] = [instrucao];
  for (const [tipo, itens] of agruparPorTipo(ctx.itens)) {
    linhas.push(`\n${ROTULO_TIPO[tipo]}:`);
    for (const it of itens) {
      const sin = it.sinonimos.length ? ` (também chamado: ${it.sinonimos.join("; ")})` : "";
      const pendente = it.validada ? "" : " (ainda não validado)";
      linhas.push(`- ${it.nome}${sin}${pendente}`);
    }
  }
  return linhas.join("\n");
}

const STOPWORDS = new Set(["de", "da", "do", "das", "dos", "e", "a", "o", "para", "com", "em", "no", "na"]);

function palavras(nome: string): string[] {
  return normalizePlainText(nome)
    .split(/[\s/-]+/)
    .filter((p) => p.length >= 3 && !STOPWORDS.has(p));
}

/** Nomes com palavras em comum a ponto de poderem ser a mesma coisa (só para avisar, nunca para fundir). */
export function nomesParecidos(a: string, b: string): boolean {
  const pa = new Set(palavras(a));
  const pb = new Set(palavras(b));
  if (pa.size === 0 || pb.size === 0) return false;
  const comuns = [...pa].filter((p) => pb.has(p)).length;
  if (comuns < 2) return false;
  const menor = Math.min(pa.size, pb.size);
  const uniao = pa.size + pb.size - comuns;
  return comuns === menor || comuns / uniao >= 0.6;
}

export interface EntidadeParaReuso {
  name: string;
  entity_type: KnowledgeEntityType;
  catalogo_id?: string | null;
  em_duvida?: boolean | null;
  candidato_id?: string | null;
}

export interface PossivelDuplicata {
  tipo: KnowledgeEntityType;
  id: string;
  nome: string;
  motivo: string;
}

export type DecisaoReuso =
  | { acao: "reutilizar"; item: ItemContextoCatalogo }
  | { acao: "duvida"; duplicata: PossivelDuplicata }
  | { acao: "rejeitada" }
  | { acao: "nova" };

function chaveDeNome(nome: string, tipo: KnowledgeEntityType): string {
  return normalizeEntityStem(nome, tipo);
}

function melhorDe(itens: ItemContextoCatalogo[]): ItemContextoCatalogo | null {
  if (itens.length === 0) return null;
  return itens.find((i) => i.validada) || itens[0];
}

/**
 * Decide, sem fundir nada sozinho, se uma entidade encontrada pela IA já existe no catálogo.
 * Igual (nome, sinônimo ou o id certo): reaproveita, com preferência pelas validadas.
 * Parecida ou em outro tipo: cria como nova com aviso de possível duplicata.
 */
export function decidirReuso(
  ent: EntidadeParaReuso,
  itens: readonly ItemContextoCatalogo[],
  rejeitadas: readonly RejeitadaContextoCatalogo[] = []
): DecisaoReuso {
  const nome = String(ent.name || "").trim();
  if (!nome) return { acao: "nova" };
  const chave = chaveDeNome(nome, ent.entity_type);

  if (rejeitadas.some((r) => r.tipo === ent.entity_type && chaveDeNome(r.nome, r.tipo) === chave)) {
    return { acao: "rejeitada" };
  }

  const mesmoTipo = itens.filter((i) => i.tipo === ent.entity_type);
  const pelaId = ent.catalogo_id ? mesmoTipo.find((i) => i.id === ent.catalogo_id) : undefined;
  if (pelaId) return { acao: "reutilizar", item: pelaId };

  const exato = melhorDe(
    mesmoTipo.filter((i) => nomesDoItem(i).some((n) => chaveDeNome(n, i.tipo) === chave))
  );
  if (exato) return { acao: "reutilizar", item: exato };

  const outroTipo = melhorDe(
    itens.filter(
      (i) =>
        i.tipo !== ent.entity_type &&
        nomesDoItem(i).some((n) => chaveDeNome(n, i.tipo) === chaveDeNome(nome, i.tipo))
    )
  );
  if (outroTipo) {
    return {
      acao: "duvida",
      duplicata: {
        tipo: outroTipo.tipo,
        id: outroTipo.id,
        nome: outroTipo.nome,
        motivo: `Já existe "${outroTipo.nome}" cadastrado como ${outroTipo.tipo.replace("_", "/")}; confira se o tipo está certo.`,
      },
    };
  }

  const candidatoDaIA = ent.em_duvida && ent.candidato_id ? mesmoTipo.find((i) => i.id === ent.candidato_id) : undefined;
  const parecido =
    candidatoDaIA || melhorDe(mesmoTipo.filter((i) => nomesDoItem(i).some((n) => nomesParecidos(n, nome))));
  if (parecido) {
    return {
      acao: "duvida",
      duplicata: {
        tipo: parecido.tipo,
        id: parecido.id,
        nome: parecido.nome,
        motivo: `Nome parecido com "${parecido.nome}"; confira se é a mesma coisa.`,
      },
    };
  }

  return { acao: "nova" };
}

function nomesDoItem(item: ItemContextoCatalogo): string[] {
  return [item.nome, ...item.sinonimos];
}

/** Itens do catálogo em memória no formato usado pela reconciliação (sem limites de envio). */
export function itensDoCatalogo(
  catalogo: Partial<CatalogoPorTipo> | null | undefined,
  op: Pick<OpcoesContextoCatalogo, "organizacaoId" | "secretariaIds" | "pessoaSecretariaIds" | "admin">
): { itens: ItemContextoCatalogo[]; rejeitadas: RejeitadaContextoCatalogo[] } {
  const itens: ItemContextoCatalogo[] = [];
  const rejeitadas: RejeitadaContextoCatalogo[] = [];
  if (!catalogo) return { itens, rejeitadas };
  const opcoes: OpcoesContextoCatalogo = { ...op, fluxo: "analise" };
  for (const tipo of tiposDoFluxo("analise")) {
    for (const ent of catalogo[tipo] || []) {
      if (ent.tipo !== tipo || !entidadeVisivel(ent, opcoes)) continue;
      if (ent.validacao?.status === "rejeitada") {
        rejeitadas.push({ tipo, nome: cortar(ent.nome, MAX_NOME) });
        continue;
      }
      itens.push({ ...paraItem(ent), sinonimos: (ent.sinonimos || []).map((s) => cortar(s, MAX_SINONIMO)).filter(Boolean) });
    }
  }
  return { itens, rejeitadas };
}
