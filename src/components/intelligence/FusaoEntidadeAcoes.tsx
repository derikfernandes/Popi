import React, { useEffect, useMemo, useState } from "react";
import { GitMerge, Sparkles, Undo2 } from "lucide-react";
import { useCatalogo } from "../../contexts/CatalogoContext";
import type { PreviaDaFusao, ResultadoFusao } from "../../firebaseFusaoCore";
import type { EntidadeCatalogo } from "../../types/catalogo";
import { MAX_RELACOES_NA_FUSAO } from "../../utils/fusaoEntidades";
import {
  ESTADO_INICIAL_DA_ESCOLHA,
  MAX_DEFINICAO_NA_FUSAO,
  escolhaDoEstado,
  fraseDoDesfazerSobreDefinicao,
  pedirSugestaoDeJuncao,
  precisaEscolherDefinicao,
  type AntesEDepoisDaDefinicao,
  type EstadoDaEscolhaDeDefinicao,
} from "../../utils/definicaoNaFusao";
import { juntarDefinicoesComIA } from "../../services/intelligenceApi";

function plural(n: number, singular: string, pluralTexto: string): string {
  return `${n} ${n === 1 ? singular : pluralTexto}`;
}

function formatarData(iso: string | null | undefined): string {
  if (!iso) return "";
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? "" : data.toLocaleDateString("pt-BR");
}

/** Resumo em linguagem simples do que a fusão vai fazer. */
export function ResumoDaFusao({ previa }: { previa: PreviaDaFusao }) {
  const { fica, duplicado, sinonimosNovos, popisNovos, relacoes, avisos } = previa;
  return (
    <div
      className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950"
      data-testid="fusao-resumo"
    >
      <p>
        <span className="font-bold">Vai ficar:</span> {fica.nome}
      </p>
      <p>
        <span className="font-bold">Vai deixar de aparecer:</span> {duplicado.nome}
      </p>
      <ul className="list-disc pl-4 space-y-0.5">
        <li>
          {sinonimosNovos.length > 0
            ? `${plural(sinonimosNovos.length, "nome passa", "nomes passam")} a ser "também aparece como": ${sinonimosNovos.join(", ")}.`
            : "Nenhum nome novo para guardar como sinônimo."}
        </li>
        <li>
          {popisNovos > 0
            ? `${plural(popisNovos, "POPI", "POPIs")} da outra entidade passa${popisNovos === 1 ? "" : "m"} a apontar para esta.`
            : "Os POPIs já eram os mesmos."}
        </li>
        <li>
          {relacoes.total === 0
            ? "Nenhuma relação para ajustar."
            : [
                relacoes.repontadas > 0 ? plural(relacoes.repontadas, "relação passa", "relações passam") + " a apontar para a que fica" : null,
                relacoes.unidas > 0 ? plural(relacoes.unidas, "relação repetida é unida", "relações repetidas são unidas") : null,
                relacoes.arquivadas > 0
                  ? plural(relacoes.arquivadas, "relação entre as duas é arquivada", "relações entre as duas são arquivadas")
                  : null,
              ]
                .filter(Boolean)
                .join("; ") + "."}
        </li>
      </ul>
      {avisos.map((aviso) => (
        <p key={aviso} className="font-semibold">
          {aviso}
        </p>
      ))}
      <p>Dá para desfazer a fusão depois, enquanto a entidade que ficou continuar ativa.</p>
    </div>
  );
}

/** Antes e depois da definição, igual para as três opções. */
export function AntesEDepoisDaFusao({ definicao }: { definicao: AntesEDepoisDaDefinicao }) {
  return (
    <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-800" data-testid="fusao-antes-depois">
      <p className="font-bold">As definições eram estas:</p>
      <ul className="space-y-1" data-testid="fusao-definicoes-eram">
        <li>
          <span className="font-bold">{definicao.eram.fica.nome}</span> (a que fica):{" "}
          <span data-testid="fusao-definicao-fica">{definicao.eram.fica.texto || "sem definição"}</span>
        </li>
        <li>
          <span className="font-bold">{definicao.eram.outra.nome}</span> (a outra):{" "}
          <span data-testid="fusao-definicao-outra">{definicao.eram.outra.texto || "sem definição"}</span>
        </li>
      </ul>
      <p className="font-bold">Vão virar esta:</p>
      <p className="whitespace-pre-wrap rounded bg-slate-50 border border-slate-200 px-2 py-1" data-testid="fusao-definicao-final">
        {definicao.vaiVirar || "sem definição"}
      </p>
      {definicao.problema && (
        <p className="font-semibold text-rose-700" role="alert">
          {definicao.problema}
        </p>
      )}
      {definicao.voltaAValidar && (
        <p className="font-semibold text-amber-900" data-testid="fusao-volta-a-validar">
          Como a definição vai mudar, esta entidade volta para &quot;a validar&quot;. Se você desfizer a fusão, a definição e a
          validação de antes voltam.
        </p>
      )}
      {!definicao.muda && !definicao.problema && <p className="text-slate-500">A definição não muda.</p>}
    </div>
  );
}

