import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { CompanyKnowledgeDoclingConfig } from './company-knowledge-docling.config';
import * as companyKnowledgeDoclingResultDto from './company-knowledge-docling-result.dto';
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
    pipeline: 'standard',
    pictureDescription: false,
    pictureClassification: false,
    ...overrides,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function genuineDoclingDocument(): Record<string, unknown> {
  const document: unknown = JSON.parse(
    readFileSync(
      join(__dirname, 'fixtures', 'docling-serve-1.38.2-synthetic.json'),
      'utf8',
    ),
  );
  if (
    !isRecord(document) ||
    typeof document['md_content'] !== 'string' ||
    !isRecord(document['json_content'])
  )
    throw new Error('Genuine Docling document fixture is invalid');
  return document;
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

function adapterWithResponse(
  value: unknown,
): CompanyKnowledgeDoclingHttpAdapter {
  const fetcher: typeof fetch = () => Promise.resolve(jsonResponse(value));
  return new CompanyKnowledgeDoclingHttpAdapter(
    new FixtureCompanyKnowledgeStorage(),
    config(),
    fetcher,
  );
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

  it('sends only the configured pipeline and picture enrichment options', async () => {
    const bodies: string[] = [];
    const fetcher: typeof fetch = async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      bodies.push(await new Response(init?.body).text());
      return jsonResponse({ task_id: 'task-1', task_status: 'pending' });
    };

    await new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      fetcher,
    ).submit('storage-key');
    await new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config({
        pipeline: 'vlm',
        vlmPreset: 'granite_docling',
        pictureDescription: true,
        pictureDescriptionPreset: 'granite_vision',
        pictureClassification: true,
      }),
      fetcher,
    ).submit('storage-key');

    const [standard, vlm] = bodies;
    expect(standard).toContain('name="pipeline"\r\n\r\nstandard');
    expect(standard).not.toContain('vlm_pipeline_preset');
    expect(standard).not.toContain('do_picture_description');
    expect(standard).not.toContain('do_picture_classification');
    expect(vlm).toContain('name="pipeline"\r\n\r\nvlm');
    expect(vlm).toContain('name="vlm_pipeline_preset"\r\n\r\ngranite_docling');
    expect(vlm).toContain('name="do_picture_description"\r\n\r\ntrue');
    expect(vlm).toContain(
      'name="picture_description_preset"\r\n\r\ngranite_vision',
    );
    expect(vlm).toContain('name="do_picture_classification"\r\n\r\ntrue');
  });

  it('sends a custom picture description config instead of a preset', async () => {
    let body = '';
    const fetcher: typeof fetch = async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      body = await new Response(init?.body).text();
      return jsonResponse({ task_id: 'task-1', task_status: 'pending' });
    };

    await new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config({
        pictureDescription: true,
        pictureDescriptionPreset: 'ignored_preset',
        pictureDescriptionCustomConfig: '{"batch_size":2}',
      }),
      fetcher,
    ).submit('storage-key');

    expect(body).toContain(
      'name="picture_description_custom_config"\r\n\r\n{"batch_size":2}',
    );
    expect(body).not.toContain('picture_description_preset');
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
              status: 'success',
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
          status: 'success',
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
  });

  it('accepts the genuine result envelope and passes its document unchanged to the DTO', async () => {
    const document = genuineDoclingDocument();
    const expected =
      companyKnowledgeDoclingResultDto.parseCompanyKnowledgeDoclingResult(
        document,
      );
    const parseSpy = jest.spyOn(
      companyKnowledgeDoclingResultDto,
      'parseCompanyKnowledgeDoclingResult',
    );
    const adapter = adapterWithResponse({ status: 'success', document });

    try {
      const result = await adapter.getResult('genuine-task');

      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(parseSpy).toHaveBeenCalledWith(document);
      expect(result).toEqual(expected);
    } finally {
      parseSpy.mockRestore();
    }
  });

  it.each([
    ['missing status', { document: genuineDoclingDocument() }],
    [
      'non-success status',
      { status: 'failure', document: genuineDoclingDocument() },
    ],
    [
      'task_status-only alias',
      { task_status: 'success', document: genuineDoclingDocument() },
    ],
  ])('rejects a result envelope with %s', async (_case, envelope) => {
    await expect(
      adapterWithResponse(envelope).getResult('task-invalid-envelope'),
    ).rejects.toMatchObject({
      operation: 'result retrieval',
      kind: 'invalid response',
    });
  });

  it('rejects missing or malformed result documents and invalid Markdown', async () => {
    const responses: Array<[string, unknown]> = [
      ['missing document', { status: 'success' }],
      ['null document', { status: 'success', document: null }],
      ['array document', { status: 'success', document: [] }],
      [
        'missing Markdown',
        { status: 'success', document: { json_content: structuredDocument() } },
      ],
      [
        'non-string Markdown',
        {
          status: 'success',
          document: { md_content: 42, json_content: structuredDocument() },
        },
      ],
    ];

    for (const [label, response] of responses) {
      await expect(
        adapterWithResponse(response).getResult(`task-${label}`),
      ).rejects.toMatchObject({
        operation: 'result retrieval',
        kind: 'invalid response',
      });
    }
  });

  it('keeps result transport errors sanitized', async () => {
    const adapter = new CompanyKnowledgeDoclingHttpAdapter(
      new FixtureCompanyKnowledgeStorage(),
      config(),
      () =>
        Promise.resolve(
          new Response('private upstream response body', { status: 502 }),
        ),
    );

    let caught: unknown;
    try {
      await adapter.getResult('task-transport-error');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CompanyKnowledgeDoclingTransportError);
    expect(caught).toMatchObject({
      operation: 'result retrieval',
      kind: 'upstream',
      httpStatus: 502,
    });
    if (!(caught instanceof Error)) throw new Error('Expected an Error');
    expect(caught.message).not.toContain('private upstream response body');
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
