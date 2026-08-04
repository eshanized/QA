# M31A QA Bot

## What This Is

An AI QA Engineer bot that automatically reviews Pull Requests on the `eshanized/M31A` GitHub repository. It listens for PR webhooks, sends the filtered code diff to Gemini 1.5 Pro for adversarial QA analysis, and posts line-by-line review comments directly on the PR. It fills the gap between automated linting and human code review — catching logic bugs, race conditions, edge cases, and security vulnerabilities that syntax checkers are blind to.

## Core Value

A PR is reviewed for high-confidence logical bugs the moment it's opened — no human bottleneck, no blind spots, no noise.

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] Bot receives GitHub PR webhooks and verifies HMAC signature authenticity
- [ ] Bot authenticates as a GitHub App installation on `eshanized/M31A`
- [ ] Bot fetches the PR diff and filters out non-source files (lockfiles, images, markdown, generated assets)
- [ ] Bot sends filtered diff to Gemini 1.5 Pro with an adversarial QA system prompt
- [ ] Bot receives structured JSON output with file, line number, severity, and comment
- [ ] Bot posts inline review comments on the PR at the exact lines identified
- [ ] Bot approves clean PRs and requests changes on PRs with issues
- [ ] Bot falls back to a consolidated summary comment if inline comments fail (GitHub 422 errors)
- [ ] Bot catches all errors gracefully — posts a PR comment on failure, never fails silently
- [ ] Bot runs as a Vercel Serverless Function with proper timeout handling
- [ ] Bot is repo-agnostic by design — works off diffs and generic PR APIs

### Out of Scope

- `synchronize` (new commits pushed to existing PR) — only `opened` is in scope for v1
- `reopened` PR events — defer to v2
- Code style, formatting, or documentation review — adversarial QA only
- Multi-repo support — scoped to `eshanized/M31A` specifically
- Real-time streaming or queue-based processing — Vercel serverless model, review completes before response

## Context

- Standard CI/CD (linting, type checking) catches syntax but misses logic. The only current option is manual review, which creates bottlenecks or lets bugs slip through.
- Tools like cubic.dev proved AI code review works, but act as generalist Staff Engineers. This bot takes a stricter adversarial QA persona — it only cares if the code can break, not if it's elegant.
- Gemini 1.5 Pro was chosen over Claude 3.5 Sonnet for its 2M token context window (avoids aggressive diff truncation) and lower cost ($1.25/1M input tokens vs $3.00).
- A smart context strategy keeps costs low: aggressive diff filtering cuts token size 60-80%, targeted file context for small diffs, and the full 2M window reserved for rare large PRs.
- Estimated cost: ~$3.80/month for 100 PRs.

## Constraints

- **Hosting**: Vercel Serverless Functions — no persistent process, review must complete before HTTP response
- **Model**: Gemini 1.5 Pro via `@google/generative-ai` SDK — model name configurable via `AI_MODEL` env var for easy swap to Flash
- **GitHub App**: Requires a GitHub App with PR read/write and Contents read-only permissions, installed on `eshanized/M31A`
- **API Keys**: Requires `GITHUB_APP_ID`, `GITHUB_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY` (or Gemini key), `AI_MODEL`
- **Timeout**: Claude/Gemini + GitHub API calls may be slow; Vercel function timeout must accommodate
- **Diff size**: Filtered diffs target <30K tokens; full 2M context reserved for exceptional cases
- **Inline comment rejection**: GitHub rejects comments on lines outside diff hunks (422); must have fallback to consolidated summary comment

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Gemini 1.5 Pro over Claude 3.5 Sonnet | 2M token context window avoids aggressive truncation; 60% cheaper | — Pending |
| Adversarial QA persona over generalist reviewer | Focus on logic bugs only, no style nags, high signal-to-noise | — Pending |
| Vercel Serverless over self-hosted | Zero ops overhead, automatic scaling, simple deployment | — Pending |
| GitHub App over Personal Access Token | Proper permission scoping, installable per-repo, webhook subscription | — Pending |
| Diff-first context over full-repo context | Cost control — filter aggressively, fetch targeted context only when needed | — Pending |
| Fallback to consolidated comment on 422 | Never silently drop QA feedback; inline is preferred but summary is acceptable | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-08-04 after initialization*
