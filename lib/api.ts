/** The only place the UI talks to the analyzer. */
import { getMockFindings } from "./mockData";
import type { AnalyzeRequest, Finding } from "./types";

export const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK !== "false";

const SEVERITIES = ["critical", "high", "medium", "low"];
const STATUSES = ["open", "resolved", "dismissed"];

function isFinding(value: unknown): value is Finding {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Record<string, unknown>;
  const strings = ["id", "ruleId", "title", "evidence", "description", "recommendation"];
  return (
    strings.every((key) => typeof f[key] === "string") &&
    typeof f.line === "number" &&
    (f.language === "python" || f.language === "javascript" || f.language === "typescript") &&
    SEVERITIES.includes(f.severity as string) &&
    STATUSES.includes(f.status as string)
  );
}

export async function analyzeCode(
  request: AnalyzeRequest,
  signal?: AbortSignal,
): Promise<Finding[]> {
  if (USE_MOCK) {
    await new Promise((resolve) => setTimeout(resolve, 700)); // shows the loading state
    signal?.throwIfAborted();
    return getMockFindings(request.language);
  }

  const response = await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });

  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const message = (body as { error?: unknown } | null)?.error;
    throw new Error(
      typeof message === "string" ? message : `The analyzer returned HTTP ${response.status}.`,
    );
  }

  const findings = (body as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(findings) || !findings.every(isFinding)) {
    throw new Error("The analyzer response did not match the expected format.");
  }
  return findings;
}
