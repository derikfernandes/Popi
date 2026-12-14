import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, LayoutList, ListChecks, RefreshCw, Search, Table2, X } from "lucide-react";
import { useLocation, useNavigate } from "../../router";
import { usePopiData } from "../../contexts/PopiDataContext";
import { useCatalogo } from "../../contexts/CatalogoContext";
import { usePopIntelligence } from "../../contexts/PopIntelligenceContext";
import { STATUS_VISUAL } from "./EntidadeCatalogoAcoes";
import DetalheEntidadeCatalogo from "./DetalheEntidadeCatalogo";
import VisaoGeralCatalogo, { type AtalhoDeFiltro } from "./VisaoGeralCatalogo";
import FiltroMinimoLigacoes from "./FiltroMinimoLigacoes";
import { useRegrasLigacoes } from "../../hooks/useRegrasLigacoes";
import { contarLigacoesAtivas, passaRegrasDeLigacoes, regrasDeLigacoesLigadas } from "../../utils/minimoLigacoes";
import DuplicatasDoCatalogo from "./DuplicatasDoCatalogo";
import HistoricoDoCatalogo from "./HistoricoDoCatalogo";
import type { ResultadoFusao } from "../../firebaseFusaoCore";
import {
  filtrarParesPorMinimoDeLigacoes,
  historicoDoCatalogo,
  paresDeDuplicatas,
  resumoPorTipo,
  type FiltroDoHistorico,
} from "../../utils/visaoCatalogo";
import { linkDoCatalogo, lerLinkDeEntidade, montarLinkDeEntidade } from "../../utils/linkEntidade";
import { fraseDoDesfazerSobreDefinicao } from "../../utils/definicaoNaFusao";
import { ENTITY_TYPE_META, KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo } from "../../types/catalogo";
import { contarPendentes } from "../../utils/catalogoEntidades";
import {
  CONSULTA_PADRAO,
  ORDENS,
  consultarCatalogo,
  contarFiltrosLigados,
  contarPorTipo,
  secretariasDoCatalogo,
  type FiltroSituacao,
  type LinhaDaConsulta,
  type OrdemDaLista,
} from "../../utils/consultaCatalogo";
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

const LIMITE_POR_PAGINA = 200;

type Secao = "visao-geral" | "tipos" | "duplicatas" | "historico";

const HISTORICO_PADRAO: FiltroDoHistorico = { evento: "todos", tipo: "", busca: "" };

const FILTROS: Array<{ id: FiltroSituacao; rotulo: string }> = [
  { id: "todas", rotulo: "Todas" },
  { id: "pendente", rotulo: "A validar" },
  { id: "validada", rotulo: "Validadas" },
  { id: "rejeitada", rotulo: "Rejeitadas" },
  { id: "duplicata", rotulo: "Possíveis duplicatas" },
];

function textoDoTipo(tipo: KnowledgeEntityType): string {
  return tipo === "entrada_saida" ? "Entradas e saídas" : ENTITY_TYPE_META[tipo].pluralLabel;
}

