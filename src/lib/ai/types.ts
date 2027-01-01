import { z } from "zod";
import type { ParsedFile } from "../diff/types.js";

/**
 * Severity levels for AI findings (D-04, D-08).
 * P0=critical (data loss, RCE, auth bypass), P1=high (logic bug, race condition),
 * P2=medium (edge case, missing error handling), P3=low (potential issue).
 */
export const SeveritySchema = z.enum(["P0", "P1", "P2", "P3"]);
export type Severity = z.infer<typeof SeveritySchema>;

/**
 * Individual finding from the AI review engine (D-04).
 */
export const FindingSchema = z.object({
  file: z.string().describe("Relative file path from repo root"),
  line: z
    .number()
    .int()
    .positive()
    .describe("Line number in the new version of the file"),
  severity: SeveritySchema.describe(
    "P0=critical, P1=high, P2=medium, P3=low"
  ),
  comment: z.string().describe("Clear explanation of the issue"),
  quote: z
    .string()
    .describe("Exact source line from the diff demonstrating the issue"),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("Confidence score 0-1"),
  suggestion: z.string().optional().describe("Optional suggested fix"),
});
export type Finding = z.infer<typeof FindingSchema>;

/**
 * Full review response schema from the LLM (D-01, D-04).
 */
export const ReviewResponseSchema = z.object({
  findings: z.array(FindingSchema),
  summary: z.string().describe("One-line overall assessment"),
  verdict: z
    .enum(["APPROVE", "REQUEST_CHANGES"])
    .describe("Overall review verdict"),
});
export type ReviewResponse = z.infer<typeof ReviewResponseSchema>;

/**
 * Input to the AI review engine (D-10).
 */
export interface ReviewEngineInput {
  installationId: number;
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string;
  filteredDiff: string;
  parsedFiles: ParsedFile[];
  prTitle?: string;
  prBody?: string | null;
}

/**
 * Output from the AI review engine.
 */
export interface ReviewEngineOutput {
  findings: Finding[];
  summary: string;
  verdict: "APPROVE" | "REQUEST_CHANGES";
  truncated: boolean;
  filesReviewed?: number;
}

/**
 * Map of file path -> valid line numbers in the new version (D-05, D-06).
 * Line numbers are extracted from diff hunk boundaries.
 */
export type ValidLinesMap = Record<string, number[]>;

/**
 * Custom error classes for typed error handling (D-11, D-12).
 */
export class GeminiTimeoutError extends Error {
  constructor(message = "Gemini request timed out after 240s") {
    super(message);
    this.name = "GeminiTimeoutError";
  }
}

export class GeminiValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiValidationError";
  }
}
