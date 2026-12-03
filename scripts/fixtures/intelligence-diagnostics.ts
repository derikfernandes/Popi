import type { POPI } from "../../src/types";
import type {
  EvidenceItem,
  ExtractedPopiEntity,
  ExtractedPopiRelation,
  KgCrossRelationDoc,
  KnowledgeEntityType,
  KnowledgeRelationType,
  PopiIntelligenceDoc,
} from "../../src/types/intelligence";
import { buildNormalizedEntityKey } from "../../src/utils/entityNormalization";
import { computePopiContentHash } from "../../src/utils/contentHash";

export const FIXTURE_NOW = "2026-11-01T10:00:00.000Z";

export const FIXTURE_ORG_ID = "org-fixture-test";

function makePopi(id: string, title: string, secId: string, secName: string, department: string, n: number): POPI {
  return {
    id,
    report_number: `${secName} - Nº ${String(n).padStart(3, "0")} - 2026`,
    sequential_number: n,
    year: 2026,
    secretaria_id: secId,
    secretaria_name: secName,
    organizacao_id: FIXTURE_ORG_ID,
    department,
    division: "",
    title,
    status: "aprovado",
    routine_category: "Atendimento",
    improvement_categories: [],
    created_by: "uid-admin",
    updated_by: "uid-admin",
    created_at: "2026-10-01T10:00:00.000Z",
    updated_at: "2026-10-05T10:00:00.000Z",
    approved_at: null,
    archived_at: null,
  } as POPI;
}

function evidence(popi: POPI, field: string, snippet: string): EvidenceItem {
  return {
    popi_id: popi.id,
    popi_report_number: popi.report_number,
    popi_title: popi.title,
    secretaria_id: popi.secretaria_id,
    secretaria_name: popi.secretaria_name,
    source_field: field,
    snippet,
  };
}

function entity(popi: POPI, type: KnowledgeEntityType, name: string, snippet: string): ExtractedPopiEntity {
  return {
    local_id: `e_${name}`.slice(0, 30),
    normalized_key: buildNormalizedEntityKey(type, name),
    name,
    entity_type: type,
    description: `${name} no procedimento.`,
    confidence: 0.9,
    evidences: [evidence(popi, "Q11 - Sistemas", snippet)],
  };
}

function relation(
  popi: POPI,
  sourceKey: string,
  targetKey: string,
  type: KnowledgeRelationType,
  origin: "documented" | "inferred",
  snippet: string
): ExtractedPopiRelation {
  return {
    local_id: `r_${type}_${targetKey}`.slice(0, 40),
    source_key: sourceKey,
    target_key: targetKey,
    relation_type: type,
    origin_kind: origin,
    description: `${type} ${targetKey}`,
    justification: "Justificativa de teste.",
    confidence: 0.85,
    evidences: [evidence(popi, "Q10 - Passo a passo", snippet)],
  };
}

function makeExtraction(
  popi: POPI,
  digest: string,
  entities: ExtractedPopiEntity[],
  relations: ExtractedPopiRelation[],
  signals: PopiIntelligenceDoc["improvement_signals"] = []
): PopiIntelligenceDoc {
  return {
    popi_id: popi.id,
    secretaria_id: popi.secretaria_id,
    secretaria_name: popi.secretaria_name,
    department: popi.department,
    division: "",
    report_number: popi.report_number,
    popi_title: popi.title,
    popi_status: "aprovado",
    source_hash: computePopiContentHash(popi),
    popi_updated_at: popi.updated_at,
    popi_version_count: 1,
    analyzed_at: FIXTURE_NOW,
    analyzed_by: "uid-admin",
    model_used: "teste",
    summary_digest: digest,
    entities,
    relations,
    improvement_signals: signals,
  };
}

