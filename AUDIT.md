# BugBounty analyzer audit

All code and test cases below are copied from the current source files. Passing tests show that these inputs behave as listed. They do not show that a rule is reliable on other code.

## Bugs found and fixed

| Area | Problem before the audit |
|---|---|
| Engine | Two findings of one rule on a line kept the first, so a low `eval` could hide a high one |
| py/eval | A method, class attribute or default value named `eval` disabled the rule for the whole file |
| py/unused-variable | `t = 1, 2` was treated as tuple unpacking and skipped |
| py/hardcoded-credential | Tuple assignments were mispaired or missed; parenthesized and `$2b$…` values missed; `'true'` and `next_token` flagged |
| py/subprocess-shell | Missed calls split over lines, `shell=(True)` and `shell=1` |
| Python parser | Accepted some unterminated strings |
| js/unused-variable | Flagged a skipped array position such as `[first, second]` |
| js/possible-null-access | Flagged `cp.exec()`, query `.exec()`, `router.match(a, b)` and jQuery `.find(fn)` |
| js/eval | Missed `eval?.()` |
| js/inner-html | Flagged `undefined`, constant `||`, and sanitized values inside markup; multi-line chains reported the first line |

## Security review

- The analyzer and route only parse text. A search found no `eval`, `new Function`, process, file-system or network calls in them (matches were regex `.exec` and message strings).
- The only log line records an error's class name, never the request.
- Input is capped at 20,000 characters and the body is size-limited while streaming; parse failures return fixed messages.
- Analysis is synchronous with no timeout. Probed worst cases finished in under 1 second on this machine; that is not a proof of a bound.
- No rate limiting. The number of findings is not capped: 2,500 `eval` lines return 2,500 findings, which the UI would render all at once.
- Masking covers only secrets the Python credential rule detects. Any other secret on a reported line appears in the evidence.
- `npm audit` reports `dompurify` issues pulled in through `monaco-editor`.

## Line numbers and parsing

- Lines come from parser offsets after normalizing CRLF/CR and removing a BOM.
- Lines reported: unused variable = declaration; eval = start of call; credential = the value; shell = the `shell=` argument; null access = the dereference (`.find(fn).x` = the property); innerHTML = the property name.
- Evidence is that single line, so a multi-line statement is shown only in part.
- Not tested: how the editor numbers U+2028 characters.
- Python uses Lezer, not CPython. It accepts some invalid code (bad indentation) and rejects some valid code (a 2,000-term expression, reported as a syntax error).
- TypeScript is parsed with the `typescript` plugin (see the TypeScript section at the end). Before that was added, it was rejected as a JavaScript syntax error.

## 1. `py/unused-variable`

**How it detects:** For each function, collect every name token. A name is *written* if it is an assignment or walrus target, and *read* otherwise. Report a function's own assigned names that are never read anywhere inside it.

### Implementation

```ts
const BINDING_PARENTS = ["AssignStatement", "UpdateStatement", "NamedExpression"];

/** A name being written to (not read), or a keyword-argument / parameter label. */
function isWrite(node: SyntaxNode): boolean {
  const parent = node.parent?.name ?? "";
  if (parent === "ParamList") return node.prevSibling?.name !== "AssignOp";
  if (parent === "ArgList") return node.nextSibling?.name === "AssignOp";
  if (parent === "NamedExpression") return node.nextSibling?.name === "AssignOp";
  if (parent === "UpdateStatement") return node.nextSibling?.name === "UpdateOp";
  if (parent !== "AssignStatement") return false;
  // A target is followed, somewhere later in the statement, by "=" (and is not an annotation).
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    if (next.name === "AssignOp") return true;
  }
  return false;
}

function enclosingScope(node: SyntaxNode): SyntaxNode | null {
  for (let p = node.parent; p; p = p.parent) {
    if (["FunctionDefinition", "ClassDefinition", "LambdaExpression"].includes(p.name)) return p;
  }
  return null;
}

/** Is the name one of several targets, as in `a, b = pair`? (`t = 1, 2` is not.) */
function isTupleTarget(node: SyntaxNode): boolean {
  for (const step of ["prevSibling", "nextSibling"] as const) {
    for (let s = node[step]; s && s.name !== "AssignOp"; s = s[step]) {
      if (s.name === ",") return true;
    }
  }
  return false;
}

const unusedVariable: Rule<PyContext> = {
  id: "py/unused-variable",
  check(context) {
    // Only function locals: module and class names may be used by other files.
    return context.nodes
      .filter((node) => node.name === "FunctionDefinition")
      .flatMap((fn): RuleMatch[] => {
        const inside = descendants(fn).sort((a, b) => a.from - b.from);
        const names = inside.filter((node) => node.name === "VariableName");
        const used = new Set(names.filter((n) => !isWrite(n)).map((n) => text(context, n)));
        // These can read locals by name, so nothing can safely be called unused.
        if (["locals", "vars", "eval", "exec"].some((name) => used.has(name))) return [];

        const external = new Set(
          inside
            .filter((node) => node.name === "ScopeStatement")
            .flatMap((node) => node.getChildren("VariableName").map((n) => text(context, n))),
        );

        const reported = new Set<string>();
        const matches: RuleMatch[] = [];
        for (const node of names) {
          const parent = node.parent!;
          if (!BINDING_PARENTS.includes(parent.name) || parent.name === "UpdateStatement") continue;
          if (!isWrite(node) || enclosingScope(node)?.from !== fn.from) continue;
          // Tuple unpacking (`a, b = pair`) often leaves some names unused on purpose.
          if (isTupleTarget(node)) continue;
          const name = text(context, node);
          if (name.startsWith("_") || used.has(name) || external.has(name) || reported.has(name)) continue;
          reported.add(name);
          matches.push({
            ruleId: this.id,
            offset: node.from,
            subject: name,
            title: `Unused variable '${name}'`,
            severity: "low",
            description: `'${name}' is assigned inside this function but never read. It may be leftover code, a typo, or unfinished logic.`,
            recommendation: `Did you mean to use or return '${name}'? If not, remove it (keep any function call on the right side if you need its effect).`,
          });
        }
        return matches;
      });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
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
```

### Audit regression cases

```ts
["py/unused-variable", "tuple on the right-hand side", "def f():\n    t = 1, 2\n", [2]],
```

### Comments, strings and formatting

```ts
["py/unused-variable", "name only mentioned in comment or string", "def f():\n    a = 1\n    # a\n    return 'a'\n", [2]],
```

### Known false negatives (pinned by tests)

