import React, { useMemo, useState } from "react";
import { Camera, Download, Loader2 } from "lucide-react";
import { useDataArchitecture } from "../../client/DataArchitectureProvider";
import { exportCatalogJson, exportCatalogMarkdown, exportFieldsCsv } from "../../core/exporters";
import { buildSnapshotPayload, diffIsEmpty, diffSnapshots, type SnapshotDiff } from "../../core/snapshot";
import { Badge, Card, Empty, Select, download, formatDate } from "../primitives";
import { displayPath } from "../../core/paths";

function pretty(key: string): string {
  const m = /^fld:(.+?)#(.+)$/.exec(key);
  if (m) return `${displayPath(m[1])} · ${m[2]}`;
  return key.replace(/^(rel|iss|col):/, "").replace(/\*/g, "{id}");
}

const RUN_STATUS: Record<string, { label: string; tone: "green" | "amber" | "red" | "slate" | "blue" }> = {
  completed: { label: "concluída", tone: "green" },
  partial: { label: "parcial", tone: "amber" },
  paused: { label: "pausada", tone: "slate" },
  quota_exhausted: { label: "cota esgotada", tone: "red" },
  failed: { label: "falhou", tone: "red" },
  running: { label: "em andamento", tone: "blue" },
  cancelled: { label: "cancelada", tone: "slate" },
};

function DiffView({ diff }: { diff: SnapshotDiff }) {
  if (diffIsEmpty(diff)) return <Empty>Nenhuma diferença estrutural.</Empty>;
  const block = (title: string, items: string[]) =>
    items.length ? (
      <div>
        <div className="text-xs font-bold text-slate-500 uppercase">{title} ({items.length})</div>
        <ul className="font-mono text-[12px] text-slate-700 max-h-40 overflow-auto">{items.map((i) => <li key={i}>{pretty(i)}</li>)}</ul>
      </div>
    ) : null;
  return (
    <div className="space-y-3" data-testid="da-diff">
      {block("Coleções novas", diff.collections_added.map(displayPath))}
      {block("Coleções removidas", diff.collections_removed.map(displayPath))}
      {block("Campos novos", diff.fields_added)}
      {block("Campos removidos", diff.fields_removed)}
      {block("Tipos alterados", diff.types_changed.map((t) => `${pretty(t.field)}: ${t.before} → ${t.after}`))}
      {block("Relações novas", diff.relationships_added)}
      {block("Relações removidas", diff.relationships_removed)}
      {block("Diagnósticos novos", diff.issues_new)}
      {block("Diagnósticos resolvidos", diff.issues_resolved)}
      {!diff.comparable.relationships && <p className="text-xs text-slate-500">Snapshot antigo (formato legado): relações e diagnósticos não são comparáveis.</p>}
    </div>
  );
}

