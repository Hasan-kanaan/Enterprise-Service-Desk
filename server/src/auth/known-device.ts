import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { CookieOptions } from 'express';
import { jwtSecret, refreshCookieOptions } from '../security/security.config';

export const KNOWN_DEVICE_COOKIE = 'known_device';
const LIFETIME_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_ACCOUNTS = 5;

const signature = (id: string, expires: string, email: string) =>
  createHmac('sha256', jwtSecret())
    .update(JSON.stringify(['known-device', id, expires, email]))
    .digest('base64url');

function readEntries(cookie: string | undefined, now: number) {
  if (typeof cookie !== 'string' || cookie.length > 1000) return [];
  return cookie
    .split('~')
    .slice(0, MAX_ACCOUNTS)
    .map((entry) => entry.split('.'))
    .filter(
      ([id, expires, signed, extra]) =>
        id &&
        signed &&
        extra === undefined &&
        /^\d{1,16}$/.test(expires) &&
        Number(expires) > now,
    );
}

function belongsTo([id, expires, signed]: string[], email: string) {
  const expected = Buffer.from(signature(id, expires, email));
  const given = Buffer.from(signed);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function knownDeviceId(
  cookie: string | undefined,
  email: string,
  now = Date.now(),
) {
  return readEntries(cookie, now).find((entry) => belongsTo(entry, email))?.[0];
}

export function rememberDevice(
  cookie: string | undefined,
  email: string,
  now = Date.now(),
) {
  const others = readEntries(cookie, now).filter(
    (entry) => !belongsTo(entry, email),
  );
  const id =
    knownDeviceId(cookie, email, now) ?? randomBytes(16).toString('base64url');
  const expires = String(now + LIFETIME_MS);
  return [[id, expires, signature(id, expires, email)], ...others]
    .slice(0, MAX_ACCOUNTS)
    .map((entry) => entry.join('.'))
    .join('~');
}

export function knownDeviceCookieOptions(): CookieOptions {
  return {
    ...refreshCookieOptions(),
    path: '/auth/login',
    maxAge: LIFETIME_MS,
  };
}
