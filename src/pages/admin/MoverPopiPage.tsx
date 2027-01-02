import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, RefreshCw } from "lucide-react";
import type { Organizacao, POPI, Secretaria } from "../../types";
import {
  loadAllOrganizacoesFromFirestore,
  loadPOPIsFromFirestore,
  loadSecretariasFromFirestore,
  movePopiToOrganizacao,
} from "../../firebaseSync";
import { usePopiData } from "../../contexts/PopiDataContext";
import { canMovePopiOrganizacao } from "../../permissions";
import { Navigate } from "../../router";
import { ROUTES } from "../../constants/routes";

export default function MoverPopiPage() {
  const { userProfile, currentUser, trocarOrganizacao, organizacaoAtiva } =
    usePopiData();
  const [orgs, setOrgs] = useState<Organizacao[]>([]);
  const [sourceOrgId, setSourceOrgId] = useState("");
  const [targetOrgId, setTargetOrgId] = useState("");
  const [popis, setPopis] = useState<POPI[]>([]);
  const [targetSecs, setTargetSecs] = useState<Secretaria[]>([]);
  const [popiId, setPopiId] = useState("");
  const [targetSecId, setTargetSecId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reloadOrgs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = (await loadAllOrganizacoesFromFirestore()).filter((o) => o.active);
      setOrgs(list);
    } catch {
      setError("Não foi possível carregar organizações.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadOrgs();
  }, [reloadOrgs]);

  useEffect(() => {
    if (!sourceOrgId) {
      setPopis([]);
      setPopiId("");
      return;
    }
    let cancelled = false;
    void (async () => {
      const list = await loadPOPIsFromFirestore("all", sourceOrgId);
      if (cancelled) return;
      setPopis(list.sort((a, b) => a.title.localeCompare(b.title, "pt-BR")));
      setPopiId("");
    })();
    return () => {
      cancelled = true;
    };
  }, [sourceOrgId]);

  useEffect(() => {
    if (!targetOrgId) {
      setTargetSecs([]);
      setTargetSecId("");
      return;
    }
    let cancelled = false;
    void (async () => {
      const list = await loadSecretariasFromFirestore(targetOrgId);
      if (cancelled) return;
      setTargetSecs(list.filter((s) => s.active));
      setTargetSecId("");
    })();
    return () => {
      cancelled = true;
    };
  }, [targetOrgId]);

  const selectedPopi = useMemo(
    () => popis.find((p) => p.id === popiId) || null,
    [popis, popiId]
  );

  const selectedSec = useMemo(
    () => targetSecs.find((s) => s.id === targetSecId) || null,
    [targetSecs, targetSecId]
  );

  if (!canMovePopiOrganizacao(userProfile)) {
    return <Navigate to={ROUTES.admin} replace />;
  }

  const handleMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !selectedPopi || !selectedSec || !targetOrgId) return;
    if (!selectedSec.organizacao_id) {
      setError("Secretaria de destino sem organizacao_id — rode a migração.");
      return;
    }
    if (selectedPopi.organizacao_id === targetOrgId) {
      setError("Escolha uma organização de destino diferente da origem.");
      return;
    }

    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const moved = await movePopiToOrganizacao({
        popiId: selectedPopi.id,
        targetOrganizacaoId: targetOrgId,
        targetSecretaria: {
          id: selectedSec.id,
          name: selectedSec.name,
          organizacao_id: selectedSec.organizacao_id,
        },
        updatedBy: currentUser.uid,
      });
      setMessage(
        `POPI "${moved.title}" movido para ${
          orgs.find((o) => o.id === targetOrgId)?.nome || targetOrgId
        } / ${selectedSec.name}. Novo número: ${moved.report_number}.`
      );
      setPopis((prev) => prev.filter((p) => p.id !== moved.id));
      setPopiId("");
      // Recarrega a org ativa se o POPI saiu dela
      if (
        organizacaoAtiva &&
        selectedPopi.organizacao_id === organizacaoAtiva.id
      ) {
        await trocarOrganizacao(organizacaoAtiva.id);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Falha ao mover o POPI."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <div className="bg-blue-50 p-2.5 rounded-xl text-blue-600">
          <ArrowRightLeft className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-800">
            Mover POPI de organização
          </h2>
          <p className="text-sm text-slate-500">
            Só admin global. A secretaria de destino deve pertencer à org
            destino. O POPI recebe um número novo na secretaria de destino, no
            mesmo ano; o texto já gerado continua com o número antigo e precisa
            ser editado. Extrações kg_* antigas não migram — rode o Intelligence
            de novo depois.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reloadOrgs()}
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
        onSubmit={handleMove}
        className="bg-white border border-slate-100 rounded-2xl p-5 space-y-4 shadow-xs"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Organização origem
            <select
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={sourceOrgId}
              onChange={(e) => setSourceOrgId(e.target.value)}
              required
            >
              <option value="">Selecione…</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nome}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            POPI
            <select
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={popiId}
              onChange={(e) => setPopiId(e.target.value)}
              required
              disabled={!sourceOrgId}
            >
              <option value="">
                {sourceOrgId ? "Selecione…" : "Escolha a origem primeiro"}
              </option>
              {popis.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.report_number} — {p.title}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Organização destino
            <select
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={targetOrgId}
              onChange={(e) => setTargetOrgId(e.target.value)}
              required
            >
              <option value="">Selecione…</option>
              {orgs
                .filter((o) => o.id !== sourceOrgId)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.nome}
                  </option>
                ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600 space-y-1">
            Secretaria destino
            <select
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
              value={targetSecId}
              onChange={(e) => setTargetSecId(e.target.value)}
              required
              disabled={!targetOrgId}
            >
              <option value="">
                {targetOrgId
                  ? targetSecs.length
                    ? "Selecione…"
                    : "Nenhuma secretaria ativa"
                  : "Escolha o destino primeiro"}
              </option>
              {targetSecs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.acronym} — {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {selectedPopi && (
          <p className="text-xs text-slate-500">
            Atual: org{" "}
            <code className="bg-slate-50 px-1 rounded">
              {selectedPopi.organizacao_id || "—"}
            </code>
            , secretaria{" "}
            <code className="bg-slate-50 px-1 rounded">
              {selectedPopi.secretaria_id}
            </code>
          </p>
        )}

        <button
          type="submit"
          disabled={
            saving || !selectedPopi || !selectedSec || !targetOrgId
          }
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl disabled:opacity-60"
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
          {saving ? "Movendo…" : "Mover POPI"}
        </button>
      </form>
    </div>
  );
}
