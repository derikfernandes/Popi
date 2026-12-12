import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade, TipoCatalogo } from "../types/catalogo";
import { RELATION_TYPE_META, type KnowledgeEntityType, type KnowledgeRelationType } from "../types/intelligence";
import type { RefEntidade, RelacaoCatalogo } from "../types/relacao";
import { tipoCatalogoRestrito } from "./catalogoEntidades";
import { chaveRef, indexarCatalogo, resolverEntidadeFinal, type IndiceCatalogo } from "./relacoesCatalogo";

/**
 * Leitura do catálogo para a tela "Explorar": o que cada entidade tem de ligações, sem gravar nada.
 * Tudo é calculado em memória com o que a pessoa já carregou (entidades e relações que as regras
 * deixam ela ver; quando se passa a organização, relações de outra organização são ignoradas), então a visibilidade de Risco, Controle e Dado e a separação entre organizações
 * continuam sendo as do banco.
 */

export interface LigacaoDaEntidade {
  relacao: RelacaoCatalogo;
  /** "sai": a entidade aberta é a origem da relação. "chega": ela é o destino. */
  direcao: "sai" | "chega";
  outra: {
    ref: RefEntidade;
    /** A entidade da outra ponta que vale hoje (já seguindo fusões e mudanças de tipo), se estiver à vista. */
    entidade: EntidadeCatalogo | null;
    nome: string;
    tipo: TipoCatalogo;
  };
  /** Outra ponta é Risco, Controle ou Dado que a pessoa não enxerga: a linha não deve ser mostrada. */
  oculta: boolean;
}

export type IndiceDeLigacoes = Map<string, LigacaoDaEntidade[]>;

function relacaoValeNaLeitura(rel: RelacaoCatalogo): boolean {
  return rel.status_registro === "ativo" && !rel.mesclado_em;
}

function pontaVista(indice: IndiceCatalogo, ref: RefEntidade) {
  const { entidade } = resolverEntidadeFinal(indice, ref);
  const ativa = entidade && entidade.status_registro === "ativo" ? entidade : null;
  return { entidade, ativa };
}

/**
 * Monta, para cada entidade ativa, as ligações que ela tem. As pontas das relações são lidas pelo
 * catálogo de hoje: se uma entidade foi fundida em outra, a ligação aparece na que ficou.
 */
export function montarIndiceDeLigacoes(
  catalogo: CatalogoPorTipo,
  relacoes: RelacaoCatalogo[],
  organizacaoId?: string
): IndiceDeLigacoes {
  const indice = indexarCatalogo(catalogo);
  const saida: IndiceDeLigacoes = new Map();
  const adicionar = (chave: string, ligacao: LigacaoDaEntidade) => {
    const lista = saida.get(chave);
    if (lista) lista.push(ligacao);
    else saida.set(chave, [ligacao]);
  };

  for (const relacao of relacoes) {
    if (!relacaoValeNaLeitura(relacao)) continue;
    if (organizacaoId && relacao.organizacao_id !== organizacaoId) continue;
    const de = pontaVista(indice, relacao.de);
    const para = pontaVista(indice, relacao.para);
    const chaveDe = de.ativa ? chaveRef(de.ativa) : chaveRef(relacao.de);
    const chavePara = para.ativa ? chaveRef(para.ativa) : chaveRef(relacao.para);
    if (chaveDe === chavePara) continue;

    const descrever = (ponta: ReturnType<typeof pontaVista>, ref: RefEntidade) => {
      const entidade = ponta.ativa || ponta.entidade;
      const tipo = (entidade?.tipo || ref.tipo) as TipoCatalogo;
      return {
        ref,
        entidade: ponta.ativa || null,
        nome: ponta.ativa?.nome || entidade?.nome || ref.nome,
        tipo,
      };
    };
    const outraDe = descrever(de, relacao.de);
    const outraPara = descrever(para, relacao.para);
    const ocultaDe = tipoCatalogoRestrito(outraDe.tipo as KnowledgeEntityType) && !de.ativa;
    const ocultaPara = tipoCatalogoRestrito(outraPara.tipo as KnowledgeEntityType) && !para.ativa;

    adicionar(chaveDe, { relacao, direcao: "sai", outra: outraPara, oculta: ocultaPara });
    adicionar(chavePara, { relacao, direcao: "chega", outra: outraDe, oculta: ocultaDe });
  }
  return saida;
}

export function ligacoesDaEntidade(indice: IndiceDeLigacoes, entidade: { tipo: string; id: string }): LigacaoDaEntidade[] {
  return indice.get(chaveRef(entidade)) || [];
}

