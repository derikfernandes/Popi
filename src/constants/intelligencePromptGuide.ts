import {
  ENTITY_TYPE_META,
  KNOWLEDGE_ENTITY_TYPES,
  KNOWLEDGE_RELATION_TYPES,
  type KnowledgeEntityType,
  type KnowledgeRelationType,
} from "../types/intelligence.js";
import { DIAGNOSTIC_CATEGORIES, DIAGNOSTIC_CATEGORY_META } from "./intelligencePerspectives.js";

/** Categorias que a IA pode extrair (o procedimento em si é representado por 'THIS_POPI'). */
export type ExtractableEntityType = Exclude<KnowledgeEntityType, "procedimento">;

export const EXTRACTABLE_ENTITY_TYPES: readonly ExtractableEntityType[] =
  KNOWLEDGE_ENTITY_TYPES.filter(
    (t): t is ExtractableEntityType => t !== "procedimento"
  );

/** Exemplos curtos por categoria; a definição base vem de ENTITY_TYPE_META.description. */
const ENTITY_TYPE_EXAMPLES: Record<ExtractableEntityType, string> = {
  processo: "Gestão de Compras; Atendimento ao Cidadão.",
  atividade: "Conferir a documentação do requerente; Registrar o protocolo.",
  setor: "Secretaria de Saúde; Departamento de Compras; Divisão de Tributação.",
  cargo: "Fiscal de Tributos; Coordenador de Saúde; Assistente Administrativo.",
  responsabilidade: "Autorizar o pagamento; Aprovar o parecer técnico.",
  sistema: "SEI; E-SAMS; Planilha de controle em Excel.",
  documento: "Ofício de solicitação; Parecer jurídico; Comprovante de entrega.",
  legislacao: "Lei nº 14.133/2021; Decreto Municipal de delegação de competências.",
  dado: "CPF do requerente; Cadastro do imóvel; Saldo da dotação orçamentária.",
  risco: "Atraso na emissão do parecer; Perda de prazo por fila manual.",
  controle: "Dupla conferência do cadastro; Auditoria mensal por amostragem.",
  indicador: "Tempo médio de atendimento; SLA de 5 dias úteis; Meta de 95% de processos no prazo.",
  entrada_saida:
    "Entrada: requerimento protocolado. Saída: alvará emitido (use subtype 'entrada' ou 'saida').",
};

/** Regras para evitar as confusões de classificação mais comuns. */
const ENTITY_DISAMBIGUATION_RULES: readonly string[] = [
  "setor x cargo: 'setor' é a unidade organizacional (onde se trabalha); 'cargo' é o papel ou função de quem executa (quem trabalha). Ex.: 'Departamento de Compras' é setor; 'Pregoeiro' é cargo.",
  "sistema x documento: 'sistema' é a ferramenta onde a informação é processada ou registrada (SEI, planilha, portal); 'documento' é o registro formal produzido ou consultado (ofício, parecer, formulário). Ex.: 'SEI' é sistema; 'Ofício' enviado pelo SEI é documento.",
  "documento x dado: 'documento' é o artefato formal inteiro; 'dado' é a informação individual ou campo estruturado que o procedimento exige. Ex.: 'Formulário de matrícula' é documento; 'Data de nascimento' é dado.",
  "processo x atividade: 'processo' é a cadeia funcional ampla que agrupa vários procedimentos; 'atividade' é uma etapa ou ação concreta dentro da rotina descrita.",
  "atividade x responsabilidade: 'atividade' é o que é feito; 'responsabilidade' é a atribuição ou competência formal de quem executa ou aprova.",
  "risco x controle: 'risco' é o que pode dar errado (gargalo, falha, atraso); 'controle' é o mecanismo que verifica, valida ou mitiga esse risco.",
  "entrada_saida x documento: use 'entrada_saida' para o gatilho/insumo que inicia o fluxo ou para a entrega final; se for apenas um registro formal intermediário, use 'documento'.",
];

