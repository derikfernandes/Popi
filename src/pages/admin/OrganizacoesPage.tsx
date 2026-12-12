import React, { useCallback, useEffect, useState } from "react";
import { Building2, Pencil, Plus, RefreshCw, Save, X } from "lucide-react";
import type { Organizacao, OrganizacaoTipo } from "../../types";
import {
  loadAllOrganizacoesFromFirestore,
  saveOrganizacaoToFirestore,
  saveMembroOrganizacaoToFirestore,
} from "../../firebaseSync";
import { usePopiData } from "../../contexts/PopiDataContext";
import { canManageOrganizacoes } from "../../permissions";
import { Navigate } from "../../router";
import { ROUTES } from "../../constants/routes";

const TIPOS: OrganizacaoTipo[] = ["prefeitura", "empresa", "outro"];

function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

export default function OrganizacoesPage() {
  const { userProfile, currentUser, refreshOrganizacoes } = usePopiData();
  const [list, setList] = useState<Organizacao[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [nome, setNome] = useState("");
  const [nomeOficial, setNomeOficial] = useState("");
  const [sigla, setSigla] = useState("");
  const [tipo, setTipo] = useState<OrganizacaoTipo>("prefeitura");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNome, setEditNome] = useState("");
  const [editNomeOficial, setEditNomeOficial] = useState("");
  const [editSigla, setEditSigla] = useState("");
  const [editTipo, setEditTipo] = useState<OrganizacaoTipo>("prefeitura");

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setList(await loadAllOrganizacoesFromFirestore());
    } catch {
      setError("Não foi possível carregar as organizações.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (!canManageOrganizacoes(userProfile)) {
    return <Navigate to={ROUTES.admin} replace />;
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !nome.trim() || !sigla.trim()) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const now = new Date().toISOString();
      const id = `org-${slugify(sigla || nome)}-${Date.now().toString(36)}`;
      const org: Organizacao = {
        id,
        nome: nome.trim(),
        nome_oficial: (nomeOficial || nome).trim(),
        sigla: sigla.trim().toUpperCase(),
        tipo,
        active: true,
        created_at: now,
        updated_at: now,
        created_by: currentUser.uid,
      };
      await saveOrganizacaoToFirestore(org);
      // Criador vira admin da organização (org nova começa vazia — sem secretarias)
      await saveMembroOrganizacaoToFirestore({
        uid: currentUser.uid,
        organizacao_id: id,
        email: currentUser.email || userProfile?.email || "",
        display_name:
          currentUser.displayName || userProfile?.display_name || "Admin",
        role: "admin",
        secretaria_ids: [],
        active: true,
        created_at: now,
        updated_at: now,
        added_by: currentUser.uid,
      });
      setNome("");
      setNomeOficial("");
      setSigla("");
      setTipo("prefeitura");
      setMessage(`Organização "${org.nome}" criada (vazia).`);
      await reload();
      await refreshOrganizacoes();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Falha ao criar organização."
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (org: Organizacao) => {
    if (!currentUser) return;
    setSaving(true);
    setError(null);
    try {
      await saveOrganizacaoToFirestore({
        ...org,
        active: !org.active,
        updated_at: new Date().toISOString(),
      });
      await reload();
      await refreshOrganizacoes();
    } catch {
      setError("Falha ao atualizar organização.");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (org: Organizacao) => {
    setEditingId(org.id);
    setEditNome(org.nome);
    setEditNomeOficial(org.nome_oficial);
    setEditSigla(org.sigla);
    setEditTipo(org.tipo);
    setMessage(null);
    setError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent, org: Organizacao) => {
    e.preventDefault();
    if (!currentUser || !editNome.trim() || !editSigla.trim()) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const updated: Organizacao = {
        ...org,
        nome: editNome.trim(),
        nome_oficial: (editNomeOficial || editNome).trim(),
        sigla: editSigla.trim().toUpperCase(),
        tipo: editTipo,
        updated_at: new Date().toISOString(),
      };
      await saveOrganizacaoToFirestore(updated);
      setEditingId(null);
      setMessage(`Organização "${updated.nome}" atualizada.`);
      await reload();
      await refreshOrganizacoes();
    } catch {
      setError("Não foi possível salvar as alterações da organização.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <div className="bg-blue-50 p-2.5 rounded-xl text-blue-600">
          <Building2 className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-800">Organizações</h2>
          <p className="text-sm text-slate-500">
            Crie, edite e ative organizações. Novas organizações começam sem
            secretarias.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          className="ml-auto text-slate-500 hover:text-slate-800 p-2"
          title="Recarregar"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {message && (
        <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2">
          {message}
        </p>
      )}
      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
          {error}
        </p>
      )}

      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-100 rounded-2xl p-5 space-y-3 shadow-xs"
      >
        <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
          <Plus className="w-4 h-4" /> Nova organização
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Nome
            <input
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              required
            />
          </label>
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Nome oficial
            <input
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={nomeOficial}
              onChange={(e) => setNomeOficial(e.target.value)}
              placeholder="Opcional"
            />
          </label>
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Sigla
            <input
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={sigla}
              onChange={(e) => setSigla(e.target.value)}
              required
            />
          </label>
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Tipo
            <select
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={tipo}
              onChange={(e) => setTipo(e.target.value as OrganizacaoTipo)}
            >
              {TIPOS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? "Salvando..." : "Criar organização"}
        </button>
      </form>

      <div className="bg-white border border-slate-100 rounded-2xl divide-y divide-slate-100 shadow-xs">
        {loading ? (
          <p className="p-4 text-sm text-slate-500">Carregando...</p>
        ) : list.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">
            Nenhuma organização ainda. Rode a migração ou crie a primeira.
          </p>
        ) : (
          list.map((org) =>
            editingId === org.id ? (
              <form
                key={org.id}
                onSubmit={(e) => void handleSaveEdit(e, org)}
                className="px-4 py-4 space-y-3 bg-blue-50/40"
              >
                <p className="text-xs text-slate-500">
                  Editando <span className="font-mono">{org.id}</span> (o
                  identificador não muda).
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="text-xs font-semibold text-slate-600 space-y-1">
                    Nome
                    <input
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
                      value={editNome}
                      onChange={(e) => setEditNome(e.target.value)}
                      required
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600 space-y-1">
                    Nome oficial
                    <input
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
                      value={editNomeOficial}
                      onChange={(e) => setEditNomeOficial(e.target.value)}
                      placeholder="Opcional"
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600 space-y-1">
                    Sigla
                    <input
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
                      value={editSigla}
                      onChange={(e) => setEditSigla(e.target.value)}
                      required
                    />
                  </label>
                  <label className="text-xs font-semibold text-slate-600 space-y-1">
                    Tipo
                    <select
                      className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
                      value={editTipo}
                      onChange={(e) =>
                        setEditTipo(e.target.value as OrganizacaoTipo)
                      }
                    >
                      {TIPOS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? "Salvando..." : "Salvar alterações"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    disabled={saving}
                    className="inline-flex items-center gap-2 text-xs font-bold px-4 py-2 rounded-xl border border-slate-200 hover:bg-white"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancelar
                  </button>
                </div>
              </form>
            ) : (
              <div
                key={org.id}
                className="px-4 py-3 flex items-center justify-between gap-3"
              >
                <div>
                  <p className="font-bold text-sm text-slate-800">{org.nome}</p>
                  <p className="text-xs text-slate-500">
                    {org.sigla} · {org.tipo} · {org.id}
                    {!org.active && (
                      <span className="ml-2 text-amber-600 font-bold">
                        inativa
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(org)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
                  >
                    <Pencil className="w-3 h-3" />
                    Editar organização
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleActive(org)}
                    className="text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
                  >
                    {org.active ? "Desativar" : "Ativar"}
                  </button>
                </div>
              </div>
            )
          )
        )}
      </div>
    </div>
  );
}
