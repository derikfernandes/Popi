import React from "react";
import { AlertTriangle, Search, X } from "lucide-react";
import type { EvidenceLevel, IssueSeverity, ReviewStatus, SensitivityClass } from "../core/types";
import { displayPath } from "../core/paths";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** Isola falhas de render por seção: uma aba quebrada nunca deixa a página em branco. */
export class SectionBoundary extends React.Component<
  { title: string; children: React.ReactNode; resetKey?: unknown },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.warn(`[data-architecture] falha na seção "${this.props.title}":`, error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: unknown }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="border border-amber-200 bg-amber-50 rounded-2xl p-5 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4" />
            Não foi possível exibir “{this.props.title}”.
          </div>
          <p className="mt-1 text-amber-800">
            O restante da página continua funcionando. Detalhe técnico: {this.state.error.message || String(this.state.error)}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="mt-3 px-3 py-1.5 rounded-lg bg-white border border-amber-200 text-xs font-bold hover:bg-amber-100"
          >
            Tentar de novo
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function Card({ title, actions, children, className }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cx("bg-white border border-slate-100 rounded-2xl shadow-xs", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          {title && <h3 className="text-sm font-bold text-slate-800">{title}</h3>}
          {actions}
        </header>
      )}
      <div className="px-5 pb-5 pt-2">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone = "slate" }: { label: string; value: React.ReactNode; hint?: string; tone?: "slate" | "blue" | "amber" | "red" | "green" }) {
  const tones = {
    slate: "text-slate-800",
    blue: "text-blue-700",
    amber: "text-amber-700",
    red: "text-red-700",
    green: "text-emerald-700",
  };
  return (
    <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-xs">
      <div className="text-[11px] uppercase tracking-wide font-bold text-slate-400">{label}</div>
      <div className={cx("text-2xl font-black mt-1", tones[tone])}>{value}</div>
      {hint && <div className="text-xs text-slate-500 mt-1">{hint}</div>}
    </div>
  );
}

export function Badge({ children, tone = "slate", title }: { children: React.ReactNode; tone?: "slate" | "blue" | "amber" | "red" | "green" | "violet"; title?: string }) {
  const tones = {
    slate: "bg-slate-100 text-slate-600",
    blue: "bg-blue-50 text-blue-700",
    amber: "bg-amber-50 text-amber-700",
    red: "bg-red-50 text-red-700",
    green: "bg-emerald-50 text-emerald-700",
    violet: "bg-violet-50 text-violet-700",
  };
  return (
    <span title={title} className={cx("inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap", tones[tone])}>
      {children}
    </span>
  );
}

const EVIDENCE_LABEL: Record<EvidenceLevel, string> = {
  confirmed: "confirmado",
  observed: "observado no banco",
  inferred: "inferido",
  validated: "validado",
  unverified: "não verificado",
};
const EVIDENCE_TONE: Record<EvidenceLevel, "green" | "blue" | "amber" | "violet" | "slate"> = {
  confirmed: "green",
  observed: "blue",
  inferred: "amber",
  validated: "violet",
  unverified: "slate",
};
export function EvidenceBadge({ level }: { level: EvidenceLevel }) {
  return <Badge tone={EVIDENCE_TONE[level] ?? "slate"}>{EVIDENCE_LABEL[level] ?? level}</Badge>;
}

const SEVERITY_TONE: Record<IssueSeverity, "red" | "amber" | "blue" | "slate"> = {
  critical: "red",
  high: "red",
  medium: "amber",
  low: "blue",
  info: "slate",
};
const SEVERITY_LABEL: Record<IssueSeverity, string> = {
  critical: "crítico",
  high: "alto",
  medium: "médio",
  low: "baixo",
  info: "info",
};
export function SeverityBadge({ severity }: { severity: IssueSeverity }) {
  return <Badge tone={SEVERITY_TONE[severity] ?? "slate"}>{SEVERITY_LABEL[severity] ?? severity}</Badge>;
}

export const SENSITIVITY_LABEL: Record<SensitivityClass, string> = {
  public: "público",
  internal: "interno",
  personal_pii: "dado pessoal",
  restricted_secret: "restrito",
};
export function SensitivityBadge({ value }: { value: SensitivityClass }) {
  const tone = value === "restricted_secret" ? "red" : value === "personal_pii" ? "amber" : value === "public" ? "green" : "slate";
  return <Badge tone={tone}>{SENSITIVITY_LABEL[value] ?? value}</Badge>;
}

export const REVIEW_LABEL: Record<ReviewStatus, string> = {
  unreviewed: "não revisado",
  validated: "validado",
  needs_attention: "requer atenção",
  rejected: "rejeitado",
};
export function ReviewBadge({ value }: { value: ReviewStatus }) {
  if (value === "unreviewed") return null;
  const tone = value === "validated" ? "green" : value === "needs_attention" ? "amber" : "slate";
  return <Badge tone={tone}>{REVIEW_LABEL[value] ?? value}</Badge>;
}

export function Path({ value, className }: { value: string; className?: string }) {
  return <code className={cx("font-mono text-[12px] text-slate-700", className)}>{displayPath(value)}</code>;
}

export function SearchInput({ value, onChange, placeholder, id }: { value: string; onChange: (v: string) => void; placeholder: string; id?: string }) {
  return (
    <label className="relative flex-1 min-w-[200px]">
      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200"
      />
    </label>
  );
}

export function Select({
  value,
  onChange,
  options,
  label,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  label: string;
  id?: string;
}) {
  return (
    <select
      id={id}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-200"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl p-6 text-center">{children}</div>;
}

export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode }) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
      <button type="button" aria-label="Fechar painel" className="absolute inset-0 bg-slate-900/30" onClick={onClose} />
      <aside className="relative w-full max-w-2xl h-full bg-white shadow-2xl overflow-y-auto" data-testid="da-drawer">
        <header className="sticky top-0 bg-white border-b border-slate-100 px-6 py-4 flex items-start justify-between gap-4 z-10">
          <div className="min-w-0">{title}</div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Fechar">
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </header>
        <div className="p-6 space-y-5">{children}</div>
      </aside>
    </div>
  );
}

export function KeyValue({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-slate-500">{k}</dt>
          <dd className="text-slate-800 min-w-0 break-words">{v ?? "—"}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function download(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function typeText(declared: string | null, observed: Record<string, number>, rules: string | null): string {
  if (declared) return declared;
  const obs = Object.keys(observed);
  if (obs.length) return obs.join(" | ");
  return rules ?? "—";
}
