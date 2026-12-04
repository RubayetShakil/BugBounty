import type { Severity } from "../types";

/** What a rule reports. The engine turns this into a `Finding`. */
export interface RuleMatch {
  ruleId: string;
  /** Character offset in the normalized source; the engine derives the line. */
  offset: number;
  /** Distinguishes different issues of the same rule on one line (e.g. a variable name). */
  subject?: string;
  title: string;
  severity: Severity;
  description: string;
  recommendation: string;
  /** Literal secret text that must be masked in every piece of evidence. */
  redact?: string;
}

export interface Rule<Context> {
  id: string;
  check(context: Context): RuleMatch[];
}
