import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock all external dependencies
vi.mock("../../src/lib/github/auth.js", () => ({
  createInstallationClient: vi.fn(),
}));

vi.mock("../../src/lib/github/diff.js", () => ({
  fetchPRDiff: vi.fn(),
}));

vi.mock("../../src/lib/diff/parser.js", () => ({
  parseDiff: vi.fn(),
}));

vi.mock("../../src/lib/diff/filter.js", () => ({
  shouldIncludeFile: vi.fn(),
  detectBinaryFile: vi.fn(),
}));

vi.mock("../../src/lib/diff/tokenizer.js", () => ({
  truncateDiffToBudget: vi.fn(),
}));

vi.mock("../../src/lib/config/constants.js", () => ({
  ALLOWED_EVENT_TYPES: ["pull_request"],
  ALLOWED_ACTIONS: ["opened"],
  ENV_KEYS: {
    GITHUB_WEBHOOK_SECRET: "GITHUB_WEBHOOK_SECRET",
    GITHUB_APP_ID: "GITHUB_APP_ID",
    GITHUB_PRIVATE_KEY: "GITHUB_PRIVATE_KEY",
  },
  DIFF_TOKEN_BUDGET: 50_000,
}));

import { createInstallationClient } from "../../src/lib/github/auth.js";
import { fetchPRDiff } from "../../src/lib/github/diff.js";
import { parseDiff } from "../../src/lib/diff/parser.js";
import { shouldIncludeFile, detectBinaryFile } from "../../src/lib/diff/filter.js";
import { truncateDiffToBudget } from "../../src/lib/diff/tokenizer.js";

import { processWebhookBackground } from "../../api/webhook.js";

const mockCreateInstallationClient = vi.mocked(createInstallationClient);
const mockFetchPRDiff = vi.mocked(fetchPRDiff);
const mockParseDiff = vi.mocked(parseDiff);
const mockShouldIncludeFile = vi.mocked(shouldIncludeFile);
const mockDetectBinaryFile = vi.mocked(detectBinaryFile);
const mockTruncateDiffToBudget = vi.mocked(truncateDiffToBudget);

describe("Webhook diff processing integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockMetadata = {
    prNumber: 42,
    owner: "test-owner",
    repo: "test-repo",
    headSha: "abc123",
    installationId: 12345,
  };

  const mockRawDiff = `diff --git a/src/index.ts b/src/index.ts
index abc123..def456 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1,3 +1,4 @@
 export function hello() {
+  console.log('world');
   return 'hello';
 }
diff --git a/package-lock.json b/package-lock.json
index 123456..abcdef 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,3 +1,4 @@
 {
+  "new": "dependency"
 }
`;

  const mockParsedFiles = [
    {
      from: "src/index.ts",
      to: "src/index.ts",
      chunks: [{ content: "@@ -1,3 +1,4 @@", changes: [], oldStart: 1, oldLines: 3, newStart: 1, newLines: 4 }],
      additions: 1,
      deletions: 0,
      isBinary: false,
      isNewFile: false,
      isDeletedFile: false,
    },
    {
      from: "package-lock.json",
      to: "package-lock.json",
      chunks: [{ content: "@@ -1,3 +1,4 @@", changes: [], oldStart: 1, oldLines: 3, newStart: 1, newLines: 4 }],
      additions: 1,
      deletions: 0,
      isBinary: false,
      isNewFile: false,
      isDeletedFile: false,
    },
  ];

  it("calls fetchPRDiff with correct parameters", async () => {
    mockFetchPRDiff.mockResolvedValue(mockRawDiff);
    mockParseDiff.mockReturnValue(mockParsedFiles);
    mockShouldIncludeFile.mockReturnValue(true);
    mockDetectBinaryFile.mockReturnValue(false);
    mockTruncateDiffToBudget.mockReturnValue("filtered diff");

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await processWebhookBackground(mockMetadata);

    expect(mockFetchPRDiff).toHaveBeenCalledWith(
      12345,
      "test-owner",
      "test-repo",
      42
    );
  });

  it("calls parseDiff on the fetched diff", async () => {
    mockFetchPRDiff.mockResolvedValue(mockRawDiff);
    mockParseDiff.mockReturnValue(mockParsedFiles);
    mockShouldIncludeFile.mockReturnValue(true);
    mockDetectBinaryFile.mockReturnValue(false);
    mockTruncateDiffToBudget.mockReturnValue("filtered diff");

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await processWebhookBackground(mockMetadata);

    expect(mockParseDiff).toHaveBeenCalledWith(mockRawDiff);
  });

  it("filters files using shouldIncludeFile", async () => {
    mockFetchPRDiff.mockResolvedValue(mockRawDiff);
    mockParseDiff.mockReturnValue(mockParsedFiles);
    mockShouldIncludeFile.mockImplementation((path: string) => !path.includes("package-lock.json"));
    mockDetectBinaryFile.mockReturnValue(false);
    mockTruncateDiffToBudget.mockReturnValue("filtered diff");

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await processWebhookBackground(mockMetadata);

    expect(mockShouldIncludeFile).toHaveBeenCalledTimes(2);
    expect(mockShouldIncludeFile).toHaveBeenCalledWith("src/index.ts");
    expect(mockShouldIncludeFile).toHaveBeenCalledWith("package-lock.json");
  });

  it("detects binary files using detectBinaryFile", async () => {
    mockFetchPRDiff.mockResolvedValue(mockRawDiff);
    mockParseDiff.mockReturnValue(mockParsedFiles);
    mockShouldIncludeFile.mockReturnValue(true);
    mockDetectBinaryFile.mockReturnValue(false);
    mockTruncateDiffToBudget.mockReturnValue("filtered diff");

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await processWebhookBackground(mockMetadata);

    expect(mockDetectBinaryFile).toHaveBeenCalledTimes(2);
  });

  it("truncates to budget using truncateDiffToBudget", async () => {
    mockFetchPRDiff.mockResolvedValue(mockRawDiff);
    mockParseDiff.mockReturnValue(mockParsedFiles);
    mockShouldIncludeFile.mockReturnValue(true);
    mockDetectBinaryFile.mockReturnValue(false);
    mockTruncateDiffToBudget.mockReturnValue("filtered diff");

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await processWebhookBackground(mockMetadata);

    expect(mockTruncateDiffToBudget).toHaveBeenCalled();
    const truncateCall = mockTruncateDiffToBudget.mock.calls[0];
    // Both files have additions=1 so both are passed to truncateDiffToBudget
    expect(truncateCall[0]).toHaveLength(2);
  });

  it("posts PR comment on diff fetch failure", async () => {
    mockFetchPRDiff.mockRejectedValue(new Error("404 Not Found"));

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    await processWebhookBackground(mockMetadata);

    expect(mockOctokit.rest.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "test-owner",
        repo: "test-repo",
        issue_number: 42,
        body: expect.stringContaining("M31A Sentinel Error"),
      })
    );
  });

  it("background task errors don't throw (preserves 2xx)", async () => {
    mockFetchPRDiff.mockRejectedValue(new Error("Network error"));

    const mockOctokit = { rest: { issues: { createComment: vi.fn().mockResolvedValue({}) } } };
    mockCreateInstallationClient.mockResolvedValue(mockOctokit as any);

    // Should not throw
    await expect(processWebhookBackground(mockMetadata)).resolves.toBeUndefined();
  });
});