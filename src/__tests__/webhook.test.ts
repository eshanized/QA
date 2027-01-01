import { describe, it, expect, beforeEach, vi } from "vitest";
import crypto from "node:crypto";

// Mock @vercel/functions waitUntil before importing the handler
const mockWaitUntil = vi.fn();
vi.mock("@vercel/functions", () => ({
  waitUntil: (promise: Promise<unknown>) => mockWaitUntil(promise),
}));

// Mock the auth module before importing the handler
const mockCreateInstallationClient = vi.fn();
vi.mock("../../src/lib/github/auth.js", () => ({
  createInstallationClient: (...args: unknown[]) =>
    mockCreateInstallationClient(...args),
}));

// Import after mock setup
import { POST } from "../../api/webhook.js";

const TEST_SECRET = "test-webhook-secret-12345";

function computeSignature(secret: string, payload: string): string {
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(payload);
  return `sha256=${hmac.digest("hex")}`;
}

function createRequest(
  body: string,
  options: {
    secret?: string;
    signature?: string | null;
    eventType?: string;
  } = {}
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-github-event": options.eventType ?? "pull_request",
  };

  if (options.signature !== null) {
    headers["x-hub-signature-256"] =
      options.signature ?? computeSignature(options.secret ?? TEST_SECRET, body);
  }

  return new Request("https://example.com/api/webhook", {
    method: "POST",
    headers,
    body,
  });
}

const validPRPayload = JSON.stringify({
  action: "opened",
  pull_request: {
    number: 42,
    head: { sha: "abc123" },
    title: "Fix bug",
    html_url: "https://github.com/test/repo/pull/42",
  },
  repository: {
    owner: { login: "test-owner" },
    name: "test-repo",
  },
  installation: { id: 12345 },
  sender: { login: "test-user" },
});

