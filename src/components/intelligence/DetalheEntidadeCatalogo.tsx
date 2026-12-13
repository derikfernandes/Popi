import { RenomearEntidade } from "./RenomearEntidadeAcoes";
import React, { useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronRight, ExternalLink, GitMerge, Link2, Wrench, X } from "lucide-react";
import { useCatalogo } from "../../contexts/CatalogoContext";
import type { ResultadoFusao } from "../../firebaseFusaoCore";
import { Link } from "../../router";
import { ROUTES } from "../../constants/routes";
import { ENTITY_TYPE_META, type KnowledgeEntityType } from "../../types/intelligence";
import type { CatalogoPorTipo, EntidadeCatalogo, StatusValidacaoEntidade } from "../../types/catalogo";
import type { RelacaoCatalogo } from "../../types/relacao";
import {
  agruparLigacoes,
  tiposDasOutrasPontas,
  type LigacaoDaEntidade,
  type RefDeNavegacao,
} from "../../utils/explorarCatalogo";
import {
  BlocoDefinicaoEntidade,
  BlocoValidacaoEntidade,
  MudarTipoEntidade,
  STATUS_VISUAL,
  textoDaValidacao,
} from "./EntidadeCatalogoAcoes";
import { DesfazerFusaoEntidade, FundirEntidade } from "./FusaoEntidadeAcoes";

type PopiResumo = { id: string; title: string; report_number: string };

function formatarData(iso: string | null | undefined): string {
  if (!iso) return "";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "" : data.toLocaleDateString("pt-BR");
}

function rotuloDoTipo(tipo: string): string {
  return ENTITY_TYPE_META[tipo as KnowledgeEntityType]?.label || tipo;
}

function textoDoTipoPlural(tipo: string): string {
  return tipo === "entrada_saida" ? "Entradas e saídas" : ENTITY_TYPE_META[tipo as KnowledgeEntityType]?.pluralLabel || tipo;
}

interface DetalheProps {
  entidade: EntidadeCatalogo;
  /** Quem foi aberto antes (para o botão "Voltar"). */
  anterior: EntidadeCatalogo | null;
  catalogo: CatalogoPorTipo;
  ligacoes: LigacaoDaEntidade[];
  popisPorId: Map<string, PopiResumo>;
  secretariasPorId: Map<string, string>;
  aoAbrir: (ref: RefDeNavegacao) => void;
  aoVoltar: () => void;
  aoFechar: () => void;
  aoIrParaTipo: (tipo: KnowledgeEntityType) => void;
  aoFundir: (resultado: Extract<ResultadoFusao, { ok: true }>) => void;
  aoDesfazer: () => void;
  /** Endereço permanente desta entidade (caminho com a busca), para copiar. */
  linkPermanente?: string;
}

