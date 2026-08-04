import { Octokit } from "@octokit/rest";

/**
 * Creates an Octokit instance configured with the given auth token.
 * This is the centralized factory for creating Octokit instances.
 */
export function createOctokit(token: string): Octokit {
  return new Octokit({ auth: token });
}