/** Wait for background task promises to settle */
async function waitForBackground(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe("Webhook handler", () => {
  beforeEach(() => {
    process.env.GITHUB_WEBHOOK_SECRET = TEST_SECRET;
    vi.clearAllMocks();
  });

  it("returns 200 for valid HMAC signature with pull_request opened", async () => {
    mockCreateInstallationClient.mockResolvedValue({
      rest: { issues: { createComment: vi.fn() } },
    });
    const request = createRequest(validPRPayload);
    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("returns 401 for invalid HMAC signature", async () => {
    const request = createRequest(validPRPayload, {
      signature: "sha256=invalidsignature",
    });
    const response = await POST(request);
    expect(response.status).toBe(401);
  });

  it("returns 401 when X-Hub-Signature-256 header is missing", async () => {
    const request = createRequest(validPRPayload, { signature: null });
    const response = await POST(request);
    expect(response.status).toBe(401);
  });

  it("returns 200 for pull_request event with action=opened", async () => {
    mockCreateInstallationClient.mockResolvedValue({
      rest: { issues: { createComment: vi.fn() } },
    });
    const request = createRequest(validPRPayload);
    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("returns 200 for pull_request event with action=synchronize (ignored but acknowledged)", async () => {
    const payload = JSON.stringify({
      ...JSON.parse(validPRPayload),
      action: "synchronize",
    });
    const request = createRequest(payload);
    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("returns 200 for push event (ignored)", async () => {
    const request = createRequest(validPRPayload, { eventType: "push" });
    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("returns 200 when GITHUB_WEBHOOK_SECRET is not set", async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    const request = createRequest(validPRPayload);
    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("returns 200 for malformed JSON payload (error caught gracefully)", async () => {
    const request = createRequest("not valid json {{{");
    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("exports maxDuration", async () => {
    const webhook = await import("../../api/webhook.js");
    expect(webhook.maxDuration).toBe(300);
  });

  it("exports POST as a function", async () => {
    expect(typeof POST).toBe("function");
  });

  // --- Background task tests (Plan 2) ---

  it("calls createInstallationClient with installation.id from payload", async () => {
    const mockCreateComment = vi.fn();
    mockCreateInstallationClient.mockResolvedValue({
      rest: { issues: { createComment: mockCreateComment } },
    });

    const request = createRequest(validPRPayload);
    await POST(request);
    await waitForBackground();

    expect(mockCreateInstallationClient).toHaveBeenCalledWith(12345);
  });

  it("background task error does NOT affect the 200 response (WH-05, ERR-02)", async () => {
    mockCreateInstallationClient.mockRejectedValue(
      new Error("GitHub API rate limit exceeded")
    );

    const request = createRequest(validPRPayload);
    const response = await POST(request);

    // Must return 200 immediately, regardless of background task failure
    expect(response.status).toBe(200);
  });

  it("posts PR comment on background task error (ERR-01, ERR-03)", async () => {
    const mockCreateComment = vi.fn();
    mockCreateInstallationClient
      .mockRejectedValueOnce(new Error("GitHub API rate limit exceeded"))
      .mockResolvedValueOnce({
        rest: { issues: { createComment: mockCreateComment } },
      });

    const request = createRequest(validPRPayload);
    await POST(request);
    await waitForBackground();

    // Second call (for error reporting) should create a comment
    expect(mockCreateComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "test-owner",
        repo: "test-repo",
        issue_number: 42,
        body: expect.stringContaining("M31A Sentinel Error"),
      })
    );
  });

  it("error message includes details for developer (ERR-03)", async () => {
    const mockCreateComment = vi.fn();
    mockCreateInstallationClient
      .mockRejectedValueOnce(new Error("Gemini API timeout"))
      .mockResolvedValueOnce({
        rest: { issues: { createComment: mockCreateComment } },
      });

    const request = createRequest(validPRPayload);
    await POST(request);
    await waitForBackground();

    expect(mockCreateComment).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining("Gemini API timeout"),
      })
    );
  });

  it("strips sensitive values from error messages before posting (T-02-02)", async () => {
    const sensitiveKey = "ghp_abcdefghijklmnopqrstuvwxyz123456";
    process.env.GITHUB_PRIVATE_KEY = sensitiveKey;

    const mockCreateComment = vi.fn();
    mockCreateInstallationClient
      .mockRejectedValueOnce(
        new Error(`Auth failed with key ${sensitiveKey}`)
      )
      .mockResolvedValueOnce({
        rest: { issues: { createComment: mockCreateComment } },
      });

    const request = createRequest(validPRPayload);
    await POST(request);
    await waitForBackground();

    const commentBody = mockCreateComment.mock.calls[0][0].body;
    expect(commentBody).not.toContain(sensitiveKey);
    expect(commentBody).toContain("[REDACTED");
  });

  it("main handler catch block returns 200 on any error (WH-05, ERR-02)", async () => {
    // Simulate an error in the handler itself (before background task launch)
    // by providing a payload that causes issues during processing
    const badPayload = JSON.stringify({
      action: "opened",
      pull_request: {
        number: 99,
        head: { sha: "bad" },
        title: "Test",
        html_url: "https://github.com/test/repo/pull/99",
      },
      repository: {
        owner: { login: "test" },
        name: "repo",
      },
      installation: { id: 11111 },
      sender: { login: "user" },
    });

    // Force an error by making createInstallationClient throw synchronously
    mockCreateInstallationClient.mockImplementation(() => {
      throw new Error("Synchronous error in handler");
    });

    const request = createRequest(badPayload);
    const response = await POST(request);
    await waitForBackground();

    expect(response.status).toBe(200);
  });

  it("registers background webhook task with Vercel waitUntil()", async () => {
    mockCreateInstallationClient.mockResolvedValue({
      rest: { issues: { createComment: vi.fn() } },
    });

    const request = createRequest(validPRPayload);
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(mockWaitUntil).toHaveBeenCalledTimes(1);
    expect(mockWaitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
    await waitForBackground();
  });

  it("redacts NVIDIA/OpenAI-style tokens from error comments", async () => {
    const fakeNvidia = "nvapi-" + "X".repeat(28);
    const mockCreateComment = vi.fn();
    mockCreateInstallationClient
      .mockRejectedValueOnce(new Error(`Provider failed: ${fakeNvidia}`))
      .mockResolvedValueOnce({
        rest: { issues: { createComment: mockCreateComment } },
      });

    const request = createRequest(validPRPayload);
    await POST(request);
    await waitForBackground();

    const commentBody = mockCreateComment.mock.calls[0][0].body;
    expect(commentBody).not.toContain(fakeNvidia);
    expect(commentBody).toContain("[REDACTED:TOKEN]");
  });
});
