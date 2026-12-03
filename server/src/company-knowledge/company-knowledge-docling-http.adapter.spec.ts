import { Readable } from 'node:stream';
import type { CompanyKnowledgeDoclingConfig } from './company-knowledge-docling.config';
import {
  CompanyKnowledgeDoclingHttpAdapter,
  CompanyKnowledgeDoclingTransportError,
} from './company-knowledge-docling-http.adapter';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';

class FixtureCompanyKnowledgeStorage extends CompanyKnowledgeStorage {
  put(): Promise<void> {
    return Promise.resolve();
  }

  stream(): Readable {
    return Readable.from([Buffer.from('pdf bytes')]);
  }

  remove(): Promise<void> {
    return Promise.resolve();
  }
}

function config(
  overrides: Partial<CompanyKnowledgeDoclingConfig> = {},
): CompanyKnowledgeDoclingConfig {
  return {
    enabled: true,
    baseUrl: 'https://docling.example',
    submissionTimeoutMs: 120_000,
    pollingTimeoutMs: 30_000,
    resultTimeoutMs: 180_000,
    ...overrides,
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function requestUrl(input: RequestInfo | URL): string {
  if (input instanceof URL) return input.href;
  if (typeof input === 'string') return input;
  return input.url;
}

function structuredDocument() {
  return {
    schema_name: 'DoclingDocument',
    version: '1.0.0',
    name: 'adapter-test',
    body: { self_ref: '#/body', children: [{ $ref: '#/texts/0' }] },
    texts: [
      {
        self_ref: '#/texts/0',
        parent: { $ref: '#/body' },
        label: 'text',
        text: 'Extracted',
        orig: 'Extracted',
        children: [],
        content_layer: 'body',
        prov: [
          {
            page_no: 1,
            charspan: [0, 9],
            bbox: {
              l: 10,
              t: 10,
              r: 40,
              b: 20,
              coord_origin: 'TOPLEFT',
            },
          },
        ],
      },
    ],
    pages: { '1': { page_no: 1, size: { width: 100, height: 100 } } },
  };
}

async function expectRequestTimeout(
  action: (adapter: CompanyKnowledgeDoclingHttpAdapter) => Promise<unknown>,
  timeoutMs: number,
  submissionOutcomeUnknown: boolean,
): Promise<void> {
  jest.useFakeTimers();
  let calls = 0;
  const fetcher: typeof fetch = (
    _input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    calls += 1;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        'abort',
        () => reject(new DOMException('Aborted', 'AbortError')),
        { once: true },
      );
    });
  };
  const adapter = new CompanyKnowledgeDoclingHttpAdapter(
    new FixtureCompanyKnowledgeStorage(),
    config(),
    fetcher,
  );
  const pending = action(adapter);
  const rejection = expect(pending).rejects.toMatchObject({
    kind: 'timeout',
    submissionOutcomeUnknown,
  });
  try {
    await jest.advanceTimersByTimeAsync(timeoutMs);
    await rejection;
    expect(calls).toBe(1);
  } finally {
    jest.useRealTimers();
  }
}