```ts
["py/unused-variable", "self-referencing update", "def f():\n    a = 0\n    a = a + 1\n", []],
["py/unused-variable", "inner function reuses the name", "def f():\n    a = 1\n    def g():\n        a = 2\n        return a\n    return g\n", []],
["py/unused-variable", "unused loop variable, import and parameter", "def f(p):\n    import os\n    for i in range(3):\n        pass\n", []],
```

### Known false positives (pinned by tests)

```ts
["py/unused-variable", "name read only by a string annotation or framework", "def f():\n    __x = 1\n    tracebackhide = True\n", [3]],
```

### Limitations

- Any read of the same name anywhere inside the function counts, including an unrelated inner variable.
- Order is ignored: a value overwritten before it is read is not reported.
- Unused parameters, imports, loop variables, `with`/`except` names and module-level names are never reported.
- One `eval`, `exec`, `locals` or `vars` read silences the whole function.

## 2. `py/eval`

**How it detects:** Find calls whose name is `eval` or `builtins.eval`. Skip bare `eval` if the file redefines it. Severity is low only when the first argument is built purely from literals.

### Implementation

```ts
const evalUsage: Rule<PyContext> = {
  id: "py/eval",
  check(context) {
    const redefined = isRedefined(context, "eval");
    return context.nodes.flatMap((node): RuleMatch[] => {
      if (node.name !== "CallExpression") return [];
      const callee = calleeName(context, node);
      if (!((callee === "eval" && !redefined) || callee === "builtins.eval")) return [];
      const argument = callArguments(context, node).positional[0];
      const fixed = !argument || (argument.length === 1 && isLiteral(argument[0]));
      return [
        {
          ruleId: this.id,
          offset: node.from,
          title: fixed ? "eval() on fixed text" : "Potentially unsafe eval()",
          severity: fixed ? "low" : "high",
          description: fixed
            ? "The text passed to eval() is fixed, so outside input cannot change it. eval() still makes code harder to read and debug."
            : "eval() runs a string as Python. This is dangerous if any part of the string can come from a user or another untrusted source; this check cannot tell where the value comes from.",
          recommendation:
            "Can you write the logic directly? Use ast.literal_eval for literal data, or a dictionary that maps allowed names to functions.",
        },
      ];
    });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
suite("python", "py/eval", [
  ["flags eval of a variable", "x = input()\nprint(eval(x))\n", [2]],
  ["flags builtins.eval", "import builtins\nbuiltins.eval(data)\n", [2]],
  ["ignores comments, strings, methods and literal_eval", "# eval(x)\ns = 'eval(x)'\nmodel.eval()\nast.literal_eval(s)\n", []],
  ["ignores a user-defined eval", "def eval(a):\n    return a\neval(1)\n", []],
]);
```

### Audit regression cases

```ts
["py/eval", "class method named eval", "class M:\n    def eval(self):\n        pass\n\neval(x)\n", [5]],
["py/eval", "decorated method and class attribute", "class M:\n    @property\n    def eval(self):\n        pass\nclass N:\n    eval = None\neval(x)\n", [7]],
["py/eval", "eval as a default value", "def f(fn=eval):\n    pass\neval(x)\n", [3]],
```

### Comments, strings and formatting

```ts
["py/eval", "comments, docstrings and strings", "# eval(x)\n\"\"\"\neval(x)\n\"\"\"\ns = 'eval(x)'\n", []],
["py/eval", "multi-line call reports the first line", "x = 1\n\n\nresult = eval(\n    data\n)\n", [4]],
```

### Known false negatives (pinned by tests)

```ts
["py/eval", "alias", "e = eval\ne(x)\n", []],
["py/eval", "any parameter named eval hides all calls", "def f(eval):\n    pass\neval(x)\n", []],
```

### Limitations

- Does not follow aliases, `__builtins__.eval`, `getattr` or `exec`.
- Does not trace where the argument comes from; a constant held in a variable is still high.
- Redefinition is file-wide, not scoped: one parameter or variable named `eval` hides every call.

## 3. `py/hardcoded-credential`

**How it detects:** Take (name, value) pairs from assignments, keyword arguments, parameter defaults and dictionary entries. Report when the name looks secret and the value is a plain string that does not look like a placeholder.

### Implementation

```ts
function looksLikeSecretName(name: string): boolean {
  const snake = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/-/g, "_");
  // Tokenizer and parser vocabulary, not credentials.
  if (/(^|_)(next|prev|current|last|first|start|end|stop|sep|pad|eos|bos|unk|cls|mask)_token$/.test(snake)) {
    return false;
  }
  return /(password|passwd|secret|secret_?key|api_?key|access_?key|private_?key)$|(^|_)(pwd|token)$/.test(snake);
}

function looksLikeSecretValue(name: string, value: string): boolean {
  if (value.length < 4 || /\s/.test(value)) return false;
  // Placeholders, templates, paths, URLs and names of environment variables.
  if (/^(your[_-].*|x+|\*+|\.+|<.*>|\[.*\]|\{.*\}|\$\{.*\}|\$[A-Z_]+|%.*%|true|false|change[_-]?me|placeholder|example|none|null|todo|password|secret|token)$/i.test(value)) return false;
  if (/^(\/|\.\/|https?:\/\/)/.test(value) || /^[A-Z]+(_[A-Z0-9]+)+$/.test(value)) return false;
  const plain = (s: string) => s.toLowerCase().replace(/[_-]/g, "");
  return plain(value) !== plain(name);
}

/** (name, value) pairs from assignments, keyword arguments, defaults and dict entries. */
function namedValues(context: PyContext): [string, SyntaxNode][] {
  const pairs: [string, SyntaxNode][] = [];
  const nameOf = (node: SyntaxNode): string | null => {
    if (node.name === "VariableName" || node.name === "PropertyName") return text(context, node);
    if (node.name === "String") return stringValue(context, node);
    if (node.name !== "MemberExpression") return null;
    const subscript = node.getChild("Subscript");
    const key = subscript ? subscript.getChild("String") : node.getChild("PropertyName");
    return key ? nameOf(key) : null;
  };
  const add = (target: SyntaxNode | undefined, value: SyntaxNode | undefined) => {
    const name = target && nameOf(target);
    if (name && value) pairs.push([name, unparenthesize(value)]);
  };

  for (const node of context.nodes) {
    const parts = children(node);
    if (node.name === "AssignStatement") {
      // Split at "=" and then at ",", so `a, b = "x", "y"` pairs up by position.
      const sides: SyntaxNode[][] = [[]];
      for (const part of parts) {
        if (part.name === "AssignOp") sides.push([]);
        else if (part.name !== "TypeDef") sides[sides.length - 1].push(part);
      }
      const items = (side: SyntaxNode[]) => side.filter((part) => part.name !== ",");
      const values = items(sides.pop()!);
      for (const side of sides) {
        const targets = items(side);
        if (targets.length === values.length) targets.forEach((target, i) => add(target, values[i]));
      }
    } else if (node.name === "ArgList" || node.name === "ParamList") {
      parts.forEach((part, i) => {
        if (part.name === "AssignOp") add(parts[i - 1], parts[i + 1]);
      });
    } else if (node.name === "DictionaryExpression") {
      parts.forEach((part, i) => {
        if (part.name === ":") add(parts[i - 1], parts[i + 1]);
      });
    }
  }
  return pairs;
}

const hardcodedCredential: Rule<PyContext> = {
  id: "py/hardcoded-credential",
  check(context) {
    return namedValues(context).flatMap(([name, node]): RuleMatch[] => {
      const value = stringValue(context, node);
      if (value === null || !looksLikeSecretName(name) || !looksLikeSecretValue(name, value)) return [];
      return [
        {
          ruleId: this.id,
          offset: node.from,
          subject: name,
          redact: value,
          title: `Potential hardcoded credential in '${name}'`,
          severity: "high",
          description:
            "A name that suggests a secret is set to text written in the code. If this is a real credential, anyone who can read the code or its history can use it. Test or dummy values are fine.",
          recommendation:
            "Is this real? If so, load it from an environment variable (os.environ) or a secrets manager, and replace the exposed value.",
        },
      ];
    });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
suite("python", "py/hardcoded-credential", [
  ["flags assignments", 'DB_PASSWORD = "hunter2!"\nclient.api_key = "sk_live_abc123"\n', [1, 2]],
  ["flags dicts, keywords, defaults and annotations", 'c = {"password": "s3cr3tpw"}\nconnect(password="s3cr3tpw")\ndef f(token="abcd1234"):\n    pass\nsecretKey: str = "q9w8e7r6"\n', [1, 2, 3, 5]],
  ["ignores env lookups, empty and placeholder values", 'password = os.environ["PASSWORD"]\npassword = ""\napi_key = "your_api_key"\ntoken = "<token>"\nsecret = f"{x}"\n', []],
  ["ignores strings that only mention passwords", 'msg = "Enter your password"\npassword_field = "password"\npassword_url = "https://example.com/reset"\nPASSWORD_ENV = "DB_PASSWORD"\nlabel = "password"\n', []],
]);
```

