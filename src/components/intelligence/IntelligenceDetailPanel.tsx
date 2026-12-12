import React, { memo, useMemo, useState } from "react";
import {
  X,
  ExternalLink,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ArrowRight,
  AlertTriangle,
  ShieldCheck,
  FileText,
  Sparkles,
  BookOpen,
  GitFork,
} from "lucide-react";
import { Link } from "../../router";
import EntityTypeHelp from "./EntityTypeHelp";
import { useCatalogo } from "../../contexts/CatalogoContext";
import { BlocoDefinicaoEntidade, BlocoValidacaoEntidade } from "./EntidadeCatalogoAcoes";
import { buscarEntidadeDoNo } from "../../utils/catalogoEntidades";
import { ROUTES } from "../../constants/routes";
import { DIAGNOSTIC_CATEGORY_META } from "../../constants/intelligencePerspectives";
import {
  ENTITY_TYPE_META,
  RELATION_TYPE_META,
  type AssembledKnowledgeGraph,
  type DiagnosticView,
  type GraphEdge,
  type GraphNode,
} from "../../types/intelligence";

interface IntelligenceDetailPanelProps {
  graph: AssembledKnowledgeGraph;
  selectedNode: GraphNode | null;
  selectedEdge: GraphEdge | null;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onValidateRelation: (
    edge: GraphEdge,
    status: "validated" | "rejected",
    note?: string
  ) => Promise<void>;
  onValidateResolution: (
    node: GraphNode,
    status: "validated" | "rejected",
    note?: string
  ) => Promise<void>;
  onClearValidation: (targetId: string) => Promise<void>;
  diagnosticViews: DiagnosticView[];
  diagnosticsRunning: boolean;
  onOpenDiagnostic: (diagnosticId: string) => void;
  onDiagnoseProcedure: (popiId: string) => void;
}

function formatConfidenceLabel(conf: number, level: string): string {
  const pct = Math.round(conf * 100);
  const lvl =
    level === "alto" ? "Alta" : level === "medio" ? "Média" : "Baixa";
  return `${pct}% (${lvl})`;
}

function OriginBadge({ kind }: { kind: "documented" | "inferred" }) {
  if (kind === "documented") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
        <BookOpen className="w-3 h-3 text-slate-500" />
        Documentada
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
      <Sparkles className="w-3 h-3 text-indigo-600" />
      Inferida pela IA
    </span>
  );
}

