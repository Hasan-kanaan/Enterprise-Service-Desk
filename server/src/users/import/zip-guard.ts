import { inflateRawSync } from 'node:zlib';

/** An .xlsx is a zip; refuse archives that unpack to more than this. */
export const MAX_UNPACKED_BYTES = 50 * 1024 * 1024;
const MAX_ENTRIES = 500;

export class UnsafeArchiveError extends Error {}

/**
 * Checks a zip archive before the spreadsheet library opens it: every entry
 * is actually inflated (sizes written in the archive can lie) with zlib's
 * output cap, so a zip bomb stops at the limit instead of filling memory.
 * Only stored and deflated entries are accepted; no encryption, no ZIP64.
 */
export function assertSafeZip(buffer: Buffer, limit = MAX_UNPACKED_BYTES) {
  const end = findEndOfCentralDirectory(buffer);
  const entries = buffer.readUInt16LE(end + 10);
  const directorySize = buffer.readUInt32LE(end + 12);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (
    entries === 0xffff ||
    directorySize === 0xffffffff ||
    directoryOffset === 0xffffffff
  )
    throw new UnsafeArchiveError('ZIP64 archives are not supported');
  if (entries > MAX_ENTRIES)
    throw new UnsafeArchiveError('The file has too many parts');
  if (directoryOffset + directorySize > end)
    throw new UnsafeArchiveError('The file is damaged');

  let remaining = limit;
  let at = directoryOffset;
  for (let i = 0; i < entries; i++) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== 0x02014b50)
      throw new UnsafeArchiveError('The file is damaged');
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const compressedSize = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    if (flags & 0x1)
      throw new UnsafeArchiveError(
        'Password-protected files are not supported',
      );
    if (method !== 0 && method !== 8)
      throw new UnsafeArchiveError('The file uses an unsupported compression');
    if (
      localOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localOffset) !== 0x04034b50
    )
      throw new UnsafeArchiveError('The file is damaged');
    const dataStart =
      localOffset +
      30 +
      buffer.readUInt16LE(localOffset + 26) +
      buffer.readUInt16LE(localOffset + 28);
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    if (data.length !== compressedSize)
      throw new UnsafeArchiveError('The file is damaged');
    let unpacked: number;
    if (method === 0) unpacked = data.length;
    else {
      try {
        unpacked = inflateRawSync(data, {
          maxOutputLength: remaining + 1,
        }).length;
      } catch (error) {
        if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE')
          throw new UnsafeArchiveError('The file unpacks to too much data');
        throw new UnsafeArchiveError('The file is damaged');
      }
    }
    remaining -= unpacked;
    if (remaining < 0)
      throw new UnsafeArchiveError('The file unpacks to too much data');
    at += 46 + nameLength + extraLength + commentLength;
  }
}

function findEndOfCentralDirectory(buffer: Buffer) {
  // The record is 22 bytes plus a comment of at most 65,535 bytes.
  const stop = Math.max(0, buffer.length - 22 - 0xffff);
  for (let at = buffer.length - 22; at >= stop; at--)
    if (buffer.readUInt32LE(at) === 0x06054b50) return at;
  throw new UnsafeArchiveError('The file is not a valid .xlsx file');
}
