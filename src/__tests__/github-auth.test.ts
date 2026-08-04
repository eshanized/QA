import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the auth-app module before any imports
vi.mock("@octokit/auth-app", () => ({
  createAppAuth: vi.fn(),
}));

// Mock the client module
vi.mock("../../src/lib/github/client.js", () => ({
  createOctokit: vi.fn((token: string) => ({ auth: token, token })),
}));

import { createAppAuth } from "@octokit/auth-app";
import {
  getInstallationOctokit,
  createInstallationClient,
  _clearTokenCache,
} from "../../src/lib/github/auth.js";

const mockCreateAppAuth = vi.mocked(createAppAuth);

describe("GitHub App authentication", () => {
  beforeEach(() => {
    _clearTokenCache();
    vi.clearAllMocks();

    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_PRIVATE_KEY =
      "-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----";
  });

  it("exports getInstallationOctokit function", () => {
    expect(typeof getInstallationOctokit).toBe("function");
  });

  it("exports createInstallationClient function", () => {
    expect(typeof createInstallationClient).toBe("function");
  });

  it("creates auth and returns authenticated Octokit on cache miss", async () => {
    const mockAuth = vi.fn().mockResolvedValue({
      token: "ghs_test_token_123",
      type: "token",
      tokenType: "installation",
      installationId: 99999,
    });
    mockCreateAppAuth.mockReturnValue(mockAuth as any);

    const result = await getInstallationOctokit(99999);

    expect(mockCreateAppAuth).toHaveBeenCalledWith({
      appId: "12345",
      privateKey: expect.stringContaining("BEGIN RSA PRIVATE KEY"),
    });
    expect(mockAuth).toHaveBeenCalledWith({
      type: "installation",
      installationId: 99999,
    });
    expect(result.octokit).toBeDefined();
    expect(result.installationId).toBe(99999);
  });

  it("reuses cached token on cache hit (within 50-minute TTL)", async () => {
    const mockAuth = vi.fn().mockResolvedValue({
      token: "ghs_cached_token",
      type: "token",
      tokenType: "installation",
      installationId: 88888,
    });
    mockCreateAppAuth.mockReturnValue(mockAuth as any);

    // First call — populates cache
    await getInstallationOctokit(88888);
    expect(mockAuth).toHaveBeenCalledTimes(1);

    // Second call — should reuse cache
    await getInstallationOctokit(88888);
    expect(mockAuth).toHaveBeenCalledTimes(1); // Still 1, not 2
  });

  it("handles escaped newlines in private key (\\\\n → \\n)", async () => {
    process.env.GITHUB_PRIVATE_KEY =
      "-----BEGIN RSA PRIVATE KEY-----\\nMIIE...\\n-----END RSA PRIVATE KEY-----";

    const mockAuth = vi.fn().mockResolvedValue({
      token: "ghs_test",
      type: "token",
      tokenType: "installation",
      installationId: 11111,
    });
    mockCreateAppAuth.mockReturnValue(mockAuth as any);

    await getInstallationOctokit(11111);

    expect(mockCreateAppAuth).toHaveBeenCalledWith({
      appId: "12345",
      privateKey:
        "-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----",
    });
  });

  it("throws when GITHUB_APP_ID is missing", async () => {
    delete process.env.GITHUB_APP_ID;

    await expect(getInstallationOctokit(12345)).rejects.toThrow(
      "Missing GITHUB_APP_ID or GITHUB_PRIVATE_KEY"
    );
  });

  it("throws when GITHUB_PRIVATE_KEY is missing", async () => {
    delete process.env.GITHUB_PRIVATE_KEY;

    await expect(getInstallationOctokit(12345)).rejects.toThrow(
      "Missing GITHUB_APP_ID or GITHUB_PRIVATE_KEY"
    );
  });

  it("createInstallationClient returns just the Octokit instance", async () => {
    const mockAuth = vi.fn().mockResolvedValue({
      token: "ghs_convenience_token",
      type: "token",
      tokenType: "installation",
      installationId: 77777,
    });
    mockCreateAppAuth.mockReturnValue(mockAuth as any);

    const octokit = await createInstallationClient(77777);

    expect(octokit).toBeDefined();
    // Should be the octokit object, not the AuthResult wrapper
    expect((octokit as any).installationId).toBeUndefined();
  });
});
