export const COMPANY_KNOWLEDGE_EMBEDDING_DIMENSIONS = 768;
export const DEFAULT_COMPANY_KNOWLEDGE_EMBEDDING_MODEL = 'gemini-embedding-2';
const MAX_BATCH = 100;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const DEFAULT_QUOTA_RETRY_MS = 60_000;

export type CompanyKnowledgeEmbeddingErrorKind =
  'unavailable' | 'quota' | 'timeout' | 'invalid' | 'rejected';

export class CompanyKnowledgeEmbeddingError extends Error {
  constructor(
    readonly kind: CompanyKnowledgeEmbeddingErrorKind,
    readonly httpStatus?: number,
    readonly retryAfterMs?: number,
  ) {
    super(
      `Embedding request failed: ${kind}${httpStatus === undefined ? '' : ` (HTTP ${httpStatus})`}`,
    );
    this.name = 'CompanyKnowledgeEmbeddingError';
  }
}

export interface CompanyKnowledgeEmbeddingDocument {
  title: string;
  text: string;
}

export function companyKnowledgeDocumentEmbeddingText(
  document: CompanyKnowledgeEmbeddingDocument,
): string {
  const title = document.title.replace(/\s+/g, ' ').trim() || 'none';
  return `title: ${title} | text: ${document.text}`;
}

export function companyKnowledgeQueryEmbeddingText(query: string): string {
  return `task: search result | query: ${query.trim()}`;
}

function retryDelayMs(body: unknown): number | undefined {
  const details =
    typeof body === 'object' && body !== null
      ? (body as { error?: { details?: unknown } }).error?.details
      : undefined;
  if (!Array.isArray(details)) return undefined;
  for (const detail of details) {
    const delay =
      typeof detail === 'object' && detail !== null
        ? (detail as { retryDelay?: unknown }).retryDelay
        : undefined;
    if (typeof delay === 'string') {
      const match = /^(\d+(?:\.\d+)?)s$/.exec(delay);
      if (match) return Math.ceil(Number(match[1]) * 1000);
    }
  }
  return undefined;
}

async function readBounded(response: Response): Promise<unknown> {
  if (!response.body) throw new CompanyKnowledgeEmbeddingError('invalid');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new CompanyKnowledgeEmbeddingError('invalid');
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new CompanyKnowledgeEmbeddingError('invalid');
  }
}

function vectorsFrom(body: unknown, expected: number): number[][] {
  const embeddings =
    typeof body === 'object' && body !== null
      ? (body as { embeddings?: unknown }).embeddings
      : undefined;
  if (!Array.isArray(embeddings) || embeddings.length !== expected)
    throw new CompanyKnowledgeEmbeddingError('invalid');
  return embeddings.map((embedding) => {
    const values =
      typeof embedding === 'object' && embedding !== null
        ? (embedding as { values?: unknown }).values
        : undefined;
    if (
      !Array.isArray(values) ||
      values.length !== COMPANY_KNOWLEDGE_EMBEDDING_DIMENSIONS ||
      !values.every(
        (value) => typeof value === 'number' && Number.isFinite(value),
      )
    )
      throw new CompanyKnowledgeEmbeddingError('invalid');
    return values as number[];
  });
}

export class CompanyKnowledgeEmbeddingProvider {
  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  get enabled(): boolean {
    return Boolean(this.env.GEMINI_API_KEY?.trim());
  }

  get model(): string {
    const configured = this.env.COMPANY_KNOWLEDGE_EMBEDDING_MODEL?.trim();
    if (configured && !/^[A-Za-z0-9._-]{1,80}$/.test(configured))
      throw new Error('COMPANY_KNOWLEDGE_EMBEDDING_MODEL is invalid');
    return configured || DEFAULT_COMPANY_KNOWLEDGE_EMBEDDING_MODEL;
  }

  embedDocuments(
    documents: readonly CompanyKnowledgeEmbeddingDocument[],
  ): Promise<number[][]> {
    return this.embed(documents.map(companyKnowledgeDocumentEmbeddingText));
  }

  async embedQuery(query: string): Promise<number[]> {
    const [vector] = await this.embed([
      companyKnowledgeQueryEmbeddingText(query),
    ]);
    return vector;
  }

  private async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (texts.length > MAX_BATCH)
      throw new CompanyKnowledgeEmbeddingError('invalid');
    const key = this.env.GEMINI_API_KEY?.trim();
    if (!key) throw new CompanyKnowledgeEmbeddingError('unavailable');

    const model = `models/${this.model}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetcher(
        `https://generativelanguage.googleapis.com/v1beta/${model}:batchEmbedContents`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify({
            requests: texts.map((text) => ({
              model,
              content: { parts: [{ text }] },
              outputDimensionality: COMPANY_KNOWLEDGE_EMBEDDING_DIMENSIONS,
            })),
          }),
          signal: controller.signal,
          redirect: 'error',
        },
      );
      if (!response.ok) {
        const body = await readBounded(response).catch(() => undefined);
        if (response.status === 429)
          throw new CompanyKnowledgeEmbeddingError(
            'quota',
            429,
            retryDelayMs(body) ?? DEFAULT_QUOTA_RETRY_MS,
          );
        throw new CompanyKnowledgeEmbeddingError(
          response.status === 400 || response.status === 403
            ? 'rejected'
            : 'unavailable',
          response.status,
        );
      }
      return vectorsFrom(await readBounded(response), texts.length);
    } catch (error) {
      if (error instanceof CompanyKnowledgeEmbeddingError) throw error;
      throw new CompanyKnowledgeEmbeddingError(
        controller.signal.aborted ? 'timeout' : 'unavailable',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