### Audit regression cases

```ts
["py/hardcoded-credential", "tuple values are paired by position", "token = 1, 'abcd1234'\npassword, user = 'hunter22', 'bob'\n", [2]],
["py/hardcoded-credential", "parenthesized value", "password = (\n    'hunter22'\n)\n", [2]],
["py/hardcoded-credential", "booleans and tokenizer words", "is_secret = 'true'\nnext_token = 'else'\n", []],
["py/hardcoded-credential", "value starting with $", "password = '$2b$12$abcdefghij'\n", [1]],
```

### Comments, strings and formatting

```ts
["py/hardcoded-credential", "comments, docstrings and comparisons", "# password = 'hunter22'\n\"\"\"\npassword = 'hunter22'\n\"\"\"\nif password == 'hunter22':\n    pass\n", []],
```

### Known false negatives (pinned by tests)

```ts
["py/hardcoded-credential", "fallback value", "password = os.getenv('P', 'hunter22')\n", []],
["py/hardcoded-credential", "unusual name, spaces, concatenation", "pw = 'hunter22'\npassword = 'correct horse'\npassword = 'hunt' + 'er22'\n", []],
```

### Known false positives (pinned by tests)

```ts
["py/hardcoded-credential", "dummy value and non-secret with a secret-like name", "password = 'test1234'\nmax_token = '4096'\n", [1, 2]],
```

### Limitations

- This is a name-based heuristic. It never knows whether a value is a real credential.
- Misses unusual names, values with spaces or under 4 characters, concatenations, f-strings, fallback arguments, and secrets embedded in URLs.
- Some real passwords match the exclusions, for example `password`, `true`, or ones starting with `/`.
- Flags dummy and test values, and numbers-as-text under names ending in `_token`.

## 4. `py/subprocess-shell`

**How it detects:** Resolve the local names of `subprocess` functions from import statements, then require a literal `shell=True` (or `1`). The finding points at the line with `shell=`. Severity is low for a fixed command.

### Implementation

```ts
const SUBPROCESS_CALLS = ["run", "call", "check_call", "check_output", "Popen"];

/** Local names under which the `subprocess` module and its functions are available. */
function subprocessNames(context: PyContext): Set<string> {
  const modules = new Set(["subprocess"]);
  const functions = new Set<string>();
  for (const node of context.nodes) {
    if (node.name !== "ImportStatement") continue;
    const statement = text(context, node).replace(/#.*$/gm, "").replace(/[()\\]/g, " ").trim();
    const from = /^from\s+subprocess\s+import\s+([\s\S]+)$/.exec(statement);
    const plain = /^import\s+([\s\S]+)$/.exec(statement);
    for (const item of (from?.[1] ?? plain?.[1] ?? "").split(",")) {
      const [original, , alias] = item.trim().split(/\s+/);
      if (plain && original === "subprocess") modules.add(alias ?? original);
      if (from && original === "*") SUBPROCESS_CALLS.forEach((name) => functions.add(name));
      else if (from && SUBPROCESS_CALLS.includes(original)) functions.add(alias ?? original);
    }
  }
  for (const module of modules) SUBPROCESS_CALLS.forEach((name) => functions.add(`${module}.${name}`));
  return functions;
}

const subprocessShell: Rule<PyContext> = {
  id: "py/subprocess-shell",
  check(context) {
    const callable = subprocessNames(context);
    return context.nodes.flatMap((node): RuleMatch[] => {
      if (node.name !== "CallExpression" || !callable.has(calleeName(context, node))) return [];
      const { positional, keywords } = callArguments(context, node);
      const shell = keywords.get("shell");
      if (!shell || !["True", "1"].includes(text(context, unparenthesize(shell)))) return [];
      const command = positional[0] ?? (keywords.has("args") ? [keywords.get("args")!] : []);
      const fixed = command.length === 1 && isLiteral(command[0]);
      return [
        {
          ruleId: this.id,
          offset: shell.from,
          title: fixed ? "subprocess uses shell=True" : "Potentially unsafe subprocess with shell=True",
          severity: fixed ? "low" : "high",
          description: fixed
            ? "The command is fixed text, so input cannot change it here. A shell is still often unnecessary and behaves differently between systems."
            : "With shell=True the command is read by a shell. If any part comes from untrusted input, characters such as ; or | can run extra commands (command injection).",
          recommendation:
            'Remove shell=True and pass a list of arguments, for example subprocess.run(["ls", folder]).',
        },
      ];
    });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
suite("python", "py/subprocess-shell", [
  ["flags shell=True", "import subprocess\nsubprocess.run(cmd, shell=True)\n", [2]],
  ["follows aliases and from-imports", "import subprocess as sp\nfrom subprocess import Popen as P\nsp.call(cmd, shell=True)\nP(cmd, shell=True)\n", [3, 4]],
  ["reports the line of shell=True", "import subprocess\nsubprocess.run(\n    cmd,\n    shell=True,\n)\n", [4]],
  ["ignores shell=False, no shell and other libraries", "import subprocess\nsubprocess.run(['ls'])\nsubprocess.run(cmd, shell=False)\nother.run(cmd, shell=True)\n", []],
]);
```

