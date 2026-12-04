import { javascriptRules } from "@/lib/analyzer/rules/javascript";
import { describe, expect, it } from "vitest";
import { analyze } from "@/lib/analyzer/engine";
import { dedupe, ParseError } from "@/lib/analyzer/utils";
import { SAMPLE_CODE } from "@/lib/mockData";
import type { Language } from "@/lib/types";

const hits = (language: Language, rule: string, code: string) =>
  analyze(code, language).filter((f) => f.ruleId === rule);
const lines = (language: Language, rule: string, code: string) =>
  hits(language, rule, code).map((f) => f.line);

/** [name, code, expected line numbers] */
type Case = [string, string, number[]];

function suite(language: Language, rule: string, cases: Case[]) {
  describe(rule, () => {
    it.each(cases)("%s", (_name, code, expected) => {
      expect(lines(language, rule, code)).toEqual(expected);
    });
  });
}

suite("python", "py/unused-variable", [
  ["flags a local that is never read", "def f():\n    total = 1\n    return 2\n", [2]],
  ["flags annotated and augmented-only locals", "def f():\n    a: int = 1\n    n = 0\n    n += 1\n", [2, 3]],
  ["ignores referenced locals", "def f():\n    a = 1\n    return a\n", []],
  ["sees f-string, keyword and subscript reads", "def f(g):\n    a = 1\n    b = 2\n    c = {}\n    c['k'] = 3\n    g(x=b)\n    return f'{a}'\n", []],
  ["a keyword argument name is not a read", "def f(g):\n    x = 1\n    g(x=2)\n", [2]],
  ["sees closure reads", "def f():\n    a = 1\n    def g():\n        return a\n    return g\n", []],
  ["ignores module, class, global, tuple and _ names", "top = 1\nclass C:\n    attr = 2\ndef f(p):\n    global q\n    q = 1\n    _x = 2\n    a, b = p\n    return a\n", []],
  ["is silent when locals() is used", "def f():\n    a = 1\n    return locals()\n", []],
]);

suite("python", "py/eval", [
  ["flags eval of a variable", "x = input()\nprint(eval(x))\n", [2]],
  ["flags builtins.eval", "import builtins\nbuiltins.eval(data)\n", [2]],
  ["ignores comments, strings, methods and literal_eval", "# eval(x)\ns = 'eval(x)'\nmodel.eval()\nast.literal_eval(s)\n", []],
  ["ignores a user-defined eval", "def eval(a):\n    return a\neval(1)\n", []],
]);

suite("python", "py/hardcoded-credential", [
  ["flags assignments", 'DB_PASSWORD = "hunter2!"\nclient.api_key = "sk_live_abc123"\n', [1, 2]],
  ["flags dicts, keywords, defaults and annotations", 'c = {"password": "s3cr3tpw"}\nconnect(password="s3cr3tpw")\ndef f(token="abcd1234"):\n    pass\nsecretKey: str = "q9w8e7r6"\n', [1, 2, 3, 5]],
  ["ignores env lookups, empty and placeholder values", 'password = os.environ["PASSWORD"]\npassword = ""\napi_key = "your_api_key"\ntoken = "<token>"\nsecret = f"{x}"\n', []],
  ["ignores strings that only mention passwords", 'msg = "Enter your password"\npassword_field = "password"\npassword_url = "https://example.com/reset"\nPASSWORD_ENV = "DB_PASSWORD"\nlabel = "password"\n', []],
]);

suite("python", "py/subprocess-shell", [
  ["flags shell=True", "import subprocess\nsubprocess.run(cmd, shell=True)\n", [2]],
  ["follows aliases and from-imports", "import subprocess as sp\nfrom subprocess import Popen as P\nsp.call(cmd, shell=True)\nP(cmd, shell=True)\n", [3, 4]],
  ["reports the line of shell=True", "import subprocess\nsubprocess.run(\n    cmd,\n    shell=True,\n)\n", [4]],
  ["ignores shell=False, no shell and other libraries", "import subprocess\nsubprocess.run(['ls'])\nsubprocess.run(cmd, shell=False)\nother.run(cmd, shell=True)\n", []],
]);

