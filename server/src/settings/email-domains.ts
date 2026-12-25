import { domainToASCII } from 'node:url';
import { runtimeSettings } from './runtime-settings';

export const EMAIL_DOMAIN =
  /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export const normalizeEmailDomain = (value: string) =>
  domainToASCII(value.trim().replace(/^@/, '').toLowerCase()) || value.trim();

export function emailDomainProblem(
  email: string,
  allowed: readonly string[] = runtimeSettings().allowedEmailDomains,
) {
  if (!allowed.length) return null;
  const domain = domainToASCII(email.slice(email.lastIndexOf('@') + 1));
  return allowed.includes(domain.toLowerCase())
    ? null
    : `Use a company email address (${allowed.map((item) => `@${item}`).join(', ')}).`;
}
