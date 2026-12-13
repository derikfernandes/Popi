import type { CatalogoPorTipo, EntidadeCatalogo } from "../types/catalogo";
import type { KnowledgeEntityType } from "../types/intelligence";
import { normalizePlainText } from "./entityNormalization";
import { effectiveOrganizacaoId } from "./orgIsolation";

/**
 * Destaque, no texto do POP, dos nomes e sinônimos das entidades do catálogo ligadas a ele.
 * Só usa o que o catálogo já carregou (nada de consulta nova) e nunca mistura organizações.
 */

export interface AlvoDoDestaque {
  tipo: KnowledgeEntityType;
  id: string;
  nome: string;
  organizacaoId: string;
  secretariaIds: string[];
}

export interface IndiceDeDestaques {
  /** Nome ou sinônimo normalizado → entidades que o usam (mais de uma = ambíguo). */
  termos: Map<string, AlvoDoDestaque[]>;
  maxPalavras: number;
}

export interface Trecho {
  texto: string;
  /** Presente só nos trechos que são nome ou sinônimo de entidade. */
  alvos?: AlvoDoDestaque[];
}

const MIN_CARACTERES = 2;
const MAX_PALAVRAS_DO_TERMO = 12;

export const INDICE_VAZIO: IndiceDeDestaques = { termos: new Map(), maxPalavras: 0 };

function termoUtil(normalizado: string): boolean {
  return normalizado.length >= MIN_CARACTERES && /[a-z]/.test(normalizado);
}

function entidadeEntra(e: EntidadeCatalogo, popiId: string, organizacaoId: string): boolean {
  if (e.status_registro !== "ativo") return false;
  if (e.tipo === "procedimento") return false;
  if (effectiveOrganizacaoId(e.organizacao_id) !== organizacaoId) return false;
  return Array.isArray(e.popi_ids) && e.popi_ids.includes(popiId);
}

export function montarIndiceDeDestaques(
  catalogo: CatalogoPorTipo,
  alvo: { popiId: string; organizacaoId: string | null | undefined }
): IndiceDeDestaques {
  const organizacaoId = effectiveOrganizacaoId(alvo.organizacaoId);
  const termos = new Map<string, AlvoDoDestaque[]>();
  let maxPalavras = 0;

  for (const lista of Object.values(catalogo)) {
    for (const e of lista || []) {
      if (!entidadeEntra(e, alvo.popiId, organizacaoId)) continue;
      const ref: AlvoDoDestaque = { tipo: e.tipo, id: e.id, nome: e.nome, organizacaoId, secretariaIds: e.secretaria_ids || [] };
      for (const bruto of [e.nome, ...(e.sinonimos || [])]) {
        const termo = normalizePlainText(bruto);
        if (!termoUtil(termo)) continue;
        const palavras = termo.split(" ").length;
        if (palavras > MAX_PALAVRAS_DO_TERMO) continue;
        const atuais = termos.get(termo) || [];
        if (!atuais.some((a) => a.tipo === ref.tipo && a.id === ref.id)) atuais.push(ref);
        termos.set(termo, atuais);
        maxPalavras = Math.max(maxPalavras, palavras);
      }
    }
  }
  return { termos, maxPalavras };
}

interface Palavra {
  norm: string;
  ini: number;
  fim: number;
}

/** Mesma normalização do catálogo (`normalizePlainText`), guardando onde cada palavra está no texto original. */
function palavrasDoTexto(texto: string): Palavra[] {
  const palavras: Palavra[] = [];
  let atual: Palavra | null = null;
  let i = 0;
  for (const ch of texto) {
    const fim = i + ch.length;
    const n = ch
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^\w\s/-]/g, " ");
    for (const c of n) {
      if (/\s/.test(c)) {
        atual = null;
      } else if (atual) {
        atual.norm += c;
        atual.fim = fim;
      } else {
        atual = { norm: c, ini: i, fim };
        palavras.push(atual);
      }
    }
    i = fim;
  }
  return palavras;
}

/** Entre duas palavras do mesmo nome só pode haver espaço ou pontuação "interna" (nunca vírgula, ponto final etc.). */
function ligacaoValida(texto: string, a: Palavra, b: Palavra): boolean {
  const entre = texto.slice(a.fim, b.ini);
  if (/^\s+$/.test(entre)) return true;
  if (/^[.,]$/.test(entre) && /\d$/.test(a.norm) && /^\d/.test(b.norm)) return true;
  return !/[.,;:!?\n]/.test(entre) && /^[\s()[\]"'“”‘’\u2013\u2014-]*$/.test(entre);
}

/**
 * Divide o texto em trechos comuns e trechos destacados. Só palavra inteira; quando dois nomes se
 * sobrepõem, fica o mais longo.
 */
export function segmentarTexto(texto: string, indice: IndiceDeDestaques): Trecho[] {
  if (!texto || indice.termos.size === 0) return [{ texto }];
  const palavras = palavrasDoTexto(texto);
  if (palavras.length === 0) return [{ texto }];

  interface Candidato {
    de: number;
    ate: number;
    tamanho: number;
    alvos: AlvoDoDestaque[];
  }
  const candidatos: Candidato[] = [];
  for (let de = 0; de < palavras.length; de++) {
    let chave = "";
    for (let ate = de; ate < palavras.length && ate - de < indice.maxPalavras; ate++) {
      if (ate > de) {
        if (!ligacaoValida(texto, palavras[ate - 1], palavras[ate])) break;
        chave += " ";
      }
      chave += palavras[ate].norm;
      const alvos = indice.termos.get(chave);
      if (alvos) candidatos.push({ de, ate, tamanho: chave.length, alvos });
    }
  }
  if (candidatos.length === 0) return [{ texto }];

  candidatos.sort((a, b) => b.tamanho - a.tamanho || a.de - b.de);
  const ocupadas = new Array<boolean>(palavras.length).fill(false);
  const aceitos: Candidato[] = [];
  for (const c of candidatos) {
    let livre = true;
    for (let k = c.de; k <= c.ate; k++) {
      if (ocupadas[k]) {
        livre = false;
        break;
      }
    }
    if (!livre) continue;
    for (let k = c.de; k <= c.ate; k++) ocupadas[k] = true;
    aceitos.push(c);
  }
  aceitos.sort((a, b) => a.de - b.de);

  const trechos: Trecho[] = [];
  let cursor = 0;
  for (const c of aceitos) {
    const ini = palavras[c.de].ini;
    const fim = palavras[c.ate].fim;
    if (ini > cursor) trechos.push({ texto: texto.slice(cursor, ini) });
    trechos.push({ texto: texto.slice(ini, fim), alvos: c.alvos });
    cursor = fim;
  }
  if (cursor < texto.length) trechos.push({ texto: texto.slice(cursor) });
  return trechos;
}
