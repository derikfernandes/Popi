import React from "react";
import { Building2 } from "lucide-react";
import { usePopiData } from "../contexts/PopiDataContext";
import { isGlobalAdmin } from "../permissions";

/**
 * Filtro visível de organização. Cada tela trabalha com UMA organização por vez.
 * Admin global (e quem tem mais de um vínculo) pode trocar; usuário comum com
 * um único vínculo vê a própria organização travada.
 */
export default function OrgFilter({ compact = false }: { compact?: boolean }) {
  const {
    userProfile,
    organizacoes,
    organizacaoAtiva,
    trocarOrganizacao,
    syncingCloud,
  } = usePopiData();

  if (!userProfile || !organizacaoAtiva) return null;

  const canSwitch =
    organizacoes.length > 1 &&
    (isGlobalAdmin(userProfile) || organizacoes.length > 1);

  return (
    <div
      className={`flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 ${
        compact ? "" : "shadow-xs"
      }`}
      data-testid="org-filter"
    >
      <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
      <label className="text-[10px] font-black uppercase tracking-wider text-slate-400">
        Organização
      </label>
      {canSwitch ? (
        <select
          aria-label="Filtrar por organização"
          data-testid="org-filter-select"
          className="bg-transparent text-sm font-bold text-slate-800 outline-none max-w-[260px]"
          value={organizacaoAtiva.id}
          disabled={syncingCloud}
          onChange={(e) => {
            if (e.target.value && e.target.value !== organizacaoAtiva.id) {
              void trocarOrganizacao(e.target.value);
            }
          }}
        >
          {organizacoes.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nome}
            </option>
          ))}
        </select>
      ) : (
        <span
          className="text-sm font-bold text-slate-800"
          data-testid="org-filter-locked"
          title="Você está vinculado a esta organização"
        >
          {organizacaoAtiva.nome}
        </span>
      )}
    </div>
  );
}
