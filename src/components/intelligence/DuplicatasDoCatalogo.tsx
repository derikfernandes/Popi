import React, { useMemo, useState } from "react";
import { GitMerge, Scale, X } from "lucide-react";
import { useCatalogo } from "../../contexts/CatalogoContext";
import type { ResultadoFusao } from "../../firebaseFusaoCore";
import type { EntidadeCatalogo } from "../../types/catalogo";
import { ENTITY_TYPE_META, type KnowledgeEntityType } from "../../types/intelligence";
import { STATUS_VISUAL } from "./EntidadeCatalogoAcoes";
import { FundirEntidade } from "./FusaoEntidadeAcoes";
import type { IndiceDeLigacoes } from "../../utils/explorarCatalogo";
import { compararEntidades, type ParDeDuplicata } from "../../utils/visaoCatalogo";
import type { RefDeNavegacao } from "../../utils/explorarCatalogo";

interface Props {
  pares: ParDeDuplicata[];
  indice: IndiceDeLigacoes;
  secretariasPorId: Map<string, string>;
  aoAbrir: (ref: RefDeNavegacao) => void;
  aoFundir: (resultado: Extract<ResultadoFusao, { ok: true }>) => void;
}

function nomeDoTipo(tipo: string): string {
  return ENTITY_TYPE_META[tipo as KnowledgeEntityType]?.label || tipo;
}

function dataCurta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "—" : data.toLocaleDateString("pt-BR");
}

