import type { CatalogoPorTipo } from "../types/catalogo";
import type { RelacaoCatalogo } from "../types/relacao";
import type { POPI } from "../types";
import {
  MAX_DIAGNOSTIC_SECRETARIAS,
  getPerspectivesForCategory,
} from "../constants/intelligencePerspectives";
import type {
  AssembledKnowledgeGraph,
  DiagnosticCategory,
  DiagnosticContext,
  DiagnosticContextEvidence,
  DiagnosticContextNode,
  DiagnosticContextPopi,
  DiagnosticSeverity,
  DiagnosticSignal,
  DiagnosticView,
  EvidenceItem,
  GraphEdge,
  GraphNode,
  HumanValidationStatus,
  KgCrossRelationDoc,
  KgDiagnosticDoc,
  KgValidationDoc,
  KnowledgeEntityType,
  PopiIntelligenceDoc,
  RelationOriginKind,
} from "../types/intelligence";
import { normalizePlainText } from "./entityNormalization";
import { effectiveOrganizacaoId } from "./orgIsolation";
import { assembleKnowledgeGraph } from "./knowledgeGraph";

const MAX_SIGNALS_TOTAL = 40;
const MAX_SIGNALS_PER_CATEGORY = 6;
const MAX_EVIDENCE_PER_SIGNAL = 5;
const SNIPPET_MAX = 240;
const SHARED_ENTITY_TYPES: readonly KnowledgeEntityType[] = [
  "sistema",
  "documento",
  "legislacao",
  "dado",
];

interface RawSignal {
  category: DiagnosticCategory;
  kind: string;
  summary: string;
  basis: RelationOriginKind;
  nodes: GraphNode[];
  popiIds: string[];
  evidences: EvidenceItem[];
  score: number;
}

export interface BuildDiagnosticContextParams {
  graph: AssembledKnowledgeGraph;
  extractions: Record<string, PopiIntelligenceDoc>;
  visiblePopis: POPI[];
  /** Quando informado, o diagnóstico se concentra neste procedimento (THIS_POPI). */
  focusPopiId?: string | null;
}

