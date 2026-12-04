import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/analyze/route";

async function post(body?: string) {
  const response = await POST(new Request("http://test/api/analyze", { method: "POST", body }));
  return { status: response.status, json: await response.json() };
}
const send = (value: unknown) => post(JSON.stringify(value));

describe("POST /api/analyze", () => {
  it("returns findings", async () => {
    const { status, json } = await send({ code: "eval(x)", language: "javascript" });
    expect(status).toBe(200);
    expect(json.findings).toHaveLength(1);
  });

  it.each([
    ["missing body", undefined, 400],
    ["invalid JSON", "{", 400],
    ["null body", "null", 400],
    ["non-string code", '{"code":1,"language":"python"}', 400],
    ["invalid language", '{"code":"x","language":"ruby"}', 400],
    ["empty code", '{"code":"  ","language":"python"}', 400],
    ["code too long", JSON.stringify({ code: "a".repeat(20_001), language: "python" }), 413],
    ["body too large", "a".repeat(200_000), 413],
    ["malformed source", '{"code":"def (","language":"python"}', 422],
  ])("rejects %s", async (_name, body, expected) => {
    const { status, json } = await post(body);
    expect(status).toBe(expected);
    expect(typeof json.error).toBe("string");
    expect(json.error).not.toMatch(/\bat \S+:\d+/);
  });

  it("accepts code at the limit and logs nothing", async () => {
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const { status } = await send({ code: "#".repeat(20_000), language: "python" });
    expect(status).toBe(200);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe("POST /api/analyze: TypeScript and language compatibility", () => {
  const FINDING_KEYS = ["description", "evidence", "id", "language", "line", "recommendation", "ruleId", "severity", "status", "title"];

  it("accepts typescript and returns findings in the existing structure", async () => {
    const { status, json } = await send({
      code: "function f(el: HTMLElement, input: string): void {\n  el.innerHTML = input;\n}",
      language: "typescript",
    });
    expect(status).toBe(200);
    expect(Object.keys(json)).toEqual(["findings"]);
    expect(json.findings).toHaveLength(1);
    expect(Object.keys(json.findings[0]).sort()).toEqual(FINDING_KEYS);
    expect(json.findings[0]).toMatchObject({
      ruleId: "ts/inner-html",
      language: "typescript",
      line: 2,
      status: "open",
      severity: "medium",
    });
  });

  it("keeps python and javascript requests working with the same structure", async () => {
    const py = await send({ code: "x = input()\neval(x)\n", language: "python" });
    expect(py.status).toBe(200);
    expect(py.json.findings.map((f: { ruleId: string }) => f.ruleId)).toContain("py/eval");
    expect(Object.keys(py.json.findings[0]).sort()).toEqual(FINDING_KEYS);

    const js = await send({ code: "eval(x)", language: "javascript" });
    expect(js.status).toBe(200);
    expect(js.json.findings[0]).toMatchObject({ ruleId: "js/eval", language: "javascript" });
    expect(Object.keys(js.json.findings[0]).sort()).toEqual(FINDING_KEYS);
  });

  it.each(["java", "ruby", "TypeScript", "ts", "tsx", "", null, 5])("rejects language %j", async (language) => {
    const { status, json } = await send({ code: "x", language });
    expect(status).toBe(400);
    expect(json.error).toMatch(/typescript/);
  });

  it("rejects malformed TypeScript with 422 and no stack trace", async () => {
    const { status, json } = await send({ code: "const a: = ;", language: "typescript" });
    expect(status).toBe(422);
    expect(json.error).toMatch(/^TypeScript syntax error/);
    expect(json.error).not.toMatch(/\bat \S+:\d+/);
  });

  it("enforces the existing size limits for typescript", async () => {
    expect((await send({ code: "a".repeat(20_001), language: "typescript" })).status).toBe(413);
    expect((await send({ code: "  ", language: "typescript" })).status).toBe(400);
    expect((await send({ code: "// " + "a".repeat(19_990), language: "typescript" })).status).toBe(200);
  });
});
