export type Severity = "critical" | "high" | "medium" | "low";
export type FindingStatus = "open" | "resolved" | "dismissed";
export type Language = "python" | "javascript" | "typescript";

export interface Finding {
  id: string;
  ruleId: string;
  title: string;
  severity: Severity;
  language: Language;
  line: number;
  evidence: string;
  description: string;
  recommendation: string;
  status: FindingStatus;
}

export interface AnalyzeRequest {
  code: string;
  language: Language;
}

export interface AnalyzeResponse {
  findings: Finding[];
}
