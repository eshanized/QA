# Feature Landscape: M31A QA Bot

**Domain:** AI Code Review Bot (PR Review)
**Researched:** 2026-08-04
**Confidence:** HIGH

## Table Stakes

Features users expect from an AI code review bot. Missing these = product feels broken.

| Feature | Why Expected | Complexity | Notes |
|---------|--------------|------------|-------|
| Webhook receiver with HMAC verification | Every review bot must receive PR events securely. Without this, no reviews happen. | LOW | Standard GitHub webhook pattern; octokit/webhooks handles signature validation |
| PR diff fetching | The bot needs code to review. This is the fundamental input. | LOW | Use GitHub API `pulls.get` with `diff` accept header; already solved in ecosystem |
| Non-source file filtering | Users don't want AI reviewing lockfiles, images, or generated assets. Wastes tokens and produces garbage comments. | MEDIUM | Filter by file extension + content markers (e.g., `@generated`); Cloudflare's approach: exclude `.min.js`, `.map`, lock files |
| AI analysis with structured JSON output | Bot needs to return actionable findings, not prose. JSON enables programmatic comment placement. | MEDIUM | Gemini 1.5 Pro with structured output schema; enforce `file`, `line`, `severity`, `comment` fields |
| Inline comment placement on diff lines | This is THE core UX — comments anchored to the exact line where the issue exists. | HIGH | GitHub API `pulls.createReview` with inline comments; atomic POST means one bad line 422s the entire review |
| Fallback to consolidated summary comment | GitHub rejects inline comments on lines outside diff hunks (422). Without fallback, review is silently lost. | MEDIUM | Parse 422 error, extract unresolvable comment indices, retry with body-only review containing findings as markdown |
| Approve/request changes based on findings | Users expect a clear merge signal. No signal = review is decorative. | LOW | Use `pulls.createReview` with `event: APPROVE` or `event: REQUEST_CHANGES`; only approve if zero critical findings |
| Error handling with PR comment on failure | If the bot fails, users must know. Silent failure destroys trust permanently. | MEDIUM | Catch all errors in top-level handler; on failure, post PR comment explaining what happened; never return non-zero silently |
| Severity levels for findings | Not all issues are equal. Users need to distinguish "will crash production" from "could be cleaner." | LOW | Map AI output severity to GitHub review comment suggestions; at minimum: critical, warning, suggestion |
| Basic noise filtering | Lockfiles, vendored dependencies, minified assets, source maps waste tokens and produce garbage findings. | LOW | Regex on file patterns + extension list; Cloudflare's `NOISE_FILE_PATTERDS` and `NOISE_EXTENSIONS` lists are the reference implementation |

## Differentiators

Features that set this bot apart from competitors. Not required, but valuable for competitive positioning.

| Feature | Value Proposition | Complexity | Notes |
|---------|-------------------|------------|-------|
| Adversarial QA persona | Competitors are generalist reviewers (style, docs, security). This bot ONLY cares if code can break. Zero noise from style nits. | LOW | System prompt engineering; explicitly exclude style/formatting/docs review in prompt |
| Token-efficient context strategy | Gemini 1.5 Pro's 2M context is powerful but expensive. Aggressive filtering (60-80% token reduction) keeps costs at ~$3.80/100 PRs. | MEDIUM | Smart diff filtering + targeted file context for small diffs; reserve full context for large PRs |
| Repo-agnostic by design | Works off diffs and generic PR APIs. No codebase-specific indexing needed. Deployable anywhere. | LOW | No repository cloning, no code graph building, no AST parsing. Diff-first approach |
| Vercel serverless deployment | Zero ops overhead. Auto-scaling. Simple deployment. No infrastructure to manage. | LOW | Already decided; just need proper timeout handling in function config |
| Confidence-scored findings | Each finding includes a confidence level so users know what to trust. Reduces false positive fatigue. | MEDIUM | Add confidence field to AI output schema; filter low-confidence findings before posting |
| Consolidated review format | Single PR comment with all findings organized by file, plus inline comments on highest-severity issues. Reduces notification spam. | MEDIUM | Hybrid approach: inline comments for critical/major, consolidated summary for minor/suggestions |

## Anti-Features

Features to explicitly NOT build. These seem good but create problems.