/** Tudo sobre uma entidade, em modo de leitura. Validar, editar e fundir ficam em "Ações", recolhidas. */
export default function DetalheEntidadeCatalogo({
  entidade,
  anterior,
  catalogo,
  ligacoes,
  popisPorId,
  secretariasPorId,
  aoAbrir,
  aoVoltar,
  aoFechar,
  aoIrParaTipo,
  aoFundir,
  aoDesfazer,
  linkPermanente,
}: DetalheProps) {
  const { descartarDuplicata, podeValidar, ocupado, candidatosParaFundir } = useCatalogo();
  const [acoesAbertas, setAcoesAbertas] = useState(false);
  const [sugestaoDeFusao, setSugestaoDeFusao] = useState<string | null>(null);
  const [linkCopiado, setLinkCopiado] = useState<"ok" | "erro" | null>(null);

  const copiarLink = async () => {
    if (!linkPermanente) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${linkPermanente}`);
      setLinkCopiado("ok");
    } catch {
      setLinkCopiado("erro");
    }
  };

  const visual = STATUS_VISUAL[entidade.validacao?.status || "pendente"];
  const Icone = visual.Icone;
  const ativa = entidade.status_registro === "ativo";
  const procedimento = entidade.tipo === "procedimento";

  const popisVisiveis = entidade.popi_ids.map((id) => popisPorId.get(id)).filter((p): p is PopiResumo => !!p);
  const secretarias = entidade.secretaria_ids.map((id) => secretariasPorId.get(id) || null).filter(Boolean) as string[];
  const origem = entidade.origem?.popi_id ? popisPorId.get(entidade.origem.popi_id) : undefined;

  const destinoDaFusao = entidade.mesclado_em
    ? (catalogo[entidade.mesclado_em.tipo] || []).find((e) => e.id === entidade.mesclado_em?.id) || null
    : null;
  const destinoDoTipo = entidade.reclassificado_para
    ? (catalogo[entidade.reclassificado_para.tipo] || []).find((e) => e.id === entidade.reclassificado_para?.id) || null
    : null;
  const origemDoTipo = entidade.reclassificado_de
    ? (catalogo[entidade.reclassificado_de.tipo] || []).find((e) => e.id === entidade.reclassificado_de?.id) || null
    : null;

  const duplicata = entidade.possivel_duplicata_de;
  const alvoDaDuplicata = duplicata
    ? (catalogo[duplicata.tipo || entidade.tipo] || []).find((e) => e.id === duplicata.id) || null
    : null;
  const mostrarDuplicata = ativa && !!duplicata && (!alvoDaDuplicata || alvoDaDuplicata.status_registro === "ativo");
  const podeFundirComSugerida =
    !!duplicata && ativa && candidatosParaFundir(entidade).some((c) => c.id === duplicata.id);

  return (
    <div className="space-y-4" data-testid="detalhe-entidade">
      <div className="flex items-start justify-between gap-2">
        <nav aria-label="Trilha" className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500 min-w-0">
          <button type="button" onClick={aoFechar} className="font-bold hover:text-slate-900 cursor-pointer">
            Catálogo
          </button>
          <ChevronRight className="w-3 h-3 shrink-0" />
          <button
            type="button"
            onClick={() => aoIrParaTipo(entidade.tipo as KnowledgeEntityType)}
            data-testid="trilha-tipo"
            className="font-bold hover:text-slate-900 cursor-pointer"
          >
            {textoDoTipoPlural(entidade.tipo)}
          </button>
          <ChevronRight className="w-3 h-3 shrink-0" />
          <span className="font-bold text-slate-800 truncate" data-testid="trilha-atual">
            {entidade.nome}
          </span>
        </nav>
        <button
          type="button"
          aria-label="Fechar detalhe"
          onClick={aoFechar}
          data-testid="detalhe-fechar"
          className="p-1 rounded hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {linkPermanente && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void copiarLink()}
            data-testid="detalhe-copiar-link"
            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 hover:text-slate-900 border border-slate-200 rounded-lg px-2 py-1 cursor-pointer"
          >
            {linkCopiado === "ok" ? <Check className="w-3 h-3 text-emerald-600" /> : <Link2 className="w-3 h-3" />}
            Copiar link
          </button>
          {linkCopiado === "ok" && (
            <span className="text-[11px] text-emerald-700" role="status" data-testid="detalhe-link-copiado">
              Link copiado.
            </span>
          )}
          {linkCopiado === "erro" && (
            <span className="text-[11px] text-rose-700" role="alert">
              Não deu para copiar. Copie o endereço do navegador.
            </span>
          )}
        </div>
      )}

      {anterior && (
        <button
          type="button"
          onClick={aoVoltar}
          data-testid="detalhe-voltar"
          className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
        >
          <ArrowLeft className="w-3 h-3" />
          Voltar para {anterior.nome}
        </button>
      )}

      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-extrabold text-slate-900 break-words">{entidade.nome}</h3>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700">
            {rotuloDoTipo(entidade.tipo)}
          </span>
          <span
            className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${visual.classes}`}
          >
            <Icone className="w-3 h-3" />
            {visual.rotulo}
          </span>
        </div>
        {entidade.sinonimos.length > 0 && (
          <p className="text-[11px] text-slate-500">Também aparece como: {entidade.sinonimos.join(", ")}</p>
        )}
      </header>

      {!ativa && (
        <p className="text-xs rounded-lg border border-slate-200 bg-slate-50 text-slate-700 px-3 py-2" data-testid="detalhe-inativa">
          {entidade.status_registro === "mesclado" ? "Esta entidade foi fundida em outra." : "Esta entidade está arquivada."}{" "}
          {(destinoDaFusao || destinoDoTipo) && (
            <button
              type="button"
              onClick={() => {
                const alvo = destinoDaFusao || destinoDoTipo;
                if (alvo) aoAbrir({ tipo: alvo.tipo, id: alvo.id });
              }}
              className="font-bold text-blue-700 underline cursor-pointer"
            >
              Abrir {(destinoDaFusao || destinoDoTipo)?.nome}
            </button>
          )}
        </p>
      )}

      <section className="space-y-1" aria-label="Definição">
        <BlocoDefinicaoEntidade entidade={entidade} modo="leitura" />
        <p className="text-[11px] text-slate-500">{textoDaValidacao(entidade)}</p>
      </section>

      {mostrarDuplicata && duplicata && (
        <div
          className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 space-y-1"
          data-testid="detalhe-duplicata"
        >
          <p className="text-[11px] text-amber-900">
            <span className="font-bold">Possível duplicata.</span>{" "}
            {duplicata.motivo || `Pode ser a mesma coisa que "${duplicata.nome || duplicata.id}".`}
          </p>
          <div className="flex flex-wrap gap-3">
            {alvoDaDuplicata && (
              <button
                type="button"
                onClick={() => aoAbrir({ tipo: alvoDaDuplicata.tipo, id: alvoDaDuplicata.id })}
                data-testid="detalhe-ver-duplicata"
                className="text-[11px] font-bold text-amber-950 underline cursor-pointer"
              >
                Ver {alvoDaDuplicata.nome}
              </button>
            )}
            {podeFundirComSugerida && (
              <button
                type="button"
                onClick={() => {
                  setSugestaoDeFusao(duplicata.id);
                  setAcoesAbertas(true);
                }}
                data-testid="detalhe-fundir-sugerida"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-950 underline cursor-pointer"
              >
                <GitMerge className="w-3 h-3" />
                Fundir (em Ações)
              </button>
            )}
          </div>
        </div>
      )}

      <LigacoesDaEntidade ligacoes={ligacoes} popisPorId={popisPorId} aoAbrir={aoAbrir} />

      <section className="space-y-2" aria-label="Onde aparece">
        <h4 className="text-xs font-extrabold text-slate-800">Onde aparece</h4>
        {secretarias.length > 0 && <p className="text-[11px] text-slate-500">Secretarias: {secretarias.join(", ")}</p>}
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
      </section>

      <section className="space-y-1" aria-label="Dados do registro" data-testid="detalhe-registro">
        <h4 className="text-xs font-extrabold text-slate-800">Dados do registro</h4>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
          {!procedimento && origem && (
            <>
              <dt className="font-bold">Veio do POPI</dt>
              <dd>
                {origem.report_number} {origem.title}
              </dd>
            </>
          )}
          {entidade.criado_em && (
            <>
              <dt className="font-bold">Criada em</dt>
              <dd>{formatarData(entidade.criado_em)}</dd>
            </>
          )}
          {entidade.ultimo_uso_em && (
            <>
              <dt className="font-bold">Última vez citada</dt>
              <dd>{formatarData(entidade.ultimo_uso_em)}</dd>
            </>
          )}
          {entidade.definicao_origem && !procedimento && (
            <>
              <dt className="font-bold">Definição</dt>
              <dd>
                {entidade.definicao_origem === "ia"
                  ? "Sugerida pela IA"
                  : entidade.definicao_origem === "humano"
                    ? "Escrita por uma pessoa"
                    : "Vinda do cadastro anterior"}
              </dd>
            </>
          )}
          {origemDoTipo && (
            <>
              <dt className="font-bold">Antes era</dt>
              <dd>
                <button
                  type="button"
                  onClick={() => aoAbrir({ tipo: origemDoTipo.tipo, id: origemDoTipo.id })}
                  className="font-bold text-blue-700 underline cursor-pointer"
                >
                  {origemDoTipo.nome} ({rotuloDoTipo(origemDoTipo.tipo)})
                </button>
              </dd>
            </>
          )}
        </dl>
      </section>

      <section className="rounded-lg border border-slate-200" data-testid="detalhe-acoes">
        <button
          type="button"
          onClick={() => setAcoesAbertas((v) => !v)}
          aria-expanded={acoesAbertas}
          data-testid="detalhe-acoes-alternar"
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer rounded-lg"
        >
          <span className="inline-flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5" />
            Ações (validar, editar, renomear, fundir)
          </span>
          {acoesAbertas ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {acoesAbertas && (
          <div className="px-3 pb-3 space-y-3 border-t border-slate-100 pt-3">
            <BlocoValidacaoEntidade entidade={entidade} />
            <BlocoDefinicaoEntidade entidade={entidade} modo="editor" />
            <MudarTipoEntidade entidade={entidade} />
            <RenomearEntidade entidade={entidade} aoSugerirFusao={(id) => setSugestaoDeFusao(id)} />
            {ativa && duplicata && podeValidar(entidade) && (
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void descartarDuplicata(entidade)}
                data-testid={`catalogo-sao-diferentes-${entidade.tipo}-${entidade.id}`}
                className="text-[11px] font-bold text-amber-900 underline cursor-pointer disabled:opacity-50"
              >
                São diferentes (tirar o aviso de duplicata)
              </button>
            )}
            {ativa && <FundirEntidade entidade={entidade} sugestaoId={sugestaoDeFusao} aoFundir={aoFundir} />}
            <DesfazerFusaoEntidade entidade={entidade} aoDesfazer={aoDesfazer} />
          </div>
        )}
      </section>
    </div>
  );
}

