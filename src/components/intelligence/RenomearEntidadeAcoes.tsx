import React, { useMemo, useState } from "react";
import { Pencil, Undo2 } from "lucide-react";
import { useCatalogo } from "../../contexts/CatalogoContext";
import { ENTITY_TYPE_META } from "../../types/intelligence";
import type { EntidadeCatalogo } from "../../types/catalogo";
import {
  MAX_NOME_DA_ENTIDADE,
  antesEDepoisDoNome,
  conferirNomeNovo,
  fraseDoDesfazerSobreValidacao,
  limparNome,
  podeRenomearEntidade,
  renomeacaoQuePodeDesfazer,
  type AntesEDepoisDoNome,
  type ConferenciaDoNome,
} from "../../utils/renomearEntidade";

function formatarData(iso: string | null | undefined): string {
  if (!iso) return "";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "" : data.toLocaleDateString("pt-BR");
}

interface AvisosProps {
  conferencia: ConferenciaDoNome;
  /** Leva a pessoa para a fusão com a entidade que já usa o nome. */
  aoSugerirFusao?: (id: string) => void;
}

/** Duplicata no mesmo tipo (bloqueia e sugere fundir) e mesmo nome em outro tipo (só aviso). */
export function AvisosDoNome({ conferencia, aoSugerirFusao }: AvisosProps) {
  const { mesmoTipo, outrosTipos, registroAntigo, problema } = conferencia;
  return (
    <div className="space-y-1.5">
      {problema && (
        <p className="text-[11px] text-rose-700" role="alert" data-testid="renomear-problema">
          {problema}
        </p>
      )}
      {mesmoTipo.map(({ entidade, como }) => (
        <div
          key={entidade.id}
          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 space-y-1"
          role="alert"
          data-testid="renomear-duplicata"
        >
          <p className="text-[11px] text-rose-900">
            <span className="font-bold">Este nome já existe.</span> A entidade "{entidade.nome}" já usa esse nome
            {como === "sinonimo" ? " (como sinônimo)" : ""}. Em vez de renomear, o certo é fundir as duas.
          </p>
          {aoSugerirFusao && (
            <button
              type="button"
              onClick={() => aoSugerirFusao(entidade.id)}
              data-testid="renomear-ir-para-fusao"
              className="text-[11px] font-bold text-rose-900 underline cursor-pointer"
            >
              Fundir com "{entidade.nome}"
            </button>
          )}
        </div>
      ))}
      {registroAntigo && (
        <p className="text-[11px] text-rose-700" role="alert" data-testid="renomear-registro-antigo">
          Já existe um registro antigo ("{registroAntigo.nome}") ocupando esse nome. Escolha outro nome ou use a fusão.
        </p>
      )}
      {mesmoTipo.length === 0 &&
        outrosTipos.slice(0, 3).map(({ entidade }) => (
          <p
            key={`${entidade.tipo}:${entidade.id}`}
            className="text-[11px] rounded-lg border border-amber-200 bg-amber-50 text-amber-900 px-2.5 py-1.5"
            data-testid="renomear-aviso-outro-tipo"
          >
            Atenção: também existe "{entidade.nome}" como {ENTITY_TYPE_META[entidade.tipo].label.toLowerCase()}. Pode ser outra
            coisa; confira antes de salvar.
          </p>
        ))}
    </div>
  );
}

/** "O nome era:" / "Vai virar:" e o que mais muda. */
export function ConfirmacaoDoNome({ antesDepois }: { antesDepois: AntesEDepoisDoNome }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-2" data-testid="renomear-confirmacao">
      <div>
        <p className="text-[11px] font-bold text-slate-600">O nome era:</p>
        <p className="text-xs text-slate-900" data-testid="renomear-era">
          {antesDepois.eraNome}
        </p>
      </div>
      <div>
        <p className="text-[11px] font-bold text-slate-600">Vai virar:</p>
        <p className="text-xs font-bold text-slate-900" data-testid="renomear-vira">
          {antesDepois.vaiVirar}
        </p>
      </div>
      <ul className="text-[11px] text-slate-600 list-disc pl-4 space-y-0.5">
        {antesDepois.nomeAntigoViraSinonimo && (
          <li data-testid="renomear-vira-sinonimo">O nome antigo continua valendo como sinônimo, então a busca e os POPs que o citam seguem ligados.</li>
        )}
        <li>As ligações com outras entidades e com os POPs continuam as mesmas.</li>
        {antesDepois.voltaAValidar && (
          <li data-testid="renomear-volta-a-validar">A entidade volta para "a validar".</li>
        )}
      </ul>
    </div>
  );
}

interface Props {
  entidade: EntidadeCatalogo;
  className?: string;
  aoSugerirFusao?: (id: string) => void;
}

