---
phase: 01-webhook-foundation
plan: 02
subsystem: api
tags: [github, auth, octokit, webhook, error-handling, vitest, typescript]

# Dependency graph
requires:
  - phase: 01-webhook-foundation
    provides: "Webhook handler with HMAC verification and event filtering"
provides:
  - "GitHub App authentication module with 50-minute token caching"
  - "Octokit client factory for creating authenticated instances"
  - "Background task with real GitHub App auth, error handling, and PR comments"
  - "Secret stripping in error messages before posting to PRs"
  - "Vercel timeout configuration (maxDuration = 300)"
  - "24 passing vitest tests covering auth caching, background task, and secret stripping"
affects: [02-diff-processing, 03-ai-review, 04-review-posting]

# Tech tracking
tech-stack:
  added: ["@octokit/auth-app"]
  patterns: ["In-memory token cache with TTL", "Background task error handling with PR comments", "Secret redaction in error messages"]

key-files:
  created:
    - "src/lib/github/auth.ts"
    - "src/lib/github/client.ts"
    - "src/__tests__/github-auth.test.ts"
  modified:
    - "api/webhook.ts"
    - "src/__tests__/webhook.test.ts"

key-decisions:
  - "Used module-level Map for token cache (D-08) — bounded by installation count, no external cache needed for v1"
  - "50-minute TTL with 5-minute buffer before considering token expired — safely under 1-hour GitHub token expiry"
  - "Secret stripping uses env var value matching + GitHub token pattern regex — prevents information disclosure in PR comments (T-02-02)"
  - "Background task uses nested try/catch: inner for processing errors, outer for error comment posting failures"

patterns-established:
  - "Auth module pattern: createAppAuth → installation auth → cached token → Octokit instance"
  - "Background task error pattern: try/catch → strip secrets → post PR comment → never throw"
  - "Secret stripping pattern: iterate env vars + regex for token patterns before posting to PR"

requirements-completed: [WH-04, ERR-01, ERR-02, ERR-03, ERR-04]

coverage:
  - id: D1
    description: "GitHub App authentication module with 50-minute token caching"
    requirement: "WH-04"
    verification:
      - kind: unit
        ref: "src/__tests__/github-auth.test.ts#creates auth and returns authenticated Octokit on cache miss"
        status: pass
    human_judgment: false
  - id: D2
    description: "Token caching with 50-minute TTL and cache hit/miss behavior"
    requirement: "WH-04"
    verification:
      - kind: unit
        ref: "src/__tests__/github-auth.test.ts#reuses cached token on cache hit"
        status: pass
    human_judgment: false
  - id: D3
    description: "Private key newline escaping for PKCS format"
    requirement: "WH-04"
    verification:
      - kind: unit
        ref: "src/__tests__/github-auth.test.ts#handles escaped newlines in private key"
        status: pass
    human_judgment: false
  - id: D4
    description: "Background task authenticates as GitHub App installation"
    requirement: "WH-04"
    verification:
      - kind: unit
        ref: "src/__tests__/webhook.test.ts#calls createInstallationClient with installation.id from payload"
        status: pass
    human_judgment: false
  - id: D5
    description: "Background task error posts PR comment with error details"
    requirement: "ERR-01"
    verification:
      - kind: unit
        ref: "src/__tests__/webhook.test.ts#posts PR comment on background task error"
        status: pass
    human_judgment: false
  - id: D6
    description: "Background task error does not affect 2xx response"
    requirement: "WH-05"
    verification:
      - kind: unit
        ref: "src/__tests__/webhook.test.ts#background task error does NOT affect the 200 response"
        status: pass
    human_judgment: false
  - id: D7
    description: "Secrets stripped from error messages before posting to PR"
    requirement: "ERR-03"
    verification:
      - kind: unit
        ref: "src/__tests__/webhook.test.ts#strips sensitive values from error messages before posting"
        status: pass
    human_judgment: false
  - id: D8
    description: "Main handler catch block returns 200 on any error"
    requirement: "ERR-02"
    verification:
      - kind: unit
        ref: "src/__tests__/webhook.test.ts#main handler catch block returns 200 on any error"
        status: pass
    human_judgment: false

# Metrics
duration: 4min
completed: 2026-08-04
status: complete
---

# Phase 1 Plan 2: Webhook handler with GitHub App auth, error handling, and PR comments

**Background task authenticates as GitHub App installation with 50-minute token caching, wraps all processing in try/catch, posts PR comment on failure with secret redaction, and always returns 2xx to GitHub**

## Performance

- **Duration:** 4 min
- **Started:** 2026-08-04T13:01:17Z
- **Completed:** 2026-08-04T13:05:23Z
- **Tasks:** 2
- **Files modified:** 5

## Accomplishments
- GitHub App authentication module at src/lib/github/auth.ts with getInstallationOctokit and createInstallationClient functions
- In-memory token cache with 50-minute TTL and 5-minute expiry buffer (D-08)
- Private key newline handling for PKCS format (ARCHITECTURE.md Pattern 2)
- Octokit client factory at src/lib/github/client.ts with centralized createOctokit function
- Background task wired with real GitHub App authentication (WH-04, D-04)
- Error handling framework: try/catch → strip secrets → post PR comment → always returns (ERR-01, ERR-03, T-02-02)
- Background task error never affects 2xx response (WH-05, ERR-02)
- maxDuration = 300 exported for Vercel timeout (ERR-04)
- 24 passing vitest tests covering auth caching, background task behavior, and secret stripping

## Task Commits

Each task was committed atomically:

1. **Task 1: Implement GitHub App authentication with token caching** - `9924b95` (feat)
2. **Task 2: Wire background task with GitHub App auth, error handling, and PR comments** - `e50f17b` (feat)

## Files Created/Modified
- `src/lib/github/auth.ts` - GitHub App authentication with getInstallationOctokit, createInstallationClient, and token cache
- `src/lib/github/client.ts` - Octokit instance factory (createOctokit)
- `src/__tests__/github-auth.test.ts` - 8 tests covering cache hit/miss, newline handling, missing env vars
- `api/webhook.ts` - Background task with real auth, error handling with PR comments, secret stripping
- `src/__tests__/webhook.test.ts` - 16 tests including background task, error comment posting, secret redaction

## Decisions Made
- Used module-level Map for token cache (D-08) — bounded by installation count, no external cache library needed for v1
- 50-minute TTL with 5-minute buffer before considering token expired — safely under 1-hour GitHub token expiry
- Secret stripping iterates all env var values + GitHub token pattern regex — prevents information disclosure in PR comments (T-02-02)
- Background task uses nested try/catch: inner for processing errors, outer for error comment posting failures

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None

## User Setup Required

**External services require manual configuration.** See `01-USER-SETUP.md` for:
- Environment variables: GITHUB_APP_ID, GITHUB_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET
- GitHub App configuration steps

## Next Phase Readiness
- Webhook foundation complete — handler receives POST, verifies HMAC, filters events, authenticates as GitHub App, handles errors with PR comments, always returns 2xx
- Ready for Phase 2: diff processing pipeline
- GitHub App authentication module ready for diff fetching and review posting in later phases

## Self-Check: PASSED

---
*Phase: 01-webhook-foundation*
*Completed: 2026-08-04*
