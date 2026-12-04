# DATA_ARCHITECTURE_SUMMARY — POPi — Procedimento Operativo Padrão Inteligente

> Contexto técnico compacto para agentes. Não substitui código-fonte nem inspeção do banco.

Atualizado: 2026-12-03T20:44:38.632Z

## Inventário

- Coleções/subcoleções: 15
- Campos: 959
- Relacionamentos: 361
- Dependências: 3066
- Issues abertas: 1144

## Coleções (paths)

- `{id}` — 0 campos — evidência confirmed_code
- `kg_cross_relations` — 0 campos — evidência confirmed_code
- `kg_diagnostics` — 0 campos — evidência confirmed_code
- `kg_entity_resolutions` — 0 campos — evidência confirmed_code
- `kg_runs` — 0 campos — evidência confirmed_code
- `kg_validations` — 0 campos — evidência confirmed_code
- `popi_intelligence` — 0 campos — evidência confirmed_code
- `popis` — 0 campos — evidência confirmed_code
- `popis/{docId}/{id}` — 0 campos — evidência confirmed_code
- `popis/{docId}/current` — 0 campos — evidência confirmed_code
- `popis/{docId}/versions` — 0 campos — evidência confirmed_code
- `secretarias` — 0 campos — evidência confirmed_code
- `settings` — 0 campos — evidência confirmed_code
- `users` — 0 campos — evidência confirmed_code
- `users/{docId}/current` — 0 campos — evidência confirmed_code

## Regras para agentes

1. Consultar este resumo e o catálogo `da_*` antes de criar coleções/campos.
2. Verificar equivalência e padrões de nomenclatura.
3. Analisar dependências/impacto.
4. Justificar necessidade; atualizar schemas, rules e documentação.
5. Nunca persistir valores de negócio, PII ou secrets em metadados/prompts.
6. Documentação nunca substitui o código nem a verificação do Firestore.

## Issues prioritárias

- [high] Sem chave de isolamento: {id}
- [high] Sem chave de isolamento: kg_cross_relations
- [high] Sem chave de isolamento: kg_diagnostics
- [high] Sem chave de isolamento: kg_entity_resolutions
- [high] Sem chave de isolamento: kg_runs
- [high] Sem chave de isolamento: kg_validations
- [high] Sem chave de isolamento: popi_intelligence
- [high] Sem chave de isolamento: popis
- [high] Sem chave de isolamento: users
- [high] Sem chave de isolamento: popis/{docId}/current
- [high] Sem chave de isolamento: popis/{docId}/{id}
- [high] Sem chave de isolamento: popis/{docId}/versions
- [high] Sem chave de isolamento: users/{docId}/current
- [high] Campo potencialmente sensível: secretarias
- [high] Campo potencialmente sensível: secretarias[]._ref
- [high] Campo potencialmente sensível: diagnostics[].evidences[].secretaria_id
- [high] Campo potencialmente sensível: diagnostics[].evidences[].secretaria_name
- [high] Campo potencialmente sensível: diagnostics[].secretaria_ids
- [high] Campo potencialmente sensível: edges[].evidences[].secretaria_id
- [high] Campo potencialmente sensível: edges[].evidences[].secretaria_name
- [high] Campo potencialmente sensível: edges[].related_popis[].secretaria_id
- [high] Campo potencialmente sensível: edges[].related_popis[].secretaria_name
- [high] Campo potencialmente sensível: edges[].secretaria_ids
- [high] Campo potencialmente sensível: edges[].target
- [high] Campo potencialmente sensível: edges[].target_name
