import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the auth module
vi.mock("../../src/lib/github/auth.js", () => ({
  createInstallationClient: vi.fn(),
}));

// Mock the Octokit rest module
vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn(),
}));

import { createInstallationClient } from "../../src/lib/github/auth.js";
import { fetchPRDiff } from "../../src/lib/github/diff.js";

const mockCreateInstallationClient = vi.mocked(createInstallationClient);

describe("GitHub diff fetcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exports fetchPRDiff function", () => {
    expect(typeof fetchPRDiff).toBe("function");
  });

  it("calls createInstallationClient with correct installationId", async () => {
    const mockOctokit = {
      request: vi.fn().mockResolvedValue({
        data: "diff --git a/test.ts b/test.ts\n--- a/test.ts\n+++ b/test.ts\n@@ -1,1 +1,1 @@\n-test\n+test changed",
      }),
    };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await fetchPRDiff(12345, "owner", "repo", 42);

    expect(mockCreateInstallationClient).toHaveBeenCalledWith(12345);
  });

  it("calls octokit.request with correct Accept header for diff", async () => {
    const mockRequest = vi.fn().mockResolvedValue({
      data: "diff --git a/test.ts b/test.ts\n--- a/test.ts\n+++ b/test.ts\n@@ -1,1 +1,1 @@\n-test\n+test changed",
    });
    const mockOctokit = { request: mockRequest };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await fetchPRDiff(12345, "owner", "repo", 42);

    expect(mockRequest).toHaveBeenCalledWith(
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      expect.objectContaining({
        owner: "owner",
        repo: "repo",
        pull_number: 42,
        headers: {
          accept: "application/vnd.github.v3.diff",
        },
      })
    );
  });

  it("returns raw diff string on success", async () => {
    const rawDiff = "diff --git a/test.ts b/test.ts\n--- a/test.ts\n+++ b/test.ts\n@@ -1,1 +1,1 @@\n-test\n+test changed";
    const mockRequest = vi.fn().mockResolvedValue({ data: rawDiff });
    const mockOctokit = { request: mockRequest };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    const result = await fetchPRDiff(12345, "owner", "repo", 42);

    expect(result).toBe(rawDiff);
    expect(typeof result).toBe("string");
  });

  it("throws on 404 (repo not found)", async () => {
    const error = new Error("Not Found");
    (error as any).status = 404;
    const mockRequest = vi.fn().mockRejectedValue(error);
    const mockOctokit = { request: mockRequest };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await expect(fetchPRDiff(12345, "owner", "repo", 42)).rejects.toThrow();
  });

  it("throws on 403 (rate limit or forbidden)", async () => {
    const error = new Error("Forbidden");
    (error as any).status = 403;
    const mockRequest = vi.fn().mockRejectedValue(error);
    const mockOctokit = { request: mockRequest };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await expect(fetchPRDiff(12345, "owner", "repo", 42)).rejects.toThrow();
  });

  it("lets Octokit handle rate limit retries (does not catch 403)", async () => {
    const error = new Error("Rate limited");
    (error as any).status = 403;
    (error as any).headers = { "retry-after": "60" };
    const mockRequest = vi.fn().mockRejectedValue(error);
    const mockOctokit = { request: mockRequest };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    // Should throw, not handle internally - Octokit handles retries
    await expect(fetchPRDiff(12345, "owner", "repo", 42)).rejects.toThrow();
  });
});