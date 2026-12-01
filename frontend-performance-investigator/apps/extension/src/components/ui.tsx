import type { Severity } from "@afi/shared-types";
import { type ReactNode, useState } from "react";

const SEVERITY_STYLE: Record<Severity, string> = {
  critical: "bg-sev-critical/15 text-sev-critical ring-sev-critical/40",
  high: "bg-sev-high/15 text-sev-high ring-sev-high/40",
  medium: "bg-sev-medium/15 text-sev-medium ring-sev-medium/40",
  low: "bg-sev-low/15 text-sev-low ring-sev-low/40",
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ${SEVERITY_STYLE[severity]}`}>
      {severity}
    </span>
  );
}

export function Chip({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "good" | "warn" | "bad" | "accent"; title?: string }) {
  const tones = {
    neutral: "bg-panel-2 text-muted ring-line",
    good: "bg-good/10 text-good ring-good/30",
    warn: "bg-sev-medium/10 text-sev-medium ring-sev-medium/30",
    bad: "bg-sev-critical/10 text-sev-critical ring-sev-critical/30",
    accent: "bg-accent/10 text-accent ring-accent/30",
  };
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] ring-1 ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-lg border border-line bg-panel ${className}`}>{children}</div>;
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</h2>
      {aside}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line px-4 py-6 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-muted">{children}</div>}
    </div>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <span aria-hidden className={`inline-block animate-spin rounded-full border-2 border-accent/30 border-t-accent ${className}`} />;
}

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied; the code is still selectable.
    }
  };
  return (
    <div className="overflow-hidden rounded-md border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-2 py-1 text-[11px] text-muted">
        <span>{label ?? "Example"}</span>
        <button type="button" onClick={copy} className="hover:text-text">{copied ? "Copied" : "Copy"}</button>
      </div>
      <pre className="overflow-x-auto p-2 font-mono text-[11.5px] leading-relaxed"><code>{code}</code></pre>
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  const styles = {
    primary: "bg-accent text-surface hover:bg-accent/90 disabled:bg-panel-2 disabled:text-muted",
    ghost: "border border-line text-text hover:bg-panel-2 disabled:text-muted",
    danger: "border border-sev-critical/40 text-sev-critical hover:bg-sev-critical/10",
  };
  return (
    <button type="button" {...props} className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-1.5 font-medium transition disabled:cursor-not-allowed ${styles[variant]} ${props.className ?? ""}`}>
      {children}
    </button>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`-mb-px border-b-2 px-2.5 py-1.5 text-[12.5px] ${value === t.id ? "border-accent text-text" : "border-transparent text-muted hover:text-text"}`}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1 text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
