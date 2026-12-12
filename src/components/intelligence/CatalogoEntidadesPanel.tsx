import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Clock, ExternalLink, RefreshCw, Search, XCircle } from "lucide-react";
import { usePopiData } from "../../contexts/PopiDataContext";
import { carregarCatalogoDaOrganizacao } from "../../firebaseCatalogo";
import { Link } from "../../router";
import { ROUTES } from "../../constants/routes";
import { ENTITY_TYPE_META, KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade } from "../../types/catalogo";
import { contarPendentes, emptyCatalogoPorTipo } from "../../utils/catalogoEntidades";
import { normalizePlainText } from "../../utils/entityNormalization";

const STATUS_VISUAL: Record<
  StatusValidacaoEntidade,
  { rotulo: string; classes: string; Icone: React.ComponentType<{ className?: string }> }
> = {
  pendente: { rotulo: "A validar", classes: "bg-amber-50 text-amber-800 border-amber-200", Icone: Clock },
  validada: { rotulo: "Validada", classes: "bg-emerald-50 text-emerald-800 border-emerald-200", Icone: CheckCircle2 },
  rejeitada: { rotulo: "Rejeitada", classes: "bg-rose-50 text-rose-800 border-rose-200", Icone: XCircle },
};

function textoDoTipo(tipo: KnowledgeEntityType): string {
  return tipo === "entrada_saida" ? "Entradas e saídas" : ENTITY_TYPE_META[tipo].pluralLabel;
}

