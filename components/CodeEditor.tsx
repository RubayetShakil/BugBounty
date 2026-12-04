"use client";

import Editor, { type OnMount } from "@monaco-editor/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Language } from "@/lib/types";

/** A line to reveal. `key` changes on every click so the same line can be re-selected. */
export interface LineFocus {
  line: number;
  key: number;
}

interface Props {
  value: string;
  language: Language;
  focus: LineFocus | null;
  onChange: (value: string) => void;
}

type EditorInstance = Parameters<OnMount>[0];

export default function CodeEditor({ value, language, focus, onChange }: Props) {
  const editorRef = useRef<EditorInstance | null>(null);
  const highlightRef = useRef<ReturnType<EditorInstance["createDecorationsCollection"]> | null>(null);
  const [ready, setReady] = useState(false);

  const handleMount: OnMount = useCallback((editor) => {
    editorRef.current = editor;
    highlightRef.current = editor.createDecorationsCollection();
    setReady(true);
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    const highlight = highlightRef.current;
    const model = editor?.getModel();
    if (!ready || !editor || !highlight || !model) return;
    if (!focus) {
      highlight.clear();
      return;
    }
    const line = Math.min(Math.max(1, focus.line), model.getLineCount());
    highlight.set([
      {
        range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
        options: { isWholeLine: true, className: "bb-line-highlight" },
      },
    ]);
    editor.revealLineInCenter(line);
    editor.getDomNode()?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focus, ready]);

  return (
    <Editor
      height="100%"
      theme="vs-dark"
      language={language}
      value={value}
      onChange={(next) => onChange(next ?? "")}
      onMount={handleMount}
      loading={<span className="text-sm text-muted">Loading editor…</span>}
      options={{
        ariaLabel: "Source code",
        automaticLayout: true,
        fontSize: 14,
        minimap: { enabled: false },
        padding: { top: 12, bottom: 12 },
        scrollBeyondLastLine: false,
        tabSize: language === "python" ? 4 : 2,
      }}
    />
  );
}
