import React, { useEffect, useState } from "react";
import { MAX_MINIMO_LIGACOES, normalizarMinimoLigacoes } from "../../utils/minimoLigacoes";

interface Props {
  /** Valor em uso (0 = sem filtro). */
  valor: number;
  aoMudar: (minimo: number) => void;
  /** "grafo": bloco com título e ajuda no painel de filtros; "catalogo": campo pequeno na barra de filtros. */
  variante?: "catalogo" | "grafo";
  idDoTeste?: string;
}

/** Texto do campo para um valor em uso: vazio quando não há filtro. */
export function textoDoMinimo(valor: number): string {
  return valor > 0 ? String(valor) : "";
}

/**
 * Campo numérico "Mínimo de ligações". Vazio ou 0 = sem filtro. A pessoa pode apagar e digitar à vontade:
 * o filtro só recebe números válidos, e o texto volta a acompanhar o valor quando ele é limpo por fora.
 */
export default function FiltroMinimoLigacoes({ valor, aoMudar, variante = "catalogo", idDoTeste = "filtro-minimo-ligacoes" }: Props) {
  const [texto, setTexto] = useState(textoDoMinimo(valor));

  useEffect(() => {
    setTexto((atual) => (normalizarMinimoLigacoes(atual) === valor ? atual : textoDoMinimo(valor)));
  }, [valor]);

  const mudar = (novo: string) => {
    setTexto(novo);
    const minimo = normalizarMinimoLigacoes(novo);
    if (minimo !== valor) aoMudar(minimo);
  };

  const campo = (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={MAX_MINIMO_LIGACOES}
      step={1}
      value={texto}
      placeholder="0"
      onChange={(e) => mudar(e.target.value)}
      onBlur={() => setTexto(textoDoMinimo(valor))}
      id={idDoTeste}
      data-testid={idDoTeste}
      aria-describedby={`${idDoTeste}-ajuda`}
      className={
        variante === "grafo"
          ? "w-full h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:bg-white transition"
          : "h-7 w-16 rounded-lg border border-slate-200 bg-white text-[11px] font-medium px-1.5"
      }
    />
  );

  if (variante === "grafo") {
    return (
      <div className="space-y-2" data-testid={`${idDoTeste}-bloco`}>
        <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400" htmlFor={idDoTeste}>
          Mínimo de ligações
        </label>
        {campo}
        <p id={`${idDoTeste}-ajuda`} className="text-[11px] text-slate-500">
          Mostra só entidades com pelo menos esse número de relações ativas. Vazio ou 0 mostra todas.
        </p>
      </div>
    );
  }

  return (
    <label
      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700"
      title="Mostra só entidades com pelo menos esse número de relações ativas. Vazio ou 0 mostra todas."
    >
      Mínimo de ligações
      {campo}
      <span id={`${idDoTeste}-ajuda`} className="sr-only">
        Mostra só entidades com pelo menos esse número de relações ativas. Vazio ou 0 mostra todas.
      </span>
    </label>
  );
}
