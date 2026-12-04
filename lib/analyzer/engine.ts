/** Rule-based static analysis. Source code is only parsed, never executed, stored or logged. */
import type { Finding, Language } from "../types";
import { javascriptRules, parseJavaScript } from "./rules/javascript";
import { parsePython, pythonRules } from "./rules/python";
import { parseTypeScript, typescriptRules } from "./rules/typescript";
import type { Rule, RuleMatch } from "./types";
import {
  AnalysisLimitError,
  dedupe,
  evidenceFor,
  lineAt,
  lineStarts,
  normalizeSource,
  ParseError,
} from "./utils";
const run = <C>(rules: Rule<C>[], context: C): RuleMatch[] =>
  rules.flatMap((rule) => rule.check(context));

const ANALYZERS: Record<Language, (code: string) => RuleMatch[]> = {
  python: (code) => run(pythonRules, parsePython(code)),
  javascript: (code) => run(javascriptRules, parseJavaScript(code)),
  typescript: (code) => run(typescriptRules, parseTypeScript(code)),
};

export function analyze(source: string, language: Language): Finding[] {
  const code = normalizeSource(source);
  let matches: RuleMatch[];
  try {
    matches = ANALYZERS[language](code);
  } catch (error) {
    if (error instanceof AnalysisLimitError) {
      throw new ParseError(error.message);
    }
    throw error;
  }

  const starts = lineStarts(code);
  const lines = code.split("\n");
  const secrets = matches.flatMap((m) => (m.redact ? [m.redact] : [])).sort((a, b) => b.length - a.length);
  const located = matches
    .map((match) => ({ ...match, line: lineAt(starts, match.offset) }))
    .sort((a, b) => a.offset - b.offset || a.ruleId.localeCompare(b.ruleId));

  return dedupe(located).map((match) => ({
    id: `${match.ruleId}:${match.line}:${match.offset - starts[match.line - 1] + 1}`,
    ruleId: match.ruleId,
    title: match.title,
    severity: match.severity,
    language,
    line: match.line,
    evidence: evidenceFor(lines[match.line - 1], secrets),
    description: match.description,
    recommendation: match.recommendation,
    status: "open",
  }));
}
