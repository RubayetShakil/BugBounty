import { describe, expect, it } from "vitest";
import { analyze } from "@/lib/analyzer/engine";
import { ParseError } from "@/lib/analyzer/utils";
import type { Language, Severity } from "@/lib/types";

const found = (language: Language, rule: string, code: string) =>
  analyze(code, language).filter((f) => f.ruleId === rule).map((f) => f.line);

/** [rule, description, code, expected line numbers] */
type Case = [string, string, string, number[]];
const languageOf = (rule: string): Language => (rule.startsWith("py/") ? "python" : "javascript");

// Bugs reproduced during the audit and then fixed.
const REGRESSIONS: Case[] = [
  ["py/unused-variable", "tuple on the right-hand side", "def f():\n    t = 1, 2\n", [2]],
  ["py/eval", "class method named eval", "class M:\n    def eval(self):\n        pass\n\neval(x)\n", [5]],
  ["py/eval", "decorated method and class attribute", "class M:\n    @property\n    def eval(self):\n        pass\nclass N:\n    eval = None\neval(x)\n", [7]],
  ["py/eval", "eval as a default value", "def f(fn=eval):\n    pass\neval(x)\n", [3]],
  ["py/hardcoded-credential", "tuple values are paired by position", "token = 1, 'abcd1234'\npassword, user = 'hunter22', 'bob'\n", [2]],
  ["py/hardcoded-credential", "parenthesized value", "password = (\n    'hunter22'\n)\n", [2]],
  ["py/hardcoded-credential", "booleans and tokenizer words", "is_secret = 'true'\nnext_token = 'else'\n", []],
  ["py/hardcoded-credential", "value starting with $", "password = '$2b$12$abcdefghij'\n", [1]],
  ["py/subprocess-shell", "call split over lines", "(subprocess\n .run(cmd, shell=True))\n", [2]],
  ["py/subprocess-shell", "shell=(True) and shell=1", "subprocess.run(c, shell=(True))\nsubprocess.run(c, shell=1)\n", [1, 2]],
  ["js/unused-variable", "skipped array position", "const [first, second] = pair;\nuse(second);", []],
  ["js/unused-variable", "trailing array position", "const [first, second] = pair;\nuse(first);", [1]],
  ["js/possible-null-access", "exec and match on other objects", "const c = cp.exec('ls');\nc.on('exit', f);\nconst p = Model.find({}).exec();\np.then(f);\nconst r = router.match(url, o);\nr.go();", []],
  ["js/possible-null-access", "regex exec and string match", "const re = /a/;\nconst m = re.exec(s);\nm[1];\nconst n = s.match(/b/);\nn[0];", [3, 5]],
  ["js/possible-null-access", "jQuery find", "$list.find(function () { return 1; }).hide();\n$('.a').find((i) => i).hide();", []],
  ["js/eval", "optional call", "eval?.(x);\nwindow?.eval(x);", [1, 2]],
  ["js/inner-html", "undefined and logical constants", "el.innerHTML = undefined;\nel.innerHTML = null || '';", []],
  ["js/inner-html", "sanitized value inside markup", "el.innerHTML = '<b>' + DOMPurify.sanitize(x) + '</b>';\nel.innerHTML = `<i>${DOMPurify.sanitize(x)}</i>`;", []],
  ["js/inner-html", "mixed sanitized and raw", "el.innerHTML = DOMPurify.sanitize(x) + y;", [1]],
  ["js/inner-html", "line of a multi-line chain", "document\n  .getElementById('a')\n  .innerHTML = x;", [3]],
];

// Comments, strings and layout.
const TEXT_AND_FORMATTING: Case[] = [
  ["py/eval", "comments, docstrings and strings", "# eval(x)\n\"\"\"\neval(x)\n\"\"\"\ns = 'eval(x)'\n", []],
  ["py/eval", "multi-line call reports the first line", "x = 1\n\n\nresult = eval(\n    data\n)\n", [4]],
  ["py/hardcoded-credential", "comments, docstrings and comparisons", "# password = 'hunter22'\n\"\"\"\npassword = 'hunter22'\n\"\"\"\nif password == 'hunter22':\n    pass\n", []],
  ["py/subprocess-shell", "shell=True in a comment", "subprocess.run(\n    cmd,  # shell=True\n    shell=False,\n)\n", []],
  ["py/unused-variable", "name only mentioned in comment or string", "def f():\n    a = 1\n    # a\n    return 'a'\n", [2]],
  ["js/eval", "comments, strings, templates and regex", "// eval(x)\n/* eval(x) */\nconst s = 'eval(x)' + `eval(x)` + /eval(x)/;\nuse(s);", []],
  ["js/inner-html", "comments and strings", "// el.innerHTML = x\nconst s = 'el.innerHTML = x';\nuse(s);", []],
  ["js/unused-variable", "declaration inside a comment", "/* const z = 1 */\n// let y;", []],
  ["js/eval", "lines after a multi-line comment and template", "/*\n\n*/\nconst a = `\n\n`;\neval(a + x);", [7]],
  ["js/possible-null-access", "dereference on a later line", "const u = a.find((x) => x);\n\nsend(\n  u.name,\n);", [4]],
];

