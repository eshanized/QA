import { createAppAuth } from "@octokit/auth-app";
import { createOctokit } from "./client.js";

/**
 * AuthResult returned by getInstallationOctokit
 */
export interface AuthResult {
  octokit: ReturnType<typeof createOctokit>;
  installationId: number;
}

interface CacheEntry {
  token: string;
  expiresAt: number;
}

// In-memory cache for installation tokens — bounded by installation count (1 repo = 1 entry)
const tokenCache = new Map<number, CacheEntry>();

// 50-minute TTL in milliseconds (tokens valid for ~1 hour; 10-minute safety buffer)
const TOKEN_TTL_MS = 50 * 60 * 1000;
// 5-minute buffer before expiry to consider token "expired"
const BUFFER_MS = 5 * 60 * 1000;

/**
 * Gets an authenticated Octokit instance for a GitHub App installation.
 *
 * Uses a module-level in-memory cache to avoid redundant JWT generation
 * + token exchange on rapid PR activity. Tokens are cached with a 50-minute
 * TTL, well under the 1-hour GitHub token expiry.
 *
 * Per D-08: cache implementation uses a simple module-level Map.
 */
export async function getInstallationOctokit(
  installationId: number
): Promise<AuthResult> {
  const cached = tokenCache.get(installationId);
  if (cached && cached.expiresAt > Date.now() + BUFFER_MS) {
    return {
      octokit: createOctokit(cached.token),
      installationId,
    };
  }

  // Cache miss or near-expiry — create new auth
  const appId = process.env.GITHUB_APP_ID;
  const privateKeyRaw = process.env.GITHUB_PRIVATE_KEY;

  if (!appId || !privateKeyRaw) {
    throw new Error(
      "Missing GITHUB_APP_ID or GITHUB_PRIVATE_KEY environment variables"
    );
  }

  // Per ARCHITECTURE.md Pattern 2: private key from GitHub is in PKCS format.
  // The @octokit/auth-app library handles this, but newlines in the env var
  // are escaped as literal \n — convert them to actual newlines.
  const privateKey = privateKeyRaw.replace(/\\n/g, "\n");

  const auth = createAppAuth({
    appId,
    privateKey,
  });

  const installationAuth = await auth({
    type: "installation",
    installationId,
  });

  // Cache the token
  tokenCache.set(installationId, {
    token: installationAuth.token,
    expiresAt: Date.now() + TOKEN_TTL_MS,
  });

  return {
    octokit: createOctokit(installationAuth.token),
    installationId,
  };
}

/**
 * Convenience wrapper that returns just the authenticated Octokit instance.
 * Used by the webhook handler background task.
 */
export async function createInstallationClient(
  installationId: number
): Promise<ReturnType<typeof createOctokit>> {
  const { octokit } = await getInstallationOctokit(installationId);
  return octokit;
}

// For testing: clear the token cache
export function _clearTokenCache(): void {
  tokenCache.clear();
}
