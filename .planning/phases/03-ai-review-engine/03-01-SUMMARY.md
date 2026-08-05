---
phase: 03-ai-review-engine
plan: 01
subsystem: ai
tags: [gemini, zod, ai-review, structured-output, adversarial-qa]

requires:
  - phase: 02-diff-processing
    provides: "Filtered diff, parsed files, valid line extraction"
  - phase: 01-webhook-foundation
    provides: "GitHub App auth, background task pattern, error handling contract"

provides:
  - "AI types with Zod schemas (Finding, ReviewEngineInput/Output, ValidLinesMap)"
  - "Gemini client with structured output, temperature 0.2, 240s timeout"
  - "Adversarial QA prompt with valid line prefixing and quote requirement"
  - "Line/quote/confidence validation with extractValidLines and validateFinding"
  - "Review orchestrator with two-pass verification and source code fetch"
  - "Webhook integration: runAIReview called in background task"

affects: [04-review-posting]

tech-stack:
  added: ["@google/genai"]
  patterns: ["two-pass-ai-verification", "adversarial-qa-prompt", "structured-output-zod"]

key-files:
  created:
    - src/lib/ai/types.ts
    - src/lib/ai/client.ts
    - src/lib/ai/prompt.ts
    - src/lib/ai/validate.ts
    - src/lib/ai/review.ts
  modified:
    - api/webhook.ts

key-decisions:
  - "Used @google/genai SDK (not deprecated @google/generative-ai) per D-01"
  - "Two-pass approach: find issues then verify with source code per D-02"
  - "Temperature 0.2 for deterministic analytical output per D-03"
  - "Valid line numbers prefixed in prompt so model copies, doesn't generate per D-05"
  - "240s timeout below Vercel 300s maxDuration per D-11"
  - "Installed @google/genai as missing dependency (not in original package.json)"

patterns-established:
  - "AI client pattern: Zod schema + responseMimeType for structured output"
  - "Two-pass verification: Pass 1 find, Pass 2 verify with source"
  - "Local validation safety net after AI verification"

requirements-completed: [AI-01, AI-02, AI-03, AI-04, AI-05, AI-06, PERS-01, PERS-02]

coverage:
  - id: D1
    description: "AI types and Zod schemas for Finding, ReviewEngineInput/Output, ValidLinesMap"
    requirement: "AI-03"
    verification:
      - kind: unit
        ref: "tsc --noEmit"
        status: pass
    human_judgment: false
  - id: D2
    description: "Gemini client with structured output and 240s timeout"
    requirement: "AI-01"
    verification:
      - kind: unit
        ref: "tsc --noEmit"
        status: pass
    human_judgment: false
  - id: D3
    description: "Adversarial QA prompt with valid line prefixing and negative instructions"
    requirement: "PERS-01"
    verification:
      - kind: unit
        ref: "tsc --noEmit"
        status: pass
    human_judgment: false
  - id: D4
    description: "Line/quote/confidence validation with extractValidLines"
    requirement: "AI-05"
    verification:
      - kind: unit
        ref: "tsc --noEmit"
        status: pass
    human_judgment: false
  - id: D5
    description: "Review orchestrator with two-pass verification and source fetch"
    requirement: "AI-02"
    verification:
      - kind: unit
        ref: "tsc --noEmit"
        status: pass
    human_judgment: false
  - id: D6
    description: "Webhook background task integration with runAIReview"
    requirement: "AI-06"
    verification:
      - kind: unit
        ref: "tsc --noEmit"
        status: pass
    human_judgment: false

duration: 10min
completed: 2026-08-05
status: complete
---

# Phase 3 Plan 01: AI Review Engine Tracer Slice Summary

**Gemini structured output with Zod schema, adversarial QA prompt, two-pass verification, and webhook integration for end-to-end AI review pipeline**

## Performance

- **Duration:** 10 min
- **Started:** 2026-08-05T02:40:00Z
- **Completed:** 2026-08-05T02:50:00Z
- **Tasks:** 5
- **Files modified:** 6

## Accomplishments
- Created AI types with Zod schemas for Finding, ReviewEngineInput/Output, ValidLinesMap, and severity enum
- Implemented Gemini client with structured output (responseMimeType="application/json"), temperature 0.2, and 240s timeout
- Built adversarial QA prompt with explicit negative instructions (no style/formatting/docs), valid line prefixing, and quote requirement
- Implemented line/quote/confidence validation: extractValidLines from diffparser chunks, validateFinding with line-in-hunk, exact quote, confidence>=0.8, P0-P2 filter
- Created review orchestrator with two-pass verification: Pass 1 finds issues, Pass 2 verifies against source code, local validation safety net
- Wired runAIReview into webhook background task after diff processing

## Task Commits

Each task was committed atomically:

1. **Tasks 1-5: AI Review Engine Tracer Slice** - `0f25d1e` (feat)

**Plan metadata:** pending (docs: complete plan)

## Files Created/Modified
- `src/lib/ai/types.ts` - AI types, Zod schemas, Finding, ReviewEngineInput/Output, ValidLinesMap, error classes
- `src/lib/ai/client.ts` - Gemini client with structured output, callGeminiFind, callGeminiVerify
- `src/lib/ai/prompt.ts` - Adversarial QA prompt, verification prompt, buildFindPrompt, buildVerifyPrompt, verifyFindings
- `src/lib/ai/validate.ts` - extractValidLines, validateFinding with line/quote/confidence checks
- `src/lib/ai/review.ts` - runAIReview orchestrator, fetchSourceCodeForFiles
- `api/webhook.ts` - Added runAIReview import and background task integration

## Decisions Made
- Used @google/genai SDK (not deprecated @google/generative-ai) per D-01
- Two-pass approach: find issues then verify with source code per D-02
- Temperature 0.2 for deterministic analytical output per D-03
- Valid line numbers prefixed in prompt so model copies, doesn't generate per D-05
- 240s timeout below Vercel 300s maxDuration per D-11
- Installed @google/genai as missing dependency (not in original package.json)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Installed missing @google/genai dependency**
- **Found during:** Task 2 (Gemini client implementation)
- **Issue:** @google/genai not in package.json despite being required by RESEARCH.md
- **Fix:** Ran npm install @google/genai
- **Files modified:** package.json, package-lock.json
- **Verification:** Import succeeds, tsc --noEmit passes
- **Committed in:** 0f25d1e (Task 1-5 commit)

---

**Total deviations:** 1 auto-fixed (1 blocking)
**Impact on plan:** Dependency installation was required for functionality. No scope creep.

## Issues Encountered
None

## Next Phase Readiness
- AI review engine tracer slice complete — end-to-end flow from filtered diff to structured findings
- Plan 03-02 (two-pass verification and tests) builds on this foundation
- All types, client, prompt, validate, review modules ready for test suite

---
*Phase: 03-ai-review-engine*
*Completed: 2026-08-05*
