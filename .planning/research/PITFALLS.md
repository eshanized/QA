# Pitfalls Research

**Domain:** AI Code Review Bot (GitHub PR Review Automation)
**Researched:** 2026-08-04
**Confidence:** HIGH

## Critical Pitfalls

### Pitfall 1: GitHub Inline Comment 422 Rejection on Non-Diff Lines

**What goes wrong:**
The bot attempts to post inline review comments on lines that exist in the file but are outside the diff hunk boundaries. GitHub's API returns `422 Unprocessable Entity` with error `"Line could not be resolved"`. This blocks the entire review submission — including valid comments and approvals. The bot's intended output shows it wanted to APPROVE the PR with one non-blocking nit, but the nit's line wasn't in a diff hunk, causing the whole review to fail silently or crash.

**Why it happens:**
LLMs identify valid code issues but cannot reliably track unified diff coordinates. The model generates comments referencing lines that exist in the file but fall outside the `@@` hunk boundaries. GitHub's REST API strictly requires inline comments to target lines within diff hunks — there's no API support for commenting on unchanged lines (confirmed in GitHub Community discussion #59057). Additionally, the `position` parameter is deprecated, and the newer `line`/`side` parameters have strict validation that rejects out-of-hunk targets.

**How to avoid:**
1. Parse the raw unified diff to extract all valid commentable line numbers per file BEFORE sending to the LLM
2. Inject the valid line numbers as a hard constraint in the LLM prompt — force the model to anchor its reasoning to the deterministic list
3. Post-process LLM output: validate every `file:line` combination against the parsed diff before calling the GitHub API
4. When a comment fails 422, fall back to posting it in the review body (not as an inline comment) rather than dropping it entirely
5. Use the review endpoint (`POST /repos/{owner}/{repo}/pulls/{PR}/reviews`) with a `comments` array, not the individual comment endpoint, to batch and handle partial failures gracefully

**Warning signs:**
- LLM generates comments referencing deleted lines (prefixed with `-` in diff)
- Comments on line numbers that drift progressively as diff size increases
- GitHub API returns `"Review comments is invalid and Review threads is invalid"`
- First batch of comments succeeds, second batch fails with 422

**Phase to address:**
Phase 2 (Core Integration) — must build diff parser and validation layer before any GitHub API integration.

---

### Pitfall 2: Hallucinated Line Numbers from LLM

**What goes wrong:**
The LLM confidently generates review comments with specific line numbers that are completely wrong — sometimes off by 10 lines, sometimes by 400. The model understands what's wrong with the code but fails to understand WHERE it is. Research shows approximately 50% of AI-generated code review comments contain hallucinations, with "input inconsistency" (conflicting with actual code changes) as the dominant type. The model cannot reliably track `@@ -lines,count +lines,count @@` headers, deleted lines, context lines, and running offsets simultaneously.

**Why it happens:**
LLMs are autoregressive token predictors, not coordinate-tracking systems. Line numbers are a property of physical text layout, and the model has no representation of physical layout — only of meaning. As diffs grow larger, coordinate drift increases because the model must reconstruct file positions using hunk headers, added lines, deleted lines, context lines, and running offsets. A single counting mistake shifts every coordinate that follows.

**How to avoid:**
1. **Prefix line numbers in the input**: Instead of asking the model to generate line numbers, provide numbered lines as input (e.g., `001 | code here`). The model copies the number rather than generating it — a fundamentally different task.
2. **Deterministic validation layer**: Parse the raw diff into a valid-line index map, cross-check every generated `file:line` against this map before API submission.
3. **Quote requirement in prompt**: Force the model to quote the exact line of source code demonstrating the issue. Hallucinated findings can't fabricate a quote from source that doesn't exist.
4. **Verification pass**: A second LLM call receives findings + original code and is asked "Is this issue actually present? Quote the offending line verbatim. If you cannot, return 'not present.'"
5. **Structured JSON output**: Force output as `{"line": <int>, "severity": "...", "message": "...", "quote": "<exact source line>"}` — parseable, deduplicatable, and verifiable.

**Warning signs:**
- Comments referencing lines in the "context" section of diff (no `+`/`-` prefix)
- Line numbers that are consistently offset by a fixed amount
- "Line could not be resolved" errors clustering around large diffs
- Model recommending fixes that already exist in the code (training-data echo)

**Phase to address:**
Phase 2 (Core Integration) — diff parser + line validation must be built alongside the LLM integration. Phase 3 should add verification pass for hardening.

---

### Pitfall 3: Raw Body Not Captured for HMAC Verification

**What goes wrong:**
The webhook handler uses `express.json()` middleware, which parses the body into a JavaScript object. When HMAC verification is attempted against `req.body`, it fails because the parsed-and-re-serialized JSON differs from the raw bytes GitHub signed. The signature always mismatches. Developers then disable signature verification "to make it work" or rotate secrets unnecessarily, both of which create security vulnerabilities.

**Why it happens:**
Express's `body-parser` (used by `express.json()`) consumes the raw request body and converts it to a JavaScript object. The original bytes are gone. When you later try to compute HMAC against the re-serialized JSON, even a single whitespace difference causes the signature to mismatch. This is the single most common webhook verification failure across all providers.

**How to avoid:**
1. Use `express.raw({ type: 'application/json' })` on the webhook route BEFORE any JSON parsing middleware runs
2. Compute HMAC against the raw `req.body` Buffer (not a string, not parsed JSON)
3. Parse JSON manually AFTER verification passes: `JSON.parse(req.body.toString('utf8'))`
4. Alternative: Use `express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } })` to capture raw bytes alongside parsed body
5. Never, under any circumstances, skip signature verification in development — use smee.io for local testing instead

**Warning signs:**
- Signature verification works locally but fails in production
- Intermittent failures (some events pass, some fail) — suggests middleware ordering issue
- "Signature mismatch" error with correct secret copy-pasted
- Body appears modified after proxy/load balancer

**Phase to address:**
Phase 1 (Foundation) — webhook handler must be built correctly from the start. This is a Day 1 decision that's expensive to retrofit.

---

### Pitfall 4: Vercel Function Timeout During LLM Processing

**What goes wrong:**
The Vercel serverless function times out (returns 504 `FUNCTION_INVOCATION_TIMEOUT`) because Gemini 1.5 Pro takes too long to respond, especially on large diffs. The function includes time spent processing AND sending the response. With the default 300s (5 minutes) limit, a slow LLM call + GitHub API calls can easily exceed the budget. The user gets no feedback — the function just dies.

**Why it happens:**
Vercel Functions have hard duration limits: 300s default (Hobby/Pro), 800s maximum (Pro/Enterprise), 1800s extended beta. LLM inference is inherently variable — complex diffs with full context can take 30-120 seconds for Gemini 1.5 Pro. Combined with GitHub API calls (diff fetch + review post), the total can exceed the default limit. Cold starts add 1-3 seconds of overhead on first invocation.

**How to avoid:**
1. Set `maxDuration` explicitly in the route file: `export const maxDuration = 300;` (or higher for Pro)
2. Implement timeout handling with provider-specific timeouts: set Gemini timeout BELOW Vercel's timeout (e.g., 240s if Vercel is 300s) so you can post a graceful failure comment
3. Use streaming: send an immediate 200 response acknowledging receipt, process asynchronously, post results to PR via GitHub API afterward
4. Enable Fluid Compute (default for new projects) for optimized concurrency and cold start reduction
5. Monitor with Vercel Observability: check cold start percentage, function duration, and upstream API latency

**Warning signs:**
- Functions hitting 299-300s consistently in runtime logs
- 504 errors on large PRs but not small ones
- Cold start latency spikes during low-traffic periods
- "FUNCTION_INVOCATION_TIMEOUT" in Vercel error logs

**Phase to address:**
Phase 1 (Foundation) — timeout configuration and async processing pattern must be designed upfront. Retrofit is expensive.

---

### Pitfall 5: Binary Files Crashing Diff Parser

**What goes wrong:**
The diff parser attempts to decode binary file content (PNG, .gpg, compiled assets, submodule changes) as UTF-8 and crashes with `UnicodeDecodeError: 'utf-8' codec can't decode byte 0x86`. The entire review job dies before any review is posted. This is especially common when PRs replace old media files with new binary formats (e.g., deleting `.svg`/`.png` and adding `.webp`).

**Why it happens:**
Git diff output includes binary file sections with non-UTF-8 bytes. The standard `String::from_utf8()` or `subprocess(text=True)` strictly decodes as UTF-8 and raises on invalid bytes. The binary content appears BEFORE the extension-based filter can exclude it — the crash happens during diff generation, not during file-level filtering.

**How to avoid:**
1. Read diff as raw bytes via a bytes-mode API call, not text mode
2. Decode with `errors='replace'` (lossless, never raises) or `errors='backslashreplace'`
3. Parse diff into per-file `diff --git` sections, then filter out binary sections (lines starting with `Binary files` or containing `Bin 0 ->` patterns)
4. Apply extension-based skip list (`patch_extension_skip_types`) AFTER byte-safe decoding, not before
5. Handle API 404s gracefully when fetching deleted/binary file content — return empty content, don't crash

**Warning signs:**
- `UnicodeDecodeError` in logs when processing PRs with images
- Empty review predictions on PRs that modify binary files
- Crash stack trace mentioning `get_file_content` or `__add_file_diff`
- 404 errors for assets that were just deleted

**Phase to address:**
Phase 2 (Core Integration) — diff parser must handle binary from day 1. Add to unit test suite with synthetic binary diff fixtures.

---

### Pitfall 6: Token Waste from Unfiltered Context

**What goes wrong:**
The bot sends the entire diff (including lockfiles, generated assets, documentation, and unchanged context lines) to Gemini, burning through the token budget on low-signal content. At scale, costs exceed estimates. Research shows agents spend 76% of tokens reading code, and each file read taxes not just that step but every step after it (quadratic cost growth with session length).

**Why it happens:**
Developers underestimate how quickly tokens accumulate. A 500-line diff with context might be 15,000 tokens. Add the system prompt, instructions, and response format — you're at 20,000+ per call. For PRs with 50+ changed files, you can hit 100K+ tokens. Gemini's pricing at $1.25/1M input tokens means 100K tokens = $0.125 per review — but only if you filter aggressively. Without filtering, a single large PR can cost $0.50+.

**How to avoid:**
1. Aggressive diff filtering: strip lockfiles (`package-lock.json`, `yarn.lock`, `Cargo.lock`), generated assets (`.min.js`, `.map`), documentation (`.md`), binary files, and vendored code
2. Context line reduction: only include 2-3 lines of context around changes, not the default 3
3. Token budget per PR: calculate estimated tokens BEFORE sending, truncate or chunk if over budget
4. Use Gemini's 2M window strategically: aggressive filtering for 95% of PRs, full context only for genuinely large PRs that need it
5. Monitor token usage per review in logs, alert on outliers

**Warning signs:**
- Monthly costs exceeding $5/100 PRs
- Reviews taking >60 seconds (large context = slow inference)
- Token usage varying wildly between similar-sized PRs
- Reviews that focus on lockfile changes or documentation instead of logic

**Phase to address:**
Phase 2 (Core Integration) — diff filtering is core infrastructure. Phase 4 should add token monitoring and cost dashboards.

---

### Pitfall 7: AI Prompt Producing Style/Formatting Suggestions (Persona Bleed)

**What goes wrong:**
The bot generates comments about code style, naming conventions, formatting, and documentation — despite the adversarial QA persona that should only flag logic bugs. This dilutes the signal-to-noise ratio and trains developers to ignore the bot's output. Users see 10 style nits and 1 real bug, conclude "the bot is annoying," and stop paying attention.

**Why it happens:**
LLMs are trained on massive code review datasets where style feedback dominates. The statistical probability of generating a style suggestion is higher than generating a logic analysis. Even with explicit "adversarial QA only" instructions, the model pattern-matches to the "code review" genre and produces the most probable next tokens — which are style suggestions.

**How to avoid:**
1. Explicit negative instructions in the prompt: "DO NOT report code style, formatting, naming conventions, documentation quality, or any aesthetic concerns. ONLY report issues where the code can break, produce wrong results, or create security vulnerabilities."
2. Require evidence: "If you mention an issue, quote the exact line of source code that demonstrates the issue. If you cannot quote a line, do not report it."
3. Post-process: filter out findings where severity is "info" or category is "style"/"maintainability"/"documentation"
4. Structured output with forced categories: `{"category": "security|performance|correctness"}` — no "style" category available
5. Temperature tuning: lower temperature (0.1-0.3) reduces creative "style suggestions" while preserving analytical reasoning

**Warning signs:**
- Reviews containing "Consider using..." or "This could be more readable..."
- Findings about variable naming, indentation, or comment style
- High volume of comments with low severity
- Developer feedback: "the bot is too noisy"

**Phase to address:**
Phase 2 (Core Integration) — prompt engineering and persona enforcement. Phase 3 should add filtering and user feedback loops.

---

## Technical Debt Patterns

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|----------|-------------------|----------------|-----------------|
| Skip diff parser validation, trust LLM output | Faster initial implementation | 422 errors, silent failures, broken reviews | Never — causes data loss |
| Hardcode repo-specific paths | Quick prototype | Can't expand to other repos | MVP only, if repo-agnostic design is explicit |
| Use `===` for HMAC comparison | Simpler code | Timing attack vulnerability | Never — use `crypto.timingSafeEqual` |
| Skip binary file handling | Less code to write | Crashes on real PRs | Never — binary files are common |
| Skip token monitoring | Ship faster | Costs exceed estimates silently | MVP only, add monitoring before scaling |
| Monolithic webhook handler | Faster to build | Harder to test, debug, extend | Never — separate concerns from day 1 |

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|-------------|----------------|------------------|
| GitHub Review API | POST to `/pulls/{PR}/comments` for inline comments | POST to `/pulls/{PR}/reviews` with `comments` array for batch operations |
| GitHub Review API | Use `position` parameter | Use `line`/`side` parameters (position is deprecated) |
| GitHub Review API | Send all comments in one request | Batch in groups of 20, handle partial 422 failures gracefully |
| GitHub Webhooks | Verify signature against parsed JSON | Verify against raw Buffer BEFORE any parsing |
| GitHub Webhooks | Accept `X-Hub-Signature` (SHA1) | Only accept `X-Hub-Signature-256` (SHA256) |
| Gemini API | Send full diff without filtering | Filter aggressively, target <30K tokens |
| Gemini API | Use default temperature | Set 0.1-0.3 for deterministic analytical output |
| Vercel Functions | Set no `maxDuration` | Explicitly set based on LLM + API call budget |
| Vercel Functions | Process synchronously in handler | Acknowledge immediately, process async |

## Performance Traps

| Trap | Symptoms | Prevention | When It Breaks |
|------|----------|------------|----------------|
| Cold start on low traffic | First PR after idle takes 5+ seconds longer | Fluid Compute (pre-warmed instances), keep function warm | <10 PRs/day on Hobby plan |
| Large diff timeout | 504 on PRs with 50+ files | Chunk large diffs, set LLM timeout < function timeout | >30 files changed |
| Quadratic token cost | Monthly bill grows faster than PR count | Aggressive filtering, token budget per PR, monitor per-review costs | >200 PRs/month |
| Rate limiting on GitHub API | 403 errors, review comments fail to post | Batch API calls, implement exponential backoff, respect Retry-After headers | >50 reviews/hour |
| Gemini cold start latency | First review after idle takes 10+ seconds | Pre-warm with test PR, use streaming to return early | <5 PRs/day |

## Security Mistakes

| Mistake | Risk | Prevention |
|---------|------|------------|
| Skipping HMAC verification in development | Attacker sends fake webhook, triggers unintended actions | Use smee.io for local testing, never bypass verification |
| Using `===` for signature comparison | Timing attack leaks signature byte-by-byte | Use `crypto.timingSafeEqual` (constant-time comparison) |
| Storing webhook secret in source code | Secret leaked in git history, repo compromise | Use Vercel Environment Variables, never commit secrets |
| Accepting `X-Hub-Signature` (SHA1) | Downgrade attack to weaker algorithm | Only verify `X-Hub-Signature-256` |
| No idempotency on webhook handler | Duplicate processing on GitHub retries (up to 8 retries over 24h) | Use `X-GitHub-Delivery` header as idempotency key |
| No replay attack protection | Captured valid webhook replayed later | GitHub doesn't include timestamp in signed material — implement idempotency at handler level |

## "Looks Done But Isn't" Checklist

- [ ] **HMAC Verification:** Verified against raw bytes, not parsed JSON — test with `express.raw()` middleware
- [ ] **HMAC Verification:** Uses `crypto.timingSafeEqual`, not `===` — verify in code review
- [ ] **HMAC Verification:** Only accepts `X-Hub-Signature-256`, not `X-Hub-Signature` — check header name
- [ ] **Diff Parser:** Handles binary files without crashing — test with PR containing .png/.webp
- [ ] **Diff Parser:** Filters lockfiles, generated assets, documentation — verify output excludes these
- [ ] **Diff Parser:** Decodes with `errors='replace'`, not strict UTF-8 — test with binary diff
- [ ] **Line Validation:** Every `file:line` checked against parsed diff before API call — test with LLM output containing out-of-hunk lines
- [ ] **Line Validation:** Falls back to review body when inline comment fails 422 — test with invalid line number
- [ ] **LLM Prompt:** Explicitly excludes style/formatting feedback — review output for "Consider using..." patterns
- [ ] **LLM Prompt:** Requires line quotes for evidence — verify findings include `quote` field
- [ ] **Vercel Timeout:** `maxDuration` set explicitly — check route file or vercel.json
- [ ] **Vercel Timeout:** LLM timeout < Vercel timeout — verify timeout hierarchy in code
- [ ] **Token Monitoring:** Per-review token usage logged — check for monitoring implementation
- [ ] **Error Handling:** GitHub API failures post PR comment (never silent failure) — test with invalid credentials

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---------|---------------|----------------|
| 422 inline comment rejection | LOW | Add fallback to review body, validate lines before API call |
| Hallucinated line numbers | MEDIUM | Add deterministic validation layer, prefix line numbers in prompt |
| HMAC verification failure | LOW | Fix middleware ordering, use `express.raw()`, test with smee.io |
| Vercel function timeout | MEDIUM | Set `maxDuration`, implement async processing, add LLM timeout |
| Binary file crash | LOW | Decode with `errors='replace'`, filter binary sections before parsing |
| Token waste | LOW | Add diff filtering, implement token budget, monitor usage |
| Persona bleed (style suggestions) | LOW | Revise prompt with negative instructions, add post-processing filter |

## Pitfall-to-Phase Mapping

| Pitfall | Prevention Phase | Verification |
|---------|------------------|--------------|
| GitHub 422 inline comment rejection | Phase 2 (Core Integration) | Unit test with out-of-hunk line numbers, integration test posting to real PR |
| Hallucinated line numbers | Phase 2 (Core Integration) | Unit test with numbered diff input, verification pass in Phase 3 |
| Raw body HMAC failure | Phase 1 (Foundation) | Integration test with smee.io, verify signature against raw bytes |
| Vercel function timeout | Phase 1 (Foundation) | Load test with large diffs, monitor Vercel Observability dashboard |
| Binary file crash | Phase 2 (Core Integration) | Unit test with binary diff fixtures, integration test with PR containing images |
| Token waste | Phase 2 (Core Integration) | Token count logging, cost dashboard in Phase 4 |
| Persona bleed | Phase 2 (Core Integration) | Manual review of 10 PR outputs, filter audit in Phase 3 |

## Sources

- [GitHub REST API: Pull Request Review Comments](https://docs.github.com/en/rest/pulls/comments) — 422 error documentation
- [GitHub Webhook Signature Mismatch — Causes & Fixes](https://webhookwhisperer.com/webhook-errors/github-signature-mismatch) — HMAC verification pitfalls
- [Why AI Code Review Tools Keep Commenting on Lines That Don't Exist](https://dev.to/shy_the_a91bfb236d4eeb5bb/why-ai-code-review-tools-keep-commenting-on-lines-that-dont-exist-ald) — Line number hallucination analysis
- [Vercel Functions Limits](https://vercel.com/docs/functions/limitations) — Timeout and duration documentation
- [PR-Agent: Binary File Handling](https://github.com/The-PR-Agent/pr-agent/pull/2440) — Binary diff crash fixes
- [Teaching LLMs to Stop Wasting Tokens](https://codereviewr.app/blog/teach-llms-to-stop-wasting-tokens) — Token optimization strategies
- [LangChain Forum: Handling Line-Number Hallucinations](https://forum.langchain.com/t/proposal-add-an-example-for-handling-line-number-hallucinations-in-ai-code-review-workflows/3865) — Deterministic validation approach
- [How to Receive GitHub Webhooks in Express](https://hookray.com/blog/webhooks/github/express) — Middleware ordering for raw body capture

---
*Pitfalls research for: AI Code Review Bot*
*Researched: 2026-08-04*