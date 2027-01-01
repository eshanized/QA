import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Finding, ReviewEngineInput, ReviewEngineOutput } from "../lib/ai/types.js";

// Mock dependencies
vi.mock("../lib/ai/client.js", () => ({
  callGeminiFind: vi.fn(),
  callGeminiVerify: vi.fn(),
}));

vi.mock("../lib/ai/prompt.js", () => ({
  buildFindPrompt: vi.fn().mockReturnValue("mock-find-prompt"),
  verifyFindings: vi.fn().mockImplementation(
    (findings: Finding[]) => Promise.resolve(findings)
  ),
}));

vi.mock("../lib/github/auth.js", () => ({
  createInstallationClient: vi.fn().mockResolvedValue({
    rest: {
      repos: {
        getContent: vi.fn().mockResolvedValue({
          data: { content: Buffer.from("test code").toString("base64") },
        }),
      },
    },
  }),
}));

vi.mock("../lib/ai/validate.js", () => ({
  extractValidLines: vi.fn().mockReturnValue({ "src/main.ts": [10, 11, 12] }),
  validateFinding: vi.fn().mockReturnValue({ valid: true }),
}));

import { runAIReview } from "../lib/ai/review.js";
import { callGeminiFind, callGeminiVerify } from "../lib/ai/client.js";
import { verifyFindings } from "../lib/ai/prompt.js";
import { extractValidLines, validateFinding } from "../lib/ai/validate.js";

function makeInput(overrides: Partial<ReviewEngineInput> = {}): ReviewEngineInput {
  return {
    installationId: 1,
    owner: "test",
    repo: "repo",
    prNumber: 1,
    headSha: "abc123",
    filteredDiff: "diff --git a/src/main.ts b/src/main.ts\n+const x = 1;",
    parsedFiles: [
      {
        from: "src/main.ts",
        to: "src/main.ts",
        chunks: [
          {
            content: "",
            changes: [],
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 1,
          },
        ],
        additions: 1,
        deletions: 0,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ],
    ...overrides,
  };
}

const mockFinding: Finding = {
  file: "src/main.ts",
  line: 11,
  severity: "P1",
  comment: "Missing null check",
  quote: "const x = 1;",
  confidence: 0.9,
};

describe("runAIReview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(callGeminiFind).mockResolvedValue({
      findings: [mockFinding],
      summary: "Found 1 issue",
      verdict: "REQUEST_CHANGES",
    });
    vi.mocked(verifyFindings).mockResolvedValue([mockFinding]);
    vi.mocked(validateFinding).mockReturnValue({ valid: true });
  });

  it("returns APPROVE for empty diff", async () => {
    const result = await runAIReview(makeInput({ filteredDiff: "" }));
    expect(result.verdict).toBe("APPROVE");
    expect(result.findings).toEqual([]);
    expect(result.summary).toBe("No changes to review");
  });

  it("returns APPROVE when Gemini finds no issues", async () => {
    vi.mocked(callGeminiFind).mockResolvedValue({
      findings: [],
      summary: "No issues found",
      verdict: "APPROVE",
    });

    const result = await runAIReview(makeInput());
    expect(result.verdict).toBe("APPROVE");
    expect(result.findings).toEqual([]);
  });

  it("returns REQUEST_CHANGES when valid findings exist", async () => {
    const result = await runAIReview(makeInput());
    expect(result.verdict).toBe("REQUEST_CHANGES");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe("P1");
  });

  it("filters out invalid findings via validateFinding", async () => {
    vi.mocked(validateFinding).mockReturnValue({
      valid: false,
      reason: "Quote mismatch",
    });

    const result = await runAIReview(makeInput());
    expect(result.verdict).toBe("APPROVE");
    expect(result.findings).toEqual([]);
  });

  it("calls verifyFindings with source code", async () => {
    await runAIReview(makeInput());
    expect(verifyFindings).toHaveBeenCalledWith(
      [mockFinding],
      expect.any(Map)
    );
  });

  it("extracts valid lines from parsed files", async () => {
    await runAIReview(makeInput());
    expect(extractValidLines).toHaveBeenCalled();
  });

  it("handles whitespace-only diff as empty", async () => {
    const result = await runAIReview(makeInput({ filteredDiff: "   \n  " }));
    expect(result.verdict).toBe("APPROVE");
    expect(result.summary).toBe("No changes to review");
  });

  it("reviews multiple files in parallel with line-numbered diffs and merges preflight findings", async () => {
    const fakeToken = "ghp_" + "Z".repeat(38);
    vi.mocked(extractValidLines).mockReturnValue({
      "src/auth.ts": [1, 2],
      "src/utils.ts": [1, 2],
    });
    vi.mocked(callGeminiFind).mockResolvedValue({
      findings: [],
      summary: "No issues found",
      verdict: "APPROVE",
    });

    const result = await runAIReview(
      makeInput({
        parsedFiles: [
          {
            from: "src/utils.ts",
            to: "src/utils.ts",
            chunks: [
              {
                content: "@@ -1,1 +1,2 @@",
                changes: [
                  {
                    type: "add",
                    add: true,
                    newLine: 1,
                    position: 1,
                    content: "+export const ok = true;",
                  },
                ],
                oldStart: 1,
                oldLines: 1,
                newStart: 1,
                newLines: 2,
              },
            ],
            additions: 1,
            deletions: 0,
            isBinary: false,
            isNewFile: false,
            isDeletedFile: false,
          },
          {
            from: "src/auth.ts",
            to: "src/auth.ts",
            chunks: [
              {
                content: "@@ -1,1 +1,2 @@",
                changes: [
                  {
                    type: "add",
                    add: true,
                    newLine: 2,
                    position: 1,
                    content: `+const tok = "${fakeToken}";`,
                  },
                ],
                oldStart: 1,
                oldLines: 1,
                newStart: 1,
                newLines: 2,
              },
            ],
            additions: 1,
            deletions: 0,
            isBinary: false,
            isNewFile: false,
            isDeletedFile: false,
          },
        ],
      })
    );

    expect(callGeminiFind).toHaveBeenCalledTimes(2);
    // First call should receive the higher-risk file (src/auth.ts) with line numbers
    expect(vi.mocked(callGeminiFind).mock.calls[0][1]).toContain("L2: +const tok =");
    // Deterministic preflight finding surfaces with secret redacted and bypasses Pass 2
    expect(verifyFindings).not.toHaveBeenCalled();
    expect(result.verdict).toBe("REQUEST_CHANGES");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe("P0");
    expect(result.findings[0].quote).toContain("[REDACTED]");
    expect(result.findings[0].quote).not.toContain(fakeToken);
  });
});
