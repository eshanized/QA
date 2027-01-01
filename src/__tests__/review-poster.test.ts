import { describe, it, expect, vi, beforeEach } from "vitest";
import { formatCommentBody, buildSummaryBody, postReview } from "../lib/review/poster.js";
import { buildSummaryTable } from "../lib/review/summary.js";
import type { Finding, ReviewEngineOutput } from "../lib/ai/types.js";

// Mock @octokit/rest
const mockCreateReview = vi.fn();
const mockCreateComment = vi.fn();
const mockOctokit = {
  rest: {
    pulls: {
      createReview: mockCreateReview,
    },
    issues: {
      createComment: mockCreateComment,
    },
  },
};

describe("formatCommentBody", () => {
  it("formats P0 finding with critical badge and quoted source", () => {
    const finding: Finding = {
      file: "auth.ts",
      line: 15,
      severity: "P0",
      comment: "Token not refreshed",
      quote: "await token.refresh()",
      confidence: 0.95,
    };

    const body = formatCommentBody(finding);
    expect(body).toContain("**🔴 P0**");
    expect(body).toContain("> await token.refresh()");
    expect(body).toContain("Token not refreshed");
    expect(body).not.toContain("```suggestion");
  });

  it("formats P1 finding with suggestion block", () => {
    const finding: Finding = {
      file: "parser.ts",
      line: 42,
      severity: "P1",
      comment: "Off-by-one error",
      quote: "for (let i = 0; i <= arr.length; i++)",
      confidence: 0.9,
      suggestion: "for (let i = 0; i < arr.length; i++)",
    };

    const body = formatCommentBody(finding);
    expect(body).toContain("**🟠 P1**");
    expect(body).toContain("> for (let i = 0; i <= arr.length; i++)");
    expect(body).toContain("Off-by-one error");
    expect(body).toContain("```suggestion");
    expect(body).toContain("for (let i = 0; i < arr.length; i++)");
  });

  it("formats P2 finding with medium badge", () => {
    const finding: Finding = {
      file: "review.ts",
      line: 88,
      severity: "P2",
      comment: "Missing error handling",
      quote: "const result = await api.call()",
      confidence: 0.8,
    };

    const body = formatCommentBody(finding);
    expect(body).toContain("**🟡 P2**");
    expect(body).toContain("> const result = await api.call()");
  });

  it("formats P3 finding with low badge", () => {
    const finding: Finding = {
      file: "utils.ts",
      line: 10,
      severity: "P3",
      comment: "Potential performance issue",
      quote: "array.forEach(async (item) => await process(item))",
      confidence: 0.6,
    };

    const body = formatCommentBody(finding);
    expect(body).toContain("**⚪ P3**");
    expect(body).toContain("> array.forEach(async (item) => await process(item))");
  });
});

describe("buildSummaryBody", () => {
  it("returns approve message for zero findings", () => {
    const body = buildSummaryBody("APPROVE", []);
    expect(body).toBe("✅ **APPROVE** — No high-confidence issues found");
  });

  it("returns request changes with finding count and list", () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
      {
        file: "parser.ts",
        line: 42,
        severity: "P1",
        comment: "Off-by-one",
        quote: "for (let i = 0; i <= arr.length; i++)",
        confidence: 0.9,
      },
      {
        file: "review.ts",
        line: 88,
        severity: "P2",
        comment: "Missing error handling",
        quote: "const result = await api.call()",
        confidence: 0.8,
      },
    ];

    const body = buildSummaryBody("REQUEST_CHANGES", findings);
    expect(body).toContain("REQUEST CHANGES");
    expect(body).toContain("3 issue(s) found:");
    expect(body).toContain("🔴 P0 in auth.ts:15 — Token not refreshed");
    expect(body).toContain("🟠 P1 in parser.ts:42 — Off-by-one");
    expect(body).toContain("🟡 P2 in review.ts:88 — Missing error handling");
  });
});

