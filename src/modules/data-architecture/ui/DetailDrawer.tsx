import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Save } from "lucide-react";
import { useDataArchitecture } from "../client/DataArchitectureProvider";
import { impactOf } from "../core/catalog";
import { displayPath } from "../core/paths";
import type { ManualMetadata, OverlayKind, ReviewStatus, SensitivityClass, UsageStatus } from "../core/types";
import {
  Badge,
  EvidenceBadge,
  KeyValue,
  Path,
  REVIEW_LABEL,
  ReviewBadge,
  SENSITIVITY_LABEL,
  SensitivityBadge,
  SeverityBadge,
  Drawer,
  SectionBoundary,
  formatDate,
  typeText,
} from "./primitives";

export interface Selected {
  kind: OverlayKind;
  key: string;
}

const SelectionContext = createContext<{ select: (s: Selected | null) => void }>({ select: () => {} });

export function useSelect() {
  return useContext(SelectionContext).select;
}

export function SelectionProvider({ children }: { children: React.ReactNode }) {
  const [selected, setSelected] = useState<Selected | null>(null);
  return (
    <SelectionContext.Provider value={{ select: setSelected }}>
      {children}
      <SectionBoundary title="Detalhe" resetKey={selected?.key}>
        <DetailDrawer selected={selected} onClose={() => setSelected(null)} />
      </SectionBoundary>
    </SelectionContext.Provider>
  );
}

function FileList({ items }: { items: Array<{ file: string; line?: number; label?: string }> }) {
  if (!items.length) return <p className="text-sm text-slate-500">Nenhum.</p>;
  return (
    <ul className="space-y-1 text-[12px] font-mono text-slate-700 max-h-64 overflow-auto">
      {items.map((i, idx) => (
        <li key={`${i.file}:${i.line}:${idx}`}>
          {i.label && <span className="text-slate-400 mr-2">{i.label}</span>}
          {i.file}
          {i.line ? `:${i.line}` : ""}
        </li>
      ))}
    </ul>
  );
}