| Anti-Feature | Why Requested | Why Problematic | Alternative |
|--------------|---------------|-----------------|-------------|
| Multi-repo support | "What if I want it on other repos?" | Scope creep. Each repo adds auth complexity, rate limiting concerns, and config surface. MVP should nail one repo first. | Design interfaces cleanly so adding repos later is straightforward, but don't build it now |
| Style/formatting review | "Teams want consistent code style" | This is what linters (ESLint, Prettier) do perfectly. AI style review is noisy and subjective. Violates adversarial QA persona. | Use existing linters. This bot catches what linters miss — logic bugs |
| Real-time streaming | "Reviews should appear as they're generated" | Vercel serverless = no persistent process. Streaming requires websockets, state management, and a different deployment model entirely. | Complete review before HTTP response. Users wait 30-60 seconds; this is acceptable for PR reviews |
| Custom rule configuration | "Let teams define their own review rules" | Massive config surface. Each rule needs parsing, validation, and testing. Distracts from core QA review quality. | Teams can use cubic.dev or CodeRabbit for custom rules. This bot is opinionated adversarial QA |
| Auto-fix / commit suggestions | "Just fix the bugs for me" | Auto-commits on PRs are dangerous. Requires write access, branch protection bypass, and creates merge conflicts. High trust barrier. | Post review comments with suggested fixes in code blocks. Let humans decide |
| Test generation | "Generate tests for the issues found" | Different capability entirely. Requires understanding test frameworks, mocking patterns, and test coverage gaps. Out of scope. | Suggest "add test coverage for X" in review comments. Don't generate test code |
| IDE integration | "I want reviews in my editor" | Requires VS Code extension, language server protocol, local context management. Completely different product surface. | Focus on PR-stage review. IDE integration is a separate product |
| Background agent processing | "Run reviews asynchronously, fix issues in background" | Requires persistent workers, queue management, and sandboxed execution environments. Vercel serverless cannot support this. | Review synchronously within webhook handler. 30-60 second latency is acceptable |
| Interactive chat in PR | "Let me ask the bot follow-up questions" | Requires session state, conversation history, and a different interaction model. Massive complexity increase. | Post comprehensive review comments. If clarification needed, re-run review on new commit |
| Learning from team feedback | "Train the bot on our preferences" | Requires feedback collection, model fine-tuning or RAG, and ongoing maintenance. Distracts from core review quality. | Ship a great default review first. Learning is a v2+ feature, not MVP |

## Feature Dependencies

```
[Webhook Receiver]
    └──requires──> [PR Diff Fetching]
                       └──requires──> [Non-Source File Filtering]
                                           └──requires──> [AI Analysis]
                                                               └──requires──> [Structured JSON Output]
                                                                                   └──requires──> [Inline Comment Placement]
                                                                                                       └──requires──> [422 Fallback]
                                                                                                       └──requires──> [Approve/Request Changes]

[Error Handling] ──wraps──> [All Other Features]

[Severity Levels] ──informs──> [Consolidated Review Format]
[Confidence Scores] ──filters──> [Inline Comment Placement]
[Adversarial Persona] ──shapes──> [AI Analysis] (prompt design)
[Token Strategy] ──constrains──> [AI Analysis] (cost control)
```

### Dependency Notes

- **Webhook Receiver requires PR Diff Fetching:** Can't review without code. Webhook is the trigger, diff is the input.
- **PR Diff Fetching requires Non-Source File Filtering:** Raw diffs include noise. Filter before sending to AI to control costs.
- **Non-Source File Filtering requires AI Analysis:** Filtering is preparation for AI consumption. No AI = no filtering needed.
- **AI Analysis requires Structured JSON Output:** Prose output can't be programmatically placed as inline comments. JSON is mandatory.
- **Structured JSON Output requires Inline Comment Placement:** JSON output maps directly to GitHub API parameters for comment placement.
- **Inline Comment Placement requires 422 Fallback:** GitHub rejects comments on lines outside diff hunks. Without fallback, entire review is lost.
- **Error Handling wraps All Other Features:** Any feature can fail. Error handling must catch failures at every layer and post PR comment.
- **Adversarial Persona shapes AI Analysis:** The prompt explicitly defines what to look for (logic bugs only) and what to ignore (style, docs, formatting).

## MVP Definition

### Launch With (v1)

Minimum viable product — what's needed to validate the concept.

- [ ] Webhook receiver with HMAC verification — entry point; nothing works without this
- [ ] PR diff fetching — fundamental input to the review pipeline
- [ ] Non-source file filtering — prevents wasted tokens and garbage findings
- [ ] AI analysis with structured JSON output — core intelligence layer
- [ ] Inline comment placement on diff lines — THE core UX; users see exactly where issues are
- [ ] Fallback to consolidated summary comment — resilience against GitHub 422 errors
- [ ] Approve/request changes based on findings — clear merge signal
- [ ] Error handling with PR comment on failure — trust preservation
- [ ] Severity levels for findings — helps users prioritize what to fix
- [ ] Basic noise filtering — reduces token waste and garbage comments
- [ ] Adversarial QA persona — the differentiator; only catches logic bugs
- [ ] Repo-agnostic design — works off diffs, no codebase-specific indexing

