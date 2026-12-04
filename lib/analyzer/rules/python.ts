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

// ---------------------------------------------------------------- tree helpers

function children(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name !== "Comment") result.push(child);
  }
  return result;
}

function descendants(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop()!;
    for (const child of children(current)) {
      result.push(child);
      stack.push(child);
    }
  }
  return result;
}

const text = (context: PyContext, node: SyntaxNode) => context.code.slice(node.from, node.to);

/** Contents of a plain string literal; null for f-strings and other expressions. */
function stringValue(context: PyContext, node: SyntaxNode): string | null {
  if (node.name !== "String") return null;
  const match = /^[rRbBuU]{0,2}("""|'''|"|')([\s\S]*)\1$/.exec(text(context, node));
  return match ? match[2] : null;
}

function unparenthesize(node: SyntaxNode): SyntaxNode {
  while (node.name === "ParenthesizedExpression") {
    const inner = children(node)[1];
    if (!inner) break;
    node = inner;
  }
  return node;
}

/** The called name, ignoring line breaks and spaces around dots. */
const calleeName = (context: PyContext, call: SyntaxNode) =>
  text(context, call.firstChild!).replace(/[\s\\]/g, "");

/** Positional and keyword arguments of a call. */
function callArguments(context: PyContext, call: SyntaxNode) {
  const list = call.getChild("ArgList");
  const groups: SyntaxNode[][] = [[]];
  for (const child of list ? children(list).slice(1, -1) : []) {
    if (child.name === ",") groups.push([]);
    else groups[groups.length - 1].push(child);
  }
  const positional: SyntaxNode[][] = [];
  const keywords = new Map<string, SyntaxNode>();
  for (const group of groups.filter((g) => g.length)) {
    if (group[1]?.name === "AssignOp" && group[2]) keywords.set(text(context, group[0]), group[2]);
    else positional.push(group);
  }
  return { positional, keywords };
}

/** True when the expression is built only from literals. */
function isLiteral(node: SyntaxNode): boolean {
  if (["String", "Number", "Boolean", "None"].includes(node.name)) return true;
  if (!["ArrayExpression", "TupleExpression", "BinaryExpression", "ContinuedString"].includes(node.name)) {
    return false;
  }
  return children(node)
    .filter((child) => !["[", "]", "(", ")", ",", "ArithOp"].includes(child.name))
    .every(isLiteral);
}

function isClassMember(statement: SyntaxNode): boolean {
  let parent = statement.parent;
  if (parent?.name === "DecoratedStatement") parent = parent.parent;
  return parent?.name === "Body" && parent.parent?.name === "ClassDefinition";
}

/** Has the code defined its own `name` (function, parameter, variable or import)? */
function isRedefined(context: PyContext, name: string): boolean {
  return context.nodes.some((node) => {
    if (node.name !== "VariableName" || text(context, node) !== name) return false;
    const parent = node.parent!;
    if (parent.name === "ImportStatement") return true;
    // A default value (`fn=eval`) reads the name rather than defining it.
    if (parent.name === "ParamList") return node.prevSibling?.name !== "AssignOp";
    // Methods and class attributes do not replace the built-in elsewhere.
    if (parent.name === "FunctionDefinition") return !isClassMember(parent);
    return (
      parent.name === "AssignStatement" &&
      node.nextSibling?.name === "AssignOp" &&
      !isClassMember(parent)
    );
  });
}

// ---------------------------------------------------------------- unused variables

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

// ---------------------------------------------------------------- eval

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

// ---------------------------------------------------------------- hardcoded credentials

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

// ---------------------------------------------------------------- subprocess shell=True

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

export const pythonRules: Rule<PyContext>[] = [unusedVariable, evalUsage, hardcodedCredential, subprocessShell];
