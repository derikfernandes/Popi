import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import type {
  DaEntityDoc,
  DaFieldDoc,
  ManualEntityMetadata,
  ManualFieldMetadata,
} from "../../core/model/metadata.types";
import { absenceLabel } from "../../core/discovery/coverageCalculator";
import { useDataArchitecture } from "../context/DataArchitectureContext";

function EvidenceList({
  evidences,
}: {
  evidences: Array<{ kind: string; path?: string; line?: number; detail: string }>;
}) {
  if (!evidences.length) return <p className="text-xs text-slate-400">Sem evidências.</p>;
  return (
    <ul className="space-y-1.5">
      {evidences.slice(0, 12).map((e, i) => (
        <li key={i} className="text-xs text-slate-600 bg-slate-50 rounded-lg px-2.5 py-2">
          <span className="font-semibold text-slate-700">{e.kind}</span>
          {e.path ? ` · ${e.path}${e.line ? `:${e.line}` : ""}` : ""}
          <div className="text-slate-500 mt-0.5">{e.detail}</div>
        </li>
      ))}
    </ul>
  );
}

export default function MetadataDetailDrawer() {
  const {
    catalog,
    selectedEntityId,
    selectedFieldId,
    selectEntity,
    selectField,
    saveEntityManual,
    saveFieldManual,
  } = useDataArchitecture();

  const entity =
    catalog?.entities.find((e) => e.id === selectedEntityId) || null;
  const field = catalog?.fields.find((f) => f.id === selectedFieldId) || null;

  const open = !!(entity || field);
  if (!open) return null;

  return (
    <aside className="w-full lg:w-[380px] shrink-0 border-l border-slate-200 bg-white flex flex-col max-h-[calc(100vh-8rem)]">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
        <h3 className="text-sm font-black text-slate-800">
          {field ? "Campo" : "Entidade"}
        </h3>
        <button
          type="button"
          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
          onClick={() => {
            selectField(null);
            selectEntity(null);
          }}
          aria-label="Fechar detalhe"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {field ? (
          <FieldDetail field={field} onSave={saveFieldManual} />
        ) : entity ? (
          <EntityDetail entity={entity} onSave={saveEntityManual} />
        ) : null}
      </div>
    </aside>
  );
}

function EntityDetail({
  entity,
  onSave,
}: {
  entity: DaEntityDoc;
  onSave: (id: string, patch: ManualEntityMetadata) => Promise<void>;
}) {
  const [friendly, setFriendly] = useState(entity.manual.friendly_name || "");
  const [desc, setDesc] = useState(entity.manual.functional_description || "");
  const [notes, setNotes] = useState(entity.manual.technical_notes || "");
  const [status, setStatus] = useState(entity.manual.validation_status);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFriendly(entity.manual.friendly_name || "");
    setDesc(entity.manual.functional_description || "");
    setNotes(entity.manual.technical_notes || "");
    setStatus(entity.manual.validation_status);
  }, [entity]);

  return (
    <div className="space-y-4">
      <HeaderBlock
        title={entity.name}
        subtitle={`${entity.kind}${entity.collection_path ? ` · ${entity.collection_path}` : ""}`}
        badge={entity.discovered.evidence_status}
      />
      <StatGrid
        items={[
          ["No código", entity.discovered.declared_in_code ? "sim" : "não"],
          ["No banco", entity.discovered.observed_in_db ? "sim" : "não"],
          ["Docs", String(entity.discovered.total_docs ?? "—")],
          ["Amostra", String(entity.discovered.sampled_docs ?? "—")],
        ]}
      />
      <section>
        <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-2">
          Evidências
        </h4>
        <EvidenceList evidences={entity.discovered.evidences} />
      </section>
      <ManualForm
        friendly={friendly}
        setFriendly={setFriendly}
        desc={desc}
        setDesc={setDesc}
        notes={notes}
        setNotes={setNotes}
        status={status}
        setStatus={setStatus}
        saving={saving}
        onSave={async () => {
          setSaving(true);
          try {
            await onSave(entity.id, {
              ...entity.manual,
              friendly_name: friendly || null,
              functional_description: desc || null,
              technical_notes: notes || null,
              validation_status: status,
            });
          } finally {
            setSaving(false);
          }
        }}
      />
    </div>
  );
}

