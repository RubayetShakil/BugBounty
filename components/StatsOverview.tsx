import type { Finding, Severity } from "@/lib/types";
import { SEVERITY_STYLES } from "./SeverityBadge";

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];

/** `findings` is null until an analysis has completed. */
export default function StatsOverview({ findings }: { findings: Finding[] | null }) {
  const count = (test: (f: Finding) => boolean) => findings?.filter(test).length ?? "–";

  const stats = [
    { label: "Open", value: count((f) => f.status === "open"), color: "text-ink" },
    // Severity tiles count open findings only.
    ...SEVERITIES.map((severity) => ({
      label: SEVERITY_STYLES[severity].label,
      value: count((f) => f.status === "open" && f.severity === severity),
      color: SEVERITY_STYLES[severity].text,
    })),
    { label: "Resolved", value: count((f) => f.status === "resolved"), color: "text-accent" },
    { label: "Dismissed", value: count((f) => f.status === "dismissed"), color: "text-muted" },
  ];

  return (
    <dl aria-label="Finding statistics" className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {stats.map((stat) => (
        <div key={stat.label} className="rounded-lg border border-line bg-panel px-3 py-2">
          <dt className="truncate text-xs text-muted">{stat.label}</dt>
          <dd className={`font-mono text-xl font-semibold ${stat.color}`}>{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}
