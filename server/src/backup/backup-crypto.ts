import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BackupKey } from './backup.config';

/**
 * Backup file layout:
 *   "ESDBACKUP" | version (1 byte) | key ID length (1 byte) | key ID | IV (12)
 *   | AES-256-GCM ciphertext | tag (16)
 * The whole header is authenticated as additional data, so the key ID and
 * IV can't be swapped without the restore failing.
 */
const MAGIC = Buffer.from('ESDBACKUP', 'ascii');
const VERSION = 1;
const IV_BYTES = 12;
export const TAG_BYTES = 16;

export function backupHeader(keyId: string, iv: Buffer) {
  const id = Buffer.from(keyId, 'ascii');
  return Buffer.concat([MAGIC, Buffer.from([VERSION, id.length]), id, iv]);
}

export function parseBackupHeader(bytes: Buffer) {
  if (
    bytes.length < MAGIC.length + 2 ||
    !bytes.subarray(0, MAGIC.length).equals(MAGIC)
  )
    throw new Error('Not a service desk backup file');
  const version = bytes[MAGIC.length];
  if (version !== VERSION)
    throw new Error(`Unsupported backup format version ${version}`);
  const idLength = bytes[MAGIC.length + 1];
  const idStart = MAGIC.length + 2;
  const ivStart = idStart + idLength;
  const length = ivStart + IV_BYTES;
  if (bytes.length < length) throw new Error('Backup header is truncated');
  return {
    keyId: bytes.subarray(idStart, ivStart).toString('ascii'),
    iv: bytes.subarray(ivStart, length),
    length,
  };
}

/**
 * Encrypts a stream. `beforeEnd` runs before the tag is written: when it
 * throws (for example pg_dump exited with an error), the stream fails and the
 * upload is abandoned instead of storing a truncated backup.
 */
export function encryptStream(
  key: BackupKey,
  beforeEnd: () => Promise<void> = async () => {},
) {
  const iv = randomBytes(IV_BYTES);
  const header = backupHeader(key.id, iv);
  const cipher = createCipheriv('aes-256-gcm', key.bytes, iv);
  cipher.setAAD(header);
  let started = false;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      if (!started) {
        started = true;
        this.push(header);
      }
      callback(null, cipher.update(chunk));
    },
    flush(callback: TransformCallback) {
      beforeEnd().then(
        () => {
          if (!started) this.push(header);
          this.push(cipher.final());
          callback(null, cipher.getAuthTag());
        },
        (error: Error) => callback(error),
      );
    },
  });
}

/** Counts bytes and computes the SHA-256 of whatever passes through. */
export function measureStream() {
  const hash = createHash('sha256');
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      hash.update(chunk);
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  return {
    stream,
    result: () => ({ sizeBytes: bytes, sha256: hash.digest('hex') }),
  };
}

export async function fileSha256(path: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** The key ID a backup file was encrypted with, read from its header. */
export async function backupFileKeyId(path: string) {
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(MAGIC.length + 2 + 255 + IV_BYTES);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return parseBackupHeader(head.subarray(0, bytesRead)).keyId;
  } finally {
    await handle.close();
  }
}

/**
 * Decrypts a backup file into another file. The tag is checked at the end,
 * so the output must not be used unless this resolves; on failure the
 * partial output is the caller's to delete.
 */
export async function decryptFile(
  source: string,
  destination: string,
  key: BackupKey,
) {
  const handle = await open(source, 'r');
  let header: ReturnType<typeof parseBackupHeader>;
  let size: number;
  const tag = Buffer.alloc(TAG_BYTES);
  try {
    size = (await handle.stat()).size;
    const head = Buffer.alloc(
      Math.min(size, MAGIC.length + 2 + 255 + IV_BYTES),
    );
    await handle.read(head, 0, head.length, 0);
    header = parseBackupHeader(head);
    if (size < header.length + TAG_BYTES)
      throw new Error('Backup file is truncated');
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally {
    await handle.close();
  }
  if (header.keyId !== key.id)
    throw new Error(
      `This backup was encrypted with key "${header.keyId}", but BACKUP_ENCRYPTION_KEY_ID is "${key.id}". Set the key it was made with.`,
    );
  const decipher = createDecipheriv('aes-256-gcm', key.bytes, header.iv);
  decipher.setAAD(backupHeader(header.keyId, header.iv));
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      createReadStream(source, {
        start: header.length,
        end: size - TAG_BYTES - 1,
      }),
      decipher,
      createWriteStream(destination, { mode: 0o600 }),
    );
  } catch (error) {
    // Not `instanceof Error`: errors from Node internals may come from
    // another realm (as under Jest).
    const message = (error as { message?: unknown })?.message;
    if (typeof message === 'string' && /unable to authenticate/i.test(message))
      throw new Error(
        'The backup failed its integrity check: wrong key, or the file is damaged.',
      );
    throw error;
  }
  return { keyId: header.keyId };
}
