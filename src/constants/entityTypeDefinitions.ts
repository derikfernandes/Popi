import type { KnowledgeEntityType } from "../types/intelligence.js";

/**
 * Definição clara de cada um dos 14 tipos de entidade do POP Intelligence.
 * Fonte única: alimenta a legenda, o painel de detalhe, os filtros e o texto enviado à IA.
 */
export interface EntityTypeDefinition {
  /** O que é, em uma frase simples. */
  definicao: string;
  /** Pergunta curta para decidir se um item é deste tipo. */
  perguntaTeste: string;
  /** Exemplos do dia a dia de uma prefeitura. */
  exemplos: readonly string[];
  /** Diferença para os tipos que costumam ser confundidos com este. */
  naoConfundirCom: string;
}

export const ENTITY_TYPE_DEFINITIONS: Record<KnowledgeEntityType, EntityTypeDefinition> = {
  procedimento: {
    definicao:
      "O próprio POPI: uma rotina documentada de uma secretaria, com passos, responsável e resultado.",
    perguntaTeste: "Isto é um POPI cadastrado?",
    exemplos: ["Abertura de licitação por pregão", "Concessão de alvará de funcionamento"],
    naoConfundirCom:
      "Processo (agrupa vários POPIs) e Atividade (é um passo dentro de um POPI).",
  },
  processo: {
    definicao:
      "Cadeia ampla de trabalho que reúne vários procedimentos para entregar um resultado da organização.",
    perguntaTeste: "Tem vários POPIs dentro dele?",
    exemplos: [
      "Compras e licitações",
      "Atendimento ao cidadão",
      "Arrecadação tributária",
      "Gestão de pessoas",
    ],
    naoConfundirCom:
      "Procedimento (tem passo a passo próprio) e Atividade (é só uma etapa de um procedimento).",
  },
  atividade: {
    definicao:
      "Uma etapa ou ação concreta feita dentro de um procedimento. O nome começa com verbo.",
    perguntaTeste: "É um passo que alguém executa?",
    exemplos: [
      "Conferir a documentação do requerente",
      "Registrar o protocolo",
      "Publicar o edital",
    ],
    naoConfundirCom:
      "Responsabilidade (a atribuição formal por trás do passo) e Procedimento (a rotina inteira).",
  },
  setor: {
    definicao:
      "Unidade da estrutura da prefeitura: secretaria, departamento, divisão, coordenadoria ou núcleo. Responde \"onde\".",
    perguntaTeste: "É um lugar na estrutura da organização?",
    exemplos: ["Departamento de Compras", "Divisão de Tributação", "Controladoria-Geral"],
    naoConfundirCom:
      "Cargo (quem trabalha lá) e Responsabilidade (o que cabe ao setor decidir ou responder).",
  },
  cargo: {
    definicao:
      "Papel ou função exercida por uma pessoa. Responde \"quem\". Nunca é o nome da pessoa.",
    perguntaTeste: "É um papel que alguém ocupa?",
    exemplos: [
      "Pregoeiro",
      "Fiscal de Tributos",
      "Assistente Administrativo",
      "Secretário Municipal",
    ],
    naoConfundirCom:
      "Setor (a unidade onde a pessoa trabalha) e Responsabilidade (o que o cargo precisa decidir ou responder).",
  },
  responsabilidade: {
    definicao:
      "Atribuição formal: o que cabe a um cargo ou setor decidir, aprovar, fiscalizar ou responder. Escreva como verbo mais objeto.",
    perguntaTeste: "Diz quem responde ou decide, e sobre o quê?",
    exemplos: [
      "Autorizar o pagamento (ordenador de despesa)",
      "Homologar a licitação",
      "Aprovar o parecer técnico",
    ],
    naoConfundirCom:
      "Atividade (o ato de fazer na rotina), Cargo (quem) e Setor (onde). Não repita o cargo no nome.",
  },
  sistema: {
    definicao:
      "Ferramenta onde a informação é registrada ou processada: sistema, portal, aplicativo ou planilha.",
    perguntaTeste: "É onde alguém digita, consulta ou processa a informação?",
    exemplos: ["SEI", "ADMC", "E-SAMS", "Planilha de controle em Excel", "Portal da Transparência"],
    naoConfundirCom:
      "Documento (o registro formal produzido pelo sistema) e Dado (um campo dentro do sistema).",
  },
  documento: {
    definicao:
      "Registro formal inteiro, produzido, recebido ou consultado: o papel ou arquivo que dá para anexar, assinar ou arquivar.",
    perguntaTeste: "Dá para anexar, assinar ou arquivar?",
    exemplos: [
      "Ofício",
      "Parecer jurídico",
      "Termo de Referência",
      "Edital",
      "Nota de empenho",
    ],
    naoConfundirCom:
      "Dado (um campo dentro do documento), Sistema (onde ele é gerado) e Entrada/Saída (o que inicia ou encerra o fluxo).",
  },
  legislacao: {
    definicao:
      "Norma que obriga ou orienta o procedimento: lei, decreto, portaria, instrução normativa ou resolução, com número e ano.",
    perguntaTeste: "Tem número e ano de publicação?",
    exemplos: [
      "Lei nº 14.133/2021",
      "Decreto Municipal de delegação de competências",
      "Instrução Normativa do Tribunal de Contas",
    ],
    naoConfundirCom:
      "Documento (um ofício ou parecer não é norma) e Controle (a norma manda, o controle verifica).",
  },
  dado: {
    definicao:
      "Informação individual ou campo que o procedimento precisa. É um pedaço de informação, não o documento inteiro.",
    perguntaTeste: "É um campo de formulário ou de cadastro?",
    exemplos: [
      "CPF do requerente",
      "Número do processo",
      "Valor empenhado",
      "Matrícula do servidor",
    ],
    naoConfundirCom:
      "Documento (o conjunto formal de dados) e Entrada/Saída (o item que chega ou sai do fluxo).",
  },
  risco: {
    definicao:
      "O que pode dar errado: falha, atraso, fraude ou perda. Escreva como um evento ruim.",
    perguntaTeste: "Se acontecer, prejudica o serviço?",
    exemplos: ["Perda de prazo por fila manual", "Pagamento em duplicidade"],
    naoConfundirCom:
      "Controle (a medida contra o risco). Um risco não é a solução e um controle não é o problema.",
  },
  controle: {
    definicao:
      "Medida que previne, descobre ou corrige um risco: conferência, validação, auditoria.",
    perguntaTeste: "Serve para evitar ou pegar um erro?",
    exemplos: [
      "Dupla conferência do cadastro",
      "Checklist de documentos",
      "Auditoria mensal por amostragem",
    ],
    naoConfundirCom:
      "Risco (o problema) e Atividade (um passo comum da rotina, sem função de conferir).",
  },
  indicador: {
    definicao:
      "Medida de desempenho ou meta acompanhada, que dá para expressar em número.",
    perguntaTeste: "Dá para medir com um número?",
    exemplos: [
      "Tempo médio de atendimento",
      "Percentual de processos no prazo (meta de 95%)",
      "Prazo máximo de 5 dias úteis",
    ],
    naoConfundirCom:
      "Dado (uma informação isolada) e Controle (o indicador mede, o controle age).",
  },
  entrada_saida: {
    definicao:
      "O que inicia ou alimenta o fluxo (entrada) ou o que ele entrega no fim (saída). Uma mesma categoria cobre as duas pontas.",
    perguntaTeste: "É o que chega ou o que sai do fluxo?",
    exemplos: [
      "Entrada: requerimento protocolado pelo cidadão",
      "Saída: alvará emitido",
      "Saída: matrícula efetivada",
    ],
    naoConfundirCom:
      "Documento (quando é um registro formal com nome próprio, use Documento; a ligação com o POPI diz se ele entra ou sai).",
  },
};

