export const ALLOWED_EVENT_TYPES = ["pull_request"] as const;

export const ALLOWED_ACTIONS = ["opened"] as const;

export const ENV_KEYS = {
  GITHUB_WEBHOOK_SECRET: "GITHUB_WEBHOOK_SECRET",
  GITHUB_APP_ID: "GITHUB_APP_ID",
  GITHUB_PRIVATE_KEY: "GITHUB_PRIVATE_KEY",
} as const;

/**
 * Token budget for filtered diffs (D-09)
 * 50,000 tokens covers most PRs, leaves room for system prompt + response
 * Kept here for configurability across phases
 */
export const DIFF_TOKEN_BUDGET = 50_000;
