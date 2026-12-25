import {
  ArgumentMetadata,
  BadRequestException,
  Injectable,
  PipeTransform,
} from '@nestjs/common';
import { cleanFreeText, freeTextProblem, secretProblem } from './text-rules';

const SECRET_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'refreshToken',
  'token',
  'setupSecret',
  'code',
  'setupCode',
  'challenge',
]);

function labelFor(path: string) {
  return path || 'value';
}

export function floorText(value: string, path: string, secret = false) {
  if (secret) {
    const problem = secretProblem(value, labelFor(path));
    if (problem) throw new BadRequestException(problem);
    return value;
  }
  const cleaned = cleanFreeText(value);
  const problem = freeTextProblem(cleaned, labelFor(path));
  if (problem) throw new BadRequestException(problem);
  return cleaned;
}

export function applyInputFloor(
  value: unknown,
  path = '',
  secret = false,
): unknown {
  if (typeof value === 'string') return floorText(value, path, secret);
  if (Array.isArray(value))
    return value.map((item, index) =>
      applyInputFloor(item, `${path}[${index}]`, secret),
    );
  if (value === null || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value) as object | null;
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result = Object.create(prototype) as Record<string, unknown>;
  for (const [key, item] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    floorText(key, childPath);
    result[key] = applyInputFloor(
      item,
      childPath,
      secret || SECRET_KEYS.has(key),
    );
  }
  return result;
}

@Injectable()
export class InputFloorPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata) {
    if (
      metadata.type !== 'body' &&
      metadata.type !== 'query' &&
      metadata.type !== 'param'
    )
      return value;
    return applyInputFloor(
      value,
      metadata.data ?? '',
      SECRET_KEYS.has(metadata.data ?? ''),
    );
  }
}
