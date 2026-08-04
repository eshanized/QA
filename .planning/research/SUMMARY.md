# Project Research Summary

**Project:** M31A QA Bot
**Domain:** AI Code Review Bot (GitHub PR Review Automation)
**Researched:** 2026-08-04
**Confidence:** HIGH

## Executive Summary

The M31A QA Bot is a specialized AI code review tool that intercepts GitHub pull requests, sends filtered diffs to Gemini 1.5 Pro with an adversarial QA persona, and posts structured review comments directly on the PR. Unlike generalist reviewers (CodeRabbit, cubic.dev) that flag style and documentation issues, this bot is exclusively focused on logic bugs — race conditions, edge cases, and security vulnerabilities that syntax checkers miss. The architecture is a stateless Vercel serverless function: a single webhook endpoint receives PR events, verifies HMAC signatures, fetches diffs, calls Gemini with structured output constraints, and posts batched inline comments via GitHub's Review API.

The recommended approach leverages a proven stack: TypeScript + Node.js 20 LTS on Vercel Functions, the `@google/genai` SDK (replacing the deprecated `@google/generative-ai`), Octokit for GitHub API interactions, and `diffparser` for unified diff parsing with position values. The key architectural insight is that this is a pure function — no database, no queue, no persistent state — where GitHub is the source of truth and each webhook invocation is independent. This dramatically simplifies the system but requires careful handling of timeouts, error recovery, and the GitHub Review API's strict inline comment constraints.

The primary risks are well-documented and have known solutions: GitHub's 422 rejection when commenting on lines outside diff hunks (solved by deterministic line validation before API calls), LLM hallucination of line numbers (solved by prefixing line numbers in input and cross-validating against parsed diffs), and Vercel function timeouts on large diffs (solved by aggressive filtering and explicit `maxDuration` configuration). All three pitfalls have been observed in production AI code review systems and the prevention patterns are battle-tested.

## Key Findings

### Recommended Stack

The technology choices are driven by three constraints: Vercel's serverless model, GitHub App authentication requirements, and Gemini's structured output capabilities. The critical discovery is that `@google/generative-ai` is deprecated (EOL Aug 31, 2025) and must be replaced with `@google/genai` — this is a non-negotiable SDK migration that affects the entire AI integration layer.

**Core technologies:**
- **TypeScript ^5.3+**: Type safety for structured review payloads, Octokit type inference, Gemini schema definitions
- **Node.js 20.x LTS**: Vercel default runtime; avoid Node 22 (requires unreleased @google/genai v3.0)
- **Vercel Functions**: Zero-ops serverless; Web Handler API (Request/Response) without Next.js framework
- **@google/genai ^2.15.0**: Unified Gemini SDK replacing deprecated @google/generative-ai; supports Zod schemas directly via `responseFormat`
- **@octokit/rest ^22.0.1**: Official GitHub API client with `pulls.createReview()` for batched inline comments
- **@octokit/auth-app ^8.3.0**: GitHub App JWT → installation token flow with automatic refresh
- **@octokit/webhooks-methods ^6.0.0**: Standalone HMAC-SHA256 verification — lightweight, zero dependencies
- **diffparser ^2.0.1**: Unified diff parser providing `position` field needed for GitHub's `line`/`side` parameters
- **zod ^3.23+**: Schema validation accepted directly by `@google/genai` for structured JSON output

**Development tools:**
- `tsx` for local TypeScript execution (no build step)
- `vitest` for fast ESM-native testing
- `esbuild` for local bundling (Vercel uses esbuild internally)

### Expected Features

The feature set is clearly defined with a strict adversarial QA persona — the bot only catches logic bugs, explicitly excluding style/formatting/documentation review.

