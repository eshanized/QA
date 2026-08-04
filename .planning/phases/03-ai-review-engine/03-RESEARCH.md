# Phase 3: AI Review Engine - Research

**Researched:** 2026-08-04
**Confidence:** HIGH

## Executive Summary

Phase 3 builds the AI Review Engine that transforms filtered PR diffs (from Phase 2) into structured, high-confidence QA findings with accurate line references. The engine uses Gemini 1.5 Pro via the `@google/genai` SDK with structured output (Zod schema), implements a two-pass verification approach to prevent hallucinated line numbers, and integrates into the existing background task pipeline.

Key architectural decisions from CONTEXT.md:
- `@google/genai` SDK with `responseFormat` + Zod schema (D-01)
- Two-pass: find issues → verify each with exact quote matching (D-02)
- Temperature 0.1-0.3 for deterministic output (D-03)
- Schema: file, line, severity, comment, quote, confidence, suggestion (D-04)
- Prefix valid line numbers from diff hunk boundaries in prompt (D-05)
- Strict validation against diff map + fallback to summary comment (D-06)
- Exact quote match required (D-07)
- Filter: quote match + confidence ≥0.8 + severity P0-P2 only (D-08)
- Explicit negative prompt instructions (no style/formatting/docs) (D-09)
- Sequential in background task after diff processing (D-10)
- Gemini timeout 240s < Vercel 300s maxDuration (D-11)
- Zod validation on output + PR comment on failure (D-12)

## Component Architecture

### 3.1 AI Client (`lib/ai/client.ts`)

**Purpose:** Initialize and configure the Gemini client with structured output.

**Implementation:**
```typescript
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

const ai = new GoogleGenAI({ 
  apiKey: process.env.GEMINI_API_KEY! 
});

export const FindingSchema = z.object({
  file: z.string().describe("Relative file path from repo root"),
  line: z.number().int().positive().describe("Line number in the new version of the file"),
  severity: z.enum(["P0", "P1", "P2", "P3"]).describe("P0=critical, P1=high, P2=medium, P3=low"),
  comment: z.string().describe("Clear explanation of the issue"),
  quote: z.string().describe("Exact source line from the diff demonstrating the issue"),
  confidence: z.number().min(0).max(1).describe("Confidence score 0-1"),
  suggestion: z.string().optional().describe("Optional suggested fix"),
});

export const ReviewResponseSchema = z.object({
  findings: z.array(FindingSchema),
  summary: z.string().describe("One-line overall assessment"),
  verdict: z.enum(["APPROVE", "REQUEST_CHANGES"]).describe("Overall review verdict"),
});

export async function callGeminiReview(
  prompt: string,
  diff: string,
  validLinesMap: Map<string, number[]>
): Promise<z.infer<typeof ReviewResponseSchema>> {
  const fullPrompt = `${prompt}\n\n## Valid Line Numbers (reference only - copy from these):\n${formatValidLinesMap(validLinesMap)}\n\n## Diff to Review:\n\`\`\`diff\n${diff}\n\`\`\``;
  
  const result = await ai.models.generateContent({
    model: process.env.AI_MODEL || "gemini-1.5-pro",
    contents: fullPrompt,
    config: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: ReviewResponseSchema,
    },
    // D-11: Timeout hierarchy - Gemini 240s < Vercel 300s
    timeout: 240_000,
  });
  
  return ReviewResponseSchema.parse(JSON.parse(result.text ?? "{}"));
}

