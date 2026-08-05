# Roadmap: M31A QA Bot

## Overview

The M31A QA Bot delivers an adversarial QA code review system in 4 phases. It starts with a solid webhook foundation that receives and verifies GitHub PR events, progresses through diff processing to prepare code for analysis, builds the AI review engine that produces structured findings, and completes with review posting that surfaces every finding as actionable inline comments. Each phase is independently verifiable and follows the natural data flow: Webhook → Diff → AI → Review.

## Phases

- [ ] **Phase 1: Webhook Foundation** - Receive GitHub PR webhooks, verify HMAC authenticity, authenticate as GitHub App, establish error handling framework
- [x] **Phase 2: Diff Processing** - Fetch PR diffs, filter non-source files, handle binaries, enforce token budget (completed 2026-08-04)
- [x] **Phase 3: AI Review Engine** - Gemini adversarial QA analysis, structured output, line validation, persona enforcement (completed 2026-08-05)
- [ ] **Phase 4: Review Posting** - Inline comment placement, approve/request changes, 422 fallback, zero silent feedback drops

## Phase Details

### Phase 1: Webhook Foundation
**Goal**: A GitHub PR webhook is received, verified, and authenticated — the bot's entry point is solid and never breaks GitHub's redelivery cycle
**Depends on**: Nothing (first phase)
**Requirements**: WH-01, WH-02, WH-03, WH-04, WH-05, ERR-01, ERR-02, ERR-03, ERR-04
**Success Criteria** (what must be TRUE):
  1. Bot receives a POST request to /api/webhook from GitHub and returns a 2xx response
  2. Bot rejects webhooks with invalid HMAC-SHA256 signatures without processing them
  3. Bot processes only pull_request events with action=opened and ignores all other events
  4. Bot authenticates as a GitHub App installation and can access the eshanized/M31A repository
  5. Every internal error is caught and results in a PR comment explaining the failure, while still returning 2xx to prevent redelivery loops
**Plans:** 2 plans

Plans:
- [ ] 01-01-PLAN.md — Project scaffold + webhook handler with HMAC verification and event filtering
- [ ] 01-02-PLAN.md — GitHub App auth, error handling with PR comments, and Vercel timeout config

### Phase 2: Diff Processing
**Goal**: Raw PR diffs are transformed into clean, token-budgeted source code ready for AI analysis
**Depends on**: Phase 1
**Requirements**: DIFF-01, DIFF-02, DIFF-03, DIFF-04
**Success Criteria** (what must be TRUE):
  1. Bot fetches the raw diff for a given PR via the GitHub API
  2. Bot filters out non-source files (lockfiles, images, markdown, minified JS, generated assets)
  3. Bot handles binary file content without crashing
  4. Bot truncates diffs that exceed the token budget after filtering
**Plans:** 2/2 plans complete

Plans:
- [x] 02-01-PLAN.md — Core diff processing pipeline: types, parser, filter, tokenizer with TDD
- [x] 02-02-PLAN.md — GitHub diff fetcher + webhook handler integration

### Phase 3: AI Review Engine
**Goal**: Filtered diffs produce structured, high-confidence QA findings with accurate line references
**Depends on**: Phase 2
**Requirements**: AI-01, AI-02, AI-03, AI-04, AI-05, AI-06, PERS-01, PERS-02
**Success Criteria** (what must be TRUE):
  1. Bot sends filtered diff to Gemini with an adversarial QA prompt that only targets logic bugs, race conditions, edge cases, and security vulnerabilities
  2. Bot receives structured JSON output with file, line, severity, and comment for each finding
  3. Bot maps line numbers to the correct file and line in the new version of the code
  4. Bot filters out uncertain findings, only surfacing high-confidence issues
  5. Bot never produces style, formatting, or documentation feedback
**Plans:** 3/3 plans complete

Plans:
- [x] 03-01-PLAN.md — Gemini client, adversarial QA prompt, structured output with Zod
- [x] 03-02-PLAN.md — Two-pass verification, line validation, confidence filtering
- [x] 03-03-PLAN.md — Webhook integration, timeout handling, error comments

### Phase 4: Review Posting
**Goal**: QA findings are posted on the PR as actionable inline comments, with a fallback that never loses feedback
**Depends on**: Phase 3
**Requirements**: REV-01, REV-02, REV-03, REV-04, REV-05
**Success Criteria** (what must be TRUE):
  1. Bot posts inline review comments at the exact lines identified by the AI
  2. Bot approves PRs with zero issues and requests changes on PRs with findings
  3. Bot falls back to a consolidated summary comment when inline comments fail (GitHub 422)
  4. Every finding is surfaced either inline or as a summary — no feedback is silently dropped
**Plans:** 2 plans

Plans:
- [ ] 04-01-PLAN.md — End-to-end review posting: formatter, poster, webhook integration
- [ ] 04-02-PLAN.md — 422 fallback with summary table, comprehensive test coverage

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Webhook Foundation | 0/2 | Planning complete | - |
| 2. Diff Processing | 2/2 | Complete   | 2026-08-04 |
| 3. AI Review Engine | 3/3 | Complete   | 2026-08-05 |
| 4. Review Posting | 0/2 | Not started | - |