function ManualForm({ kind, itemKey, manual }: { kind: OverlayKind; itemKey: string; manual: ManualMetadata }) {
  const { saveManual } = useDataArchitecture();
  const [draft, setDraft] = useState<ManualMetadata>(manual);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setDraft(manual), [manual, itemKey]);

  const set = <K extends keyof ManualMetadata>(k: K, v: ManualMetadata[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const input = "w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200";

  const onSave = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await saveManual(kind, itemKey, draft);
      setMsg({ ok: true, text: "Curadoria salva." });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error)?.message || "Falha ao salvar." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="da-manual-form">
      <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400">Curadoria</h4>
      {kind !== "issue" && (
        <>
          <input className={input} placeholder="Nome amigável" value={draft.friendly_name ?? ""} onChange={(e) => set("friendly_name", e.target.value || null)} />
          <textarea className={input} rows={3} placeholder="Descrição de negócio" value={draft.description ?? ""} onChange={(e) => set("description", e.target.value || null)} />
          <div className="grid grid-cols-2 gap-3">
            <select aria-label="Sensibilidade" className={input} value={draft.sensitivity ?? ""} onChange={(e) => set("sensitivity", (e.target.value || null) as SensitivityClass | null)}>
              <option value="">Sensibilidade (automática)</option>
              {Object.entries(SENSITIVITY_LABEL).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
            <select aria-label="Situação de uso" className={input} value={draft.usage_status ?? ""} onChange={(e) => set("usage_status", (e.target.value || null) as UsageStatus | null)}>
              <option value="">Situação de uso</option>
              <option value="active">ativo</option>
              <option value="deprecated">obsoleto</option>
              <option value="planned">planejado</option>
              <option value="under_review">em revisão</option>
            </select>
          </div>
        </>
      )}
      <select aria-label="Revisão" className={input} value={draft.review_status} onChange={(e) => set("review_status", e.target.value as ReviewStatus)}>
        {Object.entries(REVIEW_LABEL).map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
      <textarea className={input} rows={2} placeholder="Notas" value={draft.notes ?? ""} onChange={(e) => set("notes", e.target.value || null)} />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 disabled:opacity-60"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Salvar curadoria
        </button>
        {msg && <span className={msg.ok ? "text-sm text-emerald-700" : "text-sm text-red-700"}>{msg.text}</span>}
      </div>
      {manual.updated_at && (
        <p className="text-xs text-slate-400">
          Última edição {formatDate(manual.updated_at)}
          {manual.updated_by ? ` por ${manual.updated_by}` : ""}
        </p>
      )}
    </div>
  );
}

function DetailDrawer({ selected, onClose }: { selected: Selected | null; onClose: () => void }) {
  const { catalog, scanOne, scan, sourceMode } = useDataArchitecture();
  const select = useSelect();

  const item = useMemo(() => {
    if (!selected || !catalog) return null;
    switch (selected.kind) {
      case "collection":
        return catalog.collections.find((c) => c.key === selected.key) ?? null;
      case "field":
        return catalog.fields.find((f) => f.key === selected.key) ?? null;
      case "relationship":
        return catalog.relationships.find((r) => r.key === selected.key) ?? null;
      case "issue":
        return catalog.issues.find((i) => i.key === selected.key) ?? null;
    }
  }, [selected, catalog]);

  if (!selected) return null;
  if (!item || !catalog) {
    return (
      <Drawer open onClose={onClose} title={<span className="font-bold">Item não encontrado</span>}>
        <p className="text-sm text-slate-500">Este item não existe mais no catálogo atual.</p>
      </Drawer>
    );
  }

  if (selected.kind === "collection" && "operations" in item) {
    const c = item;
    const fields = catalog.fields.filter((f) => f.collection === c.path);
    const impact = impactOf(catalog, { collection: c.path });
    const rels = catalog.relationships.filter((r) => r.source === c.path || r.target === c.path);
    return (
      <Drawer
        open
        onClose={onClose}
        title={
          <div>
            <div className="text-xs text-slate-400 font-bold uppercase">{c.is_subcollection ? "Subcoleção" : "Coleção"}</div>
            <Path value={c.path} className="text-base font-bold" />
            {c.manual.friendly_name && <div className="text-sm text-slate-600">{c.manual.friendly_name}</div>}
          </div>
        }
      >
        <KeyValue
          items={[
            ["Evidência", <EvidenceBadge level={c.evidence} />],
            ["Domínio", c.manual.business_domain ?? c.domain ?? "—"],
            ["Tipo TypeScript", c.type_names.join(", ") || "—"],
            ["Documentos fixos", c.fixed_doc_ids.join(", ") || "—"],
            ["No código / regras / banco", `${c.in_code ? "sim" : "não"} / ${c.in_rules ? "sim" : "não"} / ${c.in_db ? "sim" : "não"}`],
            ["Docs no banco", c.observation ? `${c.observation.total_docs ?? "?"} (amostra de ${c.observation.sampled_docs})` : "não lido"],
            ["Última leitura", c.observation ? formatDate(c.observation.observed_at) : "—"],
            ["Subcoleções", c.subcollections.length ? c.subcollections.map(displayPath).join(", ") : "—"],
          ]}
        />
        {c.manual.description && <p className="text-sm text-slate-700">{c.manual.description}</p>}
        <button
          type="button"
          disabled={scan.running}
          onClick={() => scanOne(c.path)}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 text-sm font-bold hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className="w-4 h-4" /> Ler esta coleção agora
        </button>
        {sourceMode === "code_only" && <p className="text-xs text-slate-500">Visão “apenas código” ativa: dados do banco ocultos.</p>}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Campos ({fields.length})</h4>
          <ul className="divide-y divide-slate-100 border border-slate-100 rounded-xl max-h-72 overflow-auto">
            {fields.map((f) => (
              <li key={f.key}>
                <button type="button" onClick={() => select({ kind: "field", key: f.key })} className="w-full text-left px-3 py-1.5 hover:bg-slate-50 flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px]" style={{ paddingLeft: f.depth * 12 }}>{f.path}</span>
                  <span className="text-[11px] text-slate-500 truncate">{typeText(f.declared_type, f.observed_types, f.rules_type)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Relações ({rels.length})</h4>
          <ul className="space-y-1 text-sm">
            {rels.map((r) => (
              <li key={r.key}>
                <button type="button" className="hover:underline text-left" onClick={() => select({ kind: "relationship", key: r.key })}>
                  {displayPath(r.source)} → {displayPath(r.target)} <span className="text-slate-400">({r.type}{r.via_field ? ` · ${r.via_field}` : ""})</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Operações no código ({c.operations.length})</h4>
          <FileList items={c.operations.map((o) => ({ file: o.file, line: o.line, label: o.op }))} />
        </div>
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Regras</h4>
          {c.rules.length ? (
            <ul className="space-y-2 text-[12px] font-mono">
              {c.rules.map((r) => (
                <li key={`${r.raw_path}:${r.line}`} className="bg-slate-50 rounded-lg p-2">
                  <div className="text-slate-500">match {r.raw_path} (linha {r.line})</div>
                  {r.allows.map((a) => (
                    <div key={a.line}>allow {a.ops.join(", ")}: {a.condition}</div>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Sem regra específica.</p>
          )}
        </div>
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Impacto de uma mudança</h4>
          <p className="text-sm text-slate-600">{impact.files.length} arquivo(s), {impact.pages.length} página(s), {impact.dependent_collections.length} coleção(ões) dependentes.</p>
          <FileList items={impact.pages.map((p) => ({ file: p, label: "página" }))} />
        </div>
        <ManualForm kind="collection" itemKey={c.key} manual={c.manual} />
      </Drawer>
    );
  }

  if (selected.kind === "field" && "usages" in item) {
    const f = item;
    const impact = impactOf(catalog, { collection: f.collection, field: f.path });
    return (
      <Drawer
        open
        onClose={onClose}
        title={
          <div>
            <div className="text-xs text-slate-400 font-bold uppercase">Campo de <Path value={f.collection} /></div>
            <code className="font-mono text-base font-bold">{f.path}</code>
          </div>
        }
      >
        <KeyValue
          items={[
            ["Evidência", <EvidenceBadge level={f.evidence} />],
            ["Estrutura", f.kind],
            ["Tipo no TypeScript", f.declared_type ? `${f.declared_type}${f.declared_optional ? " (opcional)" : ""}${f.declared_nullable ? " | null" : ""}` : "—"],
            ["Declarado em", f.declared_in.join(", ") || "—"],
            ["Tipo nas regras", f.rules_type ? `${f.rules_type}${f.rules_required ? " (obrigatório)" : ""}${f.rules_max_size ? ` · máx ${f.rules_max_size}` : ""}` : "—"],
            ["Blueprint", f.blueprint_type ? `${f.blueprint_type}${f.blueprint_required ? " (obrigatório)" : ""}` : "—"],
            ["Valores permitidos", f.allowed_values.join(", ") || "—"],
            ["Tipos no banco", Object.keys(f.observed_types).length ? Object.entries(f.observed_types).map(([t, n]) => `${t} (${n})`).join(", ") : "não observado"],
            ["Presença na amostra", f.observed_sampled ? `${f.observed_present}/${f.observed_sampled}` : "—"],
            ["Formatos", f.observed_formats.join(", ") || "—"],
            ["Sensibilidade", <span className="inline-flex gap-2"><SensitivityBadge value={f.sensitivity} /><span className="text-xs text-slate-400">{f.sensitivity_source === "manual" ? "manual" : "heurística"}</span></span>],
          ]}
        />
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Uso no código ({f.usages.length})</h4>
          <FileList items={f.usages.map((u) => ({ file: u.file, line: u.line, label: u.access }))} />
        </div>
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-2">Impacto de renomear/remover</h4>
          <p className="text-sm text-slate-600">{impact.files.length} arquivo(s), {impact.pages.length} página(s) que leem/escrevem a coleção, {impact.relationships.length} relação(ões).</p>
        </div>
        <ManualForm kind="field" itemKey={f.key} manual={f.manual} />
      </Drawer>
    );
  }

  if (selected.kind === "relationship" && "via_field" in item) {
    const r = item;
    return (
      <Drawer open onClose={onClose} title={<div className="font-bold">{displayPath(r.source)} → {displayPath(r.target)}</div>}>
        <KeyValue
          items={[
            ["Tipo", r.type],
            ["Campo", r.via_field ?? "—"],
            ["Cardinalidade", r.cardinality ?? "—"],
            ["Evidência", <EvidenceBadge level={r.evidence} />],
            ["Confiança", `${Math.round(r.confidence * 100)}%`],
          ]}
        />
        <p className="text-sm text-slate-700">{r.description}</p>
        <FileList items={r.evidences.map((e) => ({ file: e.file ?? e.detail, line: e.line, label: e.source }))} />
        <ManualForm kind="relationship" itemKey={r.key} manual={r.manual} />
      </Drawer>
    );
  }

  if (selected.kind === "issue" && "detector" in item) {
    const i = item;
    return (
      <Drawer open onClose={onClose} title={<div className="flex items-center gap-2"><SeverityBadge severity={i.severity} /><span className="font-bold">{i.title}</span></div>}>
        <p className="text-sm text-slate-700">{i.description}</p>
        <KeyValue
          items={[
            ["Detector", i.detector],
            ["Confiança", `${Math.round(i.confidence * 100)}%`],
            ["Afeta", i.affected.map(displayPath).join(", ") || "—"],
            ["Impacto", i.impact],
            ["Recomendação", i.recommendation],
            ["Revisão", <ReviewBadge value={i.manual.review_status} />],
          ]}
        />
        <FileList items={i.evidences.map((e) => ({ file: e.file ?? e.detail, line: e.line, label: e.source }))} />
        <ManualForm kind="issue" itemKey={i.key} manual={i.manual} />
      </Drawer>
    );
  }

  return (
    <Drawer open onClose={onClose} title={<Badge>item</Badge>}>
      <p className="text-sm text-slate-500">Sem detalhes para este item.</p>
    </Drawer>
  );
}