function formatValidLinesMap(map: Map<string, number[]>): string {
  return Array.from(map.entries())
    .map(([file, lines]) => `${file}: ${lines.sort((a,b)=>a-b).join(", ")}`)
    .join("\n");
}
```

**Key Points:**
- Uses `@google/genai` v2.15.0+ (not deprecated `@google/generative-ai`)
- Zod schema passed directly via `responseSchema` — no manual JSON Schema conversion
- Temperature 0.2 (within 0.1-0.3 range per D-03)
- 240s timeout (D-11)
- Returns validated, typed output

---

### 3.2 Adversarial QA Prompt (`lib/ai/prompt.ts`)

**Purpose:** Construct the two-pass prompt system.

**Pass 1 — Find Issues:**
```typescript
export const ADVERSARIAL_QA_PROMPT = `You are an adversarial Senior QA Engineer. Your ONLY job is to find logic bugs, race conditions, edge cases, missing error handling, and security vulnerabilities in the provided code diff.

## Rules — VIOLATION MEANS YOUR OUTPUT IS DISCARDED:
1. ONLY report issues where code CAN BREAK, produce WRONG RESULTS, or create SECURITY VULNERABILITIES.
2. DO NOT report: code style, formatting, naming conventions, documentation quality, or any aesthetic concerns.
3. DO NOT suggest "best practices" unless they prevent a concrete bug.
4. Each finding MUST include the EXACT source line (quote) from the diff that demonstrates the issue.
5. Only use line numbers from the "Valid Line Numbers" reference list provided.
6. Assign confidence (0-1) based on how certain you are the issue is real and exploitable.
7. Severity: P0=critical (data loss, RCE, auth bypass), P1=high (logic bug, race condition), P2=medium (edge case, missing error handling), P3=low (potential issue).

## Output Format:
Return structured JSON matching the schema. Findings without exact quotes from the provided diff will be rejected.`;

export function buildFindPrompt(diff: string, validLinesMap: Map<string, number[]>): string {
  return `${ADVERSARIAL_QA_PROMPT}\n\n## Valid Line Numbers:\n${formatValidLinesMap(validLinesMap)}\n\n## Diff:\n\`\`\`diff\n${diff}\n\`\`\``;
}
```

**Pass 2 — Verify Findings:**
```typescript
export const VERIFICATION_PROMPT = `You are a verification engineer. For each finding below, verify it against the ORIGINAL SOURCE CODE.

## Rules:
1. Quote the EXACT line from the source code that demonstrates the issue.
2. If you CANNOT find the exact quote in the source, respond with "NOT_PRESENT" for that finding.
3. Do NOT hallucinate — only confirm what exists in the provided source.
4. Return the same JSON schema with verified findings only.

## Original Source Code (per file):
{sourceCodeMap}

## Findings to Verify:
{findingsJson}
`;

export async function verifyFindings(
  findings: Finding[],
  sourceCodeMap: Map<string, string>
): Promise<Finding[]> {
  // Fetch source code for each file from GitHub (using Octokit from Phase 1)
  // Build verification prompt
  // Call Gemini with same structured output
  // Filter to only findings where quote matches source exactly
}
```

**Key Points:**
- Explicit negative instructions prevent style/format suggestions (D-09, Pitfall 7)
- Valid line numbers prefixed in prompt — model copies, doesn't generate (D-05, Pitfall 2)
- Quote requirement catches hallucinations (D-07)
- Two-pass: find → verify with source code (D-02)

---

### 3.3 Line Validation (`lib/ai/validate.ts`)

**Purpose:** Validate every finding against the parsed diff before posting.

```typescript
import { ParsedFile } from "../diff/types.js";

export interface ValidLinesMap {
  [filePath: string]: number[];  // Line numbers in NEW version that are in diff hunks
}

export function extractValidLines(parsedFiles: ParsedFile[]): ValidLinesMap {
  const map: ValidLinesMap = {};
  
  for (const file of parsedFiles) {
    const filePath = file.to || file.from;
    const lines: number[] = [];
    
    for (const chunk of file.chunks) {
      // newStart = first line number in new version
      // newLines = number of lines in new version (including context)
      for (let i = 0; i < chunk.newLines; i++) {
        const lineNum = chunk.newStart + i;
        // Only include lines that are additions or context within the hunk
        // The diffparser position field gives us the exact line in the new file
        lines.push(lineNum);
      }
    }
    
    map[filePath] = [...new Set(lines)].sort((a, b) => a - b);
  }
  
  return map;
}

