import { describe, expect, it } from "vitest";
import { analyze } from "@/lib/analyzer/engine";
import { ParseError } from "@/lib/analyzer/utils";
import { SAMPLE_CODE } from "@/lib/mockData";

const hits = (rule: string, code: string) =>
  analyze(code, "typescript").filter((f) => f.ruleId === rule);
const lines = (rule: string, code: string) => hits(rule, code).map((f) => f.line);

/** [name, code, expected line numbers] */
type Case = [string, string, number[]];
function suite(rule: string, cases: Case[]) {
  describe(rule, () => {
    it.each(cases)("%s", (_name, code, expected) => {
      expect(lines(rule, code)).toEqual(expected);
    });
  });
}

suite("ts/unused-variable", [
  // positive
  ["flags an unread const, let and var", "function f() {\n  const a = 1;\n  let b = 2;\n  var c = 3;\n  return 0;\n}", [2, 3, 4]],
  ["flags an annotated unread variable", "function f() {\n  const total: number = 1;\n  return 2;\n}", [2]],
  ["flags write-only variables", "let a: number = 0;\na = 2;\nlet b = 0;\nb++;", [1, 3]],
  ["flags unused variables in generic functions", "function f<T>(x: T): T {\n  const unused: T[] = [];\n  return x;\n}", [2]],
  ["flags unused variables inside classes and methods", "class A {\n  run(): void {\n    const tmp = 1;\n  }\n}", [3]],
  ["flags unused variables inside namespaces", "namespace N {\n  const hidden = 1;\n  export const shown = 2;\n}", [2]],
  ["reports each unused variable on the right line", "const a = 1;\n\nconst b = 2;\n\nconst c = 3;", [1, 3, 5]],
  // negative
  ["ignores referenced variables", "const a = 1;\nexport function f(): number {\n  return a;\n}", []],
  ["ignores a variable used only in a type query", "const config = { a: 1 };\nexport type Config = typeof config;", []],
  ["ignores a variable used after `as` or `satisfies`", "const a = 1;\nconst b = { n: a } satisfies Record<string, number>;\nexport default b as object;", []],
  ["ignores imports, parameters and type-only declarations", "import { x } from 'y';\nimport type { Z } from 'z';\ninterface I { a: string }\ntype T = string;\nenum E { A }\nexport function f(p: number, q?: string): void {}", []],
  ["ignores exports and ambient declarations", "export const a = 1;\ndeclare const b: number;\ndeclare global { const g: number }\n", []],
  ["ignores rest siblings and underscore names", "const { password, ...rest } = user;\nsend(rest);\nconst _ignored = 1;", []],
  ["ignores closure reads", "function f() {\n  const a = 1;\n  return () => a;\n}\nf();", []],
  ["ignores a shadowed name when the inner one is used", "const a = 1;\nexport function f() {\n  const a = 2;\n  return a;\n}", [1]],
  ["ignores for-of and for-in loop variables", "for (const k of list) run();\nfor (const k in obj) run();", []],
  ["is silent where eval could read the name", "function f(code: string) {\n  const a = 1;\n  eval(code);\n}", []],
  ["direct eval inside a nested function can access outer variables",
  "function outer() {\n  const secret = 'hello';\n  function inner() {\n    eval(code);\n  }\n  inner();\n}", []],

["indirect eval does not suppress unused variables",
  "function f() {\n  const secret = 'hello';\n  (0, eval)(code);\n}", [2]],

["indirect globalThis.eval does not suppress unused variables",
  "function f() {\n  const secret = 'hello';\n  globalThis.eval(code);\n}", [2]],
  ["sees JSX-style usage via the TSX fallback", "const Icon = x;\nexport default () => <Icon />;", []],
  // edge cases
  ["does not report names that only appear in comments or strings", "const a = 1;\n// a is used here\nconst s = 'a';\nexport { s };", [1]],
    ["flags an unused outer variable despite a used inner shadow", "function outer() {\n  const value = 1;\n  function inner() {\n    const value = 2;\n    return value;\n  }\n  return inner();\n}", [2]],
  ["handles shadowed variables in nested functions independently", "function outer() {\n  const value = 1;\n  function inner() {\n    const value = 2;\n    return 0;\n  }\n  return value;\n}", [4]],
  ["handles variables in sibling blocks independently", "{ const first = 1; console.log(first); }\n{ const second = 2; }", [2]],
  ]);

