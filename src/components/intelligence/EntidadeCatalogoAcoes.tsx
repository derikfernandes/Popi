import React, { useState } from "react";
import { CheckCircle2, Clock, Pencil, RotateCcw, XCircle } from "lucide-react";
import { useCatalogo } from "../../contexts/CatalogoContext";
import { ENTITY_TYPE_META, type KnowledgeEntityType } from "../../types/intelligence";
import type { EntidadeCatalogo, StatusValidacaoEntidade } from "../../types/catalogo";
import {
  MAX_OBSERVACAO_VALIDACAO,
  planejarReclassificacao,
  tiposDeDestinoDaReclassificacao,
} from "../../utils/catalogoEntidades";

export const STATUS_VISUAL: Record<
  StatusValidacaoEntidade,
  { rotulo: string; classes: string; Icone: React.ComponentType<{ className?: string }> }
> = {
  pendente: { rotulo: "A validar", classes: "bg-amber-50 text-amber-800 border-amber-200", Icone: Clock },
  validada: { rotulo: "Validada", classes: "bg-emerald-50 text-emerald-800 border-emerald-200", Icone: CheckCircle2 },
  rejeitada: { rotulo: "Rejeitada", classes: "bg-rose-50 text-rose-800 border-rose-200", Icone: XCircle },
};

const MAX_DEFINICAO = 1000;

function formatarData(iso: string | null | undefined): string {
  if (!iso) return "";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "" : data.toLocaleDateString("pt-BR");
}

export function textoDaValidacao(entidade: EntidadeCatalogo): string {
  const v = entidade.validacao;
  if (!v || v.status === "pendente") {
    return entidade.tipo === "procedimento"
      ? "Fica validado quando o POPI for aprovado."
      : "Ninguém validou esta entidade ainda.";
  }
  const verbo = v.status === "validada" ? "Validada" : "Rejeitada";
  if (v.origem === "aprovacao_popi") return `Validado porque o POPI foi aprovado${v.validado_em ? ` (${formatarData(v.validado_em)})` : ""}.`;
  const quem = v.validado_por_nome ? ` por ${v.validado_por_nome}` : "";
  const quando = v.validado_em ? ` em ${formatarData(v.validado_em)}` : "";
  return `${verbo}${quem}${quando}.`;
}

interface BlocoValidacaoProps {
  entidade: EntidadeCatalogo;
  className?: string;
}

/** Quem, quando e botões de validar, rejeitar e voltar a "a validar". */
export function BlocoValidacaoEntidade({ entidade, className = "" }: BlocoValidacaoProps) {
  const { podeValidar, validar, ocupado, erro, limparErro } = useCatalogo();
  const [rejeitando, setRejeitando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const status = entidade.validacao?.status || "pendente";
  const visual = STATUS_VISUAL[status];
  const Icone = visual.Icone;
  const pode = podeValidar(entidade);
  const obs = entidade.validacao?.observacao;

  const aplicar = async (acao: "validar" | "rejeitar" | "pendente") => {
    const ok = await validar([entidade], acao, acao === "rejeitar" ? motivo : undefined);
    if (ok) {
      setRejeitando(false);
      setMotivo("");
    }
  };

  return (
    <div className={`space-y-2 ${className}`} data-testid={`validacao-${entidade.tipo}-${entidade.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${visual.classes}`}>
          <Icone className="w-3 h-3" />
          {visual.rotulo}
        </span>
        <span className="text-[11px] text-slate-600">{textoDaValidacao(entidade)}</span>
      </div>
      {status === "rejeitada" && (
        <p className="text-[11px] text-slate-600">
          {obs ? `Motivo: ${obs}. ` : ""}A IA não vai criar esta entidade de novo nas próximas análises.
        </p>
      )}

      {entidade.tipo === "procedimento" ? (
        <p className="text-[11px] text-slate-500">
          O procedimento acompanha o POPI: um POPI aprovado já conta como procedimento validado.
        </p>
      ) : entidade.status_registro !== "ativo" ? (
        <p className="text-[11px] text-slate-500">Esta entidade está arquivada e não pode ser validada.</p>
      ) : !pode ? (
        <p className="text-[11px] text-slate-500">
          Só quem acessa a secretaria desta entidade, ou o administrador da organização, pode validar.
        </p>
      ) : rejeitando ? (
        <div className="space-y-1.5">
          <label className="block text-[11px] font-bold text-slate-700" htmlFor={`motivo-${entidade.tipo}-${entidade.id}`}>
            Motivo (opcional)
          </label>
          <textarea
            id={`motivo-${entidade.tipo}-${entidade.id}`}
            value={motivo}
            maxLength={MAX_OBSERVACAO_VALIDACAO}
            onChange={(e) => setMotivo(e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-rose-200"
            data-testid="validacao-motivo"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void aplicar("rejeitar")}
              data-testid="validacao-confirmar-rejeicao"
              className="text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              Confirmar rejeição
            </button>
            <button
              type="button"
              onClick={() => {
                setRejeitando(false);
                limparErro();
              }}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {status !== "validada" && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void aplicar("validar")}
              data-testid="validacao-validar"
              className="inline-flex items-center gap-1 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Validar
            </button>
          )}
          {status !== "rejeitada" && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => setRejeitando(true)}
              data-testid="validacao-rejeitar"
              className="inline-flex items-center gap-1 text-[11px] font-bold bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" />
              Rejeitar
            </button>
          )}
          {status !== "pendente" && (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void aplicar("pendente")}
              data-testid="validacao-voltar"
              className="inline-flex items-center gap-1 text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Voltar para "a validar"
            </button>
          )}
        </div>
      )}
      {erro && (
        <p className="text-[11px] text-rose-700" role="alert" data-testid="validacao-erro">
          {erro}
        </p>
      )}
    </div>
  );
}

