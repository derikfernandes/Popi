import type { POPI, POPIInput, POPIDocument } from "../types";
import type { PopiIndexStatus, PopiIntelligenceDoc } from "../types/intelligence";
import { shortDeterministicHash } from "./entityNormalization";

/**
 * Calcula um hash determinístico do conteúdo funcional de um POPI
 * (metadados organizacionais + 17 respostas + documento Markdown final)
 * para rastrear versionamento das análises de IA.
 */
export function computePopiContentHash(
  popi: Pick<
    POPI,
    | "id"
    | "title"
    | "secretaria_id"
    | "secretaria_name"
    | "department"
    | "division"
    | "routine_category"
    | "improvement_categories"
  >,
  input?: POPIInput | null,
  document?: POPIDocument | null
): string {
  const payload = JSON.stringify({
    id: popi.id,
    title: popi.title || "",
    secretaria_id: popi.secretaria_id || "",
    secretaria_name: popi.secretaria_name || "",
    department: popi.department || "",
    division: popi.division || "",
    routine_category: popi.routine_category || "",
    improvement_categories: [...(popi.improvement_categories || [])].sort(),
    input: input
      ? {
          role_or_position: input.role_or_position || "",
          routine_name: input.routine_name || "",
          routine_goal: input.routine_goal || "",
          routine_type: input.routine_type || "",
          routine_type_detail: input.routine_type_detail || "",
          start_trigger: input.start_trigger || "",
          frequency: input.frequency || "",
          frequency_detail: input.frequency_detail || "",
          participants: input.participants || [],
          participants_free: input.participants_free || "",
          norma_orientadora: input.norma_orientadora || "",
          passo_a_passo: input.passo_a_passo || [],
          passo_a_passo_free: input.passo_a_passo_free || "",
          sistemas_documentos_utilizados: input.sistemas_documentos_utilizados || "",
          informacoes_indispensaveis: input.informacoes_indispensaveis || "",
          tempo_medio: input.tempo_medio || "",
          gargalos_dificuldades: input.gargalos_dificuldades || "",
          melhorias_automacoes_sugeridas: input.melhorias_automacoes_sugeridas || "",
          metas_indicadores: input.metas_indicadores || [],
          metas_indicadores_free: input.metas_indicadores_free || "",
          comprovantes_gerados_armazenamento: input.comprovantes_gerados_armazenamento || "",
        }
      : null,
    final_markdown: document?.final_markdown || document?.pop_markdown || "",
  });

  return `v1_${shortDeterministicHash(payload)}_${payload.length.toString(36)}`;
}

/**
 * Avalia se um POPI está elegível para indexação no POP Intelligence e se a análise
 * existente está atualizada ou desatualizada frente às edições posteriores do POPI.
 */
export function evaluatePopiIndexStatus(
  popi: POPI,
  extraction: PopiIntelligenceDoc | undefined,
  loadedInput?: POPIInput | null,
  loadedDocument?: POPIDocument | null
): PopiIndexStatus {
  if (popi.status === "arquivado") {
    return {
      popi,
      eligible: false,
      eligibilityReason: "Procedimento arquivado",
      state: extraction ? "up_to_date" : "not_analyzed",
      analyzedAt: extraction?.analyzed_at || null,
      entitiesCount: extraction?.entities.length || 0,
      relationsCount: extraction?.relations.length || 0,
    };
  }

  if (!extraction) {
    return {
      popi,
      eligible: true,
      eligibilityReason: null,
      state: "not_analyzed",
      analyzedAt: null,
      entitiesCount: 0,
      relationsCount: 0,
    };
  }

  let isOutdated = false;
  if (loadedInput || loadedDocument) {
    const currentHash = computePopiContentHash(popi, loadedInput, loadedDocument);
    if (extraction.source_hash && extraction.source_hash !== currentHash) {
      // Só usa a comparação por hash quando os mesmos insumos já estão hidratados em memória
      const popiTime = Date.parse(popi.updated_at || "");
      const analyzedPopiTime = Date.parse(extraction.popi_updated_at || "");
      if (Number.isFinite(popiTime) && Number.isFinite(analyzedPopiTime)) {
        isOutdated = popiTime > analyzedPopiTime + 1000;
      } else {
        isOutdated = true;
      }
    }
  } else {
    const popiTime = Date.parse(popi.updated_at || "");
    const analyzedPopiTime = Date.parse(extraction.popi_updated_at || extraction.analyzed_at || "");
    if (Number.isFinite(popiTime) && Number.isFinite(analyzedPopiTime)) {
      isOutdated = popiTime > analyzedPopiTime + 1000;
    }
  }

  return {
    popi,
    eligible: true,
    eligibilityReason: null,
    state: isOutdated ? "outdated" : "up_to_date",
    analyzedAt: extraction.analyzed_at,
    entitiesCount: extraction.entities.length,
    relationsCount: extraction.relations.length,
  };
}