describe('CompanyKnowledgeDoclingHttpAdapter', () => {
  it('submits one streamed PDF with the agreed async conversion fields', async () => {
    let requestUrl: RequestInfo | URL | undefined;
    let requestInit: RequestInit | undefined;
    const fetcher: typeof fetch = (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      requestUrl = input;
      requestInit = init;
      return Promise.resolve(
        jsonResponse({ task_id: ' task-1 ', task_status: 'pending' }),
      );
    };
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config({ apiKey: 'optional-secret' }),
      fetcher,
    );

    await expect(adapter.submit('storage-key')).resolves.toBe('task-1');

    expect(requestUrl).toEqual(
      new URL('https://docling.example/v1/convert/file/async'),
    );
    expect(requestInit?.method).toBe('POST');
    expect(requestInit?.redirect).toBe('error');
    const headers = new Headers(requestInit?.headers);
    expect(headers.get('X-Api-Key')).toBe('optional-secret');
    expect(headers.get('Content-Type')).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    const body = await new Response(requestInit?.body).text();
    expect(body).toContain('name="from_formats"\r\n\r\npdf');
    expect(body).toContain('name="to_formats"\r\n\r\nmd');
    expect(body).toContain('name="to_formats"\r\n\r\njson');
    expect(body).toContain('name="target_type"\r\n\r\ninbody');
    expect(body).toContain('name="files"; filename="document.pdf"');
    expect(body).toContain('pdf bytes');
    expect(body).not.toContain('optional-secret');
  });

  it.each([
    ['oversized', 'x'.repeat(256)],
    ['control-character', 'task-\n-1'],
    ['leading-newline', '\ntask-1'],
    ['trailing-newline', 'task-1\n'],
    ['leading-tab', '\ttask-1'],
    ['trailing-tab', 'task-1\t'],
  ])(
    'rejects a returned %s task ID as an ambiguous submission',
    async (_kind, taskId) => {
      const fetcher: typeof fetch = () =>
        Promise.resolve(
          jsonResponse({ task_id: taskId, task_status: 'pending' }),
        );
      const adapter = new CompanyKnowledgeDoclingHttpAdapter(
        new FixtureCompanyKnowledgeStorage(),
        config(),
        fetcher,
      );

      await expect(adapter.submit('storage-key')).rejects.toMatchObject({
        operation: 'submission',
        kind: 'invalid response',
        submissionOutcomeUnknown: true,
      });
    },
  );

  it('accepts 255-character task IDs consistently for submit, polling, and results', async () => {
    const taskId = 't'.repeat(255);
    const fetcher: typeof fetch = (input: RequestInfo | URL) =>
      Promise.resolve(
        requestUrl(input).includes('/v1/result/')
          ? jsonResponse({
              task_id: taskId,
              task_status: 'success',
              document: {
                md_content: 'Extracted',
                json_content: structuredDocument(),
              },
            })
          : jsonResponse({ task_id: taskId, task_status: 'pending' }),
      );
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    await expect(adapter.submit('storage-key')).resolves.toBe(taskId);
    await expect(adapter.poll(taskId)).resolves.toBe('PENDING');
    await expect(adapter.getResult(taskId)).resolves.toMatchObject({
      markdown: 'Extracted',
    });
    await expect(adapter.poll('t'.repeat(256))).rejects.toMatchObject({
      kind: 'invalid response',
    });
    await expect(adapter.getResult('t'.repeat(256))).rejects.toMatchObject({
      kind: 'invalid response',
    });
  });

  it('omits the API-key header when no key is configured', async () => {
    let requestInit: RequestInit | undefined;
    const fetcher: typeof fetch = (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      requestInit = init;
      return Promise.resolve(
        jsonResponse({ task_id: 'task-2', task_status: 'pending' }),
      );
    };
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    await adapter.submit('storage-key');

    expect(new Headers(requestInit?.headers).has('X-Api-Key')).toBe(false);
  });

  it.each([
    ['pending', 'PENDING'],
    ['started', 'PENDING'],
    ['success', 'SUCCEEDED'],
    ['failure', 'FAILED'],
    ['partial_success', 'FAILED'],
    ['skipped', 'FAILED'],
  ] as const)('maps Docling status %s to %s', async (taskStatus, expected) => {
    const fetcher: typeof fetch = () =>
      Promise.resolve(
        jsonResponse({ task_id: 'task/with space', task_status: taskStatus }),
      );
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    await expect(adapter.poll('task/with space')).resolves.toBe(expected);
  });

  it('retrieves and validates structured results only after success', async () => {
    let requestUrl: RequestInfo | URL | undefined;
    const fetcher: typeof fetch = (input: RequestInfo | URL) => {
      requestUrl = input;
      return Promise.resolve(
        jsonResponse({
          task_id: 'task-3',
          task_status: 'success',
          document: {
            md_content: 'Extracted',
            json_content: structuredDocument(),
          },
        }),
      );
    };
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    const result = await adapter.getResult('task-3');

    expect(requestUrl).toEqual(
      new URL('https://docling.example/v1/result/task-3'),
    );
    expect(result.markdown).toBe('Extracted');
    expect(result.provenanceStatus).toBe('VERIFIED');
    await expect(adapter.getMarkdown('task-3')).resolves.toBe('Extracted');
  });

  it('returns sanitized errors without retrying an ambiguous submission', async () => {
    let calls = 0;
    const fetcher: typeof fetch = () => {
      calls += 1;
      throw new TypeError('private URL and optional-secret');
    };
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config({ apiKey: 'optional-secret' }),
      fetcher,
    );

    let caught: unknown;
    try {
      await adapter.submit('storage-key');
    } catch (error) {
      caught = error;
    }

    expect(calls).toBe(1);
    expect(caught).toBeInstanceOf(CompanyKnowledgeDoclingTransportError);
    expect(caught).toMatchObject({
      kind: 'unavailable',
      submissionOutcomeUnknown: true,
    });
    if (!(caught instanceof Error)) throw new Error('Expected an Error');
    expect(caught.message).not.toContain('private URL');
    expect(caught.message).not.toContain('optional-secret');
  });

  it('sanitizes malformed upstream response bodies', async () => {
    const fetcher: typeof fetch = () =>
      Promise.resolve(
        new Response('sensitive upstream detail and credentials', {
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    let caught: unknown;
    try {
      await adapter.poll('task-3');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CompanyKnowledgeDoclingTransportError);
    if (!(caught instanceof Error)) throw new Error('Expected an Error');
    expect(caught.message).not.toContain('sensitive upstream detail');
    expect(caught.message).not.toContain('credentials');
  });

  it('stops reading an oversized streamed response and returns a sanitized error', async () => {
    let pullCount = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pullCount += 1;
          controller.enqueue(
            pullCount === 1 ? new Uint8Array(1024 * 1024) : new Uint8Array(1),
          );
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const fetcher: typeof fetch = () => Promise.resolve(new Response(body));
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    await expect(adapter.poll('task-4')).rejects.toMatchObject({
      kind: 'response too large',
      submissionOutcomeUnknown: false,
    });
    expect(pullCount).toBeLessThanOrEqual(2);
    expect(cancelled).toBe(true);
  });

  it('rejects conversion results over 128 MiB using the declared size before reading', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          throw new Error('Body should not be read');
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const fetcher: typeof fetch = () =>
      Promise.resolve(
        new Response(body, {
          headers: {
            'Content-Length': String(128 * 1024 * 1024 + 1),
          },
        }),
      );
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    );

    await expect(adapter.getResult('task-4')).rejects.toMatchObject({
      kind: 'response too large',
    });
    expect(cancelled).toBe(true);
  });

  it('aborts each HTTP operation at its configured timeout without retrying', async () => {
    await expectRequestTimeout(
      (adapter) => adapter.submit('storage-key'),
      120_000,
      true,
    );
    await expectRequestTimeout(
      (adapter) => adapter.poll('task-5'),
      30_000,
      false,
    );
    await expectRequestTimeout(
      (adapter) => adapter.getResult('task-5'),
      180_000,
      false,
    );
  });

  it('does not make requests when the adapter is disabled', async () => {
    let calls = 0;
    const fetcher: typeof fetch = () => {
      calls += 1;
      return Promise.resolve(jsonResponse({}));
    };
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config({ enabled: false }),
      fetcher,
    );

    await expect(adapter.poll('task-6')).rejects.toMatchObject({
      kind: 'disabled',
    });
    expect(calls).toBe(0);
  });
});
