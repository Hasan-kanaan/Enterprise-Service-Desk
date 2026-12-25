import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface CompanyKnowledgeDoclingConfig {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  submissionTimeoutMs: number;
  pollingTimeoutMs: number;
  resultTimeoutMs: number;
  pipeline: 'standard' | 'vlm';
  vlmPreset?: string;
  pictureDescription: boolean;
  pictureDescriptionPreset?: string;
  pictureDescriptionCustomConfig?: string;
  pictureClassification: boolean;
}

export type CompanyKnowledgeDoclingConfigFileReader = (path: string) => string;

const MAX_CUSTOM_CONFIG_BYTES = 64 * 1024;
const CUSTOM_CONFIG_FILE_VARIABLE =
  'COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_CONFIG_FILE';

function parseCustomConfigFile(
  value: string | undefined,
  readFile: CompanyKnowledgeDoclingConfigFileReader,
): string | undefined {
  const path = value?.trim();
  if (!path) return undefined;
  let contents: string;
  try {
    contents = readFile(resolve(path));
  } catch {
    throw new Error(`${CUSTOM_CONFIG_FILE_VARIABLE} could not be read`);
  }
  if (Buffer.byteLength(contents) > MAX_CUSTOM_CONFIG_BYTES)
    throw new Error(`${CUSTOM_CONFIG_FILE_VARIABLE} must be at most 64 KiB`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      contents.charCodeAt(0) === 0xfeff ? contents.slice(1) : contents,
    );
  } catch {
    throw new Error(`${CUSTOM_CONFIG_FILE_VARIABLE} must contain valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error(
      `${CUSTOM_CONFIG_FILE_VARIABLE} must contain a JSON object`,
    );
  return JSON.stringify(parsed);
}

export const COMPANY_KNOWLEDGE_DOCLING_CONFIG =
  'COMPANY_KNOWLEDGE_DOCLING_CONFIG';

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

function parseBoolean(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[name];
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error(`${name} must be true or false`);
}

function parsePipeline(value: string | undefined): 'standard' | 'vlm' {
  if (value === undefined || value === '' || value === 'standard')
    return 'standard';
  if (value === 'vlm') return 'vlm';
  throw new Error('COMPANY_KNOWLEDGE_DOCLING_PIPELINE must be standard or vlm');
}

function parsePreset(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(value))
    throw new Error(`${name} must be a docling-serve preset ID`);
  return value;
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
  if (containsControlCharacters(value))
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL contains invalid characters',
    );
  const normalizedValue = value.trim();
  let url: URL;
  try {
    url = new URL(normalizedValue);
  } catch {
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL must be an absolute HTTP(S) URL',
    );
  }

  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    normalizedValue.includes('?') ||
    normalizedValue.includes('#') ||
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
  readFile: CompanyKnowledgeDoclingConfigFileReader = (path) =>
    readFileSync(path, 'utf8'),
): CompanyKnowledgeDoclingConfig {
  const enabled = parseEnabled(env.COMPANY_KNOWLEDGE_DOCLING_ENABLED);
  const rawBaseUrl = env.COMPANY_KNOWLEDGE_DOCLING_BASE_URL;
  if (rawBaseUrl !== undefined && containsControlCharacters(rawBaseUrl))
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL contains invalid characters',
    );
  const configuredBaseUrl = rawBaseUrl?.trim();
  if (enabled && !configuredBaseUrl)
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL is required when Docling is enabled',
    );

  const rawApiKey = env.COMPANY_KNOWLEDGE_DOCLING_API_KEY;
  if (rawApiKey !== undefined && containsControlCharacters(rawApiKey))
    throw new Error(
      'COMPANY_KNOWLEDGE_DOCLING_API_KEY contains invalid characters',
    );
  const apiKey = rawApiKey?.trim();
  const baseUrl =
    rawBaseUrl !== undefined && configuredBaseUrl
      ? parseBaseUrl(rawBaseUrl, env.NODE_ENV)
      : undefined;

  const pictureDescription = parseBoolean(
    env,
    'COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION',
  );
  const pictureDescriptionPreset = parsePreset(
    env,
    'COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_PRESET',
  );
  const pictureDescriptionCustomConfig = parseCustomConfigFile(
    env[CUSTOM_CONFIG_FILE_VARIABLE],
    readFile,
  );
  if (pictureDescriptionPreset && pictureDescriptionCustomConfig)
    throw new Error(
      `Set either COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION_PRESET or ${CUSTOM_CONFIG_FILE_VARIABLE}, not both`,
    );
  if (
    !pictureDescription &&
    (pictureDescriptionPreset || pictureDescriptionCustomConfig)
  )
    throw new Error(
      'Picture description settings require COMPANY_KNOWLEDGE_DOCLING_PICTURE_DESCRIPTION=true',
    );

  return {
    enabled,
    ...(baseUrl ? { baseUrl } : {}),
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
    pipeline: parsePipeline(env.COMPANY_KNOWLEDGE_DOCLING_PIPELINE),
    ...optional(
      'vlmPreset',
      parsePreset(env, 'COMPANY_KNOWLEDGE_DOCLING_VLM_PRESET'),
    ),
    pictureDescription,
    ...optional('pictureDescriptionPreset', pictureDescriptionPreset),
    ...optional(
      'pictureDescriptionCustomConfig',
      pictureDescriptionCustomConfig,
    ),
    pictureClassification: parseBoolean(
      env,
      'COMPANY_KNOWLEDGE_DOCLING_PICTURE_CLASSIFICATION',
    ),
  };
}

function optional<K extends string>(
  key: K,
  value: string | undefined,
): Partial<Record<K, string>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}
