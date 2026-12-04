/**
 * TypeScript support. Parsing uses the same Babel parser as JavaScript with its `typescript`
 * syntax plugin, so type annotations, interfaces, generics and enums are accepted and ignored.
 * This is syntax-only analysis: no type information is used. The three rules are the shared
 * unused-variable, eval and innerHTML checks, re-labelled with `ts/` rule IDs.
 */
import type { Rule } from "../types";
import {
  buildContext,
  evalUsage,
  innerHtml,
  unusedVariable,
  type JsContext,
} from "./javascript";

export type TsContext = JsContext;

/**
 * Plain `.ts` syntax first. `<T>value` casts and `<T,>() => x` generics conflict with JSX, so JSX
 * is only enabled as a fallback for TSX-style input.
 */
export function parseTypeScript(code: string): TsContext {
  try {
    return buildContext(code, ["typescript"], "TypeScript");
  } catch (first) {
    if (!(first instanceof Error) || first.name !== "ParseError") throw first;
    try {
      return buildContext(code, ["typescript", "jsx"], "TypeScript");
    } catch (second) {
      if (!(second instanceof Error) || second.name !== "ParseError") throw second;
      // Report the attempt that got further into the file.
      const line = (e: Error) => Number(/line (\d+)/.exec(e.message)?.[1] ?? 0);
      throw line(second) > line(first) ? second : first;
    }
  }
}

export const typescriptRules: Rule<TsContext>[] = [
  { ...unusedVariable, id: "ts/unused-variable" },
  { ...evalUsage, id: "ts/eval" },
  { ...innerHtml, id: "ts/inner-html" },
];
