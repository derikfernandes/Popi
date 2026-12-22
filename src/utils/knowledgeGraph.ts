import type { POPI, POPIInput, POPIDocument } from "../types";
import {
  KNOWLEDGE_ENTITY_TYPES,
  KNOWLEDGE_RELATION_TYPES,
  type AssembledKnowledgeGraph,
  type EvidenceItem,
  type GraphEdge,
  type GraphFilterState,
  type GraphNode,
  type HumanValidationStatus,
  type KgCrossRelationDoc,
  type KgDiagnosticDoc,
  type KgValidationDoc,
  type KnowledgeEntityType,
  type KnowledgeRelationType,
  type PopiIntelligenceDoc,
  type ProjectedSubgraph,
  type RelatedPopiSummary,
} from "../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade } from "../types/catalogo";
import { agruparCatalogoPorTipo } from "./catalogoEntidades";
import type { RelacaoCatalogo } from "../types/relacao";
import {
  chaveDoGrafoDaRef,
  chaveRef,
  indexarCatalogo,
  montarResolucaoDoCatalogo,
  type EquivalenciaCatalogo,
} from "./relacoesCatalogo";
import { PERSPECTIVE_META } from "../constants/intelligencePerspectives";
import {
  effectiveOrganizacaoId,
  popiIdsShareSingleOrganizacao,
} from "./orgIsolation";
import { evaluatePopiIndexStatus } from "./contentHash";
import { idsQueSobramComRegrasDeLigacoes, minimoGeralDeLigacoes, passaMinimoDeLigacoes } from "./minimoLigacoes";
import {
  buildDeterministicFirestoreId,
  buildNormalizedEntityKey,
  clampConfidence,
  confidenceToLevel,
  normalizePlainText,
} from "./entityNormalization";

export function createDefaultGraphFilterState(): GraphFilterState {
  return {
    perspective: "geral",
    searchQuery: "",
    secretariaId: "all",
    department: "all",
    entityTypes: new Set<KnowledgeEntityType>(KNOWLEDGE_ENTITY_TYPES),
    relationTypes: new Set<KnowledgeRelationType>(KNOWLEDGE_RELATION_TYPES),
    originFilter: "all",
    minConfidence: "all",
    showRejected: false,
    regrasLigacoes: [],
    hiddenNodeIds: new Set<string>(),
    criterioMaisConectados: "popis",
    incluirProcedimentosNoRanking: false,
  };
}

export function ocultarEntidadeDoGrafo(
  ids: ReadonlySet<string> | undefined,
  nodeId: string
): Set<string> {
  const next = new Set(ids || []);
  next.add(nodeId);
  return next;
}

export function restaurarEntidadeDoGrafo(
  ids: ReadonlySet<string> | undefined,
  nodeId: string
): Set<string> {
  const next = new Set(ids || []);
  next.delete(nodeId);
  return next;
}

export function statusValidacaoDoCatalogo(
  status: StatusValidacaoEntidade | undefined
): HumanValidationStatus {
  if (status === "validada") return "validated";
  if (status === "rejeitada") return "rejected";
  return "pending";
}

export function noRejeitadoNoGrafo(
  node: Pick<GraphNode, "validation_status"> | null | undefined
): boolean {
  return node?.validation_status === "rejected";
}

export function arestaTocaEntidadeRejeitada(
  edge: Pick<GraphEdge, "source" | "target">,
  nodesById: ReadonlyMap<string, Pick<GraphNode, "validation_status">>
): boolean {
  return noRejeitadoNoGrafo(nodesById.get(edge.source)) || noRejeitadoNoGrafo(nodesById.get(edge.target));
}

/**
 * Grau de cada nó só com as ligações que o grafo mostra quando rejeitadas estão ocultas:
 * ignora aresta rejeitada e aresta cuja origem ou destino é entidade rejeitada.
 */
export function grausVisiveisSemRejeitadas(
  graph: Pick<AssembledKnowledgeGraph, "edges" | "nodesById">
): Map<string, number> {
  const graus = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.validation_status === "rejected") continue;
    if (arestaTocaEntidadeRejeitada(edge, graph.nodesById)) continue;
    graus.set(edge.source, (graus.get(edge.source) || 0) + 1);
    graus.set(edge.target, (graus.get(edge.target) || 0) + 1);
  }
  return graus;
}

export function grauParaFiltroDeLigacoes(
  node: Pick<GraphNode, "id" | "degree">,
  showRejected: boolean,
  grausVisiveis: ReadonlyMap<string, number> | null
): number {
  if (showRejected || !grausVisiveis) return node.degree;
  return grausVisiveis.get(node.id) ?? 0;
}

function toRelatedPopiSummary(popi: POPI): RelatedPopiSummary {
  return {
    id: popi.id,
    report_number: popi.report_number,
    title: popi.title,
    secretaria_id: popi.secretaria_id,
    secretaria_name: popi.secretaria_name,
    department: popi.department || "Geral",
    division: popi.division || "",
    status: popi.status,
  };
}

