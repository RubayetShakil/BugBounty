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