/** Significado e direção (origem -> destino) de cada tipo de relação, com exemplo curto. */
const RELATION_TYPE_GUIDE: Record<
  KnowledgeRelationType,
  { meaning: string; example: string }
> = {
  DEPENDE_DE: {
    meaning: "a origem só pode acontecer ou ser concluída se o destino existir ou tiver ocorrido antes.",
    example: "Atividade 'Emitir alvará' -> DEPENDE_DE -> Atividade 'Aprovar vistoria'.",
  },
  ANTECEDE: {
    meaning: "a origem ocorre imediatamente antes do destino na sequência do fluxo.",
    example: "Atividade 'Protocolar pedido' -> ANTECEDE -> Atividade 'Analisar documentação'.",
  },
  EXECUTA: {
    meaning: "um cargo ou setor realiza uma atividade na prática.",
    example: "Cargo 'Assistente Administrativo' -> EXECUTA -> Atividade 'Registrar protocolo'.",
  },
  RESPONSAVEL_POR: {
    meaning: "um cargo, setor ou responsabilidade responde formalmente (competência, aprovação) por uma atividade, processo ou entrega.",
    example: "Setor 'Departamento de Compras' -> RESPONSAVEL_POR -> Processo 'Gestão de Compras'.",
  },
  UTILIZA: {
    meaning: "a origem usa um sistema, ferramenta, documento ou dado para ser realizada.",
    example: "Atividade 'Registrar protocolo' -> UTILIZA -> Sistema 'SEI'.",
  },
  GERA: {
    meaning: "a origem produz o destino (documento, dado, saída).",
    example: "Atividade 'Emitir parecer' -> GERA -> Documento 'Parecer técnico'.",
  },
  RECEBE: {
    meaning: "a origem recebe o destino como insumo ou entrada.",
    example: "Setor 'Protocolo' -> RECEBE -> Entrada 'Requerimento do cidadão'.",
  },
  REGULAMENTA: {
    meaning: "uma legislação ou norma estabelece regras sobre o destino.",
    example: "Legislação 'Lei nº 14.133/2021' -> REGULAMENTA -> Processo 'Gestão de Compras'.",
  },
  FISCALIZA: {
    meaning: "a origem acompanha, audita ou verifica a conformidade do destino.",
    example: "Setor 'Controladoria' -> FISCALIZA -> Processo 'Gestão de Compras'.",
  },
  CONTROLA: {
    meaning: "um controle ou responsável supervisiona, valida ou limita o destino no dia a dia.",
    example: "Controle 'Dupla conferência' -> CONTROLA -> Atividade 'Cadastrar beneficiário'.",
  },
  COMPARTILHA_DADOS_COM: {
    meaning: "a origem troca dados ou informações com o destino (outro setor ou sistema).",
    example: "Sistema 'E-SAMS' -> COMPARTILHA_DADOS_COM -> Sistema 'CROSS'.",
  },
  IMPACTA: {
    meaning: "o resultado ou a falha da origem afeta o destino, sem dependência direta de sequência.",
    example: "Risco 'Atraso no parecer' -> IMPACTA -> Indicador 'SLA de 5 dias úteis'.",
  },
  POSSUI_RISCO: {
    meaning: "a origem está exposta ao risco ou gargalo indicado no destino.",
    example: "Atividade 'Conferir documentos' -> POSSUI_RISCO -> Risco 'Perda de prazo por fila manual'.",
  },
  MITIGA_RISCO: {
    meaning: "um controle ou ação reduz ou previne o risco do destino.",
    example: "Controle 'Auditoria mensal' -> MITIGA_RISCO -> Risco 'Pagamento duplicado'.",
  },
  POSSIVEL_REDUNDANCIA: {
    meaning: "alerta de que origem e destino parecem fazer o mesmo trabalho ou duplicar registro. Use apenas com indício real e como 'inferred'.",
    example: "Sistema 'Planilha paralela' -> POSSIVEL_REDUNDANCIA -> Sistema 'SEI'.",
  },
  POSSIVEL_CONTRADICAO: {
    meaning: "alerta de que origem e destino indicam regras ou fluxos conflitantes. Use apenas com indício real e como 'inferred'.",
    example: "Atividade 'Aprovar no setor' -> POSSIVEL_CONTRADICAO -> Responsabilidade 'Aprovação exclusiva da Secretaria'.",
  },
  RELACIONADO_A: {
    meaning: "vínculo genérico, quando existe ligação clara mas nenhum dos tipos acima descreve melhor. Evite usar quando houver tipo mais específico.",
    example: "Documento 'Formulário A' -> RELACIONADO_A -> Legislação 'Decreto Municipal'.",
  },
};

