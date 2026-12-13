import React, { useMemo, useState } from "react";
import { Search, Undo2 } from "lucide-react";
import { useCatalogo } from "../../contexts/CatalogoContext";
import { ENTITY_TYPE_META, KNOWLEDGE_ENTITY_TYPES, type KnowledgeEntityType } from "../../types/intelligence";
import type { RefDeNavegacao } from "../../utils/explorarCatalogo";
import { fraseDoDesfazerSobreDefinicao } from "../../utils/definicaoNaFusao";
import { fraseDoDesfazerSobreValidacao, renomeacaoQuePodeDesfazer } from "../../utils/renomearEntidade";
import {
  filtrarHistorico,
  ROTULO_DO_EVENTO,
  type EventoDoHistorico,
  type FiltroDoHistorico,
  type ItemDoHistorico,
} from "../../utils/visaoCatalogo";

interface Props {
  itens: ItemDoHistorico[];
  filtro: FiltroDoHistorico;
  aoMudarFiltro: (filtro: FiltroDoHistorico) => void;
  aoAbrir: (ref: RefDeNavegacao) => void;
  /** Depois de desfazer uma fusão: recarrega relações e avisa. */
  aoDesfazer: (nome: string) => void | Promise<void>;
}

const EVENTOS: Array<{ valor: EventoDoHistorico | "todos"; rotulo: string }> = [
  { valor: "todos", rotulo: "Tudo" },
  { valor: "fundida", rotulo: "Fundidas" },
  { valor: "movida", rotulo: "Mudaram de tipo" },
  { valor: "arquivada", rotulo: "Arquivadas" },
  { valor: "renomeada", rotulo: "Renomeadas" },
];

function quandoTexto(iso: string): string {
  if (!iso) return "Data não registrada";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "Data não registrada" : data.toLocaleDateString("pt-BR");
}

