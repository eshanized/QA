import { SEVERITY_EMOJI } from "./formatter.js";
import type { Finding } from "../ai/types.js";

/**
 * Builds a D-08 format Markdown summary table from findings.
 *
 * Format:
 *   | Severity | File | Line | Issue | Suggestion |
 *   |----------|------|------|-------|------------|
 *   | 🔴 P0 | auth.ts | 15 | Token not refreshed | Add try/catch |
 *
 * Returns empty string for empty findings array (D-10 fallback path).
 */
export function buildSummaryTable(findings: Finding[]): string {
  if (findings.length === 0) {
    return "";
  }

  const header =
    "| Severity | File | Line | Issue | Suggestion |\n|----------|------|------|-------|------------|";

  const rows = findings.map((f) => {
    const emoji = SEVERITY_EMOJI[f.severity];
    const suggestion = f.suggestion || "—";
    return `| ${emoji} ${f.severity} | ${f.file} | ${f.line} | ${f.comment} | ${suggestion} |`;
  });

  return [header, ...rows].join("\n");
}
