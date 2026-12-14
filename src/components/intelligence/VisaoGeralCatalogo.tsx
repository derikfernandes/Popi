import React from "react";
import { ENTITY_TYPE_META, type KnowledgeEntityType, type RegraMinimoLigacoes } from "../../types/intelligence";
import { descreverRegrasDeLigacoes, regrasDeLigacoesLigadas } from "../../utils/minimoLigacoes";
import { totalDoResumo, type ResumoDoTipo } from "../../utils/visaoCatalogo";

export type AtalhoDeFiltro =
  | "todas"
  | "validada"
  | "pendente"
  | "rejeitada"
  | "semDefinicao"
  | "semRelacao"
  | "semPopi"
  | "duplicata"
  | "inativas";

interface Props {
  resumo: ResumoDoTipo[];
  /** Abre a lista do tipo, já com o filtro escolhido. */
  aoAbrirTipo: (tipo: KnowledgeEntityType, filtro: AtalhoDeFiltro) => void;
  quantidadeDePares: number;
  quantidadeNoHistorico: number;
  /** Regras de mínimo de ligações em uso (vazio = sem filtro): os números do resumo já vêm filtrados. */
  regrasLigacoes?: RegraMinimoLigacoes[];
  aoVerDuplicatas: () => void;
  aoVerHistorico: () => void;
}

function nomeDoTipo(tipo: KnowledgeEntityType): string {
  return tipo === "entrada_saida" ? "Entradas e saídas" : ENTITY_TYPE_META[tipo].pluralLabel;
}

function Numero({
  valor,
  tipo,
  filtro,
  aoAbrirTipo,
  alerta = false,
}: {
  valor: number;
  tipo: KnowledgeEntityType;
  filtro: AtalhoDeFiltro;
  aoAbrirTipo: Props["aoAbrirTipo"];
  alerta?: boolean;
}) {
  if (valor === 0) return <span className="text-slate-300 font-mono">0</span>;
  return (
    <button
      type="button"
      onClick={() => aoAbrirTipo(tipo, filtro)}
      data-testid={`visao-geral-${tipo}-${filtro}`}
      className={`font-mono font-bold underline decoration-dotted cursor-pointer hover:text-blue-700 ${
        alerta ? "text-amber-800" : "text-slate-800"
      }`}
    >
      {valor}
    </button>
  );
}

/** Um quadro por tipo: quanto há, em que situação está e o que falta. Cada número abre a lista correspondente. */
export default function VisaoGeralCatalogo({
  resumo,
  quantidadeDePares,
  quantidadeNoHistorico,
  regrasLigacoes = [],
  aoAbrirTipo,
  aoVerDuplicatas,
  aoVerHistorico,
}: Props) {
  const total = totalDoResumo(resumo);

  return (
    <div className="space-y-4" data-testid="visao-geral">
      <header>
        <h2 className="text-base font-extrabold text-slate-900">Visão geral do catálogo</h2>
        <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
          O que existe em cada tipo, em que situação está e o que ainda falta. Clique num número para ver a lista.
        </p>
        {regrasDeLigacoesLigadas(regrasLigacoes) && (
          <p className="text-xs font-bold text-blue-800 mt-1" data-testid="visao-geral-minimo-ligacoes">
            Contando só entidades que cumprem as regras de ligações ({descreverRegrasDeLigacoes(regrasLigacoes)}). Tipos sem regra
            não são filtrados. O histórico não muda.
          </p>
        )}
      </header>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2" data-testid="visao-geral-totais">
        {[
          ["Entidades ativas", total.ativas, "text-slate-900"],
          ["Validadas", total.validadas, "text-emerald-700"],
          ["A validar", total.pendentes, "text-amber-700"],
          ["Sem definição", total.semDefinicao, "text-slate-900"],
        ].map(([rotulo, valor, cor]) => (
          <div key={rotulo as string} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
            <p className="text-[11px] font-bold text-slate-500">{rotulo}</p>
            <p className={`text-xl font-extrabold ${cor}`}>{valor}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={aoVerDuplicatas}
          data-testid="visao-geral-ir-duplicatas"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-left cursor-pointer hover:bg-amber-100"
        >
          <p className="text-xs font-bold text-amber-950">
            {quantidadeDePares} {quantidadeDePares === 1 ? "possível duplicata" : "possíveis duplicatas"}
          </p>
          <p className="text-[11px] text-amber-900">Ver todas, de todos os tipos</p>
        </button>
        <button
          type="button"
          onClick={aoVerHistorico}
          data-testid="visao-geral-ir-historico"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-left cursor-pointer hover:bg-slate-50"
        >
          <p className="text-xs font-bold text-slate-900">
            {quantidadeNoHistorico} no histórico
          </p>
          <p className="text-[11px] text-slate-600">Fundidas, arquivadas, movidas de tipo e renomeadas</p>
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-xs" data-testid="visao-geral-tabela">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              <th scope="col" className="px-2 py-1.5 text-left">Tipo</th>
              <th scope="col" className="px-2 py-1.5 text-right">Ativas</th>
              <th scope="col" className="px-2 py-1.5 text-right">Validadas</th>
              <th scope="col" className="px-2 py-1.5 text-right">A validar</th>
              <th scope="col" className="px-2 py-1.5 text-right">Rejeitadas</th>
              <th scope="col" className="px-2 py-1.5 text-right">Sem definição</th>
              <th scope="col" className="px-2 py-1.5 text-right">Sem relação</th>
              <th scope="col" className="px-2 py-1.5 text-right">Sem POPI</th>
              <th scope="col" className="px-2 py-1.5 text-right">Duplicatas</th>
              <th scope="col" className="px-2 py-1.5 text-right">Histórico</th>
            </tr>
          </thead>
          <tbody>
            {resumo.map((r) => (
              <tr key={r.tipo} className="border-b border-slate-100 last:border-0" data-testid={`visao-geral-linha-${r.tipo}`}>
                <th scope="row" className="px-2 py-1.5 text-left font-bold text-slate-900">
                  {nomeDoTipo(r.tipo)}
                </th>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.ativas} tipo={r.tipo} filtro="todas" aoAbrirTipo={aoAbrirTipo} />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.validadas} tipo={r.tipo} filtro="validada" aoAbrirTipo={aoAbrirTipo} />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.pendentes} tipo={r.tipo} filtro="pendente" aoAbrirTipo={aoAbrirTipo} />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.rejeitadas} tipo={r.tipo} filtro="rejeitada" aoAbrirTipo={aoAbrirTipo} />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.semDefinicao} tipo={r.tipo} filtro="semDefinicao" aoAbrirTipo={aoAbrirTipo} alerta />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.semRelacao} tipo={r.tipo} filtro="semRelacao" aoAbrirTipo={aoAbrirTipo} alerta />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.semPopi} tipo={r.tipo} filtro="semPopi" aoAbrirTipo={aoAbrirTipo} alerta />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.duplicatas} tipo={r.tipo} filtro="duplicata" aoAbrirTipo={aoAbrirTipo} alerta />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Numero valor={r.noHistorico} tipo={r.tipo} filtro="inativas" aoAbrirTipo={aoAbrirTipo} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