/** Tudo o que saiu da lista principal (fundidas, arquivadas, movidas de tipo) e as renomeações. Fusões e renomeações podem ser desfeitas aqui. */
export default function HistoricoDoCatalogo({ itens, filtro, aoMudarFiltro, aoAbrir, aoDesfazer }: Props) {
  const { catalogo, ehAdmin, fusoesQuePodeDesfazer, desfazerFusao, desfazerRenomeacao, ocupado } = useCatalogo();
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);

  const visiveis = useMemo(() => filtrarHistorico(itens, filtro), [itens, filtro]);

  const registroParaDesfazer = (item: ItemDoHistorico) => {
    if (item.evento !== "fundida" || !item.destino) return null;
    const fica = (catalogo[item.destino.tipo] || []).find((e) => e.id === item.destino!.id);
    if (!fica || fica.status_registro !== "ativo") return null;
    return fusoesQuePodeDesfazer(fica).find((r) => r.id === item.entidade.id) || null;
  };

  const desfazer = async (registro: ItemDoHistorico["entidade"]) => {
    const resultado = await desfazerFusao(registro);
    setConfirmando(null);
    if (resultado.ok === false) {
      setMensagem({ tom: "erro", texto: resultado.motivo });
      return;
    }
    setMensagem({ tom: "ok", texto: `Fusão desfeita: "${resultado.restaurado.nome}" voltou a existir separada.${fraseDoDesfazerSobreDefinicao(resultado.definicao)}` });
    await aoDesfazer(resultado.restaurado.nome);
  };

  const desfazerNome = async (entidade: ItemDoHistorico["entidade"]) => {
    const quemValidou = entidade.renomeada?.validacao_anterior?.validado_por_nome || null;
    const resultado = await desfazerRenomeacao(entidade);
    setConfirmando(null);
    if (resultado.ok === false) {
      setMensagem({ tom: "erro", texto: resultado.motivo });
      return;
    }
    setMensagem({
      tom: "ok",
      texto: `Renomeação desfeita: o nome voltou a ser "${resultado.nomeRestaurado}".${fraseDoDesfazerSobreValidacao(resultado.validacao, quemValidou)}`,
    });
  };

  return (
    <div className="space-y-4" data-testid="historico">
      <header>
        <h2 className="text-base font-extrabold text-slate-900">Histórico</h2>
        <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
          Entidades que deixaram a lista principal (fundidas em outra, arquivadas ou movidas para outro tipo) e entidades renomeadas. Nada é apagado.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        {EVENTOS.map((e) => (
          <button
            key={e.valor}
            type="button"
            aria-pressed={filtro.evento === e.valor}
            onClick={() => aoMudarFiltro({ ...filtro, evento: e.valor })}
            data-testid={`historico-evento-${e.valor}`}
            className={`text-[11px] font-bold px-2.5 py-1 rounded-full border cursor-pointer ${
              filtro.evento === e.valor
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
            }`}
          >
            {e.rotulo}
          </button>
        ))}
        <select
          aria-label="Filtrar por tipo"
          value={filtro.tipo}
          onChange={(e) => aoMudarFiltro({ ...filtro, tipo: e.target.value as KnowledgeEntityType | "" })}
          data-testid="historico-tipo"
          className="text-xs border border-slate-300 rounded-lg px-2 py-1 bg-white"
        >
          <option value="">Todos os tipos</option>
          {KNOWLEDGE_ENTITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {ENTITY_TYPE_META[t].pluralLabel}
            </option>
          ))}
        </select>
        <label className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={filtro.busca}
            onChange={(e) => aoMudarFiltro({ ...filtro, busca: e.target.value })}
            placeholder="Buscar pelo nome"
            aria-label="Buscar no histórico"
            data-testid="historico-busca"
            className="text-xs border border-slate-300 rounded-lg pl-7 pr-2 py-1 bg-white w-48"
          />
        </label>
      </div>

      {mensagem && (
        <p
          className={`text-xs rounded-lg border px-3 py-2 ${
            mensagem.tom === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
          role={mensagem.tom === "erro" ? "alert" : "status"}
          data-testid="historico-mensagem"
        >
          {mensagem.texto}
        </p>
      )}

      {visiveis.length === 0 ? (
        <p className="text-sm rounded-xl border border-dashed border-slate-300 bg-white text-slate-600 px-4 py-6" data-testid="historico-vazio">
          {itens.length === 0 ? "Nada no histórico ainda." : "Nada no histórico com esses filtros."}
        </p>
      ) : (
        <ul className="space-y-2">
          {visiveis.map((item) => {
            const e = item.entidade;
            const registro = registroParaDesfazer(item);
            return (
              <li
                key={`${e.tipo}:${e.id}`}
                className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-start justify-between gap-2"
                data-testid={`historico-item-${e.tipo}-${e.id}`}
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {ENTITY_TYPE_META[e.tipo].label} · {ROTULO_DO_EVENTO[item.evento]}
                  </p>
                  <button
                    type="button"
                    onClick={() => aoAbrir({ tipo: e.tipo, id: e.id })}
                    className="text-sm font-bold text-slate-900 hover:text-blue-700 cursor-pointer text-left"
                  >
                    {e.nome}
                  </button>
                  {item.renomeacao && (
                    <p className="text-xs text-slate-700" data-testid={`historico-renomeacao-${e.tipo}-${e.id}`}>
                      O nome era <span className="font-bold">{item.renomeacao.de}</span>
                      {" "}e virou <span className="font-bold">{item.renomeacao.para}</span>
                    </p>
                  )}
                  {item.destino && (
                    <p className="text-xs text-slate-700">
                      {item.evento === "fundida" ? "Ficou em " : "Agora é "}
                      <button
                        type="button"
                        onClick={() => aoAbrir({ tipo: item.destino!.tipo, id: item.destino!.id })}
                        className="font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
                      >
                        {item.destino.nome}
                      </button>
                      {item.destino.tipo !== e.tipo && ` (${ENTITY_TYPE_META[item.destino.tipo].label})`}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500">
                    {quandoTexto(item.quando)}
                    {item.por ? ` · por ${item.por}` : ""}
                  </p>
                </div>

                {item.evento === "renomeada" && ehAdmin && renomeacaoQuePodeDesfazer(e) && (
                  <div className="flex items-center gap-2">
                    {confirmando === `ren:${e.tipo}:${e.id}` ? (
                      <>
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => void desfazerNome(e)}
                          data-testid={`historico-desfazer-nome-confirmar-${e.tipo}-${e.id}`}
                          className="text-[11px] font-bold bg-slate-900 hover:bg-slate-700 text-white px-2.5 py-1 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Sim, voltar ao nome antigo
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmando(null)}
                          className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Não
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => {
                          setMensagem(null);
                          setConfirmando(`ren:${e.tipo}:${e.id}`);
                        }}
                        data-testid={`historico-desfazer-nome-${e.tipo}-${e.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer disabled:opacity-50"
                      >
                        <Undo2 className="w-3 h-3" />
                        Desfazer
                      </button>
                    )}
                  </div>
                )}

                {registro && (
                  <div className="flex items-center gap-2">
                    {confirmando === registro.id ? (
                      <>
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => void desfazer(registro)}
                          data-testid={`historico-desfazer-confirmar-${registro.id}`}
                          className="text-[11px] font-bold bg-slate-900 hover:bg-slate-700 text-white px-2.5 py-1 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Sim, desfazer
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmando(null)}
                          className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Não
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => {
                          setMensagem(null);
                          setConfirmando(registro.id);
                        }}
                        data-testid={`historico-desfazer-${registro.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer disabled:opacity-50"
                      >
                        <Undo2 className="w-3 h-3" />
                        Desfazer
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
