import { CircleAlert, Info, OctagonAlert, TriangleAlert } from "lucide-react";
import type { Severity } from "@/lib/types";

export const SEVERITY_STYLES = {
  critical: { label: "Critical", icon: OctagonAlert, badge: "border-red-500/40 bg-red-500/15 text-red-300", edge: "border-l-red-500", text: "text-red-300" },
  high: { label: "High", icon: TriangleAlert, badge: "border-orange-500/40 bg-orange-500/15 text-orange-300", edge: "border-l-orange-500", text: "text-orange-300" },
  medium: { label: "Medium", icon: CircleAlert, badge: "border-yellow-400/40 bg-yellow-400/10 text-yellow-200", edge: "border-l-yellow-400", text: "text-yellow-200" },
  low: { label: "Low", icon: Info, badge: "border-sky-400/40 bg-sky-400/10 text-sky-300", edge: "border-l-sky-400", text: "text-sky-300" },
} satisfies Record<Severity, unknown>;

export default function SeverityBadge({ severity }: { severity: Severity }) {
  const { label, icon: Icon, badge } = SEVERITY_STYLES[severity];
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${badge}`}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}