export function validateFinding(
  finding: Finding,
  validLines: ValidLinesMap,
  sourceCode: string
): { valid: boolean; reason?: string } {
  // D-06: Check line is in valid lines map
  const fileLines = validLines[finding.file];
  if (!fileLines || !fileLines.includes(finding.line)) {
    return { valid: false, reason: `Line ${finding.line} not in diff hunk for ${finding.file}` };
  }
  
  // D-07: Check exact quote match
  const sourceLines = sourceCode.split("\n");
  const actualLine = sourceLines[finding.line - 1]?.trim();
  const expectedQuote = finding.quote.trim();
  
  if (actualLine !== expectedQuote) {
    return { valid: false, reason: `Quote mismatch at ${finding.file}:${finding.line}. Expected: "${expectedQuote}", Got: "${actualLine}"` };
  }
  
  // D-08: Confidence threshold
  if (finding.confidence < 0.8) {
    return { valid: false, reason: `Confidence ${finding.confidence} below threshold 0.8` };
  }
  
  // D-08: Severity filter (P0-P2 only)
  if (finding.severity === "P3") {
    return { valid: false, reason: "Severity P3 filtered out" };
  }
  
  return { valid: true };
}
```

**Key Points:**
- Extracts valid lines from diffparser output (position/newLine fields)
- Validates line numbers against hunk boundaries (D-06, Pitfall 1)
- Exact quote matching against fetched source (D-07, Pitfall 2)
- Confidence ≥0.8 + P0-P2 filter (D-08)

---

### 3.4 Review Engine Orchestrator (`lib/ai/review.ts`)

**Purpose:** Main entry point called from background task.

```typescript
import { createInstallationClient } from "../github/auth.js";
import { ParsedFile } from "../diff/types.js";
import { extractValidLines, validateFinding } from "./validate.js";
import { callGeminiReview, FindingSchema, ReviewResponseSchema } from "./client.js";
import { buildFindPrompt, verifyFindings } from "./prompt.js";

export interface ReviewEngineInput {
  installationId: number;
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string;
  filteredDiff: string;
  parsedFiles: ParsedFile[];
}

export interface ReviewEngineOutput {
  findings: Finding[];
  summary: string;
  verdict: "APPROVE" | "REQUEST_CHANGES";
  truncated: boolean;
}

export async function runAIReview(input: ReviewEngineInput): Promise<ReviewEngineOutput> {
  const { installationId, owner, repo, prNumber, headSha, filteredDiff, parsedFiles } = input;
  
  // D-05: Extract valid line numbers from parsed diff
  const validLinesMap = extractValidLines(parsedFiles);
  
  // Pass 1: Find issues
  const findPrompt = buildFindPrompt(filteredDiff, validLinesMap);
  const initialResponse = await callGeminiReview(findPrompt, filteredDiff, validLinesMap);
  
  // Fetch source code for verification (using GitHub API)
  const octokit = await createInstallationClient(installationId);
  const sourceCodeMap = await fetchSourceCodeForFiles(octokit, owner, repo, headSha, 
    Array.from(new Set(initialResponse.findings.map(f => f.file))));
  
  // Pass 2: Verify findings against source
  const verifiedFindings = await verifyFindings(initialResponse.findings, sourceCodeMap);
  
  // D-06, D-07, D-08: Local validation as safety net
  const finalFindings = verifiedFindings.filter(f => {
    const validation = validateFinding(f, validLinesMap, sourceCodeMap.get(f.file) || "");
    if (!validation.valid) {
      console.log(`Filtered finding: ${validation.reason}`);
      return false;
    }
    return true;
  });
  
  // Determine verdict
  const verdict = finalFindings.length > 0 ? "REQUEST_CHANGES" : "APPROVE";
  const summary = finalFindings.length > 0 
    ? `Found ${finalFindings.length} issue(s): ${finalFindings.map(f => `${f.severity} in ${f.file}:${f.line}`).join(", ")}`
    : "No issues found — code passes adversarial QA review";
  
  return {
    findings: finalFindings,
    summary,
    verdict,
    truncated: false, // Could track if diff was truncated
  };
}

