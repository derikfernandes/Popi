import React, { useMemo } from "react";
import { useCatalogo } from "../contexts/CatalogoContext";
import { usePopiData } from "../contexts/PopiDataContext";
import { useNavigate } from "../router";
import { montarIndiceDeDestaques } from "../utils/destaqueEntidades";
import MarkdownDocument from "./MarkdownDocument";

interface Props {
  content: string;
  popiId: string;
  organizacaoId: string | null | undefined;
}

/** Texto do POP com os nomes das entidades do catálogo (ligadas a ele) clicáveis. */
export default function PopMarkdownComEntidades({ content, popiId, organizacaoId }: Props) {
  const { catalogo } = useCatalogo();
  const { formSecretarias } = usePopiData();
  const navigate = useNavigate();

  const indice = useMemo(
    () => montarIndiceDeDestaques(catalogo, { popiId, organizacaoId }),
    [catalogo, popiId, organizacaoId]
  );
  const secretariasPorId = useMemo(() => new Map(formSecretarias.map((s) => [s.id, s.name])), [formSecretarias]);

  return (
    <MarkdownDocument
      content={content}
      destaques={indice}
      aoAbrirEntidade={(href) => navigate(href)}
      secretariasPorId={secretariasPorId}
    />
  );
}