function FieldDetail({
  field,
  onSave,
}: {
  field: DaFieldDoc;
  onSave: (id: string, patch: ManualFieldMetadata) => Promise<void>;
}) {
  const [friendly, setFriendly] = useState(field.manual.friendly_name || "");
  const [desc, setDesc] = useState(field.manual.functional_description || "");
  const [notes, setNotes] = useState(field.manual.technical_notes || "");
  const [status, setStatus] = useState(field.manual.validation_status);
  const [sensitivity, setSensitivity] = useState(
    field.manual.sensitivity_class || ""
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFriendly(field.manual.friendly_name || "");
    setDesc(field.manual.functional_description || "");
    setNotes(field.manual.technical_notes || "");
    setStatus(field.manual.validation_status);
    setSensitivity(field.manual.sensitivity_class || "");
  }, [field]);

  return (
    <div className="space-y-4">
      <HeaderBlock
        title={field.field_path}
        subtitle={field.collection_path}
        badge={field.discovered.evidence_status}
      />
      <StatGrid
        items={[
          ["Tipo TS", field.discovered.declared_ts_type || "—"],
          ["Estrutura", field.structural_kind],
          ["Tipos DB", Object.keys(field.discovered.observed_db_types).join(", ") || "—"],
          ["Presença", absenceLabel(field)],
        ]}
      />
      <section>
        <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-2">
          Evidências
        </h4>
        <EvidenceList evidences={field.discovered.evidences} />
      </section>
      <div>
        <label className="block text-[11px] font-bold text-slate-500 mb-1">
          Sensibilidade
        </label>
        <select
          className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2"
          value={sensitivity}
          onChange={(e) => setSensitivity(e.target.value)}
        >
          <option value="">—</option>
          <option value="public">public</option>
          <option value="internal">internal</option>
          <option value="personal_pii">personal_pii</option>
          <option value="restricted_secret">restricted_secret</option>
        </select>
      </div>
      <ManualForm
        friendly={friendly}
        setFriendly={setFriendly}
        desc={desc}
        setDesc={setDesc}
        notes={notes}
        setNotes={setNotes}
        status={status}
        setStatus={setStatus}
        saving={saving}
        onSave={async () => {
          setSaving(true);
          try {
            await onSave(field.id, {
              ...field.manual,
              friendly_name: friendly || null,
              functional_description: desc || null,
              technical_notes: notes || null,
              validation_status: status,
              sensitivity_class: (sensitivity || null) as ManualFieldMetadata["sensitivity_class"],
            });
          } finally {
            setSaving(false);
          }
        }}
      />
    </div>
  );
}

function HeaderBlock({
  title,
  subtitle,
  badge,
}: {
  title: string;
  subtitle: string;
  badge: string;
}) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-wider text-blue-600 mb-1">
        {badge}
      </div>
      <h2 className="text-base font-black text-slate-800 break-all">{title}</h2>
      <p className="text-xs text-slate-500 mt-1 break-all">{subtitle}</p>
    </div>
  );
}

function StatGrid({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map(([k, v]) => (
        <div key={k} className="bg-slate-50 rounded-xl px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {k}
          </div>
          <div className="text-xs font-semibold text-slate-700 mt-0.5 break-all">{v}</div>
        </div>
      ))}
    </div>
  );
}

function ManualForm({
  friendly,
  setFriendly,
  desc,
  setDesc,
  notes,
  setNotes,
  status,
  setStatus,
  saving,
  onSave,
}: {
  friendly: string;
  setFriendly: (v: string) => void;
  desc: string;
  setDesc: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  status: ManualFieldMetadata["validation_status"];
  setStatus: (v: ManualFieldMetadata["validation_status"]) => void;
  saving: boolean;
  onSave: () => Promise<void>;
}) {
  return (
    <section className="space-y-3 border-t border-slate-100 pt-4">
      <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-400">
        Curadoria manual
      </h4>
      <div>
        <label className="block text-[11px] font-bold text-slate-500 mb-1">
          Nome amigável
        </label>
        <input
          className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2"
          value={friendly}
          onChange={(e) => setFriendly(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-[11px] font-bold text-slate-500 mb-1">
          Descrição funcional
        </label>
        <textarea
          className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2 min-h-[80px]"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-[11px] font-bold text-slate-500 mb-1">
          Notas técnicas
        </label>
        <textarea
          className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2 min-h-[60px]"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div>
        <label className="block text-[11px] font-bold text-slate-500 mb-1">
          Status de validação
        </label>
        <select
          className="w-full text-sm border border-slate-200 rounded-xl px-3 py-2"
          value={status}
          onChange={(e) =>
            setStatus(e.target.value as ManualFieldMetadata["validation_status"])
          }
        >
          <option value="unreviewed">unreviewed</option>
          <option value="validated">validated</option>
          <option value="needs_attention">needs_attention</option>
        </select>
      </div>
      <button
        type="button"
        disabled={saving}
        onClick={() => void onSave()}
        className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-sm font-bold rounded-xl py-2.5 transition"
      >
        {saving ? "Salvando..." : "Salvar curadoria"}
      </button>
    </section>
  );
}