export function buildEntityTypeGuide(): string {
  return EXTRACTABLE_ENTITY_TYPES.map((type) => {
    const meta = ENTITY_TYPE_META[type];
    return `   - ${type} (${meta.label}): ${meta.description} Ex.: ${ENTITY_TYPE_EXAMPLES[type]}`;
  }).join("\n");
}

export function buildEntityDisambiguationGuide(): string {
  return ENTITY_DISAMBIGUATION_RULES.map((rule) => `   - ${rule}`).join("\n");
}

export function buildRelationTypeGuide(): string {
  return KNOWLEDGE_RELATION_TYPES.map((type) => {
    const guide = RELATION_TYPE_GUIDE[type];
    return `   - ${type}: ${guide.meaning} Ex.: ${guide.example}`;
  }).join("\n");
}

/**
 * Prompt de extração do POP Intelligence (fonte única).
 * `popiContext` é o contexto real do POPI ou o placeholder '{{popi_context}}' do template editável.
 */
export function buildExtractPopiPrompt(popiContext: string): string {
  return `Você é um arquiteto de conhecimento organizacional e gestão pública especialista em análise semântica de Procedimentos Operacionais Padrão (POPs).

Analise rigorosamente os dados reais do procedimento abaixo e extraia o conhecimento estruturado para o Grafo de Conhecimento Organizacional (POP Intelligence).

DADOS DO PROCEDIMENTO:
${popiContext}

REGRAS OBRIGATÓRIAS:
1. NÃO invente sistemas, setores, leis, cargos ou fatos inexistentes no texto. Extraia apenas o que estiver fundamentado no procedimento.
2. NÃO cite nomes próprios de pessoas físicas ou servidores; converta sempre para cargos, funções ou setores institucionais.
3. Extraia entidades relevantes nas categorias abaixo ('entity_type'). Classifique cada entidade na categoria cuja definição melhor se aplica; os exemplos são apenas ilustrativos, não os copie se não constarem no procedimento:
${buildEntityTypeGuide()}
   Para 'entrada_saida', informe 'subtype' como 'entrada' ou 'saida'. Em caso de dúvida entre categorias parecidas, siga estes critérios:
${buildEntityDisambiguationGuide()}
4. O próprio procedimento já é representado automaticamente como 'THIS_POPI'. Nas relações ('relations'), use 'THIS_POPI' para conectá-lo aos seus setores, cargos, sistemas, documentos, normas, entradas/saídas, riscos, controles e indicadores, além de relacionar entidades entre si quando aplicável. Escolha o 'relation_type' pelo significado abaixo, respeitando a direção origem -> destino ('source_ref' -> 'target_ref'); os exemplos são apenas ilustrativos:
${buildRelationTypeGuide()}
5. Diferencie com rigor 'origin_kind':
   - 'documented': relação declarada explicitamente nos campos ou texto do POPI.
   - 'inferred': relação deduzida semanticamente pela IA a partir do contexto operacional (ex: vulnerabilidade implícita num controle paralelo em planilha, ou dependência operacional implícita).
6. Em 'evidence_snippet', copie ou sintetize fielmente o trecho curto do procedimento (até 220 caracteres) e informe 'source_field' (ex: 'Q8 - Participantes', 'Q11 - Sistemas', 'Q14 - Gargalos', 'POP AS-IS §5').
7. Evite pulverizar dezenas de micro-atividades triviais: priorize as macro-etapas significativas e as entidades estruturantes que possam se conectar a outros procedimentos da organização.
8. Retorne estritamente o JSON definido pelo schema.`;
}

