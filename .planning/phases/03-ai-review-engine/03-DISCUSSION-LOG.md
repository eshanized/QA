# Phase 3: AI Review Engine - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-08-04
**Phase:** 3-AI Review Engine
**Areas discussed:** AI Prompt & Structured Output, Line Mapping & Validation, Confidence Filtering & Quality, Integration & Error Handling

---

## AI Prompt & Structured Output

| Option | Description | Selected |
|--------|-------------|----------|
| Zod + responseFormat (recommended) | Use @google/genai with responseFormat + Zod schema for guaranteed JSON output. Research recommends this approach. | ✓ |
| Legacy generative-ai SDK | Use legacy @google/generative-ai with responseMimeType + manual JSON Schema. Deprecated SDK, EOL Aug 2025. | |
| Free-text + parsing | Let the model generate free-form text and parse with regex/JSON extraction. High risk of malformed output. | |

**User's choice:** Zod + responseFormat (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Single comprehensive prompt | Single comprehensive prompt with adversarial QA persona, structured output schema, and full diff. Simpler but may hit token limits on large PRs. | |
| Two-pass with verification (recommended) | Two-pass: first pass finds issues, second pass validates each finding against source code (quote requirement). Research shows this catches hallucinations. | ✓ |
| Chunked multi-call | Chunk large diffs into multiple calls, merge results. Handles large PRs but adds complexity and cost. | |

**User's choice:** Two-pass with verification (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Temperature 0.1-0.3 (recommended) | Low temperature (0.1-0.3) for deterministic, analytical output. Research recommends this for code review to reduce style suggestions. | ✓ |
| Temperature 0.5-0.7 | Higher temperature (0.5-0.7) for more creative analysis. Risk of style noise and hallucinations. | |
| Agent decides | Leave to agent discretion — planner can tune based on testing. | |

**User's choice:** Temperature 0.1-0.3 (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| file, line, severity, comment, quote (recommended) | Each finding includes: file, line, severity (P0-P3), comment, and required quote (exact source line demonstrating the issue). Quote requirement catches hallucinations. | |
| file, line, severity, comment | Minimal schema: file, line, severity, comment. Simpler but no quote for hallucination detection. | |
| file, line, severity, comment, quote, confidence, suggestion | Add confidence score (0-1) and suggestion (optional fix). More metadata but more tokens. | ✓ |

**User's choice:** file, line, severity, comment, quote, confidence, suggestion

---

## Line Mapping & Validation

| Option | Description | Selected |
|--------|-------------|----------|
| Prefix valid lines in prompt (recommended) | Parse the unified diff to extract ALL valid line numbers per file (from hunk headers + context). Pass this map to the prompt so the model copies line numbers rather than generating them. | ✓ |
| Post-hoc validation only | Let the model generate line numbers, then validate each finding against the parsed diff map before posting. Filters hallucinations post-hoc. | |
| Both prompt prefix + validation | Both: provide valid line map in prompt AND validate output. Maximum safety, more tokens in prompt. | |

**User's choice:** Prefix valid lines in prompt (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Strict validation + fallback (recommended) | Validate every finding against the parsed diff map. Reject findings on lines not in hunk boundaries. Fall back to summary comment for rejected findings (never drop). | ✓ |
| Validate on 422 only | Only validate if GitHub API returns 422. Simpler but risks partial review failures. | |
| No validation | Trust the model output. High risk of silent 422 failures. | |

**User's choice:** Strict validation + fallback (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Quote required, exact match validated (recommended) | Require the model to quote the exact source line in its finding. If the quote doesn't match the actual source at that line, reject the finding. | ✓ |
| Quote required, existence only | Model provides quote, but only check if it exists (not exact match). Lighter validation. | |
| No quote requirement | No quote requirement. Relies on line validation only. | |

**User's choice:** Quote required, exact match validated (recommended)

---

## Confidence Filtering & Quality

| Option | Description | Selected |
|--------|-------------|----------|
| Confidence threshold (e.g., >= 0.8) | Filter by confidence score threshold (e.g., >= 0.8). Model outputs confidence per finding. Simple, uses the schema field the user chose. | |
| Quote match + confidence threshold (recommended) | Only accept findings where the model quotes an exact source line AND confidence is high. Dual gate. | ✓ |
| Second-pass verification LLM call | Use a second LLM call to verify each finding against the original code. Research shows this catches ~50% hallucinations. Higher cost. | |

**User's choice:** Quote match + confidence threshold (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Explicit negative instructions in prompt (recommended) | Explicit negative instructions in prompt: "DO NOT report code style, formatting, naming conventions, documentation quality, or any aesthetic concerns. ONLY report issues where the code can break, produce wrong results, or create security vulnerabilities." | ✓ |
| Post-processing style filter | Add post-processing filter: reject findings with severity=info or category=style/maintainability/documentation. | |
| Both prompt + post-filter | Both: negative prompt instructions AND post-processing filter. Defense in depth. | |

**User's choice:** Explicit negative instructions in prompt (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| P0-P2 only (recommended) | P0 (critical - security vuln, data loss), P1 (high - logic bug, race condition), P2 (medium - edge case, missing error handling), P3 (low - potential issue). Accept P0-P2, drop P3. | ✓ |
| P0-P1 only | Only P0 and P1 - critical and high severity. Most aggressive filtering. | |
| All P0-P3 | Accept all severities P0-P3. Let the developer decide. | |

**User's choice:** P0-P2 only (recommended)

---

## Integration & Error Handling

| Option | Description | Selected |
|--------|-------------|----------|
| Sequential in background task (recommended) | The Phase 2 background task (processWebhookBackground) calls the AI engine after diff processing, then passes findings to review poster. Single sequential flow in the background task. | ✓ |
| Separate async AI step | AI review runs in a separate background call after diff processing returns. More complex but allows independent retries. | |
| Synchronous in handler | AI review runs synchronously in the webhook handler before returning 2xx. Risk of timeout. | |

**User's choice:** Sequential in background task (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Gemini timeout 240s + PR comment on timeout (recommended) | Set Gemini timeout to 240s (below Vercel's 300s maxDuration). On timeout, post PR comment explaining the review timed out, return 2xx to GitHub. | ✓ |
| Gemini timeout 300s (matches Vercel) | Use same 300s timeout as Vercel. Risk of function timeout before we can post error comment. | |
| No timeout (risky) | No explicit timeout. Let Vercel kill the function. | |

**User's choice:** Gemini timeout 240s + PR comment on timeout (recommended)

---

| Option | Description | Selected |
|--------|-------------|----------|
| Zod validation + PR comment on failure (recommended) | Zod schema validation on AI output. If validation fails, post PR comment: "AI returned malformed response — review could not complete." Return 2xx to GitHub. | ✓ |
| One retry + error comment | Retry the AI call once with a stricter prompt. If still fails, post error comment. | |
| Silent failure (violates ERR-01) | Log the error silently, return 2xx. No PR comment. | |

**User's choice:** Zod validation + PR comment on failure (recommended)

---

## the agent's Discretion

- File structure (lib/ai/client.ts, lib/ai/prompt.ts, lib/ai/schema.ts, lib/ai/review.ts) — left to planner
- Exact confidence threshold (0.8) and severity cutoff (P0-P2) — config values planner can tune
- Two-pass prompt templates and exact adversarial QA wording — planner's discretion guided by constraints

## Deferred Ideas

None — discussion stayed within phase scope.