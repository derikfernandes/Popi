# Arquitetura de dados — POPi — Procedimento Operacional Padrão Inteligente

Gerado em 2026-12-05T13:15:36.009Z · commit 3bb9d0a4fd92 · banco não observado (só código).

10 coleções, 5 subcoleções, 374 campos, 48 relações, 4 diagnósticos em aberto.

> Antes de criar coleções/campos: consulte este catálogo, reutilize nomes existentes (snake_case), atualize interfaces em `src/types*.ts`, `firestore.rules` e rode `npm run da:scan-code`.

## Coleções

### `kg_cross_relations`
- Domínio: inteligencia · Evidência: confirmed · Tipo TS: KgCrossRelationDoc
- Operações no código: query, set · Regras: sim · Banco: não observada
- Campos: `analyzed_at`, `confidence`, `confidence_level`, `description`, `evidences`, `id`, `justification`, `origin_kind`, `relation_type`, `scope_key`, `secretaria_ids`, `source_canonical_key`, `source_name`, `source_popi_ids`, `source_type`, `target_canonical_key`, `target_name`, `target_type`

### `kg_diagnostics`
- Domínio: inteligencia · Evidência: confirmed · Tipo TS: KgDiagnosticDoc
- Operações no código: query, set · Regras: sim · Banco: não observada
- Campos: `analyzed_at`, `category`, `confidence`, `confidence_level`, `description`, `evidences`, `id`, `justification`, `limitations_note`, `probable_impacts`, `recommendations`, `related_entity_keys`, `scope_key`, `secretaria_ids`, `source_popi_ids`, `title`

### `kg_entity_resolutions`
- Domínio: inteligencia · Evidência: confirmed · Tipo TS: KgEntityResolutionDoc
- Operações no código: query, set · Regras: sim · Banco: não observada
- Campos: `aliases`, `analyzed_at`, `canonical_key`, `canonical_name`, `confidence`, `entity_type`, `id`, `justification`, `member_normalized_keys`, `needs_human_review`, `scope_key`, `secretaria_ids`, `source_popi_ids`

### `kg_runs`
- Domínio: inteligencia · Evidência: confirmed · Tipo TS: KgRunDoc
- Operações no código: query, set · Regras: sim · Banco: não observada
- Campos: `entities_count`, `error_message`, `finished_at`, `id`, `popi_ids`, `relations_count`, `run_type`, `scope_key`, `secretaria_ids`, `started_at`, `status`, `triggered_by`, `triggered_by_name`

### `kg_validations`
- Domínio: inteligencia · Evidência: confirmed · Tipo TS: KgValidationDoc
- Operações no código: query, set, delete · Regras: sim · Banco: não observada
- Campos: `id`, `note`, `scope_key`, `secretaria_ids`, `source_popi_ids`, `status`, `target_id`, `target_kind`, `validated_at`, `validated_by`, `validated_by_name`

### `popi_intelligence`
- Domínio: inteligencia · Evidência: confirmed · Tipo TS: PopiIntelligenceDoc
- Operações no código: delete, query, set · Regras: sim · Banco: não observada
- Campos: `analyzed_at`, `analyzed_by`, `department`, `division`, `embedding`, `entities`, `improvement_signals`, `model_used`, `popi_id`, `popi_status`, `popi_title`, `popi_updated_at`, `popi_version_count`, `relations`, `report_number`, `secretaria_id`, `secretaria_name`, `source_hash`, `summary_digest`

### `popis`
- Domínio: mapeamento · Evidência: confirmed · Tipo TS: POPI
- Operações no código: set, query, delete, read · Regras: sim · Banco: não observada
- Campos: `approved_at`, `archived_at`, `created_at`, `created_by`, `created_by_email`, `created_by_name`, `department`, `division`, `id`, `improvement_categories`, `report_number`, `routine_category`, `secretaria_id`, `secretaria_name`, `sequential_number`, `status`, `title`, `updated_at`, `updated_by`, `year`

### `popis/{id}/classifications`
- Domínio: mapeamento · Evidência: confirmed · Tipo TS: POPIClassification, PopiIntelligenceDoc · Docs fixos: current, kg_extraction
- Operações no código: query, delete, set, read · Regras: sim · Banco: não observada
- Campos: `analyzed_at`, `analyzed_by`, `classification_gaps`, `confidence_level`, `created_at`, `department`, `division`, `embedding`, `entities`, `id`, `improvement_categories`, `improvement_signals`, `model_used`, `popi_id`, `popi_status`, `popi_title`, `popi_updated_at`, `popi_version_count`, `relations`, `report_number`, `routine_category`, `routine_category_justification`, `secretaria_id`, `secretaria_name`, `source_hash`, `summary_digest`, `updated_at`

### `popis/{id}/documents`
- Domínio: mapeamento · Evidência: confirmed · Tipo TS: POPIDocument · Docs fixos: current
- Operações no código: query, delete, set, read · Regras: sim · Banco: não observada
- Campos: `final_markdown`, `flowchart_mermaid`, `flowchart_tobe_flow_mermaid`, `flowchart_tobe_system_mermaid`, `intelligent_report_markdown`, `last_generated_at`, `last_manual_edit_at`, `pop_markdown`

### `popis/{id}/inputs`
- Domínio: mapeamento · Evidência: confirmed · Tipo TS: POPIInput · Docs fixos: current
- Operações no código: query, delete, set, read · Regras: sim · Banco: não observada
- Campos: `additional_notes`, `comprovantes_gerados_armazenamento`, `frequency`, `frequency_detail`, `gargalos_dificuldades`, `informacoes_indispensaveis`, `melhorias_automacoes_sugeridas`, `metas_indicadores`, `metas_indicadores_free`, `norma_orientadora`, `participants`, `participants_free`, `passo_a_passo`, `passo_a_passo_free`, `role_or_position`, `routine_goal`, `routine_name`, `routine_type`, `routine_type_detail`, `sistemas_documentos_utilizados`, `start_trigger`, `tempo_medio`

