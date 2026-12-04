# BugBounty — Beginner-Friendly Code Review Assistant

**Find potential problems in your code. Understand why they matter. Learn how to fix them.**

BugBounty is a beginner-friendly, explainable code-review assistant that analyzes small code snippets and identifies potential programming and security issues.

Users can paste source code, select a programming language, and receive structured findings containing severity levels, titles, line numbers, explanations, and suggested fixes.

Rather than simply reporting problems, BugBounty aims to help beginners understand the reasoning behind each finding.

> **Disclaimer:** BugBounty provides static-analysis suggestions, not guaranteed proof of bugs or vulnerabilities. Findings may include false positives or miss certain issues. Submitted code is never executed.

---

## Screenshots

### 1. Application Interface


![BugBounty Home Interface](public/screenshots/Initial_interface.png)

### 2. Python Code Analysis

![Python Analysis](public/screenshots/analyzing_python_code.png)

### 3. JavaScript Code Analysis

![JavaScript Analysis](public/screenshots/analyzing_js_code.png)

### 4. TypeScript Code Analysis


![TypeScript Analysis](public/screenshots/analyzing_ts_code.png)

### 5. Finding Management

Users can resolve or dismiss individual findings.


### Finding Management — Resolve

![Finding Management for Resolve 1](public/screenshots/'clicking both fixes as resolved.png')

![Finding Management for Resolve 2](public/screenshots/'clicking both fixes as resolved1.png')

![Finding Management for reopen](public/screenshots/'reopening _after_clicking_resolved_on_first_fix.png')
![Finding Management for dismiss](public/screenshots/clicking_dismiss_on_reopened_one.png)

### 6. Error Handling

![Invalid Syntax Handling](public/screenshots/python_syntax_error.png)

### 7. Responsive Interface


![Mobile Interface](public/screenshots/narrow_window_interface.png)

---

## Features

- **Multi-language support:** Analyze Python, JavaScript, and TypeScript code.
- **Static code analysis:** Identify potential problems without executing submitted code.
- **Explainable findings:** Every finding includes a title, severity, explanation, and suggested fix or debugging question.
- **Line-level reporting:** Findings identify the relevant source-code line whenever possible.
- **Finding management:** Resolve or dismiss individual findings.
- **Input validation:** Handle empty submissions, malformed input, and oversized requests.
- **Responsive interface:** Use the application on desktop and smaller screens.
- **Beginner-friendly explanations:** Understand why a pattern may be problematic instead of receiving only a warning.

## Supported Analysis Rules

BugBounty currently implements different checks for each supported language.

| Language | Analysis Rule | Severity |
|---|---|---|
| Python | Unused variables | Low |
| Python | Dangerous `eval()` usage | Medium |
| Python | Potential hardcoded credentials | Medium |
| Python | `subprocess` with `shell=True` | Medium |
| JavaScript | Unused variables | Low |
| JavaScript | Possible null or undefined access | Medium |
| JavaScript | Dangerous `eval()` usage | Medium |
| JavaScript | Potentially unsafe `innerHTML` usage | Medium |
| TypeScript | Unused variables | Low |
| TypeScript | Dangerous `eval()` usage | Medium |
| TypeScript | Potentially unsafe `innerHTML` usage | Medium |

*Severity levels are assigned by the analyzer and should not be interpreted as a definitive assessment of exploitability.*

---

## How It Works

BugBounty follows a static-analysis workflow:

1. The user selects a programming language.
2. The user enters or pastes a code snippet into the editor.
3. The frontend sends the code and language to the analysis API.
4. The backend parses the submitted source code.
5. Language-specific analysis rules inspect the parsed code.
6. The analyzer generates structured findings.
7. The frontend displays the findings with explanations and suggested fixes.
8. Users can resolve or dismiss individual findings.

**Important:** The analyzer parses and inspects source code. It does not execute user-submitted programs.

### Architecture

```text
                  USER
                    |
                    v
          +--------------------+
          |   Next.js Frontend |
          |                    |
          |  Monaco Editor     |
          |  Language Selector |
          +--------------------+
                    |
                    | POST /api/analyze
                    v
          +--------------------+
          |    API Endpoint    |
          |                    |
          |  Input Validation  |
          |  Request Handling  |
          +--------------------+
                    |
                    v
          +--------------------+
          |   Analyzer Engine  |
          +--------------------+
                    |
          +---------+----------+
          |         |          |
          v         v          v
       Python   JavaScript  TypeScript
       Rules      Rules       Rules
          |         |          |
          +---------+----------+
                    |
                    v
          +--------------------+
          |  Structured        |
          |  Findings          |
          +--------------------+
                    |
                    v
          +--------------------+
          |  Findings UI       |
          |                    |
          |  Resolve / Dismiss |
          +--------------------+
```

---

## Technology Stack

