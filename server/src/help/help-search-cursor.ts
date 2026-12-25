import { BadRequestException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

export const HELP_SEARCH_MAX_RESULTS = 200;
export const HELP_CURSOR_MAX_LENGTH = 1200;

const VERSION = 2;
const SCOPE_BYTES = 8;
const HEADER_BYTES = 1 + SCOPE_BYTES;
const MAX_ID = 2147483647;

export type HelpSearchCursorScope = {
  search: string;
  tab: string;
  categoryId?: number;
};

function fingerprint({ search, tab, categoryId }: HelpSearchCursorScope) {
  return createHash('sha256')
    .update(JSON.stringify([search, tab, categoryId ?? null]))
    .digest()
    .subarray(0, SCOPE_BYTES);
}

export function writeHelpSearchCursor(
  scope: HelpSearchCursorScope,
  seen: readonly number[],
) {
  const bytes = [VERSION, ...fingerprint(scope)];
  let previous = 0;
  for (const id of [...seen].sort((a, b) => a - b)) {
    let step = id - previous;
    previous = id;
    while (step > 127) {
      bytes.push((step % 128) + 128);
      step = Math.floor(step / 128);
    }
    bytes.push(step);
  }
  return Buffer.from(bytes).toString('base64url');
}

export function readHelpSearchCursor(
  scope: HelpSearchCursorScope,
  cursor?: string,
): number[] {
  if (cursor === undefined) return [];
  const seen = decode(scope, cursor);
  if (!seen || writeHelpSearchCursor(scope, seen) !== cursor)
    throw new BadRequestException('Invalid list cursor');
  return seen;
}

function decode(scope: HelpSearchCursorScope, cursor: string) {
  if (
    cursor.length > HELP_CURSOR_MAX_LENGTH ||
    !/^[A-Za-z0-9_-]+$/.test(cursor)
  )
    return null;
  const bytes = Buffer.from(cursor, 'base64url');
  if (
    bytes.length <= HEADER_BYTES ||
    bytes[0] !== VERSION ||
    !timingSafeEqual(bytes.subarray(1, HEADER_BYTES), fingerprint(scope))
  )
    return null;
  const seen: number[] = [];
  let id = 0;
  let step = 0;
  let scale = 1;
  for (const byte of bytes.subarray(HEADER_BYTES)) {
    step += (byte % 128) * scale;
    if (step > MAX_ID) return null;
    if (byte > 127) {
      scale *= 128;
      continue;
    }
    id += step;
    if (step < 1 || id > MAX_ID) return null;
    seen.push(id);
    if (seen.length >= HELP_SEARCH_MAX_RESULTS) return null;
    step = 0;
    scale = 1;
  }
  return scale === 1 ? seen : null;
}
