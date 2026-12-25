import { AI_MODEL, AiProviderError } from './ai/ai-contract';
import { requestGeminiJson } from './ai/gemini.provider';
import {
  KNOWLEDGE_SYSTEM_PROMPT,
  type KnowledgeAiInput,
  knowledgeResponseSchema,
  validateKnowledgeResult,
} from './ai/ticket-knowledge.contract';

async function main() {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    console.log('SKIP: local Gemini key absent');
    return;
  }
  const input: KnowledgeAiInput = {
    ticket: {
      title: 'VPN connection issue',
      description:
        'VPN connection fails from company laptop while working remotely.',
      category: 'Network',
      priority: 'MEDIUM',
      tags: ['VPN'],
      regions: ['All regions'],
      departments: ['All departments'],
    },
    passages: [
      {
        id: 1,
        document: 'VPN guide',
        section: 'Connection problems',
        pages: '2',
        text: 'Restart the VPN client, then sign in again with the authenticator code.',
      },
    ],
  };
  try {
    validateKnowledgeResult(
      await requestGeminiJson(
        input,
        KNOWLEDGE_SYSTEM_PROMPT,
        knowledgeResponseSchema,
      ),
      input.passages.length,
    );
    console.log(
      `PASS: ${AI_MODEL} synthetic structured response validates; no database access or mutation`,
    );
  } catch (error) {
    console.log(
      `FAIL: synthetic Gemini probe (${error instanceof AiProviderError ? error.category : 'unavailable'}; HTTP ${error instanceof AiProviderError ? (error.httpStatus ?? 'none') : 'none'}); no provider body logged`,
    );
    process.exitCode = 1;
  }
}
void main();
