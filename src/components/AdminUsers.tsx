import React, { useEffect, useState } from "react";
import {
  Users,
  Save,
  RefreshCw,
  UserRound,
  Link2,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import {
  MembroOrganizacao,
  Secretaria,
  UserProfile,
  UserRole,
} from "../types";
import {
  loadAllUserProfiles,
  loadMembrosOrganizacaoFromFirestore,
  saveMembroOrganizacaoToFirestore,
  setUserGlobalRole,
  updateUserProfileAccess,
} from "../firebaseSync";
import { isGlobalAdmin, roleLabel } from "../permissions";
import { validarMudancaAdminGlobal } from "../utils/adminGlobal";
import SearchableSelect from "./SearchableSelect";
import { usePopiData } from "../contexts/PopiDataContext";

interface AdminUsersProps {
  secretarias: Secretaria[];
  currentUid: string;
}

type MemberDraft = {
  role: UserRole;
  secretaria_ids: string[];
  active: boolean;
};

export default function AdminUsers({ secretarias, currentUid }: AdminUsersProps) {
  const { organizacaoAtiva, userProfile, currentUser } = usePopiData();
  const [tab, setTab] = useState<"membros" | "pendentes" | "admins">("membros");
  const [membros, setMembros] = useState<MembroOrganizacao[]>([]);
  const [drafts, setDrafts] = useState<Record<string, MemberDraft>>({});
  const [pendentes, setPendentes] = useState<UserProfile[]>([]);
  const [todosUsuarios, setTodosUsuarios] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const orgId = organizacaoAtiva?.id;
  const globalAdmin = isGlobalAdmin(userProfile);

  const reload = async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await loadMembrosOrganizacaoFromFirestore(orgId);
      setMembros(list);
      const next: Record<string, MemberDraft> = {};
      list.forEach((m) => {
        next[m.uid] = {
          role: m.role,
          secretaria_ids: [...m.secretaria_ids],
          active: m.active,
        };
      });
      setDrafts(next);

      if (globalAdmin) {
        const allUsers = await loadAllUserProfiles();
        setTodosUsuarios(allUsers);
        const memberUids = new Set(list.map((m) => m.uid));
        setPendentes(
          allUsers.filter((u) => !u.active || !memberUids.has(u.uid))
        );
      } else {
        setPendentes([]);
        setTodosUsuarios([]);
      }
    } catch {
      setError("Não foi possível carregar membros/pendentes.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, globalAdmin]);

  const updateDraft = (uid: string, patch: Partial<MemberDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [uid]: { ...prev[uid], ...patch },
    }));
  };

  const toggleSecretaria = (uid: string, secretariaId: string) => {
    const current = drafts[uid]?.secretaria_ids || [];
    const next = current.includes(secretariaId)
      ? current.filter((id) => id !== secretariaId)
      : [...current, secretariaId];
    updateDraft(uid, { secretaria_ids: next });
  };

  const isDirty = (m: MembroOrganizacao) => {
    const d = drafts[m.uid];
    if (!d) return false;
    const sameSecs =
      d.secretaria_ids.length === m.secretaria_ids.length &&
      d.secretaria_ids.every((id) => m.secretaria_ids.includes(id));
    return d.role !== m.role || d.active !== m.active || !sameSecs;
  };

  const handleSaveMember = async (uid: string) => {
    const d = drafts[uid];
    const existing = membros.find((m) => m.uid === uid);
    if (!d || !existing || !orgId || !currentUser) return;

    if (uid === currentUid && (d.role !== "admin" || !d.active)) {
      setError("Você não pode remover seu próprio acesso de administrador da organização.");
      return;
    }

    setSavingUid(uid);
    setError(null);
    setMessage(null);
    try {
      const updated: MembroOrganizacao = {
        ...existing,
        role: d.role,
        secretaria_ids: d.secretaria_ids,
        active: d.active,
        updated_at: new Date().toISOString(),
      };
      await saveMembroOrganizacaoToFirestore(updated);
      // Perfil global (active/role) só o admin global pode alterar nas rules fase A
      // Nunca mexe no papel global aqui, nem no perfil de quem já é admin global.
      const perfilAlvo = todosUsuarios.find((u) => u.uid === uid);
      if (globalAdmin && perfilAlvo && perfilAlvo.role !== "admin") {
        await updateUserProfileAccess(uid, {
          role: perfilAlvo.role,
          secretaria_ids: d.secretaria_ids,
          active: d.active,
        }).catch(() => undefined);
      }
      setMembros((prev) => prev.map((m) => (m.uid === uid ? updated : m)));
      setMessage("Alterações salvas.");
    } catch {
      setError("Falha ao salvar membro.");
    } finally {
      setSavingUid(null);
    }
  };

  const handleToggleAdminGlobal = async (alvo: UserProfile) => {
    const tornarAdmin = alvo.role !== "admin";
    const motivo = validarMudancaAdminGlobal({
      ator: userProfile,
      alvo,
      tornarAdmin,
      usuarios: todosUsuarios,
    });
    if (motivo) {
      setError(motivo);
      setMessage(null);
      return;
    }
    const pergunta = tornarAdmin
      ? `Tornar ${alvo.display_name} admin global? Essa pessoa verá e poderá administrar todas as organizações.`
      : `Remover o papel de admin global de ${alvo.display_name}?`;
    if (!window.confirm(pergunta)) return;

    setSavingUid(alvo.uid);
    setError(null);
    setMessage(null);
    try {
      await setUserGlobalRole(alvo.uid, tornarAdmin ? "admin" : "usuario");
      setTodosUsuarios((prev) =>
        prev.map((u) =>
          u.uid === alvo.uid
            ? { ...u, role: tornarAdmin ? "admin" : "usuario" }
            : u
        )
      );
      setMessage(
        tornarAdmin
          ? `${alvo.display_name} agora é admin global.`
          : `${alvo.display_name} não é mais admin global.`
      );
    } catch {
      setError("Não foi possível alterar o papel de admin global.");
    } finally {
      setSavingUid(null);
    }
  };

  const handleVincular = async (u: UserProfile) => {
    if (!orgId || !currentUser) return;
    setSavingUid(u.uid);
    setError(null);
    setMessage(null);
    try {
      const now = new Date().toISOString();
      const membro: MembroOrganizacao = {
        uid: u.uid,
        organizacao_id: orgId,
        email: u.email,
        display_name: u.display_name,
        role: "usuario",
        secretaria_ids: [],
        active: true,
        created_at: now,
        updated_at: now,
        added_by: currentUser.uid,
      };
      await saveMembroOrganizacaoToFirestore(membro);
      await updateUserProfileAccess(u.uid, {
        role: u.role === "admin" ? "admin" : "usuario",
        secretaria_ids: [],
        active: true,
      });
      setMessage(`${u.display_name} vinculado(a) à organização.`);
      await reload();
      setTab("membros");
    } catch {
      setError("Falha ao vincular usuário. Publique as rules fase A se ainda não o fez.");
    } finally {
      setSavingUid(null);
    }
  };

  if (!orgId) {
    return (
      <div className="bg-white rounded-2xl border border-slate-100 p-6 text-sm text-slate-500">
        Selecione uma organização ativa para gerenciar membros.
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="bg-indigo-50 p-2.5 rounded-xl text-indigo-600">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-slate-800">Usuários e acessos</h2>
            <p className="text-sm text-slate-500">
              Membros de {organizacaoAtiva?.nome}. Cadastros novos aguardam vinculação/aprovação.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void reload()}
          disabled={loading}
          className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600 hover:text-blue-700 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      <div className="flex gap-2 mb-4">
        <button
          type="button"
          onClick={() => setTab("membros")}
          className={`text-xs font-bold px-3 py-1.5 rounded-lg border ${
            tab === "membros"
              ? "bg-blue-600 text-white border-blue-600"
              : "bg-white text-slate-600 border-slate-200"
          }`}
        >
          Membros ({membros.length})
        </button>
        {globalAdmin && (
          <button
            type="button"
            onClick={() => setTab("pendentes")}
            className={`text-xs font-bold px-3 py-1.5 rounded-lg border ${
              tab === "pendentes"
                ? "bg-amber-500 text-white border-amber-500"
                : "bg-white text-slate-600 border-slate-200"
            }`}
          >
            Pendentes ({pendentes.length})
          </button>
        )}
        {globalAdmin && (
          <button
            type="button"
            onClick={() => setTab("admins")}
            className={`text-xs font-bold px-3 py-1.5 rounded-lg border ${
              tab === "admins"
                ? "bg-indigo-600 text-white border-indigo-600"
                : "bg-white text-slate-600 border-slate-200"
            }`}
          >
            Admins globais
          </button>
        )}
      </div>

      {error && (
        <div className="mb-4 text-xs font-medium text-red-700 bg-red-50 border border-red-100 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}
      {message && (
        <div className="mb-4 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-2.5">
          {message}
        </div>
      )}

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
          <RefreshCw className="w-5 h-5 animate-spin text-blue-600" />
          Carregando...
        </div>
      ) : tab === "admins" ? (
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            Admin global vê e administra todas as organizações. Só admins
            globais podem alterar este papel, e ninguém remove o próprio.
          </p>
          {todosUsuarios.map((u) => {
            const ehAdmin = u.role === "admin";
            const ehEu = u.uid === currentUid;
            const bloqueio = validarMudancaAdminGlobal({
              ator: userProfile,
              alvo: u,
              tornarAdmin: !ehAdmin,
              usuarios: todosUsuarios,
            });
            return (
              <div
                key={u.uid}
                className="rounded-xl border border-slate-100 bg-white p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800 truncate">
                    {u.display_name}
                    {ehEu && (
                      <span className="ml-1.5 text-[10px] uppercase text-blue-600 font-bold">
                        você
                      </span>
                    )}
                    {ehAdmin && (
                      <span className="ml-1.5 text-[10px] uppercase text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded font-bold">
                        Admin global
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500 truncate">{u.email}</p>
                  {!u.active && (
                    <p className="text-[10px] font-bold uppercase text-amber-700 mt-0.5">
                      Cadastro pendente
                    </p>
                  )}
                  {bloqueio && (ehAdmin || !u.active) && (
                    <p className="text-[11px] text-slate-400 mt-0.5">{bloqueio}</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!!bloqueio || savingUid === u.uid}
                  onClick={() => void handleToggleAdminGlobal(u)}
                  className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl disabled:opacity-50 ${
                    ehAdmin
                      ? "border border-red-200 text-red-700 hover:bg-red-50"
                      : "bg-indigo-600 hover:bg-indigo-700 text-white"
                  }`}
                >
                  {ehAdmin ? (
                    <ShieldOff className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  {savingUid === u.uid
                    ? "Salvando..."
                    : ehAdmin
                    ? "Remover admin global"
                    : "Tornar admin global"}
                </button>
              </div>
            );
          })}
        </div>
      ) : tab === "pendentes" ? (
        pendentes.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Nenhum pendente.
          </div>
        ) : (
          <div className="space-y-3">
            {pendentes.map((u) => (
              <div
                key={u.uid}
                className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 overflow-hidden shrink-0">
                    {u.photo_url ? (
                      <img
                        src={u.photo_url}
                        alt=""
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <UserRound className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">
                      {u.display_name}
                    </p>
                    <p className="text-xs text-slate-500 truncate">{u.email}</p>
                    <p className="text-[10px] font-bold uppercase text-amber-700 mt-0.5">
                      {u.active ? "Sem vínculo nesta org" : "Cadastro pendente"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingUid === u.uid}
                  onClick={() => void handleVincular(u)}
                  className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3 py-2 rounded-xl disabled:opacity-60"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {savingUid === u.uid ? "Vinculando..." : "Vincular à organização"}
                </button>
              </div>
            ))}
          </div>
        )
      ) : membros.length === 0 ? (
        <div className="py-12 text-center text-sm text-slate-500">
          Nenhum membro nesta organização.
        </div>
      ) : (
        <div className="space-y-4">
          {membros.map((m) => {
            const d = drafts[m.uid];
            if (!d) return null;
            const dirty = isDirty(m);

            return (
              <div
                key={m.uid}
                className={`rounded-xl border p-4 ${
                  !m.active
                    ? "border-amber-200 bg-amber-50/40"
                    : "border-slate-100 bg-white"
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start gap-4">
                  <div className="flex items-center gap-3 min-w-[220px]">
                    <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 shrink-0">
                      <UserRound className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-800 truncate">
                        {m.display_name}
                        {todosUsuarios.some(
                          (u) => u.uid === m.uid && u.role === "admin"
                        ) && (
                          <span className="ml-1.5 text-[10px] uppercase text-indigo-700 font-bold">
                            admin global
                          </span>
                        )}
                        {m.uid === currentUid && (
                          <span className="ml-1.5 text-[10px] uppercase text-blue-600 font-bold">
                            você
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 truncate">{m.email}</p>
                    </div>
                  </div>

                  <div className="flex-1 grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Papel na organização
                      </label>
                      <SearchableSelect
                        value={d.role}
                        onChange={(val) =>
                          updateDraft(m.uid, { role: val as UserRole })
                        }
                        options={[
                          { value: "usuario", label: roleLabel("usuario") },
                          { value: "admin", label: roleLabel("admin") },
                        ]}
                        searchPlaceholder="Pesquisar papel..."
                        triggerClassName="w-full bg-white border border-slate-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Status
                      </label>
                      <label className="flex items-center gap-2 h-[38px] px-3 rounded-lg border border-slate-200 bg-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={d.active}
                          onChange={(e) =>
                            updateDraft(m.uid, { active: e.target.checked })
                          }
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span className="text-sm text-slate-700">
                          {d.active ? "Ativo" : "Inativo"}
                        </span>
                      </label>
                    </div>

                    <div className="flex items-end">
                      <button
                        type="button"
                        disabled={!dirty || savingUid === m.uid}
                        onClick={() => void handleSaveMember(m.uid)}
                        className="w-full flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-medium py-2 px-3 rounded-lg transition"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingUid === m.uid ? "Salvando..." : "Salvar"}
                      </button>
                    </div>
                  </div>
                </div>

                {d.role === "usuario" && (
                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <p className="text-[10px] font-bold uppercase text-slate-400 mb-2">
                      Secretarias com acesso
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {secretarias.map((sec) => {
                        const checked = d.secretaria_ids.includes(sec.id);
                        return (
                          <label
                            key={sec.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition ${
                              checked
                                ? "bg-blue-50 border-blue-200 text-blue-800"
                                : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={checked}
                              onChange={() => toggleSecretaria(m.uid, sec.id)}
                            />
                            <span className="font-mono font-semibold">
                              {sec.acronym}
                            </span>
                            <span>{sec.name}</span>
                          </label>
                        );
                      })}
                      {secretarias.length === 0 && (
                        <span className="text-xs text-slate-400">
                          Cadastre secretarias nesta organização antes de
                          atribuir acesso.
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