function truncate(text: string, max: number): string {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function joinBasis(parts: RelationOriginKind[]): RelationOriginKind {
  return parts.length > 0 && parts.every((p) => p === "documented") ? "documented" : "inferred";
}

function quoteNames(nodes: GraphNode[], limit = 4): string {
  return nodes
    .slice(0, limit)
    .map((n) => `"${n.name}"`)
    .join(", ");
}

/**
 * Calcula, de forma determinística e somente sobre o grafo visível ao usuário, os indícios
 * estruturais que alimentam o diagnóstico organizacional. A IA só pode citar elementos
 * (procedimentos, entidades e evidências) presentes neste contexto fechado.
 */
export function buildDiagnosticContext(params: BuildDiagnosticContextParams): DiagnosticContext {
  const { graph, extractions, visiblePopis } = params;
  const focusPopiId = params.focusPopiId || null;

  const visibleMap = new Map<string, POPI>();
  for (const p of visiblePopis) visibleMap.set(p.id, p);

  const analyzedPopiIds = new Set<string>();
  for (const node of graph.nodes) {
    if (node.entity_type === "procedimento" && node.popi_id) analyzedPopiIds.add(node.popi_id);
  }

  const activeEdges = graph.edges.filter((e) => e.validation_status !== "rejected");
  const edgesOf = (nodeId: string): GraphEdge[] =>
    (graph.edgesByNodeId.get(nodeId) || []).filter((e) => e.validation_status !== "rejected");

  const nodesByPopi = new Map<string, GraphNode[]>();
  for (const node of graph.nodes) {
    for (const pid of node.source_popi_ids) {
      const list = nodesByPopi.get(pid) || [];
      list.push(node);
      nodesByPopi.set(pid, list);
    }
  }

  const digestEvidence = (popiId: string): EvidenceItem | null => {
    const popi = visibleMap.get(popiId);
    if (!popi) return null;
    const digest = extractions[popiId]?.summary_digest?.trim();
    return {
      popi_id: popi.id,
      popi_report_number: popi.report_number,
      popi_title: popi.title,
      secretaria_id: popi.secretaria_id,
      secretaria_name: popi.secretaria_name,
      source_field: digest ? "Resumo estruturado do POPI" : "Identificação do POPI",
      snippet: truncate(digest || `${popi.report_number} — ${popi.title}`, SNIPPET_MAX),
    };
  };

  const nodeEvidences = (node: GraphNode, popiIds: Set<string>, limit: number): EvidenceItem[] =>
    node.evidences
      .filter((ev) => popiIds.has(ev.popi_id) && ev.source_field !== "Identificação do POPI")
      .slice(0, limit);

  const raw: RawSignal[] = [];

  // Duplicidade e contradição já apontadas nas relações do grafo
  for (const edge of activeEdges) {
    if (edge.relation_type !== "POSSIVEL_REDUNDANCIA" && edge.relation_type !== "POSSIVEL_CONTRADICAO") {
      continue;
    }
    const isRedundancy = edge.relation_type === "POSSIVEL_REDUNDANCIA";
    const src = graph.nodesById.get(edge.source);
    const tgt = graph.nodesById.get(edge.target);
    if (!src || !tgt) continue;
    raw.push({
      category: isRedundancy ? "duplicidade" : "contradicao",
      kind: isRedundancy ? "relacao_redundancia" : "relacao_contradicao",
      summary: `${isRedundancy ? "Possível redundância" : "Possível contradição"} entre "${src.name}" e "${tgt.name}"${
        edge.justification ? `: ${truncate(edge.justification, 200)}` : "."
      }`,
      basis: edge.origin_kind,
      nodes: [src, tgt],
      popiIds: edge.source_popi_ids,
      evidences: edge.evidences.slice(0, 3),
      score: 2 + edge.confidence + edge.source_popi_ids.length * 0.2,
    });
  }

  // Duplicidade por sobreposição de entidades operacionais entre procedimentos
  {
    const redundantPairs = new Set<string>();
    for (const edge of activeEdges) {
      if (edge.relation_type === "POSSIVEL_REDUNDANCIA") {
        for (const a of edge.source_popi_ids) {
          for (const b of edge.source_popi_ids) if (a < b) redundantPairs.add(`${a}|${b}`);
        }
      }
    }
    const overlap = new Map<string, GraphNode[]>();
    for (const node of graph.nodes) {
      if (
        node.entity_type === "procedimento" ||
        node.entity_type === "setor" ||
        node.entity_type === "legislacao" ||
        node.source_popi_ids.length < 2 ||
        node.source_popi_ids.length > 12
      ) {
        continue;
      }
      const ids = [...node.source_popi_ids].sort();
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const key = `${ids[i]}|${ids[j]}`;
          const list = overlap.get(key) || [];
          list.push(node);
          overlap.set(key, list);
        }
      }
    }
    for (const [pairKey, shared] of overlap.entries()) {
      if (shared.length < 3 || redundantPairs.has(pairKey)) continue;
      const [a, b] = pairKey.split("|");
      const popiA = visibleMap.get(a);
      const popiB = visibleMap.get(b);
      if (!popiA || !popiB) continue;
      const popiSet = new Set([a, b]);
      raw.push({
        category: "duplicidade",
        kind: "sobreposicao_entidades",
        summary: `Os procedimentos "${popiA.title}" e "${popiB.title}" compartilham ${shared.length} elementos operacionais (${quoteNames(shared)}), o que pode indicar trabalho duplicado.`,
        basis: "inferred",
        nodes: shared.slice(0, 5),
        popiIds: [a, b],
        evidences: shared.flatMap((n) => nodeEvidences(n, popiSet, 1)).slice(0, 4),
        score: 1 + shared.length * 0.4,
      });
    }
  }

  // Dependências excessivas
  for (const node of graph.nodes) {
    if (node.entity_type === "setor") continue;
    const edges = edgesOf(node.id);
    if (node.entity_type === "procedimento") {
      const linked = new Set<string>();
      const dependencyEdges: GraphEdge[] = [];
      for (const e of edges) {
        if (e.relation_type !== "DEPENDE_DE" && e.relation_type !== "ANTECEDE") continue;
        const otherId = e.source === node.id ? e.target : e.source;
        const other = graph.nodesById.get(otherId);
        if (other?.entity_type !== "procedimento") continue;
        linked.add(otherId);
        dependencyEdges.push(e);
      }
      if (linked.size >= 3) {
        const others = Array.from(linked)
          .map((id) => graph.nodesById.get(id))
          .filter((n): n is GraphNode => Boolean(n));
        raw.push({
          category: "dependencia_excessiva",
          kind: "procedimento_muito_encadeado",
          summary: `O procedimento "${node.name}" está encadeado (depende de ou antecede) com ${linked.size} outros procedimentos: ${quoteNames(others)}.`,
          basis: joinBasis(dependencyEdges.map((e) => e.origin_kind)),
          nodes: [node, ...others.slice(0, 4)],
          popiIds: Array.from(new Set(dependencyEdges.flatMap((e) => e.source_popi_ids))),
          evidences: dependencyEdges.flatMap((e) => e.evidences.slice(0, 1)).slice(0, 4),
          score: 1 + linked.size * 0.5,
        });
      }
    } else {
      const dependents = new Set<string>();
      const dependencyEdges: GraphEdge[] = [];
      for (const e of edges) {
        if (e.relation_type === "DEPENDE_DE" && e.target === node.id) {
          dependencyEdges.push(e);
          for (const pid of e.source_popi_ids) dependents.add(pid);
        }
      }
      if (dependents.size >= 3) {
        raw.push({
          category: "dependencia_excessiva",
          kind: "ponto_unico_dependencia",
          summary: `${dependents.size} procedimentos dependem de "${node.name}" (${node.entity_type}), formando um ponto único de passagem.`,
          basis: joinBasis(dependencyEdges.map((e) => e.origin_kind)),
          nodes: [node],
          popiIds: Array.from(dependents),
          evidences: dependencyEdges.flatMap((e) => e.evidences.slice(0, 1)).slice(0, 4),
          score: 1 + dependents.size * 0.5,
        });
      }
    }
  }

  // Concentração de responsabilidades
  for (const node of graph.nodes) {
    if (node.entity_type !== "cargo" && node.entity_type !== "responsabilidade" && node.entity_type !== "setor") {
      continue;
    }
    const popiIds = new Set<string>();
    const responsibilityEdges: GraphEdge[] = [];
    for (const e of edgesOf(node.id)) {
      if (e.relation_type !== "EXECUTA" && e.relation_type !== "RESPONSAVEL_POR") continue;
      const isAutomaticOwnerEdge =
        node.entity_type === "setor" &&
        e.relation_type === "RESPONSAVEL_POR" &&
        e.source === node.id &&
        e.evidences.every((ev) => ev.source_field === "Secretaria / Departamento");
      if (isAutomaticOwnerEdge) continue;
      responsibilityEdges.push(e);
      for (const pid of e.source_popi_ids) popiIds.add(pid);
    }
    const threshold = node.entity_type === "setor" ? 4 : 3;
    if (popiIds.size >= threshold) {
      raw.push({
        category: "concentracao_responsabilidade",
        kind: "responsabilidade_concentrada",
        summary: `"${node.name}" (${node.entity_type}) executa ou responde por atribuições em ${popiIds.size} procedimentos.`,
        basis: joinBasis(responsibilityEdges.map((e) => e.origin_kind)),
        nodes: [node],
        popiIds: Array.from(popiIds),
        evidences: responsibilityEdges.flatMap((e) => e.evidences.slice(0, 1)).slice(0, 4),
        score: popiIds.size * 0.6,
      });
    }
  }

  // Riscos: compartilhados e sem controle
  const popiSystems = new Map<string, GraphNode[]>();
  for (const node of graph.nodes) {
    if (node.entity_type === "sistema") {
      for (const pid of node.source_popi_ids) {
        const list = popiSystems.get(pid) || [];
        list.push(node);
        popiSystems.set(pid, list);
      }
    }
  }

  for (const node of graph.nodes) {
    if (node.entity_type === "risco") {
      const edges = edgesOf(node.id);
      const popiSet = new Set(node.source_popi_ids);
      if (node.source_popi_ids.length >= 2) {
        raw.push({
          category: "risco_compartilhado",
          kind: "risco_em_varios_procedimentos",
          summary: `O risco "${node.name}" aparece em ${node.source_popi_ids.length} procedimentos.`,
          basis: joinBasis(edges.map((e) => e.origin_kind)),
          nodes: [node],
          popiIds: node.source_popi_ids,
          evidences: nodeEvidences(node, popiSet, 4),
          score: 1 + node.source_popi_ids.length * 0.6,
        });
      }
      const hasControl = edges.some((e) => {
        if (e.relation_type !== "MITIGA_RISCO" && e.relation_type !== "CONTROLA") return false;
        const other = graph.nodesById.get(e.source === node.id ? e.target : e.source);
        return Boolean(other) && other!.entity_type !== "risco";
      });
      if (!hasControl) {
        raw.push({
          category: "ausencia_controle",
          kind: "risco_sem_controle",
          summary: `O risco "${node.name}" não tem nenhum controle ou mitigação associado nos procedimentos analisados.`,
          basis: "inferred",
          nodes: [node],
          popiIds: node.source_popi_ids,
          evidences: nodeEvidences(node, popiSet, 3),
          score: 1 + node.source_popi_ids.length * 0.5 + (edges.length > 0 ? 0.3 : 0),
        });
      }
    }
  }

  // Gargalos: elementos presentes em vários procedimentos e expostos a riscos
  for (const node of graph.nodes) {
    if (
      node.entity_type === "procedimento" ||
      node.entity_type === "risco" ||
      node.entity_type === "setor" ||
      node.source_popi_ids.length < 3
    ) {
      continue;
    }
    const riskEdges = edgesOf(node.id).filter((e) => {
      if (e.relation_type !== "POSSUI_RISCO" && e.relation_type !== "IMPACTA") return false;
      const other = graph.nodesById.get(e.source === node.id ? e.target : e.source);
      return other?.entity_type === "risco" || e.relation_type === "IMPACTA";
    });
    if (riskEdges.length === 0) continue;
    const risks = riskEdges
      .map((e) => graph.nodesById.get(e.source === node.id ? e.target : e.source))
      .filter((n): n is GraphNode => Boolean(n));
    raw.push({
      category: "gargalo_recorrente",
      kind: "elemento_compartilhado_com_risco",
      summary: `"${node.name}" (${node.entity_type}) é usado em ${node.source_popi_ids.length} procedimentos e está ligado a riscos ou impactos: ${quoteNames(risks)}.`,
      basis: "inferred",
      nodes: [node, ...risks.slice(0, 3)],
      popiIds: node.source_popi_ids,
      evidences: [
        ...nodeEvidences(node, new Set(node.source_popi_ids), 2),
        ...riskEdges.flatMap((e) => e.evidences.slice(0, 1)),
      ].slice(0, 4),
      score: 0.8 + node.source_popi_ids.length * 0.4 + riskEdges.length * 0.3,
    });
  }

  // Impacto de alterações: elementos compartilhados cuja mudança afeta vários procedimentos
  for (const node of graph.nodes) {
    if (!SHARED_ENTITY_TYPES.includes(node.entity_type) || node.source_popi_ids.length < 3) continue;
    raw.push({
      category: "impacto_alteracao",
      kind: "elemento_compartilhado",
      summary: `"${node.name}" (${node.entity_type}) é referenciado por ${node.source_popi_ids.length} procedimentos; qualquer mudança exigiria revisar todos eles.`,
      basis: "documented",
      nodes: [node],
      popiIds: node.source_popi_ids,
      evidences: nodeEvidences(node, new Set(node.source_popi_ids), 4),
      score: node.source_popi_ids.length * 0.7,
    });
  }

  // Integração: troca de dados entre sistemas e dados espalhados em sistemas distintos
  for (const edge of activeEdges) {
    if (edge.relation_type !== "COMPARTILHA_DADOS_COM") continue;
    const src = graph.nodesById.get(edge.source);
    const tgt = graph.nodesById.get(edge.target);
    if (!src || !tgt) continue;
    raw.push({
      category: "oportunidade_integracao",
      kind: "troca_de_dados",
      summary: `"${src.name}" compartilha dados com "${tgt.name}"${
        edge.justification ? `: ${truncate(edge.justification, 200)}` : "."
      }`,
      basis: edge.origin_kind,
      nodes: [src, tgt],
      popiIds: edge.source_popi_ids,
      evidences: edge.evidences.slice(0, 3),
      score: 1 + edge.confidence + edge.source_popi_ids.length * 0.3,
    });
  }
  for (const node of graph.nodes) {
    if (node.entity_type !== "dado" && node.entity_type !== "documento") continue;
    if (node.source_popi_ids.length < 2 || node.source_popi_ids.length > 10) continue;
    const systems = new Map<string, GraphNode>();
    for (const pid of node.source_popi_ids) {
      for (const sys of popiSystems.get(pid) || []) systems.set(sys.id, sys);
    }
    if (systems.size < 2) continue;
    raw.push({
      category: "oportunidade_integracao",
      kind: "dado_em_sistemas_distintos",
      summary: `"${node.name}" é usado em ${node.source_popi_ids.length} procedimentos que operam em sistemas diferentes (${quoteNames(Array.from(systems.values()))}), o que sugere troca ou redigitação de dados.`,
      basis: "inferred",
      nodes: [node, ...Array.from(systems.values()).slice(0, 3)],
      popiIds: node.source_popi_ids,
      evidences: nodeEvidences(node, new Set(node.source_popi_ids), 3),
      score: 0.8 + systems.size * 0.3 + node.source_popi_ids.length * 0.2,
    });
  }

  // Padronização: a mesma entidade escrita de formas diferentes
  for (const node of graph.nodes) {
    if (node.entity_type === "procedimento" || node.source_popi_ids.length < 2) continue;
    if (node.aliases.length < 1) continue;
    raw.push({
      category: "oportunidade_padronizacao",
      kind: "nomes_diferentes",
      summary: `"${node.name}" aparece sob nomes diferentes em ${node.source_popi_ids.length} procedimentos (${node.aliases
        .slice(0, 4)
        .map((a) => `"${a}"`)
        .join(", ")}).`,
      basis: "documented",
      nodes: [node],
      popiIds: node.source_popi_ids,
      evidences: nodeEvidences(node, new Set(node.source_popi_ids), 3),
      score: 0.6 + node.aliases.length * 0.3 + node.source_popi_ids.length * 0.2,
    });
  }

  // Automação, integração e padronização sugeridas nos próprios POPIs (Q15)
  {
    const grouped = new Map<
      string,
      { category: DiagnosticCategory; title: string; popiIds: Set<string>; evidences: EvidenceItem[] }
    >();
    for (const [popiId, ext] of Object.entries(extractions)) {
      const popi = visibleMap.get(popiId);
      if (!popi || popi.status === "arquivado" || !analyzedPopiIds.has(popiId)) continue;
      for (const sig of ext.improvement_signals || []) {
        const text = normalizePlainText(`${sig.category} ${sig.title} ${sig.description}`);
        let category: DiagnosticCategory | null = null;
        if (/integra|interoper|api\b/.test(text)) category = "oportunidade_integracao";
        else if (/padroniz|modelo unico|template/.test(text)) category = "oportunidade_padronizacao";
        else if (/automa|planilha|manual|digitaliz|robo|workflow/.test(text)) {
          category = "oportunidade_automacao";
        }
        if (!category) continue;
        const key = `${category}:${normalizePlainText(sig.title || sig.description).slice(0, 50)}`;
        const entry = grouped.get(key) || {
          category,
          title: sig.title || sig.description,
          popiIds: new Set<string>(),
          evidences: [],
        };
        entry.popiIds.add(popiId);
        entry.evidences.push({
          popi_id: popi.id,
          popi_report_number: popi.report_number,
          popi_title: popi.title,
          secretaria_id: popi.secretaria_id,
          secretaria_name: popi.secretaria_name,
          source_field: "Sinal de melhoria do POPI",
          snippet: truncate(sig.snippet || sig.description || sig.title, SNIPPET_MAX),
        });
        grouped.set(key, entry);
      }
    }
    for (const entry of grouped.values()) {
      raw.push({
        category: entry.category,
        kind: "sinal_de_melhoria",
        summary: `Melhoria sugerida na documentação de ${entry.popiIds.size} procedimento(s): "${truncate(entry.title, 160)}".`,
        basis: "documented",
        nodes: [],
        popiIds: Array.from(entry.popiIds),
        evidences: entry.evidences.slice(0, 3),
        score: 0.8 + entry.popiIds.size * 0.4,
      });
    }
  }

  // Lacunas documentais por procedimento analisado
  {
    const gaps: Array<{
      kind: string;
      label: string;
      missing: (nodes: GraphNode[]) => boolean;
    }> = [
      {
        kind: "sem_norma",
        label: "nenhuma legislação ou norma orientadora",
        missing: (nodes) => !nodes.some((n) => n.entity_type === "legislacao"),
      },
      {
        kind: "sem_indicador",
        label: "nenhum indicador ou meta",
        missing: (nodes) => !nodes.some((n) => n.entity_type === "indicador"),
      },
      {
        kind: "sem_controle",
        label: "nenhum controle ou conferência",
        missing: (nodes) => !nodes.some((n) => n.entity_type === "controle"),
      },
    ];
    for (const gap of gaps) {
      const missingPopis: string[] = [];
      for (const popiId of analyzedPopiIds) {
        const popi = visibleMap.get(popiId);
        if (!popi || popi.status === "arquivado") continue;
        if (gap.missing(nodesByPopi.get(popiId) || [])) missingPopis.push(popiId);
      }
      if (missingPopis.length === 0) continue;
      const shown = missingPopis.slice(0, 8);
      raw.push({
        category: "lacuna_documental",
        kind: gap.kind,
        summary: `${missingPopis.length} procedimento(s) analisado(s) não registram ${gap.label}${
          missingPopis.length > shown.length ? ` (exibindo ${shown.length})` : ""
        }. A ausência refere-se ao que foi documentado, não necessariamente ao que existe na prática.`,
        basis: "inferred",
        nodes: [],
        popiIds: shown,
        evidences: [],
        score: 0.5 + Math.min(missingPopis.length, 10) * 0.15,
      });
    }
  }

  // Recorte por procedimento de foco (THIS_POPI)
  const scoped = focusPopiId ? raw.filter((s) => s.popiIds.includes(focusPopiId)) : raw;
  const validRaw = scoped.filter(
    (s) => s.popiIds.length > 0 && s.popiIds.every((id) => visibleMap.has(id))
  );

  const perCategory = new Map<DiagnosticCategory, number>();
  const selected: RawSignal[] = [];
  for (const s of [...validRaw].sort((a, b) => b.score - a.score)) {
    const used = perCategory.get(s.category) || 0;
    if (used >= MAX_SIGNALS_PER_CATEGORY) continue;
    if (selected.length >= MAX_SIGNALS_TOTAL) break;
    perCategory.set(s.category, used + 1);
    selected.push(s);
  }

  // Registro fechado de referências (P*, N*, V*, S*)
  const popiRefs = new Map<string, DiagnosticContextPopi>();
  const nodeRefs = new Map<string, DiagnosticContextNode>();
  const evidenceRefs = new Map<string, DiagnosticContextEvidence>();

  const registerPopi = (popiId: string): string => {
    const existing = popiRefs.get(popiId);
    if (existing) return existing.ref;
    const popi = visibleMap.get(popiId)!;
    const ref = `P${popiRefs.size + 1}`;
    const orgId =
      popi.organizacao_id || extractions[popiId]?.organizacao_id || undefined;
    popiRefs.set(popiId, {
      ref,
      popi_id: popi.id,
      report_number: popi.report_number,
      title: popi.title,
      secretaria_id: popi.secretaria_id,
      secretaria_name: popi.secretaria_name,
      department: popi.department || "",
      summary_digest: truncate(extractions[popiId]?.summary_digest || "", 420),
      ...(orgId ? { organizacao_id: orgId } : {}),
    });
    return ref;
  };

  const registerNode = (node: GraphNode): string => {
    const existing = nodeRefs.get(node.id);
    if (existing) return existing.ref;
    const ref = `N${nodeRefs.size + 1}`;
    nodeRefs.set(node.id, {
      ref,
      key: node.id,
      name: node.name,
      entity_type: node.entity_type,
      popi_refs: node.source_popi_ids.filter((id) => visibleMap.has(id)).map(registerPopi),
      degree: node.degree,
      aliases: node.aliases.slice(0, 4),
    });
    return ref;
  };

  const evidenceBySignature = new Map<string, string>();
  const registerEvidence = (ev: EvidenceItem): string | null => {
    if (!visibleMap.has(ev.popi_id) || !ev.snippet?.trim()) return null;
    const snippet = truncate(ev.snippet, SNIPPET_MAX);
    const signature = `${ev.popi_id}::${ev.source_field}::${snippet.slice(0, 100)}`;
    const known = evidenceBySignature.get(signature);
    if (known) return known;
    const ref = `V${evidenceRefs.size + 1}`;
    evidenceRefs.set(ref, {
      ref,
      popi_ref: registerPopi(ev.popi_id),
      source_field: truncate(ev.source_field || "Procedimento", 80),
      snippet,
    });
    evidenceBySignature.set(signature, ref);
    return ref;
  };

  const signals: DiagnosticSignal[] = selected.map((s, idx) => {
    const popiIds = Array.from(new Set(s.popiIds));
    const evRefs: string[] = [];
    for (const ev of s.evidences) {
      const r = registerEvidence(ev);
      if (r && !evRefs.includes(r)) evRefs.push(r);
    }
    for (const pid of popiIds) {
      if (evRefs.length >= MAX_EVIDENCE_PER_SIGNAL) break;
      const alreadyCovered = evRefs.some((r) => {
        const e = evidenceRefs.get(r);
        return e && popiRefs.get(pid)?.ref === e.popi_ref;
      });
      if (alreadyCovered) continue;
      const fallback = digestEvidence(pid);
      const r = fallback ? registerEvidence(fallback) : null;
      if (r && !evRefs.includes(r)) evRefs.push(r);
    }
    return {
      ref: `S${idx + 1}`,
      category: s.category,
      kind: s.kind,
      summary: truncate(s.summary, 520),
      basis: s.basis,
      node_refs: s.nodes.map(registerNode),
      popi_refs: popiIds.map(registerPopi),
      evidence_refs: evRefs.slice(0, MAX_EVIDENCE_PER_SIGNAL),
      score: Math.round(s.score * 100) / 100,
    };
  });

  let focusRef: string | null = null;
  if (focusPopiId && visibleMap.has(focusPopiId)) focusRef = registerPopi(focusPopiId);

  let eligible = 0;
  for (const p of visiblePopis) if (p.status !== "arquivado") eligible++;

  // Legado sem organizacao_id conta como organização inicial (migração).
  const orgIds = new Set(
    Array.from(popiRefs.values()).map((p) =>
      effectiveOrganizacaoId(p.organizacao_id)
    )
  );
  const organizacaoId = orgIds.size === 1 ? Array.from(orgIds)[0] : undefined;

  return {
    ...(organizacaoId ? { organizacao_id: organizacaoId } : {}),
    focus_popi_ref: focusRef,
    popis: Array.from(popiRefs.values()),
    nodes: Array.from(nodeRefs.values()),
    evidences: Array.from(evidenceRefs.values()),
    signals,
    coverage: {
      analyzed_popis: analyzedPopiIds.size,
      eligible_popis: Math.max(eligible, graph.metrics.eligibleProceduresCount),
      entities: graph.metrics.entitiesCount,
      connections: graph.metrics.connectionsCount,
    },
  };
}