export default function CatalogoEntidadesPanel() {
  const { organizacaoAtiva, userProfile, membroAtivo, visiblePopis, formSecretarias } = usePopiData();
  const organizacaoId = organizacaoAtiva?.id || null;

  const [catalogo, setCatalogo] = useState<CatalogoPorTipo>(emptyCatalogoPorTipo);
  const [carregando, setCarregando] = useState(true);
  const [tiposComFalha, setTiposComFalha] = useState<string[]>([]);
  const [tipoAtivo, setTipoAtivo] = useState<KnowledgeEntityType>("procedimento");
  const [busca, setBusca] = useState("");
  const [abertas, setAbertas] = useState<Record<string, boolean>>({});

  const recarregar = useCallback(async () => {
    if (!organizacaoId) return;
    setCarregando(true);
    try {
      const resultado = await carregarCatalogoDaOrganizacao(organizacaoId, userProfile, membroAtivo);
      setCatalogo(resultado.catalogo);
      setTiposComFalha(resultado.tiposComFalha);
    } finally {
      setCarregando(false);
    }
  }, [organizacaoId, userProfile, membroAtivo]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  const popisPorId = useMemo(() => new Map(visiblePopis.map((p) => [p.id, p])), [visiblePopis]);
  const secretariasPorId = useMemo(() => new Map(formSecretarias.map((s) => [s.id, s.name])), [formSecretarias]);

  const filtradas = useMemo(() => {
    const termo = normalizePlainText(busca);
    const lista = catalogo[tipoAtivo].filter((e) => e.status_registro === "ativo");
    if (!termo) return lista;
    return lista.filter((e) =>
      [e.nome, e.definicao, ...(e.sinonimos || [])].some((t) => normalizePlainText(t).includes(termo))
    );
  }, [catalogo, tipoAtivo, busca]);

  const total = useMemo(
    () => KNOWLEDGE_ENTITY_TYPES.reduce((acc, t) => acc + catalogo[t].length, 0),
    [catalogo]
  );

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-slate-50" data-testid="catalogo-entidades">
      <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white overflow-y-auto p-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-2 mb-2">Tipos</p>
        <ul className="flex lg:flex-col gap-1 overflow-x-auto">
          {KNOWLEDGE_ENTITY_TYPES.map((tipo) => {
            const lista = catalogo[tipo];
            const pendentes = contarPendentes(lista);
            const ativo = tipo === tipoAtivo;
            return (
              <li key={tipo} className="shrink-0">
                <button
                  type="button"
                  data-testid={`catalogo-tipo-${tipo}`}
                  title={ENTITY_TYPE_META[tipo].description}
                  onClick={() => setTipoAtivo(tipo)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition ${
                    ativo ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span>{textoDoTipo(tipo)}</span>
                  <span className={`font-mono text-[11px] ${ativo ? "text-slate-300" : "text-slate-500"}`}>
                    {lista.length}
                    {pendentes > 0 ? ` · ${pendentes} a validar` : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <section className="flex-1 overflow-y-auto p-4 lg:p-6 space-y-4">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">{textoDoTipo(tipoAtivo)}</h2>
            <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">{ENTITY_TYPE_META[tipoAtivo].description}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar pelo nome ou definição"
                data-testid="catalogo-busca"
                className="h-8 w-56 pl-8 pr-2 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
            <button
              type="button"
              onClick={() => void recarregar()}
              disabled={carregando}
              data-testid="catalogo-recarregar"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${carregando ? "animate-spin" : ""}`} />
              Atualizar
            </button>
          </div>
        </header>

        {tiposComFalha.length > 0 && (
          <p className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-800 px-3 py-2">
            Alguns tipos não puderam ser carregados agora. Tente atualizar daqui a pouco.
          </p>
        )}

        {!carregando && total === 0 && (
          <p
            className="text-sm rounded-xl border border-dashed border-slate-300 bg-white text-slate-600 px-4 py-6"
            data-testid="catalogo-vazio-geral"
          >
            O catálogo ainda está vazio. Ele é preenchido a cada procedimento analisado: use o botão de análise na aba
            Grafo e as entidades aparecem aqui.
          </p>
        )}

        {!carregando && total > 0 && filtradas.length === 0 && (
          <p className="text-sm text-slate-500" data-testid="catalogo-vazio-tipo">
            Nenhuma entidade encontrada neste tipo.
          </p>
        )}

        <ul className="space-y-2">
          {filtradas.map((ent) => (
            <CartaoEntidade
              key={`${ent.tipo}:${ent.id}`}
              entidade={ent}
              aberta={!!abertas[`${ent.tipo}:${ent.id}`]}
              onAlternar={() =>
                setAbertas((prev) => ({ ...prev, [`${ent.tipo}:${ent.id}`]: !prev[`${ent.tipo}:${ent.id}`] }))
              }
              popisPorId={popisPorId}
              secretariasPorId={secretariasPorId}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

interface CartaoEntidadeProps {
  entidade: EntidadeCatalogo;
  aberta: boolean;
  onAlternar: () => void;
  popisPorId: Map<string, { id: string; title: string; report_number: string }>;
  secretariasPorId: Map<string, string>;
}

function CartaoEntidade({ entidade, aberta, onAlternar, popisPorId, secretariasPorId }: CartaoEntidadeProps) {
  const visual = STATUS_VISUAL[entidade.validacao?.status || "pendente"];
  const Icone = visual.Icone;
  const popisVisiveis = entidade.popi_ids.map((id) => popisPorId.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
  const definicao = entidade.tipo === "procedimento" ? entidade.resumo : entidade.definicao;
  const secretarias = entidade.secretaria_ids.map((id) => secretariasPorId.get(id) || null).filter(Boolean) as string[];

  return (
    <li
      className="rounded-xl border border-slate-200 bg-white p-3"
      data-testid={`catalogo-entidade-${entidade.tipo}-${entidade.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 break-words">{entidade.nome}</p>
          {entidade.sinonimos.length > 0 && (
            <p className="text-[11px] text-slate-500 mt-0.5">Também aparece como: {entidade.sinonimos.join(", ")}</p>
          )}
        </div>
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${visual.classes}`}
        >
          <Icone className="w-3 h-3" />
          {visual.rotulo}
        </span>
      </div>

      {definicao ? (
        <p className="text-xs text-slate-700 mt-2 leading-relaxed">
          {definicao}
          {entidade.definicao_origem === "ia" && (
            <span className="ml-1.5 text-[10px] font-bold text-slate-500">(sugerida pela IA)</span>
          )}
        </p>
      ) : (
        <p className="text-xs text-slate-400 mt-2 italic">Ainda sem definição.</p>
      )}

      <button
        type="button"
        onClick={onAlternar}
        className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
      >
        {aberta ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        Aparece em {entidade.total_popis} {entidade.total_popis === 1 ? "POPI" : "POPIs"}
      </button>

      {aberta && (
        <div className="mt-2 space-y-1.5">
          {secretarias.length > 0 && (
            <p className="text-[11px] text-slate-500">Secretarias: {secretarias.join(", ")}</p>
          )}
          {popisVisiveis.length === 0 ? (
            <p className="text-[11px] text-slate-500">Nenhum dos POPIs que citam esta entidade está disponível para você.</p>
          ) : (
            popisVisiveis.map((popi) => (
              <div
                key={popi.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-100 px-2 py-1.5"
              >
                <span className="text-xs text-slate-800 truncate">
                  <span className="font-mono text-[11px] font-bold text-blue-600 mr-1.5">{popi.report_number}</span>
                  {popi.title}
                </span>
                <Link
                  to={ROUTES.mapeamentoPopi(popi.id)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 shrink-0"
                >
                  Abrir <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            ))
          )}
        </div>
      )}
    </li>
  );
}
