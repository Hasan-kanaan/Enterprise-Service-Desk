export interface CompanyKnowledgeDoclingConfig {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  submissionTimeoutMs: number;
  pollingTimeoutMs: number;
  resultTimeoutMs: number;
}

const DEFAULT_TIMEOUTS = {
  submissionTimeoutMs: 120_000,
  pollingTimeoutMs: 30_000,
  resultTimeoutMs: 180_000,
} as const;

const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 600_000;

function parseEnabled(value: string | undefined): boolean {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error('COMPANY_KNOWLEDGE_DOCLING_ENABLED must be true or false');
}

function containsControlCharacters(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint < 32 || codePoint === 127))
      return true;
  }
  return false;
}

function parseTimeout(
  env: NodeJS.ProcessEnv,
  name: string,
  defaultValue: number,
): number {
  const value = env[name];
  if (value === undefined) return defaultValue;
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be an integer`);
  const timeoutMs = Number(value);
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < MIN_TIMEOUT_MS ||
    timeoutMs > MAX_TIMEOUT_MS
  )
    throw new Error(`${name} must be between 1000 and 600000`);
  return timeoutMs;
}

function parseBaseUrl(value: string, nodeEnv: string | undefined): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL must be an absolute HTTP(S) URL',
    );
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    value.includes('?') ||
    value.includes('#') ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL must be an origin without credentials, path, query, or fragment',
    );

  if (
    url.protocol === 'http:' &&
    !(
      nodeEnv === 'development' &&
      url.hostname === 'localhost' &&
      url.port === '5002'
    )
  )
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL must use HTTPS outside local development',
    );

  return url.origin;
}

export function companyKnowledgeDoclingConfig(
  env: NodeJS.ProcessEnv = process.env,
): CompanyKnowledgeDoclingConfig {
  const enabled = parseEnabled(env.COMPANY_KNOWLEDGE_DOCLING_ENABLED);
  const configuredBaseUrl = env.COMPANY_KNOWLEDGE_DOCLING_BASE_URL?.trim();
  if (enabled && !configuredBaseUrl)
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL is required when Docling is enabled',
    );

  const apiKey = env.COMPANY_KNOWLEDGE_DOCLING_API_KEY?.trim();
  if (apiKey && containsControlCharacters(apiKey))
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_API_KEY contains invalid characters',
    );

  return {
    enabled,
    ...(configuredBaseUrl
      ? {
          baseUrl: parseBaseUrl(configuredBaseUrl, env.NODE_ENV),
        }
      : {}),
    ...(apiKey ? { apiKey } : {}),
    submissionTimeoutMs: parseTimeout(
      env,
      'COMPANY_KNOWLEDGE_DOCLING_SUBMISSION_TIMEOUT_MS',
      DEFAULT_TIMEOUTS.submissionTimeoutMs,
    ),
    pollingTimeoutMs: parseTimeout(
      env,
      'COMPANY_KNOWLEDGE_DOCLING_POLLING_TIMEOUT_MS',
      DEFAULT_TIMEOUTS.pollingTimeoutMs,
    ),
    resultTimeoutMs: parseTimeout(
      env,
      'COMPANY_KNOWLEDGE_DOCLING_RESULT_TIMEOUT_MS',
      DEFAULT_TIMEOUTS.resultTimeoutMs,
    ),
  };
}
