import React, { useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ExternalLink, GitMerge, RefreshCw, Search, X } from "lucide-react";
import { usePopiData } from "../../contexts/PopiDataContext";
import { useCatalogo } from "../../contexts/CatalogoContext";
import type { ResultadoFusao } from "../../firebaseFusaoCore";
import { usePopIntelligence } from "../../contexts/PopIntelligenceContext";
import { BlocoDefinicaoEntidade, BlocoValidacaoEntidade, MudarTipoEntidade, STATUS_VISUAL } from "./EntidadeCatalogoAcoes";
import { DesfazerFusaoEntidade, FundirEntidade } from "./FusaoEntidadeAcoes";
import { Link } from "../../router";
import { ROUTES } from "../../constants/routes";
import { ENTITY_TYPE_META, KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade } from "../../types/catalogo";
import { contarPendentes } from "../../utils/catalogoEntidades";
import { normalizePlainText } from "../../utils/entityNormalization";

type FiltroStatus = "todas" | "duplicata" | StatusValidacaoEntidade;

const FILTROS: Array<{ id: FiltroStatus; rotulo: string }> = [
  { id: "todas", rotulo: "Todas" },
  { id: "pendente", rotulo: "A validar" },
  { id: "validada", rotulo: "Validadas" },
  { id: "rejeitada", rotulo: "Rejeitadas" },
  { id: "duplicata", rotulo: "Possíveis duplicatas" },
];

/** O aviso some quando a entidade apontada já foi fundida, arquivada ou movida. */
function duplicataAindaValeAviso(entidade: EntidadeCatalogo, catalogo: CatalogoPorTipo): boolean {
  const alvo = entidade.possivel_duplicata_de;
  if (!alvo) return false;
  const doTipo = catalogo[(alvo.tipo || entidade.tipo) as KnowledgeEntityType] || [];
  const encontrada = doTipo.find((e) => e.id === alvo.id);
  return !encontrada || encontrada.status_registro === "ativo";
}

function textoDoTipo(tipo: KnowledgeEntityType): string {
  return tipo === "entrada_saida" ? "Entradas e saídas" : ENTITY_TYPE_META[tipo].pluralLabel;
}