/** Só o administrador da organização renomeia (e desfaz). Usuário comum nem vê o botão. */
export function RenomearEntidade({ entidade, className = "", aoSugerirFusao }: Props) {
  const { ehAdmin, catalogo, renomear, desfazerRenomeacao, ocupado } = useCatalogo();
  const [etapa, setEtapa] = useState<"fechado" | "editando" | "confirmando">("fechado");
  const [nome, setNome] = useState(entidade.nome);
  const [mensagem, setMensagem] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);

  const conferencia = useMemo(
    () => (etapa === "fechado" ? null : conferirNomeNovo(catalogo, entidade, nome)),
    [etapa, catalogo, entidade, nome]
  );

  if (!podeRenomearEntidade(ehAdmin, entidade)) return null;

  const renomeacaoAtual = renomeacaoQuePodeDesfazer(entidade);
  const bloqueado = !conferencia || !!conferencia.problema || conferencia.mesmoTipo.length > 0 || !!conferencia.registroAntigo;

  const abrir = () => {
    setNome(entidade.nome);
    setMensagem(null);
    setEtapa("editando");
  };

  const fechar = () => {
    setEtapa("fechado");
    setNome(entidade.nome);
  };

  const confirmar = async () => {
    const resultado = await renomear(entidade, nome);
    if (resultado.ok === false) {
      setMensagem({ tom: "erro", texto: resultado.motivo });
      setEtapa("editando");
      return;
    }
    setMensagem({
      tom: "ok",
      texto: `Nome alterado para "${limparNome(nome)}".${resultado.voltaAValidar ? ' A entidade voltou para "a validar".' : ""}`,
    });
    setEtapa("fechado");
  };

  const desfazer = async () => {
    const quemValidou = entidade.renomeada?.validacao_anterior?.validado_por_nome || null;
    const resultado = await desfazerRenomeacao(entidade);
    setDesfazendo(false);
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
    <div className={`space-y-2 ${className}`} data-testid="renomear">
      {etapa === "fechado" && (
        <button
          type="button"
          disabled={ocupado}
          onClick={abrir}
          data-testid="renomear-abrir"
          className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer disabled:opacity-50"
        >
          <Pencil className="w-3 h-3" />
          Editar nome
        </button>
      )}

      {etapa === "editando" && conferencia && (
        <div className="space-y-1.5">
          <label className="block text-[11px] font-bold text-slate-700" htmlFor={`nome-${entidade.tipo}-${entidade.id}`}>
            Nome da entidade (só administrador)
          </label>
          <input
            id={`nome-${entidade.tipo}-${entidade.id}`}
            value={nome}
            maxLength={MAX_NOME_DA_ENTIDADE}
            onChange={(e) => setNome(e.target.value)}
            data-testid="renomear-nome"
            className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <AvisosDoNome
            conferencia={conferencia}
            aoSugerirFusao={
              aoSugerirFusao
                ? (id) => {
                    aoSugerirFusao(id);
                    fechar();
                  }
                : undefined
            }
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={bloqueado || ocupado}
              onClick={() => setEtapa("confirmando")}
              data-testid="renomear-continuar"
              className="text-[11px] font-bold bg-slate-900 hover:bg-slate-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              Ver o que vai acontecer
            </button>
            <button
              type="button"
              onClick={fechar}
              data-testid="renomear-cancelar"
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {etapa === "confirmando" && (
        <div className="space-y-2">
          <ConfirmacaoDoNome antesDepois={antesEDepoisDoNome(entidade, nome)} />
          {conferencia && conferencia.outrosTipos.length > 0 && <AvisosDoNome conferencia={{ ...conferencia, problema: null }} />}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void confirmar()}
              data-testid="renomear-confirmar"
              className="text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              Confirmar novo nome
            </button>
            <button
              type="button"
              disabled={ocupado}
              onClick={() => setEtapa("editando")}
              data-testid="renomear-voltar"
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 cursor-pointer"
            >
              Voltar
            </button>
          </div>
        </div>
      )}

      {etapa === "fechado" && renomeacaoAtual && (
        <div className="space-y-1" data-testid="renomear-ultima">
          <p className="text-[11px] text-slate-600">
            Renomeada de "{renomeacaoAtual.nome_anterior}"
            {renomeacaoAtual.feita_por_nome ? ` por ${renomeacaoAtual.feita_por_nome}` : ""}
            {renomeacaoAtual.feita_em ? ` em ${formatarData(renomeacaoAtual.feita_em)}` : ""}.
          </p>
          {desfazendo ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void desfazer()}
                data-testid="renomear-desfazer-confirmar"
                className="text-[11px] font-bold bg-slate-900 hover:bg-slate-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
              >
                Sim, voltar ao nome antigo
              </button>
              <button
                type="button"
                onClick={() => setDesfazendo(false)}
                className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 cursor-pointer"
              >
                Não
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => {
                setMensagem(null);
                setDesfazendo(true);
              }}
              data-testid="renomear-desfazer"
              className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer disabled:opacity-50"
            >
              <Undo2 className="w-3 h-3" />
              Desfazer renomeação
            </button>
          )}
        </div>
      )}

      {mensagem && (
        <p
          className={`text-[11px] rounded-lg border px-2.5 py-1.5 ${
            mensagem.tom === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
          role={mensagem.tom === "erro" ? "alert" : "status"}
          data-testid="renomear-mensagem"
        >
          {mensagem.texto}
        </p>
      )}
    </div>
  );
}
