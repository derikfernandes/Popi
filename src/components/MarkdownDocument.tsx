import React from "react";
import {
  parseMarkdown,
  type BlockNode,
  type InlineNode,
} from "../utils/markdown";
import { segmentarTexto, type IndiceDeDestaques } from "../utils/destaqueEntidades";
import DestaqueDeEntidade from "./DestaqueDeEntidade";

interface Destaques {
  indice: IndiceDeDestaques;
  aoAbrir?: (href: string) => void;
  secretariasPorId?: ReadonlyMap<string, string>;
}

function renderInline(nodes: InlineNode[], keyPrefix: string, destaques?: Destaques): React.ReactNode[] {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.type) {
      case "text": {
        if (!destaques) return <React.Fragment key={key}>{node.text}</React.Fragment>;
        return (
          <React.Fragment key={key}>
            {segmentarTexto(node.text, destaques.indice).map((trecho, t) =>
              trecho.alvos ? (
                <DestaqueDeEntidade
                  key={`${key}-e${t}`}
                  texto={trecho.texto}
                  alvos={trecho.alvos}
                  aoAbrir={destaques.aoAbrir}
                  secretariasPorId={destaques.secretariasPorId}
                />
              ) : (
                <React.Fragment key={`${key}-e${t}`}>{trecho.texto}</React.Fragment>
              )
            )}
          </React.Fragment>
        );
      }
      case "code":
        return (
          <code key={key} className="md-inline-code">
            {node.text}
          </code>
        );
      case "bold":
        return (
          <strong key={key} className="md-bold">
            {renderInline(node.children, key, destaques)}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="md-italic">
            {renderInline(node.children, key, destaques)}
          </em>
        );
      default:
        return null;
    }
  });
}

function renderBlock(block: BlockNode, index: number, destaques?: Destaques): React.ReactNode {
  const key = `b-${index}`;
  switch (block.type) {
    case "heading": {
      const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4";
      return (
        <Tag key={key} className={`md-h md-h${block.level}`}>
          {renderInline(block.children, key, destaques)}
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p key={key} className="md-p">
          {renderInline(block.children, key, destaques)}
        </p>
      );
    case "list": {
      const ListTag = block.ordered ? "ol" : "ul";
      return (
        <ListTag
          key={key}
          className={block.ordered ? "md-ol" : "md-ul"}
        >
          {block.items.map((item, i) => (
            <li key={`${key}-li-${i}`} className="md-li">
              {renderInline(item, `${key}-li-${i}`, destaques)}
            </li>
          ))}
        </ListTag>
      );
    }
    case "table":
      return (
        <div key={key} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {block.headers.map((cell, i) => (
                  <th key={`${key}-th-${i}`}>
                    {renderInline(cell, `${key}-th-${i}`, destaques)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, ri) => (
                <tr key={`${key}-tr-${ri}`}>
                  {row.map((cell, ci) => (
                    <td key={`${key}-td-${ri}-${ci}`}>
                      {renderInline(cell, `${key}-td-${ri}-${ci}`, destaques)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "code":
      return (
        <pre key={key} className="md-pre">
          <code>{block.text}</code>
        </pre>
      );
    case "hr":
      return <hr key={key} className="md-hr" />;
    case "blockquote":
      return (
        <blockquote key={key} className="md-quote">
          {renderInline(block.children, key, destaques)}
        </blockquote>
      );
    default:
      return null;
  }
}

interface MarkdownDocumentProps {
  content: string;
  className?: string;
  /** Nomes e sinônimos de entidades do catálogo a destacar (e abrir ao clicar). */
  destaques?: IndiceDeDestaques;
  aoAbrirEntidade?: (href: string) => void;
  secretariasPorId?: ReadonlyMap<string, string>;
}

/** Renderiza markdown do POPI com tipografia e tabelas legíveis. */
export default function MarkdownDocument({
  content,
  className = "",
  destaques,
  aoAbrirEntidade,
  secretariasPorId,
}: MarkdownDocumentProps) {
  const blocks = React.useMemo(() => parseMarkdown(content || ""), [content]);
  const destaquesDoTexto = React.useMemo<Destaques | undefined>(
    () =>
      destaques && destaques.termos.size > 0
        ? { indice: destaques, aoAbrir: aoAbrirEntidade, secretariasPorId }
        : undefined,
    [destaques, aoAbrirEntidade, secretariasPorId]
  );

  if (!content?.trim()) {
    return (
      <p className="text-sm text-slate-400 italic">Documento vazio.</p>
    );
  }

  return (
    <article className={`md-doc ${className}`.trim()}>
      {blocks.map((b, i) => renderBlock(b, i, destaquesDoTexto))}
    </article>
  );
}
