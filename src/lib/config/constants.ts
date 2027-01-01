export const ALLOWED_EVENT_TYPES = ["pull_request"] as const;

export const ALLOWED_ACTIONS = [
  "opened",
  "synchronize",
  "ready_for_review",
  "reopened",
] as const;

export const ENV_KEYS = {
  GITHUB_WEBHOOK_SECRET: "GITHUB_WEBHOOK_SECRET",
  GITHUB_APP_ID: "GITHUB_APP_ID",
  GITHUB_PRIVATE_KEY: "GITHUB_PRIVATE_KEY",
  QA_BOT_LLM_BASE_URL: "QA_BOT_LLM_BASE_URL",
  QA_BOT_LLM_API_KEY: "QA_BOT_LLM_API_KEY",
  QA_BOT_LLM_MODEL: "QA_BOT_LLM_MODEL",
  QA_BOT_REVIEW_EVENT: "QA_BOT_REVIEW_EVENT",
  QA_BOT_MIN_CONFIDENCE: "QA_BOT_MIN_CONFIDENCE",
  GEMINI_API_KEY: "GEMINI_API_KEY",
  AI_MODEL: "AI_MODEL",
} as const;

/**
 * Token budget for filtered diffs (D-09).
 * 50,000 tokens covers most PRs while leaving room for system prompt + response.
 */
export const DIFF_TOKEN_BUDGET = 50_000;

/**
 * Minimum confidence score required to surface a finding as an inline comment.
 */
export const DEFAULT_MIN_CONFIDENCE = 0.8;

/**
 * Maximum number of files reviewed individually per PR to stay inside
 * serverless timeout budgets.
 */
export const MAX_SOURCE_FILES_TO_FETCH = 25;