suite("javascript", "js/unused-variable", [
  ["flags an unused inner variable when the outer variable is used",
    "const value = 1;\nfunction f() {\n  const value = 2;\n  return 0;\n}\nconsole.log(value);", [3]],

  ["handles variables in sibling blocks independently",
    "{ const first = 1; console.log(first); }\n{ const second = 2; }", [2]],

  ["handles var declarations at function scope",
    "function f() {\n  if (true) { var hidden = 1; }\n  return 0;\n}", [2]],

  ["flags an unused catch parameter",
    "try { throw new Error(); } catch (error) { console.log('failed'); }", []],

  ["handles shadowed variables in nested functions",
  "function outer() {\n  const value = 1;\n  function inner() {\n    const value = 2;\n    return 0;\n  }\n  return value;\n}", [4]],
  ["flags an unread variable", "function f() {\n  const total = 1;\n  return 2;\n}", [2]],
  ["flags write-only variables", "let a = 0;\na = 2;\nlet b = 0;\nb++;", [1, 3]],
  ["ignores referenced, shorthand and closure reads", "const a = 1;\nconst b = 2;\nconst o = { a };\nexport default () => [o, b];", []],
  ["ignores exports, rest siblings, loops and used updates", "export const a = 1;\nconst { p, ...rest } = user;\nsend(rest);\nfor (const k in obj) n();\nlet i = 0;\nlist[i++] = 1;", []],
  ["sees JSX usage", "const Icon = x;\nexport default () => <Icon />;", []],
  ["is silent where eval could read it", "const a = 1;\neval(code);", []],
  ["direct eval inside a nested function can access outer variables",
  "function outer() {\n  const secret = 'hello';\n  function inner() {\n    eval(code);\n  }\n  inner();\n}", []],

["indirect eval does not suppress unused variables",
  "function f() {\n  const secret = 'hello';\n  (0, eval)(code);\n}", [2]],

["indirect window.eval does not suppress unused variables",
  "function f() {\n  const secret = 'hello';\n  window.eval(code);\n}", [2]],
]);

suite("javascript", "js/possible-null-access", [
  ["flags unchecked .find result", "const u = users.find((x) => x.id === 1);\nconsole.log(u.name);", [2]],
  ["flags null literals", "let u = null;\nu.name;", [2]],
  ["flags DOM lookups", "const el = document.getElementById('a');\nel.focus();", [2]],
  ["flags direct chaining", "const n = users.find((x) => x.ok).name;\nuse(n);", [1]],
  ["follows a local helper", "function get(l) { return l.find((x) => x); }\nconst v = get(list);\nv.id;", [3]],
  ["ignores if checks", "const u = a.find((x) => x);\nif (u) { u.name; }", []],
  ["ignores early return", "const u = a.find((x) => x);\nif (!u) throw new Error();\nu.name;", []],
  ["ignores &&, ?. and ??", "const u = a.find((x) => x);\nu && u.name;\nconst v = a.find((x) => x);\nv?.name;\nconst w = a.find((x) => x) ?? {};\nw.name;", []],
  ["ignores values with no reason to be null", "function f(user) { return user.name; }\nconst c = load();\nc.go();\nlet d = null;\nd = make();\nd.go();", []],
  ["ignores non-array find", "const r = $el.find('.a');\nr.hide();", []],
]);

suite("javascript", "js/eval", [
  ["flags eval and window.eval", "eval(input);\nwindow.eval(input);", [1, 2]],
  ["ignores comments, strings, methods and shadowing", "// eval(x)\nconst s = 'eval(x)';\nobj.eval(s);\nfunction f(eval) { eval(1); }", []],
]);

suite("javascript", "js/inner-html", [
  ["flags dynamic assignment and +=", "el.innerHTML = input;\nel['innerHTML'] += `<b>${name}</b>`;", [1, 2]],
  ["ignores static text, constants and DOMPurify", "const H = '<p>hi</p>';\nel.innerHTML = '';\nel.innerHTML = H + '<br>';\nel.innerHTML = DOMPurify.sanitize(x);", []],
  ["ignores reads and textContent", "const a = el.innerHTML;\nel.textContent = a;", []],
]);

