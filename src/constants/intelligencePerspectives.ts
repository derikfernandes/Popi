import type {
  DiagnosticCategory,
  KnowledgeEntityType,
  KnowledgeRelationType,
  PerspectiveId,
} from "../types/intelligence.js";

export interface DiagnosticCategoryMeta {
  label: string;
  /** Definição usada na interface e no prompt de diagnóstico. */
  description: string;
  /** Pergunta que a IA deve responder para classificar o achado nesta categoria. */
  criterion: string;
}

export const DIAGNOSTIC_CATEGORIES: readonly DiagnosticCategory[] = [
  "duplicidade",
  "contradicao",
  "dependencia_excessiva",
  "concentracao_responsabilidade",
  "gargalo_recorrente",
  "ausencia_controle",
  "risco_compartilhado",
  "oportunidade_automacao",
  "oportunidade_integracao",
  "oportunidade_padronizacao",
  "lacuna_documental",
  "impacto_alteracao",
] as const;

export const DIAGNOSTIC_CATEGORY_META: Record<DiagnosticCategory, DiagnosticCategoryMeta> = {
  duplicidade: {
    label: "Duplicidade",
    description: "Procedimentos, atividades, registros ou ferramentas que fazem o mesmo trabalho em mais de um lugar.",
    criterion: "Dois ou mais itens parecem cumprir a mesma função ou registrar a mesma informação em paralelo?",
  },
  contradicao: {
    label: "Contradição",
    description: "Regras, fluxos, prazos ou responsabilidades que se conflitam entre procedimentos.",
    criterion: "Duas fontes afirmam coisas incompatíveis sobre o mesmo assunto?",
  },
  dependencia_excessiva: {
    label: "Dependência excessiva",
    description: "Procedimentos ou entregas que dependem de muitos outros ou de um único ponto de passagem.",
    criterion: "O funcionamento de vários procedimentos depende de um mesmo elo ou de uma cadeia longa?",
  },
  concentracao_responsabilidade: {
    label: "Concentração de responsabilidades",
    description: "Cargo, função ou setor acumulando execução ou aprovação em muitos procedimentos.",
    criterion: "Um mesmo cargo, função ou setor responde por muitos procedimentos ou etapas críticas?",
  },
  gargalo_recorrente: {
    label: "Gargalo recorrente",
    description: "Pontos que concentram espera, retrabalho ou dificuldade relatada em mais de um procedimento.",
    criterion: "O mesmo ponto de atraso ou dificuldade aparece em mais de um procedimento?",
  },
  ausencia_controle: {
    label: "Ausência de controle",
    description: "Riscos ou etapas críticas sem controle, conferência ou mitigação identificados na documentação.",
    criterion: "Existe risco mapeado sem nenhum controle ou mitigação registrado?",
  },
  risco_compartilhado: {
    label: "Risco compartilhado",
    description: "Mesmo risco ou fragilidade presente em vários procedimentos ou setores.",
    criterion: "O mesmo risco aparece em mais de um procedimento, de modo que um evento afetaria vários?",
  },
  oportunidade_automacao: {
    label: "Oportunidade de automação",
    description: "Tarefas manuais, repetitivas ou baseadas em planilha que poderiam ser automatizadas.",
    criterion: "Há trabalho manual repetitivo documentado que um sistema poderia executar?",
  },
  oportunidade_integracao: {
    label: "Oportunidade de integração",
    description: "Sistemas ou dados que trocam informação manualmente ou isolados que poderiam se integrar.",
    criterion: "Há dados trocados ou digitados em mais de um sistema que poderiam ser integrados?",
  },
  oportunidade_padronizacao: {
    label: "Oportunidade de padronização",
    description: "Documentos, nomes, fluxos ou critérios semelhantes tratados de formas diferentes.",
    criterion: "A mesma coisa é chamada ou feita de formas distintas em procedimentos diferentes?",
  },
  lacuna_documental: {
    label: "Lacuna documental",
    description: "Informação esperada que não consta nos procedimentos (norma, indicador, controle, responsável).",
    criterion: "Falta nos procedimentos algo que seria necessário para entender, executar ou controlar a rotina?",
  },
  impacto_alteracao: {
    label: "Impacto de alterações",
    description: "Elementos compartilhados cuja mudança (sistema, norma, documento, setor) afetaria vários procedimentos.",
    criterion: "Uma mudança neste elemento exigiria revisar vários procedimentos?",
  },
};

export interface PerspectiveMeta {
  id: PerspectiveId;
  label: string;
  /** Rótulo curto para as abas. */
  shortLabel: string;
  description: string;
  /** Categorias de entidade exibidas no grafo (o procedimento é sempre âncora). */
  entityTypes: readonly KnowledgeEntityType[];
  /** Tipos de relação exibidos no grafo. */
  relationTypes: readonly KnowledgeRelationType[];
  /** Categorias de diagnóstico mais relevantes para esta perspectiva. */
  diagnosticCategories: readonly DiagnosticCategory[];
}

