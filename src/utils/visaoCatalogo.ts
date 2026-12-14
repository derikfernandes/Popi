import type { CatalogoPorTipo, EntidadeCatalogo, TipoCatalogo } from "../types/catalogo";
import { KNOWLEDGE_ENTITY_TYPES } from "../types/intelligence";
import { normalizePlainText } from "./entityNormalization";
import { duplicataAindaValeAviso, situacaoDaEntidade } from "./consultaCatalogo";
import { contarLigacoesVisiveis, ligacoesDaEntidade, type IndiceDeLigacoes } from "./explorarCatalogo";
import { contarLigacoesAtivas, filtrarPorRegrasDeLigacoes, passaRegrasDeLigacoes } from "./minimoLigacoes";
import type { RegraMinimoLigacoes } from "../types/intelligence";

/**
 * Visões de leitura do catálogo para a tela "Explorar": resumo por tipo, lista única de possíveis
 * duplicatas, histórico (fundidas, arquivadas, movidas) e comparação de duas entidades. Só lê o que a
 * pessoa já carregou; Risco, Controle e Dado que ela não pode ler simplesmente não estão no catálogo.
 */

export interface ResumoDoTipo {
  tipo: TipoCatalogo;
  ativas: number;
  validadas: number;
  pendentes: number;
  rejeitadas: number;
  semDefinicao: number;
  semRelacao: number;
  semPopi: number;
  duplicatas: number;
  /** Fundidas, arquivadas ou movidas de tipo (fora da conta das ativas). */
  noHistorico: number;
}

/**
 * Com regras de mínimo de ligações, só entram na conta as entidades ativas que cumprem a regra do próprio
 * tipo (ou a de "todos os tipos"). O histórico (fundidas, arquivadas, movidas) não muda.
 */
export function resumoPorTipo(catalogo: CatalogoPorTipo, indice: IndiceDeLigacoes, regrasLigacoes: RegraMinimoLigacoes[] = []): ResumoDoTipo[] {
  return KNOWLEDGE_ENTITY_TYPES.map((tipo) => {
    const r: ResumoDoTipo = {
      tipo,
      ativas: 0,
      validadas: 0,
      pendentes: 0,
      rejeitadas: 0,
      semDefinicao: 0,
      semRelacao: 0,
      semPopi: 0,
      duplicatas: 0,
      noHistorico: 0,
    };
    for (const e of catalogo[tipo] || []) {
      if (e.status_registro !== "ativo") {
        r.noHistorico++;
        continue;
      }
      if (!passaRegrasDeLigacoes(contarLigacoesAtivas(indice, e), tipo, regrasLigacoes)) continue;
      r.ativas++;
      const situacao = situacaoDaEntidade(e);
      if (situacao === "validada") r.validadas++;
      else if (situacao === "rejeitada") r.rejeitadas++;
      else r.pendentes++;
      if (!(e.definicao || "").trim()) r.semDefinicao++;
      if (e.total_popis === 0) r.semPopi++;
      if (contarLigacoesVisiveis(indice, e) === 0) r.semRelacao++;
      if (e.possivel_duplicata_de && duplicataAindaValeAviso(e, catalogo)) r.duplicatas++;
    }
    return r;
  });
}

export function totalDoResumo(resumo: ResumoDoTipo[]): Omit<ResumoDoTipo, "tipo"> {
  const total = { ativas: 0, validadas: 0, pendentes: 0, rejeitadas: 0, semDefinicao: 0, semRelacao: 0, semPopi: 0, duplicatas: 0, noHistorico: 0 };
  for (const r of resumo) {
    total.ativas += r.ativas;
    total.validadas += r.validadas;
    total.pendentes += r.pendentes;
    total.rejeitadas += r.rejeitadas;
    total.semDefinicao += r.semDefinicao;
    total.semRelacao += r.semRelacao;
    total.semPopi += r.semPopi;
    total.duplicatas += r.duplicatas;
    total.noHistorico += r.noHistorico;
  }
  return total;
}

// --- Possíveis duplicatas de todos os tipos -----------------------------------------------------