const SEVERITY_RANK: Record<DiagnosticSeverity, number> = { alta: 3, media: 2, baixa: 1 };

export function severityRank(severity: DiagnosticSeverity): number {
  return SEVERITY_RANK[severity];
}

export interface BuildDiagnosticViewsParams {
  diagnostics: KgDiagnosticDoc[];
  validations: Record<string, KgValidationDoc>;
  visiblePopis: POPI[];
  nodesById: Map<string, GraphNode>;
}

/**
 * Projeta os diagnósticos persistidos para a interface, descartando qualquer item que dependa
 * de procedimento fora do escopo visível e mesclando a validação humana.
 */
export function buildDiagnosticViews(params: BuildDiagnosticViewsParams): DiagnosticView[] {
  const { diagnostics, validations, visiblePopis, nodesById } = params;
  const visibleMap = new Map<string, POPI>();
  for (const p of visiblePopis) visibleMap.set(p.id, p);

  const views: DiagnosticView[] = [];
  for (const doc of diagnostics) {
    if (!doc.source_popi_ids?.length || !doc.source_popi_ids.every((id) => visibleMap.has(id))) {
      continue;
    }
    const validation = validations[doc.id];
    const status: HumanValidationStatus = validation ? validation.status : "pending";
    const popis = doc.source_popi_ids.map((id) => visibleMap.get(id)!);

    const relatedNodes: DiagnosticView["related_nodes"] = [];
    const seen = new Set<string>();
    for (const key of doc.related_entity_keys || []) {
      const node = nodesById.get(key);
      if (node && !seen.has(node.id)) {
        seen.add(node.id);
        relatedNodes.push({ id: node.id, name: node.name, entity_type: node.entity_type });
      }
    }

    views.push({
      doc: {
        ...doc,
        evidences: (doc.evidences || []).filter((ev) => visibleMap.has(ev.popi_id)),
      },
      severity: doc.severity || "media",
      origin_kind: doc.origin_kind || "inferred",
      validation_status: status,
      validated_by_name: validation?.validated_by_name || null,
      validated_at: validation?.validated_at || null,
      validation_note: validation?.note || null,
      related_popis: popis.map((p) => ({
        id: p.id,
        report_number: p.report_number,
        title: p.title,
        secretaria_id: p.secretaria_id,
        secretaria_name: p.secretaria_name,
        department: p.department || "Geral",
        division: p.division || "",
        status: p.status,
      })),
      related_nodes: relatedNodes,
      perspectives: getPerspectivesForCategory(doc.category),
    });
  }

  views.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      b.doc.confidence - a.doc.confidence ||
      a.doc.title.localeCompare(b.doc.title, "pt-BR")
  );
  return views;
}

