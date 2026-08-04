import { createInstallationClient } from "./auth.js";

/**
 * Fetch a PR diff from GitHub using the REST API with the diff media type.
 * 
 * Uses the `application/vnd.github.v3.diff` Accept header to get the raw
 * unified diff string directly from GitHub.
 * 
 * Per D-01: Fetch PR diff via REST API with Accept: application/vnd.github.v3.diff header
 * Per D-04: Let Octokit handle rate limit retries with exponential backoff
 * 
 * @param installationId - GitHub App installation ID
 * @param owner - Repository owner
 * @param repo - Repository name
 * @param prNumber - Pull request number
 * @returns Raw unified diff string
 * @throws On API errors (404, 403, etc.) - caller handles error reporting
 */
export async function fetchPRDiff(
  installationId: number,
  owner: string,
  repo: string,
  prNumber: number
): Promise<string> {
  const octokit = await createInstallationClient(installationId);

  // Use Octokit with mediaType override to get raw diff
  // Per GitHub REST API: GET /repos/{owner}/{repo}/pulls/{pull_number}
  // with accept: application/vnd.github.v3.diff returns raw unified diff
  const { data } = await octokit.request(
    "GET /repos/{owner}/{repo}/pulls/{pull_number}",
    {
      owner,
      repo,
      pull_number: prNumber,
      headers: {
        accept: "application/vnd.github.v3.diff",
      },
    }
  );

  // data is a string (the unified diff) when using diff mediaType
  return data as unknown as string;
}