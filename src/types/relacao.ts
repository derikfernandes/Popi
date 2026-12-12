import type { EvidenceItem, KnowledgeRelationType } from "./intelligence";
import type { StatusRegistroEntidade, TipoCatalogo, ValidacaoEntidade } from "./catalogo";

/**
 * Ponta de uma relação. A verdade é `tipo` + `id` (o id do documento no catálogo nunca muda);
 * `nome` é só um rótulo para leitura e pode ficar desatualizado depois de um renome.
 */
export interface RefEntidade {
  tipo: TipoCatalogo;
  id: string;
  nome: string;
}

export type NaturezaRelacao = "documentada" | "inferida";

export type GeradaPor = "analise_popi" | "analise_transversal" | "validacao" | "migracao";

/**
 * Relação entre duas entidades do catálogo: `organizacoes/{orgId}/relacao/{id}`.
 *
 * Preparada para uma fusão futura de duplicatas: as pontas apontam para o id estável da entidade
 * (quem lê segue `mesclado_em` / `reclassificado_para` da entidade) e a própria relação tem o
 * ponteiro `mesclado_em`, para quando duas relações virarem uma só. Nada disso é feito hoje.
 */
export interface RelacaoCatalogo {
  id: string;
  organizacao_id: string;
  de: RefEntidade;
  para: RefEntidade;
  /** `tipo/id` das duas pontas, para consultar "relações desta entidade". */
  entidades: string[];
  tipo_relacao: KnowledgeRelationType;
  natureza: NaturezaRelacao;
  descricao: string;
  justificativa: string;
  confianca: number;
  evidencias: EvidenceItem[];
  /** Verdadeiro quando liga procedimentos diferentes ou foi apontada pela análise transversal. */
  entre_popis: boolean;
  /** Alguma ponta é risco, controle ou dado: só as secretarias onde essa entidade aparece enxergam. */
  restrita: boolean;
  popi_ids: string[];
  secretaria_ids: string[];
  validacao: ValidacaoEntidade;
  status_registro: StatusRegistroEntidade;
  mesclado_em: { id: string } | null;
  origem: { popi_id: string | null; criado_por: string; gerada_por: GeradaPor };
  criado_em: string;
  atualizado_em: string;
  atualizado_por?: string;
  ultima_analise_em: string;
  versao_schema: number;
}

export const VERSAO_SCHEMA_RELACAO = 1;