/** Área escolhida para o diagnóstico: secretarias (até o limite) e, opcionalmente, categoria da rotina. */
export interface DiagnosticScope {
  secretariaIds: string[];
  routineCategory: string;
}

export const EMPTY_DIAGNOSTIC_SCOPE: DiagnosticScope = { secretariaIds: [], routineCategory: "" };

export function isDiagnosticScopeActive(scope: DiagnosticScope): boolean {
  return scope.secretariaIds.length > 0 || Boolean(scope.routineCategory);
}

export interface ResolvedDiagnosticScope {
  active: boolean;
  /** POPIs ativos (não arquivados) dentro da área, entre os visíveis ao usuário. */
  popis: POPI[];
  popiIds: Set<string>;
  label: string;
}

/** Restringe os POPIs visíveis à área escolhida e descreve a área em português. */
export function resolveDiagnosticScope(
  visiblePopis: POPI[],
  scope: DiagnosticScope
): ResolvedDiagnosticScope {
  const secretariaIds = scope.secretariaIds.slice(0, MAX_DIAGNOSTIC_SECRETARIAS);
  const active = secretariaIds.length > 0 || Boolean(scope.routineCategory);
  const popis = visiblePopis.filter(
    (p) =>
      p.status !== "arquivado" &&
      (secretariaIds.length === 0 || secretariaIds.includes(p.secretaria_id)) &&
      (!scope.routineCategory || p.routine_category === scope.routineCategory)
  );

  if (!active) {
    return {
      active,
      popis,
      popiIds: new Set(popis.map((p) => p.id)),
      label: "Todas as áreas visíveis",
    };
  }

  const names = new Map<string, string>();
  for (const p of visiblePopis) names.set(p.secretaria_id, p.secretaria_name);
  const parts: string[] = [];
  if (secretariaIds.length > 0) {
    parts.push(secretariaIds.map((id) => names.get(id) || id).join(", "));
  }
  if (scope.routineCategory) parts.push(`Rotina: ${scope.routineCategory}`);
  return {
    active,
    popis,
    popiIds: new Set(popis.map((p) => p.id)),
    label: parts.join(" · "),
  };
}

