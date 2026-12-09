import { Injectable } from '@nestjs/common';
import {
  DraftAiInput,
  DRAFT_SYSTEM_PROMPT,
  draftResponseSchema,
} from './ticket-assistance.contract';
import {
  AI_MODEL,
  AI_PROMPT_BYTES,
  AI_RESPONSE_BYTES,
  AI_TIMEOUT_MS,
  AiInput,
  AiProviderError,
  responseSchema,
  SYSTEM_PROMPT,
} from './ai-contract';

export abstract class AiRecommendationProvider {
  abstract generate(input: AiInput, usage?: UsageReport): Promise<unknown>;
  abstract generateDraft(
    input: DraftAiInput,
    usage?: UsageReport,
  ): Promise<unknown>;
}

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
export const routingTokenReservation = (input: AiInput) =>
  estimateTokens(requestBody(input, SYSTEM_PROMPT, responseSchema));
export const draftTokenReservation = (input: DraftAiInput) =>
  estimateTokens(requestBody(input, DRAFT_SYSTEM_PROMPT, draftResponseSchema));

/** Receives Gemini's reported token total as soon as a response arrives. */
export type UsageReport = (totalTokens: number) => void;

@Injectable()
export class GeminiRecommendationProvider extends AiRecommendationProvider {
  generate(input: AiInput, usage?: UsageReport): Promise<unknown> {
    return requestGeminiJson(input, SYSTEM_PROMPT, responseSchema, usage);
  }

  generateDraft(input: DraftAiInput, usage?: UsageReport): Promise<unknown> {
    return requestGeminiJson(
      input,
      DRAFT_SYSTEM_PROMPT,
      draftResponseSchema,
      usage,
    );
  }
}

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

export async function requestGeminiJson(
  input: unknown,
  prompt: string,
  schema: object,
  usage?: UsageReport,
): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || (process.env.AI_MODEL && process.env.AI_MODEL !== AI_MODEL))
    throw new AiProviderError('unavailable');
  const body = requestBody(input, prompt, schema);
  if (Buffer.byteLength(body) > AI_PROMPT_BYTES)
    throw new AiProviderError('invalid');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${AI_MODEL}:generateContent`,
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
      await response.body?.cancel();
      throw new AiProviderError(
        response.status === 429 ? 'quota' : 'unavailable',
        response.status,
      );
    }
    if (!response.body) throw new AiProviderError('invalid');
    const reader = response.body.getReader();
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
    const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      candidates?: {
        finishReason?: string;
        content?: { parts?: { text?: string; thought?: boolean }[] };
      }[];
      usageMetadata?: GeminiUsage;
    };
    // Reported before the answer is checked: tokens are spent either way.
    const total = reportedTokens(envelope.usageMetadata);
    if (total !== null) usage?.(total);
    const candidate = envelope.candidates?.[0];
    if (candidate?.finishReason !== 'STOP')
      throw new AiProviderError('rejected');
    const parts = candidate.content?.parts;
    if (
      !Array.isArray(parts) ||
      parts.length !== 1 ||
      parts[0].thought ||
      typeof parts[0].text !== 'string'
    )
      throw new AiProviderError('invalid');
    return JSON.parse(parts[0].text) as unknown;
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
