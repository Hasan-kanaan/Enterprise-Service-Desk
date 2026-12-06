import { deployedMode } from '../security/security.config';

const delaySeconds = Number(
  process.env.NOTIFICATION_EMAIL_DELAY_SECONDS ?? 120,
);
if (!Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > 86400)
  throw new Error(
    'NOTIFICATION_EMAIL_DELAY_SECONDS must be an integer from 0 to 86400',
  );

/** Grace period so people already reading in the app are not emailed too. */
export const NOTIFICATION_EMAIL_DELAY_MS = delaySeconds * 1000;
export const NOTIFICATION_EMAIL_SWEEP_INTERVAL_MS = 15 * 1000;
export const NOTIFICATION_EMAIL_BATCH_SIZE = 25;
/** How long a claimed email stays reserved for the worker that claimed it. */
export const NOTIFICATION_EMAIL_LEASE_MS = 5 * 60 * 1000;
export const NOTIFICATION_EMAIL_RETRY_DELAYS_MS = [
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
];
/** Finished (sent, skipped, failed) rows are kept this long for support. */
export const NOTIFICATION_EMAIL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const NOTIFICATION_EMAIL_PURGE_INTERVAL_MS = 60 * 60 * 1000;
export const NOTIFICATION_EMAIL_PURGE_BATCH_SIZE = 1000;
export const NOTIFICATION_EMAIL_MAX_ATTEMPTS =
  NOTIFICATION_EMAIL_RETRY_DELAYS_MS.length + 1;

/**
 * Public base URL of this API, used for the RFC 8058 one-click unsubscribe
 * header that mail apps POST to directly. Optional: without it, the header
 * points at the web unsubscribe page instead.
 */
export function apiPublicUrl(env: NodeJS.ProcessEnv = process.env) {
  if (!env.API_PUBLIC_URL) return null;
  const url = new URL(env.API_PUBLIC_URL);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (deployedMode(env) && url.protocol !== 'https:')
  )
    throw new Error('Invalid API_PUBLIC_URL');
  return url.toString().replace(/\/$/, '');
}
