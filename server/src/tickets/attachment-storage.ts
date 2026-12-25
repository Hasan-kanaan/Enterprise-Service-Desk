import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { decodeUploadName, fileNameProblem } from '../common/input/text-rules';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { validateCsv } from './csv-validation';
import { validVideo } from './video-validation';

export const NON_VIDEO_LIMIT = 12 * 1024 * 1024;
export const VIDEO_LIMIT = 30 * 1024 * 1024;
export const ATTACHMENT_BATCH_LIMIT = 60 * 1024 * 1024;
export function uploadLimit(name: string) {
  return /\.(mp4|webm)$/i.test(name) ? VIDEO_LIMIT : NON_VIDEO_LIMIT;
}

export type Upload = {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
};
export type StoredUpload = {
  filename: string;
  contentType: string;
  byteSize: number;
  storageKey: string;
  digest: string;
};
export type UploadBatch = { files: StoredUpload[]; used: boolean };
export const attachmentSelect = {
  id: true,
  filename: true,
  contentType: true,
  byteSize: true,
  createdAt: true,
  deletedAt: true,
  retentionRemoved: true,
} as const;
export function attachmentView<
  T extends {
    deletedAt: Date | null;
    filename: string;
    contentType: string;
    byteSize: number;
  },
>(file: T) {
  return file.deletedAt
    ? { ...file, filename: null, contentType: null, byteSize: null }
    : file;
}

const types: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
export function validateUpload(file: Upload): Omit<StoredUpload, 'storageKey'> {
  const originalName = decodeUploadName(file.originalname);
  const nameProblem = fileNameProblem(originalName);
  if (nameProblem) throw new BadRequestException(nameProblem);
  if (file.buffer.length > uploadLimit(file.originalname))
    throw new BadRequestException(
      `${originalName} is too large. The limit is 12 MiB, or 30 MiB for video`,
    );
  const filename = originalName
    .replace(/\\/g, '/')
    .split('/')
    .pop()!
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(-200);
  const extension = extname(filename).toLowerCase();
  const contentType = types[extension];
  const video = extension === '.mp4' || extension === '.webm';
  if (
    !contentType ||
    !filename ||
    (video && file.mimetype !== contentType) ||
    (file.mimetype !== contentType &&
      file.mimetype !== 'application/octet-stream' &&
      !(extension === '.csv' && file.mimetype === 'application/vnd.ms-excel'))
  )
    throw new BadRequestException(
      `${filename || 'This file'} is not a supported file type`,
    );
  const b = file.buffer;
  let valid = true;
  if (extension === '.mp4' || extension === '.webm')
    valid = validVideo(b, extension);
  else if (extension === '.png')
    valid = b
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  else if (extension === '.jpg' || extension === '.jpeg')
    valid = b[0] === 255 && b[1] === 216 && b[2] === 255;
  else if (extension === '.webp')
    valid =
      b.subarray(0, 4).equals(Buffer.from('RIFF')) &&
      b.subarray(8, 12).equals(Buffer.from('WEBP'));
  else if (extension === '.pdf')
    valid = b.subarray(0, 5).equals(Buffer.from('%PDF-'));
  else {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(b);
      valid =
        // eslint-disable-next-line no-control-regex -- Intentionally reject binary control bytes in text uploads.
        !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) &&
        !/^\s*(?:<!doctype\s+html|<html|<script|#!)/i.test(text);
      if (extension === '.json') JSON.parse(text);
    } catch {
      valid = false;
    }
  }
  if (!valid)
    throw new BadRequestException(
      `The content of ${filename} does not match its file type`,
    );
  if (extension === '.csv')
    validateCsv(new TextDecoder('utf-8', { fatal: true }).decode(b));
  return {
    filename,
    contentType,
    byteSize: b.length,
    digest: createHash('sha256').update(b).digest('hex'),
  };
}

export abstract class AttachmentStorage {
  abstract put(key: string, bytes: Buffer): Promise<void>;
  abstract read(key: string): Promise<Buffer>;
  abstract stream(key: string): Readable;
  abstract remove(key: string): Promise<void>;
}

/**
 * Shown when a file's record exists but its bytes don't, e.g. after a
 * database restore (attachments are not backed up).
 */
export const FILE_NO_LONGER_AVAILABLE = 'This file is no longer available';

export function isMissingAttachmentError(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined;
  return code === 404 || code === '404' || code === 'ENOENT';
}

@Injectable()
export class LocalAttachmentStorage extends AttachmentStorage {
  constructor(
    private readonly directory = resolve(
      process.env.ATTACHMENT_STORAGE_DIR || '.attachments',
    ),
  ) {
    super();
  }
  private path(key: string) {
    if (!/^[0-9a-f-]{36}$/.test(key))
      throw new Error('Invalid storage identifier');
    return join(this.directory, key);
  }
  async put(key: string, bytes: Buffer) {
    const path = this.path(key);
    await mkdir(this.directory, {
      recursive: true,
      mode: 0o700,
    });
    try {
      await writeFile(path + '.tmp', bytes, { flag: 'wx', mode: 0o600 });
      await rename(path + '.tmp', path);
    } catch (error) {
      await unlink(path + '.tmp').catch(() => undefined);
      throw error;
    }
  }
  async read(key: string) {
    try {
      return await readFile(this.path(key));
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT')
          throw new NotFoundException(FILE_NO_LONGER_AVAILABLE);
      }
      throw new ServiceUnavailableException(
        'Attachment storage download failed',
      );
    }
  }
  stream(key: string) {
    return createReadStream(this.path(key));
  }
  async remove(key: string) {
    await unlink(this.path(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
@Injectable()
export class AttachmentUploads {
  constructor(private readonly storage: AttachmentStorage) {}
  async run<T>(
    uploads: Upload[],
    operation: (batch: UploadBatch) => Promise<T>,
  ): Promise<T> {
    if (uploads.length > 5)
      throw new BadRequestException('Maximum 5 attachments');
    if (
      uploads.reduce((total, upload) => total + upload.buffer.length, 0) >
      ATTACHMENT_BATCH_LIMIT
    )
      throw new BadRequestException('Maximum total attachment size is 60 MiB');
    const files = uploads.map((upload) => ({
      ...validateUpload(upload),
      storageKey: randomUUID(),
    }));
    const batch = { files, used: false };
    let committed = false;
    try {
      for (let i = 0; i < files.length; i++)
        await this.storage.put(files[i].storageKey, uploads[i].buffer);
      const result = await operation(batch);
      committed = batch.used;
      return result;
    } finally {
      if (!committed) {
        const cleanup = await Promise.allSettled(
          files.map((file) => this.storage.remove(file.storageKey)),
        );
        if (cleanup.some((result) => result.status === 'rejected'))
          new Logger('AttachmentUploads').error(
            'Private orphan file cleanup failed; storage maintenance required',
          );
      }
    }
  }
}