### Audit regression cases

```ts
["py/subprocess-shell", "call split over lines", "(subprocess\n .run(cmd, shell=True))\n", [2]],
["py/subprocess-shell", "shell=(True) and shell=1", "subprocess.run(c, shell=(True))\nsubprocess.run(c, shell=1)\n", [1, 2]],
```

### Comments, strings and formatting

```ts
["py/subprocess-shell", "shell=True in a comment", "subprocess.run(\n    cmd,  # shell=True\n    shell=False,\n)\n", []],
```

### Known false negatives (pinned by tests)

```ts
["py/subprocess-shell", "non-literal shell, kwargs, other APIs", "subprocess.run(c, shell=flag)\nsubprocess.run(c, **{'shell': True})\nos.system(c)\n", []],
```

### Limitations

- Misses a variable `shell` value, `**kwargs`, a positional shell argument, `getoutput`, `os.system` and wrappers.
- `subprocess.run` is assumed to be the standard module even without an import.
- A local function that replaces an imported name is still reported.

## 5. `js/unused-variable`

**How it detects:** Use Babel's scope bindings. Report `var`, `let` and `const` names with no read.

### Implementation

```ts
/** Babel lists the `i` in a bare `i++;` as a reference, although nothing consumes the value. */
function isRead(binding: Binding): boolean {
  return binding.referencePaths.some((path) => {
    const update = path.parentPath;
    if (!update?.isUpdateExpression()) return true;
    return !update.parentPath.isExpressionStatement() && !update.parentPath.isForStatement();
  });
}

/** `i++` or `x += 1` whose result is consumed counts as a read. */
function updateResultIsUsed(binding: Binding): boolean {
  return binding.constantViolations.some(
    (path) =>
      (path.isUpdateExpression() ||
        (path.isAssignmentExpression() && path.node.operator !== "=")) &&
      !path.parentPath?.isExpressionStatement() &&
      !path.parentPath?.isForStatement(),
  );
}

const unusedVariable: Rule<JsContext> = {
  id: "js/unused-variable",
  check({ bindings, evalCalls }) {
    // A direct eval() can read any local by name, so stay silent for its function scope.
    const evalScopes = new Set(
      evalCalls.map((call) => call.scope.getFunctionParent() ?? call.scope.getProgramParent()),
    );

    return bindings.flatMap((binding): RuleMatch[] => {
      const { path, identifier } = binding;
      if (!["var", "let", "const"].includes(binding.kind) || !path.isVariableDeclarator()) return [];
      if (isRead(binding) || updateResultIsUsed(binding)) return [];

      const declaration = path.parentPath;
      const owner = declaration.parentPath;
      if (owner?.isExportNamedDeclaration()) return [];
      if (owner?.isForOfStatement() || owner?.isForInStatement()) return [];
      if ((declaration.node as t.VariableDeclaration).declare) return [];
      if (identifier.name.startsWith("_")) return [];
      // `const { password, ...rest } = user` uses `password` to leave it out of `rest`.
      const pattern = path.node.id;
      if (pattern.type === "ObjectPattern" && pattern.properties.some((p) => p.type === "RestElement")) {
        return [];
      }
      // `const [first, second] = pair` must name `first` to reach `second`.
      if (pattern.type === "ArrayPattern") {
        const position = pattern.elements.findIndex((element) => element === identifier);
        const laterIsRead = pattern.elements.slice(position + 1).some((element) => {
          if (element?.type !== "Identifier") return false;
          const later = binding.scope.getBinding(element.name);
          return !!later && isRead(later);
        });
        if (position >= 0 && laterIsRead) return [];
      }
      if (evalScopes.has(binding.scope.getFunctionParent() ?? binding.scope.getProgramParent())) return [];

      return [
        {
          ruleId: this.id,
          offset: identifier.start ?? 0,
          subject: identifier.name,
          title: `Unused variable '${identifier.name}'`,
          severity: "low",
          description: `'${identifier.name}' is given a value or declared, but this code never reads it. It may be leftover code or unfinished logic. It can be a false positive if another file or an HTML page uses it.`,
          recommendation: `Did you mean to use '${identifier.name}' somewhere? If not, remove it (keep any function call on the right side if you need its effect).`,
        },
      ];
    });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
suite("javascript", "js/unused-variable", [
  ["flags an unread variable", "function f() {\n  const total = 1;\n  return 2;\n}", [2]],
  ["flags write-only variables", "let a = 0;\na = 2;\nlet b = 0;\nb++;", [1, 3]],
  ["ignores referenced, shorthand and closure reads", "const a = 1;\nconst b = 2;\nconst o = { a };\nexport default () => [o, b];", []],
  ["ignores exports, rest siblings, loops and used updates", "export const a = 1;\nconst { p, ...rest } = user;\nsend(rest);\nfor (const k in obj) n();\nlet i = 0;\nlist[i++] = 1;", []],
  ["sees JSX usage", "const Icon = x;\nexport default () => <Icon />;", []],
  ["is silent where eval could read it", "const a = 1;\neval(code);", []],
]);
```

### Audit regression cases

```ts
["js/unused-variable", "skipped array position", "const [first, second] = pair;\nuse(second);", []],
["js/unused-variable", "trailing array position", "const [first, second] = pair;\nuse(first);", [1]],
```

### Comments, strings and formatting

```ts
["js/unused-variable", "declaration inside a comment", "/* const z = 1 */\n// let y;", []],
```

### Known false negatives (pinned by tests)

```ts
["js/unused-variable", "self-referencing update", "let a = 0;\na = a + 1;", []],
```

### Known false positives (pinned by tests)

