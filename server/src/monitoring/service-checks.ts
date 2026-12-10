import { companyKnowledgeDoclingConfig } from '../company-knowledge/company-knowledge-docling.config';
import nodemailer from 'nodemailer';
import { mailConfig } from '../auth/mail.provider';

export type ServiceCheck = {
  configured: boolean;
  /** Settings are present but wrong, e.g. a malformed URL. */
  invalid?: boolean;
  reachable?: boolean;
  latencyMs?: number;
  detail?: string;
};

const TIMEOUT_MS = 4000;
const CACHE_MS = 60 * 1000;
const cache = new Map<string, { at: number; value: ServiceCheck }>();

async function probe(url: string, headers: Record<string, string>) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      redirect: 'error',
    });
    await response.body?.cancel();
    return {
      reachable: response.ok,
      latencyMs: Date.now() - started,
      ...(response.ok ? {} : { detail: `HTTP ${response.status}` }),
    };
  } catch (error) {
    return {
      reachable: false,
      latencyMs: Date.now() - started,
      detail:
        error instanceof Error && error.name === 'AbortError'
          ? `No answer within ${TIMEOUT_MS / 1000} s`
          : 'Connection failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function cached(key: string, check: () => Promise<ServiceCheck>) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await check();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Whether mail settings are present; delivery itself shows in the queue. */
export function mailCheck(env: NodeJS.ProcessEnv = process.env): ServiceCheck {
  try {
    const config = mailConfig(env);
    return {
      configured: Boolean(env.SMTP_HOST),
      detail: env.SMTP_HOST
        ? `${config.host}:${config.port}`
        : 'Using the local development mail server',
    };
  } catch (error) {
    return {
      configured: false,
      invalid: true,
      detail: error instanceof Error ? error.message : 'Invalid mail settings',
    };
  }
}

export const SMTP_CHECK_TIMEOUT_MS = 10_000;

/** A short, safe reason: never the server's own words or credentials. */
function smtpFailure(error: unknown, timeoutMs: number) {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : '';
  if (code === 'ETIMEDOUT')
    return `No answer within ${Math.round(timeoutMs / 1000)} s`;
  if (code === 'EAUTH') return 'The mail server refused the sign-in';
  if (code === 'ETLS') return 'Secure connection (TLS) failed';
  if (code === 'EDNS') return 'Mail server name not found';
  if (code === 'EPROTOCOL') return 'Unexpected answer from the mail server';
  return 'Connection failed';
}

/**
 * Talks to the configured SMTP server without sending anything: connects,
 * waits for its greeting, says EHLO, upgrades with STARTTLS when offered
 * (required in production) and signs in if credentials are set.
 */
export function smtpCheck(
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = SMTP_CHECK_TIMEOUT_MS,
): Promise<ServiceCheck> {
  const settings = mailCheck(env);
  if (!settings.configured) return Promise.resolve(settings);
  const config = mailConfig(env);
  return cached(`smtp:${config.host}:${config.port}`, async () => {
    const started = Date.now();
    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.auth,
      requireTLS: config.production,
      logger: false,
      debug: false,
      connectionTimeout: timeoutMs,
      greetingTimeout: timeoutMs,
      socketTimeout: timeoutMs,
    });
    try {
      await transport.verify();
      return {
        ...settings,
        reachable: true,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      return {
        ...settings,
        reachable: false,
        latencyMs: Date.now() - started,
        detail: `${settings.detail}: ${smtpFailure(error, timeoutMs)}`,
      };
    } finally {
      transport.close();
    }
  });
}

export function doclingConfigured(env: NodeJS.ProcessEnv = process.env): {
  check: ServiceCheck;
  config?: ReturnType<typeof companyKnowledgeDoclingConfig>;
} {
  try {
    const config = companyKnowledgeDoclingConfig(env);
    return config.enabled && config.baseUrl
      ? { check: { configured: true }, config }
      : {
          check: {
            configured: false,
            detail: 'Turned off: built-in text extraction is used',
          },
        };
  } catch (error) {
    return {
      check: {
        configured: false,
        invalid: true,
        detail: error instanceof Error ? error.message : 'Invalid settings',
      },
    };
  }
}

export function doclingCheck(env: NodeJS.ProcessEnv = process.env) {
  const state = doclingConfigured(env);
  if (!state.config?.baseUrl) return Promise.resolve(state.check);
  const { baseUrl, apiKey } = state.config;
  return cached('docling', async () => ({
    configured: true,
    ...(await probe(
      new URL('health', `${baseUrl}/`).toString(),
      apiKey ? { 'X-Api-Key': apiKey } : {},
    )),
  }));
}

export function geminiConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.GEMINI_API_KEY?.trim());
}

/** Lists one model: free, and proves the key and network both work. */
export function geminiCheck(env: NodeJS.ProcessEnv = process.env) {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key)
    return Promise.resolve<ServiceCheck>({
      configured: false,
      detail:
        'GEMINI_API_KEY is not set: AI features and meaning search are off',
    });
  return cached('gemini', async () => ({
    configured: true,
    ...(await probe(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
      { 'x-goog-api-key': key },
    )),
  }));
}

export function clearServiceCheckCache() {
  cache.clear();
}
