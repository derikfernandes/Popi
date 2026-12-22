import type {
  AssembledKnowledgeGraph,
  DiagnosticView,
  GraphNode,
  KnowledgeEntityType,
  PerspectiveId,
} from "../types/intelligence";

export interface PerspectiveInsight {
  id: string;
  label: string;
  value: string;
  hint?: string;
  /** Entidades que ilustram o indicador (permite destacar no grafo). */
  nodeIds?: string[];
}

function noAtivo(node: GraphNode): boolean {
  return node.validation_status !== "rejected";
}

function countByType(graph: AssembledKnowledgeGraph, type: KnowledgeEntityType): number {
  return graph.nodes.filter((n) => n.entity_type === type && noAtivo(n)).length;
}

function topNode(nodes: GraphNode[]): GraphNode | null {
  return (
    [...nodes].sort(
      (a, b) => b.source_popi_ids.length - a.source_popi_ids.length || b.degree - a.degree
    )[0] || null
  );
}

function activeEdges(graph: AssembledKnowledgeGraph) {
  return graph.edges.filter((e) => {
    if (e.validation_status === "rejected") return false;
    const origem = graph.nodesById.get(e.source);
    const destino = graph.nodesById.get(e.target);
    return origem?.validation_status !== "rejected" && destino?.validation_status !== "rejected";
  });
}

export function findRisksWithoutControl(graph: AssembledKnowledgeGraph): GraphNode[] {
  return graph.nodes.filter((node) => {
    if (node.entity_type !== "risco" || !noAtivo(node)) return false;
    const edges = (graph.edgesByNodeId.get(node.id) || []).filter((e) => {
      if (e.validation_status === "rejected") return false;
      const other = graph.nodesById.get(e.source === node.id ? e.target : e.source);
      return other?.validation_status !== "rejected";
    });
    return !edges.some((e) => {
      if (e.relation_type !== "MITIGA_RISCO" && e.relation_type !== "CONTROLA") return false;
      const other = graph.nodesById.get(e.source === node.id ? e.target : e.source);
      return Boolean(other) && other!.entity_type !== "risco" && noAtivo(other!);
    });
  });
}

/**
 * Indicadores calculados sobre a mesma base de conhecimento, específicos de cada perspectiva.
 * Todos os valores vêm do grafo visível ao usuário; nada é estimado.
 */
export function computePerspectiveInsights(
  graph: AssembledKnowledgeGraph,
  diagnostics: DiagnosticView[],
  perspective: PerspectiveId
): PerspectiveInsight[] {
  const edges = activeEdges(graph);
  const openDiagnostics = diagnostics.filter((d) => d.validation_status !== "rejected");
  const diagnosticsIn = (...categories: string[]) =>
    openDiagnostics.filter((d) => categories.includes(d.doc.category)).length;

  switch (perspective) {
    case "processos": {
      const chained = edges.filter(
        (e) =>
          (e.relation_type === "DEPENDE_DE" || e.relation_type === "ANTECEDE") &&
          e.source_type === "procedimento" &&
          e.target_type === "procedimento"
      );
      return [
        { id: "procs", label: "Procedimentos", value: String(countByType(graph, "procedimento")) },
        { id: "acts", label: "Atividades", value: String(countByType(graph, "atividade")) },
        {
          id: "chain",
          label: "Encadeamentos entre procedimentos",
          value: String(chained.length),
          hint: "Relações de dependência ou sequência entre dois procedimentos.",
        },
        { id: "io", label: "Entradas e saídas", value: String(countByType(graph, "entrada_saida")) },
      ];
    }
    case "organizacional": {
      const cargos = graph.nodes.filter((n) => n.entity_type === "cargo" && noAtivo(n));
      const top = topNode(cargos);
      return [
        { id: "setores", label: "Setores", value: String(countByType(graph, "setor")) },
        { id: "cargos", label: "Cargos e funções", value: String(cargos.length) },
        {
          id: "resp",
          label: "Responsabilidades",
          value: String(countByType(graph, "responsabilidade")),
        },
        {
          id: "top-cargo",
          label: "Cargo mais recorrente",
          value: top ? `${top.name} (${top.source_popi_ids.length})` : "—",
          hint: "Cargo ou função presente em mais procedimentos.",
          nodeIds: top ? [top.id] : undefined,
        },
      ];
    }
    case "sistemas": {
      const sistemas = graph.nodes.filter((n) => n.entity_type === "sistema" && noAtivo(n));
      const shared = sistemas.filter((n) => n.source_popi_ids.length >= 2);
      const top = topNode(sistemas);
      return [
        { id: "sis", label: "Sistemas e ferramentas", value: String(sistemas.length) },
        {
          id: "shared",
          label: "Sistemas compartilhados",
          value: String(shared.length),
          hint: "Usados por dois ou mais procedimentos.",
          nodeIds: shared.map((n) => n.id),
        },
        { id: "docs", label: "Documentos", value: String(countByType(graph, "documento")) },
        {
          id: "top-sis",
          label: "Sistema mais usado",
          value: top ? `${top.name} (${top.source_popi_ids.length})` : "—",
          nodeIds: top ? [top.id] : undefined,
        },
      ];
    }
    case "riscos": {
      const withoutControl = findRisksWithoutControl(graph);
      return [
        { id: "riscos", label: "Riscos", value: String(countByType(graph, "risco")) },
        { id: "controles", label: "Controles", value: String(countByType(graph, "controle")) },
        {
          id: "sem-controle",
          label: "Riscos sem controle identificado",
          value: String(withoutControl.length),
          hint: "Considera apenas o que está documentado nos procedimentos.",
          nodeIds: withoutControl.map((n) => n.id),
        },
        { id: "normas", label: "Normas", value: String(countByType(graph, "legislacao")) },
      ];
    }
    case "eficiencia": {
      return [
        {
          id: "red",
          label: "Possíveis redundâncias",
          value: String(edges.filter((e) => e.relation_type === "POSSIVEL_REDUNDANCIA").length),
        },
        {
          id: "contra",
          label: "Possíveis contradições",
          value: String(edges.filter((e) => e.relation_type === "POSSIVEL_CONTRADICAO").length),
        },
        {
          id: "oport",
          label: "Oportunidades diagnosticadas",
          value: String(
            diagnosticsIn("oportunidade_automacao", "oportunidade_integracao", "oportunidade_padronizacao")
          ),
          hint: "Automação, integração e padronização.",
        },
        {
          id: "gargalos",
          label: "Gargalos e dependências",
          value: String(diagnosticsIn("gargalo_recorrente", "dependencia_excessiva")),
        },
      ];
    }
    default:
      return [];
  }
}
