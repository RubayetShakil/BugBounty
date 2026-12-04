import { CircleCheck, FileSearch, LoaderCircle, OctagonX } from "lucide-react";
import type { Finding, FindingStatus, Severity } from "@/lib/types";
import FindingCard from "./FindingCard";

export type AnalysisState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "done"; findings: Finding[] };

interface Props {
  state: AnalysisState;
  stale: boolean;
  demoMode: boolean;
  onRetry: () => void;
  onStatusChange: (id: string, status: FindingStatus) => void;
  onShowLine: (line: number) => void;
}

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function Message({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      {icon}
      <p className="font-semibold">{title}</p>
      <div className="max-w-sm text-sm text-muted">{children}</div>
    </div>
  );
}

export default function FindingsPanel({ state, stale, demoMode, onRetry, onStatusChange, onShowLine }: Props) {
  let content: React.ReactNode;

  if (state.phase === "idle") {
    content = (
      <Message icon={<FileSearch className="size-8 text-muted" aria-hidden />} title="No analysis yet">
        Paste or write some code, choose its language, then select Analyze.
      </Message>
    );
  } else if (state.phase === "loading") {
    content = (
      <Message icon={<LoaderCircle className="size-8 animate-spin text-accent" aria-hidden />} title="Analyzing your code…">
        Your code is read as text and never executed.
      </Message>
    );
  } else if (state.phase === "error") {
    content = (
      <div role="alert" className="flex flex-1">
        <Message icon={<OctagonX className="size-8 text-red-400" aria-hidden />} title="Analysis failed">
          <p>{state.message}</p>
          <button type="button" onClick={onRetry} className="mt-3 rounded-md border border-line px-3 py-1.5 font-medium text-ink hover:bg-raised">
            Try again
          </button>
        </Message>
      </div>
    );
  } else if (state.findings.length === 0) {
    content = (
      <Message icon={<CircleCheck className="size-8 text-accent" aria-hidden />} title="No findings reported">
        The checks that ran did not match anything. This does not mean the code is free of problems.
      </Message>
    );
  } else {
    // Open findings first, then by severity, then by line.
    const sorted = [...state.findings].sort(
      (a, b) =>
        Number(a.status !== "open") - Number(b.status !== "open") ||
        RANK[a.severity] - RANK[b.severity] ||
        a.line - b.line,
    );
    content = (
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {demoMode && (
          <p className="rounded-md border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
            These are fixed example findings for the sample code. Your code was not analyzed.
          </p>
        )}
        {stale && (
          <p className="rounded-md border border-line bg-raised p-3 text-xs">
            The code has changed since this analysis. Line numbers may be off; analyze again to refresh.
          </p>
        )}
        {sorted.map((finding) => (
          <FindingCard key={finding.id} finding={finding} onStatusChange={onStatusChange} onShowLine={onShowLine} />
        ))}
      </div>
    );
  }

  return (
    <section aria-label="Findings" className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-panel lg:h-[640px]">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">Findings</h2>
        <span aria-live="polite" className="text-xs text-muted">
          {state.phase === "done" ? `${state.findings.length} total` : ""}
        </span>
      </div>
      {content}
    </section>
  );
}