### `popis/{id}/versions`
- Domínio: mapeamento · Evidência: confirmed · Tipo TS: POPIVersion
- Operações no código: query, delete, set · Regras: sim · Banco: não observada
- Campos: `change_type`, `changed_by`, `changed_fields`, `created_at`, `id`, `note`, `pop_id`, `popi_id`, `snapshot`, `status_at_change`, `version_number`

### `secretarias`
- Domínio: organizacao · Evidência: confirmed · Tipo TS: Secretaria
- Operações no código: set, query · Regras: sim · Banco: não observada
- Campos: `acronym`, `active`, `created_at`, `id`, `name`, `official_name`, `updated_at`

### `settings`
- Domínio: acesso · Evidência: confirmed · Tipo TS: — · Docs fixos: bootstrap, prompts
- Operações no código: read, set · Regras: sim · Banco: não observada
- Campos: `initialized_at`, `initialized_by`, `updated_at`

### `users`
- Domínio: acesso · Evidência: confirmed · Tipo TS: UserProfile
- Operações no código: read, update, set, query · Regras: sim · Banco: não observada
- Campos: `active`, `created_at`, `display_name`, `email`, `photo_url`, `role`, `secretaria_ids`, `uid`, `updated_at`

### `users/{id}/prompts`
- Domínio: acesso · Evidência: confirmed · Tipo TS: — · Docs fixos: current
- Operações no código: read · Regras: sim · Banco: não observada

## Relações
- popi_intelligence → popis (denormalizes via `popi_title`, inferred)
- popi_intelligence → secretarias (denormalizes via `secretaria_name`, inferred)
- popis → secretarias (denormalizes via `secretaria_name`, validated)
- popis → users (denormalizes via `created_by_email`, validated)
- popis → users (denormalizes via `created_by_name`, validated)
- popis/*/classifications → popis (denormalizes via `popi_title`, inferred)
- popis/*/classifications → secretarias (denormalizes via `secretaria_name`, inferred)
- kg_cross_relations → popis (references via `evidences[].popi_id`, inferred)
- kg_cross_relations → popis (references via `source_popi_ids`, inferred)
- kg_cross_relations → secretarias (references via `evidences[].secretaria_id`, inferred)
- kg_cross_relations → secretarias (references via `secretaria_ids`, inferred)
- kg_diagnostics → popis (references via `evidences[].popi_id`, inferred)
- kg_diagnostics → popis (references via `source_popi_ids`, inferred)
- kg_diagnostics → secretarias (references via `evidences[].secretaria_id`, inferred)
- kg_diagnostics → secretarias (references via `secretaria_ids`, inferred)
- kg_entity_resolutions → popis (references via `source_popi_ids`, inferred)
- kg_entity_resolutions → secretarias (references via `secretaria_ids`, inferred)
- kg_runs → popis (references via `popi_ids`, inferred)
- kg_runs → secretarias (references via `secretaria_ids`, inferred)
- kg_runs → users (references via `triggered_by`, inferred)
- kg_validations → popis (references via `source_popi_ids`, inferred)
- kg_validations → secretarias (references via `secretaria_ids`, inferred)
- kg_validations → users (references via `validated_by`, inferred)
- popi_intelligence → popis (references via `entities[].evidences[].popi_id`, inferred)
- popi_intelligence → popis (references via `popi_id`, inferred)
- popi_intelligence → popis (references via `relations[].evidences[].popi_id`, inferred)
- popi_intelligence → secretarias (references via `entities[].evidences[].secretaria_id`, inferred)
- popi_intelligence → secretarias (references via `relations[].evidences[].secretaria_id`, inferred)
- popi_intelligence → secretarias (references via `secretaria_id`, confirmed)
- popis → secretarias (references via `secretaria_id`, confirmed)
- popis → users (references via `created_by`, inferred)
- popis → users (references via `updated_by`, inferred)
- popis/*/classifications → popis (references via `entities[].evidences[].popi_id`, inferred)
- popis/*/classifications → popis (references via `popi_id`, inferred)
- popis/*/classifications → popis (references via `relations[].evidences[].popi_id`, inferred)
- popis/*/classifications → secretarias (references via `entities[].evidences[].secretaria_id`, inferred)
- popis/*/classifications → secretarias (references via `relations[].evidences[].secretaria_id`, inferred)
- popis/*/classifications → secretarias (references via `secretaria_id`, inferred)
- popis/*/versions → popis (references via `popi_id`, inferred)
- popis/*/versions → popis (references via `snapshot.classification.popi_id`, inferred)
- popis/*/versions → secretarias (references via `snapshot.popi.secretaria_id`, inferred)
- settings → users (references via `initialized_by`, inferred)
- users → secretarias (references via `secretaria_ids`, inferred)

## Diagnósticos em aberto
- [medium] popis/*/versions.pop_id: aponta para coleção desconhecida — Documentar o destino (ex.: id externo) ou criar/renomear a coleção.
- [low] kg_validations.target_id: aponta para coleção desconhecida — Documentar o destino (ex.: id externo) ou criar/renomear a coleção.
- [low] popis/*/versions.pop_id: está no blueprint, não na interface — Alinhar o blueprint com a interface (ou remover o campo obsoleto do blueprint).
- [info] 374 de 374 campos sem descrição — Começar pelos campos das coleções principais (popis, users, secretarias).