describe("postReview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.QA_BOT_REVIEW_EVENT;
  });

  it("REV-02: posts non-blocking COMMENT review for clean PRs by default and APPROVE when QA_BOT_REVIEW_EVENT=AUTO", async () => {
    const output: ReviewEngineOutput = {
      findings: [],
      summary: "All good",
      verdict: "APPROVE",
      truncated: false,
    };

    mockCreateReview.mockResolvedValue({ status: 200 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    expect(mockCreateReview).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      pull_number: 1,
      commit_id: "abc123",
      event: "COMMENT",
      body: "✅ **APPROVE** — No high-confidence issues found",
      comments: [],
    });

    process.env.QA_BOT_REVIEW_EVENT = "AUTO";
    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);
    expect(mockCreateReview).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "APPROVE" })
    );
  });

  it("REV-01/REV-03: posts Cubic-style inline review comments with COMMENT event by default", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
      filesReviewed: 3,
    };

    mockCreateReview.mockResolvedValue({ status: 200 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    expect(mockCreateReview).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      pull_number: 1,
      commit_id: "abc123",
      event: "COMMENT",
      body: expect.stringContaining("**1 issue found** across 3 files"),
      comments: [
        {
          path: "auth.ts",
          line: 15,
          side: "RIGHT",
          body: expect.stringContaining("Prompt for AI agents"),
        },
      ],
    });
  });

  it("deduplicates already-posted findings using embedded fingerprints", async () => {
    const finding: Finding = {
      file: "auth.ts",
      line: 15,
      severity: "P1",
      comment: "Token not refreshed",
      quote: "await token.refresh()",
      confidence: 0.9,
    };
    const existingBody = formatCommentBody(finding);
    const dedupOctokit = {
      rest: {
        pulls: {
          listReviewComments: vi.fn().mockResolvedValue({
            data: [{ body: existingBody }],
          }),
          createReview: mockCreateReview,
        },
        issues: { createComment: mockCreateComment },
      },
    };

    await postReview(dedupOctokit as any, "owner", "repo", 1, "def456", {
      findings: [finding],
      summary: "Found 1",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    });

    expect(mockCreateReview).not.toHaveBeenCalled();
  });

  it("paginates listReviewComments past page 1 when deduplicating", async () => {
    const finding: Finding = {
      file: "auth.ts",
      line: 15,
      severity: "P1",
      comment: "Token not refreshed",
      quote: "await token.refresh()",
      confidence: 0.9,
    };
    const existingBody = formatCommentBody(finding);
    const listReviewComments = vi
      .fn()
      .mockResolvedValueOnce({
        data: Array.from({ length: 100 }, (_, i) => ({
          body: `unrelated comment ${i}`,
        })),
      })
      .mockResolvedValueOnce({
        data: [{ body: existingBody }],
      });

    const dedupOctokit = {
      rest: {
        pulls: {
          listReviewComments,
          createReview: mockCreateReview,
        },
        issues: { createComment: mockCreateComment },
      },
    };

    await postReview(dedupOctokit as any, "owner", "repo", 1, "def456", {
      findings: [finding],
      summary: "Found 1",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    });

    expect(listReviewComments).toHaveBeenCalledTimes(2);
    expect(listReviewComments).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ page: 1, per_page: 100 })
    );
    expect(listReviewComments).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ page: 2, per_page: 100 })
    );
    expect(mockCreateReview).not.toHaveBeenCalled();
  });

  it("filters out P3 findings before building comments", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Critical issue",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
      {
        file: "utils.ts",
        line: 10,
        severity: "P3",
        comment: "Minor issue",
        quote: "const x = 1",
        confidence: 0.5,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    mockCreateReview.mockResolvedValue({ status: 200 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    expect(mockCreateReview).toHaveBeenCalledWith(
      expect.objectContaining({
        comments: [
          {
            path: "auth.ts",
            line: 15,
            side: "RIGHT",
            body: expect.stringContaining("🔴 P0"),
          },
        ],
      })
    );
  });

  it("includes summary body from buildSummaryBody", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    mockCreateReview.mockResolvedValue({ status: 200 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    const call = mockCreateReview.mock.calls[0][0];
    expect(call.body).toContain("**1 issue found**");
    expect(call.body).toContain("Prompt for AI agents (unresolved issues)");
  });

  it("uses single pulls.createReview call with all comments bundled", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Issue 1",
        quote: "line 1",
        confidence: 0.95,
      },
      {
        file: "parser.ts",
        line: 42,
        severity: "P1",
        comment: "Issue 2",
        quote: "line 2",
        confidence: 0.9,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Multiple issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    mockCreateReview.mockResolvedValue({ status: 200 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    expect(mockCreateReview).toHaveBeenCalledTimes(1);
    const call = mockCreateReview.mock.calls[0][0];
    expect(call.comments).toHaveLength(2);
  });
});

// ── buildSummaryTable tests (D-08 format) ──

describe("buildSummaryTable", () => {
  it("returns empty string for empty findings", () => {
    expect(buildSummaryTable([])).toBe("");
  });

  it("returns table with header and one data row for single P0 finding", () => {
    const finding: Finding = {
      file: "auth.ts",
      line: 15,
      severity: "P0",
      comment: "Token not refreshed",
      quote: "await token.refresh()",
      confidence: 0.95,
      suggestion: "Add try/catch",
    };

    const table = buildSummaryTable([finding]);
    expect(table).toContain("| Severity | File | Line | Issue | Suggestion |");
    expect(table).toContain("|----------|------|------|-------|------------|");
    expect(table).toContain("| 🔴 P0 | auth.ts | 15 | Token not refreshed | Add try/catch |");
  });

  it("returns table with header and three data rows for P0, P1, P2 findings", () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
        suggestion: "Add try/catch",
      },
      {
        file: "parser.ts",
        line: 42,
        severity: "P1",
        comment: "Off-by-one error",
        quote: "for (let i = 0; i <= arr.length; i++)",
        confidence: 0.9,
        suggestion: "Change to i < arr.length",
      },
      {
        file: "review.ts",
        line: 88,
        severity: "P2",
        comment: "Missing error handling",
        quote: "const result = await api.call()",
        confidence: 0.8,
      },
    ];

    const table = buildSummaryTable(findings);
    expect(table).toContain("| 🔴 P0 | auth.ts | 15 | Token not refreshed | Add try/catch |");
    expect(table).toContain("| 🟠 P1 | parser.ts | 42 | Off-by-one error | Change to i < arr.length |");
    expect(table).toContain("| 🟡 P2 | review.ts | 88 | Missing error handling | — |");
  });

  it("shows — for missing suggestion (D-08)", () => {
    const finding: Finding = {
      file: "auth.ts",
      line: 15,
      severity: "P0",
      comment: "Token not refreshed",
      quote: "await token.refresh()",
      confidence: 0.95,
    };

    const table = buildSummaryTable([finding]);
    expect(table).toContain("| — |");
  });
});

