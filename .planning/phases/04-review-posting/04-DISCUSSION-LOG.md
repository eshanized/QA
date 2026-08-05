# Phase 4: Review Posting - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-08-05
**Phase:** 4-Review Posting
**Areas discussed:** Review structure, Comment body detail, Summary fallback content, Batch posting approach

---

## Review structure

| Option | Description | Selected |
|--------|-------------|----------|
| Review API (Recommended) | Use GitHub's Create Review API — single review with inline comments. Cleanest UX, shows as one atomic review. Can APPROVE or REQUEST_CHANGES in same call. | ✓ |
| Issue comments only | Post individual issue comments per finding. Simpler but no approve/request-changes — would need separate API calls. | |
| You decide | Let the planner choose based on GitHub API best practices. | |

**User's choice:** Review API (Recommended)
**Notes:** None

---

| Option | Description | Selected |
|--------|-------------|----------|
| Yes, with summary | Include a top-level summary (e.g., 'Found 3 issues: P1 in auth.ts, P2 in parser.ts'). Gives quick overview before inline details. | ✓ |
| No, inline only | Just the inline comments, no summary body. Cleaner but harder to get the big picture at a glance. | |
| You decide | Let the planner decide based on GitHub review UX conventions. | |

**User's choice:** Yes, with summary
**Notes:** None

---

| Option | Description | Selected |
|--------|-------------|----------|
| Verdict + count + list | e.g., 'REQUEST CHANGES — 3 issues found:\nP1 in auth.ts:15 — Token not refreshed\nP2 in parser.ts:42 — Off-by-one\nP2 in review.ts:88 — Missing error handling' | ✓ |
| Verdict + count only | e.g., 'REQUEST CHANGES — 3 issues found. See inline comments for details.' More concise, pushes details to inline. | |
| You decide | Let the planner pick based on what works best for developers. | |

**User's choice:** Verdict + count + list
**Notes:** None

---

## Comment body detail

| Option | Description | Selected |
|--------|-------------|----------|
| Full context (Recommended) | Severity badge + quote + explanation + optional suggestion. Developer sees everything in one comment. | ✓ |
| Minimal | Severity + explanation only. Cleaner but loses source context and fix hints. | |
| You decide | Let the planner choose based on developer experience best practices. | |

**User's choice:** Full context (Recommended)
**Notes:** None

---

| Option | Description | Selected |
|--------|-------------|----------|
| Emoji badges | e.g., '🔴 P0 Critical', '🟠 P1 High', '🟡 P2 Medium'. Visual, scannable, common in code review tools. | ✓ |
| Text labels only | e.g., 'P0 (Critical)', 'P1 (High)'. Simpler, no emoji rendering issues across platforms. | |
| You decide | Let the planner pick based on GitHub rendering support. | |

**User's choice:** Emoji badges
**Notes:** None

---

| Option | Description | Selected |
|--------|-------------|----------|
| Code block | Show suggestion in a fenced code block. Easy to copy-paste, visually distinct from explanation. | ✓ |
| Inline text | Part of the comment body. Less visual distinction but simpler. | |
| You decide | Let the planner decide based on what reads best. | |

**User's choice:** Code block
**Notes:** None

---

## Summary fallback content

| Option | Description | Selected |
|--------|-------------|----------|
| Full summary with all findings (Recommended) | Include all findings in the summary comment — file, line, severity, explanation, suggestion. Developer sees everything in one comment. | ✓ |
| Condensed list | Just file + line + severity per finding. More concise but loses details — developer needs to check diff manually. | |
| You decide | Let the planner choose based on what ensures no findings are lost. | |

**User's choice:** Full summary with all findings (Recommended)
**Notes:** None

---

| Option | Description | Selected |
|--------|-------------|----------|
| Markdown table | e.g., '| Severity | File | Line | Issue | Suggestion |'. Structured, scannable, easy to compare findings. | ✓ |
| Bulleted list | e.g., '- 🔴 P0 in auth.ts:15 — Token not refreshed\n  Suggestion: ...'. More readable for long descriptions. | |
| You decide | Let the planner pick based on what renders best in GitHub. | |

**User's choice:** Markdown table
**Notes:** None

---

## Batch posting approach

| Option | Description | Selected |
|--------|-------------|----------|
| Single review API call (Recommended) | All findings posted as one atomic review. Cleaner, fewer API calls, atomic approve/request-changes. GitHub handles the batching internally. | ✓ |
| File-grouped batches | Group findings by file, post one review per file. Useful for very large PRs with many findings across many files. | |
| You decide | Let the planner choose based on GitHub API limits and PR size patterns. | |

**User's choice:** Single review API call (Recommended)
**Notes:** None

---

| Option | Description | Selected |
|--------|-------------|----------|
| Immediate fallback (Recommended) | On first 422, abort the entire review and post consolidated summary. Simplest, ensures no findings lost. | ✓ |
| Retry without offending line | Remove the offending comment, retry with remaining. More complex but preserves most inline comments. | |
| You decide | Let the planner choose based on what's most reliable. | |

**User's choice:** Immediate fallback (Recommended)
**Notes:** None

---

## the agent's Discretion

- File structure (lib/review/poster.ts, lib/review/formatter.ts, etc.) — left to planner's discretion
- Exact emoji mappings and Markdown table formatting details — left to planner's discretion
- Integration point into processWebhookBackground — left to planner's discretion

## Deferred Ideas

None — discussion stayed within phase scope.