/** Regras para as confusões mais comuns, usadas na legenda e no texto da IA. */
export const ENTITY_DISAMBIGUATION_GROUPS: readonly {
  titulo: string;
  tipos: readonly KnowledgeEntityType[];
  regra: string;
}[] = [
  {
    titulo: "Procedimento, Processo e Atividade",
    tipos: ["procedimento", "processo", "atividade"],
    regra:
      "Se tem POPI próprio, é procedimento. Se agrupa vários POPIs, é processo. Se é um passo dentro de um POPI, é atividade. Ex.: \"Compras e licitações\" é processo; \"Abertura de licitação por pregão\" é procedimento; \"Publicar o edital\" é atividade.",
  },
  {
    titulo: "Setor, Cargo e Responsabilidade",
    tipos: ["setor", "cargo", "responsabilidade"],
    regra:
      "Setor é onde (Departamento de Compras). Cargo é quem (Pregoeiro). Responsabilidade é o que cabe a eles decidir ou responder (Homologar a licitação). Nunca use o nome de uma pessoa.",
  },
  {
    titulo: "Documento, Dado e Entrada/Saída",
    tipos: ["documento", "dado", "entrada_saida"],
    regra:
      "Documento é o papel inteiro (Formulário de matrícula). Dado é um campo dele (Data de nascimento). Entrada/Saída é o que dispara ou encerra o fluxo (Requerimento protocolado, Alvará emitido). Se o item é um documento formal com nome próprio, use Documento.",
  },
  {
    titulo: "Risco e Controle",
    tipos: ["risco", "controle"],
    regra:
      "Risco é o problema possível (Pagamento em duplicidade). Controle é a medida contra ele (Conferência de duplicidade antes da ordem de pagamento).",
  },
  {
    titulo: "Sistema e Documento",
    tipos: ["sistema", "documento"],
    regra:
      "Sistema é a ferramenta onde se registra ou processa (SEI, planilha, portal). Documento é o registro formal produzido por ela (Ofício, Parecer).",
  },
];

export function getEntityTypeDefinition(type: KnowledgeEntityType): EntityTypeDefinition {
  return ENTITY_TYPE_DEFINITIONS[type];
}

/** Texto curto para dicas de mouse (title): definição e pergunta-teste. */
export function formatEntityTypeTooltip(type: KnowledgeEntityType, label: string): string {
  const def = ENTITY_TYPE_DEFINITIONS[type];
  return `${label}: ${def.definicao}\nPergunta-teste: ${def.perguntaTeste}\nExemplos: ${def.exemplos.join("; ")}`;
}

/** Rótulo curto para chips da legenda. */
export const ENTITY_TYPE_SHORT_LABEL: Record<KnowledgeEntityType, string> = {
  procedimento: "Procedimento",
  processo: "Processo",
  atividade: "Atividade",
  setor: "Setor",
  cargo: "Cargo",
  responsabilidade: "Responsabilidade",
  sistema: "Sistema",
  documento: "Documento",
  legislacao: "Legislação",
  dado: "Dado",
  risco: "Risco",
  controle: "Controle",
  indicador: "Indicador",
  entrada_saida: "Entrada/Saída",
};