**Must have (table stakes):**
- Webhook receiver with HMAC verification — entry point; nothing works without this
- PR diff fetching — fundamental input to the review pipeline
- Non-source file filtering — prevents wasted tokens and garbage findings (60-80% token reduction)
- AI analysis with structured JSON output — core intelligence layer; requires Gemini's `responseFormat`
- Inline comment placement on diff lines — THE core UX; comments anchored to exact issue lines
- Fallback to consolidated summary comment — mandatory resilience against GitHub 422 errors
- Approve/request changes based on findings — clear merge signal (APPROVE only if zero critical findings)
- Error handling with PR comment on failure — trust preservation; never fail silently
- Severity levels for findings — helps users prioritize (critical, warning, suggestion)
- Basic noise filtering — lockfiles, vendored deps, minified assets excluded before AI call
- Adversarial QA persona — the differentiator; only catches logic bugs, zero style nits
- Repo-agnostic design — works off diffs and generic PR APIs; no codebase indexing

**Should have (competitive, v1.x):**
- Confidence-scored findings — reduces false positive fatigue when volume grows
- Consolidated review format — hybrid approach: inline for critical/major, summary for minor
- Token-efficient context strategy — smart filtering keeps costs at ~$3.80/100 PRs
- `reopened` PR event handling — add when users request re-reviews

**Defer (v2+):**
- Custom rule configuration — massive config surface; teams can use cubic.dev/CodeRabbit
- Learning from team feedback — requires feedback collection, fine-tuning, ongoing maintenance
- Multi-repo support — scope creep; nail single repo first
- Interactive chat in PR — requires session state, conversation history, different interaction model

**Anti-features (explicitly NOT building):**
- Style/formatting review — violates adversarial QA persona; linters do this perfectly
- Real-time streaming — Vercel serverless = no persistent process; 30-60s latency is acceptable
- Auto-fix / commit suggestions — dangerous; requires write access, branch protection bypass
- Test generation — different capability entirely; suggest coverage instead
- IDE integration — completely different product surface
- Background agent processing — requires persistent workers, queue management, sandboxed execution

### Architecture Approach

The system is a single Vercel serverless function with clean separation of concerns. The webhook handler is thin (verify signature, parse body, delegate), all business logic lives in `lib/` as pure functions, and the data flow is linear: Webhook → Diff Processor → AI Review Engine → Review Poster. There is no persistent state — GitHub is the source of truth for PR state, auth tokens are regenerated fresh each invocation, and Vercel handles concurrency. The architecture scales comfortably to 100 PRs/month without modifications.

**Major components:**
1. **Webhook Handler** (`api/webhook/route.ts`) — Receives GitHub POST, verifies HMAC signature with raw body (NOT parsed JSON), routes by event type, extracts PR metadata
2. **GitHub Client** (`lib/github/`) — Authenticates as GitHub App installation via `@octokit/auth-app`, fetches PR diffs, posts batched review comments
3. **Diff Processor** (`lib/diff/`) — Parses unified diff with `diffparser`, filters non-source files by extension, estimates token count, truncates to 30K token budget
4. **AI Review Engine** (`lib/ai/`) — Sends filtered diff to Gemini with adversarial QA prompt, enforces structured JSON output via Zod schema, validates response
5. **Review Poster** (`lib/github/review.ts`) — Maps findings to GitHub review comments, posts via `createReview()` with `comments[]` array, falls back to `issues.createComment()` on 422

### Critical Pitfalls

The research identified 7 critical pitfalls, all with known prevention patterns. The top 5 requiring immediate attention during implementation:

1. **GitHub Inline Comment 422 Rejection** — GitHub rejects comments on lines outside diff hunk boundaries. This blocks the ENTIRE review submission, including valid comments. **Prevention:** Parse raw diff to extract valid commentable lines before sending to LLM; inject as hard constraint in prompt; post-validate every `file:line` against parsed diff before API call; fallback to review body on 422.

2. **Hallucinated Line Numbers from LLM** — ~50% of AI-generated review comments contain line number hallucinations. LLMs cannot reliably track unified diff coordinates. **Prevention:** Prefix line numbers in input (`001 | code`); deterministic validation layer cross-checks every `file:line`; require exact source line quotes in output; structured JSON with forced quote field.

3. **Raw Body Not Captured for HMAC Verification** — Most common webhook verification failure. Parsed-and-re-serialized JSON differs from raw bytes GitHub signed. **Prevention:** Use `request.arrayBuffer()` or `request.text()` to preserve exact bytes; verify signature BEFORE any JSON parsing; only accept `X-Hub-Signature-256` (SHA256).

