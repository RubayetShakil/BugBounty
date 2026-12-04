"use client";

import { Info } from "lucide-react";
import { useRef, useState } from "react";
import AnalyzeButton from "@/components/AnalyzeButton";
import CodeEditor, { type LineFocus } from "@/components/CodeEditor";
import FindingsPanel, { type AnalysisState } from "@/components/FindingsPanel";
import Header from "@/components/Header";
import LanguageSelector from "@/components/LanguageSelector";
import StatsOverview from "@/components/StatsOverview";
import { analyzeCode, USE_MOCK } from "@/lib/api";
import { SAMPLE_CODE } from "@/lib/mockData";
import type { FindingStatus, Language } from "@/lib/types";

const DISCLAIMER =
  "Findings are automated suggestions based on static code patterns. They may include false positives or miss issues. They are not guaranteed proof of bugs or vulnerabilities.";

export default function Home() {
  const [language, setLanguage] = useState<Language>("python");
  const [code, setCode] = useState(SAMPLE_CODE.python);
  const [analysis, setAnalysis] = useState<AnalysisState>({ phase: "idle" });
  const [analyzedCode, setAnalyzedCode] = useState("");
  const [focus, setFocus] = useState<LineFocus | null>(null);
  const request = useRef<AbortController | null>(null);

  async function handleAnalyze() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setFocus(null);
    setAnalyzedCode(code);
    setAnalysis({ phase: "loading" });

    try {
      const findings = await analyzeCode({ code, language }, controller.signal);
      if (!controller.signal.aborted) setAnalysis({ phase: "done", findings });
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "Something went wrong.";
      setAnalysis({ phase: "error", message });
    }
  }

  function handleLanguageChange(next: Language) {
    if (next === language) return;
    request.current?.abort();
    // Swap in the other sample only if the user has not written their own code.
    if (code.trim() === "" || code === SAMPLE_CODE[language]) setCode(SAMPLE_CODE[next]);
    setLanguage(next);
    setAnalysis({ phase: "idle" });
    setFocus(null);
  }

  function handleStatusChange(id: string, status: FindingStatus) {
    setAnalysis((current) =>
      current.phase === "done"
        ? { phase: "done", findings: current.findings.map((f) => (f.id === id ? { ...f, status } : f)) }
        : current,
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header demoMode={USE_MOCK} />

      <main className="mx-auto w-full max-w-[1500px] flex-1 space-y-4 px-4 py-4 sm:px-6">
        <StatsOverview findings={analysis.phase === "done" ? analysis.findings : null} />

        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-label="Code" className="flex h-[480px] min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-panel lg:h-[640px]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
              <LanguageSelector value={language} onChange={handleLanguageChange} />
              <AnalyzeButton
                loading={analysis.phase === "loading"}
                disabled={code.trim() === ""}
                onClick={handleAnalyze}
              />
            </div>
            <div className="min-h-0 flex-1 bg-[#1e1e1e]">
              <CodeEditor value={code} language={language} focus={focus} onChange={setCode} />
            </div>
          </section>

          <FindingsPanel
            state={analysis}
            stale={analysis.phase === "done" && code !== analyzedCode}
            demoMode={USE_MOCK}
            onRetry={handleAnalyze}
            onStatusChange={handleStatusChange}
            onShowLine={(line) => setFocus({ line, key: Date.now() })}
          />
        </div>
      </main>

      <footer className="border-t border-line bg-panel">
        <p className="mx-auto flex max-w-[1500px] gap-2 px-4 py-3 text-xs text-muted sm:px-6">
          <Info className="size-4 shrink-0" aria-hidden />
          {DISCLAIMER}
        </p>
      </footer>
    </div>
  );
}