interface EscolhaProps {
  ficaNome: string;
  outraNome: string;
  ficaTexto: string;
  outraTexto: string;
  estado: EstadoDaEscolhaDeDefinicao;
  aoMudar: (estado: EstadoDaEscolhaDeDefinicao) => void;
  aoSugerir: () => void;
  sugerindo: boolean;
  erroDaIA: string | null;
  idBase: string;
}

/** As duas definições são diferentes: manter a atual (padrão), usar a da outra ou juntar com a IA. */
export function EscolhaDaDefinicao({
  ficaNome,
  outraNome,
  ficaTexto,
  outraTexto,
  estado,
  aoMudar,
  aoSugerir,
  sugerindo,
  erroDaIA,
  idBase,
}: EscolhaProps) {
  const opcoes = [
    { modo: "manter" as const, rotulo: `Manter a definição de ${ficaNome}`, texto: ficaTexto },
    { modo: "outra" as const, rotulo: `Usar a definição de ${outraNome}`, texto: outraTexto },
  ];
  return (
    <fieldset className="space-y-1.5" data-testid="fundir-definicao">
      <legend className="text-[11px] font-bold text-slate-700">As duas têm definições diferentes. Qual vale?</legend>
      {opcoes.map((op) => (
        <label key={op.modo} className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
          <input
            type="radio"
            name={`definicao-${idBase}`}
            checked={estado.modo === op.modo}
            onChange={() => aoMudar({ ...estado, modo: op.modo })}
            data-testid={`fundir-definicao-${op.modo}`}
            className="mt-0.5"
          />
          <span>
            <span className="font-bold">{op.rotulo}</span>
            {op.modo === "manter" && <span className="text-slate-500"> (padrão)</span>}
            <span className="block text-[11px] text-slate-600">{op.texto}</span>
          </span>
        </label>
      ))}
      <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
        <input
          type="radio"
          name={`definicao-${idBase}`}
          checked={estado.modo === "ia"}
          onChange={() => aoMudar({ ...estado, modo: "ia" })}
          data-testid="fundir-definicao-ia"
          className="mt-0.5"
        />
        <span className="font-bold">Juntar as duas com ajuda da IA</span>
      </label>
      {estado.modo === "ia" && (
        <div className="space-y-1.5 pl-6">
          <button
            type="button"
            disabled={sugerindo}
            onClick={aoSugerir}
            data-testid="fundir-definicao-sugerir"
            className="inline-flex items-center gap-1 text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {sugerindo ? "Pedindo à IA..." : estado.sugestaoIA ? "Pedir outra sugestão" : "Sugerir junção com IA"}
          </button>
          <p className="text-[11px] text-slate-500">
            A IA recebe só o tipo, o nome e as duas definições. Nada é salvo sem você confirmar; revise e edite o texto abaixo.
          </p>
          <textarea
            value={estado.textoIA}
            onChange={(e) => aoMudar({ ...estado, textoIA: e.target.value })}
            maxLength={MAX_DEFINICAO_NA_FUSAO}
            rows={4}
            placeholder="A definição final aparece aqui. Você também pode escrever a sua."
            aria-label="Definição final da entidade"
            data-testid="fundir-definicao-texto"
            className="w-full max-w-xl rounded-lg border border-slate-200 bg-white text-xs px-2 py-1.5"
          />
        </div>
      )}
      {erroDaIA && (
        <p className="text-[11px] text-rose-700" role="alert" data-testid="fundir-definicao-erro-ia">
          {erroDaIA}
        </p>
      )}
    </fieldset>
  );
}

interface FundirProps {
  entidade: EntidadeCatalogo;
  /** Entidade sugerida (por exemplo, a apontada como possível duplicata). */
  sugestaoId?: string | null;
  aoFundir?: (resultado: Extract<ResultadoFusao, { ok: true }>) => void;
  className?: string;
}

