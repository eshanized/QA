# Stack Research

**Domain:** AI-powered GitHub code review bot (Vercel Serverless)
**Researched:** 2026-08-04
**Confidence:** HIGH

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| TypeScript | ^5.3+ | Language | Type safety for structured review payloads, Octokit type inference, Gemini schema definitions. Node.js ecosystem standard. |
| Node.js | 20.x (LTS) | Runtime | Vercel default runtime. Node 20 is current LTS with broad library support. Avoid Node 22 — `@google/genai` SDK 3.0 will require it but is not released yet. |
| Vercel Functions | — | Hosting | Zero-ops serverless. Web Handler API (`Request`/`Response`) works without Next.js. `api/` directory auto-deploys as serverless functions. Fluid Compute enabled by default. |
| `@google/genai` | ^2.15.0 | Gemini API client | **CRITICAL: replaces `@google/generative-ai` (deprecated, EOL Aug 2025).** The new unified SDK. Supports `responseFormat` with Zod schemas for structured JSON output. Zero-dependency. 17M+ weekly downloads. |
| `@octokit/rest` | ^22.0.1 | GitHub REST API | Official GitHub API client. Provides `pulls.createReview()` for batched inline comments, `repos.getContents()` for file context, full TypeScript types. |
| `@octokit/auth-app` | ^8.3.0 | GitHub App authentication | Handles JWT creation, installation token caching (up to 15K tokens), and token refresh. Required for GitHub App auth flow. |
| `@octokit/webhooks-methods` | ^6.0.0 | Webhook HMAC verification | Standalone `verify()` function — lightweight, no middleware overhead. Zero dependencies. Works with raw body strings. |

### Supporting Libraries

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `diffparser` | ^2.0.1 | Parse unified diffs | Always — extracts file paths, line numbers, and `position` values for GitHub Comments API. Preferred over `parse-diff` because it provides `position` field needed for `line`/`side` parameters. |
| `zod` | ^3.23+ | Schema validation | When defining structured Gemini output schemas. `@google/genai` accepts Zod schemas directly via `responseFormat`. Also validates webhook payloads and review output. |
| `@vercel/functions` | latest | `waitUntil()` helper | When you need post-response work (logging, metrics). Optional for v1 — the main review must complete before response anyway. |

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| `tsx` | TypeScript execution | Run `api/` handlers locally without build step. `npx tsx api/webhook.ts` |
| `vitest` | Testing | Fast, ESM-native. Mock Octokit and Gemini clients for unit tests. |
| `esbuild` | Bundling | Vercel uses esbuild internally. For local testing, bundle with `npx esbuild api/webhook.ts --bundle --platform=node --outfile=dist/webhook.js` |
| `@types/node` | Node.js types | Required for TypeScript compilation. Use `^20.x` to match runtime. |
| `typescript` | Compiler | `^5.3+` for latest TypeScript features. |

## Installation

```bash
# Core dependencies
npm install @google/genai @octokit/rest @octokit/auth-app @octokit/webhooks-methods diffparser zod

# Dev dependencies
npm install -D typescript @types/node tsx vitest esbuild
```

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| `@google/genai` ^2.15.0 | `@google/generative-ai` ^0.24.1 | **NEVER.** Deprecated, EOL Aug 31 2025. No new features. No Gemini 2.0+ support. |
| `@google/genai` ^2.15.0 | Anthropic SDK (`@anthropic-ai/sdk`) | If switching to Claude. 2x cost ($3/M tokens vs $1.25/M). 200K context vs 2M. Only if Gemini quality is insufficient. |
| `diffparser` ^2.0.1 | `parse-diff` ^0.12.0 | If you do not need `position` values for GitHub API. `parse-diff` is simpler but lacks the position field. |
| `@octokit/webhooks-methods` | Raw `crypto.createHmac` | If you want zero dependencies and understand HMAC-SHA256. Both are equivalent; `@octokit/webhooks-methods` is cleaner. |
| `@octokit/rest` ^22.0.1 | Raw `fetch` to GitHub API | Never for this project. Octokit provides type safety, retry logic, and handles auth token injection automatically. |
| Vercel Functions (no framework) | Next.js App Router | Only if you need a frontend dashboard. For a pure webhook bot, Next.js adds unnecessary complexity and bundle size. |
| `zod` ^3.23+ | Manual JSON Schema objects | Never. Zod schemas are accepted directly by `@google/genai` and provide runtime validation + TypeScript inference. |

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| `@google/generative-ai` | Deprecated since late 2024. EOL Aug 31 2025. No Gemini 2.0+ features. Will break. | `@google/genai` ^2.15.0 |
| `probot` | Heavy framework for a single-endpoint webhook handler. Adds unnecessary abstraction. | Direct `@octokit/webhooks-methods` + `@octokit/rest` |
| `@octokit/webhooks` (full package) | Overkill — includes event routing, middleware, and logging you do not need. The `verify()` method from `webhooks-methods` is sufficient. | `@octokit/webhooks-methods` ^6.0.0 |
| `express` | Vercel Functions use Web Handler API (`Request`/`Response`), not Express middleware. Express adds bundle bloat and is incompatible with Vercel's handler model. | Native Web API handlers |
| `node-fetch` or `undici` | Node.js 20 has native `fetch`. Vercel Functions run on Node 20. No polyfill needed. | Native `fetch` |
| `@google/generative-language` | Legacy SDK, not for Gemini. Different API entirely. | `@google/genai` |
| Edge Runtime | 30-second hard cap. Gemini API calls + GitHub API calls will exceed this. | Node.js runtime (default) |

