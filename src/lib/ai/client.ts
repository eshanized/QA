import { GoogleGenAI } from "@google/genai";
import {
  FindingSchema,
  ReviewResponseSchema,
  GeminiTimeoutError,
  GeminiValidationError,
  type ReviewResponse,
  type ValidLinesMap,
} from "./types.js";

const TIMEOUT_MS = 240_000; // D-11: 240s < Vercel 300s maxDuration

/**
 * Initialize Google GenAI client with API key from environment.
 */
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY!,
});

/**
 * Format the valid lines map into a human-readable string for prompt injection (D-05).
 */
function formatValidLinesMap(map: ValidLinesMap): string {
  return Object.entries(map)
    .map(
      ([file, lines]) =>
        `${file}: ${lines
          .sort((a, b) => a - b)
          .join(", ")}`
    )
    .join("\n");
}

/**
 * Call Gemini with structured output to find issues in a diff (D-01, D-03).
 *
 * Uses responseMimeType="application/json" with responseSchema for guaranteed
 * structured JSON output. Temperature 0.2 for deterministic analytical output.
 * 240s timeout ensures we stay under Vercel's 300s maxDuration.
 */
export async function callGeminiFind(
  prompt: string,
  diff: string,
  validLinesMap: ValidLinesMap
): Promise<ReviewResponse> {
  const fullPrompt = `${prompt}\n\n## Valid Line Numbers (reference only - copy from these):\n${formatValidLinesMap(validLinesMap)}\n\n## Diff to Review:\n\`\`\`diff\n${diff}\n\`\`\``;

  try {
    const result = await Promise.race([
      ai.models.generateContent({
        model: process.env.AI_MODEL || "gemini-1.5-pro",
        contents: fullPrompt,
        config: {
          temperature: 0.2, // D-03: deterministic analytical output
          responseMimeType: "application/json",
          responseSchema: ReviewResponseSchema,
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new GeminiTimeoutError()),
          TIMEOUT_MS
        )
      ),
    ]);

    const text = result.text ?? "{}";
    return ReviewResponseSchema.parse(JSON.parse(text));
  } catch (error) {
    if (error instanceof GeminiTimeoutError) throw error;
    if (error instanceof Error && error.name === "ZodError") {
      throw new GeminiValidationError(
        `AI returned malformed response: ${error.message}`
      );
    }
    throw error;
  }
}

/**
 * Call Gemini for verification pass (Pass 2).
 * Verifies findings against source code with exact quote matching (D-02, D-07).
 */
export async function callGeminiVerify(
  prompt: string
): Promise<ReviewResponse> {
  try {
    const result = await Promise.race([
      ai.models.generateContent({
        model: process.env.AI_MODEL || "gemini-1.5-pro",
        contents: prompt,
        config: {
          temperature: 0.1, // Even lower temp for verification
          responseMimeType: "application/json",
          responseSchema: ReviewResponseSchema,
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new GeminiTimeoutError()),
          TIMEOUT_MS
        )
      ),
    ]);

    const text = result.text ?? "{}";
    return ReviewResponseSchema.parse(JSON.parse(text));
  } catch (error) {
    if (error instanceof GeminiTimeoutError) throw error;
    if (error instanceof Error && error.name === "ZodError") {
      throw new GeminiValidationError(
        `AI returned malformed verification response: ${error.message}`
      );
    }
    throw error;
  }
}