export default function CatalogoEntidadesPanel() {
  const { visiblePopis, formSecretarias } = usePopiData();
  const {
    catalogo,
    carregando,
    tiposComFalha,
    recarregar,
    podeValidar,
    validar,
    ocupado,
    erro,
    limparErro,
    descartarDuplicata,
    desfazerFusao,
  } = useCatalogo();
  const { recarregarRelacoes } = usePopIntelligence();

  const [tipoAtivo, setTipoAtivo] = useState<KnowledgeEntityType>("procedimento");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<FiltroStatus>("todas");
  const [abertas, setAbertas] = useState<Record<string, boolean>>({});
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [sugestoes, setSugestoes] = useState<Record<string, string>>({});
  const [ultimaFusao, setUltimaFusao] = useState<{ registro: EntidadeCatalogo; fica: EntidadeCatalogo } | null>(null);
  const [mensagemFusao, setMensagemFusao] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);

  const popisPorId = useMemo(() => new Map(visiblePopis.map((p) => [p.id, p])), [visiblePopis]);
  const secretariasPorId = useMemo(() => new Map(formSecretarias.map((s) => [s.id, s.name])), [formSecretarias]);

  const filtradas = useMemo(() => {
    const termo = normalizePlainText(busca);
    const lista = catalogo[tipoAtivo].filter(
      (e) =>
        e.status_registro === "ativo" &&
        (filtro === "todas" ||
          (filtro === "duplicata" ? duplicataAindaValeAviso(e, catalogo) : (e.validacao?.status || "pendente") === filtro))
    );
    if (!termo) return lista;
    return lista.filter((e) =>
      [e.nome, e.definicao, ...(e.sinonimos || [])].some((t) => normalizePlainText(t).includes(termo))
    );
  }, [catalogo, tipoAtivo, busca, filtro]);

  const chave = (e: EntidadeCatalogo) => `${e.tipo}:${e.id}`;
  const validaveisNaLista = useMemo(
    () => filtradas.filter((e) => podeValidar(e) && (e.validacao?.status || "pendente") !== "validada"),
    [filtradas, podeValidar]
  );
  const escolhidas = useMemo(
    () => filtradas.filter((e) => marcadas.has(chave(e)) && podeValidar(e)),
    [filtradas, marcadas, podeValidar]
  );

  const alternarMarca = (e: EntidadeCatalogo) =>
    setMarcadas((prev) => {
      const proximo = new Set(prev);
      if (proximo.has(chave(e))) proximo.delete(chave(e));
      else proximo.add(chave(e));
      return proximo;
    });

  const desfazerUltimaFusao = async () => {
    if (!ultimaFusao) return;
    const resultado = await desfazerFusao(ultimaFusao.registro);
    if (resultado.ok === false) {
      setMensagemFusao({ tom: "erro", texto: resultado.motivo });
      return;
    }
    setUltimaFusao(null);
    setMensagemFusao({ tom: "ok", texto: `Fusão desfeita: "${resultado.restaurado.nome}" voltou a existir separada.` });
    await recarregarRelacoes();
  };

  const validarEscolhidas = async () => {
    const ok = await validar(escolhidas, "validar");
    if (ok) setMarcadas(new Set());
  };

  const total = useMemo(
    () => KNOWLEDGE_ENTITY_TYPES.reduce((acc, t) => acc + catalogo[t].filter((e) => e.status_registro === "ativo").length, 0),
    [catalogo]
  );

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-slate-50" data-testid="catalogo-entidades">
      <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white overflow-y-auto p-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-2 mb-2">Tipos</p>
        <ul className="flex lg:flex-col gap-1 overflow-x-auto">
          {KNOWLEDGE_ENTITY_TYPES.map((tipo) => {
            const lista = catalogo[tipo].filter((e) => e.status_registro === "ativo");
            const pendentes = contarPendentes(lista);
            const ativo = tipo === tipoAtivo;
            return (
              <li key={tipo} className="shrink-0">
                <button
                  type="button"
                  data-testid={`catalogo-tipo-${tipo}`}
                  title={ENTITY_TYPE_META[tipo].description}
                  onClick={() => {
                    setTipoAtivo(tipo);
                    setMarcadas(new Set());
                  }}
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

        <div className="flex flex-wrap items-center gap-2" data-testid="catalogo-filtros">
          {FILTROS.map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`catalogo-filtro-${f.id}`}
              aria-pressed={filtro === f.id}
              onClick={() => {
                setFiltro(f.id);
                setMarcadas(new Set());
              }}
              className={`h-7 px-3 rounded-full text-[11px] font-bold border cursor-pointer transition ${
                filtro === f.id
                  ? "bg-slate-900 border-slate-900 text-white"
                  : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {f.rotulo}
            </button>
          ))}
          {validaveisNaLista.length > 0 && (
            <button
              type="button"
              data-testid="catalogo-marcar-todas"
              onClick={() => setMarcadas(new Set(validaveisNaLista.map(chave)))}
              className="ml-auto text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
            >
              Marcar as {validaveisNaLista.length} que ainda não estão validadas
            </button>
          )}
        </div>

        {escolhidas.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2"
            data-testid="catalogo-lote"
          >
            <span className="text-xs font-bold text-emerald-900">
              {escolhidas.length} {escolhidas.length === 1 ? "marcada" : "marcadas"}
            </span>
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void validarEscolhidas()}
              data-testid="catalogo-validar-lote"
              className="inline-flex items-center gap-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Validar selecionadas
            </button>
            <button
              type="button"
              onClick={() => setMarcadas(new Set())}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Limpar seleção
            </button>
          </div>
        )}

        {ultimaFusao && (
          <div
            className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"
            data-testid="catalogo-fusao-feita"
          >
            <span className="text-xs text-amber-950">
              <span className="font-bold">Fusão feita.</span> "{ultimaFusao.registro.nome}" agora é um nome de "{ultimaFusao.fica.nome}".
            </span>
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void desfazerUltimaFusao()}
              data-testid="catalogo-desfazer-ultima-fusao"
              className="text-[11px] font-bold text-amber-950 underline cursor-pointer disabled:opacity-50"
            >
              Desfazer
            </button>
            <button
              type="button"
              aria-label="Fechar aviso"
              onClick={() => setUltimaFusao(null)}
              className="ml-auto text-amber-900 hover:text-amber-950 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {mensagemFusao && (
          <p
            className={`text-xs rounded-lg border px-3 py-2 ${
              mensagemFusao.tom === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
            role={mensagemFusao.tom === "erro" ? "alert" : "status"}
            data-testid="catalogo-fusao-mensagem"
          >
            {mensagemFusao.texto}{" "}
            <button type="button" onClick={() => setMensagemFusao(null)} className="font-bold underline cursor-pointer">
              Fechar
            </button>
          </p>
        )}

        {erro && !escolhidas.length && (
          <p className="text-xs rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2" role="alert">
            {erro}{" "}
            <button type="button" onClick={limparErro} className="font-bold underline cursor-pointer">
              Fechar
            </button>
          </p>
        )}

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
              key={chave(ent)}
              entidade={ent}
              marcada={marcadas.has(chave(ent))}
              onMarcar={podeValidar(ent) ? () => alternarMarca(ent) : undefined}
              aberta={!!abertas[chave(ent)]}
              onAlternar={() =>
                setAbertas((prev) => ({ ...prev, [chave(ent)]: !prev[chave(ent)] }))
              }
              popisPorId={popisPorId}
              secretariasPorId={secretariasPorId}
              duplicataValida={duplicataAindaValeAviso(ent, catalogo)}
              onDescartarDuplicata={
                ent.possivel_duplicata_de && podeValidar(ent) ? () => void descartarDuplicata(ent) : undefined
              }
              sugestaoDeFusao={sugestoes[chave(ent)] || null}
              onSugerirFusao={() => {
                setSugestoes((prev) => ({ ...prev, [chave(ent)]: ent.possivel_duplicata_de?.id || "" }));
                setAbertas((prev) => ({ ...prev, [chave(ent)]: true }));
              }}
              onFundiu={(resultado) => {
                setMensagemFusao(null);
                setUltimaFusao({ registro: resultado.duplicado, fica: resultado.fica });
                void recarregarRelacoes();
              }}
              onDesfez={() => void recarregarRelacoes()}
              ocupado={ocupado}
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
  marcada: boolean;
  onMarcar?: () => void;
  onAlternar: () => void;
  popisPorId: Map<string, { id: string; title: string; report_number: string }>;
  secretariasPorId: Map<string, string>;
  onDescartarDuplicata?: () => void;
  duplicataValida: boolean;
  sugestaoDeFusao: string | null;
  onSugerirFusao: () => void;
  onFundiu: (resultado: Extract<ResultadoFusao, { ok: true }>) => void;
  onDesfez: () => void;
  ocupado: boolean;
}

function CartaoEntidade({
  entidade,
  aberta,
  marcada,
  onMarcar,
  onAlternar,
  popisPorId,
  secretariasPorId,
  onDescartarDuplicata,
  duplicataValida,
  sugestaoDeFusao,
  onSugerirFusao,
  onFundiu,
  onDesfez,
  ocupado,
}: CartaoEntidadeProps) {
  const { candidatosParaFundir } = useCatalogo();
  const podeFundirComSugerida =
    !!entidade.possivel_duplicata_de && candidatosParaFundir(entidade).some((c) => c.id === entidade.possivel_duplicata_de?.id);
  const visual = STATUS_VISUAL[entidade.validacao?.status || "pendente"];
  const Icone = visual.Icone;
  const popisVisiveis = entidade.popi_ids.map((id) => popisPorId.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
  const secretarias = entidade.secretaria_ids.map((id) => secretariasPorId.get(id) || null).filter(Boolean) as string[];

  return (
    <li
      className="rounded-xl border border-slate-200 bg-white p-3"
      data-testid={`catalogo-entidade-${entidade.tipo}-${entidade.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex items-start gap-2.5">
          {onMarcar && (
            <input
              type="checkbox"
              checked={marcada}
              onChange={onMarcar}
              aria-label={`Marcar ${entidade.nome}`}
              data-testid={`catalogo-marcar-${entidade.tipo}-${entidade.id}`}
              className="mt-1 h-3.5 w-3.5 cursor-pointer"
            />
          )}
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 break-words">{entidade.nome}</p>
            {entidade.sinonimos.length > 0 && (
              <p className="text-[11px] text-slate-500 mt-0.5">Também aparece como: {entidade.sinonimos.join(", ")}</p>
            )}
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${visual.classes}`}
        >
          <Icone className="w-3 h-3" />
          {visual.rotulo}
        </span>
      </div>

      {entidade.possivel_duplicata_de && duplicataValida && (
        <div
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5"
          data-testid={`catalogo-duplicata-${entidade.tipo}-${entidade.id}`}
        >
          <p className="text-[11px] text-amber-900">
            <span className="font-bold">Possível duplicata.</span>{" "}
            {entidade.possivel_duplicata_de.motivo ||
              `Pode ser a mesma coisa que "${entidade.possivel_duplicata_de.nome || entidade.possivel_duplicata_de.id}".`}
          </p>
          {podeFundirComSugerida && (
            <button
              type="button"
              disabled={ocupado}
              onClick={onSugerirFusao}
              data-testid={`catalogo-fundir-sugerida-${entidade.tipo}-${entidade.id}`}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-950 underline cursor-pointer disabled:opacity-50"
            >
              <GitMerge className="w-3 h-3" />
              Fundir
            </button>
          )}
          {onDescartarDuplicata && (
            <button
              type="button"
              disabled={ocupado}
              onClick={onDescartarDuplicata}
              data-testid={`catalogo-sao-diferentes-${entidade.tipo}-${entidade.id}`}
              className="text-[11px] font-bold text-amber-900 underline cursor-pointer disabled:opacity-50"
            >
              São diferentes
            </button>
          )}
        </div>
      )}

      <BlocoDefinicaoEntidade entidade={entidade} className="mt-2" />

      <button
        type="button"
        onClick={onAlternar}
        data-testid={`catalogo-detalhes-${entidade.tipo}-${entidade.id}`}
        className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
      >
        {aberta ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        Validação e POPIs ({entidade.total_popis})
      </button>

      {aberta && (
        <div className="mt-2 space-y-3">
          <BlocoValidacaoEntidade entidade={entidade} />
          <MudarTipoEntidade entidade={entidade} />
          <FundirEntidade entidade={entidade} sugestaoId={sugestaoDeFusao} aoFundir={onFundiu} />
          <DesfazerFusaoEntidade entidade={entidade} aoDesfazer={onDesfez} />
          {secretarias.length > 0 && (
            <p className="text-[11px] text-slate-500">Secretarias: {secretarias.join(", ")}</p>
          )}
          <p className="text-[11px] font-bold text-slate-600">
            Aparece em {entidade.total_popis} {entidade.total_popis === 1 ? "POPI" : "POPIs"}
          </p>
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