## Stack Patterns by Variant

**If the PR diff is small (under 10K tokens):**
- Send the full filtered diff to Gemini with the adversarial QA prompt.
- No context fetching needed.
- Fastest path — review completes in under 10 seconds.

**If the PR diff is medium (10K-30K tokens):**
- Send the filtered diff plus targeted file context for files with complex logic.
- Use `repos.getContents()` to fetch surrounding code for context.
- Review completes in 15-30 seconds.

**If the PR diff is large (30K+ tokens, rare):**
- Truncate aggressively. Prioritize added/removed lines over context lines.
- Use Gemini's 2M token context window as a safety net.
- May approach Vercel timeout limits — set `maxDuration: 60` in vercel.json.

**If inline comments fail (GitHub 422):**
- Catch the error per-comment.
- Collect failed comments into a consolidated summary posted via `issues.createComment()`.
- Never silently drop feedback.

## Version Compatibility

| Package A | Compatible With | Notes |
|-----------|-----------------|-------|
| `@google/genai` ^2.15.0 | Node.js 20+ | v3.0 will require Node 22+. Pin `< 3.0.0` for now. |
| `@octokit/rest` ^22.0.1 | `@octokit/auth-app` ^8.x | Same major version family. Compatible. |
| `@octokit/auth-app` ^8.3.0 | Node.js 20+ | Requires `moduleResolution: "node16"` in tsconfig. |
| `@octokit/webhooks-methods` ^6.0.0 | Node.js 20+ | v6.0 dropped Node 18 support. |
| `diffparser` ^2.0.1 | Any | Zero dependencies. Works everywhere. |
| `zod` ^3.23+ | TypeScript 5.0+ | Required for `@google/genai` schema integration. |

## Critical SDK Migration Note

The PROJECT.md specifies `@google/generative-ai` as the Gemini SDK. **This SDK is deprecated and will reach end-of-life on August 31, 2025.** The replacement is `@google/genai` (the Google GenAI SDK).

**Migration summary:**
```typescript
// OLD (deprecated — do not use)
import { GoogleGenerativeAI } from "@google/generative-ai";
const genAI = new GoogleGenerativeAI(API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-1.5-pro" });
const result = await model.generateContent(prompt);

// NEW (use this)
import { GoogleGenAI } from "@google/genai";
const ai = new GoogleGenAI({ apiKey: API_KEY });
const result = await ai.models.generateContent({
  model: "gemini-1.5-pro",
  contents: prompt,
  config: {
    responseMimeType: "application/json",
    responseSchema: { /* Zod schema or JSON Schema */ },
  },
});
```

**Key differences:**
- Single `GoogleGenAI` client instead of `GoogleGenerativeAI` + separate managers
- `config.responseFormat` replaces `responseMimeType` + `responseSchema`
- Zod schemas accepted directly (no manual JSON Schema conversion)
- `ai.models.generateContent()` instead of `model.generateContent()`

## Sources

- npmjs.com `@google/generative-ai` — deprecated notice confirmed (EOL Aug 31 2025)
- npmjs.com `@google/genai` v2.15.0 — current version, 17M+ weekly downloads
- ai.google.dev/gemini-api/docs/migrate — official migration guide
- ai.google.dev/gemini-api/docs/structured-output — structured output with Zod/JSON Schema
- npmjs.com `@octokit/rest` v22.0.1 — latest version
- npmjs.com `@octokit/auth-app` v8.3.0 — latest version, GitHub App auth
- npmjs.com `@octokit/webhooks-methods` v6.0.0 — standalone HMAC verification
- npmjs.com `diffparser` v2.0.1 — diff parser with `position` field
- Vercel docs: Functions limitations, max duration, Fluid Compute
- GitHub docs: Webhook signature validation, PR review comments API
- Confidence: HIGH — all versions verified against npm registry and official docs

---
*Stack research for: AI GitHub Code Review Bot*
*Researched: 2026-08-04*