/** Escolhe com qual entidade fundir, qual documento fica e confirma antes de gravar. */
export function FundirEntidade({ entidade, sugestaoId, aoFundir, className = "" }: FundirProps) {
  const { candidatosParaFundir, previaFusao, fundir, ocupado } = useCatalogo();
  const candidatos = useMemo(
    () => candidatosParaFundir(entidade).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    [candidatosParaFundir, entidade]
  );
  const [outraId, setOutraId] = useState("");
  const [quemFica, setQuemFica] = useState<"esta" | "outra">("esta");
  const [previa, setPrevia] = useState<PreviaDaFusao | null>(null);
  const [calculando, setCalculando] = useState(false);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [escolhaDef, setEscolhaDef] = useState<EstadoDaEscolhaDeDefinicao>(ESTADO_INICIAL_DA_ESCOLHA);
  const [sugerindo, setSugerindo] = useState(false);
  const [erroDaIA, setErroDaIA] = useState<string | null>(null);

  useEffect(() => {
    if (sugestaoId && candidatos.some((c) => c.id === sugestaoId)) {
      setOutraId(sugestaoId);
      setPrevia(null);
      setMotivo(null);
      setEscolhaDef(ESTADO_INICIAL_DA_ESCOLHA);
      setErroDaIA(null);
    }
  }, [sugestaoId, candidatos]);

  const outra = candidatos.find((c) => c.id === outraId) || null;
  if (candidatos.length === 0 && !outra) return null;

  const fica = quemFica === "esta" ? entidade : outra;
  const sai = quemFica === "esta" ? outra : entidade;

  const precisaEscolher = !!fica && !!sai && precisaEscolherDefinicao(fica, sai);
  const escolhaPronta = precisaEscolher ? escolhaDoEstado(escolhaDef) : null;

  const reiniciar = () => {
    setPrevia(null);
    setMotivo(null);
  };

  const reiniciarDefinicao = () => {
    setEscolhaDef(ESTADO_INICIAL_DA_ESCOLHA);
    setErroDaIA(null);
  };

  const mudarEscolha = (estado: EstadoDaEscolhaDeDefinicao) => {
    setEscolhaDef(estado);
    reiniciar();
  };

  const sugerir = async () => {
    if (!fica || !sai) return;
    setSugerindo(true);
    setErroDaIA(null);
    try {
      const resposta = await pedirSugestaoDeJuncao(fica, sai, (pedido) => juntarDefinicoesComIA(pedido));
      if (resposta.ok === false) {
        setErroDaIA(resposta.motivo);
      } else {
        setEscolhaDef((atual) => ({ ...atual, modo: "ia", textoIA: resposta.texto, sugestaoIA: resposta.texto }));
        reiniciar();
      }
    } finally {
      setSugerindo(false);
    }
  };

  const verResumo = async () => {
    if (!fica || !sai) return;
    if (precisaEscolher && !escolhaPronta) {
      setMotivo("Peça a sugestão da IA ou escreva a definição final antes de continuar.");
      return;
    }
    setCalculando(true);
    setMotivo(null);
    try {
      const resultado = await previaFusao(fica, sai, escolhaPronta);
      if (resultado.ok === false) {
        setPrevia(null);
        setMotivo(resultado.motivo);
      } else {
        setPrevia(resultado.previa);
      }
    } finally {
      setCalculando(false);
    }
  };

  const confirmar = async () => {
    if (!fica || !sai) return;
    const resultado = await fundir(fica, sai, escolhaPronta);
    if (resultado.ok === false) {
      setMotivo(resultado.motivo);
      setPrevia(null);
    } else {
      setOutraId("");
      setPrevia(null);
      reiniciarDefinicao();
      aoFundir?.(resultado);
    }
  };

  return (
    <div className={`space-y-1.5 ${className}`} data-testid="fundir-entidade">
      <label className="block text-[11px] font-bold text-slate-700" htmlFor={`fundir-${entidade.tipo}-${entidade.id}`}>
        Esta entidade é a mesma coisa que outra? Fundir as duas
      </label>
      <select
        id={`fundir-${entidade.tipo}-${entidade.id}`}
        value={outraId}
        onChange={(e) => {
          setOutraId(e.target.value);
          reiniciar();
          reiniciarDefinicao();
        }}
        data-testid="fundir-select"
        className="h-8 w-full max-w-md rounded-lg border border-slate-200 bg-white text-xs px-2"
      >
        <option value="">Escolha a outra entidade</option>
        {candidatos.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </select>

      {outra && (
        <fieldset className="space-y-1" data-testid="fundir-quem-fica">
          <legend className="text-[11px] font-bold text-slate-700">Qual das duas fica?</legend>
          {(
            [
              ["esta", entidade.nome],
              ["outra", outra.nome],
            ] as const
          ).map(([valor, nome]) => (
            <label key={valor} className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
              <input
                type="radio"
                name={`fica-${entidade.tipo}-${entidade.id}`}
                checked={quemFica === valor}
                onChange={() => {
                  setQuemFica(valor);
                  reiniciar();
                  reiniciarDefinicao();
                }}
                data-testid={`fundir-fica-${valor}`}
              />
              <span>
                Fica <span className="font-bold">{nome}</span>
              </span>
            </label>
          ))}
          <p className="text-[11px] text-slate-500">
            O nome da outra (e os sinônimos dela) viram sinônimos da que fica. Nunca se juntam entidades de organizações
            diferentes. Limite de {MAX_RELACOES_NA_FUSAO} relações por fusão.
          </p>
        </fieldset>
      )}

      {outra && fica && sai && precisaEscolher && (
        <EscolhaDaDefinicao
          ficaNome={fica.nome}
          outraNome={sai.nome}
          ficaTexto={fica.definicao.trim()}
          outraTexto={sai.definicao.trim()}
          estado={escolhaDef}
          aoMudar={mudarEscolha}
          aoSugerir={() => void sugerir()}
          sugerindo={sugerindo}
          erroDaIA={erroDaIA}
          idBase={`${entidade.tipo}-${entidade.id}`}
        />
      )}

      {outra && !previa && (
        <button
          type="button"
          disabled={calculando || ocupado || (precisaEscolher && !escolhaPronta)}
          onClick={() => void verResumo()}
          data-testid="fundir-ver-resumo"
          className="inline-flex items-center gap-1 text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
        >
          <GitMerge className="w-3.5 h-3.5" />
          {calculando ? "Conferindo..." : "Ver o que vai acontecer"}
        </button>
      )}

      {previa && (
        <div className="space-y-2">
          <ResumoDaFusao previa={previa} />
          {precisaEscolher && <AntesEDepoisDaFusao definicao={previa.definicao} />}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={ocupado}
              onClick={() => void confirmar()}
              data-testid="fundir-confirmar"
              className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white px-2.5 py-1.5 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <GitMerge className="w-3.5 h-3.5" />
              Confirmar fusão
            </button>
            <button
              type="button"
              onClick={reiniciar}
              data-testid="fundir-cancelar"
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1.5 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {motivo && (
        <p className="text-[11px] text-rose-700" role="alert" data-testid="fundir-erro">
          {motivo}
        </p>
      )}
    </div>
  );
}

interface DesfazerProps {
  entidade: EntidadeCatalogo;
  aoDesfazer?: () => void;
  className?: string;
}

/** Lista o que foi fundido nesta entidade e deixa desfazer, com confirmação. */
export function DesfazerFusaoEntidade({ entidade, aoDesfazer, className = "" }: DesfazerProps) {
  const { fusoesQuePodeDesfazer, desfazerFusao, ocupado } = useCatalogo();
  const registros = fusoesQuePodeDesfazer(entidade);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);

  if (registros.length === 0 && !mensagem) return null;

  const desfazer = async (registro: EntidadeCatalogo) => {
    const resultado = await desfazerFusao(registro);
    setConfirmando(null);
    if (resultado.ok === false) {
      setMensagem({ tom: "erro", texto: resultado.motivo });
    } else {
      setMensagem({
        tom: "ok",
        texto: `"${resultado.restaurado.nome}" voltou a existir separada.${fraseDoDesfazerSobreDefinicao(resultado.definicao)}`,
      });
      aoDesfazer?.();
    }
  };

  return (
    <div className={`space-y-1.5 ${className}`} data-testid="desfazer-fusao">
      {registros.length > 0 && <p className="text-[11px] font-bold text-slate-700">Entidades fundidas nesta</p>}
      {registros.map((registro) => (
        <div
          key={registro.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5"
        >
          <p className="text-[11px] text-slate-700">
            <span className="font-bold">{registro.nome}</span>
            {registro.fusao?.feita_em ? ` foi fundida em ${formatarData(registro.fusao.feita_em)}` : " foi fundida"}
            {registro.fusao?.feita_por_nome ? ` por ${registro.fusao.feita_por_nome}` : ""}.
          </p>
          {confirmando === registro.id ? (
            <span className="flex items-center gap-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => void desfazer(registro)}
                data-testid={`desfazer-confirmar-${registro.id}`}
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
            </span>
          ) : (
            <button
              type="button"
              disabled={ocupado}
              onClick={() => {
                setMensagem(null);
                setConfirmando(registro.id);
              }}
              data-testid={`desfazer-fusao-${registro.id}`}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer disabled:opacity-50"
            >
              <Undo2 className="w-3 h-3" />
              Desfazer fusão
            </button>
          )}
        </div>
      ))}
      {confirmando && (
        <p className="text-[11px] text-slate-500">
          Desfazer separa as duas de novo, devolve os nomes, POPIs e relações que vieram da fusão. A pessoa que desfaz precisa
          ter acesso às duas entidades.
        </p>
      )}
      {mensagem && (
        <p
          className={`text-[11px] ${mensagem.tom === "ok" ? "text-emerald-700" : "text-rose-700"}`}
          role={mensagem.tom === "erro" ? "alert" : "status"}
          data-testid="desfazer-mensagem"
        >
          {mensagem.texto}
        </p>
      )}
    </div>
  );
}