```ts
["js/unused-variable", "global used by HTML or another script", "var handler = () => {};", [1]],
```

### Limitations

- `a = a + 1` counts as a read.
- Parameters, functions, classes and imports are never checked.
- Globals used by HTML or another script are reported.
- A direct `eval` silences variables declared in the same function (or top level).

## 6. `js/possible-null-access`

**How it detects:** A variable that is never reassigned and is initialised from null, `.find(fn)`, `getElementById`, `querySelector`, a one-argument `.match`, a RegExp `.exec`, or a local function returning null/`.find`. Report only if its first use in the same function is a plain dereference. Also report `.find(fn).x`.

### Implementation

```ts
const isNullish = (node: t.Node | null | undefined) =>
  !node ||
  node.type === "NullLiteral" ||
  (node.type === "Identifier" && node.name === "undefined");

/** `$list.find(…)` or `$(".a").find(…)`, which always returns an object. */
function isJQuery(node: t.Node): boolean {
  if (node.type === "Identifier") return node.name.startsWith("$");
  if (node.type === "CallExpression") return isJQuery(node.callee);
  return node.type === "MemberExpression" && isJQuery(node.object);
}

/** A regex literal, `new RegExp(…)`, or a variable declared as one. */
function isRegExp(node: t.Node, scope: Scope): boolean {
  if (node.type === "RegExpLiteral") return true;
  if (node.type === "NewExpression" || node.type === "CallExpression") {
    return node.callee.type === "Identifier" && node.callee.name === "RegExp";
  }
  if (node.type !== "Identifier") return false;
  const binding = scope.getBinding(node.name);
  if (!binding?.path.isVariableDeclarator() || !binding.path.node.init) return false;
  const { init } = binding.path.node;
  return init.type !== "Identifier" && isRegExp(init, binding.scope);
}

/** `items.find(fn)`: only with a function argument, to skip jQuery, database `find`, etc. */
function isArrayFind(node: t.Node): boolean {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    propertyName(node.callee) === "find" &&
    !isJQuery(node.callee.object) &&
    ["ArrowFunctionExpression", "FunctionExpression"].includes(node.arguments[0]?.type ?? "")
  );
}

/** Does a function declared in this file explicitly return null, undefined or a `.find()`? */
function helperMayReturnNothing(name: string, scope: Scope): boolean {
  const binding = scope.getBinding(name);
  if (!binding || binding.constantViolations.length > 0) return false;
  let fn: NodePath | null = null;
  if (binding.path.isFunctionDeclaration()) fn = binding.path;
  else if (binding.path.isVariableDeclarator()) {
    const init = binding.path.get("init") as NodePath;
    if (init.isFunctionExpression() || init.isArrowFunctionExpression()) fn = init;
  }
  if (!fn || !fn.isFunction() || fn.node.async || fn.node.generator) return false;

  const mayBeNothing = (node: t.Node) =>
    node.type === "NullLiteral" ||
    (node.type === "Identifier" && node.name === "undefined") ||
    isArrayFind(node);

  const body = fn.get("body") as NodePath;
  if (!body.isBlockStatement()) return mayBeNothing(body.node);
  let found = false;
  body.traverse({
    Function(inner) {
      inner.skip();
    },
    ReturnStatement(statement) {
      if (statement.node.argument && mayBeNothing(statement.node.argument)) found = true;
    },
  });
  return found;
}

/** Why a value might be null/undefined, or null when there is no concrete reason. */
function nullableReason(node: t.Node | null | undefined, scope: Scope): string | null {
  if (isNullish(node)) return "it is null or undefined at this point";
  if (!node || node.type !== "CallExpression") return null;
  if (isArrayFind(node)) return ".find() returns undefined when nothing matches";
  const { callee } = node;
  if (callee.type === "Identifier") {
    return helperMayReturnNothing(callee.name, scope)
      ? `${callee.name}() can return null or undefined`
      : null;
  }
  if (callee.type !== "MemberExpression") return null;
  const method = propertyName(callee);
  // `exec` and `match` exist on many objects, so require the string/regex forms.
  const isStringMatch =
    method === "match" &&
    node.arguments.length === 1 &&
    !["ArrowFunctionExpression", "FunctionExpression"].includes(node.arguments[0].type);
  const isRegExpExec = method === "exec" && isRegExp(callee.object, scope);
  if (method === "getElementById" || method === "querySelector" || isStringMatch || isRegExpExec) {
    return `.${method}() returns null when nothing matches`;
  }
  return null;
}

/** Is `path` read as `value.x`, `value[x]` or `value()` without optional chaining? */
function isDereference(path: NodePath): boolean {
  const parent = path.parentPath;
  if (!parent) return false;
  if (parent.isMemberExpression()) return parent.node.object === path.node;
  return parent.isCallExpression() && parent.node.callee === path.node;
}

function nullMatch(ruleId: string, offset: number, name: string, reason: string): RuleMatch {
  return {
    ruleId,
    offset,
    subject: name,
    title: `Possible null or undefined access${name ? ` on '${name}'` : ""}`,
    severity: "medium",
    description: `This reads from a value without checking it first, and ${reason}. If that happens, JavaScript throws a TypeError.`,
    recommendation: `What should happen when there is no value? Add a check such as \`if (!${name || "result"}) return;\`, or use optional chaining (\`?.\`).`,
  };
}