suite("ts/eval", [
  // positive
  ["flags eval of a variable", "function f(input: string) {\n  return eval(input);\n}", [2]],
  ["flags window.eval and globalThis.eval", "window.eval(a);\nglobalThis.eval(b);", [1, 2]],
  ["flags eval hidden behind a type assertion", "(eval as any)(code);\n(window as any).eval(code);", [1, 2]],
  ["flags an indirect (0, eval)(x) call", "(0, eval)(code);", [1]],
  ["flags eval of a template with an expression", "const n = 1 as number;\neval(`x = ${n}; ${input}`);", [2]],
  ["flags eval inside an arrow function with generics", "const run = <T,>(code: string): T => eval(code);\nrun('1');", [1]],
  // negative
  ["ignores comments", "// eval(x)\n/* eval(y) */\nconst a = 1;\nexport { a };", []],
  ["ignores strings and templates that mention eval", "const s = 'eval(x)';\nconst t = `eval(${1})`;\nexport { s, t };", []],
  ["ignores methods named eval", "model.eval();\nobj.eval(s);", []],
  ["ignores a shadowed eval", "function f(eval: (s: string) => void) {\n  eval('1');\n}", []],
  ["ignores a property or type named eval", "interface A { eval: string }\nconst o = { eval: 1 };\nexport { o };", []],
  ["ignores the word evaluate and identifiers containing eval", "evaluate(x);\nmyeval(x);\nretrieval(x);", []],
  // edge cases
  ["reports the line when the call spans several lines", "const x = 1;\neval(\n  input,\n);", [2]],
]);

suite("ts/inner-html", [
  // positive
  ["flags assignment of a variable", "function f(el: HTMLElement, input: string) {\n  el.innerHTML = input;\n}", [2]],
  ["flags a chained DOM lookup", "document.getElementById('a')!.innerHTML = userInput;", [1]],
  ["flags assignment through a type assertion", "(el as HTMLDivElement).innerHTML = x;\n(<HTMLElement>el).innerHTML = y;", [1, 2]],
  ["flags bracket notation", "el['innerHTML'] = x;", [1]],
  ["flags concatenation and templates with variables", "el.innerHTML = '<b>' + name + '</b>';\nel.innerHTML = `<i>${name}</i>`;\nel.innerHTML += more;", [1, 2, 3]],
  ["flags an assertion on the assigned value", "el.innerHTML = value as string;", [1]],
  ["reports the line naming innerHTML in a chain", "document\n  .getElementById('a')!\n  .innerHTML = x;", [3]],
  // negative
  ["ignores fixed strings", "el.innerHTML = '<b>hi</b>';\nel.innerHTML = `<i>hi</i>`;\nel.innerHTML = '';", []],
  ["ignores constants made of fixed text", "const html = '<p>' + 'a' + '</p>';\nel.innerHTML = html;\nel.innerHTML = 'x' as string;", []],
  ["ignores DOMPurify.sanitize", "el.innerHTML = DOMPurify.sanitize(input);", []],
  ["ignores reads of innerHTML", "const html = el.innerHTML;\nconsole.log(html);\nel.textContent = html;", []],
  ["ignores textContent and other properties", "el.textContent = input;\nel.outerText = input;\nel.value = input;", []],
  ["ignores comments", "// el.innerHTML = input;\n/* el.innerHTML = input */\nconst a = 1;\nexport { a };", []],
  ["ignores strings that mention innerHTML", "const s = 'el.innerHTML = x';\nconst t = `el.innerHTML = ${1}`;\nexport { s, t };", []],
  ["ignores declarations and types named innerHTML", "interface A { innerHTML: string }\nconst o = { innerHTML: input };\nexport { o };", []],
]);