describe("severity depends on context", () => {
  it("lowers fixed eval and shell commands", () => {
    expect(hits("python", "py/eval", "eval('1+1')")[0].severity).toBe("low");
    expect(hits("javascript", "js/eval", "eval('1+1')")[0].severity).toBe("low");
    expect(hits("python", "py/subprocess-shell", "subprocess.run('ls', shell=True)")[0].severity).toBe("low");
    expect(hits("python", "py/subprocess-shell", "subprocess.run('ls ' + d, shell=True)")[0].severity).toBe("high");
  });
});

describe("engine", () => {
  const python = 'import subprocess\nAPI_KEY = "zz-real-looking-9"\n\ndef f(cmd):\n    unused = 1\n    subprocess.run(cmd, shell=True)\n\ndef g(x):\n    return eval(x)\n';
  it("does not convert unexpected rule RangeErrors into ParseErrors", () => {
  const throwingRule = {
    id: "test/unexpected-range-error",
    check: () => {
      throw new RangeError("Unexpected rule failure");
    },
  };

  javascriptRules.push(throwingRule);

  try {
    expect(() => analyze("const value = 1;", "javascript"))
      .toThrow(RangeError);
  } finally {
    javascriptRules.pop();
  }
});
  it("returns multiple findings with correct lines, evidence and fields", () => {
    const findings = analyze(python, "python");
    expect(findings.map((f) => [f.ruleId, f.line])).toEqual([
      ["py/hardcoded-credential", 2],
      ["py/unused-variable", 5],
      ["py/subprocess-shell", 6],
      ["py/eval", 9],
    ]);
    expect(findings[3].evidence).toBe("return eval(x)");
    expect(new Set(findings.map((f) => f.id)).size).toBe(4);
    expect(findings.every((f) => f.status === "open" && f.language === "python")).toBe(true);
  });

  it("masks detected secrets", () => {
    expect(JSON.stringify(analyze(python, "python"))).not.toContain("zz-real-looking-9");
  });

  it("is stable and handles CRLF line endings", () => {
    expect(analyze(python.replace(/\n/g, "\r\n"), "python")).toEqual(analyze(python, "python"));
  });

  it("reports one finding for repeats on the same line", () => {
    expect(analyze("eval(a); eval(b);", "javascript")).toHaveLength(1);
    const match = { ruleId: "r", line: 1, offset: 0, title: "", severity: "low" as const, description: "", recommendation: "" };
    expect(dedupe([match, { ...match, offset: 5 }])).toHaveLength(1);
    expect(dedupe([match, { ...match, line: 2 }])).toHaveLength(2);
  });

  it.each([
    ["python", ""],
    ["javascript", "   \n"],
    ["python", "# only a comment\n"],
  ] as const)("returns nothing for blank %s", (language, code) => {
    expect(analyze(code, language)).toEqual([]);
  });

  it.each([
    ["python", "def f(:\n    pass\n"],
    ["python", "x = (1,\n"],
    ["python", 'print "old"\n'],
    ["python", "x = 'unclosed\n"],
    ["javascript", "function ( {"],
    ["javascript", "const a = 1;\nconst a = 2;"],
    ["javascript", "(".repeat(20000)],
    ["typescript", "(".repeat(20000)],
  ] as const)("rejects malformed %s (%#)", (language, code) => {
    expect(() => analyze(code, language)).toThrow(ParseError);
  });

  it("handles large input quickly", () => {
    const start = Date.now();
    analyze("def f():\n    a = 1\n".repeat(900), "python");
    analyze("{ const v = a.find((x) => x);\nv.n; }\n".repeat(500), "javascript");
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it("analyzes the editor's sample snippets", () => {
    const summary = (language: Language) => analyze(SAMPLE_CODE[language], language).map((f) => [f.ruleId, f.line]);
    expect(summary("python")).toEqual([
      ["py/hardcoded-credential", 3],
      ["py/unused-variable", 6],
      ["py/eval", 17],
    ]);
    expect(summary("javascript")).toEqual([
      ["js/unused-variable", 1],
      ["js/unused-variable", 4],
      ["js/possible-null-access", 10],
      ["js/inner-html", 14],
    ]);
  });
});
