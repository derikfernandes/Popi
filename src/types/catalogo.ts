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

/** Ponta de uma ligação como foi gravada (tipo, id estável e nome para leitura). */
export interface PontaDaFusao {
  tipo: TipoCatalogo;
  id: string;
  nome: string;
}

/**
 * O que aconteceu com cada relação que citava o documento duplicado. Fica no próprio duplicado,
 * junto com o ponteiro "mesclado em", e é o que permite desfazer a fusão.
 *  - repontada: a relação ficou onde estava e agora aponta para a entidade que ficou;
 *  - arquivada: ligava as duas entidades que foram fundidas, então deixou de fazer sentido;
 *  - absorvida: já existia uma relação igual na entidade que ficou; as duas viraram uma só
 *    (a absorvida guarda `mesclado_em` apontando para a que ficou).
 */
export type PassoFusaoRelacao =
  | { acao: "repontada"; id: string; de: PontaDaFusao; para: PontaDaFusao }
  | { acao: "arquivada"; id: string }
  | {
      acao: "absorvida";
      id: string;
      mantida: string;
      /** Como estavam os POPIs e secretarias da relação mantida antes de receber os da absorvida. */
      mantida_antes: { popi_ids: string[]; secretaria_ids: string[] };
      /** Só quando a mantida é a que estava no duplicado: as pontas que ela tinha. */
      mantida_pontas_antes?: { de: PontaDaFusao; para: PontaDaFusao };
    };

/**
 * Quando a fusão muda a definição de quem fica: como era antes (definição, origem e validação) e o
 * texto que a fusão colocou. Serve para o Desfazer devolver tudo; se a definição foi editada depois da
 * fusão (já não é `definicao_depois`), o Desfazer não passa por cima dessa edição.
 */
export interface DefinicaoAnteriorDaFusao {
  definicao: string;
  definicao_origem: "ia" | "humano" | "migracao" | null;
  validacao: ValidacaoEntidade;
  definicao_depois: string;
}

/** Registro de uma fusão, guardado no documento do duplicado. */
export interface FusaoDaEntidade {
  versao: number;
  feita_em: string;
  feita_por_uid: string;
  feita_por_nome: string | null;
  /** Para quem o duplicado foi (o documento que ficou). */
  fica: PontaDaFusao;
  /** O que o documento que ficou ganhou, para tirar de volta se a fusão for desfeita. */
  sinonimos_adicionados: string[];
  sinonimos_normalizados_adicionados: string[];
  popis_adicionados: string[];
  secretarias_adicionadas: string[];
  relacoes: PassoFusaoRelacao[];
  /** Só quando a fusão mudou a definição de quem fica. Fusões antigas não têm. */
  definicao_anterior?: DefinicaoAnteriorDaFusao | null;
}

/**
 * Quando um administrador renomeia a entidade: como era antes e o que a renomeação mexeu.
 * Serve para o histórico e para o Desfazer. Só vale a última renomeação; entidades sem o campo nunca foram renomeadas.
 */
export interface RenomeacaoDaEntidade {
  versao: number;
  feita_em: string;
  feita_por_uid: string;
  feita_por_nome: string | null;
  nome_anterior: string;
  nome_normalizado_anterior: string;
  nome_depois: string;
  nome_normalizado_depois: string;
  /** O nome antigo virou sinônimo? (null quando já era sinônimo ou só mudou maiúscula/acento.) */
  sinonimo_adicionado: string | null;
  sinonimo_normalizado_adicionado: string | null;
  /** Como estava a validação antes; a renomeação sempre devolve a entidade para "a validar". */
  validacao_anterior: ValidacaoEntidade;
}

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
  /** Só em documento duplicado já fundido (`status_registro: "mesclado"`): como desfazer. */
  fusao?: FusaoDaEntidade | null;
  /**
   * Id do registro de fusão que acabou de ser desfeito e devolveu a validação desta entidade. As regras
   * do banco só aceitam a validação de volta quando ela é a guardada nesse registro.
   */
  desfeita_fusao_id?: string | null;
  /** Última renomeação feita por um administrador (histórico e Desfazer). */
  renomeada?: RenomeacaoDaEntidade | null;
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
export const VERSAO_FUSAO = 1;
export const VERSAO_RENOMEACAO = 1;