4. **Vercel Function Timeout During LLM Processing** — Gemini inference on large diffs can take 30-120s. Combined with GitHub API calls, total can exceed default 300s limit. **Prevention:** Set `maxDuration` explicitly; implement Gemini timeout BELOW Vercel timeout (e.g., 240s vs 300s); aggressive diff filtering to keep inference fast.

5. **Persona Bleed (Style Suggestions)** — LLMs pattern-match to "code review" genre and produce style feedback despite adversarial QA instructions. **Prevention:** Explicit negative instructions in prompt ("DO NOT report style/formatting"); require evidence (quote exact line); post-process filter out findings with low severity or style categories; temperature 0.1-0.3.

## Implications for Roadmap

Based on the research, the suggested phase structure follows the data flow from the architecture research, groups features by dependency, and addresses pitfalls at the earliest possible point.

### Phase 1: Foundation (Webhook + Auth + Diff Processing)
**Rationale:** The data flow starts with webhook reception and diff processing. Without this, nothing else works. HMAC verification must be built correctly from Day 1 — retrofitting raw body handling is expensive and creates security vulnerabilities. Binary file handling must also be present from the start to avoid crashes on real PRs.

**Delivers:**
- Working webhook endpoint that receives GitHub POST events
- HMAC-SHA256 signature verification against raw bytes
- GitHub App installation authentication via @octokit/auth-app
- PR diff fetching via GitHub REST API
- Unified diff parsing with diffparser
- Non-source file filtering (lockfiles, images, markdown, generated assets)
- Binary file handling (decode with errors='replace')
- Token budget management (truncate to 30K tokens)
- Vercel function timeout configuration (`maxDuration`)
- Environment variable setup for all required secrets

**Addresses:** Webhook receiver, PR diff fetching, non-source file filtering, basic noise filtering, repo-agnostic design, Vercel timeout handling

**Avoids:** Pitfall 3 (raw body HMAC), Pitfall 4 (Vercel timeout), Pitfall 5 (binary file crash), Pitfall 6 (token waste)

### Phase 2: Core Intelligence (Gemini Integration + Review Posting)
**Rationale:** Once diffs are processed, the next logical step is AI analysis and review posting. These two concerns are tightly coupled — the structured output schema determines what gets posted, and the 422 fallback determines how it gets posted. Grouping them avoids partial implementations.

**Delivers:**
- Gemini SDK client initialization (@google/genai)
- Adversarial QA system prompt (logic bugs only, no style/formatting)
- Structured JSON output schema (file, line, severity, comment, suggestion)
- Deterministic line validation layer (cross-checks every file:line against parsed diff)
- Batched inline comment posting via GitHub Review API
- 422 fallback to consolidated summary comment
- Approve/request changes based on findings
- Error handling with PR comment on failure (never silent)
- Severity levels (critical, warning, suggestion)

**Addresses:** AI analysis, structured JSON output, inline comment placement, 422 fallback, approve/request changes, error handling, severity levels, adversarial QA persona

**Avoids:** Pitfall 1 (GitHub 422), Pitfall 2 (hallucinated line numbers), Pitfall 7 (persona bleed)

### Phase 3: Hardening + Validation
**Rationale:** With core functionality working, this phase adds defensive measures that improve reliability at scale. These features are important but not blocking for initial validation — the bot works without them, just less robustly.

**Delivers:**
- Verification pass (second LLM call to validate findings against original code)
- Confidence-scored findings (reduce false positive fatigue)
- Consolidated review format (hybrid: inline for critical, summary for minor)
- Token monitoring and logging (per-review token usage)
- Unit test suite (mock Octokit and Gemini clients)
- Integration tests with fixture diffs
- "Looks Done But Isn't" checklist verification

**Addresses:** Confidence scores, consolidated review format, token-efficient context strategy, comprehensive test coverage

**Avoids:** Cost exceeding estimates silently, untested edge cases

### Phase 4: Polish + Launch
**Rationale:** Final phase focuses on deployment, monitoring, and documentation. This is where the bot transitions from "works locally" to "production-ready."