export interface ParDeDuplicata {
  entidade: EntidadeCatalogo;
  /** A entidade apontada como parecida, se a pessoa puder vê-la. */
  alvo: EntidadeCatalogo | null;
  /** Nome do alvo como foi gravado, para quando ele não estiver à vista. */
  nomeDoAlvo: string;
  motivo: string;
}

const chaveDe = (e: { tipo: string; id: string }) => `${e.tipo}/${e.id}`;

/**
 * Uma linha por par. Se A aponta para B e B aponta para A, o par aparece uma vez só.
 * Só entram entidades ativas cujo aviso ainda vale (o alvo não foi fundido nem arquivado).
 */
export function paresDeDuplicatas(catalogo: CatalogoPorTipo): ParDeDuplicata[] {
  const pares: ParDeDuplicata[] = [];
  const vistos = new Set<string>();
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    for (const e of catalogo[tipo] || []) {
      if (e.status_registro !== "ativo" || !e.possivel_duplicata_de) continue;
      if (!duplicataAindaValeAviso(e, catalogo)) continue;
      const apontada = e.possivel_duplicata_de;
      const tipoAlvo = (apontada.tipo || e.tipo) as TipoCatalogo;
      const alvo = (catalogo[tipoAlvo] || []).find((x) => x.id === apontada.id) || null;
      const par = [chaveDe(e), `${tipoAlvo}/${apontada.id}`].sort().join("|");
      if (vistos.has(par)) continue;
      vistos.add(par);
      pares.push({
        entidade: e,
        alvo,
        nomeDoAlvo: alvo?.nome || apontada.nome || apontada.id,
        motivo: apontada.motivo || `Pode ser a mesma coisa que "${alvo?.nome || apontada.nome || apontada.id}".`,
      });
    }
  }
  return pares.sort(
    (a, b) =>
      KNOWLEDGE_ENTITY_TYPES.indexOf(a.entidade.tipo) - KNOWLEDGE_ENTITY_TYPES.indexOf(b.entidade.tipo) ||
      a.entidade.nome.localeCompare(b.entidade.nome, "pt-BR", { sensitivity: "base" })
  );
}

/**
 * Com regras de mínimo de ligações, o par só aparece se as duas entidades cumprem a regra do tipo de cada
 * uma. O alvo que não está à vista não conta.
 */
export function filtrarParesPorMinimoDeLigacoes(
  pares: ParDeDuplicata[],
  indice: IndiceDeLigacoes,
  regrasLigacoes: RegraMinimoLigacoes[]
): ParDeDuplicata[] {
  return filtrarPorRegrasDeLigacoes(
    pares,
    regrasLigacoes,
    (p) => p.entidade.tipo,
    (p) => contarLigacoesAtivas(indice, p.entidade)
  ).filter((p) => !p.alvo || passaRegrasDeLigacoes(contarLigacoesAtivas(indice, p.alvo), p.alvo.tipo, regrasLigacoes));
}

// --- Comparar duas entidades -------------------------------------------------------------------

export interface ComparacaoDeEntidades {
  popisEmComum: string[];
  secretariasEmComum: string[];
  sinonimosEmComum: string[];
  ligacoesA: number;
  ligacoesB: number;
  /** Entidades ligadas às duas ao mesmo tempo. */
  ligadasAsDuas: string[];
}

function emComum(a: string[], b: string[]): string[] {
  const conjuntoB = new Set(b);
  return a.filter((x) => conjuntoB.has(x));
}

export function compararEntidades(a: EntidadeCatalogo, b: EntidadeCatalogo, indice: IndiceDeLigacoes): ComparacaoDeEntidades {
  const vizinhas = (e: EntidadeCatalogo) =>
    new Map(
      ligacoesDaEntidade(indice, e)
        .filter((l) => !l.oculta)
        .map((l) => [chaveDe({ tipo: l.outra.tipo, id: l.outra.ref.id }), l.outra.nome] as const)
    );
  const doA = vizinhas(a);
  const doB = vizinhas(b);
  const nomesA = [a.nome, ...(a.sinonimos || [])].map(normalizePlainText);
  const nomesB = [b.nome, ...(b.sinonimos || [])].map(normalizePlainText);
  return {
    popisEmComum: emComum(a.popi_ids || [], b.popi_ids || []),
    secretariasEmComum: emComum(a.secretaria_ids || [], b.secretaria_ids || []),
    sinonimosEmComum: emComum(nomesA, nomesB),
    ligacoesA: contarLigacoesVisiveis(indice, a),
    ligacoesB: contarLigacoesVisiveis(indice, b),
    ligadasAsDuas: [...doA.entries()].filter(([chave]) => doB.has(chave)).map(([, nome]) => nome).sort((x, y) => x.localeCompare(y, "pt-BR")),
  };
}

