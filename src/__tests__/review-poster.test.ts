import { describe, it, expect, vi, beforeEach } from "vitest";
import { formatCommentBody, buildSummaryBody, postReview } from "../lib/review/poster.js";
import type { Finding, ReviewEngineOutput } from "../lib/ai/types.js";

// Mock @octokit/rest
const mockCreateReview = vi.fn();
const mockOctokit = {
  rest: {
    pulls: {
      createReview: mockCreateReview,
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
  });

  it("calls pulls.createReview with APPROVE for zero findings", async () => {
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
      event: "APPROVE",
      body: "✅ **APPROVE** — No high-confidence issues found",
      comments: [],
    });
  });

  it("calls pulls.createReview with REQUEST_CHANGES for findings", async () => {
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

    expect(mockCreateReview).toHaveBeenCalledWith({
      owner: "owner",
      repo: "repo",
      pull_number: 1,
      commit_id: "abc123",
      event: "REQUEST_CHANGES",
      body: expect.stringContaining("REQUEST CHANGES"),
      comments: [
        {
          path: "auth.ts",
          line: 15,
          side: "RIGHT",
          body: expect.stringContaining("🔴 P0"),
        },
      ],
    });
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
    expect(call.body).toContain("REQUEST CHANGES");
    expect(call.body).toContain("1 issue(s) found:");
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
