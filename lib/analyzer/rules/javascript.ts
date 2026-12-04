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

// ---------------------------------------------------------------- unused variables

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

// ---------------------------------------------------------------- null / undefined access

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

// ---------------------------------------------------------------- eval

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

// ---------------------------------------------------------------- innerHTML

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

export const javascriptRules: Rule<JsContext>[] = [unusedVariable, nullAccess, evalUsage, innerHtml];
