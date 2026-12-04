import { Bug, FlaskConical } from "lucide-react";

export default function Header({ demoMode }: { demoMode: boolean }) {
  return (
    <header className="border-b border-line bg-panel">
      <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="rounded-lg border border-accent/30 bg-accent/10 p-2 text-accent">
            <Bug className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="font-mono text-lg font-semibold leading-tight">BugBounty</h1>
            <p className="text-xs text-muted">Explainable code review for beginners</p>
          </div>
        </div>
        {demoMode && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-300">
            <FlaskConical className="size-3.5" aria-hidden />
            Demo mode
          </span>
        )}
      </div>
    </header>
  );
}
