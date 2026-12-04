/**
 * DEMO DATA ONLY. Nothing here analyzes code: these are hand-written findings
 * that match the sample snippets. Delete the findings once the API is connected
 * (the samples can stay as editor starter code).
 */
import type { Finding, Language } from "./types";

export const SAMPLE_CODE: Record<Language, string> = {
  python: `import os

API_KEY = "demo-not-a-real-key"

def find_user(users, name):
    total = len(users)
    for user in users:
        if user["name"] == name:
            return user
    return None

def greet(users, name):
    user = find_user(users, name)
    print("Hello " + user["name"])

def run(expression):
    return eval(expression)
`,
  javascript: `const API_KEY = "demo-not-a-real-key";

function findUser(users, name) {
  const total = users.length;
  return users.find((user) => user.name === name);
}

function greet(users, name) {
  const user = findUser(users, name);
  console.log("Hello " + user.name);
}

function render(input) {
  document.getElementById("output").innerHTML = input;
}
`,
  typescript: `interface User {
  name: string;
}

function findUser(users: User[], name: string): User | undefined {
  const total: number = users.length;
  return users.find((user) => user.name === name);
}

function render(input: string): void {
  const output = document.getElementById("output");
  if (output) output.innerHTML = input;
}

function run(expression: string): unknown {
  return eval(expression);
}
`,
};

type Seed = Omit<Finding, "id" | "language" | "status">;

const SEEDS: Record<Language, Seed[]> = {
  python: [
    {
      ruleId: "demo/eval-usage",
      title: "eval() runs text as code",
      severity: "critical",
      line: 17,
      evidence: "return eval(expression)",
      description:
        "If any part of this text comes from a user, they may be able to run their own Python on your machine.",
      recommendation:
        "For literal values, use ast.literal_eval. Otherwise, map the allowed operations to functions explicitly.",
    },
    {
      ruleId: "demo/hardcoded-secret",
      title: "Possible hard-coded secret",
      severity: "high",
      line: 3,
      evidence: 'API_KEY = "demo-not-a-real-key"',
      description:
        "Secrets written in source code are visible to anyone who can read the repository, including its history.",
      recommendation: 'Load it from the environment, for example os.environ["API_KEY"].',
    },
    {
      ruleId: "demo/possible-none-access",
      title: "Value may be None when accessed",
      severity: "medium",
      line: 14,
      evidence: 'print("Hello " + user["name"])',
      description:
        "find_user returns None when nothing matches, and indexing None raises a TypeError.",
      recommendation: "What should happen for an unknown name? Check `if user is None` first.",
    },
    {
      ruleId: "demo/unused-variable",
      title: "Unused variable 'total'",
      severity: "low",
      line: 6,
      evidence: "total = len(users)",
      description:
        "The value is assigned but never read. This adds noise and can hint at unfinished logic.",
      recommendation: "Remove the line, or use the value if you meant to.",
    },
  ],
  javascript: [
    {
      ruleId: "demo/inner-html",
      title: "Unescaped input written to innerHTML",
      severity: "critical",
      line: 14,
      evidence: 'document.getElementById("output").innerHTML = input;',
      description:
        "If the input is user-controlled, it could inject markup that runs scripts in the visitor's browser (XSS).",
      recommendation: "Use textContent for plain text, or sanitize the HTML before inserting it.",
    },
    {
      ruleId: "demo/hardcoded-secret",
      title: "Possible hard-coded secret",
      severity: "high",
      line: 1,
      evidence: 'const API_KEY = "demo-not-a-real-key";',
      description:
        "Secrets in source code are visible to anyone with the repository, and in the browser if bundled.",
      recommendation: "Keep it on the server and read it from an environment variable.",
    },
    {
      ruleId: "demo/possible-undefined-access",
      title: "Value may be undefined when accessed",
      severity: "medium",
      line: 10,
      evidence: 'console.log("Hello " + user.name);',
      description:
        "Array.find returns undefined when nothing matches, and reading .name from it throws a TypeError.",
      recommendation: "What should happen for an unknown name? Guard with `if (!user) return;`.",
    },
    {
      ruleId: "demo/unused-variable",
      title: "Unused variable 'total'",
      severity: "low",
      line: 4,
      evidence: "const total = users.length;",
      description:
        "The value is assigned but never read. This adds noise and can hint at unfinished logic.",
      recommendation: "Remove the line, or use the value if you meant to.",
    },
  ],
  typescript: [
    {
      ruleId: "demo/eval-usage",
      title: "eval() runs text as code",
      severity: "high",
      line: 16,
      evidence: "return eval(expression);",
      description:
        "If any part of this text comes from a user, they may be able to run their own code (code injection).",
      recommendation: "Use JSON.parse for data, or map the allowed operations to functions explicitly.",
    },
    {
      ruleId: "demo/inner-html",
      title: "Possible unsafe innerHTML assignment",
      severity: "medium",
      line: 12,
      evidence: "if (output) output.innerHTML = input;",
      description:
        "If the input is user-controlled and not sanitized, it could inject markup that runs scripts (XSS).",
      recommendation: "Use textContent for plain text, or sanitize the HTML before inserting it.",
    },
    {
      ruleId: "demo/unused-variable",
      title: "Unused variable 'total'",
      severity: "low",
      line: 6,
      evidence: "const total: number = users.length;",
      description:
        "The value is assigned but never read. This adds noise and can hint at unfinished logic.",
      recommendation: "Remove the line, or use the value if you meant to.",
    },
  ],
};

export function getMockFindings(language: Language): Finding[] {
  return SEEDS[language].map((seed, index) => ({
    ...seed,
    id: `demo-${language}-${index}`,
    language,
    status: "open",
  }));
}
