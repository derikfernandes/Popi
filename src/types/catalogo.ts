import type { KnowledgeEntityType } from "./intelligence";

/** Cada tipo é uma coleção própria: `organizacoes/{orgId}/{tipo}/{id}`. */
export type TipoCatalogo = KnowledgeEntityType;

export type StatusValidacaoEntidade = "pendente" | "validada" | "rejeitada";

export interface ValidacaoEntidade {
  status: StatusValidacaoEntidade;
  validado_por_uid: string | null;
  validado_por_nome: string | null;
  validado_em: string | null;
  observacao: string | null;
  origem: "humano" | "aprovacao_popi" | null;
}

export type StatusRegistroEntidade = "ativo" | "arquivado" | "mesclado";

export interface EntidadeCatalogo {
  id: string;
  organizacao_id: string;
  tipo: TipoCatalogo;
  nome: string;
  nome_normalizado: string;
  sinonimos: string[];
  sinonimos_normalizados: string[];
  definicao: string;
  definicao_origem: "ia" | "humano" | "migracao" | null;
  validacao: ValidacaoEntidade;
  status_registro: StatusRegistroEntidade;
  mesclado_em: { tipo: TipoCatalogo; id: string } | null;
  possivel_duplicata_de: { id: string; motivo: string; tipo?: TipoCatalogo; nome?: string } | null;
  /** Quando o admin muda o tipo: a entidade antiga fica arquivada apontando para a nova. */
  reclassificado_para?: { tipo: TipoCatalogo; id: string } | null;
  reclassificado_de?: { tipo: TipoCatalogo; id: string } | null;
  /** Onde aparece: POPIs que citam a entidade. */
  popi_ids: string[];
  total_popis: number;
  /** Secretarias dos POPIs que citam a entidade. */
  secretaria_ids: string[];
  origem: { popi_id: string; criado_por: string };
  criado_em: string;
  atualizado_em: string;
  atualizado_por?: string;
  ultimo_uso_em: string;
  versao_schema: number;

  /** Só em `procedimento` (espelho do POPI). */
  popi_id?: string;
  numero_relatorio?: string;
  titulo?: string;
  departamento?: string;
  status_popi?: string;
  resumo?: string;
  analisado_em?: string;
  hash_conteudo?: string;
}

export type AcaoValidacao = "validar" | "rejeitar" | "pendente";

export type CatalogoPorTipo = Record<TipoCatalogo, EntidadeCatalogo[]>;

export const VERSAO_SCHEMA_CATALOGO = 1;
