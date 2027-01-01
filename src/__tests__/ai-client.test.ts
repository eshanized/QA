import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  FindingSchema,
  ReviewResponseSchema,
  GeminiTimeoutError,
  GeminiValidationError,
} from "../lib/ai/types.js";
import { extractJsonText, resolveLlmConfig } from "../lib/ai/client.js";

describe("FindingSchema", () => {
  it("validates a correct finding", () => {
    const result = FindingSchema.safeParse({
      file: "src/main.ts",
      line: 10,
      severity: "P1",
      comment: "Missing null check",
      quote: "const x = getData();",
      confidence: 0.9,
    });
    expect(result.success).toBe(true);
  });

  it("validates finding with optional suggestion", () => {
    const result = FindingSchema.safeParse({
      file: "src/main.ts",
      line: 10,
      severity: "P2",
      comment: "Edge case",
      quote: "if (x > 0)",
      confidence: 0.85,
      suggestion: "Add boundary check",
    });
    expect(result.success).toBe(true);
  });

  it("rejects finding without required fields", () => {
    const result = FindingSchema.safeParse({
      file: "src/main.ts",
    });
    expect(result.success).toBe(false);
  });

  it("rejects invalid severity", () => {
    const result = FindingSchema.safeParse({
      file: "src/main.ts",
      line: 10,
      severity: "P4",
      comment: "test",
      quote: "test",
      confidence: 0.9,
    });
    expect(result.success).toBe(false);
  });

  it("rejects negative line number", () => {
    const result = FindingSchema.safeParse({
      file: "src/main.ts",
      line: -1,
      severity: "P1",
      comment: "test",
      quote: "test",
      confidence: 0.9,
    });
    expect(result.success).toBe(false);
  });

  it("rejects confidence out of range", () => {
    const result = FindingSchema.safeParse({
      file: "src/main.ts",
      line: 10,
      severity: "P1",
      comment: "test",
      quote: "test",
      confidence: 1.5,
    });
    expect(result.success).toBe(false);
  });
});

describe("ReviewResponseSchema", () => {
  it("validates a correct response", () => {
    const result = ReviewResponseSchema.safeParse({
      findings: [
        {
          file: "src/main.ts",
          line: 10,
          severity: "P1",
          comment: "Bug",
          quote: "const x = y;",
          confidence: 0.9,
        },
      ],
      summary: "Found 1 issue",
      verdict: "REQUEST_CHANGES",
    });
    expect(result.success).toBe(true);
  });

  it("validates empty findings", () => {
    const result = ReviewResponseSchema.safeParse({
      findings: [],
      summary: "No issues",
      verdict: "APPROVE",
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid verdict", () => {
    const result = ReviewResponseSchema.safeParse({
      findings: [],
      summary: "test",
      verdict: "INVALID",
    });
    expect(result.success).toBe(false);
  });
});

describe("GeminiTimeoutError", () => {
  it("has correct name and default message", () => {
    const error = new GeminiTimeoutError();
    expect(error.name).toBe("GeminiTimeoutError");
    expect(error.message).toContain("240s");
  });

  it("accepts custom message", () => {
    const error = new GeminiTimeoutError("custom");
    expect(error.message).toBe("custom");
  });
});

describe("GeminiValidationError", () => {
  it("has correct name", () => {
    const error = new GeminiValidationError("bad response");
    expect(error.name).toBe("GeminiValidationError");
    expect(error.message).toBe("bad response");
  });
});

describe("resolveLlmConfig and extractJsonText", () => {
  it("prefers QA_BOT_LLM_* OpenAI-compatible config over GEMINI_API_KEY", () => {
    const cfg = resolveLlmConfig({
      QA_BOT_LLM_BASE_URL: "https://integrate.api.nvidia.com/v1/",
      QA_BOT_LLM_API_KEY: "test-key",
      QA_BOT_LLM_MODEL: "qwen/qwen4-35b-a3b",
      GEMINI_API_KEY: "gem-key",
    });
    expect(cfg).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://integrate.api.nvidia.com/v1",
      apiKey: "test-key",
      model: "qwen/qwen4-35b-a3b",
    });
  });

  it("falls back to Gemini REST API when QA_BOT_LLM_* is incomplete", () => {
    const cfg = resolveLlmConfig({
      GEMINI_API_KEY: "gem-key",
      AI_MODEL: "gemini-2.5-pro",
    });
    expect(cfg.provider).toBe("gemini");
    expect(cfg.model).toBe("gemini-2.5-pro");
  });

  it("strips markdown fences and prose around JSON responses", () => {
    expect(
      extractJsonText('Here is the review:\n```json\n{"findings":[],"summary":"ok","verdict":"APPROVE"}\n```')
    ).toBe('{"findings":[],"summary":"ok","verdict":"APPROVE"}');
  });
});