// ── postReview 422 fallback tests (REV-04, REV-05) ──

describe("postReview 422 fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls issues.createComment with summary table on 422 error (REV-04, D-07, D-10)", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
        suggestion: "Add try/catch",
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    const error422 = Object.assign(new Error("Validation Failed"), {
      status: 422,
    });
    mockCreateReview.mockRejectedValue(error422);
    mockCreateComment.mockResolvedValue({ status: 201 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    expect(mockCreateComment).toHaveBeenCalledTimes(1);
    const commentCall = mockCreateComment.mock.calls[0][0];
    expect(commentCall.owner).toBe("owner");
    expect(commentCall.repo).toBe("repo");
    expect(commentCall.issue_number).toBe(1);
    expect(commentCall.body).toContain("**M31A Sentinel — Consolidated Review**");
    expect(commentCall.body).toContain("🔴 P0");
    expect(commentCall.body).toContain("auth.ts");
    expect(commentCall.body).toContain("Token not refreshed");
  });

  it("does NOT retry pulls.createReview after 422 (D-10: immediate abort)", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    const error422 = Object.assign(new Error("Validation Failed"), {
      status: 422,
    });
    mockCreateReview.mockRejectedValue(error422);
    mockCreateComment.mockResolvedValue({ status: 201 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    expect(mockCreateReview).toHaveBeenCalledTimes(1);
    expect(mockCreateComment).toHaveBeenCalledTimes(1);
  });

  it("re-throws non-422 errors (not swallowed)", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    const error500 = Object.assign(new Error("Internal Server Error"), {
      status: 500,
    });
    mockCreateReview.mockRejectedValue(error500);

    await expect(
      postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output)
    ).rejects.toThrow("Internal Server Error");

    expect(mockCreateComment).not.toHaveBeenCalled();
  });

  it("surfaces ALL findings in summary table on 422 (REV-05)", async () => {
    const findings: Finding[] = [
      {
        file: "auth.ts",
        line: 15,
        severity: "P0",
        comment: "Token not refreshed",
        quote: "await token.refresh()",
        confidence: 0.95,
      },
      {
        file: "parser.ts",
        line: 42,
        severity: "P1",
        comment: "Off-by-one",
        quote: "for (let i = 0; i <= arr.length; i++)",
        confidence: 0.9,
      },
      {
        file: "review.ts",
        line: 88,
        severity: "P2",
        comment: "Missing error handling",
        quote: "const result = await api.call()",
        confidence: 0.8,
      },
    ];

    const output: ReviewEngineOutput = {
      findings,
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    const error422 = Object.assign(new Error("Validation Failed"), {
      status: 422,
    });
    mockCreateReview.mockRejectedValue(error422);
    mockCreateComment.mockResolvedValue({ status: 201 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    const commentBody = mockCreateComment.mock.calls[0][0].body;
    expect(commentBody).toContain("🔴 P0");
    expect(commentBody).toContain("🟠 P1");
    expect(commentBody).toContain("🟡 P2");
    expect(commentBody).toContain("auth.ts");
    expect(commentBody).toContain("parser.ts");
    expect(commentBody).toContain("review.ts");
  });

  it("includes M31A Sentinel — Consolidated Review header in summary comment", async () => {
    const output: ReviewEngineOutput = {
      findings: [
        {
          file: "auth.ts",
          line: 15,
          severity: "P0",
          comment: "Token not refreshed",
          quote: "await token.refresh()",
          confidence: 0.95,
        },
      ],
      summary: "Found issues",
      verdict: "REQUEST_CHANGES",
      truncated: false,
    };

    const error422 = Object.assign(new Error("Validation Failed"), {
      status: 422,
    });
    mockCreateReview.mockRejectedValue(error422);
    mockCreateComment.mockResolvedValue({ status: 201 });

    await postReview(mockOctokit as any, "owner", "repo", 1, "abc123", output);

    const commentBody = mockCreateComment.mock.calls[0][0].body;
    expect(commentBody).toContain("**M31A Sentinel — Consolidated Review**");
  });
});