### Add After Validation (v1.x)

Features to add once core is working.

- [ ] Confidence-scored findings — add when false positive complaints start
- [ ] Consolidated review format — add when PRs with many findings become noisy
- [ ] Token-efficient context strategy — add when cost becomes a concern at scale
- [ ] `reopened` PR event handling — add when users request re-reviews

### Future Consideration (v2+)

Features to defer until product-market fit is established.

- [ ] Custom rule configuration — defer until users explicitly request team-specific rules
- [ ] Learning from team feedback — defer until we have enough data on what users dismiss
- [ ] Multi-repo support — defer until single-repo usage is validated and stable
- [ ] Interactive chat in PR — defer until users request follow-up questions

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---------|------------|---------------------|----------|
| Webhook receiver with HMAC | HIGH | LOW | P1 |
| PR diff fetching | HIGH | LOW | P1 |
| Non-source file filtering | HIGH | MEDIUM | P1 |
| AI analysis with JSON output | HIGH | MEDIUM | P1 |
| Inline comment placement | HIGH | HIGH | P1 |
| 422 fallback to summary | HIGH | MEDIUM | P1 |
| Approve/request changes | HIGH | LOW | P1 |
| Error handling | HIGH | MEDIUM | P1 |
| Severity levels | MEDIUM | LOW | P1 |
| Basic noise filtering | MEDIUM | LOW | P1 |
| Adversarial QA persona | HIGH | LOW | P1 |
| Repo-agnostic design | MEDIUM | LOW | P1 |
| Confidence scores | MEDIUM | MEDIUM | P2 |
| Consolidated review format | MEDIUM | MEDIUM | P2 |
| Token-efficient context | MEDIUM | MEDIUM | P2 |
| reopened event handling | LOW | LOW | P2 |
| Custom rules | LOW | HIGH | P3 |
| Learning from feedback | MEDIUM | HIGH | P3 |
| Multi-repo support | LOW | HIGH | P3 |
| Interactive chat | LOW | HIGH | P3 |

## Competitor Feature Analysis

| Feature | CodeRabbit | cubic.dev | Our Approach |
|---------|------------|-----------|--------------|
| Inline comments | Yes, high volume | Yes, lower volume, higher signal | Yes, only on logic bugs |
| PR summaries | Yes, comprehensive | Yes, auto-generated | Yes, consolidated format |
| Severity levels | 5 levels (Critical to Info) | 3 levels (Critical/Warning/Suggestion) | 3 levels (Critical/Warning/Suggestion) |
| False positive rate | ~15-28% (varies by source) | ~11% (claimed) | Target <10% via adversarial focus |
| Platform support | GitHub, GitLab, Bitbucket, Azure DevOps | GitHub only | GitHub only (v1) |
| Learning from feedback | Yes, learns from dismissals | Yes, learns from reactions | Defer to v2+ |
| Custom rules | Yes, YAML config | Yes, natural language rules | Anti-feature for v1 |
| Auto-fix | Yes, one-click commits | Yes, background agents | Anti-feature; suggest fixes only |
| IDE integration | Yes (VS Code, Cursor, Windsurf) | Yes (Cursor, VS Code) | Anti-feature; PR-stage only |
| Codebase context | Full repo + code graph | Full repo + dependency graph | Diff-only; no repo indexing |
| Test generation | Yes | No | Anti-feature; suggest coverage only |
| Security scanning | Yes, 40+ linters | Yes, security-focused | Logic bugs only; security is out of scope |
| Pricing | Free / $12/mo per dev | Free / $30/mo per dev | Free (internal tool for eshanized/M31A) |

## Sources

- CodeRabbit documentation (docs.coderabbit.ai) — feature catalog, review types, walkthrough system
- cubic.dev documentation (docs.cubic.dev) — key features, custom agents, background agents
- Cloudflare blog: "Orchestrating AI Code Review at Scale" — noise filtering patterns, multi-model architecture
- GitHub API documentation — `pulls.createReview` endpoint, 422 error handling, inline comment parameters
- sfailabs.com: "Cubic.dev vs CodeRabbit" — detailed comparison, false positive rates, platform support
- cubic.dev blog: "CodeRabbit vs cubic vs Codacy" — benchmark comparisons, feature matrices
- BitsAI-CR paper (arxiv.org) — RuleChecker + ReviewFilter two-stage approach, precision improvement from 60% to 75%
- Gitar.ai: "7 Proven Ways to Reduce AI Code Review Bot Noise" — single-comment consolidation, severity filtering
- GitHub gh-aw PRs #47356, #33361, #57 — real-world 422 fallback implementations, partial anchor preservation

---

*Feature research for: M31A QA Bot (AI Code Review Bot)*
*Researched: 2026-08-04*