export function buildDiagnosticCategoryGuide(): string {
  return DIAGNOSTIC_CATEGORIES.map((category) => {
    const meta = DIAGNOSTIC_CATEGORY_META[category];
    return `   - ${category} (${meta.label}): ${meta.description} Critério: ${meta.criterion}`;
  }).join("\n");
}

/**
 * Prompt do diagnóstico organizacional do POP Intelligence (fonte única).
 * `diagnosticContext` é o contexto fechado serializado ou o placeholder '{{diagnostic_context}}'.
 */
export function buildDiagnosticsPrompt(diagnosticContext: string): string {
  return `Você é um consultor sênior de gestão pública e arquitetura organizacional. Sua tarefa é produzir o diagnóstico organizacional a partir de um contexto fechado, extraído do Grafo de Conhecimento do POP Intelligence.

CONTEXTO (JSON). Use apenas as referências deste contexto: procedimentos 'P*', entidades 'N*', evidências 'V*' e indícios estruturais 'S*'. Os indícios foram calculados de forma determinística sobre os procedimentos visíveis; cada um traz 'basis' ('documented' quando os fatos constam expressamente nos POPIs; 'inferred' quando decorrem de ausência ou de dedução).
${diagnosticContext}

REGRAS OBRIGATÓRIAS:
1. NÃO invente fatos, sistemas, setores, normas, números, prazos ou procedimentos. Cada afirmação deve poder ser sustentada pelas evidências ('V*') citadas. Se o contexto não basta, não crie o diagnóstico.
2. NÃO cite nomes de pessoas; refira-se sempre a cargos, funções, setores ou procedimentos.
3. Todo diagnóstico deve citar pelo menos uma evidência real em 'evidence_refs' e os procedimentos que o fundamentam em 'supporting_popi_refs'. Referencie apenas códigos existentes no contexto. Quando o contexto tiver um procedimento de foco ('focus_popi_ref'), use 'THIS_POPI' em 'supporting_popi_refs' para se referir a ele.
4. Classifique cada diagnóstico em uma 'category' da lista abaixo, escolhendo a cuja definição melhor se aplica:
${buildDiagnosticCategoryGuide()}
5. Diferencie 'origin_kind':
   - 'documented': o achado decorre diretamente do que está escrito nos procedimentos (todos os indícios citados são 'documented').
   - 'inferred': o achado é interpretação ou dedução sua, inclusive qualquer achado baseado em ausência de informação.
6. Use os indícios ('signal_refs') como ponto de partida: você pode agrupar vários indícios em um único diagnóstico, descartar os que forem fracos ou triviais e acrescentar achados próprios desde que sustentados pelas evidências do contexto.
7. 'severity': 'alta' quando afeta vários procedimentos ou setores, ou envolve conformidade, continuidade ou prejuízo ao cidadão com evidência clara; 'media' quando afeta mais de um procedimento com evidência moderada; 'baixa' nos demais casos.
8. 'confidence' (0.0 a 1.0) deve ser honesta: reduza quando o achado se apoiar em ausência de informação ou em poucas evidências.
9. 'limitations_note' deve declarar o que a documentação analisada não permite afirmar (por exemplo, que a ausência de um controle no texto não prova que ele não existe na prática). Considere também a cobertura informada em 'coverage'.
10. 'probable_impacts' e 'recommendations' devem ser concretos, acionáveis e coerentes com o contexto; não proponha sistemas ou normas específicas que não constem nele.
11. Escreva tudo em português do Brasil, com linguagem objetiva. Não repita o mesmo achado em mais de um diagnóstico e entregue no máximo 25 diagnósticos, priorizando qualidade.
12. Retorne estritamente o JSON definido pelo schema.`;
}
