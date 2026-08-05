---
phase: 04-review-posting
plan: 02
subsystem: api
tags: [github-api, fallback, 422-error, summary-table, reliability]

# Dependency graph
requires:
  - phase: 04-review-posting
    provides: postReview() with atomic review posting from Plan 01
  - phase: 03-ai-review-engine
    provides: ReviewEngineOutput with Finding[] and verdict
provides:
  - buildSummaryTable() for D-08 format Markdown summary table
  - 422 error fallback path via issues.createComment()
  - Guaranteed finding surfacing — inline (success) or summary (422)
affects: [04-review-posting]

# Tech tracking
tech-stack:
  added: []
  patterns: [422-fallback-to-comment, summary-table-d08]

key-files:
  created:
    - src/lib/review/summary.ts
  modified:
    - src/lib/review/poster.ts
    - src/__tests__/review-poster.test.ts

key-decisions:
  - "422 fallback uses issues.createComment() — different endpoint than createReview"
  - "Summary table follows D-08 format: Severity | File | Line | Issue | Suggestion"
  - "Non-422 errors re-thrown immediately, not swallowed"

patterns-established:
  - "422 fallback pattern: catch → build summary → issues.createComment with header"
  - "Missing suggestion displayed as em-dash in summary table"

requirements-completed: [REV-04, REV-05]

# Coverage metadata
coverage:
  - id: D1
    description: "buildSummaryTable produces D-08 format Markdown table with header and rows"
    requirement: REV-04
    verification:
      - kind: unit
        ref: "src/__tests__/review-poster.test.ts#buildSummaryTable"
        status: pass
    human_judgment: false
  - id: D2
    description: "postReview falls back to issues.createComment with summary table on 422 error"
    requirement: REV-04
    verification:
      - kind: unit
        ref: "src/__tests__/review-poster.test.ts#postReview 422 fallback"
        status: pass
    human_judgment: false
  - id: D3
    description: "All findings guaranteed to surface — inline on success, summary on 422"
    requirement: REV-05
    verification:
      - kind: unit
        ref: "src/__tests__/review-poster.test.ts#surfaces ALL findings"
        status: pass
    human_judgment: false

# Metrics
duration: 2min
completed: 2026-08-05
status: complete
---

# Phase 4 Plan 02: Summary Fallback Summary

**buildSummaryTable() for D-08 Markdown table with 422 error fallback to issues.createComment() — every finding guaranteed to surface**

## Performance

- **Duration:** 2 min
- **Started:** 2026-08-05T03:36:38Z
- **Completed:** 2026-08-05T03:39:22Z
- **Tasks:** 2
- **Files modified:** 3

## Accomplishments
- Created summary.ts with buildSummaryTable() producing D-08 format Markdown table
- Added 422 error catch in postReview() with immediate fallback to issues.createComment()
- Non-422 errors re-thrown, not swallowed
- All findings guaranteed to surface — inline (success) or summary (422)
- Added comprehensive test suite: 20 tests covering all formatter, poster, summary, and fallback behaviors
- Full vitest suite passes (138 tests, 13 files, no regressions)

## Task Commits

Each task was committed atomically:

1. **Task 1: Summary fallback module with 422 catch** - `5912381` (feat)
2. **Task 2: Full suite verification** - `a01e72c` (test)

## Files Created/Modified
- `src/lib/review/summary.ts` - buildSummaryTable() for D-08 format Markdown summary table
- `src/lib/review/poster.ts` - Added 422 error catch with fallback to issues.createComment()
- `src/__tests__/review-poster.test.ts` - Added buildSummaryTable tests and 422 fallback tests

## Decisions Made
- 422 fallback uses issues.createComment() — different endpoint than createReview
- Summary table follows D-08 format: Severity | File | Line | Issue | Suggestion
- Non-422 errors re-thrown immediately, not swallowed
- Missing suggestion displayed as em-dash in summary table

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None - all tests passed on first run after implementation.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Review posting reliability contract complete
- Plan 04-02 delivers REV-04 (422 fallback) and REV-05 (never silently drops)
- All five REV requirements (REV-01 through REV-05) now have dedicated test coverage
- Full phase 04 review-posting is complete — ready for verification

## Self-Check: PASSED

- [x] summary.ts exists
- [x] poster.ts exists
- [x] review-poster.test.ts exists
- [x] Commit 5912381 exists
- [x] Commit a01e72c exists
- [x] SUMMARY exists on disk
- [x] All 138 tests pass

---
*Phase: 04-review-posting*
*Completed: 2026-08-05*