export function buildDiagnosticsFixture() {
  const p1 = makePopi("p1", "Agendamento de Consultas", "sec-saude", "Saúde", "Agendamento", 1);
  const p2 = makePopi("p2", "Regulação de Vagas", "sec-saude", "Saúde", "Regulação", 2);
  const p3 = makePopi("p3", "Autorização de Procedimentos", "sec-saude", "Saúde", "Auditoria", 3);
  const p4 = makePopi("p4", "Liquidação de Convênios", "sec-gestao", "Gestão e Finanças", "Contabilidade", 4);
  const popis = [p1, p2, p3, p4];
  const proc = (p: POPI) => buildNormalizedEntityKey("procedimento", p.title, p.id);

  const sei = (p: POPI) => entity(p, "sistema", "SEI", `Tramitação do processo no SEI (${p.id}).`);
  const coord = (p: POPI) =>
    entity(p, "cargo", "Coordenador de Regulação", `Coordenador de Regulação aprova a etapa (${p.id}).`);
  const seiKey = buildNormalizedEntityKey("sistema", "SEI");
  const coordKey = buildNormalizedEntityKey("cargo", "Coordenador de Regulação");
  const riskKey = buildNormalizedEntityKey("risco", "Perda de prazo por fila manual");
  const risk2Key = buildNormalizedEntityKey("risco", "Divergência cadastral");
  const ctrlKey = buildNormalizedEntityKey("controle", "Dupla conferência do cadastro");

  const extractions: Record<string, PopiIntelligenceDoc> = {
    p1: makeExtraction(
      p1,
      "Marcação de consultas especializadas no SEI.",
      [
        sei(p1),
        coord(p1),
        entity(p1, "risco", "Perda de prazo por fila manual", "A fila manual causa perda de prazo."),
      ],
      [
        relation(p1, proc(p1), seiKey, "UTILIZA", "documented", "Usa o SEI."),
        relation(p1, coordKey, proc(p1), "EXECUTA", "documented", "Coordenador executa a etapa."),
        relation(p1, proc(p1), riskKey, "POSSUI_RISCO", "inferred", "Fila manual."),
      ],
      [
        {
          id: "sig1",
          title: "Automatizar a exportação de listas",
          category: "Automação",
          description: "Eliminar exportação manual de planilhas.",
          snippet: "Exportação manual semanal de planilha.",
        },
      ]
    ),
    p2: makeExtraction(
      p2,
      "Regulação de vagas e exames.",
      [
        sei(p2),
        coord(p2),
        entity(p2, "risco", "Perda de prazo por fila manual", "Fila manual de regulação gera atraso."),
        entity(p2, "legislacao", "Lei Federal 8080/1990", "Lei 8080/1990."),
      ],
      [
        relation(p2, proc(p2), seiKey, "UTILIZA", "documented", "Usa o SEI."),
        relation(p2, coordKey, proc(p2), "EXECUTA", "documented", "Coordenador executa."),
        relation(p2, proc(p2), riskKey, "POSSUI_RISCO", "inferred", "Fila manual."),
      ]
    ),
    p3: makeExtraction(
      p3,
      "Autorização de procedimentos de alta complexidade.",
      [
        sei(p3),
        coord(p3),
        entity(p3, "risco", "Divergência cadastral", "Cadastros divergentes entre sistemas."),
        entity(p3, "controle", "Dupla conferência do cadastro", "Dupla conferência antes da autorização."),
      ],
      [
        relation(p3, proc(p3), seiKey, "UTILIZA", "documented", "Usa o SEI."),
        relation(p3, coordKey, proc(p3), "EXECUTA", "documented", "Coordenador executa."),
        relation(p3, proc(p3), risk2Key, "POSSUI_RISCO", "inferred", "Cadastro divergente."),
        relation(p3, ctrlKey, risk2Key, "MITIGA_RISCO", "documented", "Dupla conferência."),
      ]
    ),
    p4: makeExtraction(
      p4,
      "Liquidação financeira de convênios.",
      [sei(p4)],
      [relation(p4, proc(p4), seiKey, "UTILIZA", "documented", "Usa o SEI.")]
    ),
  };

  const redundancy: KgCrossRelationDoc = {
    id: "xrel_redundancia",
    source_canonical_key: proc(p1),
    source_name: p1.title,
    source_type: "procedimento",
    target_canonical_key: proc(p3),
    target_name: p3.title,
    target_type: "procedimento",
    relation_type: "POSSIVEL_REDUNDANCIA",
    origin_kind: "inferred",
    description: "Ambos conferem o cadastro do paciente.",
    justification: "Etapas de conferência de cadastro semelhantes.",
    source_popi_ids: ["p1", "p3"],
    secretaria_ids: ["sec-saude"],
    scope_key: "sec-saude",
    evidences: [evidence(p1, "Q10", "Confere cadastro do paciente."), evidence(p3, "Q10", "Confere cadastro do paciente antes de autorizar.")],
    confidence: 0.8,
    confidence_level: "alto",
    analyzed_at: FIXTURE_NOW,
  };

  return { popis, p1, p2, p3, p4, extractions, redundancy, seiKey, coordKey, riskKey, risk2Key, proc };
}