export const PERSPECTIVE_ORDER: readonly PerspectiveId[] = [
  "geral",
  "processos",
  "organizacional",
  "sistemas",
  "riscos",
  "eficiencia",
];

export const PERSPECTIVE_META: Record<PerspectiveId, PerspectiveMeta> = {
  geral: {
    id: "geral",
    label: "Visão geral",
    shortLabel: "Geral",
    description: "Todas as entidades e conexões da base de conhecimento.",
    entityTypes: [],
    relationTypes: [],
    diagnosticCategories: [],
  },
  processos: {
    id: "processos",
    label: "Visão de processos",
    shortLabel: "Processos",
    description: "Como os procedimentos se encadeiam: processos, atividades, entradas, saídas e dependências.",
    entityTypes: ["procedimento", "processo", "atividade", "entrada_saida"],
    relationTypes: [
      "DEPENDE_DE",
      "ANTECEDE",
      "GERA",
      "RECEBE",
      "IMPACTA",
      "POSSIVEL_REDUNDANCIA",
      "POSSIVEL_CONTRADICAO",
      "RELACIONADO_A",
    ],
    diagnosticCategories: [
      "duplicidade",
      "contradicao",
      "dependencia_excessiva",
      "gargalo_recorrente",
      "lacuna_documental",
      "impacto_alteracao",
    ],
  },
  organizacional: {
    id: "organizacional",
    label: "Visão organizacional",
    shortLabel: "Organizacional",
    description: "Quem faz e quem responde: setores, cargos, funções e responsabilidades.",
    entityTypes: ["procedimento", "processo", "setor", "cargo", "responsabilidade"],
    relationTypes: [
      "EXECUTA",
      "RESPONSAVEL_POR",
      "FISCALIZA",
      "CONTROLA",
      "DEPENDE_DE",
      "RELACIONADO_A",
    ],
    diagnosticCategories: ["concentracao_responsabilidade", "oportunidade_padronizacao", "lacuna_documental"],
  },
  sistemas: {
    id: "sistemas",
    label: "Visão de sistemas e informações",
    shortLabel: "Sistemas e informações",
    description: "Onde a informação vive: sistemas, ferramentas, documentos, dados e seus fluxos.",
    entityTypes: ["procedimento", "sistema", "documento", "dado", "entrada_saida"],
    relationTypes: [
      "UTILIZA",
      "GERA",
      "RECEBE",
      "COMPARTILHA_DADOS_COM",
      "POSSIVEL_REDUNDANCIA",
      "RELACIONADO_A",
    ],
    diagnosticCategories: [
      "oportunidade_integracao",
      "oportunidade_automacao",
      "duplicidade",
      "impacto_alteracao",
    ],
  },
  riscos: {
    id: "riscos",
    label: "Visão de riscos e controles",
    shortLabel: "Riscos e controles",
    description: "Riscos, controles, normas e indicadores que sustentam a conformidade.",
    entityTypes: ["procedimento", "risco", "controle", "legislacao", "indicador"],
    relationTypes: [
      "POSSUI_RISCO",
      "MITIGA_RISCO",
      "CONTROLA",
      "FISCALIZA",
      "REGULAMENTA",
      "IMPACTA",
      "POSSIVEL_CONTRADICAO",
    ],
    diagnosticCategories: [
      "ausencia_controle",
      "risco_compartilhado",
      "contradicao",
      "concentracao_responsabilidade",
      "lacuna_documental",
    ],
  },
  eficiencia: {
    id: "eficiencia",
    label: "Visão de eficiência",
    shortLabel: "Eficiência",
    description: "Onde há retrabalho, espera e espaço para automatizar, integrar ou padronizar.",
    entityTypes: ["procedimento", "atividade", "sistema", "risco", "indicador"],
    relationTypes: [
      "POSSIVEL_REDUNDANCIA",
      "POSSIVEL_CONTRADICAO",
      "DEPENDE_DE",
      "POSSUI_RISCO",
      "IMPACTA",
      "COMPARTILHA_DADOS_COM",
      "UTILIZA",
    ],
    diagnosticCategories: [
      "duplicidade",
      "dependencia_excessiva",
      "gargalo_recorrente",
      "oportunidade_automacao",
      "oportunidade_integracao",
      "oportunidade_padronizacao",
    ],
  },
};

export function getPerspectivesForCategory(category: DiagnosticCategory): PerspectiveId[] {
  return PERSPECTIVE_ORDER.filter(
    (id) => id !== "geral" && PERSPECTIVE_META[id].diagnosticCategories.includes(category)
  );
}

/**
 * Máximo de secretarias por diagnóstico (e por área escolhida). Acima disso o `scope_key`
 * deixa de ser consultável por usuários comuns, conforme `buildAllowedScopeKeys`.
 */
export const MAX_DIAGNOSTIC_SECRETARIAS = 3;