// Behaviour that is wrong or incomplete today. These tests document it; they do not endorse it.
const FALSE_NEGATIVES: Case[] = [
  ["py/unused-variable", "self-referencing update", "def f():\n    a = 0\n    a = a + 1\n", []],
  ["py/unused-variable", "inner function reuses the name", "def f():\n    a = 1\n    def g():\n        a = 2\n        return a\n    return g\n", []],
  ["py/unused-variable", "unused loop variable, import and parameter", "def f(p):\n    import os\n    for i in range(3):\n        pass\n", []],
  ["py/eval", "alias", "e = eval\ne(x)\n", []],
  ["py/eval", "any parameter named eval hides all calls", "def f(eval):\n    pass\neval(x)\n", []],
  ["py/hardcoded-credential", "fallback value", "password = os.getenv('P', 'hunter22')\n", []],
  ["py/hardcoded-credential", "unusual name, spaces, concatenation", "pw = 'hunter22'\npassword = 'correct horse'\npassword = 'hunt' + 'er22'\n", []],
  ["py/subprocess-shell", "non-literal shell, kwargs, other APIs", "subprocess.run(c, shell=flag)\nsubprocess.run(c, **{'shell': True})\nos.system(c)\n", []],
  ["js/unused-variable", "self-referencing update", "let a = 0;\na = a + 1;", []],
  ["js/possible-null-access", "check that does not protect the use", "const u = a.find((x) => x);\nif (u) {}\nu.name;", []],
  ["js/possible-null-access", "reassigned, destructured, direct DOM chain", "let u = null;\nu = a.find((x) => x);\nu.name;\nconst { id } = a.find((x) => x);\nuse(id);\ndocument.querySelector('a').click();", []],
  ["js/eval", "indirect forms", "self.eval(x);\neval.call(null, x);\nconst e = eval;\ne(x);\nnew Function(x);", []],
  ["js/inner-html", "other HTML sinks", "el.outerHTML = x;\nel.insertAdjacentHTML('beforeend', x);\nObject.assign(el, { innerHTML: x });\n[el.innerHTML] = x;", []],
];

const FALSE_POSITIVES: Case[] = [
  ["py/unused-variable", "name read only by a string annotation or framework", "def f():\n    __x = 1\n    tracebackhide = True\n", [3]],
  ["py/hardcoded-credential", "dummy value and non-secret with a secret-like name", "password = 'test1234'\nmax_token = '4096'\n", [1, 2]],
  ["js/unused-variable", "global used by HTML or another script", "var handler = () => {};", [1]],
  ["js/possible-null-access", "element that always exists", "const b = document.querySelector('body');\nb.focus();", [2]],
  ["js/possible-null-access", "try/catch handles it", "const u = a.find((x) => x);\ntry { u.name; } catch {}", [2]],
  ["js/inner-html", "number or escaped value", "el.innerHTML = items.length;\nel.innerHTML = escapeHtml(x);", [1, 2]],
];

for (const [title, cases] of [
  ["audit regressions", REGRESSIONS],
  ["comments, strings and formatting", TEXT_AND_FORMATTING],
  ["known false negatives", FALSE_NEGATIVES],
  ["known false positives", FALSE_POSITIVES],
] as const) {
  describe(title, () => {
    it.each(cases)("%s: %s", (rule, _description, code, expected) => {
      expect(found(languageOf(rule), rule, code)).toEqual(expected);
    });
  });
}

describe("engine audit", () => {
  const severities = (code: string, language: Language): Severity[] =>
    analyze(code, language).map((f) => f.severity);

  it("keeps the most severe of two findings on one line", () => {
    expect(severities("eval('1'); eval(x)", "python")).toEqual(["high"]);
    expect(severities("eval('1'); eval(x);", "javascript")).toEqual(["high"]);
  });

  it.each(["x = 'abc\\'\n", "x = f'abc\n", 'x = """abc\n'])("rejects unterminated string %j", (code) => {
    expect(() => analyze(code, "python")).toThrow(ParseError);
  });

  it.each(["x = 'a\\\\'\n", "x = ''\n", 'x = """a"""\n', "x = rb'a'\n", "x = f'{d['k']}'\n"])(
    "accepts closed string %j",
    (code) => expect(() => analyze(code, "python")).not.toThrow(),
  );

  it("masks a secret everywhere it appears", () => {
    const code = "password = ('s3cr3t-value')\neval('s3cr3t-value' + x)\n";
    expect(JSON.stringify(analyze(code, "python"))).not.toContain("s3cr3t-value");
  });

  it("does not mask secrets that no rule detects (limitation)", () => {
    expect(analyze("const k = 'abc123'; eval(k + x);", "javascript")[0].evidence).toContain("abc123");
  });

  it("accepts invalid indentation (limitation)", () => {
    expect(() => analyze("  x = 1\ny = 2\n", "python")).not.toThrow();
  });

  it("rejects a very long but valid expression (limitation)", () => {
    expect(() => analyze("x = " + "'a' + ".repeat(2000) + "1\n", "python")).toThrow(ParseError);
  });
});
