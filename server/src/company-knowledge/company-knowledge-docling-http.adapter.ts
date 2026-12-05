import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { parseCompanyKnowledgeDoclingResult } from './company-knowledge-docling-result.dto';
import type { CompanyKnowledgeDoclingResult } from './company-knowledge-docling-result.dto';
import type { CompanyKnowledgeDoclingTaskPort } from './company-knowledge-docling-task.port';
import type { CompanyKnowledgeDoclingConfig } from './company-knowledge-docling.config';
import type { CompanyKnowledgeStorage } from './company-knowledge.storage';

const KIB = 1024;
const SUBMISSION_AND_STATUS_RESPONSE_LIMIT = KIB * KIB;
const RESULT_RESPONSE_LIMIT = 128 * KIB * KIB;

type DoclingOperation = 'submission' | 'status polling' | 'result retrieval';
type DoclingErrorKind =
  | 'disabled'
  | 'timeout'
  | 'unavailable'
  | 'upstream'
  | 'invalid response'
  | 'response too large';

export class CompanyKnowledgeDoclingTransportError extends Error {
  constructor(
    readonly operation: DoclingOperation,
    readonly kind: DoclingErrorKind,
    readonly httpStatus?: number,
    readonly submissionOutcomeUnknown = false,
  ) {
    super(
      `Docling ${operation} failed: ${kind}${httpStatus === undefined ? '' : ` (HTTP ${httpStatus})`}`,
    );
    this.name = 'CompanyKnowledgeDoclingTransportError';
  }
}

class InvalidResponseBodyError extends Error {}
class OversizedResponseBodyError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function taskStatus(
  value: unknown,
):
  | 'pending'
  | 'started'
  | 'success'
  | 'failure'
  | 'partial_success'
  | 'skipped' {
  if (
    value === 'pending' ||
    value === 'started' ||
    value === 'success' ||
    value === 'failure' ||
    value === 'partial_success' ||
    value === 'skipped'
  )
    return value;
  throw new InvalidResponseBodyError();
}

function validatedTaskStatus(
  value: unknown,
  operation: DoclingOperation,
  submissionOutcomeUnknown = false,
) {
  try {
    return taskStatus(value);
  } catch {
    throw new CompanyKnowledgeDoclingTransportError(
      operation,
      'invalid response',
      undefined,
      submissionOutcomeUnknown,
    );
  }
}

function endpoint(config: CompanyKnowledgeDoclingConfig, path: string): URL {
  if (!config.baseUrl) throw new Error('Validated Docling URL is unavailable');
  return new URL(path, `${config.baseUrl}/`);
}

function containsControlCharacters(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint < 32 || codePoint === 127))
      return true;
  }
  return false;
}

function multipartFields(
  config: CompanyKnowledgeDoclingConfig,
): readonly [string, string][] {
  const fields: [string, string][] = [
    ['from_formats', 'pdf'],
    ['to_formats', 'md'],
    ['to_formats', 'json'],
    ['target_type', 'inbody'],
    ['image_export_mode', 'placeholder'],
    ['do_ocr', 'true'],
    ['include_images', 'false'],
    ['include_page_images', 'false'],
    ['pipeline', config.pipeline],
  ];
  if (config.pipeline === 'vlm' && config.vlmPreset)
    fields.push(['vlm_pipeline_preset', config.vlmPreset]);
  if (config.pictureDescription) {
    fields.push(['do_picture_description', 'true']);
    if (config.pictureDescriptionCustomConfig)
      fields.push([
        'picture_description_custom_config',
        config.pictureDescriptionCustomConfig,
      ]);
    else if (config.pictureDescriptionPreset)
      fields.push([
        'picture_description_preset',
        config.pictureDescriptionPreset,
      ]);
  }
  if (config.pictureClassification)
    fields.push(['do_picture_classification', 'true']);
  return fields;
}

async function* multipartBody(
  file: Readable,
  boundary: string,
  config: CompanyKnowledgeDoclingConfig,
): AsyncGenerator<Uint8Array> {
  for (const [name, value] of multipartFields(config)) {
    yield Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    );
  }

  yield Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="document.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
  );
  for await (const chunk of file) {
    if (typeof chunk === 'string') yield Buffer.from(chunk);
    else if (chunk instanceof Uint8Array) yield chunk;
    else throw new Error('Stored document stream returned an invalid chunk');
  }
  yield Buffer.from(`\r\n--${boundary}--\r\n`);
}

function toWebByteStream(
  source: AsyncIterable<Uint8Array>,
): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel(reason) {
      await iterator.return?.(reason);
    },
  });
}

async function cancelResponseBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function readBoundedBytes(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new OversizedResponseBodyError();
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = Buffer.concat(chunks, size);
  chunks.length = 0;
  return bytes;
}

async function readBoundedJson(
  response: Response,
  limit: number,
): Promise<unknown> {
  if (!response.body) throw new InvalidResponseBodyError();

  const contentLength = response.headers.get('content-length');
  if (/^\d+$/.test(contentLength ?? '') && Number(contentLength) > limit) {
    await cancelResponseBody(response);
    throw new OversizedResponseBodyError();
  }

  const bytes = await readBoundedBytes(response.body, limit);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch {
    throw new InvalidResponseBodyError();
  }
}

