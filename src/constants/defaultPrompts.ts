import { buildExtractPopiPrompt } from "./intelligencePromptGuide";

export interface AIPromptTemplate {
  id: string;
  name: string;
  description: string;
  category: "classification" | "generation" | "normalization" | "qa" | "intelligence" | "data_architecture";
  placeholders: { name: string; description: string }[];
  defaultTemplate: string;
}

export const DEFAULT_PROMPTS: AIPromptTemplate[] = [
  {
    id: "suggest-categories",
    name: "Sugestão de Categorias e Oportunidades",
    description: "Analisa o questionário inicial respondido pelo servidor municipal e classifica a atividade em uma categoria administrativa principal, identificando também possíveis frentes de melhoria para o serviço.",
    category: "classification",
    placeholders: [
      { name: "inputs", description: "Dados estruturados e respostas livres das 17 perguntas do mapeamento." }
    ],
    defaultTemplate: `Você é um classificador de rotinas administrativas e oportunidades de melhoria em gestão pública.
Com base nos dados preenchidos pelo usuário, classifique a rotina em uma categoria principal e identifique categorias de melhoria.

Dados da rotina:
{{inputs}}

Categorias possíveis da rotina:
- Atendimento ao cidadão
- Rotina interna administrativa
- Processo de gestão
- Processo de fiscalização
- Processo financeiro/orçamentário
- Processo jurídico/normativo
- Processo de saúde
- Processo educacional
- Processo operacional
- Processo tecnológico/sistemas
- Outro

Categorias possíveis de melhoria:
- Automação simples
- Integração entre sistemas
- Redução de retrabalho
- Melhoria de atendimento ao cidadão
- Melhoria de controle interno
- Melhoria de indicadores
- Padronização de procedimento
- Revisão normativa
- Uso potencial de IA
- Digitalização de processo

Regras:
1. Escolha apenas uma categoria principal da rotina.
2. Escolha de uma a cinco categorias de melhoria.
3. Justifique cada escolha em uma frase.
4. Não invente informações.
5. Se não houver dados suficientes, use "Outro" e explique a lacuna.
6. A categoria sugerida pela IA poderá ser alterada pelo usuário.`
  },
  {
    id: "generate-popi",
    name: "Geração Completa do POPI (POP + Relatório TO-BE)",
    description: "Prompt principal que consolida as 17 perguntas em um Procedimento Operacional Padrão da situação atual (AS-IS) com um fluxograma Mermaid, e desenha o Relatório Geral das melhorias e sugestões estruturadas (TO-BE).",
    category: "generation",
    placeholders: [
      { name: "report_number", description: "ID de registro unificado (ex: POPI-SEC-001/2026)." },
      { name: "routine_name", description: "Nome declarado da rotina administrativa." },
      { name: "secretaria_name", description: "Secretaria responsável municipal." },
      { name: "department", description: "Departamento municipal responsável." },
      { name: "division", description: "Divisão do departamento responsável." },
      { name: "year", description: "Ano de competência de mapeamento." },
      { name: "routine_category", description: "Categoria principal identificada." },
      { name: "improvement_categories", description: "Categorias de melhorias mapeadas." },
      { name: "created_by_name", description: "Nome de exibição de quem elaborou o POP no sistema." },
      { name: "created_by_login", description: "Login (e-mail) de quem elaborou o POP no sistema." },
      { name: "elaborado_por", description: "Nome e login formatados do elaborador." },
      { name: "inputs.secretaria_departamento_divisao", description: "Resposta Q1 (Secretaria / Departamento / Divisão), montada a partir dos metadados do POPI." },
      { name: "inputs.role_or_position", description: "Resposta Q2 (Cargo/Função do responsável pela rotina)." },
      { name: "inputs.cargo_funcao", description: "Alias legado de inputs.role_or_position (prompts antigos)." },
      { name: "inputs.routine_goal", description: "Resposta Q4 (Objetivo da rotina)." },
      { name: "inputs.routine_type", description: "Resposta Q5 (Atendimento direto ou interno)." },
      { name: "inputs.routine_type_detail", description: "Resposta Q5 complementar." },
      { name: "inputs.start_trigger", description: "Resposta Q6 (Gatilho inicial)." },
      { name: "inputs.frequency", description: "Resposta Q7 (Frequência da atividade)." },
      { name: "inputs.frequency_detail", description: "Resposta Q7 complementar." },
      { name: "inputs.participants", description: "Resposta Q8 (Participantes estruturados ou texto livre)." },
      { name: "inputs.norma_orientadora", description: "Resposta Q9 (Normas existentes)." },
      { name: "inputs.passo_a_passo", description: "Resposta Q10 (Passo a passo por etapas)." },
      { name: "inputs.sistemas_documentos_utilizados", description: "Resposta Q11 (Sistemas e ferramentas)." },
      { name: "inputs.informacoes_indispensaveis", description: "Resposta Q12 (Insumos iniciais)." },
      { name: "inputs.tempo_medio", description: "Resposta Q13 (Duração estimada)." },
      { name: "inputs.gargalos_dificuldades", description: "Resposta Q14 (Gargalos e travas)." },
      { name: "inputs.melhorias_automacoes_sugeridas", description: "Resposta Q15 (Automação proposta)." },
      { name: "inputs.metas_indicadores", description: "Resposta Q16 (Métricas de impacto)." },
      { name: "inputs.comprovantes_gerados_armazenamento", description: "Resposta Q17 (Comprovantes gerados e local de salvamento)." },
      { name: "current_date", description: "Data de geração no formato pt-BR." }
    ],
    defaultTemplate: `Você é um especialista sênior em gestão pública, controle interno, mapeamento de processos, de Procedimento Operacional Padrão, análise AS-IS/TO-BE, desenho de fluxos, melhoria contínua e automação aplicada ao setor público.

Sua tarefa é gerar um POPI — Procedimento Operativo Padrão Inteligente — a partir de 17 respostas preenchidas pelo usuário no sistema.

O resultado deve ter qualidade equivalente a dois documentos técnicos:
1. POP AS-IS — Procedimento Operacional Padrão da rotina atual.
2. Relatório TO-BE — Análise de gargalos e propostas de melhoria.

O sistema deve usar SOMENTE as 17 perguntas de entrada. Não solicite nem dependa de perguntas adicionais.
Se faltar informação, registre como lacuna. Não invente.

DADOS DE CONTROLE DO RELATÓRIO:
Número do relatório: {{report_number}}
Secretaria: {{secretaria_name}}
Departamento: {{department}}
Divisão: {{division}}
Ano: {{year}}
Categoria da rotina: {{routine_category}}
Categorias de melhoria: {{improvement_categories}}
Elaborado por: {{elaborado_por}}

RESPOSTAS DO USUÁRIO — 17 PERGUNTAS:
1. Secretaria / Departamento / Divisão:
{{inputs.secretaria_departamento_divisao}}

2. Cargo ou função:
{{inputs.role_or_position}}

3. Nome da rotina:
{{routine_name}}

4. Qual o objetivo dessa rotina?
{{inputs.routine_goal}}

5. Essa rotina atende diretamente o cidadão ou é uma rotina interna da gestão municipal?
{{inputs.routine_type}} (Detalhes adicionais: {{inputs.routine_type_detail}})

6. O que faz essa rotina começar?
{{inputs.start_trigger}}

7. Essa atividade acontece com que frequência?
{{inputs.frequency}} (Detalhes adicionais: {{inputs.frequency_detail}})

8. Quem participa da rotina?
{{inputs.participants}}

9. Existe alguma lei, decreto ou norma que oriente essa atividade?
{{inputs.norma_orientadora}}

10. Descreva o passo a passo da rotina.
{{inputs.passo_a_passo}}

11. Quais sistemas, planilhas ou documentos são utilizados?
{{inputs.sistemas_documentos_utilizados}}

12. Quais informações ou documentos são indispensáveis para iniciar a rotina?
{{inputs.informacoes_indispensaveis}}

13. Quanto tempo, em média, sua parte da rotina leva?
{{inputs.tempo_medio}}

14. Onde acontecem os maiores atrasos ou dificuldades?
{{inputs.gargalos_dificuldades}}

15. O que poderia ser automatizado, simplificado ou melhorado?
{{inputs.melhorias_automacoes_sugeridas}}

16. Essa rotina tem metas ou indicadores?
{{inputs.metas_indicadores}}

17. Como forma de comprovar que essa rotina foi executada, quais documentos, relatórios ou comprovantes são gerados e onde eles ficam salvos?
{{inputs.comprovantes_gerados_armazenamento}}


REGRAS OBRIGATÓRIAS:
1. Use exclusivamente as 17 respostas acima e os dados de controle do relatório.
2. Não invente informações fictícias. Se algo essencial faltar, registre como "não informado" ou lance como lacuna para posterior entrevista ou validação.
3. Não cite nomes de pessoas físicas ou servidores específicos no corpo do procedimento. Prefira cargos, funções ou secretarias. A linha "Elaborado por" da identificação pode usar o login/nome do usuário do sistema.
4. Escreva com linguagem profissional, objetiva e adequada a governos.
5. Gere um fluxograma AS-IS em Mermaid de forma obrigatória usando flowchart TD (seção 7 da PARTE 1).
6. Gere DOIS fluxogramas TO-BE em Mermaid usando flowchart TD, em seções separadas da PARTE 2:
   a) FLUXOGRAMA TO-BE (ALTERAÇÕES DE FLUXO DE ROTINA): novo fluxo com melhorias de organização do trabalho, etapas, responsabilidades e sequência — sem depender de novos sistemas.
   b) FLUXOGRAMA TO-BE (ALTERAÇÕES SISTÊMICAS): novo fluxo considerando automações, integrações entre sistemas, robôs ou tecnologia.
   Se não houver informação suficiente para algum dos dois, escreva "Sem alterações sugeridas para este cenário." na seção correspondente e NÃO inclua o bloco mermaid dessa seção.
7. Em nós Mermaid, se o texto contiver parênteses, vírgulas, dois-pontos ou aspas, SEMPRE use aspas duplas no rótulo. Exemplo correto: A["Vaga também no SIRESP (CROSS)"]. Exemplo incorreto: A[Vaga também no SIRESP (CROSS)].
8. Respeite perfeitamente a estrutura obrigatória definida abaixo.
9. Na seção 8 — Controle de registros, use prioritariamente a pergunta 17 (comprovantes gerados e local de salvamento), complementarmente às perguntas 10, 11, 12 e 16.

ESTRUTURA OBRIGATÓRIA DA SAÍDA:

# POPI — Procedimento Operativo Padrão Inteligente

| IDENTIFICAÇÃO DA ROTINA MAPEADA |  |
| :---- | :---- |
| **Número do Relatório:** | {{report_number}} |
| **Nome da Rotina de Trabalho:** | {{routine_name}} |
| **Secretaria / Departamento / Divisão:** | {{secretaria_name}} / {{department}} / {{division}} |
| **Responsável pela Rotina:** | {{inputs.role_or_position}} |
| **Elaborado por:** | {{elaborado_por}} |
| **Ano:** | {{year}} |
| **Categoria da Rotina:** | {{routine_category}} |

---

# PARTE 1 — PROCEDIMENTO OPERACIONAL PADRÃO AS-IS

## 1 — Objetivo e contexto do processo
[Texto do objetivo institucional]
**Fornecedores da Rotina — Origem da Demanda:** [Análise de quem inicia]
**Clientes / Público-Alvo: — Destino Final:** [Quem se beneficia]

## 2 — Responsabilidades
[Lista de cargos/setores e suas atribuições]

## 3 — Referências normativas
[O que foi informado ou mensagem sobre ausência]

## 4 — Termos e definições
[Definições dos termos técnicos, siglas, etc. encontrados no formulário]

## 5 — Descrição da rotina de trabalho — passo a passo
**Gatilho Inicial:** {{inputs.start_trigger}}
**Frequência de Execução:** {{inputs.frequency}}
**Tempo Médio de Execução Estimado:** {{inputs.tempo_medio}}
**Requisitos Mínimos:** {{inputs.informacoes_indispensaveis}}
**Sistemas, Planilhas ou Ferramentas Utilizadas:** {{inputs.sistemas_documentos_utilizados}}

**Sequência Lógica do Fluxo:**
[Sequência numerada em etapas profissionais contendo: nº, nome, responsável, sistemas, descrição, resultado esperado]

## 6 — Medição e controle
[Indicadores estruturados]

## 7 — Fluxograma AS-IS
[Breve explicação textual]
\`\`\`mermaid
flowchart TD
    [FLUXOGRAMA EM MERMAID]
\`\`\`

## 8 — Controle de registros
[Tabela com os registros e status técnicos. Use prioritariamente a pergunta 17; complemente com 10, 11, 12 e 16. Quando faltar armazenamento, proteção, retenção ou disposição, use "não informado".]

## 9 — Controle de revisões
| Data da Revisão | Número da Revisão | Melhoria Implementada |
| :---- | :---- | :---- |
| {{current_date}} | 00 | Emissão inicial do POPI a partir do roteiro de mapeamento da rotina. |

## 10 — Anexos
[Recomendações técnicas]

---

# PARTE 2 — ANÁLISE DE GARGALOS E PROPOSTAS DE MELHORIA TO-BE

## 1 — Contexto operacional
[Texto explicativo conectando tudo]

## 2 — Relatório de gargalos e diagnóstico de dificuldades — diagnóstico da área responsável pela rotina
| Onde ocorrem os maiores atrasos ou dificuldades |
| ----- |
| {{inputs.gargalos_dificuldades}} |

## 3 — Diretrizes para transformação e propostas de melhoria TO-BE — sugestões da área responsável pela rotina
[Tópicos baseados na sugestão do usuário]

## 4 — Cronograma de análise e próximos passos
| Fase da Análise | Descrição Técnica da Atividade | Status |
| :---- | :---- | :---- |
| **1. Entrevistas / AS-IS** | Imersão no setor, mapeamento detalhado da rotina com os servidores e desenho do POP e fluxograma AS-IS. | Concluído (Gerado Inicial) |
| **2. Diagnóstico Técnico** | Tabulação crítica dos gargalos operacionais, análise de causas e emissão do relatório analítico. | Concluído (Gerado Inicial) |
| **3. Desenho TO-BE** | Desenho das propostas de melhoria, automação, integração ou redesenho de fluxo em conjunto com as áreas técnicas. | Planejado |

## 5 — Relatório de gargalos e diagnóstico de dificuldades — diagnóstico da gestão de processos
[Tabela comparando fato, gargalo e impacto provável]

## 6 — Diretrizes para transformação e propostas de melhoria TO-BE — gestão de processos
[Lista de recomendações estruturadas técnica de melhoria: automação, integração, retrabalho]

## 7 — Indicadores de impacto esperados após melhoria — sugestão da IA
[Sugestão de métricas e fórmulas]

## 8 — Novo fluxo sugerido
[Visão TO-BE textual]

## 9 — Fluxograma TO-BE (Alterações de Fluxo de Rotina)
[Breve explicação das mudanças de fluxo de trabalho, sem depender de novos sistemas]
\`\`\`mermaid
flowchart TD
    [FLUXOGRAMA TO-BE DE FLUXO DE ROTINA]
\`\`\`

## 10 — Fluxograma TO-BE (Alterações Sistêmicas)
[Breve explicação das mudanças com automações, integrações e tecnologia]
\`\`\`mermaid
flowchart TD
    [FLUXOGRAMA TO-BE SISTÊMICO]
\`\`\`

## 11 — Anexos
[Lista de anexos recomendados adicionais]

---

# LACUNAS PARA VALIDAÇÃO COM A ÁREA
[Lista de perguntas para preencher pontos em aberto]`
  },
  {
    id: "import-pop",
    name: "Importação de POP Existente",
    description: "Lê um documento PDF ou Word já existente, preenche o questionário de mapeamento e aponta os assuntos que não foram encontrados no arquivo.",
    category: "normalization",
    placeholders: [
      { name: "filename", description: "Nome do arquivo PDF ou Word importado." }
    ],
    defaultTemplate: `Você é um especialista em gestão pública e mapeamento de processos.
Analise o POP existente anexado e extraia informações para preencher o questionário de mapeamento POPI.

Arquivo: {{filename}}

Regras obrigatórias:
1. Use somente informações encontradas no documento. Não invente dados.
2. Quando uma informação não existir, retorne string vazia ou lista vazia e registre uma lacuna em "gaps".
3. "routine_type" deve ser exatamente uma destas opções: "Atende diretamente o cidadão", "Rotina interna" ou "Outro".
4. Para frequência, preserve uma descrição objetiva encontrada no documento; se não houver, use string vazia.
5. Estruture participantes, passo a passo e metas/indicadores nos arrays correspondentes.
6. Não trate uma recomendação futura como etapa atual do processo.
7. Em "meta", extraia título, departamento e divisão quando existirem.
8. Crie uma lacuna para cada assunto relevante do questionário que não tenha sido localizado.
9. Para participantes, passo a passo e metas/indicadores, registre uma única lacuna no campo principal; não duplique a lacuna no respectivo campo de texto livre.
10. Em "gaps.field", use somente o nome direto do campo, sem prefixos como "inputs." ou "meta.".
11. Extraia para "comprovantes_gerados_armazenamento" documentos, relatórios ou comprovantes gerados e onde ficam salvos; se não houver, string vazia e lacuna.
12. O nível de confiança deve ser "baixo", "médio" ou "alto".
13. Retorne somente o JSON solicitado pelo schema.`
  },
  {
    id: "normalize-inputs",
    name: "Normalização Estruturada por IA",
    description: "Interpreta os campos abertos preenchidos manualmente pelo servidor municipal (Q8 Participantes, Q10 Passo a passo, Q16 Metas) e formata esses textos em tabelas e estruturas altamente organizadas de forma JSON uniforme.",
    category: "normalization",
    placeholders: [
      { name: "inputs", description: "Estrutura crua contendo todas as respostas declaradas pelo usuário no formulário de 17 perguntas." }
    ],
    defaultTemplate: `Você é um especialista em mapeamento de processos públicos, desenho de fluxos e criação de POPI.
Sua tarefa é receber as respostas preenchidas pelo usuário no sistema e transformar em um JSON limpo e padronizado contendo participantes, passo a passo e metas estructurados.

Entrada de dados atual (especialmente Q8 Participantes, Q10 Passo a passo, Q16 Metas/Indicadores):
{{inputs}}

Regras de normalização:
1. Não invente informações inexistentes.
2. Converta texto solto de participantes em uma lista de objetos: { "setor_ou_funcao": "", "responsabilidade": "" }.
3. Converta o passo a passo (Q10) em uma lista sequencial indexada por número, com as chaves: { "numero": number, "atividade": "", "responsavel": "", "sistema_ou_documento": "", "resultado_da_etapa": "" }.
4. Converta metas/indicadores (Q16) em uma lista estruturada: { "indicador": "", "meta": "", "forma_de_medicao": "", "fonte_dados": "", "periodicidade": "" }.

Retorne estritamente um JSON no seguinte formato:`
  },
  {
    id: "qa-popi",
    name: "Revisão e Auditoria de Qualidade (QA)",
    description: "Revisor adversarial responsável por auditar o rascunho em relação às 17 perguntas respondidas pelo usuário para identificar pontos de incoerência, possíveis invenções de dados fictícios ou vazamento de dados de privacidade civil.",
    category: "qa",
    placeholders: [
      { name: "documentMarkdown", description: "Todo o documento técnico markdown (inclusive o fluxograma Mermaid) compilado sob análise." },
      { name: "inputs", description: "As respostas fornecidas originalmente no formulário para validação direta de conformidade." }
    ],
    defaultTemplate: `Você é um revisor adversarial de qualidade de documentos de gestão pública.
Sua tarefa é revisar o POPI gerado para encontrar erros, invenções, incoerências, omissões de campos ou riscos de exposição de dados.

Dados de entrada:
{{inputs}}

Documento POPI Completo:
{{documentMarkdown}}

Por favor, faça um diagnóstico crítico detalhado e estruture a resposta no seguinte JSON:`
  },
  {
    id: "intelligence-extract-popi",
    name: "POP Intelligence — Extração de Entidades e Relações",
    description: "Extrai processos, atividades, setores, cargos, sistemas, documentos, normas, dados, riscos, controles, indicadores e entradas/saídas de um POPI individual para alimentar o Grafo de Conhecimento.",
    category: "intelligence",
    placeholders: [
      { name: "popi_context", description: "Contexto consolidado do POPI (metadados, 17 perguntas e documento gerado)." }
    ],
    defaultTemplate: buildExtractPopiPrompt("{{popi_context}}")
  },
  {
    id: "intelligence-resolve-and-link",
    name: "POP Intelligence — Equivalências e Relações Transversais",
    description: "Unifica entidades equivalentes entre procedimentos distintos e identifica dependências, fluxos compartilhados, redundâncias, contradições e oportunidades sistêmicas.",
    category: "intelligence",
    placeholders: [
      { name: "catalog_and_digests", description: "Catálogo estruturado de entidades e resumos compactos dos procedimentos candidatos." }
    ],
    defaultTemplate: `Você é um especialista sênior em arquitetura organizacional e inteligência sistêmica de processos públicos.

Abaixo estão os resumos estruturados e o catálogo de entidades extraídas de múltiplos Procedimentos Operacionais Padrão (POPIs) da organização.

CATÁLOGO E RESUMOS DOS PROCEDIMENTOS ANALISADOS:
{{catalog_and_digests}}

REGRAS OBRIGATÓRIAS:
1. Em 'entity_resolutions', agrupe chaves ('member_keys') da mesma categoria que representem a mesma entidade institucional com grafias diferentes (ex.: Setor Financeiro vs Departamento Financeiro), sinalizando 'needs_human_review: true' quando houver ambiguidade.
2. Em 'cross_relations', identifique conexões semânticas entre procedimentos ou entidades transversais (DEPENDE_DE, ANTECEDE, COMPARTILHA_DADOS_COM, IMPACTA, POSSIVEL_REDUNDANCIA, POSSIVEL_CONTRADICAO, etc.), diferenciando 'documented' de 'inferred' e citando evidências reais ('popi_id', 'snippet').
3. Em 'diagnostics', registre oportunidades transversais reais de integração, padronização, automação ou controle, apontando limitações documentais quando existirem.
4. Retorne estritamente o JSON definido pelo schema.`
  },
  {
    id: "da-semantic-enrichment",
    name: "Data Architecture — Enriquecimento Semântico",
    description:
      "Sugere descrições, domínios, sensibilidade, glossário e equivalências a partir de um digest sanitizado (somente IDs/paths/tipos — nunca valores, PII ou segredos).",
    category: "data_architecture",
    placeholders: [
      {
        name: "architecture_digest",
        description:
          "JSON sanitizado com entidades/campos (ids, paths, tipos observados/declarados) sem valores de negócio.",
      },
    ],
    defaultTemplate: `Você é um arquiteto de dados. Receberá um DIGEST SANITIZADO da arquitetura (apenas IDs, paths e tipos — SEM valores, PII ou segredos).

DIGEST:
{{architecture_digest}}

TAREFA:
1. Sugerir nomes amigáveis e descrições funcionais curtas para campos sem documentação.
2. Sugerir domínio de negócio e sensitivity_hint quando o nome do campo indicar (public|internal|personal_pii|restricted_secret).
3. Sugerir termos de glossário relevantes.
4. Avaliar synonym_candidates e propor equivalências POTENTIAL_SEMANTIC_EQUIVALENT ou POTENTIAL_DUPLICATE.

REGRAS OBRIGATÓRIAS:
- NÃO invente field_id que não esteja no digest.
- NÃO peça, invente ou repita valores de documentos.
- NÃO inclua e-mails, tokens, chaves ou conteúdo de negócio.
- Responda APENAS JSON válido com as chaves: field_suggestions, glossary_suggestions, equivalence_suggestions.
- Cada item em field_suggestions: field_id, friendly_name?, functional_description?, business_domain?, sensitivity_hint?, confidence (0-1).
- glossary_suggestions: term, definition, aliases?, confidence.
- equivalence_suggestions: left_field_id, right_field_id, relation, rationale, confidence.`,
  },
];
