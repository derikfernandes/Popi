import React, { useState } from "react";
import {
  KNOWLEDGE_ENTITY_TYPES,
  TIPO_TODOS,
  type RegraMinimoLigacoes,
  type TipoDaRegraDeLigacoes,
} from "../../types/intelligence";
import { MAX_MINIMO_LIGACOES, descreverMinimo, nomeDoTipoDaRegra, normalizarMinimoLigacoes } from "../../utils/minimoLigacoes";

interface Props {
  /** Regras em uso (uma por tipo; "todos" vale para qualquer tipo). */
  regras: RegraMinimoLigacoes[];
  aoAdicionar: (tipo: TipoDaRegraDeLigacoes, minimo: number) => void;
  aoRemover: (tipo: TipoDaRegraDeLigacoes) => void;
  /** "grafo": bloco com título no painel de filtros; "catalogo": versão compacta da barra lateral. */
  variante?: "catalogo" | "grafo";
  idDoTeste?: string;
}

const AJUDA_CATALOGO = "Escolha o tipo e o mínimo de relações ativas. Tipos sem regra aparecem inteiros.";
const AJUDA_GRAFO =
  "Regra de um tipo: conta só as ligações com o que está visível no grafo (depois dos outros filtros e das outras regras). \"Todos os tipos\": conta todas as relações ativas, mesmo as com nós escondidos. Com as duas, o nó precisa passar nas duas. Tipos sem regra aparecem inteiros.";

/**
 * "Mínimo de ligações por tipo": seletor de tipo + número + botão Adicionar, e cada regra vira um chip que se
 * remove com um clique. "Todos os tipos" vale para qualquer tipo; junto com uma regra de tipo, o item precisa passar nas duas.
 */
export default function FiltroMinimoLigacoes({ regras, aoAdicionar, aoRemover, variante = "catalogo", idDoTeste = "filtro-minimo-ligacoes" }: Props) {
  const ajuda = variante === "grafo" ? AJUDA_GRAFO : AJUDA_CATALOGO;
  const [tipo, setTipo] = useState<TipoDaRegraDeLigacoes>(TIPO_TODOS);
  const [texto, setTexto] = useState("");
  const minimo = normalizarMinimoLigacoes(texto);
  const jaTemRegra = regras.some((r) => r.tipo === tipo);

  const adicionar = () => {
    if (minimo === 0) return;
    aoAdicionar(tipo, minimo);
    setTexto("");
  };

  const grafo = variante === "grafo";
  const estiloCampo = grafo
    ? "h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:bg-white transition"
    : "h-7 px-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium";

  return (
    <div className={grafo ? "space-y-2" : "space-y-1.5"} data-testid={`${idDoTeste}-bloco`}>
      <label
        className={
          grafo
            ? "block text-[10px] font-black uppercase tracking-wider text-slate-400"
            : "block text-[11px] font-bold text-slate-700"
        }
        htmlFor={`${idDoTeste}-tipo`}
        title={ajuda}
      >
        Mínimo de ligações por tipo
      </label>
      <select
        id={`${idDoTeste}-tipo`}
        data-testid={`${idDoTeste}-tipo`}
        value={tipo}
        onChange={(e) => setTipo(e.target.value as TipoDaRegraDeLigacoes)}
        aria-label="Tipo de entidade da regra"
        className={`w-full ${estiloCampo}`}
      >
        <option value={TIPO_TODOS}>{nomeDoTipoDaRegra(TIPO_TODOS)}</option>
        {KNOWLEDGE_ENTITY_TYPES.map((t) => (
          <option key={t} value={t}>
            {nomeDoTipoDaRegra(t)}
          </option>
        ))}
      </select>
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_MINIMO_LIGACOES}
          step={1}
          value={texto}
          placeholder="Mín."
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              adicionar();
            }
          }}
          id={idDoTeste}
          data-testid={idDoTeste}
          aria-label="Número mínimo de relações ativas"
          aria-describedby={`${idDoTeste}-ajuda`}
          className={`min-w-0 flex-1 ${estiloCampo}`}
        />
        <button
          type="button"
          data-testid={`${idDoTeste}-adicionar`}
          disabled={minimo === 0}
          onClick={adicionar}
          className={`shrink-0 rounded-lg px-2.5 text-[11px] font-bold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 bg-slate-900 text-white hover:bg-slate-700 ${
            grafo ? "h-9 rounded-xl" : "h-7"
          }`}
        >
          {jaTemRegra ? "Atualizar regra" : "Adicionar regra"}
        </button>
      </div>
      <p id={`${idDoTeste}-ajuda`} className="text-[11px] text-slate-500">
        {ajuda}
      </p>
      {regras.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" data-testid={`${idDoTeste}-regras`} aria-label="Regras de mínimo de ligações">
          {regras.map((r) => (
            <li
              key={r.tipo}
              data-testid={`${idDoTeste}-regra-${r.tipo}`}
              className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 pl-2.5 pr-1 py-0.5 text-[11px] font-bold text-blue-800"
              title={`${nomeDoTipoDaRegra(r.tipo)}: ${descreverMinimo(r.minimo)}`}
            >
              <span>
                {nomeDoTipoDaRegra(r.tipo)}: mín. {r.minimo}
              </span>
              <button
                type="button"
                data-testid={`${idDoTeste}-remover-${r.tipo}`}
                aria-label={`Remover regra de ${nomeDoTipoDaRegra(r.tipo)}`}
                onClick={() => aoRemover(r.tipo)}
                className="h-4 w-4 rounded-full leading-none text-blue-700 hover:bg-blue-200 cursor-pointer"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
