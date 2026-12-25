import { Injectable } from '@nestjs/common';
import { AI_MODEL, AiProviderError } from '../ai-contract';
import {
  AI_MAX_OUTPUT_TOKENS,
  estimateTokens,
  GeminiPart,
  postGemini,
  requestBody,
  requestGeminiJson,
  UsageReport,
} from '../gemini.provider';
import {
  ASSISTANT_SUMMARY_PROMPT,
  ASSISTANT_SUMMARY_SCHEMA,
  assistantPrompt,
  assistantTools,
} from './assistant.contract';

export type ChatContent = {
  role: 'user' | 'model';
  parts: GeminiPart[];
  answeredBy?: string;
};
export type ChatRequest = {
  contents: ChatContent[];
  allowTools: boolean;
  support?: boolean;
};
export type SummaryInput = {
  messages: { from: 'person' | 'assistant'; text: string }[];
};
export type FunctionCall = { id?: string; name: string; args: unknown };
export type ModelTurn = {
  parts: GeminiPart[];
  text: string;
  calls: FunctionCall[];
};

const SIGNATURE_FROM_ANOTHER_MODEL = 'skip_thought_signature_validator';

function contentsFor(contents: ChatContent[], model: string) {
  return contents.map(({ role, parts, answeredBy }) => {
    if (!answeredBy || answeredBy === model) return { role, parts };
    const firstCall = parts.findIndex((part) => part.functionCall);
    return {
      role,
      parts: parts
        .map((part, index) => {
          const unsigned = { ...part };
          delete unsigned.thoughtSignature;
          return index === firstCall
            ? { ...unsigned, thoughtSignature: SIGNATURE_FROM_ANOTHER_MODEL }
            : unsigned;
        })
        .filter((part) => !part.thought),
    };
  });
}

export function chatBody(request: ChatRequest, model = AI_MODEL) {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: assistantPrompt(request.support) }] },
    contents: contentsFor(request.contents, model),
    tools: [{ functionDeclarations: assistantTools(request.support) }],
    toolConfig: {
      functionCallingConfig: { mode: request.allowTools ? 'AUTO' : 'NONE' },
    },
    generationConfig: {
      maxOutputTokens: AI_MAX_OUTPUT_TOKENS,
      temperature: 0.2,
    },
  });
}

export const chatTokenReservation = (request: ChatRequest) =>
  estimateTokens(chatBody(request));

export const summaryTokenReservation = (input: SummaryInput) =>
  estimateTokens(
    requestBody(input, ASSISTANT_SUMMARY_PROMPT, ASSISTANT_SUMMARY_SCHEMA),
  );

export function readModelTurn(
  candidate: Awaited<ReturnType<typeof postGemini>>,
): ModelTurn {
  if (candidate?.finishReason !== 'STOP') throw new AiProviderError('rejected');
  const parts = candidate.content?.parts;
  if (!Array.isArray(parts) || !parts.length)
    throw new AiProviderError('invalid');
  const calls: FunctionCall[] = [];
  let text = '';
  for (const part of parts) {
    if (!part || typeof part !== 'object') throw new AiProviderError('invalid');
    if (part.functionCall) {
      if (typeof part.functionCall.name !== 'string')
        throw new AiProviderError('invalid');
      calls.push({
        ...(typeof part.functionCall.id === 'string'
          ? { id: part.functionCall.id }
          : {}),
        name: part.functionCall.name,
        args: part.functionCall.args ?? {},
      });
    } else if (!part.thought && typeof part.text === 'string') {
      text += part.text;
    }
  }
  if (!calls.length && !text.trim()) throw new AiProviderError('invalid');
  return { parts, text: text.trim(), calls };
}

export abstract class AssistantModel {
  abstract get enabled(): boolean;

  abstract summarize(
    input: SummaryInput,
    usage: UsageReport,
    model?: string,
  ): Promise<string>;

  abstract chat(
    request: ChatRequest,
    usage: UsageReport,
    timeoutMs: number,
    model?: string,
  ): Promise<ModelTurn>;
}

@Injectable()
export class GeminiAssistantModel extends AssistantModel {
  get enabled() {
    return Boolean(process.env.GEMINI_API_KEY?.trim());
  }

  async summarize(input: SummaryInput, usage: UsageReport, model = AI_MODEL) {
    const answer = (await requestGeminiJson(
      input,
      ASSISTANT_SUMMARY_PROMPT,
      ASSISTANT_SUMMARY_SCHEMA,
      usage,
      model,
    )) as { summary?: unknown } | null;
    if (typeof answer?.summary !== 'string' || !answer.summary.trim())
      throw new AiProviderError('invalid');
    return answer.summary;
  }

  async chat(
    request: ChatRequest,
    usage: UsageReport,
    timeoutMs: number,
    model = AI_MODEL,
  ) {
    return readModelTurn(
      await postGemini(chatBody(request, model), usage, timeoutMs, model),
    );
  }
}
