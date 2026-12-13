import React, { useCallback, useMemo, useState } from "react";
import { CheckCircle2, ListChecks, RefreshCw, Search, X } from "lucide-react";
import { usePopiData } from "../../contexts/PopiDataContext";
import { useCatalogo } from "../../contexts/CatalogoContext";
import { usePopIntelligence } from "../../contexts/PopIntelligenceContext";
import { STATUS_VISUAL } from "./EntidadeCatalogoAcoes";
import DetalheEntidadeCatalogo from "./DetalheEntidadeCatalogo";
import { ENTITY_TYPE_META, KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade } from "../../types/catalogo";
import { contarPendentes } from "../../utils/catalogoEntidades";
import { normalizePlainText } from "../../utils/entityNormalization";
import {
  abrirNoHistorico,
  comecarHistorico,
  contarLigacoesVisiveis,
  ligacoesDaEntidade,
  mesmaRef,
  montarIndiceDeLigacoes,
  voltarNoHistorico,
  type RefDeNavegacao,
} from "../../utils/explorarCatalogo";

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

function acharNoCatalogo(catalogo: CatalogoPorTipo, ref: RefDeNavegacao | null): EntidadeCatalogo | null {
  if (!ref) return null;
  return (catalogo[ref.tipo as KnowledgeEntityType] || []).find((e) => e.id === ref.id) || null;
}

