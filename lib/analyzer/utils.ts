import type { RuleMatch } from "./types";

const MAX_EVIDENCE = 160;

/** The source could not be parsed, so no trustworthy analysis is possible. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseError";
  }
}
/** Analysis stopped because a deliberate resource limit was reached. */
export class AnalysisLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnalysisLimitError";
  }
}
export function normalizeSource(code: string): string {
  return code.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

export function lineStarts(code: string): number[] {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") starts.push(i + 1);
  return starts;
}

/** 1-based line containing `offset`. */
export function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

export function evidenceFor(line: string, secrets: string[]): string {
  let text = line;
  for (const secret of secrets) text = text.split(secret).join("********");
  text = text.trim();
  return text.length > MAX_EVIDENCE ? `${text.slice(0, MAX_EVIDENCE - 1)}…` : text;
}

const RANK = { low: 0, medium: 1, high: 2, critical: 3 };

/** One finding per rule, line and subject; the most severe one wins. */
export function dedupe<T extends RuleMatch & { line: number }>(matches: T[]): T[] {
  const seen = new Map<string, T>();
  for (const match of matches) {
    const key = JSON.stringify([match.ruleId, match.line, match.subject ?? ""]);
    const kept = seen.get(key);
    if (!kept || RANK[match.severity] > RANK[kept.severity]) seen.set(key, match);
  }
  return [...seen.values()];
}