describe("TypeScript parsing", () => {
  it.each([
    ["interfaces and type aliases", "interface A<T> { v: T }\ntype B = A<string> | null;\neval(x);"],
    ["generics with constraints and defaults", "function f<T extends object = {}>(a: T): T { return a; }\neval(x);"],
    ["enums and const enums", "enum E { A = 1, B }\nconst enum F { X }\neval(x);"],
    ["abstract classes, modifiers and decorators-free members", "abstract class A { private readonly x: number = 1; abstract m(): void; constructor(public y: string) { eval(y); } }"],
    ["declare, namespace and module blocks", "declare module 'm' { export const a: number }\nnamespace N { export const b = 1 }\neval(x);"],
    ["optional chaining, non-null and definite assignment", "let a!: string;\nconst b = obj?.c!.d;\neval(a);"],
    ["tuple, mapped and conditional types", "type M<T> = { [K in keyof T]?: T[K] };\ntype C<T> = T extends string ? 1 : 2;\ntype Tup = [a: string, b?: number];\neval(x);"],
    ["function overloads and `this` parameters", "function f(a: string): void;\nfunction f(a: number): void;\nfunction f(this: void, a: any): void {}\neval(x);"],
    ["satisfies and as const", "const a = { k: 1 } as const;\nconst b = { k: 1 } satisfies object;\neval(b);"],
    ["abstract constructor and index signatures", "interface I { [key: string]: number }\ntype Ctor = abstract new () => object;\neval(x);"],
    ["TSX-style JSX", "const a = <div>{eval(x)}</div>;\nexport { a };"],
  ])("accepts %s", (_name, code) => {
    expect(hits("ts/eval", code)).toHaveLength(1);
  });

  it("reports the right line after multi-line type declarations", () => {
    const code = "interface A {\n  a: string;\n  b: number;\n}\n\ntype B = {\n  c: boolean;\n};\n\neval(x);";
    expect(lines("ts/eval", code)).toEqual([10]);
  });

  it("handles CRLF line endings and a byte-order mark", () => {
    expect(lines("ts/eval", "\uFEFFconst a = 1 as number;\r\nexport { a };\r\neval(x);\r\n")).toEqual([3]);
  });

  it("returns the typescript language on every finding", () => {
    const findings = analyze("eval(x);", "typescript");
    expect(findings.every((f) => f.language === "typescript")).toBe(true);
  });

  it("never uses js/ or py/ rule IDs for TypeScript", () => {
    const code = "const a = 1;\neval(x);\nel.innerHTML = x;";
    const ids = analyze(code, "typescript").map((f) => f.ruleId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.startsWith("ts/"))).toBe(true);
  });

  it("does not run the JavaScript null-access rule on TypeScript", () => {
    const code = "const u = users.find((x) => x.id === 1);\nconsole.log(u.name);";
    expect(analyze(code, "typescript").filter((f) => f.ruleId.includes("null"))).toEqual([]);
  });

  it("returns an empty list for clean code", () => {
    expect(analyze("export const add = (a: number, b: number): number => a + b;", "typescript")).toEqual([]);
  });

  it("analyzes the bundled sample with exactly the three expected rules", () => {
    const ids = analyze(SAMPLE_CODE.typescript, "typescript").map((f) => `${f.ruleId}@${f.line}`);
    expect(ids.sort()).toEqual(["ts/eval@16", "ts/inner-html@12", "ts/unused-variable@6"]);
  });
});

describe("malformed TypeScript", () => {
  it.each([
    ["unclosed brace", "function f( {\n"],
    ["broken type annotation", "const a: = 1;"],
    ["unterminated string", "const s = 'abc;\n"],
    ["unterminated generic", "function f<T(a: T) {}"],
    ["stray keyword", "interface {"],
  ])("rejects %s with a ParseError", (_name, code) => {
    expect(() => analyze(code, "typescript")).toThrow(ParseError);
  });

  it("does not leak the source or a stack trace in the message", () => {
    try {
      analyze("const secret = 'hunter2!';\nfunction (", "typescript");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ParseError);
      const message = (error as Error).message;
      expect(message).toMatch(/^TypeScript syntax error/);
      expect(message).not.toContain("hunter2");
    }
  });

  it("names the line where TSX-style input goes wrong, not the first parse attempt", () => {
    expect(() => analyze("const a = <div>ok</div>;\nconst b = (;\n", "typescript")).toThrow(/line 2/);
  });

  it("never executes submitted code", () => {
    const g = globalThis as unknown as { __bbPwned?: boolean };
    analyze("(globalThis as any).__bbPwned = true;\neval('globalThis.__bbPwned = true');", "typescript");
    expect(g.__bbPwned).toBeUndefined();
  });
});

/** Behaviour we know is imperfect. These pin the limitation so any change is noticed. */
describe("known TypeScript limitations", () => {
  it("misses eval-like sinks that are not eval() (false negatives)", () => {
    expect(analyze("new Function(input);\nsetTimeout('run()', 1);", "typescript")).toEqual([]);
  });

  it("misses other HTML sinks (false negatives)", () => {
    expect(analyze("el.outerHTML = x;\nel.insertAdjacentHTML('beforeend', x);\ndocument.write(x);", "typescript")).toEqual([]);
  });

  it("misses innerHTML assignments through an aliased property name (false negative)", () => {
    expect(lines("ts/inner-html", "const key = 'innerHTML';\n(el as any)[key] = x;")).toEqual([]);
  });

  it("does not know whether a flagged value is really user-controlled (possible false positive)", () => {
    const code = "function f(el: HTMLElement, trustedHtml: string) {\n  el.innerHTML = trustedHtml;\n}";
    expect(lines("ts/inner-html", code)).toEqual([2]);
  });

  it("treats a user-defined sanitizer as untrusted (possible false positive)", () => {
    expect(lines("ts/inner-html", "el.innerHTML = escapeHtml(input);")).toEqual([1]);
  });

  it("does not report variables only read inside dead code or by themselves (false negative)", () => {
    expect(lines("ts/unused-variable", "function f() {\n  const a = 1;\n  if (false) { console.log(a); }\n}\nf();")).toEqual([]);
  });

  it("does not flag unused imports or parameters (by design)", () => {
    expect(analyze("import { unused } from 'x';\nexport function f(p: number) {}", "typescript")).toEqual([]);
  });

  it("may flag a variable that only another file reads (possible false positive)", () => {
    expect(lines("ts/unused-variable", "const shared = 1;\n")).toEqual([1]);
  });
});