**Delivers:**
- Vercel deployment configuration
- Environment variable documentation
- GitHub App setup instructions
- Monitoring dashboard (function duration, error rates, token usage)
- Performance baseline (cold start percentage, average review time)
- README with setup guide
- `reopened` PR event handling (if users request it)

**Addresses:** Deployment, documentation, monitoring, reopened event handling

**Avoids:** Production surprises, missing setup instructions

### Phase Ordering Rationale

- **Foundation before Intelligence:** Cannot post reviews without diffs; cannot verify diffs without webhook; cannot verify webhooks without HMAC. The dependency chain is linear.
- **Intelligence before Hardening:** Core functionality must work before optimizing it. Verification passes, confidence scoring, and consolidated format are improvements on working features, not prerequisites.
- **Hardening before Launch:** Production deployment requires test coverage, monitoring, and documentation. Shipping without these creates support burden and blind spots.
- **Pitfalls addressed early:** HMAC verification (Phase 1), binary handling (Phase 1), timeout config (Phase 1), 422 fallback (Phase 2), line validation (Phase 2). None deferred.

### Research Flags

Phases likely needing deeper research during planning:
- **Phase 2:** GitHub Review API specifics — `comments[]` array format, `line`/`side` parameter validation, batch size limits, `position` deprecation details
- **Phase 2:** Gemini structured output constraints — Zod schema subset supported, `$ref`/`anyOf` limitations, testing with specific model version
- **Phase 4:** Vercel deployment specifics — `maxDuration` configuration, Fluid Compute settings, environment variable scoping

Phases with standard patterns (skip research-phase):
- **Phase 1:** HMAC verification, Octokit auth, diff parsing — well-documented, established patterns
- **Phase 3:** Test setup with vitest, token monitoring — standard Node.js practices

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | All versions verified against npm registry and official docs; critical SDK migration (@google/generative-ai → @google/genai) confirmed |
| Features | HIGH | Clear prioritization from FEATURES.md; competitor analysis provides benchmark; anti-features prevent scope creep |
| Architecture | HIGH | Well-documented Vercel serverless patterns; data flow is linear and testable; pure function design enables easy testing |
| Pitfalls | HIGH | All 7 pitfalls have known solutions observed in production systems; pitfall-to-phase mapping is clear |

**Overall confidence:** HIGH

### Gaps to Address

- **Gemini structured output testing:** Zod schema compatibility needs validation during Phase 2. Some schema features ($ref, complex unions) may not work. Test early with actual Gemini API calls.
- **GitHub App setup instructions:** The exact permissions, webhook events, and installation flow need documentation. This is a manual step for the user, not automated.
- **Vercel timeout tuning:** The exact `maxDuration` value depends on Gemini response times for various diff sizes. Needs empirical testing during Phase 1 to establish baseline.
- **Token cost validation:** The $3.80/100 PRs estimate assumes aggressive filtering. Real-world costs depend on actual diff sizes and filtering effectiveness. Monitor during Phase 3.

## Sources

### Primary (HIGH confidence)
- npmjs.com `@google/genai` v2.15.0 — current SDK, migration path from deprecated package
- npmjs.com `@octokit/rest` v22.0.1 — GitHub API client with batched review support
- GitHub Docs: Validating webhook deliveries, Authenticating as GitHub App, REST API for PR reviews
- ai.google.dev/gemini-api/docs/structured-output — Zod schema integration
- Vercel docs: Functions limitations, max duration, Fluid Compute

### Secondary (MEDIUM confidence)
- Cloudflare blog: "Orchestrating AI Code Review at Scale" — noise filtering patterns, token optimization
- BitsAI-CR paper (arxiv.org) — RuleChecker + ReviewFilter precision improvement from 60% to 75%
- Community implementations (gh-aw PRs #47356, #33361, #57) — real-world 422 fallback patterns
- Gitar.ai: "7 Proven Ways to Reduce AI Code Review Bot Noise" — single-comment consolidation

### Tertiary (LOW confidence)
- LangChain Forum: Line-number hallucination mitigation approaches — needs validation with Gemini specifically
- CodeRabbit/cubic.dev feature claims — competitor self-reported metrics, not independently verified

---
*Research completed: 2026-08-04*
*Ready for roadmap: yes*