export function contarLigacoesVisiveis(indice: IndiceDeLigacoes, entidade: { tipo: string; id: string }): number {
  return ligacoesDaEntidade(indice, entidade).filter((l) => !l.oculta).length;
}

export interface FiltroDeLigacoes {
  /** Só ligações cuja outra ponta é deste tipo. */
  tipoDaOutra?: TipoCatalogo | "";
  /** Só ligações com esta situação de validação. */
  situacao?: StatusValidacaoEntidade | "";
}

export interface GrupoDeLigacoes {
  tipoRelacao: KnowledgeRelationType;
  rotulo: string;
  ligacoes: LigacaoDaEntidade[];
}

export interface LigacoesAgrupadas {
  sai: GrupoDeLigacoes[];
  chega: GrupoDeLigacoes[];
  /** Quantas ligações aparecem (depois dos filtros). */
  total: number;
  /** Quantas ligações existem sem filtro, só entre as que a pessoa pode ver. */
  totalSemFiltro: number;
  /** Há ligações com Risco, Controle ou Dado de secretarias que a pessoa não acessa. */
  temOcultas: boolean;
}

function situacaoDaRelacao(rel: RelacaoCatalogo): StatusValidacaoEntidade {
  return rel.validacao?.status || "pendente";
}

function agrupar(ligacoes: LigacaoDaEntidade[]): GrupoDeLigacoes[] {
  const porTipo = new Map<KnowledgeRelationType, LigacaoDaEntidade[]>();
  for (const l of ligacoes) {
    const lista = porTipo.get(l.relacao.tipo_relacao);
    if (lista) lista.push(l);
    else porTipo.set(l.relacao.tipo_relacao, [l]);
  }
  return [...porTipo.entries()]
    .map(([tipoRelacao, lista]) => ({
      tipoRelacao,
      rotulo: rotuloDaRelacao(tipoRelacao),
      ligacoes: lista.sort((a, b) => a.outra.nome.localeCompare(b.outra.nome, "pt-BR")),
    }))
    .sort((a, b) => a.rotulo.localeCompare(b.rotulo, "pt-BR"));
}

export function rotuloDaRelacao(tipo: KnowledgeRelationType): string {
  return RELATION_TYPE_META[tipo]?.label || tipo;
}

export function agruparLigacoes(ligacoes: LigacaoDaEntidade[], filtro: FiltroDeLigacoes = {}): LigacoesAgrupadas {
  const visiveis = ligacoes.filter((l) => !l.oculta);
  const passa = (l: LigacaoDaEntidade) =>
    (!filtro.tipoDaOutra || l.outra.tipo === filtro.tipoDaOutra) &&
    (!filtro.situacao || situacaoDaRelacao(l.relacao) === filtro.situacao);
  const filtradas = visiveis.filter(passa);
  return {
    sai: agrupar(filtradas.filter((l) => l.direcao === "sai")),
    chega: agrupar(filtradas.filter((l) => l.direcao === "chega")),
    total: filtradas.length,
    totalSemFiltro: visiveis.length,
    temOcultas: ligacoes.some((l) => l.oculta),
  };
}

/** Tipos das outras pontas que aparecem nas ligações, para montar o filtro "só ligações com...". */
export function tiposDasOutrasPontas(ligacoes: LigacaoDaEntidade[]): TipoCatalogo[] {
  const tipos = new Set<TipoCatalogo>();
  for (const l of ligacoes) if (!l.oculta) tipos.add(l.outra.tipo);
  return [...tipos].sort();
}

// --- Navegação: trilha e "Voltar" --------------------------------------------------------------

export interface RefDeNavegacao {
  tipo: TipoCatalogo;
  id: string;
}

export const MAX_HISTORICO_DE_NAVEGACAO = 30;

export function mesmaRef(a: RefDeNavegacao | null | undefined, b: RefDeNavegacao | null | undefined): boolean {
  return !!a && !!b && a.tipo === b.tipo && a.id === b.id;
}

/** Abre uma entidade seguindo uma ligação: acrescenta ao fim, sem repetir a que já está aberta. */
export function abrirNoHistorico(historico: RefDeNavegacao[], ref: RefDeNavegacao): RefDeNavegacao[] {
  if (mesmaRef(historico[historico.length - 1], ref)) return historico;
  return [...historico, ref].slice(-MAX_HISTORICO_DE_NAVEGACAO);
}

/** Começa um caminho novo (clique na lista). */
export function comecarHistorico(ref: RefDeNavegacao): RefDeNavegacao[] {
  return [ref];
}

export function voltarNoHistorico(historico: RefDeNavegacao[]): RefDeNavegacao[] {
  return historico.length > 1 ? historico.slice(0, -1) : historico;
}
