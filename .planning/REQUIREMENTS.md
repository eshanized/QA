# Requirements: M31A QA Bot

**Defined:** 2026-08-04
**Core Value:** A PR is reviewed for high-confidence logical bugs the moment it's opened — no human bottleneck, no blind spots, no noise.

## v1 Requirements

Requirements for initial release. Each maps to roadmap phases.

### Webhook & Authentication

- [ ] **WH-01**: Bot receives GitHub PR webhook events via POST /api/webhook
- [ ] **WH-02**: Bot verifies HMAC-SHA256 signature against GITHUB_WEBHOOK_SECRET using raw request body
- [ ] **WH-03**: Bot processes only pull_request events with action=opened; ignores all other events
- [ ] **WH-04**: Bot authenticates as GitHub App installation using GITHUB_APP_ID + GITHUB_PRIVATE_KEY + installation.id from payload
- [ ] **WH-05**: Bot returns 2xx to GitHub on all outcomes (success or failure) to prevent endless redelivery

### Diff Processing

- [ ] **DIFF-01**: Bot fetches the raw PR diff via GitHub API (Accept: application/vnd.github.v3.diff)
- [ ] **DIFF-02**: Bot filters out non-source files before sending to AI (lockfiles, images, .md, .svg, .min.js, generated assets)
- [ ] **DIFF-03**: Bot truncates diffs exceeding ~50,000 characters after filtering
- [ ] **DIFF-04**: Bot handles binary file content gracefully (decode with errors='replace')

### AI Review Engine

- [x] **AI-01**: Bot sends filtered diff to Gemini 1.5 Pro with adversarial QA system prompt
- [x] **AI-02**: System prompt instructs Claude to find only logic bugs, race conditions, edge cases, missing error handling, and security vulnerabilities
- [x] **AI-03**: System prompt explicitly prohibits style, formatting, and documentation feedback
- [x] **AI-04**: Bot receives structured JSON output matching schema: {comments: [{file, line, severity, comment}]}
- [x] **AI-05**: Bot maps line numbers to the new version of the file (not raw diff position)
- [x] **AI-06**: Bot filters findings to only report high-confidence issues; skips uncertain findings

### Review Posting

- [ ] **REV-01**: Bot posts inline review comments on PR at exact lines identified by AI
- [ ] **REV-02**: Bot approves clean PRs (zero issues found) via octokit.pulls.createReview()
- [ ] **REV-03**: Bot requests changes on PRs with issues via octokit.pulls.createReview()
- [ ] **REV-04**: Bot falls back to consolidated summary comment if inline comments fail (GitHub 422 error)
- [ ] **REV-05**: Bot never silently drops QA feedback — every finding is surfaced either inline or as summary

### Error Handling

- [x] **ERR-01**: Every step wrapped in try/catch; on failure, bot posts PR comment explaining the error
- [x] **ERR-02**: Bot returns 2xx status to GitHub even on failure (prevent redelivery loops)
- [x] **ERR-03**: Bot includes error message in PR comment so developer knows what happened
- [x] **ERR-04**: Bot handles Vercel serverless timeout constraints (review completes before response)

### Persona

- [x] **PERS-01**: Bot acts as adversarial Senior QA Engineer — only tries to break the code
- [x] **PERS-02**: Bot focuses exclusively on logical bugs, not code elegance or style

## v2 Requirements

Deferred to future release. Tracked but not in current roadmap.

### Enhanced Intelligence

- **ENH-01**: Confidence-scored findings (each finding includes confidence level)
- **ENH-01**: Consolidated review format (inline for critical, summary for minor)
- **ENH-02**: Token-efficient context strategy (targeted file context for small diffs, full context for large)
- **ENH-03**: `reopened` PR event handling (re-review on demand)

### Extended Platform

- **EXT-01**: Multi-repo support
- **EXT-02**: Custom rule configuration
- **EXT-03**: Interactive chat in PR
- **EXT-04**: Learning from team feedback

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
|---------|--------|
| Style/formatting review | Linters (ESLint, Prettier) handle this perfectly; violates adversarial QA persona |
| Auto-fix/commit suggestions | Dangerous on PRs; requires write access, branch protection bypass; high trust barrier |
| Test generation | Different capability entirely; out of scope for review bot |
| IDE integration | Completely different product surface; VS Code extension, language server protocol |
| Background agent processing | Vercel serverless cannot support persistent workers or queues |
| Real-time streaming | Requires websockets, state management; different deployment model |
| Custom rule configuration | Massive config surface; distracts from core adversarial QA quality |
| Learning from team feedback | Requires fine-tuning or RAG; v2+ feature after product-market fit |
| Multi-repo support | Scope creep; nail one repo first, design interfaces cleanly for future extension |

## Traceability

Which phases cover which requirements. Updated during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| WH-01 | Phase 1 | Pending |
| WH-02 | Phase 1 | Pending |
| WH-03 | Phase 1 | Pending |
| WH-04 | Phase 1 | Pending |
| WH-05 | Phase 1 | Pending |
| ERR-01 | Phase 1 | Complete |
| ERR-02 | Phase 1 | Complete |
| ERR-03 | Phase 1 | Complete |
| ERR-04 | Phase 1 | Complete |
| DIFF-01 | Phase 2 | Pending |
| DIFF-02 | Phase 2 | Pending |
| DIFF-03 | Phase 2 | Pending |
| DIFF-04 | Phase 2 | Pending |
| AI-01 | Phase 3 | Complete |
| AI-02 | Phase 3 | Complete |
| AI-03 | Phase 3 | Complete |
| AI-04 | Phase 3 | Complete |
| AI-05 | Phase 3 | Complete |
| AI-06 | Phase 3 | Complete |
| PERS-01 | Phase 3 | Complete |
| PERS-02 | Phase 3 | Complete |
| REV-01 | Phase 4 | Pending |
| REV-02 | Phase 4 | Pending |
| REV-03 | Phase 4 | Pending |
| REV-04 | Phase 4 | Pending |
| REV-05 | Phase 4 | Pending |

**Coverage:**
- v1 requirements: 26 total
- Mapped to phases: 26
- Unmapped: 0 ✓

---
*Requirements defined: 2026-08-04*
*Last updated: 2026-08-04 after roadmap creation*