| Technology | Purpose |
|---|---|
| Next.js | Frontend and backend API |
| React | User interface |
| TypeScript | Application development |
| Tailwind CSS | Styling and responsive design |
| Monaco Editor | Code editing experience |
| Babel Parser | JavaScript and TypeScript parsing |
| Babel Traverse | AST traversal and analysis |
| Lezer Python | Python parsing |
| Vitest | Automated testing |
| Lucide React | Interface icons |
| Vercel | Deployment |

## Development Tools

- **AI-Assisted Development:** ChatGPT, Claude
- **Code Editor:** Emacs
- **Version Control:** Git and GitHub

### Static Analysis Approach

BugBounty uses language parsers and analysis rules to inspect source code.

- **Python:** Lezer Python parser.
- **JavaScript:** Babel parser and traversal.
- **TypeScript:** Babel parser with TypeScript support and JSX parsing fallback.

The analyzer works with parsed code structures rather than executing the submitted source.

---

## Getting Started

Follow these instructions to run BugBounty locally.

### Prerequisites

- Node.js
- npm
- Git

### 1. Clone the repository

```bash
git clone https://github.com/RubayetShakil/BugBounty.git
```

### 2. Navigate into the project

```bash
cd BugBounty
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure environment variables

If using the real analysis API rather than mock mode, create or update `.env.local`:

```env
NEXT_PUBLIC_USE_MOCK=false
```

### 5. Start the development server

```bash
npm run dev
```

Open the application:

```text
http://localhost:3000
```

---

## API Reference

BugBounty exposes an analysis endpoint:

```http
POST /api/analyze
```

### Request Body

```json
{
  "code": "const unused = 10;\nconsole.log('Hello');",
  "language": "javascript"
}
```

Supported language values:

```text
python
javascript
typescript
```

### Response

The API returns a JSON object containing the analysis findings.

```json
{
  "findings": [
    {
      "id": "example-finding-id",
      "ruleId": "js/unused-variable",
      "severity": "low",
      "title": "Unused variable 'unused'",
      "line": 1,
      "explanation": "The variable is declared but never read.",
      "suggestion": "Remove the variable if it is not needed."
    }
  ]
}
```

*The response above is an illustrative example of the finding structure.*

### Example Using cURL

```bash
curl -X POST http://localhost:3000/api/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "code": "const unused = 10;",
    "language": "javascript"
  }'
```

---

## Example Analysis

Consider the following JavaScript code:

```javascript
const unused = 10;
const user = null;

console.log(user.name);
```

BugBounty can identify two potential problems:

**1. Possible null or undefined access**

- Severity: Medium
- Rule: `js/possible-null-access`
- Explanation: The code accesses a property on a value that is null.
- Suggested fix: Check the value before accessing its properties.

**2. Unused variable**

- Severity: Low
- Rule: `js/unused-variable`
- Explanation: The variable is declared but never read.
- Suggested fix: Remove it if it is unnecessary.

The purpose is not only to detect suspicious code, but also to explain why developers should pay attention to it.

---

## Running Tests

BugBounty includes automated tests for its analysis rules, API validation, and other application behavior.

Run the test suite:

```bash
npm test
```

Run TypeScript type checking:

```bash
npm run typecheck
```

Create a production build:

```bash
npm run build
```

Check the Git diff for whitespace errors:

```bash
git diff --check
```

---

## Security and Limitations

BugBounty is designed with a few important safety principles:

- Submitted source code is never executed.
- The analyzer uses parsing and static-analysis techniques.
- API requests are validated and size-limited.
- Errors are handled without intentionally exposing submitted source code in error responses.
- Findings are suggestions rather than guaranteed vulnerabilities.

### Current Limitations

- Analysis coverage is limited to the implemented rules.
- Different languages currently support different sets of checks.
- Static analysis cannot reliably determine every runtime behavior.
- Some findings may be false positives.
- Some real bugs may not be detected.
- The MVP does not provide persistent user accounts or server-side finding history.

These limitations are intentional areas for future improvement.

---

## Future Improvements

Potential directions for future development include:

- Expand the number of static-analysis rules.
- Improve TypeScript null-safety analysis.
- Add more sophisticated scope and data-flow analysis.
- Improve detection of security-sensitive code patterns.
- Introduce configurable severity levels.
- Add local analysis history.
- Improve test coverage with real-world code samples.
- Explore optional AI-assisted explanations without making external AI services a requirement.

---

## Project Goals

BugBounty was developed as a beginner-friendly code-review tool with an emphasis on explainability, practical static analysis, and safe handling of untrusted source code.

The project aims to make code review more accessible to beginners while providing a foundation for more advanced program-analysis and security-analysis capabilities.

---

## License

<!-- TODO: Add a LICENSE file and specify your chosen license. -->

License information will be added here.

---

**Built with curiosity, code, and a passion for cybersecurity.**
