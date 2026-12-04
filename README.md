# BugBounty

```bash
npm install
npm run dev        # http://localhost:3000
npm test
npm run typecheck
npm run build
```

## Demo mode vs. real analysis
`.env.local` must contain `NEXT_PUBLIC_USE_MOCK=false` (copy `.env.example`). Without it the UI shows demo findings.
The value is fixed at build time, so restart `npm run dev` or rebuild after changing it.
On Vercel, add the same variable under Project Settings > Environment Variables, then redeploy (`.env.local` is not committed).

## Architecture
- `app/page.tsx` holds UI state; `components/` display it; `lib/api.ts` is the only caller of the API.
- `app/api/analyze/route.ts` validates the request and returns JSON.
- `lib/analyzer/engine.ts` picks the language, runs the rules, adds line and evidence, masks secrets, deduplicates.
- `lib/analyzer/rules/` holds one object per rule. To add one, write a `Rule` and add it to the exported array.
- Parsers: `@babel/parser` + `@babel/traverse` (JavaScript, JSX) and `@lezer/python`. Both are pure JavaScript.

## API
`POST /api/analyze` with `{ "code": "...", "language": "python" | "javascript" }` returns `{ "findings": [] }`.
Errors return `{ "error": "..." }`: 400 invalid input, 413 over 20,000 characters, 422 code cannot be parsed, 500 unexpected.

## Rules
| Rule | Reports | Stays silent for |
|---|---|---|
| `py/unused-variable` (low) | Function locals assigned but never read | Module and class names, tuple unpacking, `_` names, global/nonlocal, functions using `locals`, `vars`, `eval`, `exec` |
| `py/eval` (high; low if fixed text) | Built-in `eval()` | Methods like `model.eval()`, `literal_eval`, a user-defined `eval` |
| `py/hardcoded-credential` (high) | Secret-like name given a literal string; value is masked | Placeholders, env lookups, f-strings, URLs, paths, text with spaces |
| `py/subprocess-shell` (high; low if fixed text) | `subprocess` run/call/check_call/check_output/Popen with `shell=True`, including aliases | `shell=False` or a non-literal `shell` value |
| `js/unused-variable` (low) | `var`/`let`/`const` never read | Parameters, imports, functions, exports, rest siblings, for-in/of, `_` names, scopes containing `eval` |
| `js/possible-null-access` (medium) | First use is an unguarded dereference of a null literal, `.find(fn)`, DOM lookup, `match`/`exec`, or local function returning these; also `.find(fn).x` | Earlier check or other use, `?.`, reassigned variables, use inside a nested function |
| `js/eval` (high; low if fixed text) | `eval`, `window.eval`, `globalThis.eval` | Methods and shadowed names |
| `js/inner-html` (medium) | `innerHTML =` or `+=` with a non-fixed value | Literals, constant text, `DOMPurify.sanitize(...)` |

## Limitations
See `AUDIT.md` for each rule's code, test cases and known false positives and negatives.
- Single snippet only: no cross-file analysis, type inference or data-flow tracking. It cannot tell whether input is really untrusted.
- Possible false positives: names used by other files or HTML; DOM elements that always exist; values checked by other means; numbers or trusted HTML written to `innerHTML`; dummy credentials.
- Possible misses: `new Function`, `setTimeout("...")`, `outerHTML`, `insertAdjacentHTML`; `getoutput`; null values from parameters, APIs or reassignment; Python `None` access; credentials in JavaScript (not checked at all); secrets under unusual names.
- TypeScript is not supported. The Python parser is not CPython and accepts some invalid code (for example, unexpected indentation).
- Only secrets found by the Python credential rule are masked in evidence.
- There is no rate limiting.
- Monaco loads its editor files from the jsDelivr CDN.
- Resolve/Dismiss state is in memory only.
