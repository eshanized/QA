import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Finding, ReviewEngineInput } from "../lib/ai/types.js";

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
        getContent: vi.fn(),
      },
    },
  }),
}));

vi.mock("../lib/ai/validate.js", () => ({
  extractValidLines: vi.fn().mockReturnValue({ "src/main.ts": [10, 11, 12] }),
  validateFinding: vi.fn().mockReturnValue({ valid: true }),
}));

import { runAIReview, fetchSourceCodeForFiles } from "../lib/ai/review.js";
import { callGeminiFind } from "../lib/ai/client.js";
import { verifyFindings } from "../lib/ai/prompt.js";
import { validateFinding } from "../lib/ai/validate.js";
import { createInstallationClient } from "../lib/github/auth.js";
import {
  GeminiTimeoutError,
  GeminiValidationError,
} from "../lib/ai/types.js";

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

describe("runAIReview edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns APPROVE for empty diff", async () => {
    const result = await runAIReview(makeInput({ filteredDiff: "" }));
    expect(result.verdict).toBe("APPROVE");
    expect(result.summary).toBe("No changes to review");
    expect(result.findings).toEqual([]);
  });

  it("returns APPROVE for whitespace-only diff", async () => {
    const result = await runAIReview(makeInput({ filteredDiff: "   \n  " }));
    expect(result.verdict).toBe("APPROVE");
    expect(result.summary).toBe("No changes to review");
  });

  it("returns APPROVE when all findings are filtered out", async () => {
    vi.mocked(callGeminiFind).mockResolvedValue({
      findings: [
        {
          file: "src/main.ts",
          line: 11,
          severity: "P3",
          comment: "Low priority",
          quote: "const x = 1;",
          confidence: 0.5,
        },
      ],
      summary: "Found low priority issues",
      verdict: "REQUEST_CHANGES",
    });
    vi.mocked(validateFinding).mockReturnValue({
      valid: false,
      reason: "Confidence below threshold",
    });

    const result = await runAIReview(makeInput());
    expect(result.verdict).toBe("APPROVE");
    expect(result.findings).toEqual([]);
    expect(result.summary).toBe("No high-confidence issues found");
  });

  it("propagates GeminiTimeoutError", async () => {
    vi.mocked(callGeminiFind).mockRejectedValue(new GeminiTimeoutError());

    await expect(runAIReview(makeInput())).rejects.toThrow(GeminiTimeoutError);
  });

  it("propagates GeminiValidationError", async () => {
    vi.mocked(callGeminiFind).mockRejectedValue(
      new GeminiValidationError("malformed")
    );

    await expect(runAIReview(makeInput())).rejects.toThrow(
      GeminiValidationError
    );
  });

  it("handles source fetch 404 gracefully", async () => {
    const octokit = {
      rest: {
        repos: {
          getContent: vi.fn().mockRejectedValue({ status: 404 }),
        },
      },
    };
    vi.mocked(createInstallationClient).mockResolvedValue(octokit as any);

    vi.mocked(callGeminiFind).mockResolvedValue({
      findings: [
        {
          file: "src/main.ts",
          line: 11,
          severity: "P1",
          comment: "Bug",
          quote: "const x = 1;",
          confidence: 0.9,
        },
      ],
      summary: "Found 1 issue",
      verdict: "REQUEST_CHANGES",
    });

    const result = await runAIReview(makeInput());
    // Should still process — verification skipped for 404 files
    expect(result).toBeDefined();
  });

  it("handles source fetch rate limit (403) gracefully", async () => {
    const octokit = {
      rest: {
        repos: {
          getContent: vi.fn().mockRejectedValue({ status: 403 }),
        },
      },
    };
    vi.mocked(createInstallationClient).mockResolvedValue(octokit as any);

    vi.mocked(callGeminiFind).mockResolvedValue({
      findings: [
        {
          file: "src/main.ts",
          line: 11,
          severity: "P1",
          comment: "Bug",
          quote: "const x = 1;",
          confidence: 0.9,
        },
      ],
      summary: "Found 1 issue",
      verdict: "REQUEST_CHANGES",
    });

    const result = await runAIReview(makeInput());
    expect(result).toBeDefined();
  });
});

describe("fetchSourceCodeForFiles edge cases", () => {
  it("returns empty string for 404 errors", async () => {
    const octokit = {
      rest: {
        repos: {
          getContent: vi.fn().mockRejectedValue({ status: 404 }),
        },
      },
    };

    const result = await fetchSourceCodeForFiles(
      octokit as any,
      "owner",
      "repo",
      "sha",
      ["missing.ts"]
    );

    expect(result.get("missing.ts")).toBe("");
  });

  it("returns empty string for 403 rate limit errors", async () => {
    const octokit = {
      rest: {
        repos: {
          getContent: vi.fn().mockRejectedValue({ status: 403 }),
        },
      },
    };

    const result = await fetchSourceCodeForFiles(
      octokit as any,
      "owner",
      "repo",
      "sha",
      ["blocked.ts"]
    );

    expect(result.get("blocked.ts")).toBe("");
  });

  it("returns decoded content for successful fetches", async () => {
    const content = Buffer.from("const x = 1;").toString("base64");
    const octokit = {
      rest: {
        repos: {
          getContent: vi.fn().mockResolvedValue({
            data: { content },
          }),
        },
      },
    };

    const result = await fetchSourceCodeForFiles(
      octokit as any,
      "owner",
      "repo",
      "sha",
      ["main.ts"]
    );

    expect(result.get("main.ts")).toBe("const x = 1;");
  });
});