const nullAccess: Rule<JsContext> = {
  id: "js/possible-null-access",
  check({ bindings, members }) {
    const matches: RuleMatch[] = [];

    for (const binding of bindings) {
      const { path } = binding;
      if (!["var", "let", "const"].includes(binding.kind) || !path.isVariableDeclarator()) continue;
      // Reassigned variables need data-flow analysis, so they are skipped.
      if (path.node.id.type !== "Identifier" || binding.constantViolations.length > 0) continue;
      const loopHead = path.parentPath.parentPath;
      if (loopHead?.isForOfStatement() || loopHead?.isForInStatement()) continue;

      const reason = nullableReason(path.node.init, binding.scope);
      if (!reason) continue;

      // Only the first use matters: if it is a check (`if (!x)`, `x && …`, `x?.a`), stay silent.
      const [first] = [...binding.referencePaths].sort((a, b) => a.node.start! - b.node.start!);
      if (!first || first.node.start! < path.node.end! || !isDereference(first)) continue;
      // A use inside a nested function may run later, after other checks.
      if (first.scope.getFunctionParent() !== binding.scope.getFunctionParent()) continue;

      matches.push(nullMatch(this.id, first.node.start!, path.node.id.name, reason));
    }

    // Direct chaining: items.find(...).name
    for (const member of members) {
      if (isArrayFind(member.node.object)) {
        const offset = member.node.property.start ?? member.node.start!;
        matches.push(nullMatch(this.id, offset, "", ".find() returns undefined when nothing matches"));
      }
    }
    return matches;
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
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
```

### Audit regression cases

```ts
["js/possible-null-access", "exec and match on other objects", "const c = cp.exec('ls');\nc.on('exit', f);\nconst p = Model.find({}).exec();\np.then(f);\nconst r = router.match(url, o);\nr.go();", []],
["js/possible-null-access", "regex exec and string match", "const re = /a/;\nconst m = re.exec(s);\nm[1];\nconst n = s.match(/b/);\nn[0];", [3, 5]],
["js/possible-null-access", "jQuery find", "$list.find(function () { return 1; }).hide();\n$('.a').find((i) => i).hide();", []],
```

### Comments, strings and formatting

```ts
["js/possible-null-access", "dereference on a later line", "const u = a.find((x) => x);\n\nsend(\n  u.name,\n);", [4]],
```

### Known false negatives (pinned by tests)

```ts
["js/possible-null-access", "check that does not protect the use", "const u = a.find((x) => x);\nif (u) {}\nu.name;", []],
["js/possible-null-access", "reassigned, destructured, direct DOM chain", "let u = null;\nu = a.find((x) => x);\nu.name;\nconst { id } = a.find((x) => x);\nuse(id);\ndocument.querySelector('a').click();", []],
```

### Known false positives (pinned by tests)

```ts
["js/possible-null-access", "element that always exists", "const b = document.querySelector('body');\nb.focus();", [2]],
["js/possible-null-access", "try/catch handles it", "const u = a.find((x) => x);\ntry { u.name; } catch {}", [2]],
```

### Limitations

- This is the weakest rule. It looks at source order, not control flow.
- Any earlier use silences it, even a check that protects nothing.
- Misses parameters, API results, reassigned variables, destructuring and direct DOM chains.
- Method names are guesses: a custom `.find(fn)`, `.querySelector` or one-argument `.match` that never returns null is still reported.
- `try/catch` is not considered.

## 7. `js/eval`

**How it detects:** Match unbound `eval`, `(0, eval)`, `window.eval` and `globalThis.eval`, including optional calls. Severity is low only for fixed text.

### Implementation

```ts
const evalUsage: Rule<JsContext> = {
  id: "js/eval",
  check({ evalCalls }) {
    return evalCalls.map(({ node, scope }) => {
      const argument = node.arguments[0];
      const fixed = !argument || isStatic(argument, scope);
      return {
        ruleId: this.id,
        offset: node.start!,
        title: fixed ? "eval() on fixed text" : "Potentially unsafe eval()",
        severity: fixed ? "low" : "high",
        description: fixed
          ? "The text passed to eval() appears to be fixed, so outside input is unlikely to reach it. eval() still makes code harder to read and debug."
          : "eval() runs a string as JavaScript. This is dangerous if any part of the string can come from a user or another untrusted source; this check cannot tell where the value comes from.",
        recommendation:
          "Can you write the logic directly? Use JSON.parse for data, or an object that maps allowed names to functions.",
      };
    });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
suite("javascript", "js/eval", [
  ["flags eval and window.eval", "eval(input);\nwindow.eval(input);", [1, 2]],
  ["ignores comments, strings, methods and shadowing", "// eval(x)\nconst s = 'eval(x)';\nobj.eval(s);\nfunction f(eval) { eval(1); }", []],
]);
```

### Audit regression cases

```ts
["js/eval", "optional call", "eval?.(x);\nwindow?.eval(x);", [1, 2]],
```

### Comments, strings and formatting

```ts
["js/eval", "comments, strings, templates and regex", "// eval(x)\n/* eval(x) */\nconst s = 'eval(x)' + `eval(x)` + /eval(x)/;\nuse(s);", []],
["js/eval", "lines after a multi-line comment and template", "/*\n\n*/\nconst a = `\n\n`;\neval(a + x);", [7]],
```

### Known false negatives (pinned by tests)

```ts
["js/eval", "indirect forms", "self.eval(x);\neval.call(null, x);\nconst e = eval;\ne(x);\nnew Function(x);", []],
```

### Limitations

- Misses aliases, `eval.call`, `self.eval`, `new Function` and string timers.
- Does not trace where the argument comes from.

## 8. `js/inner-html`

**How it detects:** Find any assignment operator targeting `.innerHTML` or `['innerHTML']`. Skip values made only of literals, constants and `DOMPurify.sanitize(...)`.

### Implementation

```ts
function isSanitized(node: t.Node): boolean {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "Identifier" &&
    node.callee.object.name === "DOMPurify" &&
    propertyName(node.callee) === "sanitize"
  );
}

const innerHtml: Rule<JsContext> = {
  id: "js/inner-html",
  check({ assignments }) {
    return assignments.flatMap(({ node, scope }): RuleMatch[] => {
      const { left, right } = node;
      if (left.type !== "MemberExpression" || propertyName(left) !== "innerHTML") return [];
      if (isStatic(right, scope, isSanitized)) return [];
      return [
        {
          ruleId: this.id,
          // The line naming innerHTML, even when the chain spans several lines.
          offset: left.property.start!,
          title: "Potentially unsafe innerHTML assignment",
          severity: "medium",
          description:
            "innerHTML parses the value as HTML. If it contains user-controlled text that is not escaped or sanitized, this can allow cross-site scripting (XSS). It is safe only if the value is trusted.",
          recommendation:
            "Where does this value come from? Use textContent for plain text, or sanitize HTML with a library such as DOMPurify.",
        },
      ];
    });
  },
};
```

### Positive and negative tests

Each case is `[name, code, expected lines]`; an empty list is a negative case.

```ts
suite("javascript", "js/inner-html", [
  ["flags dynamic assignment and +=", "el.innerHTML = input;\nel['innerHTML'] += `<b>${name}</b>`;", [1, 2]],
  ["ignores static text, constants and DOMPurify", "const H = '<p>hi</p>';\nel.innerHTML = '';\nel.innerHTML = H + '<br>';\nel.innerHTML = DOMPurify.sanitize(x);", []],
  ["ignores reads and textContent", "const a = el.innerHTML;\nel.textContent = a;", []],
]);
```

### Audit regression cases

```ts
["js/inner-html", "undefined and logical constants", "el.innerHTML = undefined;\nel.innerHTML = null || '';", []],
["js/inner-html", "sanitized value inside markup", "el.innerHTML = '<b>' + DOMPurify.sanitize(x) + '</b>';\nel.innerHTML = `<i>${DOMPurify.sanitize(x)}</i>`;", []],
["js/inner-html", "mixed sanitized and raw", "el.innerHTML = DOMPurify.sanitize(x) + y;", [1]],
["js/inner-html", "line of a multi-line chain", "document\n  .getElementById('a')\n  .innerHTML = x;", [3]],
```

### Comments, strings and formatting

```ts
["js/inner-html", "comments and strings", "// el.innerHTML = x\nconst s = 'el.innerHTML = x';\nuse(s);", []],
```

### Known false negatives (pinned by tests)

```ts
["js/inner-html", "other HTML sinks", "el.outerHTML = x;\nel.insertAdjacentHTML('beforeend', x);\nObject.assign(el, { innerHTML: x });\n[el.innerHTML] = x;", []],
```

### Known false positives (pinned by tests)

```ts
["js/inner-html", "number or escaped value", "el.innerHTML = items.length;\nel.innerHTML = escapeHtml(x);", [1, 2]],
```

### Limitations

- It cannot tell whether a value is user-controlled.
- Misses `outerHTML`, `insertAdjacentHTML`, `document.write`, `Object.assign`, destructuring targets and React `dangerouslySetInnerHTML`.
- Trusts anything called `DOMPurify.sanitize`, whatever its configuration; other sanitizers are reported.

## Shared code the rules depend on

### JavaScript parsing and helpers

```ts
import { parse } from "@babel/parser";
import traverseModule, { type Binding, type NodePath, type Scope } from "@babel/traverse";
import type * as t from "@babel/types";
import type { Rule, RuleMatch } from "../types";
import { ParseError } from "../utils";

// @babel/traverse is CommonJS; bundlers differ in how they expose its default export.
const traverse = ((traverseModule as unknown as { default?: typeof traverseModule }).default ??
  traverseModule) as typeof traverseModule;

/** Facts gathered in one pass over the syntax tree and shared by all rules. */
type Call = t.CallExpression | t.OptionalCallExpression;

export interface JsContext {
  bindings: Binding[];
  evalCalls: NodePath<Call>[];
  assignments: NodePath<t.AssignmentExpression>[];
  members: NodePath<t.MemberExpression>[];
}

export function parseJavaScript(code: string): JsContext {
  let ast: t.File;
  try {
    ast = parse(code, {
      sourceType: "unambiguous",
      allowReturnOutsideFunction: true,
      plugins: ["jsx"],
    });
  } catch (error) {
    if (error instanceof RangeError) throw error;
    const line = (error as { loc?: { line?: number } }).loc?.line;
    throw new ParseError(`JavaScript syntax error${line ? ` near line ${line}` : ""}.`);
  }

  const context: JsContext = { bindings: [], evalCalls: [], assignments: [], members: [] };
  const scopes = new Set<Scope>();
  traverse(ast, {
    enter(path) {
      if (!scopes.has(path.scope)) {
        scopes.add(path.scope);
        context.bindings.push(...Object.values(path.scope.bindings));
      }
    },
    "CallExpression|OptionalCallExpression"(path) {
      const call = path as NodePath<Call>;
      if (isGlobalEval(call)) context.evalCalls.push(call);
    },
    AssignmentExpression(path) {
      context.assignments.push(path);
    },
    MemberExpression(path) {
      context.members.push(path);
    },
  });
  return context;
}

function isGlobalEval(path: NodePath<Call>): boolean {
  let callee: t.Node = path.node.callee;
  if (callee.type === "SequenceExpression") callee = callee.expressions[callee.expressions.length - 1];
  if (callee.type === "Identifier") return callee.name === "eval" && !path.scope.getBinding("eval");
  return (
    (callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") &&
    callee.object.type === "Identifier" &&
    ["window", "globalThis"].includes(callee.object.name) &&
    !path.scope.getBinding(callee.object.name) &&
    propertyName(callee) === "eval"
  );
}

function propertyName(node: t.MemberExpression | t.OptionalMemberExpression): string | null {
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  return node.property.type === "StringLiteral" ? node.property.value : null;
}

/**
 * True when the expression can only produce text written in the source itself,
 * or text accepted by `trusted` (used for sanitizer calls).
 */
function isStatic(
  node: t.Node,
  scope: Scope,
  trusted: (node: t.Node) => boolean = () => false,
  depth = 0,
): boolean {
  if (trusted(node)) return true;
  if (depth > 10) return false;
  const next = (child: t.Node) => isStatic(child, scope, trusted, depth + 1);
  switch (node.type) {
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
    case "NullLiteral":
      return true;
    case "TemplateLiteral":
      return node.expressions.every(next);
    case "BinaryExpression":
      return node.operator === "+" && next(node.left) && next(node.right);
    case "ConditionalExpression":
      return next(node.consequent) && next(node.alternate);
    case "LogicalExpression":
      return next(node.left) && next(node.right);
    case "Identifier": {
      const binding = scope.getBinding(node.name);
      if (!binding && node.name === "undefined") return true;
      if (binding?.kind !== "const" || !binding.path.isVariableDeclarator()) return false;
      const init = binding.path.node.init;
      return !!init && isStatic(init, binding.scope, trusted, depth + 1);
    }
    default:
      return false;
  }
}
```

### Python parsing and helpers

```ts
import type { SyntaxNode } from "@lezer/common";
import { parser } from "@lezer/python";
import type { Rule, RuleMatch } from "../types";
import { lineAt, lineStarts, ParseError } from "../utils";

export interface PyContext {
  code: string;
  /** Every syntax node, in source order. */
  nodes: SyntaxNode[];
}

/** Lezer accepts some unterminated strings, so check each closing quote ourselves. */
function isClosed(literal: string): boolean {
  const opening = /^[a-zA-Z]{0,2}("""|'''|"|')/.exec(literal);
  if (!opening) return true;
  const quote = opening[1];
  if (literal.length < opening[0].length + quote.length || !literal.endsWith(quote)) return false;
  // An odd number of backslashes means the final quote is escaped.
  let slashes = 0;
  while (literal[literal.length - quote.length - 1 - slashes] === "\\") slashes++;
  return slashes % 2 === 0;
}

export function parsePython(code: string): PyContext {
  const nodes: SyntaxNode[] = [];
  const cursor = parser.parse(code).cursor();
  do {
    // Lezer recovers from errors; Python 2 `print x` is also rejected.
    const unclosed =
      (cursor.name === "String" || cursor.name === "FormatString") &&
      !isClosed(code.slice(cursor.from, cursor.to));
    // Lezer recovers from errors; Python 2 `print x` is also rejected.
    if (cursor.type.isError || cursor.name === "PrintStatement" || unclosed) {
      throw new ParseError(`Python syntax error near line ${lineAt(lineStarts(code), cursor.from)}.`);
    }
    nodes.push(cursor.node);
  } while (cursor.next());
  return { code, nodes };
}
```

## Engine

`lib/analyzer/engine.ts`

```ts
/** Rule-based static analysis. Source code is only parsed, never executed, stored or logged. */
import type { Finding, Language } from "../types";
import { javascriptRules, parseJavaScript } from "./rules/javascript";
import { parsePython, pythonRules } from "./rules/python";
import type { Rule, RuleMatch } from "./types";
import { dedupe, evidenceFor, lineAt, lineStarts, normalizeSource, ParseError } from "./utils";

const run = <C>(rules: Rule<C>[], context: C): RuleMatch[] =>
  rules.flatMap((rule) => rule.check(context));

const ANALYZERS: Record<Language, (code: string) => RuleMatch[]> = {
  python: (code) => run(pythonRules, parsePython(code)),
  javascript: (code) => run(javascriptRules, parseJavaScript(code)),
};

export function analyze(source: string, language: Language): Finding[] {
  const code = normalizeSource(source);
  let matches: RuleMatch[];
  try {
    matches = ANALYZERS[language](code);
  } catch (error) {
    if (error instanceof RangeError) throw new ParseError("The code is nested too deeply to analyze.");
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
```

## Utilities

`lib/analyzer/utils.ts`

```ts
import type { RuleMatch } from "./types";

const MAX_EVIDENCE = 160;

/** The source could not be parsed, so no trustworthy analysis is possible. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseError";
  }
}

export function normalizeSource(code: string): string {
  return code.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

export function lineStarts(code: string): number[] {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") starts.push(i + 1);
  return starts;
}

/** 1-based line containing `offset`. */
export function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

export function evidenceFor(line: string, secrets: string[]): string {
  let text = line;
  for (const secret of secrets) text = text.split(secret).join("********");
  text = text.trim();
  return text.length > MAX_EVIDENCE ? `${text.slice(0, MAX_EVIDENCE - 1)}…` : text;
}

const RANK = { low: 0, medium: 1, high: 2, critical: 3 };

/** One finding per rule, line and subject; the most severe one wins. */
export function dedupe<T extends RuleMatch & { line: number }>(matches: T[]): T[] {
  const seen = new Map<string, T>();
  for (const match of matches) {
    const key = JSON.stringify([match.ruleId, match.line, match.subject ?? ""]);
    const kept = seen.get(key);
    if (!kept || RANK[match.severity] > RANK[kept.severity]) seen.set(key, match);
  }
  return [...seen.values()];
}
```

## TypeScript support

TypeScript (`"language": "typescript"`) was added after the audit above. The JavaScript and Python rule tests were not changed, and all of them still pass.

### How it works

- `lib/analyzer/rules/typescript.ts` calls the shared `buildContext` from `javascript.ts` with Babel's `typescript` plugin. No dependency was added: `@babel/parser` and `@babel/traverse` already ship the plugin.
- Plain TypeScript is tried first, because JSX conflicts with `<T>value` casts and `<T,>() => x`. If that fails, a second attempt enables JSX. If both fail, the error with the higher line number is reported, so a real mistake late in a TSX-style file is not blamed on its first JSX tag.
- The same three rules run through the same scope analysis as JavaScript, registered as `ts/unused-variable`, `ts/eval` and `ts/inner-html`. `js/possible-null-access` is deliberately not enabled for TypeScript, since only three checks were requested.
- No TypeScript type information is used. Nothing is type-aware.

### Changes to shared JavaScript code

These are visible to JavaScript users only where TypeScript syntax appears, so JavaScript results did not change:

- `unwrapTs` strips `as`, `satisfies`, `!`, `<T>x`, and parentheses before `isStatic`, the `eval` callee check, and the `innerHTML` target check. Without it, `(eval as any)(x)` and `(el.innerHTML as any) = x` were invisible.
- Declarations inside `declare namespace` or `declare global` are skipped as ambient. A test found these were being reported as unused.

### Rules

| Rule | Detects | Reduces false positives by |
|---|---|---|
| `ts/unused-variable` (low) | `var`/`let`/`const` bindings with no read | Using Babel's scope bindings, so shadowed names and nested scopes are separate; skipping imports, parameters, exports, `declare`, ambient blocks, `_` names, rest siblings, for-in/of, and function scopes that call `eval`; counting `typeof x` in a type as a use |
| `ts/eval` (high; low if fixed text) | Unbound `eval(...)`, `(0, eval)(...)`, `window.eval`, `globalThis.eval`, also through casts | Matching call nodes only (comments and strings are not code); ignoring methods, properties and shadowed `eval` |
| `ts/inner-html` (medium) | Assignments to `innerHTML` or `['innerHTML']` with a value that is not fixed text | Matching assignment nodes only; ignoring reads, literals, constants made of literals, and `DOMPurify.sanitize(...)` |

The wording says `innerHTML` and `eval` are risky *if* the value is untrusted. The analyzer cannot know where a value comes from, so it never says a finding is exploitable.

### Tests

`tests/typescript.test.ts` covers, for every rule, positive cases, negative cases, comments and strings containing the keyword, and line numbers (including multi-line calls and chains). It also covers a range of TypeScript syntax, CRLF and BOM input, malformed input (all must raise `ParseError` with a fixed message that does not echo the source), that submitted code is not executed, and the pinned limitations below. `tests/api.test.ts` gained tests for accepting `typescript`, rejecting other languages (including `ts`, `tsx` and `TypeScript`), response-shape compatibility for all three languages, 422 on malformed TypeScript, and the existing size limits.

### Known false negatives (pinned by tests)

- `new Function(x)`, string timers, `outerHTML`, `insertAdjacentHTML`, `document.write`.
- `innerHTML` written through a computed key held in a variable.
- A variable that is only read inside dead code, or only read by itself, counts as used.
- Aliased `eval` (`const e = eval; e(x)`) is not followed.

### Known false positives (pinned by tests)

- `innerHTML` set from a value that is actually trusted or already escaped by a custom function (only `DOMPurify.sanitize` is recognized).
- A top-level `const` that another file reads.
- A flagged `eval` or `innerHTML` is only a prompt to check where the value comes from.

### Limitations

- Syntax-only: no compiler, no types, no imports resolved, no data flow.
- Decorators, `.d.ts` files and experimental syntax were not specifically tested.
- Monaco shows its own TypeScript diagnostics in the editor; these are separate from BugBounty findings.
- Java is not supported.