interface BlocoDefinicaoProps {
  entidade: EntidadeCatalogo;
  className?: string;
  /** "leitura": só o texto. "editor": só o botão de editar (o texto fica em outro lugar da tela). */
  modo?: "completo" | "leitura" | "editor";
}

/** Mostra a definição e deixa quem pode validar editá-la. */
export function BlocoDefinicaoEntidade({ entidade, className = "", modo = "completo" }: BlocoDefinicaoProps) {
  const { podeValidar, salvarDefinicao, ocupado } = useCatalogo();
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(entidade.definicao || "");
  const procedimento = entidade.tipo === "procedimento";
  const definicao = procedimento ? entidade.resumo : entidade.definicao;
  const pode = modo !== "leitura" && !procedimento && podeValidar(entidade);

  const salvar = async (validarJunto: boolean) => {
    const ok = await salvarDefinicao(entidade, texto, validarJunto);
    if (ok) setEditando(false);
  };

  if (editando) {
    return (
      <div className={`space-y-1.5 ${className}`}>
        <textarea
          value={texto}
          maxLength={MAX_DEFINICAO}
          onChange={(e) => setTexto(e.target.value)}
          rows={3}
          aria-label="Definição da entidade"
          data-testid="definicao-texto"
          className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-200"
        />
        {entidade.validacao?.status === "validada" && (
          <p className="text-[11px] text-slate-500">
            Se você só salvar, a entidade volta para "a validar". Use "Salvar e validar" para mantê-la validada.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={ocupado}
            onClick={() => void salvar(false)}
            data-testid="definicao-salvar"
            className="text-[11px] font-bold bg-slate-900 hover:bg-slate-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
          >
            Salvar
          </button>
          <button
            type="button"
            disabled={ocupado}
            onClick={() => void salvar(true)}
            data-testid="definicao-salvar-validar"
            className="text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
          >
            Salvar e validar
          </button>
          <button
            type="button"
            onClick={() => {
              setEditando(false);
              setTexto(entidade.definicao || "");
            }}
            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </div>
    );
  }

  if (modo === "editor" && !pode) return null;

  return (
    <div className={className}>
      {modo === "editor" ? null : definicao ? (
        <p className="text-xs text-slate-700 leading-relaxed">
          {definicao}
          {!procedimento && entidade.definicao_origem === "ia" && (
            <span className="ml-1.5 text-[10px] font-bold text-slate-500">(sugerida pela IA)</span>
          )}
        </p>
      ) : (
        <p className="text-xs text-slate-400 italic">Ainda sem definição.</p>
      )}
      {pode && (
        <button
          type="button"
          onClick={() => {
            setTexto(entidade.definicao || "");
            setEditando(true);
          }}
          data-testid="definicao-editar"
          className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
          Editar definição
        </button>
      )}
    </div>
  );
}

/** Só o admin da organização muda o tipo de uma entidade. */
export function MudarTipoEntidade({ entidade, className = "" }: { entidade: EntidadeCatalogo; className?: string }) {
  const { ehAdmin, mudarTipo, ocupado } = useCatalogo();
  const destinos = tiposDeDestinoDaReclassificacao(entidade);
  const [destino, setDestino] = useState<KnowledgeEntityType | "">("");
  if (!ehAdmin || entidade.status_registro !== "ativo" || destinos.length === 0) return null;

  const plano = destino ? planejarReclassificacao(entidade, destino, "", new Date().toISOString()) : null;
  const motivo = plano && plano.ok === false ? plano.motivo : null;

  return (
    <div className={`space-y-1.5 ${className}`} data-testid="mudar-tipo">
      <label className="block text-[11px] font-bold text-slate-700" htmlFor={`tipo-${entidade.tipo}-${entidade.id}`}>
        Esta entidade é de outro tipo? (só administrador)
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={`tipo-${entidade.tipo}-${entidade.id}`}
          value={destino}
          onChange={(e) => setDestino(e.target.value as KnowledgeEntityType | "")}
          data-testid="mudar-tipo-select"
          className="h-8 rounded-lg border border-slate-200 bg-white text-xs px-2"
        >
          <option value="">Escolha o tipo certo</option>
          {destinos.map((t) => (
            <option key={t} value={t}>
              {ENTITY_TYPE_META[t].label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!destino || !!motivo || ocupado}
          onClick={() => destino && void mudarTipo(entidade, destino)}
          data-testid="mudar-tipo-confirmar"
          className="text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
        >
          Mudar tipo
        </button>
      </div>
      {motivo ? (
        <p className="text-[11px] text-rose-700">{motivo}</p>
      ) : (
        <p className="text-[11px] text-slate-500">
          A entidade vai para o novo tipo e precisa ser validada de novo. A IA passa a usar o novo tipo.
        </p>
      )}
    </div>
  );
}