function dedupeEvidences(
  items: EvidenceItem[],
  visiblePopiMap: Map<string, POPI>
): EvidenceItem[] {
  const seen = new Set<string>();
  const out: EvidenceItem[] = [];
  for (const ev of items) {
    const popi = visiblePopiMap.get(ev.popi_id);
    if (!popi) continue;
    const snippet = String(ev.snippet || "").trim();
    if (!snippet) continue;
    const sig = `${ev.popi_id}::${ev.source_field}::${snippet.slice(0, 140)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({
      popi_id: popi.id,
      popi_report_number: popi.report_number,
      popi_title: popi.title,
      secretaria_id: popi.secretaria_id,
      secretaria_name: popi.secretaria_name,
      source_field: ev.source_field || "Procedimento",
      snippet,
    });
  }
  return out;
}

export interface AssembleGraphParams {
  /** Lista de POPIs já filtrada pelas permissões do usuário (`visiblePopis`). */
  visiblePopis: POPI[];
  extractions: Record<string, PopiIntelligenceDoc>;
  /** Catálogo da organização: dele vêm os nomes únicos e as equivalências entre grafias. */
  catalogo?: CatalogoPorTipo;
  /** Relações do catálogo (coleção `relacao`): as entre procedimentos entram no grafo e todas guardam a validação. */
  relacoes?: RelacaoCatalogo[];
  /** Formato antigo, só leitura: usado enquanto a migração para `relacoes` não foi feita. */
  crossRelations?: KgCrossRelationDoc[];
  validations?: Record<string, KgValidationDoc>;
  diagnostics?: KgDiagnosticDoc[];
  loadedInputs?: Record<string, POPIInput>;
  loadedDocuments?: Record<string, POPIDocument>;
  /**
   * Organização ativa. Quando informada, POPIs e documentos de outras
   * organizações são descartados antes de montar o grafo.
   */
  organizacaoId?: string | null;
  /**
   * Diz se a leitura do catálogo de um tipo está completa para quem vê o grafo (catálogo já lido,
   * sem falha e sem filtro por secretaria). Só nesse caso uma entidade que sumiu do catálogo conta
   * como excluída. Sem isso, o grafo só dispensa o que o catálogo marca de forma explícita
   * (arquivada ou fundida num destino que não existe mais).
   */
  cobreTipoDoCatalogo?: (tipo: KnowledgeEntityType) => boolean;
}

/**
 * Constrói em memória o Grafo de Conhecimento Organizacional estritamente a partir
 * dos procedimentos visíveis ao usuário (`visiblePopis`).
 *
 * Garantia de segurança: qualquer extração, resolução de entidade, relação transversal,
 * evidência ou diagnóstico que dependa de um POPI fora de `visiblePopis` é descartado.
 */
export function assembleKnowledgeGraph(params: AssembleGraphParams): AssembledKnowledgeGraph {
  const {
    visiblePopis,
    extractions,
    catalogo,
    relacoes = [],
    crossRelations = [],
    validations = {},
    diagnostics = [],
    loadedInputs = {},
    loadedDocuments = {},
    organizacaoId = null,
    cobreTipoDoCatalogo,
  } = params;

  // Separação entre organizações: o grafo é sempre de UMA organização.
  // Com organização ativa, só entram POPIs dela; sem ela, usa a organização do
  // primeiro POPI e descarta os demais, para nunca unir organizações diferentes.
  const orgOf = (p: POPI) => effectiveOrganizacaoId(p.organizacao_id);
  const graphOrgId =
    organizacaoId || (visiblePopis.length > 0 ? orgOf(visiblePopis[0]) : null);

  const visiblePopiMap = new Map<string, POPI>();
  const popiOrgById = new Map<string, string>();
  for (const p of visiblePopis) {
    if (graphOrgId && orgOf(p) !== graphOrgId) continue;
    visiblePopiMap.set(p.id, p);
    popiOrgById.set(p.id, orgOf(p));
  }

  const docInGraphOrg = (docOrg: string | null | undefined) =>
    !graphOrgId || effectiveOrganizacaoId(docOrg) === graphOrgId;

  const sourcesInSingleOrg = (ids: string[] | undefined) =>
    popiIdsShareSingleOrganizacao(ids, popiOrgById);

  // 1. Filtra extrações estritamente para POPIs visíveis e não arquivados
  const safeExtractions: PopiIntelligenceDoc[] = [];
  for (const [popiId, ext] of Object.entries(extractions)) {
    const popi = visiblePopiMap.get(popiId);
    if (!popi || popi.status === "arquivado") continue;
    if (ext.popi_id !== popiId) continue;
    if (!docInGraphOrg(ext.organizacao_id ?? popi.organizacao_id)) continue;
    if (
      ext.organizacao_id &&
      effectiveOrganizacaoId(ext.organizacao_id) !== orgOf(popi)
    ) {
      continue;
    }
    safeExtractions.push(ext);
  }

  // 2. Equivalências vindas do catálogo da organização (uma entidade, um nome; sinônimos juntam).
  //    Entidades de outra organização nunca entram.
  const catalogoDaOrg = agruparCatalogoPorTipo(
    catalogo
      ? Object.values(catalogo)
          .flat()
          .filter((e) => docInGraphOrg(e.organizacao_id))
      : []
  );
  const indiceCatalogo = indexarCatalogo(catalogoDaOrg);
  const resolucaoDoCatalogo = montarResolucaoDoCatalogo(catalogoDaOrg, {
    cobreOTipo: cobreTipoDoCatalogo,
  });
  const equivalencias = resolucaoDoCatalogo.equivalencias;

  const resolveKey = (rawKey: string): string => equivalencias.get(rawKey)?.chave ?? rawKey;

  /**
   * Aplica fusões, mudanças de tipo e exclusões do catálogo a uma menção guardada na análise.
   * `excluida` = a entidade saiu do catálogo e a menção não deve virar nó.
   */
  const resolverMencao = (
    chaveBruta: string,
    ref?: { tipo: string; id: string } | null
  ): { chave: string; resolution: EquivalenciaCatalogo | null; excluida: boolean } => {
    if (ref) {
      const situacao = resolucaoDoCatalogo.resolverRef(ref);
      if (situacao.situacao === "ativa") {
        return { chave: situacao.equivalencia.chave, resolution: situacao.equivalencia, excluida: false };
      }
      if (situacao.situacao === "excluida") return { chave: chaveBruta, resolution: null, excluida: true };
    }
    const resolution = equivalencias.get(chaveBruta) || null;
    if (resolution) return { chave: resolution.chave, resolution, excluida: false };
    return { chave: chaveBruta, resolution: null, excluida: resolucaoDoCatalogo.excluidas.has(chaveBruta) };
  };

  // 3. Constrói nós canônicos agregando menções apenas de POPIs visíveis
  interface MutableNode {
    id: string;
    name: string;
    nameScore: number;
    entity_type: KnowledgeEntityType;
    subtype: "entrada" | "saida" | null;
    descriptions: string[];
    aliases: Set<string>;
    popi_id: string | null;
    popiIds: Set<string>;
    secretariaIds: Set<string>;
    secretariaNames: Set<string>;
    departments: Set<string>;
    evidences: EvidenceItem[];
    maxConfidence: number;
    latestAnalyzedAt: string;
    resolution: EquivalenciaCatalogo | null;
  }

  const nodeAccumulator = new Map<string, MutableNode>();

  const upsertNode = (args: {
    canonicalId: string;
    name: string;
    namePriority?: number;
    entityType: KnowledgeEntityType;
    subtype?: "entrada" | "saida" | null;
    description?: string;
    popi: POPI;
    evidences?: EvidenceItem[];
    confidence: number;
    analyzedAt: string;
    isProcedureSelf?: boolean;
    resolution?: EquivalenciaCatalogo | null;
  }) => {
    const existing = nodeAccumulator.get(args.canonicalId);
    const cleanName = String(args.name || "").trim() || args.canonicalId;
    const priority = (args.namePriority ?? 1) + Math.min(cleanName.length / 100, 0.5);

    if (!existing) {
      const aliases = new Set<string>([cleanName]);
      if (args.resolution) {
        for (const a of args.resolution.apelidos) {
          if (a.trim()) aliases.add(a.trim());
        }
      }
      nodeAccumulator.set(args.canonicalId, {
        id: args.canonicalId,
        name: args.resolution?.nome || cleanName,
        nameScore: args.resolution ? 100 : priority,
        entity_type: args.resolution?.tipo || args.entityType,
        subtype: args.subtype ?? null,
        descriptions: args.description?.trim() ? [args.description.trim()] : [],
        aliases,
        popi_id: args.isProcedureSelf ? args.popi.id : null,
        popiIds: new Set([args.popi.id]),
        secretariaIds: new Set([args.popi.secretaria_id]),
        secretariaNames: new Set([args.popi.secretaria_name]),
        departments: new Set(args.popi.department ? [args.popi.department] : []),
        evidences: args.evidences ? [...args.evidences] : [],
        maxConfidence: clampConfidence(args.confidence, 0.85),
        latestAnalyzedAt: args.analyzedAt,
        resolution: args.resolution ?? null,
      });
      return;
    }

    existing.aliases.add(cleanName);
    if (args.resolution && !existing.resolution) {
      existing.resolution = args.resolution;
      existing.name = args.resolution.nome;
      existing.nameScore = 100;
      for (const a of args.resolution.apelidos) {
        if (a.trim()) existing.aliases.add(a.trim());
      }
    } else if (!existing.resolution && priority > existing.nameScore) {
      existing.name = cleanName;
      existing.nameScore = priority;
    }

    if (args.description?.trim() && !existing.descriptions.includes(args.description.trim())) {
      existing.descriptions.push(args.description.trim());
    }
    if (args.isProcedureSelf) {
      existing.popi_id = args.popi.id;
      existing.entity_type = "procedimento";
    }
    if (!existing.subtype && args.subtype) {
      existing.subtype = args.subtype;
    }
    existing.popiIds.add(args.popi.id);
    existing.secretariaIds.add(args.popi.secretaria_id);
    existing.secretariaNames.add(args.popi.secretaria_name);
    if (args.popi.department) existing.departments.add(args.popi.department);
    if (args.evidences?.length) {
      existing.evidences.push(...args.evidences);
    }
    existing.maxConfidence = Math.max(existing.maxConfidence, clampConfidence(args.confidence, 0.8));
    if (args.analyzedAt > existing.latestAnalyzedAt) {
      existing.latestAnalyzedAt = args.analyzedAt;
    }
  };

  // Mapa temporário de arestas brutas para deduplicação semântica
  interface MutableEdge {
    source: string;
    target: string;
    relation_type: KnowledgeRelationType;
    origin_kind: "documented" | "inferred";
    descriptions: string[];
    justifications: string[];
    popiIds: Set<string>;
    secretariaIds: Set<string>;
    evidences: EvidenceItem[];
    maxConfidence: number;
    latestAnalyzedAt: string;
    explicitCrossPopi: boolean;
  }

  const edgeAccumulator = new Map<string, MutableEdge>();

  const upsertEdge = (args: {
    source: string;
    target: string;
    relationType: KnowledgeRelationType;
    originKind: "documented" | "inferred";
    description: string;
    justification: string;
    popiIds: string[];
    evidences: EvidenceItem[];
    confidence: number;
    analyzedAt: string;
    explicitCrossPopi: boolean;
  }) => {
    if (!args.source || !args.target || args.source === args.target) return;
    if (!args.popiIds.length || !args.popiIds.every((id) => visiblePopiMap.has(id))) return;

    const edgeKey = `${args.source}__${args.relationType}__${args.target}`;
    const existing = edgeAccumulator.get(edgeKey);

    const secIds = args.popiIds
      .map((id) => visiblePopiMap.get(id)?.secretaria_id || "")
      .filter(Boolean);

    if (!existing) {
      edgeAccumulator.set(edgeKey, {
        source: args.source,
        target: args.target,
        relation_type: args.relationType,
        origin_kind: args.originKind,
        descriptions: args.description?.trim() ? [args.description.trim()] : [],
        justifications: args.justification?.trim() ? [args.justification.trim()] : [],
        popiIds: new Set(args.popiIds),
        secretariaIds: new Set(secIds),
        evidences: [...args.evidences],
        maxConfidence: clampConfidence(args.confidence, 0.75),
        latestAnalyzedAt: args.analyzedAt,
        explicitCrossPopi: args.explicitCrossPopi,
      });
      return;
    }

    // Se qualquer POPI documenta explicitamente a relação, prevalece 'documented'
    if (args.originKind === "documented") {
      existing.origin_kind = "documented";
    }
    if (args.explicitCrossPopi) {
      existing.explicitCrossPopi = true;
    }
    if (args.description?.trim() && !existing.descriptions.includes(args.description.trim())) {
      existing.descriptions.push(args.description.trim());
    }
    if (args.justification?.trim() && !existing.justifications.includes(args.justification.trim())) {
      existing.justifications.push(args.justification.trim());
    }
    for (const pid of args.popiIds) existing.popiIds.add(pid);
    for (const sid of secIds) existing.secretariaIds.add(sid);
    existing.evidences.push(...args.evidences);
    existing.maxConfidence = Math.max(existing.maxConfidence, clampConfidence(args.confidence, 0.75));
    if (args.analyzedAt > existing.latestAnalyzedAt) {
      existing.latestAnalyzedAt = args.analyzedAt;
    }
  };

  // 4. Processa cada POPI analisado visível
  for (const ext of safeExtractions) {
    const popi = visiblePopiMap.get(ext.popi_id)!;
    const procNodeKey = buildNormalizedEntityKey("procedimento", popi.title, popi.id);

    upsertNode({
      canonicalId: procNodeKey,
      name: popi.title,
      namePriority: 10,
      entityType: "procedimento",
      description:
        ext.summary_digest ||
        `Procedimento ${popi.report_number} (${popi.secretaria_name}${popi.department ? ` / ${popi.department}` : ""}).`,
      popi,
      evidences: [
        {
          popi_id: popi.id,
          popi_report_number: popi.report_number,
          popi_title: popi.title,
          secretaria_id: popi.secretaria_id,
          secretaria_name: popi.secretaria_name,
          source_field: "Identificação do POPI",
          snippet: `${popi.report_number} — ${popi.title} (${popi.secretaria_name}${popi.department ? ` / ${popi.department}` : ""})`,
        },
      ],
      confidence: 1,
      analyzedAt: ext.analyzed_at,
      isProcedureSelf: true,
    });

    // Garante vínculo organizacional documentado com o Setor/Departamento ou Secretaria do POPI
    const sectorLabel = popi.department?.trim() || `Secretaria de ${popi.secretaria_name}`;
    const rawSectorKey = buildNormalizedEntityKey("setor", sectorLabel);
    const setorDoCabecalho = resolverMencao(rawSectorKey);
    const canonicalSectorKey = setorDoCabecalho.chave;
    const nomeDoSetor = setorDoCabecalho.resolution?.nome || sectorLabel;
    if (!setorDoCabecalho.excluida) {
      upsertNode({
        canonicalId: canonicalSectorKey,
        name: nomeDoSetor,
        namePriority: 2,
        entityType: "setor",
        description: `Unidade organizacional responsável na ${popi.secretaria_name}.`,
        popi,
        evidences: [
          {
            popi_id: popi.id,
            popi_report_number: popi.report_number,
            popi_title: popi.title,
            secretaria_id: popi.secretaria_id,
            secretaria_name: popi.secretaria_name,
            source_field: "Metadados Organizacionais",
            snippet: `${popi.secretaria_name}${popi.department ? ` / ${popi.department}` : ""}${popi.division ? ` / ${popi.division}` : ""}`,
          },
        ],
        confidence: 1,
        analyzedAt: ext.analyzed_at,
        resolution: setorDoCabecalho.resolution,
      });

      upsertEdge({
        source: canonicalSectorKey,
        target: procNodeKey,
        relationType: "RESPONSAVEL_POR",
        originKind: "documented",
        description: `${nomeDoSetor} é a unidade organizacional titular do procedimento "${popi.title}".`,
        justification: "Declarado diretamente no cabeçalho institucional de identificação do POPI.",
        popiIds: [popi.id],
        evidences: [
          {
            popi_id: popi.id,
            popi_report_number: popi.report_number,
            popi_title: popi.title,
            secretaria_id: popi.secretaria_id,
            secretaria_name: popi.secretaria_name,
            source_field: "Secretaria / Departamento",
            snippet: `${popi.secretaria_name}${popi.department ? ` / ${popi.department}` : ""}`,
          },
        ],
        confidence: 1,
        analyzedAt: ext.analyzed_at,
        explicitCrossPopi: false,
      });
    }

    // Mapa local_id / normalized_key -> canonicalKey dentro deste POPI
    const localKeyMap = new Map<string, string>();
    localKeyMap.set(procNodeKey, procNodeKey);
    localKeyMap.set("procedimento_atual", procNodeKey);
    localKeyMap.set(popi.id, procNodeKey);

    const entidadesExcluidas = new Set<string>();

    for (const ent of ext.entities || []) {
      if (ent.entity_type === "procedimento") {
        localKeyMap.set(ent.local_id, procNodeKey);
        localKeyMap.set(ent.normalized_key, procNodeKey);
        continue;
      }

      const baseNormKey =
        ent.normalized_key || buildNormalizedEntityKey(ent.entity_type, ent.name);
      const mencao = resolverMencao(baseNormKey, ent.catalogo_ref);
      if (mencao.excluida) {
        entidadesExcluidas.add(ent.local_id);
        continue;
      }
      const canonicalKey = mencao.chave;
      const resolution = mencao.resolution;

      localKeyMap.set(ent.local_id, canonicalKey);
      localKeyMap.set(baseNormKey, canonicalKey);
      localKeyMap.set(canonicalKey, canonicalKey);

      upsertNode({
        canonicalId: canonicalKey,
        name: ent.name,
        namePriority: 3,
        entityType: ent.entity_type,
        subtype: ent.subtype ?? null,
        description: ent.description,
        popi,
        evidences: ent.evidences,
        confidence: ent.confidence,
        analyzedAt: ext.analyzed_at,
        resolution,
      });
    }

    const connectedToProc = new Set<string>(setorDoCabecalho.excluida ? [] : [canonicalSectorKey]);

    for (const rel of ext.relations || []) {
      const resolvedSource =
        localKeyMap.get(rel.source_key) || resolveKey(rel.source_key);
      const resolvedTarget =
        localKeyMap.get(rel.target_key) || resolveKey(rel.target_key);

      if (!nodeAccumulator.has(resolvedSource) || !nodeAccumulator.has(resolvedTarget)) {
        continue;
      }

      if (resolvedSource === procNodeKey) connectedToProc.add(resolvedTarget);
      if (resolvedTarget === procNodeKey) connectedToProc.add(resolvedSource);

      upsertEdge({
        source: resolvedSource,
        target: resolvedTarget,
        relationType: rel.relation_type,
        originKind: rel.origin_kind === "documented" ? "documented" : "inferred",
        description: rel.description,
        justification: rel.justification,
        popiIds: [popi.id],
        evidences: rel.evidences,
        confidence: rel.confidence,
        analyzedAt: ext.analyzed_at,
        explicitCrossPopi: false,
      });
    }

    // Garante que nenhuma entidade extraída de um POPI fique desconectada do seu procedimento de origem
    for (const ent of ext.entities || []) {
      if (ent.entity_type === "procedimento" || entidadesExcluidas.has(ent.local_id)) continue;
      const canonicalKey =
        localKeyMap.get(ent.local_id) ||
        resolveKey(ent.normalized_key || buildNormalizedEntityKey(ent.entity_type, ent.name));
      if (!nodeAccumulator.has(canonicalKey) || connectedToProc.has(canonicalKey)) continue;

      const defaultRelByType: Record<KnowledgeEntityType, { rel: KnowledgeRelationType; invert?: boolean }> = {
        procedimento: { rel: "RELACIONADO_A" },
        processo: { rel: "RELACIONADO_A" },
        atividade: { rel: "EXECUTA" },
        setor: { rel: "RESPONSAVEL_POR", invert: true },
        cargo: { rel: "EXECUTA", invert: true },
        responsabilidade: { rel: "RELACIONADO_A" },
        sistema: { rel: "UTILIZA" },
        documento: { rel: "UTILIZA" },
        legislacao: { rel: "REGULAMENTA", invert: true },
        dado: { rel: "RECEBE" },
        risco: { rel: "POSSUI_RISCO" },
        controle: { rel: "CONTROLA", invert: true },
        indicador: { rel: "CONTROLA", invert: true },
        entrada_saida: {
          rel: ent.subtype === "saida" ? "GERA" : "RECEBE",
        },
      };
      const mapping = defaultRelByType[ent.entity_type] || { rel: "RELACIONADO_A" };
      const src = mapping.invert ? canonicalKey : procNodeKey;
      const tgt = mapping.invert ? procNodeKey : canonicalKey;

      upsertEdge({
        source: src,
        target: tgt,
        relationType: mapping.rel,
        originKind: "documented",
        description: `${ent.name} integra o procedimento "${popi.title}".`,
        justification: "Elemento extraído diretamente do mapeamento do procedimento.",
        popiIds: [popi.id],
        evidences: ent.evidences,
        confidence: ent.confidence,
        analyzedAt: ext.analyzed_at,
        explicitCrossPopi: false,
      });
      connectedToProc.add(canonicalKey);
    }
  }

  // 5. Relações do catálogo. Ficam "por aresta" para trazer a validação humana; as que ligam
  //    procedimentos diferentes também entram no grafo, desde que TODOS os POPIs citados sejam visíveis.
  const relacaoPorAresta = new Map<string, RelacaoCatalogo>();
  const prioridadeValidacao = (r: RelacaoCatalogo) =>
    r.validacao?.status === "pendente" || !r.validacao?.status ? 0 : 1;
  for (const rel of relacoes) {
    if (rel.status_registro !== "ativo" || rel.mesclado_em) continue;
    if (!docInGraphOrg(rel.organizacao_id)) continue;
    const popisVisiveis = (rel.popi_ids || []).filter((id) => visiblePopiMap.has(id));
    if (popisVisiveis.length === 0) continue;
    const srcKey = chaveDoGrafoDaRef(indiceCatalogo, rel.de);
    const tgtKey = chaveDoGrafoDaRef(indiceCatalogo, rel.para);
    if (!srcKey || !tgtKey || srcKey === tgtKey) continue;
    const edgeKey = `${srcKey}__${rel.tipo_relacao}__${tgtKey}`;
    const anterior = relacaoPorAresta.get(edgeKey);
    if (!anterior || prioridadeValidacao(rel) > prioridadeValidacao(anterior)) {
      relacaoPorAresta.set(edgeKey, rel);
    }

    if (!rel.entre_popis) continue;
    if (popisVisiveis.length !== rel.popi_ids.length || !sourcesInSingleOrg(rel.popi_ids)) continue;
    if (!nodeAccumulator.has(srcKey) || !nodeAccumulator.has(tgtKey)) continue;
    upsertEdge({
      source: srcKey,
      target: tgtKey,
      relationType: rel.tipo_relacao,
      originKind: rel.natureza === "documentada" ? "documented" : "inferred",
      description: rel.descricao,
      justification: rel.justificativa,
      popiIds: rel.popi_ids,
      evidences: rel.evidencias || [],
      confidence: rel.confianca,
      analyzedAt: rel.ultima_analise_em || rel.atualizado_em,
      explicitCrossPopi: true,
    });
  }

  // Formato antigo (`kg_cross_relations`), somente leitura até a migração das relações.
  for (const crel of crossRelations) {
    if (
      !crel.source_popi_ids?.length ||
      !crel.source_popi_ids.every((id) => visiblePopiMap.has(id)) ||
      !sourcesInSingleOrg(crel.source_popi_ids) ||
      !docInGraphOrg(crel.organizacao_id ?? graphOrgId ?? undefined)
    ) {
      continue;
    }

    const srcKey = resolveKey(crel.source_canonical_key);
    const tgtKey = resolveKey(crel.target_canonical_key);
    if (!nodeAccumulator.has(srcKey) || !nodeAccumulator.has(tgtKey)) {
      continue;
    }
    if (relacaoPorAresta.has(`${srcKey}__${crel.relation_type}__${tgtKey}`)) continue;

    upsertEdge({
      source: srcKey,
      target: tgtKey,
      relationType: crel.relation_type,
      originKind: crel.origin_kind === "documented" ? "documented" : "inferred",
      description: crel.description,
      justification: crel.justification,
      popiIds: crel.source_popi_ids,
      evidences: crel.evidences || [],
      confidence: crel.confidence,
      analyzedAt: crel.analyzed_at,
      explicitCrossPopi: true,
    });
  }

  // 6. Materializa arestas finais com status de validação humana e curvatura para arestas paralelas
  const pairGroups = new Map<string, string[]>();
  const finalizedEdges: GraphEdge[] = [];

  for (const [edgeKey, rawEdge] of edgeAccumulator.entries()) {
    const srcNode = nodeAccumulator.get(rawEdge.source);
    const tgtNode = nodeAccumulator.get(rawEdge.target);
    if (!srcNode || !tgtNode) continue;

    const validationTargetId = buildDeterministicFirestoreId("rel", edgeKey);
    const relacaoDoc = relacaoPorAresta.get(edgeKey) || null;
    const valDoc = validations[validationTargetId] || validations[edgeKey];
    const valRelacao = relacaoDoc?.validacao;
    const validationStatus: HumanValidationStatus =
      valRelacao && valRelacao.status !== "pendente"
        ? valRelacao.status === "validada"
          ? "validated"
          : "rejected"
        : valDoc
          ? valDoc.status
          : "pending";
    const validadaNaRelacao = Boolean(valRelacao && valRelacao.status !== "pendente");

    const popiIds = Array.from(rawEdge.popiIds);
    const relatedPopis = popiIds
      .map((id) => visiblePopiMap.get(id))
      .filter((p): p is POPI => Boolean(p))
      .map(toRelatedPopiSummary);

    if (relatedPopis.length === 0) continue;

    const isCrossPopi =
      rawEdge.explicitCrossPopi ||
      popiIds.length > 1 ||
      (srcNode.entity_type === "procedimento" &&
        tgtNode.entity_type === "procedimento" &&
        srcNode.id !== tgtNode.id);

    const edge: GraphEdge = {
      id: validationTargetId,
      validation_target_id: validationTargetId,
      relacao_id: relacaoDoc?.id ?? null,
      source: rawEdge.source,
      target: rawEdge.target,
      source_name: srcNode.name,
      source_type: srcNode.entity_type,
      target_name: tgtNode.name,
      target_type: tgtNode.entity_type,
      relation_type: rawEdge.relation_type,
      origin_kind: rawEdge.origin_kind,
      is_cross_popi: isCrossPopi,
      description:
        rawEdge.descriptions.slice(0, 2).join(" ") ||
        `${srcNode.name} (${rawEdge.relation_type}) ${tgtNode.name}`,
      justification:
        rawEdge.justifications.slice(0, 2).join(" ") ||
        "Relação identificada na análise estruturada do procedimento.",
      source_popi_ids: popiIds,
      related_popis: relatedPopis,
      secretaria_ids: Array.from(rawEdge.secretariaIds),
      evidences: dedupeEvidences(rawEdge.evidences, visiblePopiMap),
      confidence: rawEdge.maxConfidence,
      confidence_level: confidenceToLevel(rawEdge.maxConfidence),
      validation_status: validationStatus,
      validated_by_name: validadaNaRelacao
        ? valRelacao?.validado_por_nome || null
        : valDoc?.validated_by_name || null,
      validated_at: validadaNaRelacao ? valRelacao?.validado_em || null : valDoc?.validated_at || null,
      validation_note: validadaNaRelacao ? valRelacao?.observacao || null : valDoc?.note || null,
      analyzed_at: rawEdge.latestAnalyzedAt,
      curvature: 0,
    };

    finalizedEdges.push(edge);

    const unorderedPair =
      edge.source < edge.target
        ? `${edge.source}::${edge.target}`
        : `${edge.target}::${edge.source}`;
    const list = pairGroups.get(unorderedPair) || [];
    list.push(edge.id);
    pairGroups.set(unorderedPair, list);
  }

  const edgesById = new Map<string, GraphEdge>();
  for (const edge of finalizedEdges) {
    edgesById.set(edge.id, edge);
  }

  for (const ids of pairGroups.values()) {
    if (ids.length <= 1) continue;
    const step = 0.22;
    ids.forEach((eid, idx) => {
      const edge = edgesById.get(eid);
      if (!edge) return;
      const offset = (idx - (ids.length - 1) / 2) * step;
      const sign = edge.source < edge.target ? 1 : -1;
      edge.curvature = Math.round((offset === 0 ? 0.14 : offset * sign) * 100) / 100;
    });
  }

  // 7. Calcula graus reais sobre arestas não rejeitadas e materializa nós finais
  const edgesByNodeId = new Map<string, GraphEdge[]>();
  const activeDegreeByNode = new Map<string, number>();

  for (const edge of finalizedEdges) {
    const srcList = edgesByNodeId.get(edge.source) || [];
    srcList.push(edge);
    edgesByNodeId.set(edge.source, srcList);

    const tgtList = edgesByNodeId.get(edge.target) || [];
    tgtList.push(edge);
    edgesByNodeId.set(edge.target, tgtList);

    if (edge.validation_status !== "rejected") {
      activeDegreeByNode.set(edge.source, (activeDegreeByNode.get(edge.source) || 0) + 1);
      activeDegreeByNode.set(edge.target, (activeDegreeByNode.get(edge.target) || 0) + 1);
    }
  }

  const finalizedNodes: GraphNode[] = [];
  const nodesById = new Map<string, GraphNode>();

  for (const rawNode of nodeAccumulator.values()) {
    const popiIds = Array.from(rawNode.popiIds);
    const relatedPopis = popiIds
      .map((id) => visiblePopiMap.get(id))
      .filter((p): p is POPI => Boolean(p))
      .map(toRelatedPopiSummary);

    if (relatedPopis.length === 0) continue;

    const aliases = Array.from(rawNode.aliases).filter(
      (a) => normalizePlainText(a) !== normalizePlainText(rawNode.name)
    );

    const catalogoRef = rawNode.popi_id
      ? { tipo: "procedimento" as const, id: rawNode.popi_id }
      : rawNode.resolution
        ? { tipo: rawNode.resolution.entidade.tipo, id: rawNode.resolution.entidade.id }
        : null;
    const entidadeDoCatalogo: EntidadeCatalogo | undefined = catalogoRef
      ? indiceCatalogo.get(chaveRef(catalogoRef))
      : undefined;

    const node: GraphNode = {
      id: rawNode.id,
      name: rawNode.name,
      entity_type: rawNode.entity_type,
      subtype: rawNode.subtype,
      description:
        rawNode.descriptions.slice(0, 2).join(" ") ||
        `Entidade identificada em ${relatedPopis.length} procedimento(s).`,
      aliases,
      popi_id: rawNode.popi_id,
      source_popi_ids: popiIds,
      related_popis: relatedPopis,
      secretaria_ids: Array.from(rawNode.secretariaIds),
      secretaria_names: Array.from(rawNode.secretariaNames),
      departments: Array.from(rawNode.departments),
      evidences: dedupeEvidences(rawNode.evidences, visiblePopiMap),
      confidence: rawNode.maxConfidence,
      confidence_level: confidenceToLevel(rawNode.maxConfidence),
      degree: activeDegreeByNode.get(rawNode.id) || 0,
      shared_across_popis: popiIds.length >= 2,
      catalogo_ref: catalogoRef,
      validation_status: statusValidacaoDoCatalogo(entidadeDoCatalogo?.validacao?.status),
      needs_human_review: rawNode.resolution?.revisarDuplicata || false,
      analyzed_at: rawNode.latestAnalyzedAt,
    };

    finalizedNodes.push(node);
    nodesById.set(node.id, node);
  }

  finalizedNodes.sort((a, b) => b.degree - a.degree || a.name.localeCompare(b.name, "pt-BR"));

  // 8. Filtra diagnósticos visíveis
  const safeDiagnostics = diagnostics.filter(
    (d) =>
      d.source_popi_ids?.length > 0 &&
      d.source_popi_ids.every((id) => visiblePopiMap.has(id)) &&
      sourcesInSingleOrg(d.source_popi_ids) &&
      docInGraphOrg(d.organizacao_id ?? graphOrgId ?? undefined) &&
      validations[d.id]?.status !== "rejected"
  );

  // 9. Calcula os 6 Indicadores Superiores com dados 100% reais
  let eligibleProceduresCount = 0;
  let outdatedProceduresCount = 0;
  for (const popi of visiblePopiMap.values()) {
    const status = evaluatePopiIndexStatus(
      popi,
      extractions[popi.id],
      loadedInputs[popi.id],
      loadedDocuments[popi.id]
    );
    if (status.eligible) eligibleProceduresCount++;
    if (status.state === "outdated") outdatedProceduresCount++;
  }

  const nosAtivos = finalizedNodes.filter((n) => !noRejeitadoNoGrafo(n));
  const idsAtivos = new Set(nosAtivos.map((n) => n.id));
  const activeEdges = finalizedEdges.filter(
    (e) =>
      e.validation_status !== "rejected" &&
      idsAtivos.has(e.source) &&
      idsAtivos.has(e.target)
  );
  const documentedConnectionsCount = activeEdges.filter((e) => e.origin_kind === "documented").length;
  const inferredConnectionsCount = activeEdges.filter((e) => e.origin_kind === "inferred").length;

  const grauAtivoPorNo = new Map<string, number>();
  for (const edge of activeEdges) {
    grauAtivoPorNo.set(edge.source, (grauAtivoPorNo.get(edge.source) || 0) + 1);
    grauAtivoPorNo.set(edge.target, (grauAtivoPorNo.get(edge.target) || 0) + 1);
  }

  const relatedSectorsCount = nosAtivos.filter(
    (n) => n.entity_type === "setor" && (grauAtivoPorNo.get(n.id) || 0) > 0
  ).length;

  // Dependências entre procedimentos: arestas cross-POPI explícitas + pontes operacionais entre pares distintos de POPIs
  const interProcedureDependencyKeys = new Set<string>();
  for (const edge of activeEdges) {
    if (edge.is_cross_popi) {
      interProcedureDependencyKeys.add(`edge:${edge.id}`);
    }
  }
  for (const node of nosAtivos) {
    if (node.entity_type !== "procedimento" && node.source_popi_ids.length >= 2) {
      const sorted = [...node.source_popi_ids].sort();
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          interProcedureDependencyKeys.add(`bridge:${node.id}:${sorted[i]}:${sorted[j]}`);
        }
      }
    }
  }

  const opportunityKeys = new Set<string>();
  for (const diag of safeDiagnostics) {
    const chaves = diag.related_entity_keys || [];
    if (chaves.length > 0 && chaves.every((id) => !idsAtivos.has(id))) continue;
    opportunityKeys.add(`diag:${diag.id}`);
  }
  for (const edge of activeEdges) {
    if (
      edge.relation_type === "POSSIVEL_REDUNDANCIA" ||
      edge.relation_type === "POSSIVEL_CONTRADICAO"
    ) {
      opportunityKeys.add(`alert:${edge.id}`);
    }
  }
  for (const ext of safeExtractions) {
    for (const sig of ext.improvement_signals || []) {
      const normTitle = normalizePlainText(sig.title || sig.description);
      if (normTitle) {
        opportunityKeys.add(`sig:${ext.popi_id}:${normTitle.slice(0, 60)}`);
      }
    }
  }

  return {
    nodes: finalizedNodes,
    edges: finalizedEdges,
    nodesById,
    edgesById,
    edgesByNodeId,
    diagnostics: safeDiagnostics,
    metrics: {
      analyzedProceduresCount: safeExtractions.length,
      eligibleProceduresCount,
      outdatedProceduresCount,
      entitiesCount: nosAtivos.length,
      connectionsCount: activeEdges.length,
      documentedConnectionsCount,
      inferredConnectionsCount,
      relatedSectorsCount,
      procedureDependenciesCount: interProcedureDependencyKeys.size,
      improvementOpportunitiesCount: opportunityKeys.size,
    },
  };
}

export type { ProjectedSubgraph };

/**
 * Aplica filtros interativos (busca, secretaria, setor, categoria, relação, origem,
 * confiança e entidades ocultas da sessão) sobre o grafo montado. A seleção de um nó
 * destaca a vizinhança imediata, sem restringir o grafo por saltos.
 */
export function projectFilteredGraph(
  graph: AssembledKnowledgeGraph,
  filters: GraphFilterState,
  selection: {
    nodeId: string | null;
    edgeId: string | null;
    /** Nós de partida para destaque múltiplo (ex.: elementos de um diagnóstico). */
    highlightNodeIds?: readonly string[];
  }
): ProjectedSubgraph {
  const normQuery = normalizePlainText(filters.searchQuery);
  const perspective = PERSPECTIVE_META[filters.perspective ?? "geral"] ?? PERSPECTIVE_META.geral;
  const perspectiveEntityTypes =
    perspective.entityTypes.length > 0 ? new Set<KnowledgeEntityType>(perspective.entityTypes) : null;
  const perspectiveRelationTypes =
    perspective.relationTypes.length > 0
      ? new Set<KnowledgeRelationType>(perspective.relationTypes)
      : null;

  const minimoGeral = minimoGeralDeLigacoes(filters.regrasLigacoes);
  const ocultas = filters.hiddenNodeIds ?? new Set<string>();
  const grausVisiveis = filters.showRejected ? null : grausVisiveisSemRejeitadas(graph);

  // 1. Filtra nós elegíveis por secretaria, departamento e categoria
  const baseAllowedNodes = new Set<string>();
  const searchMatchedNodeIds = new Set<string>();

  for (const node of graph.nodes) {
    if (ocultas.has(node.id)) continue;
    if (!filters.showRejected && noRejeitadoNoGrafo(node)) continue;
    if (!filters.entityTypes.has(node.entity_type)) continue;
    if (perspectiveEntityTypes && !perspectiveEntityTypes.has(node.entity_type)) continue;
    if (!passaMinimoDeLigacoes(grauParaFiltroDeLigacoes(node, filters.showRejected, grausVisiveis), minimoGeral)) continue;

    if (
      filters.secretariaId !== "all" &&
      !node.secretaria_ids.includes(filters.secretariaId)
    ) {
      continue;
    }

    if (
      filters.department !== "all" &&
      !node.departments.includes(filters.department)
    ) {
      continue;
    }

    if (normQuery) {
      const haystacks = [
        node.name,
        node.description,
        ...node.aliases,
        ...node.related_popis.map((p) => `${p.report_number} ${p.title}`),
      ];
      const matched = haystacks.some((h) => normalizePlainText(h).includes(normQuery));
      if (matched) {
        searchMatchedNodeIds.add(node.id);
      }
    }

    baseAllowedNodes.add(node.id);
  }

  // 2. Filtra arestas elegíveis
  const minConfThreshold =
    filters.minConfidence === "alto"
      ? 0.78
      : filters.minConfidence === "medio"
        ? 0.5
        : 0;

  let candidateEdges = graph.edges.filter((edge) => {
    if (!filters.showRejected && edge.validation_status === "rejected") return false;
    if (!filters.showRejected && arestaTocaEntidadeRejeitada(edge, graph.nodesById)) return false;
    if (!baseAllowedNodes.has(edge.source) || !baseAllowedNodes.has(edge.target)) {
      return false;
    }
    if (!filters.relationTypes.has(edge.relation_type)) return false;
    if (perspectiveRelationTypes && !perspectiveRelationTypes.has(edge.relation_type)) {
      return false;
    }
    if (filters.originFilter !== "all" && edge.origin_kind !== filters.originFilter) {
      return false;
    }
    if (edge.confidence < minConfThreshold) return false;
    if (
      filters.secretariaId !== "all" &&
      !edge.secretaria_ids.includes(filters.secretariaId)
    ) {
      return false;
    }
    return true;
  });

  // 3. Se há busca textual ativa e nenhum nó está selecionado, restringe aos nós casados + vizinhos diretos
  if (normQuery && !selection.nodeId && !selection.edgeId) {
    const searchNeighborhood = new Set<string>(searchMatchedNodeIds);
    for (const edge of candidateEdges) {
      if (searchMatchedNodeIds.has(edge.source)) searchNeighborhood.add(edge.target);
      if (searchMatchedNodeIds.has(edge.target)) searchNeighborhood.add(edge.source);
    }
    candidateEdges = candidateEdges.filter(
      (e) => searchNeighborhood.has(e.source) && searchNeighborhood.has(e.target)
    );
    for (const nid of Array.from(baseAllowedNodes)) {
      if (!searchNeighborhood.has(nid)) baseAllowedNodes.delete(nid);
    }
  }

  // 4. Constrói lista de adjacência para cálculo de vizinhança e distâncias BFS
  const adjacency = new Map<string, Array<{ neighbor: string; edgeId: string }>>();
  for (const edge of candidateEdges) {
    const a = adjacency.get(edge.source) || [];
    a.push({ neighbor: edge.target, edgeId: edge.id });
    adjacency.set(edge.source, a);

    const b = adjacency.get(edge.target) || [];
    b.push({ neighbor: edge.source, edgeId: edge.id });
    adjacency.set(edge.target, b);
  }

  const hopDistances = new Map<string, number>();
  const highlightedNodeIds = new Set<string>();
  const highlightedEdgeIds = new Set<string>();

  const seedNodes: string[] = [];
  if (selection.nodeId && baseAllowedNodes.has(selection.nodeId)) {
    seedNodes.push(selection.nodeId);
  } else if (!selection.edgeId && selection.highlightNodeIds?.length) {
    for (const nid of selection.highlightNodeIds) {
      if (baseAllowedNodes.has(nid)) seedNodes.push(nid);
    }
  } else if (selection.edgeId) {
    const selEdge = candidateEdges.find((e) => e.id === selection.edgeId);
    if (selEdge) {
      seedNodes.push(selEdge.source, selEdge.target);
      highlightedEdgeIds.add(selEdge.id);
    }
  }

  if (seedNodes.length > 0) {
    // Destaque só da vizinhança imediata (1 salto). O grafo permanece completo.
    const hopsDoDestaque = 1;

    const queue: Array<{ id: string; dist: number }> = [];
    for (const s of seedNodes) {
      hopDistances.set(s, 0);
      highlightedNodeIds.add(s);
      queue.push({ id: s, dist: 0 });
    }

    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      const neighbors = adjacency.get(current.id) || [];
      for (const { neighbor, edgeId } of neighbors) {
        const nextDist = current.dist + 1;
        if (nextDist <= hopsDoDestaque) {
          highlightedNodeIds.add(neighbor);
          highlightedEdgeIds.add(edgeId);
        }
        if (!hopDistances.has(neighbor)) {
          hopDistances.set(neighbor, nextDist);
          queue.push({ id: neighbor, dist: nextDist });
        }
      }
    }
  }

  // Remove nós isolados quando filtros de aresta (origem, relação ou confiança) estão restringindo conexões
  const hasEdgeFilter =
    perspectiveRelationTypes !== null ||
    filters.originFilter !== "all" ||
    filters.minConfidence !== "all" ||
    filters.relationTypes.size < KNOWLEDGE_RELATION_TYPES.length;

  const connectedInView = new Set<string>();
  for (const e of candidateEdges) {
    connectedInView.add(e.source);
    connectedInView.add(e.target);
  }

  const nodesBeforeRules = graph.nodes.filter((n) => {
    if (!baseAllowedNodes.has(n.id)) return false;
    if (hasEdgeFilter && !connectedInView.has(n.id) && n.id !== selection.nodeId) {
      return false;
    }
    return true;
  });

  const nodeIdsBeforeRules = new Set(nodesBeforeRules.map((n) => n.id));
  const edgesBeforeRules = candidateEdges.filter(
    (e) => nodeIdsBeforeRules.has(e.source) && nodeIdsBeforeRules.has(e.target)
  );

  // Regras de tipo específico: contam só vizinhos distintos que continuam à vista depois de todos os
  // outros filtros, refeito até estabilizar. A regra "Todos os tipos" já foi aplicada no passo 1.
  const idsAfterRules = idsQueSobramComRegrasDeLigacoes(
    nodesBeforeRules.map((n) => ({ id: n.id, tipo: n.entity_type })),
    edgesBeforeRules,
    filters.regrasLigacoes
  );
  const rulesPruned = idsAfterRules.size < nodeIdsBeforeRules.size;
  const finalNodes = rulesPruned ? nodesBeforeRules.filter((n) => idsAfterRules.has(n.id)) : nodesBeforeRules;
  const finalNodeIds = new Set(finalNodes.map((n) => n.id));
  const finalEdges = rulesPruned
    ? edgesBeforeRules.filter((e) => finalNodeIds.has(e.source) && finalNodeIds.has(e.target))
    : edgesBeforeRules;

  if (rulesPruned) {
    for (const id of Array.from(highlightedNodeIds)) if (!finalNodeIds.has(id)) highlightedNodeIds.delete(id);
    const finalEdgeIds = new Set(finalEdges.map((e) => e.id));
    for (const id of Array.from(highlightedEdgeIds)) if (!finalEdgeIds.has(id)) highlightedEdgeIds.delete(id);
    for (const id of Array.from(searchMatchedNodeIds)) if (!finalNodeIds.has(id)) searchMatchedNodeIds.delete(id);
    for (const id of Array.from(hopDistances.keys())) if (!finalNodeIds.has(id)) hopDistances.delete(id);
  }

  return {
    nodes: finalNodes,
    edges: finalEdges,
    highlightedNodeIds,
    highlightedEdgeIds,
    searchMatchedNodeIds,
    hopDistances,
  };
}
