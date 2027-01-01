import {
  ReviewResponseSchema,
  GeminiTimeoutError,
  GeminiValidationError,
  type ReviewResponse,
  type ValidLinesMap,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 2;
const RETRY_BASE_DELAY_MS = 500;
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

export interface LlmProviderConfig {
  provider: "openai-compatible" | "gemini";
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * Resolves the LLM backend from environment variables.
 * Prefers OpenAI-compatible QA_BOT_LLM_* (matching production Vercel config),
 * and falls back to Gemini REST API via GEMINI_API_KEY.
 */
export function resolveLlmConfig(
  env: Record<string, string | undefined> = process.env
): LlmProviderConfig {
  const baseUrl = env.QA_BOT_LLM_BASE_URL?.trim();
  const apiKey = env.QA_BOT_LLM_API_KEY?.trim();
  const model = env.QA_BOT_LLM_MODEL?.trim();

  if (baseUrl && apiKey && model) {
    return {
      provider: "openai-compatible",
      baseUrl: baseUrl.replace(/\/+$/, ""),
      apiKey,
      model,
    };
  }

  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return {
      provider: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: geminiKey,
      model: env.AI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    };
  }

  throw new GeminiValidationError(
    "No LLM provider configured. Set QA_BOT_LLM_BASE_URL, QA_BOT_LLM_API_KEY, QA_BOT_LLM_MODEL or GEMINI_API_KEY."
  );
}

/**
 * Extracts a JSON object from raw LLM output, tolerating markdown code fences
 * or brief prose wrappers emitted by OpenAI-compatible models.
 */
export function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "{}";
  }

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return trimmed;
}

/**
 * Format the valid lines map into a human-readable string for prompt injection (D-05).
 */
function formatValidLinesMap(map: ValidLinesMap): string {
  return Object.entries(map)
    .map(
      ([file, lines]) =>
        `${file}: ${[...lines].sort((a, b) => a - b).join(", ")}`
    )
    .join("\n");
}

function isRetryableStatus(status: number | undefined): boolean {
  return status === 429 || (status !== undefined && status >= 500 && status <= 599);
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        if (attempt < MAX_ATTEMPTS && isRetryableStatus(response.status)) {
          await new Promise((r) => setTimeout(r, RETRY_BASE_DELAY_MS * attempt));
          continue;
        }
        const err = new Error(
          `LLM request failed (${response.status}): ${text.slice(0, 300)}`
        ) as Error & { status?: number };
        err.status = response.status;
        throw err;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new GeminiTimeoutError(
          `LLM request timed out after ${Math.round(timeoutMs / 1000)}s`
        );
      }
      const status = (error as { status?: number })?.status;
      if (status !== undefined && !isRetryableStatus(status)) {
        throw error;
      }
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, RETRY_BASE_DELAY_MS * attempt));
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }
  throw lastError;
}

async function callOpenAICompatible(
  config: LlmProviderConfig,
  prompt: string,
  temperature: number,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const endpoint = config.baseUrl.endsWith("/chat/completions")
    ? config.baseUrl
    : `${config.baseUrl}/chat/completions`;

  const response = await fetchWithTimeoutAndRetry(
    endpoint,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        temperature,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Return ONLY a valid JSON object matching the requested schema. Do not include markdown fences or extra prose.",
          },
          { role: "user", content: prompt },
        ],
      }),
    },
    DEFAULT_TIMEOUT_MS,
    fetchImpl
  );

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = data?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "{}";
}

async function callGeminiRest(
  config: LlmProviderConfig,
  prompt: string,
  temperature: number,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const url = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const response = await fetchWithTimeoutAndRetry(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature,
          responseMimeType: "application/json",
        },
      }),
    },
    DEFAULT_TIMEOUT_MS,
    fetchImpl
  );

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: unknown }> };
    }>;
  };
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return typeof text === "string" ? text : "{}";
}

export async function callLlmJson(
  prompt: string,
  temperature: number,
  options: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<ReviewResponse> {
  const config = resolveLlmConfig(options.env);
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const rawText =
      config.provider === "openai-compatible"
        ? await callOpenAICompatible(config, prompt, temperature, fetchImpl)
        : await callGeminiRest(config, prompt, temperature, fetchImpl);

    const jsonText = extractJsonText(rawText);
    const parsed: unknown = JSON.parse(jsonText);
    return ReviewResponseSchema.parse(parsed);
  } catch (error) {
    if (error instanceof GeminiTimeoutError) throw error;
    if (
      error instanceof SyntaxError ||
      (error instanceof Error && error.name === "ZodError")
    ) {
      throw new GeminiValidationError(
        `AI returned malformed response: ${error.message}`
      );
    }
    throw error;
  }
}

/**
 * Pass 1 — Find concrete bugs in a diff using structured JSON output.
 * Kept named `callGeminiFind` for backward compatibility with existing callers/tests.
 */
export async function callGeminiFind(
  prompt: string,
  diff: string,
  validLinesMap: ValidLinesMap
): Promise<ReviewResponse> {
  const fullPrompt = `${prompt}\n\n## Valid Line Numbers (reference only - copy from these):\n${formatValidLinesMap(validLinesMap)}\n\n## Diff to Review:\n\`\`\`diff\n${diff}\n\`\`\``;
  return callLlmJson(fullPrompt, 0.2);
}

/**
 * Pass 2 — Verify findings against full source code with exact quote matching.
 * Kept named `callGeminiVerify` for backward compatibility with existing callers/tests.
 */
export async function callGeminiVerify(
  prompt: string
): Promise<ReviewResponse> {
  return callLlmJson(prompt, 0.1);
}