async function fetchSourceCodeForFiles(
  octokit: any,
  owner: string,
  repo: string,
  ref: string,
  files: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  
  for (const file of files) {
    try {
      const { data } = await octokit.rest.repos.getContent({
        owner,
        repo,
        path: file,
        ref,
      });
      
      if ("content" in data && data.content) {
        const content = Buffer.from(data.content, "base64").toString("utf-8");
        map.set(file, content);
      }
    } catch (error) {
      console.warn(`Could not fetch source for ${file}:`, error);
      map.set(file, "");
    }
  }
  
  return map;
}
```

**Key Points:**
- Called from `processWebhookBackground` after diff processing (D-10)
- Uses Phase 1 auth (`createInstallationClient`)
- Two-pass with source code verification (D-02)
- Local validation as safety net (D-06, D-07, D-08)
- Returns structured output for Phase 4 review poster

---

### 3.5 Error Handling Integration

Following Phase 1 error contract (D-05, D-12, ERR-01, ERR-03):

```typescript
// In api/webhook.ts background task:
async function processWebhookBackground(metadata: PRMetadata): Promise<void> {
  try {
    // ... existing diff processing ...
    
    // NEW: AI Review Engine
    const reviewResult = await runAIReview({
      installationId: metadata.installationId,
      owner: metadata.owner,
      repo: metadata.repo,
      prNumber: metadata.prNumber,
      headSha: metadata.headSha,
      filteredDiff,
      parsedFiles: filteredFiles,
    });
    
    // Store for Phase 4 (review poster)
    // Could write to temp file or pass directly
    
  } catch (error) {
    // D-11: If Gemini timeout, error caught here
    // D-12: If Zod validation fails, error caught here
    const rawMessage = error instanceof Error ? error.message : String(error);
    const strippedMessage = stripSecrets(rawMessage);
    
    try {
      const octokit = await createInstallationClient(metadata.installationId);
      await octokit.rest.issues.createComment({
        owner: metadata.owner,
        repo: metadata.repo,
        issue_number: metadata.prNumber,
        body: `**M31A QA Bot Error (AI Review)**\n\n\`\`\`\n${strippedMessage}\n\`\`\`\n\nThe AI review could not be completed. Please check the bot logs or re-open the PR to retry.`,
      });
    } catch (commentError) {
      console.error("Failed to post error comment:", commentError);
    }
  }
}
```

---

## Integration Points

### With Phase 2 (Diff Processing)
- Input: `filteredDiff` (string), `parsedFiles` (ParsedFile[])
- Uses: `extractValidLines()` from diff parser output
- Token budget already enforced by Phase 2 (50K tokens)

### With Phase 1 (Webhook Foundation)
- Uses: `createInstallationClient()` for authenticated Octokit
- Uses: `stripSecrets()` for error messages
- Follows: Background task pattern, error handling contract (2xx always)

### With Phase 4 (Review Posting)
- Output: `ReviewEngineOutput` with findings[], summary, verdict
- Phase 4 maps findings → GitHub review comments
- Phase 4 handles 422 fallback (inline → summary comment)

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Hallucinated line numbers (Pitfall 2) | Line prefixing in prompt (D-05) + exact quote matching (D-07) + two-pass verification (D-02) + local validation (D-06) |
| Vercel timeout (Pitfall 4) | Gemini 240s < Vercel 300s (D-11), async background task, error comment on timeout |
| Style/format suggestions (Pitfall 7) | Explicit negative prompt instructions (D-09), severity filter P0-P2 (D-08) |
| Malformed AI output | Zod schema validation via responseFormat (D-01), catch + PR comment (D-12) |
| 422 inline comment rejection | Phase 4 handles fallback; AI engine validates lines beforehand (D-06) |
| Large diff token overflow | Phase 2 truncates to 50K; two-pass keeps each call focused |

---

## Validation Architecture (for Nyquist VALIDATION.md)

### Dimension 1: Requirements Coverage
- AI-01: Adversarial QA prompt → tested via prompt unit tests
- AI-02: Logic bugs only → verified by negative instruction compliance tests
- AI-03: Structured JSON → Zod schema validation in client
- AI-04: File, line, severity, comment → schema fields
- AI-05: Line mapping → validation against diff hunk boundaries
- AI-06: Confidence filtering → threshold + quote match tests
- PERS-01: Adversarial QA persona → prompt enforcement tests
- PERS-02: No style feedback → negative instruction tests

### Dimension 2: Correctness
- Line numbers map to actual diff hunk lines (not raw diff positions)
- Quote matches actual source code at that line
- Confidence scores calibrated (integration test with known-good/bad diffs)
- Two-pass verification reduces false positives

### Dimension 3: Robustness
- Handles Gemini API errors (timeout, rate limit, malformed response)
- Handles GitHub API errors (source fetch failures)
- Handles empty diffs, binary files, truncated diffs
- Always returns 2xx to GitHub (error comment posted)

### Dimension 4: Performance
- Single Gemini call (find) + single verification call per PR
- Source code fetched only for files with findings
- 240s timeout prevents Vercel function timeout
- Token usage within 50K budget from Phase 2

### Dimension 5: Security
- HMAC verification in Phase 1 (unchanged)
- Secrets stripped from error messages (Phase 1)
- No persistent storage of diffs or findings
- GitHub App auth with minimal permissions

### Dimension 6: Observability
- Log: findings count, severity distribution, confidence distribution
- Log: validation rejections with reasons
- Log: token usage per call
- Log: latency per stage (diff fetch, AI call, verification, source fetch)

### Dimension 7: Cost Control
- Phase 2 filtering reduces tokens 60-80%
- Two-pass only runs verification on findings (not full diff)
- Temperature 0.2 reduces variance
- Monitoring per-review token cost

### Dimension 8: Edge Coverage (from SPEC if exists)
- Empty diff → APPROVE with "no changes to review"
- All findings filtered out → APPROVE with "no high-confidence issues"
- GitHub source fetch 404 → skip verification for that file, keep finding if quote matches diff
- Gemini returns empty findings → APPROVE
- Diff truncated → note in summary, review what fits

---

## Test Strategy

### Unit Tests
1. `extractValidLines()` — maps diffparser output to correct line numbers
2. `validateFinding()` — accepts valid, rejects invalid lines/quotes/confidence/severity
3. `buildFindPrompt()` — includes valid line map, negative instructions
4. `callGeminiReview()` — schema validation, timeout handling
5. `runAIReview()` — orchestrates two-pass, filters correctly

### Integration Tests
1. Full pipeline: webhook → diff → AI review → findings
2. Known-bug diff → finding with correct line + quote
3. Style-only diff → no findings (persona enforcement)
4. Timeout simulation → error comment posted
5. Malformed AI response → error comment posted

### Fixtures
- `fixtures/diffs/buggy-typescript.diff` — known logic bug
- `fixtures/diffs/style-only.diff` — formatting changes only
- `fixtures/diffs/large.diff` — tests truncation
- `fixtures/diffs/binary.diff` — binary file handling

---

## Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| `@google/genai` | ^2.15.0 | Gemini SDK with structured output |
| `zod` | ^3.23+ | Schema validation (direct in responseFormat) |
| `@octokit/rest` | ^22.0.1 | GitHub API (source code fetch) |
| `@octokit/auth-app` | ^8.3.0 | GitHub App auth (from Phase 1) |
| `diffparser` | ^2.0.1 | Diff parsing (from Phase 2) |

All already in package.json per STACK.md.

---

## Files to Create

| File | Purpose |
|------|---------|
| `src/lib/ai/client.ts` | Gemini client + Zod schemas |
| `src/lib/ai/prompt.ts` | Two-pass prompt templates |
| `src/lib/ai/validate.ts` | Line/quote/confidence validation |
| `src/lib/ai/review.ts` | Orchestrator called from background task |
| `src/lib/ai/types.ts` | Shared types (Finding, ReviewEngineInput/Output) |
| `src/__tests__/ai-client.test.ts` | Client unit tests |
| `src/__tests__/ai-validate.test.ts` | Validation unit tests |
| `src/__tests__/ai-review.test.ts` | Integration tests |
| `src/__tests__/fixtures/diffs/*.diff` | Test diff fixtures |

---

## Conclusion

The research defines a complete, implementable architecture for the AI Review Engine that:
1. Honors all CONTEXT.md decisions (D-01 through D-12)
2. Addresses all critical pitfalls (Pitfalls 1, 2, 4, 7)
3. Integrates cleanly with Phase 1 (auth, errors) and Phase 2 (diff processing)
4. Produces structured output ready for Phase 4 (review posting)
5. Includes validation architecture for Nyquist VALIDATION.md generation

The two-pass verification with exact quote matching is the key differentiator that addresses the #1 risk in AI code review: hallucinated line numbers.

## RESEARCH COMPLETE