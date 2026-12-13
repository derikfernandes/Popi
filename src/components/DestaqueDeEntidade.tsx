import React, { useEffect, useRef, useState } from "react";
import { ENTITY_TYPE_META } from "../types/intelligence";
import type { AlvoDoDestaque } from "../utils/destaqueEntidades";
import { montarLinkDeEntidade } from "../utils/linkEntidade";

export interface DestaqueDeEntidadeProps {
  texto: string;
  alvos: AlvoDoDestaque[];
  /** Navegação dentro do app. Sem ela, o link abre normalmente pelo endereço. */
  aoAbrir?: (href: string) => void;
  /** Para mostrar de qual secretaria é cada opção quando o nome se repete. */
  secretariasPorId?: ReadonlyMap<string, string>;
  /** Só para teste: começa com a lista de opções aberta. */
  abertoInicialmente?: boolean;
}

function hrefDoAlvo(alvo: AlvoDoDestaque): string {
  return montarLinkDeEntidade({ organizacaoId: alvo.organizacaoId, tipo: alvo.tipo, id: alvo.id });
}

function seguirLink(e: React.MouseEvent<HTMLAnchorElement>, href: string, aoAbrir?: (href: string) => void) {
  if (!aoAbrir || e.defaultPrevented || e.button !== 0 || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  aoAbrir(href);
}

/** Nome ou sinônimo de uma entidade do catálogo dentro do texto do POP. Um clique abre o detalhe. */
export default function DestaqueDeEntidade({ texto, alvos, aoAbrir, secretariasPorId, abertoInicialmente = false }: DestaqueDeEntidadeProps) {
  const [aberto, setAberto] = useState(abertoInicialmente);
  const raiz = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAberto(false);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAberto(false);
    };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
    };
  }, [aberto]);

  if (alvos.length === 1) {
    const href = hrefDoAlvo(alvos[0]);
    return (
      <a
        href={href}
        className="md-entidade"
        data-testid="destaque-entidade"
        title={`${ENTITY_TYPE_META[alvos[0].tipo].label}: ${alvos[0].nome}`}
        onClick={(e) => seguirLink(e, href, aoAbrir)}
      >
        {texto}
      </a>
    );
  }

  return (
    <span ref={raiz} className="md-entidade-wrap">
      <button
        type="button"
        className="md-entidade md-entidade-ambigua"
        data-testid="destaque-entidade-ambigua"
        aria-haspopup="true"
        aria-expanded={aberto}
        title={`${alvos.length} entidades usam este nome`}
        onClick={() => setAberto((v) => !v)}
      >
        {texto}
      </button>
      {aberto && (
        <span className="md-entidade-opcoes" role="group" aria-label={`Escolha qual entidade abrir para "${texto}"`} data-testid="destaque-opcoes">
          <span className="md-entidade-opcoes-titulo">Qual deles?</span>
          {alvos.map((alvo) => {
            const href = hrefDoAlvo(alvo);
            const secretarias = alvo.secretariaIds.map((id) => secretariasPorId?.get(id)).filter(Boolean);
            return (
              <a
                key={`${alvo.tipo}:${alvo.id}`}
                href={href}
                className="md-entidade-opcao"
                data-testid="destaque-opcao"
                onClick={(e) => {
                  seguirLink(e, href, aoAbrir);
                  setAberto(false);
                }}
              >
                <span className="md-entidade-opcao-nome">{alvo.nome}</span>
                <span className="md-entidade-opcao-tipo">
                  {ENTITY_TYPE_META[alvo.tipo].label}
                  {secretarias.length > 0 ? ` · ${secretarias.join(", ")}` : ""}
                </span>
              </a>
            );
          })}
        </span>
      )}
    </span>
  );
}
