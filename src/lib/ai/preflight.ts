import type { ParsedFile } from "../diff/types.js";
import type { Finding } from "./types.js";

const MAX_PREFLIGHT_FINDINGS_PER_FILE = 10;

const TEST_OR_FIXTURE_PATH_RE =
  /(?:^|\/)(?:__tests__|tests?|fixtures?|mocks?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

const WORKFLOW_PATH_RE = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "GitHub token", regex: /\bgh[pousr]_[A-Za-z0-9_]{36,}\b/g },
  { label: "NVIDIA API key", regex: /\bnvapi-[A-Za-z0-9_-]{20,}\b/g },
  { label: "API secret key", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { label: "AWS access key ID", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    label: "private key header",
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
];

// Bidirectional / Trojan-Source control characters (CVE-2021-42574)
const BIDI_CONTROL_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/;

// Untrusted GitHub Actions context expressions vulnerable to script injection in `run:`
const UNTRUSTED_GHA_EXPR_RE =
  /\$\{\{\s*(?:github\.event\.(?:issue\.(?:title|body)|pull_request\.(?:title|body)|comment\.body|review\.body|commits\[[^\]]*\]\.(?:message|author\.name|author\.email)|head_commit\.message)|github\.head_ref)\b[^}]*\}\}/;

// Dangerous dynamic execution patterns
const EVAL_RE = /\beval\s*\(/;
const NEW_FUNCTION_RE = /\bnew\s+Function\s*\(/;
const DANGEROUS_HTML_RE = /\bdangerouslySetInnerHTML\b/;

// Bare SQL template-literal interpolation
const SQL_INTERPOLATION_RE =
  /`\s*(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{/i;

function isCommentOnlyLine(trimmed: string): boolean {
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("#")
  );
}

function redactSecrets(line: string): string {
  let redacted = line;
  for (const { regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    redacted = redacted.replace(regex, "[REDACTED]");
  }
  return redacted;
}

/**
 * Strip the single leading '+' sigil that diffparser preserves on added lines.
 */
function stripAddPrefix(content: string): string {
  return content.startsWith("+") ? content.slice(1) : content;
}

/**
 * Run fast, deterministic zero-LLM-token security & bug checks on added diff
 * lines before invoking the LLM.
 *
 * Secret matches are ALWAYS redacted in both `quote` and `comment` so the bot
 * never echoes leaked credentials back onto GitHub PR threads.
 */
export function runPreflightChecks(parsedFiles: ParsedFile[]): Finding[] {
  const findings: Finding[] = [];

  for (const file of parsedFiles) {
    if (file.isDeletedFile || file.to === "/dev/null") {
      continue;
    }

    const filePath = file.to && file.to !== "/dev/null" ? file.to : file.from;
    if (!filePath || filePath === "/dev/null") {
      continue;
    }

    const isTestFile = TEST_OR_FIXTURE_PATH_RE.test(filePath);
    const isWorkflowFile = WORKFLOW_PATH_RE.test(filePath);
    let fileFindingsCount = 0;

    for (const chunk of file.chunks) {
      let fallbackNewLine = chunk.newStart;
      let inWorkflowRunIndent: number | null = null;

      for (const change of chunk.changes) {
        if (fileFindingsCount >= MAX_PREFLIGHT_FINDINGS_PER_FILE) {
          break;
        }

        if (change.type === "del") {
          continue;
        }

        const lineNum = change.newLine ?? fallbackNewLine;
        fallbackNewLine = lineNum + 1;

        const rawLine =
          change.type === "add"
            ? stripAddPrefix(change.content)
            : change.content.startsWith(" ")
              ? change.content.slice(1)
              : change.content;
        const trimmed = rawLine.trim();

        // Track GitHub Actions `run:` block state across context and added lines
        if (isWorkflowFile) {
          const indent = rawLine.length - rawLine.trimStart().length;
          if (/^\s*(?:-\s*)?run\s*:/.test(rawLine)) {
            inWorkflowRunIndent = indent;
          } else if (
            inWorkflowRunIndent !== null &&
            trimmed.length > 0 &&
            indent <= inWorkflowRunIndent
          ) {
            inWorkflowRunIndent = null;
          }
        }

        // Only emit findings on newly added lines
        if (change.type !== "add") {
          continue;
        }

        // 1. Bidirectional / Trojan-Source control characters (always check)
        if (BIDI_CONTROL_RE.test(rawLine)) {
          findings.push({
            file: filePath,
            line: lineNum,
            severity: "P1",
            comment:
              "Hidden Unicode bidirectional control character detected (Trojan Source risk). Remove it or use an explicit escape sequence.",
            quote: rawLine
              .trim()
              .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, "\\u[BIDI]"),
            confidence: 0.99,
          });
          fileFindingsCount++;
          continue;
        }

        if (isTestFile) {
          continue;
        }

        // 2. Hardcoded secrets / tokens (never echo raw values)
        let matchedSecretLabel: string | null = null;
        for (const { label, regex } of SECRET_PATTERNS) {
          regex.lastIndex = 0;
          if (regex.test(rawLine)) {
            matchedSecretLabel = label;
            break;
          }
        }
        if (matchedSecretLabel) {
          findings.push({
            file: filePath,
            line: lineNum,
            severity: "P0",
            comment: `Possible hardcoded ${matchedSecretLabel} committed to source. Remove it from the repo, rotate the credential immediately, and load it from an environment variable or secret manager.`,
            quote: redactSecrets(trimmed),
            confidence: 0.98,
          });
          fileFindingsCount++;
          continue;
        }

        // Skip comment-only lines for code/injection pattern rules
        if (isCommentOnlyLine(trimmed)) {
          continue;
        }

        // 3. GitHub Actions untrusted expression injection in `run:`
        if (
          isWorkflowFile &&
          inWorkflowRunIndent !== null &&
          UNTRUSTED_GHA_EXPR_RE.test(rawLine)
        ) {
          findings.push({
            file: filePath,
            line: lineNum,
            severity: "P1",
            comment:
              "Potential GitHub Actions script injection: untrusted event context interpolated directly into a `run:` shell command. Bind it to an `env:` variable and reference it quoted (e.g. `\"$VAR\"`).",
            quote: trimmed,
            confidence: 0.95,
          });
          fileFindingsCount++;
          continue;
        }

        // 4. Bare SQL template-literal interpolation
        if (SQL_INTERPOLATION_RE.test(rawLine)) {
          findings.push({
            file: filePath,
            line: lineNum,
            severity: "P1",
            comment:
              "Possible SQL injection: query template literal interpolates a value directly into SQL. Use parameterized placeholders instead.",
            quote: trimmed,
            confidence: 0.9,
          });
          fileFindingsCount++;
          continue;
        }

        // 5. Dangerous dynamic code execution / raw HTML injection sinks
        if (
          EVAL_RE.test(rawLine) ||
          NEW_FUNCTION_RE.test(rawLine) ||
          DANGEROUS_HTML_RE.test(rawLine)
        ) {
          const sink = EVAL_RE.test(rawLine)
            ? "`eval()`"
            : NEW_FUNCTION_RE.test(rawLine)
              ? "`new Function()`"
              : "`dangerouslySetInnerHTML`";
          findings.push({
            file: filePath,
            line: lineNum,
            severity: "P2",
            comment: `Unsafe dynamic execution or HTML sink (${sink}) introduced. Verify input is strictly trusted/sanitized or replace with a safe alternative.`,
            quote: trimmed,
            confidence: 0.85,
          });
          fileFindingsCount++;
        }
      }
    }
  }

  return findings;
}