/** Todas as possíveis duplicatas, de todos os tipos, numa lista só. */
export default function DuplicatasDoCatalogo({ pares, indice, secretariasPorId, aoAbrir, aoFundir }: Props) {
  const { podeValidar, descartarDuplicata, ocupado } = useCatalogo();
  const [comparando, setComparando] = useState<{ chave: string; comFusao: boolean } | null>(null);
  const chaveDo = (p: ParDeDuplicata) => `${p.entidade.tipo}:${p.entidade.id}`;

  return (
    <div className="space-y-4" data-testid="duplicatas">
      <header>
        <h2 className="text-base font-extrabold text-slate-900">Possíveis duplicatas</h2>
        <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
          Entidades que parecem ser a mesma coisa com nomes diferentes. Compare as duas antes de decidir: dá para fundir
          (e desfazer depois) ou dizer que são diferentes.
        </p>
      </header>

      {pares.length === 0 ? (
        <p
          className="text-sm rounded-xl border border-dashed border-slate-300 bg-white text-slate-600 px-4 py-6"
          data-testid="duplicatas-vazio"
        >
          Nenhuma possível duplicata no momento.
        </p>
      ) : (
        <ul className="space-y-2">
          {pares.map((par) => {
            const chave = chaveDo(par);
            const aberto = comparando?.chave === chave;
            return (
              <li
                key={chave}
                className="rounded-xl border border-amber-200 bg-white p-3 space-y-2"
                data-testid={`duplicata-${par.entidade.tipo}-${par.entidade.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{nomeDoTipo(par.entidade.tipo)}</p>
                    <p className="text-sm text-slate-900">
                      <button
                        type="button"
                        onClick={() => aoAbrir({ tipo: par.entidade.tipo, id: par.entidade.id })}
                        className="font-bold hover:text-blue-700 cursor-pointer text-left"
                      >
                        {par.entidade.nome}
                      </button>
                      <span className="text-slate-500"> parece com </span>
                      {par.alvo ? (
                        <button
                          type="button"
                          onClick={() => aoAbrir({ tipo: par.alvo!.tipo, id: par.alvo!.id })}
                          className="font-bold hover:text-blue-700 cursor-pointer text-left"
                        >
                          {par.alvo.nome}
                        </button>
                      ) : (
                        <span className="font-bold">{par.nomeDoAlvo}</span>
                      )}
                    </p>
                    <p className="text-[11px] text-amber-900 mt-0.5">{par.motivo}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {par.alvo ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setComparando(aberto && !comparando?.comFusao ? null : { chave, comFusao: false })}
                          aria-expanded={aberto}
                          data-testid={`duplicata-comparar-${par.entidade.tipo}-${par.entidade.id}`}
                          className="inline-flex items-center gap-1 text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 px-2.5 py-1.5 rounded-lg cursor-pointer"
                        >
                          <Scale className="w-3.5 h-3.5" />
                          Comparar
                        </button>
                        <button
                          type="button"
                          onClick={() => setComparando({ chave, comFusao: true })}
                          data-testid={`duplicata-fundir-${par.entidade.tipo}-${par.entidade.id}`}
                          className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer"
                        >
                          <GitMerge className="w-3.5 h-3.5" />
                          Fundir
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-500">A outra entidade não está disponível para você.</span>
                    )}
                    {podeValidar(par.entidade) && (
                      <button
                        type="button"
                        disabled={ocupado}
                        onClick={() => void descartarDuplicata(par.entidade)}
                        data-testid={`duplicata-sao-diferentes-${par.entidade.tipo}-${par.entidade.id}`}
                        className="text-[11px] font-bold text-amber-900 underline cursor-pointer disabled:opacity-50"
                      >
                        São diferentes
                      </button>
                    )}
                  </div>
                </div>

                {aberto && par.alvo && (
                  <Comparacao
                    a={par.entidade}
                    b={par.alvo}
                    indice={indice}
                    secretariasPorId={secretariasPorId}
                    comFusao={comparando!.comFusao}
                    aoFechar={() => setComparando(null)}
                    aoFundir={(r) => {
                      setComparando(null);
                      aoFundir(r);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Comparacao({
  a,
  b,
  indice,
  secretariasPorId,
  comFusao,
  aoFechar,
  aoFundir,
}: {
  a: EntidadeCatalogo;
  b: EntidadeCatalogo;
  indice: IndiceDeLigacoes;
  secretariasPorId: Map<string, string>;
  comFusao: boolean;
  aoFechar: () => void;
  aoFundir: (resultado: Extract<ResultadoFusao, { ok: true }>) => void;
}) {
  const c = useMemo(() => compararEntidades(a, b, indice), [a, b, indice]);
  const nomesSecretarias = (e: EntidadeCatalogo) =>
    (e.secretaria_ids || []).map((id) => secretariasPorId.get(id)).filter(Boolean).join(", ") || "—";

  const linhas: Array<[string, (e: EntidadeCatalogo) => React.ReactNode]> = [
    ["Situação", (e) => STATUS_VISUAL[e.validacao?.status || "pendente"].rotulo],
    ["Também aparece como", (e) => (e.sinonimos.length > 0 ? e.sinonimos.join(", ") : "—")],
    ["Definição", (e) => (e.definicao || "").trim() || "Sem definição"],
    ["POPIs que citam", (e) => e.total_popis],
    ["Relações", (e) => (e === a ? c.ligacoesA : c.ligacoesB)],
    ["Secretarias", nomesSecretarias],
    ["Última vez usada", (e) => dataCurta(e.ultimo_uso_em)],
  ];

  const emComum = [
    c.popisEmComum.length > 0 ? `${c.popisEmComum.length} ${c.popisEmComum.length === 1 ? "POPI em comum" : "POPIs em comum"}` : null,
    c.secretariasEmComum.length > 0
      ? `${c.secretariasEmComum.length} ${c.secretariasEmComum.length === 1 ? "secretaria em comum" : "secretarias em comum"}`
      : null,
    c.sinonimosEmComum.length > 0 ? "nome ou sinônimo igual" : null,
    c.ligadasAsDuas.length > 0 ? `ligadas às mesmas entidades: ${c.ligadasAsDuas.slice(0, 5).join(", ")}` : null,
  ].filter(Boolean);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3" data-testid="duplicata-comparacao">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] text-slate-700" data-testid="duplicata-em-comum">
          {emComum.length > 0 ? `O que têm em comum: ${emComum.join("; ")}.` : "Não têm POPIs, secretarias ou ligações em comum."}
        </p>
        <button
          type="button"
          aria-label="Fechar comparação"
          onClick={aoFechar}
          className="p-1 rounded hover:bg-slate-200 text-slate-500 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead>
            <tr className="text-left text-[11px] font-bold text-slate-500">
              <th scope="col" className="pr-3 py-1 w-36" />
              <th scope="col" className="pr-3 py-1 text-slate-900">{a.nome}</th>
              <th scope="col" className="py-1 text-slate-900">{b.nome}</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map(([rotulo, valor]) => (
              <tr key={rotulo} className="border-t border-slate-200 align-top">
                <th scope="row" className="pr-3 py-1 text-left font-bold text-slate-600">{rotulo}</th>
                <td className="pr-3 py-1 text-slate-800 break-words max-w-xs">{valor(a)}</td>
                <td className="py-1 text-slate-800 break-words max-w-xs">{valor(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {comFusao && <FundirEntidade entidade={a} sugestaoId={b.id} aoFundir={aoFundir} />}
      {!comFusao && (
        <p className="text-[11px] text-slate-500">Para juntar as duas, use "Fundir". Nada muda enquanto você só compara.</p>
      )}
    </div>
  );
}