function IntelligenceDetailPanel({
  graph,
  selectedNode,
  selectedEdge,
  onClose,
  onSelectNode,
  onSelectEdge,
  onValidateRelation,
  onValidateResolution,
  onClearValidation,
  diagnosticViews,
  diagnosticsRunning,
  onOpenDiagnostic,
  onDiagnoseProcedure,
}: IntelligenceDetailPanelProps) {
  const [validationNote, setValidationNote] = useState("");

  const { catalogo, carregando: catalogoCarregando } = useCatalogo();
  const entidadeDoCatalogo = useMemo(
    () => (selectedNode ? buscarEntidadeDoNo(catalogo, selectedNode) : null),
    [catalogo, selectedNode]
  );

  const relatedDiagnostics = useMemo(() => {
    if (!selectedNode) return [];
    return diagnosticViews.filter(
      (d) =>
        d.validation_status !== "rejected" &&
        d.doc.related_entity_keys.includes(selectedNode.id)
    );
  }, [diagnosticViews, selectedNode]);

  const directEdges = useMemo<GraphEdge[]>(() => {
    if (!selectedNode) return [];
    const list = graph.edgesByNodeId.get(selectedNode.id) || [];
    return [...list].sort(
      (a, b) => Number(b.is_cross_popi) - Number(a.is_cross_popi) || b.confidence - a.confidence
    );
  }, [graph.edgesByNodeId, selectedNode]);

  const associatedRisksAndImpacts = useMemo(() => {
    if (!selectedNode) return [];
    const items: Array<{
      id: string;
      kind: "risco" | "impacto" | "alerta" | "controle";
      title: string;
      detail: string;
      edgeId: string;
    }> = [];

    for (const edge of directEdges) {
      if (edge.validation_status === "rejected") continue;
      const otherName =
        edge.source === selectedNode.id ? edge.target_name : edge.source_name;
      const otherType =
        edge.source === selectedNode.id ? edge.target_type : edge.source_type;

      if (edge.relation_type === "POSSUI_RISCO" || otherType === "risco") {
        items.push({
          id: `risk-${edge.id}`,
          kind: "risco",
          title: otherName,
          detail: edge.description || edge.justification,
          edgeId: edge.id,
        });
      } else if (
        edge.relation_type === "POSSIVEL_REDUNDANCIA" ||
        edge.relation_type === "POSSIVEL_CONTRADICAO"
      ) {
        items.push({
          id: `alert-${edge.id}`,
          kind: "alerta",
          title: `${RELATION_TYPE_META[edge.relation_type].label}: ${otherName}`,
          detail: edge.justification || edge.description,
          edgeId: edge.id,
        });
      } else if (
        edge.relation_type === "IMPACTA" ||
        edge.relation_type === "DEPENDE_DE"
      ) {
        items.push({
          id: `impact-${edge.id}`,
          kind: "impacto",
          title: `${RELATION_TYPE_META[edge.relation_type].label}: ${otherName}`,
          detail: edge.description,
          edgeId: edge.id,
        });
      } else if (edge.relation_type === "MITIGA_RISCO" || otherType === "controle") {
        items.push({
          id: `ctrl-${edge.id}`,
          kind: "controle",
          title: otherName,
          detail: edge.description,
          edgeId: edge.id,
        });
      }
    }
    return items;
  }, [selectedNode, directEdges]);

  if (!selectedNode && !selectedEdge) return null;

  return (
    <aside
      className="w-96 max-w-full bg-white border-l border-slate-200 flex flex-col shrink-0 h-full overflow-hidden animate-fade-in"
      data-testid="intelligence-detail-panel"
    >
      {/* MODO 1: INSPEÇÃO DE ENTIDADE (NÓ) */}
      {selectedNode && (
        <>
          <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${ENTITY_TYPE_META[selectedNode.entity_type].badgeBg} ${ENTITY_TYPE_META[selectedNode.entity_type].badgeText} ${ENTITY_TYPE_META[selectedNode.entity_type].badgeBorder}`}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{
                      backgroundColor: ENTITY_TYPE_META[selectedNode.entity_type].color,
                    }}
                  />
                  {ENTITY_TYPE_META[selectedNode.entity_type].label}
                </span>

                {selectedNode.shared_across_popis && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200">
                    <GitFork className="w-3 h-3" />
                    {selectedNode.source_popi_ids.length} POPs conectados
                  </span>
                )}
              </div>

              <h3
                className="text-base font-black text-slate-900 leading-snug break-words"
                data-testid="detail-node-title"
              >
                {selectedNode.name}
              </h3>

              {selectedNode.aliases.length > 0 && (
                <p className="text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-600">Termos equivalentes:</span>{" "}
                  {selectedNode.aliases.join(" · ")}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0 cursor-pointer"
              title="Fechar detalhes"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <details
              className="group rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2"
              data-testid="detail-entity-type-definition"
            >
              <summary className="cursor-pointer text-[10px] font-black uppercase tracking-wider text-slate-500 select-none">
                O que é {ENTITY_TYPE_META[selectedNode.entity_type].label}?
              </summary>
              <EntityTypeHelp type={selectedNode.entity_type} detailed className="mt-2" />
            </details>

            {/* Descrição */}
            <section className="space-y-1.5">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Descrição Contextual
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-100 rounded-xl p-3">
                {selectedNode.description}
              </p>
            </section>

            <section className="space-y-2" data-testid="detail-catalogo">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Definição e validação
              </h4>
              {entidadeDoCatalogo ? (
                <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 space-y-3">
                  <BlocoDefinicaoEntidade entidade={entidadeDoCatalogo} />
                  <BlocoValidacaoEntidade entidade={entidadeDoCatalogo} />
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  {catalogoCarregando
                    ? "Carregando o catálogo..."
                    : "Esta entidade ainda não está no catálogo. Ela entra quando o POPI for analisado de novo."}
                </p>
              )}
            </section>

            {/* Revisão de equivalência semântica quando aplicável */}
            {selectedNode.resolution_id && (
              <section className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-indigo-900 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    Resolução de Entidades Equivalentes
                  </span>
                  {selectedNode.resolution_validation_status === "validated" && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                      Validada
                    </span>
                  )}
                </div>
                {selectedNode.resolution_justification && (
                  <p className="text-xs text-indigo-900/80 leading-relaxed">
                    {selectedNode.resolution_justification}
                  </p>
                )}
                <div className="flex items-center gap-2 pt-1">
                  {selectedNode.resolution_validation_status !== "validated" && (
                    <button
                      type="button"
                      onClick={() => onValidateResolution(selectedNode, "validated")}
                      className="inline-flex items-center gap-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg transition cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Confirmar Equivalência
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onValidateResolution(selectedNode, "rejected")}
                    className="inline-flex items-center gap-1 text-[11px] font-bold bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 px-2.5 py-1.5 rounded-lg transition cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Separar Entidades
                  </button>
                </div>
              </section>
            )}

            {/* Procedimentos relacionados com acesso direto */}
            <section className="space-y-2">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Procedimentos Relacionados ({selectedNode.related_popis.length})
              </h4>
              <div className="space-y-2">
                {selectedNode.related_popis.map((popi) => (
                  <div
                    key={popi.id}
                    className="p-3 rounded-xl border border-slate-200 bg-white hover:border-blue-300 transition space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-blue-600 truncate">
                        {popi.report_number}
                      </span>
                      <Link
                        to={ROUTES.mapeamentoPopi(popi.id)}
                        data-testid={`link-open-popi-${popi.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 px-2 py-1 rounded-lg transition shrink-0"
                      >
                        <span>Abrir POPI</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                    <p className="text-xs font-bold text-slate-800 leading-snug">
                      {popi.title}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {popi.secretaria_name} · {popi.department}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {(relatedDiagnostics.length > 0 || selectedNode.popi_id) && (
              <section className="space-y-2" data-testid="node-diagnostics-section">
                <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Diagnósticos Relacionados ({relatedDiagnostics.length})
                </h4>
                {relatedDiagnostics.map((d) => (
                  <button
                    key={d.doc.id}
                    type="button"
                    onClick={() => onOpenDiagnostic(d.doc.id)}
                    className="w-full text-left p-2.5 rounded-xl border border-slate-200 bg-white hover:border-blue-300 transition cursor-pointer"
                  >
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      {DIAGNOSTIC_CATEGORY_META[d.doc.category].label}
                    </p>
                    <p className="text-xs font-bold text-slate-800 leading-snug">{d.doc.title}</p>
                  </button>
                ))}
                {selectedNode.popi_id && (
                  <button
                    type="button"
                    data-testid="btn-diagnose-procedure"
                    disabled={diagnosticsRunning}
                    onClick={() => onDiagnoseProcedure(selectedNode.popi_id!)}
                    className="w-full inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Diagnosticar este procedimento
                  </button>
                )}
              </section>
            )}

            {/* Conexões diretas */}
            <section className="space-y-2">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Conexões Diretas ({directEdges.length})
              </h4>
              {directEdges.length === 0 ? (
                <p className="text-xs text-slate-400 italic">
                  Nenhuma conexão direta ativa.
                </p>
              ) : (
                <div className="space-y-2">
                  {directEdges.map((edge) => {
                    const isOutgoing = edge.source === selectedNode.id;
                    const neighborId = isOutgoing ? edge.target : edge.source;
                    const neighborName = isOutgoing
                      ? edge.target_name
                      : edge.source_name;
                    const relMeta = RELATION_TYPE_META[edge.relation_type];

                    return (
                      <div
                        key={edge.id}
                        data-testid="direct-connection-card"
                        data-origin-kind={edge.origin_kind}
                        className={`p-3 rounded-xl border transition space-y-2 ${
                          edge.validation_status === "rejected"
                            ? "border-rose-200 bg-rose-50/30 opacity-70"
                            : "border-slate-200 bg-slate-50/50 hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md">
                            {isOutgoing ? `→ ${relMeta.label}` : `← ${relMeta.label}`}
                          </span>
                          <OriginBadge kind={edge.origin_kind} />
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectNode(neighborId)}
                            className="text-xs font-bold text-slate-800 hover:text-blue-600 text-left truncate cursor-pointer"
                          >
                            {neighborName}
                          </button>

                          <button
                            type="button"
                            data-testid={`btn-inspect-edge-${edge.id}`}
                            onClick={() => onSelectEdge(edge.id)}
                            className="text-[11px] font-bold text-blue-600 hover:underline shrink-0 cursor-pointer"
                          >
                            Detalhes
                          </button>
                        </div>

                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {edge.description}
                        </p>

                        <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-200/60">
                          <span>
                            Confiança:{" "}
                            <strong className="text-slate-600">
                              {formatConfidenceLabel(edge.confidence, edge.confidence_level)}
                            </strong>
                          </span>
                          {edge.validation_status === "validated" && (
                            <span className="text-emerald-700 font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> Validada
                            </span>
                          )}
                          {edge.validation_status === "rejected" && (
                            <span className="text-rose-700 font-bold flex items-center gap-1">
                              <XCircle className="w-3 h-3" /> Rejeitada
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Riscos associados e possíveis impactos */}
            {associatedRisksAndImpacts.length > 0 && (
              <section className="space-y-2">
                <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Riscos e Possíveis Impactos ({associatedRisksAndImpacts.length})
                </h4>
                <div className="space-y-2">
                  {associatedRisksAndImpacts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectEdge(item.edgeId)}
                      className={`w-full text-left p-3 rounded-xl border space-y-1 transition cursor-pointer ${
                        item.kind === "risco" || item.kind === "alerta"
                          ? "bg-rose-50/50 border-rose-200 hover:bg-rose-50"
                          : item.kind === "controle"
                            ? "bg-emerald-50/50 border-emerald-200 hover:bg-emerald-50"
                            : "bg-amber-50/50 border-amber-200 hover:bg-amber-50"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                        {item.kind === "controle" ? (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        )}
                        <span>{item.title}</span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        {item.detail}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Evidências documentais */}
            <section className="space-y-2">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Evidências Documentais ({selectedNode.evidences.length})
              </h4>
              <div className="space-y-2">
                {selectedNode.evidences.map((ev, idx) => (
                  <div
                    key={`${ev.popi_id}-${idx}`}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-bold text-slate-600 truncate">
                        {ev.source_field}
                      </span>
                      <Link
                        to={ROUTES.mapeamentoPopi(ev.popi_id)}
                        className="font-mono font-bold text-blue-600 hover:underline shrink-0"
                      >
                        {ev.popi_report_number || ev.popi_title}
                      </Link>
                    </div>
                    <blockquote className="text-xs text-slate-700 border-l-2 border-blue-400 pl-2.5 italic leading-relaxed">
                      “{ev.snippet}”
                    </blockquote>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {/* MODO 2: INSPEÇÃO DE CONEXÃO / RELACIONAMENTO (ARESTA) */}
      {selectedEdge && (
        <>
          <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <OriginBadge kind={selectedEdge.origin_kind} />
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  Confiança:{" "}
                  {formatConfidenceLabel(
                    selectedEdge.confidence,
                    selectedEdge.confidence_level
                  )}
                </span>
              </div>

              <div
                className="text-sm font-black text-slate-900 leading-snug flex flex-wrap items-center gap-1.5"
                data-testid="detail-edge-title"
              >
                <button
                  type="button"
                  onClick={() => onSelectNode(selectedEdge.source)}
                  className="hover:text-blue-600 underline decoration-slate-300 cursor-pointer text-left"
                >
                  {selectedEdge.source_name}
                </button>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-extrabold uppercase">
                  <ArrowRight className="w-3 h-3" />
                  {RELATION_TYPE_META[selectedEdge.relation_type]?.label ||
                    selectedEdge.relation_type}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectNode(selectedEdge.target)}
                  className="hover:text-blue-600 underline decoration-slate-300 cursor-pointer text-left"
                >
                  {selectedEdge.target_name}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0 cursor-pointer"
              title="Fechar detalhes"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* Curadoria / Validação Humana */}
            <section
              className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              data-testid="edge-validation-box"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-600">
                  Validação Humana
                </span>
                {selectedEdge.validation_status === "validated" && (
                  <span
                    data-testid="badge-edge-validated"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2.5 py-0.5 rounded-full"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Validada
                  </span>
                )}
                {selectedEdge.validation_status === "rejected" && (
                  <span
                    data-testid="badge-edge-rejected"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-100 px-2.5 py-0.5 rounded-full"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Rejeitada
                  </span>
                )}
                {selectedEdge.validation_status === "pending" && (
                  <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                    Pendente de revisão
                  </span>
                )}
              </div>

              {selectedEdge.validated_by_name && (
                <p className="text-[11px] text-slate-500">
                  Registrado por <strong>{selectedEdge.validated_by_name}</strong>
                  {selectedEdge.validated_at
                    ? ` em ${new Date(selectedEdge.validated_at).toLocaleDateString("pt-BR")}`
                    : ""}
                  {selectedEdge.validation_note
                    ? ` — "${selectedEdge.validation_note}"`
                    : ""}
                </p>
              )}

              <input
                type="text"
                value={validationNote}
                onChange={(e) => setValidationNote(e.target.value)}
                placeholder="Observação opcional do revisor..."
                className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-blue-500"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="btn-validate-edge"
                  onClick={async () => {
                    await onValidateRelation(selectedEdge, "validated", validationNote);
                    setValidationNote("");
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2 px-3 rounded-xl transition cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Validar</span>
                </button>

                <button
                  type="button"
                  data-testid="btn-reject-edge"
                  onClick={async () => {
                    await onValidateRelation(selectedEdge, "rejected", validationNote);
                    setValidationNote("");
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold py-2 px-3 rounded-xl transition cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Rejeitar</span>
                </button>

                {selectedEdge.validation_status !== "pending" && (
                  <button
                    type="button"
                    data-testid="btn-reset-edge-validation"
                    onClick={() => onClearValidation(selectedEdge.validation_target_id)}
                    className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition cursor-pointer"
                    title="Restaurar status pendente"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </section>

            {/* Descrição e Justificativa */}
            <section className="space-y-2">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Descrição da Relação
              </h4>
              <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 border border-slate-100 rounded-xl p-3">
                {selectedEdge.description}
              </p>

              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400 pt-2">
                Justificativa Apresentada pela IA
              </h4>
              <p className="text-xs text-slate-600 leading-relaxed bg-indigo-50/40 border border-indigo-100 rounded-xl p-3">
                {selectedEdge.justification}
              </p>

              <p className="text-[11px] text-slate-400 pt-1">
                Última análise:{" "}
                <strong className="text-slate-600">
                  {new Date(selectedEdge.analyzed_at).toLocaleString("pt-BR")}
                </strong>
              </p>
            </section>

            {/* Procedimentos fundamentadores */}
            <section className="space-y-2">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Procedimentos que Fundamentam ({selectedEdge.related_popis.length})
              </h4>
              <div className="space-y-2">
                {selectedEdge.related_popis.map((popi) => (
                  <div
                    key={popi.id}
                    className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] font-bold text-blue-600 truncate">
                        {popi.report_number}
                      </div>
                      <div className="text-xs font-bold text-slate-800 truncate">
                        {popi.title}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {popi.secretaria_name} · {popi.department}
                      </div>
                    </div>

                    <Link
                      to={ROUTES.mapeamentoPopi(popi.id)}
                      data-testid={`edge-link-popi-${popi.id}`}
                      className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-2.5 py-1.5 rounded-lg transition shrink-0"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Acessar</span>
                    </Link>
                  </div>
                ))}
              </div>
            </section>

            {/* Trechos de evidência */}
            <section className="space-y-2">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Trechos Utilizados como Evidência ({selectedEdge.evidences.length})
              </h4>
              {selectedEdge.evidences.length === 0 ? (
                <p className="text-xs text-slate-400 italic">
                  Relação estrutural extraída dos metadados do procedimento.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedEdge.evidences.map((ev, idx) => (
                    <div
                      key={`${ev.popi_id}-${idx}`}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="font-bold text-slate-600">
                          {ev.source_field}
                        </span>
                        <span className="font-mono text-slate-500 truncate">
                          {ev.popi_report_number}
                        </span>
                      </div>
                      <blockquote className="text-xs text-slate-700 border-l-2 border-indigo-400 pl-2.5 italic leading-relaxed">
                        “{ev.snippet}”
                      </blockquote>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </aside>
  );
}

export default memo(IntelligenceDetailPanel);
