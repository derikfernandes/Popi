---
name: data-architecture-guardian
description: Use esta skill ao criar ou alterar coleções, campos, relacionamentos, firestore.rules, tipos TypeScript ou APIs que afetem a arquitetura de dados do POPi.
triggers:
  - arquitetura de dados
  - data architecture
  - nova coleção Firestore
  - novo campo
  - alterar firestore.rules
  - catalogar metadados
  - da_entities
  - impacto de schema
inputs:
  - generated/data-architecture-code-manifest.json
  - docs/DATA_ARCHITECTURE_SUMMARY.md
  - firestore.rules
  - src/types.ts
  - src/modules/data-architecture/configs/popi/popiArchitectureConfig.ts
outputs:
  - decisão justificada (criar / reutilizar / rejeitar)
  - lista de impactos
  - atualizações de schema/rules/docs
  - verificações de consistência executadas
runtime_tools: []
---

# Skill — Data Architecture Guardian

## 1. Objetivo

Garantir que mudanças estruturais no POPi preservem o catálogo vivo de metadados, a segurança (read-only no negócio) e a governança SSVC.

## 2. Checklist obrigatório (8 passos)

1. Consultar catálogo / manifesto / `DATA_ARCHITECTURE_SUMMARY.md`.
2. Verificar se já existe estrutura equivalente.
3. Analisar padrões de nomenclatura.
4. Identificar dependências e impactos (UI → serviço → API → Firestore → rules).
5. Justificar a necessidade.
6. Atualizar schemas e validações.
7. Atualizar documentação da arquitetura (`npm run da:scan-code`, `npm run da:export-context` quando aplicável).
8. Executar verificações (`npm run test:da-diagnostics`, typecheck).

## 3. Postura

- Preferir reutilizar entidades existentes a criar paralelas.
- Tratar subcoleção como entidade de 1ª classe (nunca confundir com objeto aninhado).
- Registrar como **não verificado** o que não puder ser comprovado em código ou banco.
- Nunca copiar valores de documentos, PII ou secrets para `da_*` ou prompts.

## 4. Fora de escopo

- Alterar dados de negócio (POPIs, usuários, inteligência) como efeito colateral.
- “Corrigir” desnormalizações intencionais sem curadoria humana.

## 5. Saída esperada

```text
Decisão: criar | reutilizar | rejeitar
Justificativa: ...
Impactos: ...
Artefatos atualizados: ...
Testes: ...
Limitações / não verificados: ...
```