// --- Histórico: fundidas, arquivadas, movidas ---------------------------------------------------

export type EventoDoHistorico = "fundida" | "movida" | "arquivada" | "renomeada";

export interface ItemDoHistorico {
  entidade: EntidadeCatalogo;
  evento: EventoDoHistorico;
  /** Para onde foi (a que ficou, ou a entidade nova do outro tipo), se houver. */
  destino: { tipo: TipoCatalogo; id: string; nome: string } | null;
  quando: string;
  por: string | null;
  /** Só em "renomeada": o nome de antes e o de agora. */
  renomeacao?: { de: string; para: string };
}

export const ROTULO_DO_EVENTO: Record<EventoDoHistorico, string> = {
  fundida: "Fundida em outra",
  movida: "Mudou de tipo",
  arquivada: "Arquivada",
  renomeada: "Renomeada",
};

export function historicoDoCatalogo(catalogo: CatalogoPorTipo): ItemDoHistorico[] {
  const itens: ItemDoHistorico[] = [];
  const acharNome = (tipo: TipoCatalogo, id: string, nomeGravado?: string) =>
    (catalogo[tipo] || []).find((e) => e.id === id)?.nome || nomeGravado || id;
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    for (const e of catalogo[tipo] || []) {
      if (e.status_registro === "ativo") {
        if (e.renomeada && tipo !== "procedimento") {
          itens.push({
            entidade: e,
            evento: "renomeada",
            destino: null,
            quando: e.renomeada.feita_em || e.atualizado_em || "",
            por: e.renomeada.feita_por_nome || null,
            renomeacao: { de: e.renomeada.nome_anterior, para: e.renomeada.nome_depois },
          });
        }
        continue;
      }
      if (e.status_registro === "mesclado") {
        const alvo = e.mesclado_em || e.fusao?.fica || null;
        itens.push({
          entidade: e,
          evento: "fundida",
          destino: alvo ? { tipo: alvo.tipo, id: alvo.id, nome: acharNome(alvo.tipo, alvo.id, e.fusao?.fica?.nome) } : null,
          quando: e.fusao?.feita_em || e.atualizado_em || e.criado_em || "",
          por: e.fusao?.feita_por_nome || null,
        });
      } else if (e.reclassificado_para) {
        const alvo = e.reclassificado_para;
        itens.push({
          entidade: e,
          evento: "movida",
          destino: { tipo: alvo.tipo, id: alvo.id, nome: acharNome(alvo.tipo, alvo.id) },
          quando: e.atualizado_em || e.criado_em || "",
          por: null,
        });
      } else {
        itens.push({ entidade: e, evento: "arquivada", destino: null, quando: e.atualizado_em || e.criado_em || "", por: null });
      }
    }
  }
  return itens.sort(
    (a, b) => b.quando.localeCompare(a.quando) || a.entidade.nome.localeCompare(b.entidade.nome, "pt-BR", { sensitivity: "base" })
  );
}

export interface FiltroDoHistorico {
  evento: EventoDoHistorico | "todos";
  tipo: TipoCatalogo | "";
  busca: string;
}

export function filtrarHistorico(itens: ItemDoHistorico[], filtro: FiltroDoHistorico): ItemDoHistorico[] {
  const palavras = normalizePlainText(filtro.busca).split(" ").filter(Boolean);
  return itens.filter((i) => {
    if (filtro.evento !== "todos" && i.evento !== filtro.evento) return false;
    if (filtro.tipo && i.entidade.tipo !== filtro.tipo) return false;
    if (palavras.length === 0) return true;
    const texto = normalizePlainText([i.entidade.nome, ...(i.entidade.sinonimos || []), i.destino?.nome || "", i.renomeacao?.de || ""].join(" "));
    return palavras.every((p) => texto.includes(p));
  });
}
