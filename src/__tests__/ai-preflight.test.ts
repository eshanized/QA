import { describe, it, expect } from "vitest";
import { runPreflightChecks } from "../lib/ai/preflight.js";
import type { ParsedFile } from "../lib/diff/types.js";

function makeFile(
  path: string,
  changes: Array<{ type: "add" | "del" | "normal"; newLine?: number; content: string }>,
  overrides: Partial<ParsedFile> = {}
): ParsedFile {
  return {
    from: path,
    to: path,
    chunks: [
      {
        content: "@@ -1,1 +1,10 @@",
        changes: changes.map((c, idx) => ({
          type: c.type,
          add: c.type === "add",
          del: c.type === "del",
          newLine: c.newLine,
          position: idx + 1,
          content: c.content,
        })),
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 10,
      },
    ],
    additions: changes.filter((c) => c.type === "add").length,
    deletions: changes.filter((c) => c.type === "del").length,
    isBinary: false,
    isNewFile: false,
    isDeletedFile: false,
    ...overrides,
  };
}

describe("runPreflightChecks", () => {
  it("detects and redacts hardcoded API tokens without echoing the secret", () => {
    const fakeToken = "ghp_" + "A".repeat(38);
    const fakeNvidia = "nvapi-" + "B".repeat(28);
    const findings = runPreflightChecks([
      makeFile("src/config.ts", [
        { type: "add", newLine: 3, content: `+const gh = "${fakeToken}";` },
        { type: "add", newLine: 4, content: `+const nv = "${fakeNvidia}";` },
      ]),
    ]);

    expect(findings).toHaveLength(2);
    expect(findings[0].severity).toBe("P0");
    expect(findings[0].quote).toContain("[REDACTED]");
    expect(findings[0].quote).not.toContain(fakeToken);
    expect(findings[0].comment).not.toContain(fakeToken);
    expect(findings[1].severity).toBe("P0");
    expect(findings[1].quote).toContain("[REDACTED]");
    expect(findings[1].quote).not.toContain(fakeNvidia);
  });

  it("detects Trojan-Source bidi control characters", () => {
    const bidiChar = String.fromCharCode(0x202e);
    const findings = runPreflightChecks([
      makeFile("src/auth.ts", [
        { type: "add", newLine: 5, content: `+const role = "user${bidiChar}";` },
      ]),
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("P1");
    expect(findings[0].comment).toContain("bidirectional");
    expect(findings[0].quote).toContain("\\u[BIDI]");
  });

  it("detects GitHub Actions script injection in run blocks", () => {
    const findings = runPreflightChecks([
      makeFile(".github/workflows/pr.yml", [
        { type: "normal", newLine: 1, content: "      - name: Echo title" },
        { type: "normal", newLine: 2, content: "        run: |" },
        {
          type: "add",
          newLine: 3,
          content: '+          echo "${{ github.event.pull_request.title }}"',
        },
      ]),
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("P1");
    expect(findings[0].comment).toContain("script injection");
  });

  it("detects bare SQL template interpolation and unsafe dynamic sinks", () => {
    const findings = runPreflightChecks([
      makeFile("src/db.ts", [
        {
          type: "add",
          newLine: 2,
          content: "+const q = `SELECT * FROM users WHERE id = ${id}`;",
        },
        {
          type: "add",
          newLine: 3,
          content: "+return eval(userExpr);",
        },
        {
          type: "add",
          newLine: 4,
          content: "+// eval(commentedOut)",
        },
      ]),
    ]);

    expect(findings).toHaveLength(2);
    expect(findings[0].severity).toBe("P1");
    expect(findings[0].comment).toContain("SQL injection");
    expect(findings[1].severity).toBe("P2");
    expect(findings[1].comment).toContain("eval()");
  });

  it("skips deleted files and skips secret/pattern rules on test files", () => {
    const fakeToken = "sk-" + "C".repeat(32);
    const findings = runPreflightChecks([
      makeFile(
        "src/deleted.ts",
        [{ type: "add", newLine: 1, content: "+eval(x)" }],
        { isDeletedFile: true, to: "/dev/null" }
      ),
      makeFile("src/__tests__/sample.test.ts", [
        { type: "add", newLine: 2, content: `+const t = "${fakeToken}";` },
        { type: "add", newLine: 3, content: "+eval('1+1');" },
      ]),
    ]);

    expect(findings).toEqual([]);
  });
});
