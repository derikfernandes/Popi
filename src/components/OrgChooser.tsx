import React from "react";
import { Building2, LogOut, Landmark } from "lucide-react";
import type { Organizacao } from "../types";
import { logoutUser } from "../firebase";

interface OrgChooserProps {
  organizacoes: Organizacao[];
  onSelect: (orgId: string) => void;
  selecting?: boolean;
}

export default function OrgChooser({
  organizacoes,
  onSelect,
  selecting,
}: OrgChooserProps) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      <header className="bg-slate-900 text-white h-16 px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="bg-blue-600 p-2 rounded-lg">
            <Landmark className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-sm font-black tracking-tight uppercase">
              POPI Generator
            </h1>
            <p className="text-[10px] text-blue-400 font-bold uppercase tracking-wider">
              Escolha a organização
            </p>
          </div>
        </div>
        <button
          onClick={logoutUser}
          className="bg-slate-800 hover:bg-red-600 text-slate-300 hover:text-white px-3 py-1.5 rounded-xl border border-slate-700 transition flex items-center gap-1.5 text-xs font-bold"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sair
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-lg w-full space-y-4">
          <div className="text-center mb-6">
            <h2 className="text-xl font-semibold text-slate-800">
              Selecione a organização
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Você tem acesso a mais de uma organização. Escolha com qual deseja
              trabalhar.
            </p>
          </div>
          <div className="space-y-2">
            {organizacoes.map((org) => (
              <button
                key={org.id}
                type="button"
                disabled={selecting}
                onClick={() => onSelect(org.id)}
                className="w-full flex items-center gap-3 bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 rounded-2xl px-4 py-3 text-left transition disabled:opacity-60"
              >
                <div className="bg-slate-100 text-slate-600 p-2 rounded-xl">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-bold text-slate-800 text-sm">{org.nome}</p>
                  <p className="text-xs text-slate-500">
                    {org.sigla} · {org.tipo}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