export default function CatalogoEntidadesPanel() {
  const { visiblePopis, formSecretarias, organizacaoAtiva } = usePopiData();
  const { catalogo, carregando, tiposComFalha, recarregar, podeValidar, validar, ocupado, erro, limparErro, desfazerFusao } =
    useCatalogo();
  const { recarregarRelacoes, relacoes } = usePopIntelligence();

  const [tipoAtivo, setTipoAtivo] = useState<KnowledgeEntityType>("procedimento");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<FiltroStatus>("todas");
  const [modoLote, setModoLote] = useState(false);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [historico, setHistorico] = useState<RefDeNavegacao[]>([]);
  const [ultimaFusao, setUltimaFusao] = useState<{ registro: EntidadeCatalogo; fica: EntidadeCatalogo } | null>(null);
  const [mensagemFusao, setMensagemFusao] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);

  const popisPorId = useMemo(() => new Map(visiblePopis.map((p) => [p.id, p])), [visiblePopis]);
  const secretariasPorId = useMemo(() => new Map(formSecretarias.map((s) => [s.id, s.name])), [formSecretarias]);
  const indiceDeLigacoes = useMemo(
    () => montarIndiceDeLigacoes(catalogo, relacoes, organizacaoAtiva?.id),
    [catalogo, relacoes, organizacaoAtiva?.id]
  );

  const refAberta = historico.length > 0 ? historico[historico.length - 1] : null;
  const entidadeAberta = acharNoCatalogo(catalogo, refAberta);
  const refAnterior = historico.length > 1 ? historico[historico.length - 2] : null;
  const entidadeAnterior = acharNoCatalogo(catalogo, refAnterior);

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
  const algumaValidavel = useMemo(() => filtradas.some((e) => podeValidar(e)), [filtradas, podeValidar]);

  const alternarMarca = (e: EntidadeCatalogo) =>
    setMarcadas((prev) => {
      const proximo = new Set(prev);
      if (proximo.has(chave(e))) proximo.delete(chave(e));
      else proximo.add(chave(e));
      return proximo;
    });

  const sairDoModoLote = () => {
    setModoLote(false);
    setMarcadas(new Set());
  };

  const abrirDaLista = (e: EntidadeCatalogo) => setHistorico(comecarHistorico({ tipo: e.tipo, id: e.id }));

  const abrirPorLigacao = useCallback((ref: RefDeNavegacao) => {
    setHistorico((atual) => abrirNoHistorico(atual, ref));
    if ((KNOWLEDGE_ENTITY_TYPES as readonly string[]).includes(ref.tipo)) setTipoAtivo(ref.tipo as KnowledgeEntityType);
  }, []);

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

      <section
        className={`flex-1 overflow-y-auto p-4 lg:p-6 space-y-4 min-w-0 ${refAberta ? "hidden lg:block" : ""}`}
        data-testid="catalogo-lista"
      >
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
          {algumaValidavel && !modoLote && (
            <button
              type="button"
              data-testid="catalogo-modo-lote"
              onClick={() => setModoLote(true)}
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
            >
              <ListChecks className="w-3.5 h-3.5" />
              Validar várias de uma vez
            </button>
          )}
          {modoLote && validaveisNaLista.length > 0 && (
            <button
              type="button"
              data-testid="catalogo-marcar-todas"
              onClick={() => setMarcadas(new Set(validaveisNaLista.map(chave)))}
              className="ml-auto text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
            >
              Marcar as {validaveisNaLista.length} que ainda não estão validadas
            </button>
          )}
          {modoLote && (
            <button
              type="button"
              data-testid="catalogo-sair-lote"
              onClick={sairDoModoLote}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Sair da validação em lote
            </button>
          )}
        </div>

        {modoLote && escolhidas.length > 0 && (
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

        <ul className="space-y-1.5">
          {filtradas.map((ent) => (
            <LinhaEntidade
              key={chave(ent)}
              entidade={ent}
              selecionada={mesmaRef(refAberta, { tipo: ent.tipo, id: ent.id })}
              duplicata={!!ent.possivel_duplicata_de && duplicataAindaValeAviso(ent, catalogo)}
              relacoes={contarLigacoesVisiveis(indiceDeLigacoes, ent)}
              marcada={marcadas.has(chave(ent))}
              onMarcar={modoLote && podeValidar(ent) ? () => alternarMarca(ent) : undefined}
              onAbrir={() => abrirDaLista(ent)}
            />
          ))}
        </ul>
      </section>

      {refAberta && (
        <aside
          className="fixed inset-0 z-30 bg-white overflow-y-auto p-4 lg:static lg:inset-auto lg:z-auto lg:w-[26rem] xl:w-[30rem] lg:shrink-0 lg:border-l lg:border-slate-200"
          data-testid="catalogo-detalhe-painel"
        >
          {entidadeAberta ? (
            <DetalheEntidadeCatalogo
              key={`${entidadeAberta.tipo}:${entidadeAberta.id}`}
              entidade={entidadeAberta}
              anterior={entidadeAnterior}
              catalogo={catalogo}
              ligacoes={ligacoesDaEntidade(indiceDeLigacoes, entidadeAberta)}
              popisPorId={popisPorId}
              secretariasPorId={secretariasPorId}
              aoAbrir={abrirPorLigacao}
              aoVoltar={() => setHistorico((h) => voltarNoHistorico(h))}
              aoFechar={() => setHistorico([])}
              aoIrParaTipo={(tipo) => {
                setTipoAtivo(tipo);
                setHistorico([]);
              }}
              aoFundir={(resultado) => {
                setMensagemFusao(null);
                setUltimaFusao({ registro: resultado.duplicado, fica: resultado.fica });
                setHistorico(comecarHistorico({ tipo: resultado.fica.tipo, id: resultado.fica.id }));
                void recarregarRelacoes();
              }}
              aoDesfazer={() => void recarregarRelacoes()}
            />
          ) : (
            <div className="space-y-3" data-testid="detalhe-indisponivel">
              <button
                type="button"
                aria-label="Fechar detalhe"
                onClick={() => setHistorico([])}
                className="p-1 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <p className="text-sm text-slate-600">Esta entidade não está disponível para você.</p>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}

interface LinhaEntidadeProps {
  entidade: EntidadeCatalogo;
  selecionada: boolean;
  duplicata: boolean;
  relacoes: number;
  marcada: boolean;
  onMarcar?: () => void;
  onAbrir: () => void;
}

function LinhaEntidade({ entidade, selecionada, duplicata, relacoes, marcada, onMarcar, onAbrir }: LinhaEntidadeProps) {
  const visual = STATUS_VISUAL[entidade.validacao?.status || "pendente"];
  const Icone = visual.Icone;
  const sinonimos = entidade.sinonimos.slice(0, 3);

  return (
    <li
      className={`rounded-xl border bg-white p-2.5 flex items-start gap-2.5 ${
        selecionada ? "border-blue-400 ring-2 ring-blue-100" : "border-slate-200"
      }`}
      data-testid={`catalogo-entidade-${entidade.tipo}-${entidade.id}`}
    >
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
      <button
        type="button"
        onClick={onAbrir}
        aria-pressed={selecionada}
        data-testid={`catalogo-abrir-${entidade.tipo}-${entidade.id}`}
        className="flex-1 min-w-0 text-left cursor-pointer"
      >
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-bold text-slate-900 break-words">{entidade.nome}</p>
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${visual.classes}`}
          >
            <Icone className="w-3 h-3" />
            {visual.rotulo}
          </span>
        </div>
        {sinonimos.length > 0 && (
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">Também aparece como: {sinonimos.join(", ")}</p>
        )}
        <p className="text-[11px] text-slate-500 mt-0.5">
          {entidade.total_popis} {entidade.total_popis === 1 ? "POPI" : "POPIs"} · {relacoes}{" "}
          {relacoes === 1 ? "relação" : "relações"}
          {duplicata && (
            <span
              className="ml-2 font-bold text-amber-800"
              data-testid={`catalogo-duplicata-${entidade.tipo}-${entidade.id}`}
            >
              Possível duplicata
            </span>
          )}
        </p>
      </button>
    </li>
  );
}
