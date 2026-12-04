import { analyze } from "@/lib/analyzer/engine";
import { ParseError } from "@/lib/analyzer/utils";
import type { AnalyzeResponse } from "@/lib/types";

export const runtime = "nodejs";

const MAX_CODE_LENGTH = 20_000;
// Room for a maximum-length snippet even if every character is JSON-escaped.
const MAX_BODY_BYTES = MAX_CODE_LENGTH * 6 + 1_000;

const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Reads the body, giving up as soon as it exceeds the limit. Returns null if too large. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return body + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
}

export async function POST(request: Request) {
  try {
    const raw = await readBody(request);
    if (raw === null) return fail(413, "The request is too large.");
    if (raw.trim() === "") return fail(400, "The request body is missing.");

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, "The request body is not valid JSON.");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return fail(400, "The request body must be a JSON object.");
    }

    const { code, language } = body as Record<string, unknown>;
    if (typeof code !== "string") return fail(400, "'code' must be a string.");
    if (language !== "python" && language !== "javascript" && language !== "typescript") {
      return fail(400, "'language' must be 'python', 'javascript' or 'typescript'.");
    }
    if (code.trim() === "") return fail(400, "The code is empty.");
    if (code.length > MAX_CODE_LENGTH) {
      return fail(413, `The code is longer than ${MAX_CODE_LENGTH.toLocaleString("en-US")} characters.`);
    }

    const response: AnalyzeResponse = { findings: analyze(code, language) };
    return Response.json(response);
  } catch (error) {
    if (error instanceof ParseError) return fail(422, error.message);
    // Deliberately log no request data: it may contain source code or credentials.
    console.error("Analyzer failed:", error instanceof Error ? error.name : "unknown error");
    return fail(500, "The code could not be analyzed.");
  }
}