export class CompanyKnowledgeDoclingHttpAdapter implements CompanyKnowledgeDoclingTaskPort {
  constructor(
    private readonly storage: CompanyKnowledgeStorage,
    private readonly config: CompanyKnowledgeDoclingConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async submit(storageKey: string): Promise<string> {
    this.assertEnabled('submission');
    let file: Readable;
    try {
      file = this.storage.stream(storageKey);
    } catch {
      throw new CompanyKnowledgeDoclingTransportError(
        'submission',
        'unavailable',
      );
    }

    const boundary = `company-knowledge-${randomUUID()}`;
    const headers = new Headers({
      Accept: 'application/json',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
    });
    if (this.config.apiKey) headers.set('X-Api-Key', this.config.apiKey);

    const body = toWebByteStream(multipartBody(file, boundary, this.config));
    const response = await this.fetchJson(
      'submission',
      endpoint(this.config, '/v1/convert/file/async'),
      {
        method: 'POST',
        headers,
        body,
        duplex: 'half',
      },
      this.config.submissionTimeoutMs,
      SUBMISSION_AND_STATUS_RESPONSE_LIMIT,
    );

    if (!isRecord(response))
      throw new CompanyKnowledgeDoclingTransportError(
        'submission',
        'invalid response',
        undefined,
        true,
      );
    const id = this.validateTaskId(response['task_id'], 'submission', true);
    validatedTaskStatus(response['task_status'], 'submission', true);
    return id;
  }

  async poll(taskId: string): Promise<'PENDING' | 'SUCCEEDED' | 'FAILED'> {
    this.assertEnabled('status polling');
    const id = this.validateTaskId(taskId, 'status polling');
    const response = await this.fetchJson(
      'status polling',
      endpoint(this.config, `/v1/status/poll/${encodeURIComponent(id)}`),
      { method: 'GET', headers: this.jsonHeaders() },
      this.config.pollingTimeoutMs,
      SUBMISSION_AND_STATUS_RESPONSE_LIMIT,
    );

    if (!isRecord(response))
      throw new CompanyKnowledgeDoclingTransportError(
        'status polling',
        'invalid response',
      );
    const status = validatedTaskStatus(
      response['task_status'],
      'status polling',
    );
    if (status === 'pending' || status === 'started') return 'PENDING';
    return status === 'success' ? 'SUCCEEDED' : 'FAILED';
  }

  async getResult(taskId: string): Promise<CompanyKnowledgeDoclingResult> {
    this.assertEnabled('result retrieval');
    const id = this.validateTaskId(taskId, 'result retrieval');
    const response = await this.fetchJson(
      'result retrieval',
      endpoint(this.config, `/v1/result/${encodeURIComponent(id)}`),
      { method: 'GET', headers: this.jsonHeaders() },
      this.config.resultTimeoutMs,
      RESULT_RESPONSE_LIMIT,
    );

    if (
      !isRecord(response) ||
      response['status'] !== 'success' ||
      !isRecord(response['document']) ||
      typeof response['document']['md_content'] !== 'string'
    )
      throw new CompanyKnowledgeDoclingTransportError(
        'result retrieval',
        'invalid response',
      );

    try {
      return parseCompanyKnowledgeDoclingResult(response['document']);
    } catch {
      throw new CompanyKnowledgeDoclingTransportError(
        'result retrieval',
        'invalid response',
      );
    }
  }

  private jsonHeaders(): Headers {
    const headers = new Headers({ Accept: 'application/json' });
    if (this.config.apiKey) headers.set('X-Api-Key', this.config.apiKey);
    return headers;
  }

  private assertEnabled(operation: DoclingOperation): void {
    if (!this.config.enabled || !this.config.baseUrl)
      throw new CompanyKnowledgeDoclingTransportError(operation, 'disabled');
  }

  private validateTaskId(
    taskId: unknown,
    operation: DoclingOperation,
    submissionOutcomeUnknown = false,
  ): string {
    if (typeof taskId !== 'string')
      throw new CompanyKnowledgeDoclingTransportError(
        operation,
        'invalid response',
        undefined,
        submissionOutcomeUnknown,
      );
    const hasControlCharacters = containsControlCharacters(taskId);
    const id = taskId.trim();
    if (hasControlCharacters || !id || id.length > 255)
      throw new CompanyKnowledgeDoclingTransportError(
        operation,
        'invalid response',
        undefined,
        submissionOutcomeUnknown,
      );
    return id;
  }

  private async fetchJson(
    operation: DoclingOperation,
    url: URL,
    init: RequestInit & { duplex?: 'half' },
    timeoutMs: number,
    maxBytes: number,
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetcher(url, {
        ...init,
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok) {
        await cancelResponseBody(response);
        throw new CompanyKnowledgeDoclingTransportError(
          operation,
          'upstream',
          response.status,
          operation === 'submission' && response.status >= 500,
        );
      }
      return await readBoundedJson(response, maxBytes);
    } catch (error) {
      if (error instanceof CompanyKnowledgeDoclingTransportError) throw error;
      if (error instanceof OversizedResponseBodyError)
        throw new CompanyKnowledgeDoclingTransportError(
          operation,
          'response too large',
          undefined,
          operation === 'submission',
        );
      if (error instanceof InvalidResponseBodyError)
        throw new CompanyKnowledgeDoclingTransportError(
          operation,
          'invalid response',
          undefined,
          operation === 'submission',
        );
      throw new CompanyKnowledgeDoclingTransportError(
        operation,
        controller.signal.aborted ? 'timeout' : 'unavailable',
        undefined,
        operation === 'submission',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