interface LigacoesProps {
  ligacoes: LigacaoDaEntidade[];
  popisPorId: Map<string, PopiResumo>;
  aoAbrir: (ref: RefDeNavegacao) => void;
}

const SITUACOES: Array<{ id: StatusValidacaoEntidade | ""; rotulo: string }> = [
  { id: "", rotulo: "Todas as situações" },
  { id: "pendente", rotulo: "A validar" },
  { id: "validada", rotulo: "Validadas" },
  { id: "rejeitada", rotulo: "Rejeitadas" },
];

/** Relações da entidade, só para ler: cada linha leva à outra entidade. */
export function LigacoesDaEntidade({ ligacoes, popisPorId, aoAbrir }: LigacoesProps) {
  const [tipoDaOutra, setTipoDaOutra] = useState<string>("");
  const [situacao, setSituacao] = useState<StatusValidacaoEntidade | "">("");
  const tipos = useMemo(() => tiposDasOutrasPontas(ligacoes), [ligacoes]);
  const grupos = useMemo(
    () => agruparLigacoes(ligacoes, { tipoDaOutra: tipoDaOutra as never, situacao }),
    [ligacoes, tipoDaOutra, situacao]
  );

  return (
    <section className="space-y-2" aria-label="Relações" data-testid="detalhe-relacoes">
      <h4 className="text-xs font-extrabold text-slate-800">
        Relações <span className="font-mono text-slate-500">({grupos.totalSemFiltro})</span>
      </h4>

      {grupos.totalSemFiltro === 0 ? (
        <p className="text-[11px] text-slate-500" data-testid="relacoes-vazio">
          Nenhuma relação encontrada para esta entidade.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {tipos.length > 1 && (
              <select
                value={tipoDaOutra}
                onChange={(e) => setTipoDaOutra(e.target.value)}
                aria-label="Filtrar pelo tipo da outra entidade"
                data-testid="relacoes-filtro-tipo"
                className="h-7 rounded-lg border border-slate-200 bg-white text-[11px] px-2"
              >
                <option value="">Todos os tipos</option>
                {tipos.map((t) => (
                  <option key={t} value={t}>
                    {textoDoTipoPlural(t)}
                  </option>
                ))}
              </select>
            )}
            <select
              value={situacao}
              onChange={(e) => setSituacao(e.target.value as StatusValidacaoEntidade | "")}
              aria-label="Filtrar pela situação da relação"
              data-testid="relacoes-filtro-situacao"
              className="h-7 rounded-lg border border-slate-200 bg-white text-[11px] px-2"
            >
              {SITUACOES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.rotulo}
                </option>
              ))}
            </select>
            {(tipoDaOutra || situacao) && (
              <span className="text-[11px] text-slate-500">
                Mostrando {grupos.total} de {grupos.totalSemFiltro}
              </span>
            )}
          </div>

          {grupos.total === 0 && <p className="text-[11px] text-slate-500">Nenhuma relação com esses filtros.</p>}

          {(
            [
              ["sai", "Esta entidade → outras", grupos.sai],
              ["chega", "Outras → esta entidade", grupos.chega],
            ] as const
          ).map(
            ([direcao, titulo, lista]) =>
              lista.length > 0 && (
                <div key={direcao} className="space-y-1.5" data-testid={`relacoes-${direcao}`}>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{titulo}</p>
                  {lista.map((grupo) => (
                    <div key={grupo.tipoRelacao} className="space-y-1">
                      <p className="text-[11px] font-bold text-slate-700">
                        {grupo.rotulo} <span className="font-mono text-slate-400">({grupo.ligacoes.length})</span>
                      </p>
                      <ul className="space-y-1">
                        {grupo.ligacoes.map((ligacao) => (
                          <LinhaDeLigacao
                            key={`${ligacao.relacao.id}-${ligacao.direcao}`}
                            ligacao={ligacao}
                            popisPorId={popisPorId}
                            aoAbrir={aoAbrir}
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )
          )}
        </>
      )}

      {grupos.temOcultas && (
        <p className="text-[11px] text-slate-500" data-testid="relacoes-ocultas">
          Você vê só o que é das suas secretarias: algumas ligações com Riscos, Controles ou Dados de outras secretarias não
          aparecem.
        </p>
      )}
    </section>
  );
}

function LinhaDeLigacao({
  ligacao,
  popisPorId,
  aoAbrir,
}: {
  ligacao: LigacaoDaEntidade;
  popisPorId: Map<string, PopiResumo>;
  aoAbrir: (ref: RefDeNavegacao) => void;
}) {
  const [aberta, setAberta] = useState(false);
  const { relacao, outra } = ligacao;
  const status = relacao.validacao?.status || "pendente";
  const visual = STATUS_VISUAL[status];
  const nPopis = relacao.popi_ids.length;
  const evidencias = (relacao.evidencias || []).filter((e) => popisPorId.has(e.popi_id));
  const destino = outra.entidade;

  return (
    <li className="rounded-lg border border-slate-200 bg-white px-2 py-1.5" data-testid={`ligacao-${relacao.id}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          {destino ? (
            <button
              type="button"
              onClick={() => aoAbrir({ tipo: destino.tipo, id: destino.id })}
              data-testid={`abrir-ligacao-${destino.tipo}-${destino.id}`}
              className="text-xs font-bold text-blue-700 hover:text-blue-900 underline text-left cursor-pointer break-words"
            >
              {outra.nome}
            </button>
          ) : (
            <span className="text-xs font-bold text-slate-800 break-words">{outra.nome}</span>
          )}
          <span className="ml-1.5 text-[10px] text-slate-500">{rotuloDoTipo(outra.tipo)}</span>
        </div>
        <span
          className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${visual.classes}`}
          title={textoDaValidacaoDaRelacao(relacao)}
        >
          {visual.rotulo}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 mt-0.5">
        <span className="text-[10px] text-slate-500">
          {relacao.natureza === "documentada" ? "Citada nos POPIs" : "Sugerida pela IA"} · {nPopis}{" "}
          {nPopis === 1 ? "POPI" : "POPIs"}
        </span>
        <button
          type="button"
          onClick={() => setAberta((v) => !v)}
          aria-expanded={aberta}
          data-testid={`ligacao-detalhes-${relacao.id}`}
          className="text-[10px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          {aberta ? "Esconder detalhes" : "Ver detalhes"}
        </button>
      </div>
      {aberta && (
        <div className="mt-1.5 space-y-1 text-[11px] text-slate-700 border-t border-slate-100 pt-1.5">
          {relacao.descricao && <p>{relacao.descricao}</p>}
          {relacao.justificativa && (
            <p className="text-slate-500">
              <span className="font-bold">Por quê:</span> {relacao.justificativa}
            </p>
          )}
          <p className="text-slate-500">{textoDaValidacaoDaRelacao(relacao)}</p>
          {evidencias.length > 0 ? (
            <ul className="space-y-1">
              {evidencias.slice(0, 5).map((e, i) => (
                <li key={`${e.popi_id}-${i}`} className="rounded bg-slate-50 px-2 py-1">
                  <span className="font-mono text-[10px] font-bold text-blue-600 mr-1">{e.popi_report_number}</span>
                  {e.snippet}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-400 italic">Sem trecho de POPI disponível para você.</p>
          )}
        </div>
      )}
    </li>
  );
}

function textoDaValidacaoDaRelacao(relacao: RelacaoCatalogo): string {
  const v = relacao.validacao;
  if (!v || v.status === "pendente") return "Ninguém validou esta relação ainda.";
  const verbo = v.status === "validada" ? "Validada" : "Rejeitada";
  const quem = v.validado_por_nome ? ` por ${v.validado_por_nome}` : "";
  const quando = v.validado_em ? ` em ${formatarData(v.validado_em)}` : "";
  return `${verbo}${quem}${quando}.`;
}
