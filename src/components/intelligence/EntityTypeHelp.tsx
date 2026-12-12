import {
  ENTITY_TYPE_DEFINITIONS,
  type EntityTypeDefinition,
} from "../../constants/entityTypeDefinitions";
import type { KnowledgeEntityType } from "../../types/intelligence";

interface EntityTypeHelpProps {
  type: KnowledgeEntityType;
  /** Mostra os exemplos e a diferença para os tipos parecidos. */
  detailed?: boolean;
  className?: string;
}

function DefinitionBody({
  def,
  detailed,
}: {
  def: EntityTypeDefinition;
  detailed: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-slate-700 leading-relaxed">{def.definicao}</p>
      <p className="text-[11px] text-slate-600">
        <span className="font-bold text-slate-700">Pergunta-teste:</span> {def.perguntaTeste}
      </p>
      {detailed && (
        <>
          <p className="text-[11px] text-slate-600">
            <span className="font-bold text-slate-700">Exemplos:</span> {def.exemplos.join("; ")}
          </p>
          <p className="text-[11px] text-slate-600">
            <span className="font-bold text-slate-700">Não confunda com:</span>{" "}
            {def.naoConfundirCom}
          </p>
        </>
      )}
    </div>
  );
}

/** Cartão com a definição do tipo (usado no painel de detalhe e na legenda). */
export default function EntityTypeHelp({
  type,
  detailed = true,
  className = "",
}: EntityTypeHelpProps) {
  return (
    <div
      className={className}
      data-testid={`entity-type-help-${type}`}
    >
      <DefinitionBody def={ENTITY_TYPE_DEFINITIONS[type]} detailed={detailed} />
    </div>
  );
}
