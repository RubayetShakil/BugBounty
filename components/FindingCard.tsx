import { Check, EyeOff, RotateCcw } from "lucide-react";
import type { Finding, FindingStatus } from "@/lib/types";
import SeverityBadge, { SEVERITY_STYLES } from "./SeverityBadge";

interface Props {
  finding: Finding;
  onStatusChange: (id: string, status: FindingStatus) => void;
  onShowLine: (line: number) => void;
}

const BUTTON =
  "flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs font-medium transition-colors hover:bg-raised";

export default function FindingCard({ finding, onStatusChange, onShowLine }: Props) {
  const { id, status } = finding;
  const closed = status !== "open";

  return (
    <article
      className={`rounded-lg border border-l-4 border-line bg-canvas p-4 ${SEVERITY_STYLES[finding.severity].edge} ${closed ? "opacity-60" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <button
          type="button"
          onClick={() => onShowLine(finding.line)}
          title="Show this line in the editor"
          className="rounded font-mono text-xs text-muted underline-offset-2 hover:text-accent hover:underline"
        >
          Line {finding.line}
        </button>
        {closed && <span className="text-xs font-medium capitalize text-muted">· {status}</span>}
        <span className="ml-auto font-mono text-[11px] text-muted">{finding.ruleId}</span>
      </div>

      <h3 className="mt-2 font-semibold">{finding.title}</h3>

      <pre className="mt-2 overflow-x-auto rounded-md border border-line bg-panel px-3 py-2 font-mono text-xs">
        <code>{finding.evidence}</code>
      </pre>

      <h4 className="mt-3 text-xs font-semibold text-muted">Why it matters</h4>
      <p className="mt-1 text-sm leading-relaxed">{finding.description}</p>

      <h4 className="mt-3 text-xs font-semibold text-accent">Suggested fix or question</h4>
      <p className="mt-1 text-sm leading-relaxed">{finding.recommendation}</p>

      <div className="mt-3 flex gap-2">
        {closed ? (
          <button type="button" className={BUTTON} onClick={() => onStatusChange(id, "open")}>
            <RotateCcw className="size-3.5" aria-hidden /> Reopen
          </button>
        ) : (
          <>
            <button type="button" className={BUTTON} onClick={() => onStatusChange(id, "resolved")}>
              <Check className="size-3.5 text-accent" aria-hidden /> Resolve
            </button>
            <button type="button" className={BUTTON} onClick={() => onStatusChange(id, "dismissed")}>
              <EyeOff className="size-3.5 text-muted" aria-hidden /> Dismiss
            </button>
          </>
        )}
      </div>
    </article>
  );
}