export default function HistoryTab() {
  const { catalog, runs, snapshots, createSnapshot, config } = useDataArchitecture();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [to, setTo] = useState<string>("current");
  const [from, setFrom] = useState<string>(snapshots[0]?.id ?? "current");

  const payloadOf = (id: string) => {
    if (id === "current") return catalog ? buildSnapshotPayload(catalog) : null;
    return snapshots.find((s) => s.id === id)?.payload ?? null;
  };
  const diff = useMemo(() => {
    if (from === to) return null;
    const a = payloadOf(from);
    const b = payloadOf(to);
    return a && b ? diffSnapshots(a, b) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, catalog, snapshots]);

  if (!catalog) return <Empty>Catálogo indisponível.</Empty>;

  const onSnapshot = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await createSnapshot(label.trim());
      setMsg({ ok: true, text: s ? `Snapshot v${s.version} criado.` : "Snapshot criado." });
      setLabel("");
    } catch (err) {
      setMsg({ ok: false, text: (err as Error)?.message || "Falha ao criar snapshot." });
    } finally {
      setBusy(false);
    }
  };

  const stamp = new Date().toISOString().slice(0, 10);
  const snapOptions = [{ value: "current", label: "Catálogo atual" }, ...snapshots.map((s) => ({ value: s.id, label: `v${s.version} · ${formatDate(s.created_at)}${s.label ? ` · ${s.label}` : ""}` }))];

  return (
    <div className="space-y-4" data-testid="da-history">
      <Card title="Exportar">
        <div className="flex flex-wrap gap-2">
          {[
            { label: "Catálogo JSON", file: `arquitetura-dados-${stamp}.json`, mime: "application/json", make: () => exportCatalogJson(catalog) },
            { label: "Dicionário CSV", file: `dicionario-dados-${stamp}.csv`, mime: "text/csv", make: () => exportFieldsCsv(catalog) },
            { label: "Documento Markdown", file: `arquitetura-dados-${stamp}.md`, mime: "text/markdown", make: () => exportCatalogMarkdown(catalog, config.projectName) },
            { label: "Resumo para IA", file: `contexto-dados-${stamp}.md`, mime: "text/markdown", make: () => exportCatalogMarkdown(catalog, config.projectName, { summary: true }) },
          ].map((x) => (
            <button key={x.label} type="button" onClick={() => download(x.file, x.make(), x.mime)} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold hover:bg-slate-50">
              <Download className="w-4 h-4" /> {x.label}
            </button>
          ))}
        </div>
      </Card>

      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="Snapshots">
          <div className="flex gap-2 mb-3">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Rótulo (opcional)" className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-sm" />
            <button type="button" disabled={busy} onClick={onSnapshot} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-60">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />} Criar snapshot
            </button>
          </div>
          {msg && <p className={msg.ok ? "text-sm text-emerald-700 mb-2" : "text-sm text-red-700 mb-2"}>{msg.text}</p>}
          {snapshots.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {snapshots.map((s) => (
                <li key={s.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span>
                    <b>v{s.version}</b> {s.label && <span className="text-slate-600">· {s.label}</span>}
                    {s.legacy && <Badge>legado</Badge>}
                  </span>
                  <span className="text-xs text-slate-500">{formatDate(s.created_at)}{s.created_by_email ? ` · ${s.created_by_email}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nenhum snapshot ainda.</Empty>
          )}
        </Card>

        <Card title="Comparar versões">
          <div className="flex flex-wrap gap-2 items-center mb-3 text-sm">
            <span>De</span>
            <Select label="Versão base" value={from} onChange={setFrom} options={snapOptions} />
            <span>para</span>
            <Select label="Versão comparada" value={to} onChange={setTo} options={snapOptions} />
          </div>
          {from === to ? <Empty>Escolha duas versões diferentes.</Empty> : diff ? <DiffView diff={diff} /> : <Empty>Snapshot sem conteúdo comparável.</Empty>}
        </Card>
      </div>

      <Card title={`Execuções de varredura (${runs.length})`}>
        {runs.length ? (
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase text-slate-400">
              <tr>
                <th className="py-1">Início</th>
                <th className="py-1">Modo</th>
                <th className="py-1">Situação</th>
                <th className="py-1">Coleções</th>
                <th className="py-1">Leituras</th>
                <th className="py-1">Por</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.map((r) => {
                const st = RUN_STATUS[r.status] ?? { label: r.status, tone: "slate" as const };
                return (
                  <tr key={r.id} title={r.message ?? undefined}>
                    <td className="py-1.5">{formatDate(r.started_at)}</td>
                    <td className="py-1.5">{r.mode === "full" ? "completa" : r.mode === "collection" ? "uma coleção" : r.mode}{r.legacy && <> <Badge>legado</Badge></>}</td>
                    <td className="py-1.5"><Badge tone={st.tone}>{st.label}</Badge></td>
                    <td className="py-1.5">{r.collections_done.length}{r.collections_failed.length ? ` (+${r.collections_failed.length} falhas)` : ""}</td>
                    <td className="py-1.5">{r.reads_used || "—"}</td>
                    <td className="py-1.5 text-xs text-slate-500">{r.triggered_by_email ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty>Nenhuma execução registrada.</Empty>
        )}
      </Card>
    </div>
  );
}