export interface BuildScopedDiagnosticContextParams {
  /** Grafo completo dos POPIs visíveis (usado quando não há área escolhida ou há foco). */
  fullGraph: AssembledKnowledgeGraph;
  visiblePopis: POPI[];
  extractions: Record<string, PopiIntelligenceDoc>;
  catalogo?: CatalogoPorTipo;
  relacoes?: RelacaoCatalogo[];
  crossRelations: KgCrossRelationDoc[];
  validations: Record<string, KgValidationDoc>;
  scope: DiagnosticScope;
  focusPopiId?: string | null;
}

/**
 * Monta o contexto do diagnóstico usando somente os POPIs da área escolhida: o grafo é remontado
 * apenas com esses procedimentos, de modo que entidades, relações e evidências de outras áreas
 * nunca entram no contexto enviado à IA. O diagnóstico focado em um procedimento ignora a área.
 */
export function buildScopedDiagnosticContext(
  params: BuildScopedDiagnosticContextParams
): { context: DiagnosticContext; resolved: ResolvedDiagnosticScope } {
  const { fullGraph, visiblePopis, extractions, scope } = params;
  const focusPopiId = params.focusPopiId || null;
  const resolved = resolveDiagnosticScope(visiblePopis, focusPopiId ? EMPTY_DIAGNOSTIC_SCOPE : scope);

  if (!resolved.active) {
    return {
      resolved,
      context: buildDiagnosticContext({ graph: fullGraph, extractions, visiblePopis, focusPopiId }),
    };
  }

  const scopedGraph = assembleKnowledgeGraph({
    visiblePopis: resolved.popis,
    extractions,
    catalogo: params.catalogo,
    relacoes: params.relacoes,
    crossRelations: params.crossRelations,
    validations: params.validations,
  });
  return {
    resolved,
    context: buildDiagnosticContext({
      graph: scopedGraph,
      extractions,
      visiblePopis: resolved.popis,
      focusPopiId: null,
    }),
  };
}

export interface DiagnosticScopeOptions {
  secretarias: Array<{ id: string; name: string; popiCount: number; analyzedCount: number }>;
  categories: string[];
}

/** Opções de área disponíveis, calculadas somente sobre os POPIs visíveis ao usuário. */
export function buildDiagnosticScopeOptions(
  visiblePopis: POPI[],
  extractions: Record<string, PopiIntelligenceDoc>
): DiagnosticScopeOptions {
  const bySec = new Map<string, { id: string; name: string; popiCount: number; analyzedCount: number }>();
  const categories = new Set<string>();
  for (const p of visiblePopis) {
    if (p.status === "arquivado") continue;
    const entry = bySec.get(p.secretaria_id) || {
      id: p.secretaria_id,
      name: p.secretaria_name,
      popiCount: 0,
      analyzedCount: 0,
    };
    entry.popiCount++;
    if (extractions[p.id]) entry.analyzedCount++;
    bySec.set(p.secretaria_id, entry);
    if (p.routine_category?.trim()) categories.add(p.routine_category.trim());
  }
  return {
    secretarias: Array.from(bySec.values()).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    categories: Array.from(categories).sort((a, b) => a.localeCompare(b, "pt-BR")),
  };
}
