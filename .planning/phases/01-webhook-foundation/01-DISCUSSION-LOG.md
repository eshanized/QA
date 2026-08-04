# Phase 1: Webhook Foundation - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-08-04
**Phase:** 1-Webhook Foundation
**Areas discussed:** Response timing strategy

---

## Response Timing Strategy

### Webhook Response Timing

| Option | Description | Selected |
|--------|-------------|----------|
| Respond immediately, process async (Recommended) | Return 2xx immediately after HMAC verification, then run review in a Vercel background task. GitHub won't redeliver. Risk: background task may be killed on free tier. | ✓ |
| Process synchronously, respond when done | Run the full review synchronously, return 2xx when done. Simple code. Risk: GitHub redelivers if response takes >10s. | |
| Fluid Compute (Vercel Pro) | Return 2xx immediately, use Vercel Fluid Compute for background processing. More reliable than raw background tasks, but newer API. | |

**User's choice:** Respond immediately, process async (Recommended)
**Notes:** User selected the recommended option without modification.

### Async Processing Mechanism

| Option | Description | Selected |
|--------|-------------|----------|
| Vercel background task API (Recommended) | Use Vercel's unstable_recrawlBackgroundTask or waitUntil() to run the review after responding. Simple, built-in. Risk: may be killed on free tier if function is terminated. | ✓ |
| Fire-and-forget promise | Fork the review as a detached promise within the handler. Simple but no Vercel guarantees — function may die mid-review. | |
| External queue service | Queue the review to an external service (Redis Queue, Inngest, Trigger.dev). Reliable but adds infrastructure and cost. | |

**User's choice:** Vercel background task API (Recommended)
**Notes:** User selected the recommended option without modification.

### Background Task Failure Handling

| Option | Description | Selected |
|--------|-------------|----------|
| Accept loss, re-trigger manually (Recommended) | If the background task is killed or crashes, the review is lost. Developer can re-open the PR to trigger a new review. Simplest approach. | |
| Retry mechanism | If the review fails, store the webhook payload and retry via a cron job or external queue. Adds complexity but ensures delivery. | |
| Graceful degradation comment | Post a comment like 'QA Bot started review but was interrupted' so the developer knows something went wrong, even if the review is lost. | |

**User's choice:** Accept loss, re-trigger manually (Recommended)
**Notes:** User selected the recommended option — minimal v1, retry can be added later.

### Pre-2xx Work Scope

| Option | Description | Selected |
|--------|-------------|----------|
| Minimal ack (verify + filter only) (Recommended) | Verify HMAC + check event type + check action=opened → return 2xx. Then background the full review. Fastest response time. | |
| Verify + authenticate before ack | Verify HMAC + authenticate as GitHub App + fetch installation token → return 2xx. Slower response but ensures auth is ready before background starts. | |

**User's choice:** Minimal ack (verify + filter only) (Recommended)
**Notes:** User chose fastest possible response time. Auth happens inside background task.

---

## the agent's Discretion

- File structure (lib/github.ts, api/webhook.ts, etc.)
- TypeScript configuration beyond moduleResolution: "node16"
- Auth token caching strategy (D-08)
- Raw body capture approach (D-07)

## Deferred Ideas

None — discussion stayed within phase scope.
