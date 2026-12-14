import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade, TipoCatalogo } from "../types/catalogo";
import { KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../types/intelligence";
import { normalizePlainText } from "./entityNormalization";
import { contarLigacoesVisiveis, type IndiceDeLigacoes } from "./explorarCatalogo";
import { contarLigacoesAtivas, passaRegrasDeLigacoes } from "./minimoLigacoes";
import type { RegraMinimoLigacoes } from "../types/intelligence";

/**
 * Busca, filtros e ordenação do catálogo para a tela "Explorar". Só lê o que a pessoa já carregou
 * (entidades e relações que as regras deixam ela ver) e não grava nada: Risco, Controle e Dado de
 * secretarias que ela não acessa simplesmente não estão na lista, e cada organização tem o seu catálogo.
 */

export type FiltroSituacao = "todas" | "duplicata" | StatusValidacaoEntidade;

export type OrdemDaLista = "nome" | "citadas" | "ligadas" | "recentes";

export const ORDENS: Array<{ id: OrdemDaLista; rotulo: string }> = [
  { id: "nome", rotulo: "Nome (A a Z)" },
  { id: "citadas", rotulo: "Mais citadas em POPIs" },
  { id: "ligadas", rotulo: "Mais ligadas" },
  { id: "recentes", rotulo: "Usadas há menos tempo" },
];

export interface ConsultaCatalogo {
  /** Tipos em que se procura (um só, ou todos na busca global). */
  tipos: readonly TipoCatalogo[];
  /** Quando há vários tipos, a lista sai agrupada por tipo, na ordem do catálogo. */
  agruparPorTipo: boolean;
  busca: string;
  situacao: FiltroSituacao;
  /** Vazio = todas as secretarias. */
  secretariaId: string;
  semDefinicao: boolean;
  semRelacao: boolean;
  semPopi: boolean;
  /** Inclui as entidades fundidas em outra e as arquivadas (por padrão só as ativas). */
  incluirInativas: boolean;
  /** Só entidades com pelo menos esta quantidade de relações ativas. 0 = sem filtro. */
  regrasLigacoes: RegraMinimoLigacoes[];
  ordem: OrdemDaLista;
}

export const CONSULTA_PADRAO: Omit<ConsultaCatalogo, "tipos"> = {
  agruparPorTipo: false,
  busca: "",
  situacao: "todas",
  secretariaId: "",
  semDefinicao: false,
  semRelacao: false,
  semPopi: false,
  incluirInativas: false,
  regrasLigacoes: [],
  ordem: "nome",
};

export interface LinhaDaConsulta {
  entidade: EntidadeCatalogo;
  /** Ligações que a pessoa pode ver. */
  ligacoes: number;
  duplicata: boolean;
}

/** O aviso some quando a entidade apontada já foi fundida, arquivada ou movida. */
export function duplicataAindaValeAviso(entidade: EntidadeCatalogo, catalogo: CatalogoPorTipo): boolean {
  const alvo = entidade.possivel_duplicata_de;
  if (!alvo) return false;
  const doTipo = catalogo[(alvo.tipo || entidade.tipo) as KnowledgeEntityType] || [];
  const encontrada = doTipo.find((e) => e.id === alvo.id);
  return !encontrada || encontrada.status_registro === "ativo";
}

export function situacaoDaEntidade(e: EntidadeCatalogo): StatusValidacaoEntidade {
  return e.validacao?.status || "pendente";
}

function textoDeBusca(e: EntidadeCatalogo): string {
  return normalizePlainText([e.nome, ...(e.sinonimos || []), e.definicao || ""].join(" "));
}

/** Todas as palavras digitadas precisam aparecer no nome, nos sinônimos ou na definição. */
export function combinaComBusca(e: EntidadeCatalogo, busca: string): boolean {
  const palavras = normalizePlainText(busca).split(" ").filter(Boolean);
  if (palavras.length === 0) return true;
  const texto = textoDeBusca(e);
  return palavras.every((p) => texto.includes(p));
}

function momentoDeUso(e: EntidadeCatalogo): string {
  return e.ultimo_uso_em || e.atualizado_em || e.criado_em || "";
}

function comparar(ordem: OrdemDaLista): (a: LinhaDaConsulta, b: LinhaDaConsulta) => number {
  const porNome = (a: LinhaDaConsulta, b: LinhaDaConsulta) =>
    a.entidade.nome.localeCompare(b.entidade.nome, "pt-BR", { sensitivity: "base" });
  switch (ordem) {
    case "citadas":
      return (a, b) => b.entidade.total_popis - a.entidade.total_popis || porNome(a, b);
    case "ligadas":
      return (a, b) => b.ligacoes - a.ligacoes || porNome(a, b);
    case "recentes":
      return (a, b) => momentoDeUso(b.entidade).localeCompare(momentoDeUso(a.entidade)) || porNome(a, b);
    default:
      return porNome;
  }
}

export function consultarCatalogo(
  catalogo: CatalogoPorTipo,
  indice: IndiceDeLigacoes,
  consulta: ConsultaCatalogo
): LinhaDaConsulta[] {
  const linhas: LinhaDaConsulta[] = [];
  for (const tipo of consulta.tipos) {
    for (const e of catalogo[tipo] || []) {
      if (!consulta.incluirInativas && e.status_registro !== "ativo") continue;
      if (consulta.secretariaId && !(e.secretaria_ids || []).includes(consulta.secretariaId)) continue;
      const duplicata = e.status_registro === "ativo" && !!e.possivel_duplicata_de && duplicataAindaValeAviso(e, catalogo);
      if (consulta.situacao === "duplicata") {
        if (!duplicata) continue;
      } else if (consulta.situacao !== "todas" && situacaoDaEntidade(e) !== consulta.situacao) continue;
      if (consulta.semDefinicao && (e.definicao || "").trim()) continue;
      if (consulta.semPopi && e.total_popis > 0) continue;
      const ligacoes = contarLigacoesVisiveis(indice, e);
      if (consulta.semRelacao && ligacoes > 0) continue;
      if (!passaRegrasDeLigacoes(contarLigacoesAtivas(indice, e), e.tipo, consulta.regrasLigacoes)) continue;
      if (!combinaComBusca(e, consulta.busca)) continue;
      linhas.push({ entidade: e, ligacoes, duplicata });
    }
  }

  const ordemDosTipos = new Map<string, number>(KNOWLEDGE_ENTITY_TYPES.map((t, i) => [t, i]));
  const dentro = comparar(consulta.ordem);
  return linhas.sort((a, b) => {
    if (consulta.agruparPorTipo) {
      const porTipo = (ordemDosTipos.get(a.entidade.tipo) ?? 0) - (ordemDosTipos.get(b.entidade.tipo) ?? 0);
      if (porTipo !== 0) return porTipo;
    }
    return dentro(a, b);
  });
}

export function contarPorTipo(linhas: LinhaDaConsulta[]): Partial<Record<TipoCatalogo, number>> {
  const contagem: Partial<Record<TipoCatalogo, number>> = {};
  for (const l of linhas) contagem[l.entidade.tipo] = (contagem[l.entidade.tipo] || 0) + 1;
  return contagem;
}

/** Secretarias que aparecem no catálogo que a pessoa vê, para montar o filtro por secretaria. */
export function secretariasDoCatalogo(catalogo: CatalogoPorTipo): string[] {
  const ids = new Set<string>();
  for (const tipo of KNOWLEDGE_ENTITY_TYPES) {
    for (const e of catalogo[tipo] || []) for (const id of e.secretaria_ids || []) ids.add(id);
  }
  return [...ids];
}

/** Quantos filtros de análise (além da busca) estão ligados, para avisar "limpar filtros". */
export function contarFiltrosLigados(
  c: Pick<ConsultaCatalogo, "situacao" | "secretariaId" | "semDefinicao" | "semRelacao" | "semPopi" | "incluirInativas"> &
    Partial<Pick<ConsultaCatalogo, "regrasLigacoes">>
): number {
  return (
    (c.situacao !== "todas" ? 1 : 0) +
    (c.secretariaId ? 1 : 0) +
    (c.semDefinicao ? 1 : 0) +
    (c.semRelacao ? 1 : 0) +
    (c.semPopi ? 1 : 0) +
    (c.incluirInativas ? 1 : 0) +
    (c.regrasLigacoes?.length ?? 0)
  );
}
