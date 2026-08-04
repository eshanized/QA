import { describe, it, expect, beforeEach } from "vitest";
import crypto from "node:crypto";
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
    setEnv?: boolean;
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

describe("Webhook handler", () => {
  beforeEach(() => {
    process.env.GITHUB_WEBHOOK_SECRET = TEST_SECRET;
  });

  it("returns 200 for valid HMAC signature with pull_request opened", async () => {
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
});
