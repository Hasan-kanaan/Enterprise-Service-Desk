import {
  AI_MODEL,
  AI_PROMPT_BYTES,
  AI_RESPONSE_BYTES,
  AI_TIMEOUT_MS,
  AiProviderError,
} from './ai-contract';

export function requestBody(input: unknown, prompt: string, schema: object) {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: prompt }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      maxOutputTokens: AI_MAX_OUTPUT_TOKENS,
      temperature: 0,
    },
  });
}
/** Most output tokens a call may produce (generationConfig.maxOutputTokens). */
export const AI_MAX_OUTPUT_TOKENS = 2048;

/**
 * Tokens to hold before a call: about four characters per token for the
 * request, plus the most the answer can use. Reconciled afterwards with the
 * usage Gemini reports.
 */
export const estimateTokens = (body: string) =>
  Math.ceil(body.length / 4) + AI_MAX_OUTPUT_TOKENS;

/** Receives Gemini's reported token total as soon as a response arrives. */
export type UsageReport = (totalTokens: number) => void;

type GeminiUsage = {
  totalTokenCount?: unknown;
  promptTokenCount?: unknown;
  candidatesTokenCount?: unknown;
  thoughtsTokenCount?: unknown;
};

/** Gemini's total for a call, or null when the response doesn't say. */
export function reportedTokens(usage: GeminiUsage | undefined): number | null {
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : null;
  const total = count(usage?.totalTokenCount);
  if (total !== null) return total;
  const parts = [
    count(usage?.promptTokenCount),
    count(usage?.candidatesTokenCount),
  ];
  if (parts.some((part) => part === null)) return null;
  return (
    (parts[0] as number) +
    (parts[1] as number) +
    (count(usage?.thoughtsTokenCount) ?? 0)
  );
}

export type GeminiPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name?: string; args?: unknown };
  functionResponse?: { id?: string; name: string; response: unknown };
};
export type GeminiCandidate = {
  finishReason?: string;
  content?: { role?: string; parts?: GeminiPart[] };
};

export async function requestGeminiJson(
  input: unknown,
  prompt: string,
  schema: object,
  usage?: UsageReport,
  model = AI_MODEL,
): Promise<unknown> {
  const candidate = await postGemini(
    requestBody(input, prompt, schema),
    usage,
    AI_TIMEOUT_MS,
    model,
  );
  if (candidate?.finishReason !== 'STOP') throw new AiProviderError('rejected');
  const parts = candidate.content?.parts;
  if (
    !Array.isArray(parts) ||
    parts.length !== 1 ||
    !parts[0] ||
    parts[0].thought ||
    typeof parts[0].text !== 'string'
  )
    throw new AiProviderError('invalid');
  try {
    return JSON.parse(parts[0].text) as unknown;
  } catch {
    throw new AiProviderError('invalid');
  }
}

async function readBounded(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > AI_RESPONSE_BYTES) {
      await reader.cancel();
      throw new AiProviderError('invalid');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function isDailyQuota(response: Response) {
  if (response.status !== 429 || !response.body) return false;
  return readBounded(response.body as ReadableStream<Uint8Array>).then(
    (text) => /"quotaId"\s*:\s*"[^"]*PerDay/.test(text),
    () => false,
  );
}

export async function postGemini(
  body: string,
  usage?: UsageReport,
  timeoutMs = AI_TIMEOUT_MS,
  model = AI_MODEL,
): Promise<GeminiCandidate | undefined> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || (process.env.AI_MODEL && process.env.AI_MODEL !== AI_MODEL))
    throw new AiProviderError('unavailable');
  if (Buffer.byteLength(body) > AI_PROMPT_BYTES)
    throw new AiProviderError('invalid');
  if (timeoutMs <= 0) throw new AiProviderError('timeout');
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.min(timeoutMs, AI_TIMEOUT_MS),
  );
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body,
        signal: controller.signal,
        redirect: 'error',
      },
    );
    if (!response.ok) {
      const daily = await isDailyQuota(response);
      if (!response.bodyUsed) await response.body?.cancel();
      throw new AiProviderError(
        response.status === 429 ? 'quota' : 'unavailable',
        response.status,
        daily,
      );
    }
    if (!response.body) throw new AiProviderError('invalid');
    const envelope = JSON.parse(await readBounded(response.body)) as {
      candidates?: GeminiCandidate[];
      usageMetadata?: GeminiUsage;
    };
    const total = reportedTokens(envelope.usageMetadata);
    if (total !== null) usage?.(total);
    return envelope.candidates?.[0];
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw new AiProviderError(
      controller.signal.aborted
        ? 'timeout'
        : error instanceof TypeError
          ? 'unavailable'
          : 'invalid',
    );
  } finally {
    clearTimeout(timer);
  }
}
