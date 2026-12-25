import { BadRequestException } from '@nestjs/common';
import { registerDecorator } from 'class-validator';
import { COMMON_PASSWORDS } from './common-passwords';

export function validPassword(value: unknown, minimum = 8): value is string {
  return (
    typeof value === 'string' &&
    [...value].length >= minimum &&
    Buffer.byteLength(value, 'utf8') <= 72
  );
}

const passwordLengthMessage = (minimum: number) =>
  `Use a password of at least ${minimum} and at most 72 characters. Letters with accents and emoji count more than once.`;

export function assertPassword(value: unknown, minimum = 8) {
  if (!validPassword(value, minimum))
    throw new BadRequestException(passwordLengthMessage(minimum));
}

export function Password(minimum = 8): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'password',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown) => validPassword(value, minimum),
        defaultMessage: () => passwordLengthMessage(minimum),
      },
    });
}

let common: Set<string> | undefined;
/** Parts of a person a password must not contain: 4+ letters, any case. */
function personalParts(person: { email: string; displayName: string }) {
  const local = person.email.split('@')[0].toLowerCase();
  const nameParts = person.displayName.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [local, ...nameParts].filter(
    (part) => [...part.replace(/[^\p{L}]/gu, '')].length >= 4,
  );
}

/**
 * Checked when someone chooses their own password (activation, reset,
 * change): not one of the 10,000 most common passwords, and not containing
 * their email's local part or a part of their name, ignoring case.
 */
export function passwordProblem(
  password: string,
  person: { email: string; displayName: string },
): string | null {
  common ??= new Set(COMMON_PASSWORDS.split(/\r?\n/));
  const lower = password.toLowerCase();
  const word = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  if (
    common.has(lower) ||
    (word.length >= 4 && lower.length - word.length <= 6 && common.has(word))
  )
    return 'This password is too common. Choose one that is harder to guess.';
  const part = personalParts(person).find((value) => lower.includes(value));
  if (part)
    return `Your password must not contain "${part}", which is part of your name or email address.`;
  return null;
}

export function assertPasswordPolicy(
  password: string,
  person: { email: string; displayName: string },
) {
  const problem = passwordProblem(password, person);
  if (problem) throw new BadRequestException(problem);
}