function rotuloDoRegistro(e: EntidadeCatalogo): string {
  if (e.status_registro === "mesclado") return "Fundida em outra";
  if (e.status_registro === "arquivado") return e.reclassificado_para ? "Mudou de tipo" : "Arquivada";
  return "";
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
  const { regras: regrasLigacoes, adicionar: adicionarRegra, remover: removerRegra, limpar: limparRegras } = useRegrasLigacoes();
  const location = useLocation();
  const navigate = useNavigate();
  const linkInicial = useMemo(() => lerLinkDeEntidade(location.search), []); // eslint-disable-line react-hooks/exhaustive-deps

  const [secao, setSecao] = useState<Secao>(linkInicial ? "tipos" : "visao-geral");
  const [filtroHistorico, setFiltroHistorico] = useState<FiltroDoHistorico>(HISTORICO_PADRAO);
  const [linkResolvido, setLinkResolvido] = useState(!linkInicial);
  const [avisoDoLink, setAvisoDoLink] = useState<string | null>(null);
  const [tipoAtivo, setTipoAtivo] = useState<KnowledgeEntityType>(linkInicial?.tipo || "procedimento");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<FiltroSituacao>("todas");
  const [buscaEmTodos, setBuscaEmTodos] = useState(true);
  const [secretariaFiltro, setSecretariaFiltro] = useState("");
  const [semDefinicao, setSemDefinicao] = useState(false);
  const [semRelacao, setSemRelacao] = useState(false);
  const [semPopi, setSemPopi] = useState(false);
  const [incluirInativas, setIncluirInativas] = useState(false);
  const [ordem, setOrdem] = useState<OrdemDaLista>("nome");
  const [visao, setVisao] = useState<"lista" | "tabela">("lista");
  const [limite, setLimite] = useState(LIMITE_POR_PAGINA);
  const [modoLote, setModoLote] = useState(false);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [historico, setHistorico] = useState<RefDeNavegacao[]>(() =>
    linkInicial ? comecarHistorico({ tipo: linkInicial.tipo, id: linkInicial.id }) : []
  );
  const [ultimaFusao, setUltimaFusao] = useState<{ registro: EntidadeCatalogo; fica: EntidadeCatalogo } | null>(null);
  const [mensagemFusao, setMensagemFusao] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);

  const popisPorId = useMemo(() => new Map(visiblePopis.map((p) => [p.id, p])), [visiblePopis]);
  const secretariasPorId = useMemo(() => new Map(formSecretarias.map((s) => [s.id, s.name])), [formSecretarias]);
  const indiceDeLigacoes = useMemo(
    () => montarIndiceDeLigacoes(catalogo, relacoes, organizacaoAtiva?.id),
    [catalogo, relacoes, organizacaoAtiva?.id]
  );

  const refAberta = linkResolvido && historico.length > 0 ? historico[historico.length - 1] : null;
  const entidadeAberta = acharNoCatalogo(catalogo, refAberta);
  const refAnterior = historico.length > 1 ? historico[historico.length - 2] : null;
  const entidadeAnterior = acharNoCatalogo(catalogo, refAnterior);
  const organizacaoId = organizacaoAtiva?.id;

  useEffect(() => {
    if (linkResolvido || !linkInicial || !organizacaoId) return;
    if (linkInicial.organizacaoId !== organizacaoId) {
      setHistorico([]);
      setAvisoDoLink(
        "Este link é de outra organização. Cada organização tem o seu catálogo, então a entidade não pode ser aberta aqui. Troque de organização e abra o link de novo."
      );
    }
    setLinkResolvido(true);
  }, [linkResolvido, linkInicial, organizacaoId]);

  useEffect(() => {
    if (!linkResolvido || !organizacaoId) return;
    const destino = refAberta
      ? montarLinkDeEntidade({ organizacaoId, tipo: refAberta.tipo as KnowledgeEntityType, id: refAberta.id })
      : null;
    const atual = `${location.pathname}${location.search}`;
    if (destino) {
      if (destino !== atual) navigate(destino, { replace: true });
    } else if (lerLinkDeEntidade(location.search)) {
      navigate(linkDoCatalogo(location.pathname), { replace: true });
    }
  }, [linkResolvido, organizacaoId, refAberta, location.pathname, location.search, navigate]);

  const buscaGlobal = busca.trim() !== "" && buscaEmTodos;
  const consulta = useMemo(
    () => ({
      ...CONSULTA_PADRAO,
      tipos: buscaGlobal ? KNOWLEDGE_ENTITY_TYPES : [tipoAtivo],
      agruparPorTipo: buscaGlobal,
      busca,
      situacao: filtro,
      secretariaId: secretariaFiltro,
      semDefinicao,
      semRelacao,
      semPopi,
      incluirInativas,
      regrasLigacoes,
      ordem,
    }),
    [buscaGlobal, tipoAtivo, busca, filtro, secretariaFiltro, semDefinicao, semRelacao, semPopi, incluirInativas, regrasLigacoes, ordem]
  );
  const linhasTodas = useMemo(
    () => consultarCatalogo(catalogo, indiceDeLigacoes, consulta),
    [catalogo, indiceDeLigacoes, consulta]
  );
  const linhas = useMemo(() => linhasTodas.slice(0, limite), [linhasTodas, limite]);
  const contagemDaBusca = useMemo(() => (buscaGlobal ? contarPorTipo(linhasTodas) : null), [buscaGlobal, linhasTodas]);
  const filtradas = useMemo(
    () => linhasTodas.map((l) => l.entidade).filter((e) => e.status_registro === "ativo"),
    [linhasTodas]
  );
  const filtrosLigados = contarFiltrosLigados(consulta);
  const secretariasDoFiltro = useMemo(
    () =>
      secretariasDoCatalogo(catalogo)
        .map((id) => ({ id, nome: secretariasPorId.get(id) || "" }))
        .filter((s) => s.nome)
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    [catalogo, secretariasPorId]
  );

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

  const limparFiltros = ({ manterMinimo = false }: { manterMinimo?: boolean } = {}) => {
    if (!manterMinimo) limparRegras();
    setFiltro("todas");
    setSecretariaFiltro("");
    setSemDefinicao(false);
    setSemRelacao(false);
    setSemPopi(false);
    setIncluirInativas(false);
    setLimite(LIMITE_POR_PAGINA);
    setMarcadas(new Set());
  };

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
    setMensagemFusao({ tom: "ok", texto: `Fusão desfeita: "${resultado.restaurado.nome}" voltou a existir separada.${fraseDoDesfazerSobreDefinicao(resultado.definicao)}` });
    await recarregarRelacoes();
  };

  const validarEscolhidas = async () => {
    const ok = await validar(escolhidas, "validar");
    if (ok) setMarcadas(new Set());
  };

  const resumo = useMemo(() => resumoPorTipo(catalogo, indiceDeLigacoes, regrasLigacoes), [catalogo, indiceDeLigacoes, regrasLigacoes]);
  const pares = useMemo(
    () => filtrarParesPorMinimoDeLigacoes(paresDeDuplicatas(catalogo), indiceDeLigacoes, regrasLigacoes),
    [catalogo, indiceDeLigacoes, regrasLigacoes]
  );
  const itensDoHistorico = useMemo(() => historicoDoCatalogo(catalogo), [catalogo]);

  const abrirDeUmaVisao = (ref: RefDeNavegacao) => {
    setHistorico(comecarHistorico(ref));
    if ((KNOWLEDGE_ENTITY_TYPES as readonly string[]).includes(ref.tipo)) setTipoAtivo(ref.tipo as KnowledgeEntityType);
  };

  const registrarFusao = (resultado: Extract<ResultadoFusao, { ok: true }>) => {
    setMensagemFusao(null);
    setUltimaFusao({ registro: resultado.duplicado, fica: resultado.fica });
    setHistorico(comecarHistorico({ tipo: resultado.fica.tipo, id: resultado.fica.id }));
    void recarregarRelacoes();
  };

  const abrirTipoComFiltro = (tipo: KnowledgeEntityType, atalho: AtalhoDeFiltro) => {
    if (atalho === "inativas") {
      setFiltroHistorico({ ...HISTORICO_PADRAO, tipo });
      setSecao("historico");
      return;
    }
    limparFiltros({ manterMinimo: true });
    setBusca("");
    setBuscaEmTodos(true);
    setHistorico([]);
    setTipoAtivo(tipo);
    if (atalho === "semDefinicao") setSemDefinicao(true);
    else if (atalho === "semRelacao") setSemRelacao(true);
    else if (atalho === "semPopi") setSemPopi(true);
    else if (atalho !== "todas") setFiltro(atalho);
    setSecao("tipos");
  };

  const total = useMemo(
    () => KNOWLEDGE_ENTITY_TYPES.reduce((acc, t) => acc + catalogo[t].filter((e) => e.status_registro === "ativo").length, 0),
    [catalogo]
  );
  const filtroDeLigacoesLigado = regrasDeLigacoesLigadas(regrasLigacoes);

  return (
    <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-slate-50" data-testid="catalogo-entidades">
      <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white overflow-y-auto p-3">
        <div className="px-2 mb-3" data-testid="catalogo-minimo-ligacoes">
          <FiltroMinimoLigacoes
            regras={regrasLigacoes}
            aoAdicionar={adicionarRegra}
            aoRemover={removerRegra}
            idDoTeste="catalogo-filtro-minimo-ligacoes"
          />
          {filtroDeLigacoesLigado && (
            <p className="text-[11px] text-slate-500 mt-1" data-testid="catalogo-minimo-ligacoes-aviso">
              Vale para a visão geral, as listas e as duplicatas; o histórico não muda.
            </p>
          )}
        </div>
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-2 mb-2">Visões</p>
        <ul className="flex lg:flex-col gap-1 overflow-x-auto mb-3" data-testid="catalogo-visoes">
          {(
            [
              ["visao-geral", "Visão geral", null],
              ["duplicatas", "Possíveis duplicatas", pares.length],
              ["historico", "Histórico", itensDoHistorico.length],
            ] as Array<[Secao, string, number | null]>
          ).map(([id, rotulo, quantos]) => (
            <li key={id} className="shrink-0">
              <button
                type="button"
                data-testid={`catalogo-secao-${id}`}
                aria-current={secao === id ? "page" : undefined}
                onClick={() => {
                  setSecao(id);
                  setHistorico([]);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition ${
                  secao === id ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span>{rotulo}</span>
                {quantos !== null && (
                  <span className={`font-mono text-[11px] ${secao === id ? "text-slate-300" : "text-slate-500"}`}>{quantos}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-2 mb-2">Tipos</p>
        <ul className="flex lg:flex-col gap-1 overflow-x-auto">
          {KNOWLEDGE_ENTITY_TYPES.map((tipo) => {
            const lista = catalogo[tipo].filter(
              (e) =>
                e.status_registro === "ativo" &&
                passaRegrasDeLigacoes(contarLigacoesAtivas(indiceDeLigacoes, e), tipo, regrasLigacoes)
            );
            const pendentes = contarPendentes(lista);
            const ativo = secao === "tipos" && tipo === tipoAtivo && !buscaGlobal;
            const acharam = contagemDaBusca ? contagemDaBusca[tipo] || 0 : null;
            return (
              <li key={tipo} className="shrink-0">
                <button
                  type="button"
                  data-testid={`catalogo-tipo-${tipo}`}
                  title={ENTITY_TYPE_META[tipo].description}
                  onClick={() => {
                    setSecao("tipos");
                    setTipoAtivo(tipo);
                    if (busca.trim()) setBuscaEmTodos(false);
                    setLimite(LIMITE_POR_PAGINA);
                    setMarcadas(new Set());
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition ${
                    ativo ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span>{textoDoTipo(tipo)}</span>
                  <span className={`font-mono text-[11px] ${ativo ? "text-slate-300" : "text-slate-500"}`}>
                    {acharam !== null ? `${acharam} ${acharam === 1 ? "encontrada" : "encontradas"}` : lista.length}
                    {acharam === null && pendentes > 0 ? ` · ${pendentes} a validar` : ""}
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
        {avisoDoLink && (
          <p
            className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2"
            role="alert"
            data-testid="catalogo-aviso-link"
          >
            {avisoDoLink}{" "}
            <button type="button" onClick={() => setAvisoDoLink(null)} className="font-bold underline cursor-pointer">
              Fechar
            </button>
          </p>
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

        {secao === "visao-geral" && total > 0 && (
          <VisaoGeralCatalogo
            resumo={resumo}
            quantidadeDePares={pares.length}
            quantidadeNoHistorico={itensDoHistorico.length}
            regrasLigacoes={regrasLigacoes}
            aoAbrirTipo={abrirTipoComFiltro}
            aoVerDuplicatas={() => setSecao("duplicatas")}
            aoVerHistorico={() => {
              setFiltroHistorico(HISTORICO_PADRAO);
              setSecao("historico");
            }}
          />
        )}

        {secao === "duplicatas" && (
          <DuplicatasDoCatalogo
            pares={pares}
            indice={indiceDeLigacoes}
            secretariasPorId={secretariasPorId}
            aoAbrir={abrirDeUmaVisao}
            aoFundir={registrarFusao}
          />
        )}

        {secao === "historico" && (
          <HistoricoDoCatalogo
            itens={itensDoHistorico}
            filtro={filtroHistorico}
            aoMudarFiltro={setFiltroHistorico}
            aoAbrir={abrirDeUmaVisao}
            aoDesfazer={async () => {
              await recarregarRelacoes();
            }}
          />
        )}

        {secao === "tipos" && (
          <>
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">
              {buscaGlobal ? "Resultados em todos os tipos" : textoDoTipo(tipoAtivo)}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
              {buscaGlobal
                ? `${linhasTodas.length} ${linhasTodas.length === 1 ? "entidade encontrada" : "entidades encontradas"}, agrupadas por tipo.`
                : ENTITY_TYPE_META[tipoAtivo].description}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={busca}
                onChange={(e) => {
                  setBusca(e.target.value);
                  setLimite(LIMITE_POR_PAGINA);
                  if (!e.target.value.trim()) setBuscaEmTodos(true);
                }}
                placeholder="Buscar em todos os tipos: nome, sinônimo ou definição"
                data-testid="catalogo-busca"
                className="h-8 w-72 pl-8 pr-2 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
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

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="catalogo-filtros-analise">
          {busca.trim() !== "" && !buscaEmTodos && (
            <button
              type="button"
              data-testid="catalogo-buscar-em-todos"
              onClick={() => setBuscaEmTodos(true)}
              className="text-[11px] font-bold text-blue-700 hover:text-blue-900 underline cursor-pointer"
            >
              Buscando só em {textoDoTipo(tipoAtivo)}. Buscar em todos os tipos
            </button>
          )}
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
            Secretaria
            <select
              value={secretariaFiltro}
              onChange={(e) => {
                setSecretariaFiltro(e.target.value);
                setLimite(LIMITE_POR_PAGINA);
              }}
              data-testid="catalogo-filtro-secretaria"
              className="h-7 rounded-lg border border-slate-200 bg-white text-[11px] font-medium px-1.5 max-w-[12rem]"
            >
              <option value="">Todas</option>
              {secretariasDoFiltro.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.nome}
                </option>
              ))}
            </select>
          </label>
          {(
            [
              ["sem-definicao", "Sem definição", semDefinicao, setSemDefinicao],
              ["sem-relacao", "Sem relação", semRelacao, setSemRelacao],
              ["sem-popi", "Sem POPI", semPopi, setSemPopi],
              ["inativas", "Mostrar fundidas e arquivadas", incluirInativas, setIncluirInativas],
            ] as Array<[string, string, boolean, (v: boolean) => void]>
          ).map(([id, rotulo, ligado, mudar]) => (
            <label key={id} className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={ligado}
                onChange={(e) => {
                  mudar(e.target.checked);
                  setLimite(LIMITE_POR_PAGINA);
                  setMarcadas(new Set());
                }}
                data-testid={`catalogo-filtro-${id}`}
                className="h-3.5 w-3.5 cursor-pointer"
              />
              {rotulo}
            </label>
          ))}
          {filtrosLigados > 0 && (
            <button
              type="button"
              data-testid="catalogo-limpar-filtros"
              onClick={() => limparFiltros()}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
            >
              Limpar filtros ({filtrosLigados})
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
              Ordenar por
              <select
                value={ordem}
                onChange={(e) => setOrdem(e.target.value as OrdemDaLista)}
                data-testid="catalogo-ordem"
                className="h-7 rounded-lg border border-slate-200 bg-white text-[11px] font-medium px-1.5"
              >
                {ORDENS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.rotulo}
                  </option>
                ))}
              </select>
            </label>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white overflow-hidden" role="group" aria-label="Forma de ver">
              {(
                [
                  ["lista", "Lista", LayoutList],
                  ["tabela", "Tabela", Table2],
                ] as const
              ).map(([id, rotulo, IconeVisao]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={visao === id}
                  data-testid={`catalogo-visao-${id}`}
                  onClick={() => setVisao(id)}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-bold cursor-pointer ${
                    visao === id ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <IconeVisao className="w-3.5 h-3.5" />
                  {rotulo}
                </button>
              ))}
            </div>
          </div>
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

        {!carregando && total > 0 && linhasTodas.length === 0 && (
          <p className="text-sm text-slate-500" data-testid="catalogo-vazio-tipo">
            {buscaGlobal || filtrosLigados > 0 || busca.trim()
              ? "Nenhuma entidade encontrada com esta busca e estes filtros."
              : "Nenhuma entidade encontrada neste tipo."}
          </p>
        )}

        {visao === "lista" ? (
          <ul className="space-y-1.5" data-testid="catalogo-resultado-lista">
            {linhas.map((linha, i) => (
              <React.Fragment key={chave(linha.entidade)}>
                {buscaGlobal && linha.entidade.tipo !== linhas[i - 1]?.entidade.tipo && (
                  <li
                    className="pt-2 text-[11px] font-bold uppercase tracking-wide text-slate-500"
                    data-testid={`catalogo-grupo-${linha.entidade.tipo}`}
                  >
                    {textoDoTipo(linha.entidade.tipo)} ({contagemDaBusca?.[linha.entidade.tipo] || 0})
                  </li>
                )}
                <LinhaEntidade
                  entidade={linha.entidade}
                  selecionada={mesmaRef(refAberta, { tipo: linha.entidade.tipo, id: linha.entidade.id })}
                  duplicata={linha.duplicata}
                  relacoes={linha.ligacoes}
                  marcada={marcadas.has(chave(linha.entidade))}
                  onMarcar={
                    modoLote && linha.entidade.status_registro === "ativo" && podeValidar(linha.entidade)
                      ? () => alternarMarca(linha.entidade)
                      : undefined
                  }
                  onAbrir={() => abrirDaLista(linha.entidade)}
                />
              </React.Fragment>
            ))}
          </ul>
        ) : (
          <TabelaEntidades
            linhas={linhas}
            agrupar={buscaGlobal}
            contagemPorTipo={contagemDaBusca}
            aberta={refAberta}
            secretariasPorId={secretariasPorId}
            ordemAtual={ordem}
            aoOrdenar={setOrdem}
            marcadas={modoLote ? marcadas : null}
            podeMarcar={(e) => e.status_registro === "ativo" && podeValidar(e)}
            aoMarcar={alternarMarca}
            aoAbrir={abrirDaLista}
          />
        )}

        {linhasTodas.length > linhas.length && (
          <div className="flex items-center justify-center gap-3 text-xs text-slate-600" data-testid="catalogo-mostrar-mais">
            <span>
              Mostrando {linhas.length} de {linhasTodas.length}
            </span>
            <button
              type="button"
              onClick={() => setLimite((l) => l + LIMITE_POR_PAGINA)}
              className="font-bold text-blue-700 hover:text-blue-900 underline cursor-pointer"
            >
              Mostrar mais
            </button>
          </div>
        )}
          </>
        )}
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
              linkPermanente={
                organizacaoId
                  ? montarLinkDeEntidade({
                      organizacaoId,
                      tipo: entidadeAberta.tipo as KnowledgeEntityType,
                      id: entidadeAberta.id,
                    })
                  : undefined
              }
              aoIrParaTipo={(tipo) => {
                setSecao("tipos");
                setTipoAtivo(tipo);
                if (busca.trim()) setBuscaEmTodos(false);
                setHistorico([]);
              }}
              aoFundir={registrarFusao}
              aoDesfazer={() => void recarregarRelacoes()}
            />
          ) : carregando ? (
            <p className="text-sm text-slate-600" data-testid="detalhe-carregando">
              Carregando…
            </p>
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
          {entidade.status_registro !== "ativo" && (
            <span className="ml-2 font-bold text-slate-700" data-testid={`catalogo-inativa-${entidade.tipo}-${entidade.id}`}>
              {rotuloDoRegistro(entidade)}
            </span>
          )}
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

interface TabelaEntidadesProps {
  linhas: LinhaDaConsulta[];
  agrupar: boolean;
  contagemPorTipo: Partial<Record<string, number>> | null;
  aberta: RefDeNavegacao | null;
  secretariasPorId: Map<string, string>;
  ordemAtual: OrdemDaLista;
  aoOrdenar: (ordem: OrdemDaLista) => void;
  marcadas: Set<string> | null;
  podeMarcar: (e: EntidadeCatalogo) => boolean;
  aoMarcar: (e: EntidadeCatalogo) => void;
  aoAbrir: (e: EntidadeCatalogo) => void;
}

function dataCurta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "—" : data.toLocaleDateString("pt-BR");
}

function TabelaEntidades({
  linhas,
  agrupar,
  contagemPorTipo,
  aberta,
  secretariasPorId,
  ordemAtual,
  aoOrdenar,
  marcadas,
  podeMarcar,
  aoMarcar,
  aoAbrir,
}: TabelaEntidadesProps) {
  const colunas = marcadas ? 8 : 7;
  const Cabecalho = ({ rotulo, ordem, alinhar }: { rotulo: string; ordem?: OrdemDaLista; alinhar?: "right" }) => (
    <th
      scope="col"
      className={`px-2 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 ${alinhar === "right" ? "text-right" : "text-left"}`}
      aria-sort={ordem && ordem === ordemAtual ? "ascending" : undefined}
    >
      {ordem ? (
        <button
          type="button"
          onClick={() => aoOrdenar(ordem)}
          data-testid={`catalogo-tabela-ordenar-${ordem}`}
          className={`uppercase tracking-wide font-bold cursor-pointer hover:text-slate-900 ${ordem === ordemAtual ? "text-slate-900" : ""}`}
        >
          {rotulo}
          {ordem === ordemAtual ? " ↓" : ""}
        </button>
      ) : (
        rotulo
      )}
    </th>
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white" data-testid="catalogo-resultado-tabela">
      <table className="min-w-full text-xs">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            {marcadas && <th scope="col" className="px-2 py-1.5 w-8"><span className="sr-only">Marcar</span></th>}
            <Cabecalho rotulo="Nome" ordem="nome" />
            <Cabecalho rotulo="Situação" />
            <Cabecalho rotulo="POPIs" ordem="citadas" alinhar="right" />
            <Cabecalho rotulo="Relações" ordem="ligadas" alinhar="right" />
            <Cabecalho rotulo="Secretarias" />
            <Cabecalho rotulo="Definição" />
            <Cabecalho rotulo="Última vez usada" ordem="recentes" />
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha, i) => {
            const e = linha.entidade;
            const visual = STATUS_VISUAL[e.validacao?.status || "pendente"];
            const selecionada = mesmaRef(aberta, { tipo: e.tipo, id: e.id });
            const nomesSecretarias = (e.secretaria_ids || []).map((id) => secretariasPorId.get(id)).filter(Boolean) as string[];
            return (
              <React.Fragment key={`${e.tipo}:${e.id}`}>
                {agrupar && e.tipo !== linhas[i - 1]?.entidade.tipo && (
                  <tr className="bg-slate-50" data-testid={`catalogo-grupo-${e.tipo}`}>
                    <td colSpan={colunas} className="px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      {textoDoTipo(e.tipo)} ({contagemPorTipo?.[e.tipo] || 0})
                    </td>
                  </tr>
                )}
                <tr
                  className={`border-b border-slate-100 last:border-0 hover:bg-slate-50 ${selecionada ? "bg-blue-50" : ""}`}
                  data-testid={`catalogo-entidade-${e.tipo}-${e.id}`}
                >
                  {marcadas && (
                    <td className="px-2 py-1.5">
                      {podeMarcar(e) && (
                        <input
                          type="checkbox"
                          checked={marcadas.has(`${e.tipo}:${e.id}`)}
                          onChange={() => aoMarcar(e)}
                          aria-label={`Marcar ${e.nome}`}
                          data-testid={`catalogo-marcar-${e.tipo}-${e.id}`}
                          className="h-3.5 w-3.5 cursor-pointer"
                        />
                      )}
                    </td>
                  )}
                  <td className="px-2 py-1.5 max-w-[18rem]">
                    <button
                      type="button"
                      onClick={() => aoAbrir(e)}
                      aria-pressed={selecionada}
                      data-testid={`catalogo-abrir-${e.tipo}-${e.id}`}
                      className="font-bold text-slate-900 hover:text-blue-700 text-left cursor-pointer break-words"
                    >
                      {e.nome}
                    </button>
                    {e.status_registro !== "ativo" && (
                      <span className="ml-1.5 text-[11px] font-bold text-slate-600">({rotuloDoRegistro(e)})</span>
                    )}
                    {linha.duplicata && (
                      <span
                        className="ml-1.5 text-[11px] font-bold text-amber-800"
                        data-testid={`catalogo-duplicata-${e.tipo}-${e.id}`}
                      >
                        Possível duplicata
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-1.5 py-0.5 rounded-full border ${visual.classes}`}>
                      <visual.Icone className="w-3 h-3" />
                      {visual.rotulo}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono">{e.total_popis}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{linha.ligacoes}</td>
                  <td className="px-2 py-1.5 text-slate-600 max-w-[12rem] truncate" title={nomesSecretarias.join(", ")}>
                    {nomesSecretarias.length === 0
                      ? "—"
                      : nomesSecretarias.length === 1
                        ? nomesSecretarias[0]
                        : `${nomesSecretarias[0]} +${nomesSecretarias.length - 1}`}
                  </td>
                  <td className="px-2 py-1.5 text-slate-600">{(e.definicao || "").trim() ? "Tem" : "Sem definição"}</td>
                  <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">{dataCurta(e.ultimo_uso_em)}</td>
                </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
