import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { decodeUploadName, fileNameProblem } from '../common/input/text-rules';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { open, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import {
  catchError,
  concatMap,
  finalize,
  from,
  map,
  mergeMap,
  throwError,
} from 'rxjs';
import type { Observable } from 'rxjs';

export const COMPANY_KNOWLEDGE_UPLOAD_LIMIT = 50 * 1024 * 1024;

export type CompanyKnowledgeUpload = {
  path: string;
  stagingDirectory: string;
  originalName: string;
  contentType: string;
  byteSize: number;
  sha256: string;
};

type StagedMultipartFile = {
  originalname: string;
  mimetype: string;
  path?: string;
  stagingDirectory?: string;
  size?: number;
  sha256?: string;
  stream: Readable & { truncated?: boolean };
};

const expectedTypes: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
};

function safeFilename(originalName: string) {
  const decodedName = decodeUploadName(originalName);
  const problem = fileNameProblem(decodedName);
  if (problem) throw new BadRequestException(problem);
  const filename = decodedName
    .replace(/\\/g, '/')
    .split('/')
    .pop()!
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^\.+|[. ]+$/g, '')
    .slice(-200);
  if (!filename) throw new BadRequestException('Invalid filename');
  return filename;
}

function contentTypeFor(filename: string, mimetype: string) {
  const extension = extname(filename).toLowerCase();
  const contentType = expectedTypes[extension];
  if (!contentType)
    throw new BadRequestException('Unsupported company document type');
  const allowedMimeTypes =
    extension === '.md' || extension === '.markdown'
      ? [contentType, 'text/plain', 'application/octet-stream']
      : [contentType, 'application/octet-stream'];
  if (!allowedMimeTypes.includes(mimetype))
    throw new BadRequestException('File type does not match its extension');
  return contentType;
}

async function readAt(
  handle: Awaited<ReturnType<typeof open>>,
  offset: number,
  length: number,
) {
  const buffer = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const result = await handle.read(
      buffer,
      total,
      length - total,
      offset + total,
    );
    if (result.bytesRead === 0) break;
    total += result.bytesRead;
  }
  return buffer.subarray(0, total);
}

async function validPdf(path: string, byteSize: number) {
  if (byteSize < 32) return false;
  const handle = await open(path, 'r');
  try {
    const header = await readAt(handle, 0, 8);
    if (!/^%PDF-[1-2]\.\d/.test(header.toString('latin1'))) return false;
    const tailLength = Math.min(2048, byteSize);
    const tailStart = byteSize - tailLength;
    const tail = await readAt(handle, tailStart, tailLength);
    const match = /startxref\s+(\d+)\s+%%EOF(?:\s|$)/.exec(
      tail.toString('latin1'),
    );
    if (!match) return false;

    const offset = Number(match[1]);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= byteSize)
      return false;
    const xref = await readAt(handle, offset, Math.min(512, byteSize - offset));
    const text = xref.toString('latin1');
    return (
      /^\s*xref(?:\s|$)/.test(text) ||
      /^\s*\d+\s+\d+\s+obj\b[\s\S]{0,256}?\/Type\s*\/XRef\b/.test(text)
    );
  } finally {
    await handle.close();
  }
}

async function validText(path: string) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let first = true;
  try {
    for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
      // A PDF is plain ASCII, but it is not a text document.
      if (first && /^%PDF-/.test(chunk.subarray(0, 5).toString('latin1')))
        return false;
      first = false;
      const text = decoder.decode(chunk, { stream: true });
      // eslint-disable-next-line no-control-regex -- Reject binary control bytes in text documents.
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return false;
    }
    const tail = decoder.decode();
    // eslint-disable-next-line no-control-regex -- Reject binary control bytes in text documents.
    return !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(tail);
  } catch {
    return false;
  }
}

export async function validateCompanyKnowledgeUpload(
  file: StagedMultipartFile,
): Promise<CompanyKnowledgeUpload> {
  if (
    !file.path ||
    !file.stagingDirectory ||
    !Number.isSafeInteger(file.size) ||
    file.size! > COMPANY_KNOWLEDGE_UPLOAD_LIMIT ||
    !file.sha256
  )
    throw new PayloadTooLargeException(
      'Maximum company document size is 50 MiB',
    );

  const originalName = safeFilename(file.originalname);
  const contentType = contentTypeFor(originalName, file.mimetype);
  const valid =
    extname(originalName).toLowerCase() === '.pdf'
      ? await validPdf(file.path, file.size!)
      : await validText(file.path);
  if (!valid)
    throw new BadRequestException(
      'File content does not match an allowed format',
    );

  return {
    path: file.path,
    stagingDirectory: file.stagingDirectory,
    originalName,
    contentType,
    byteSize: file.size!,
    sha256: file.sha256,
  };
}

export async function removeCompanyKnowledgeStagedFile(
  file: { stagingDirectory?: string } | undefined,
) {
  if (file?.stagingDirectory)
    await rm(file.stagingDirectory, { recursive: true, force: true });
}

export const boundedCompanyKnowledgeFileStorage = {
  _handleFile(
    _req: object,
    file: StagedMultipartFile,
    callback: (
      error: Error | null,
      info?: {
        path: string;
        stagingDirectory: string;
        size: number;
        sha256: string;
      },
    ) => void,
  ) {
    let callbackCalled = false;
    let stagingDirectory: string | undefined;
    const finish = (
      error: Error | null,
      info?: {
        path: string;
        stagingDirectory: string;
        size: number;
        sha256: string;
      },
    ) => {
      if (callbackCalled) return;
      callbackCalled = true;
      callback(error, info);
    };

    void (async () => {
      stagingDirectory = await mkdtemp(
        join(tmpdir(), 'eds-company-knowledge-upload-'),
      );
      const path = join(stagingDirectory, randomUUID());
      const digest = createHash('sha256');
      let size = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          if (size > COMPANY_KNOWLEDGE_UPLOAD_LIMIT) {
            done(
              new PayloadTooLargeException(
                'Maximum company document size is 50 MiB',
              ),
            );
            return;
          }
          digest.update(chunk);
          done(null, chunk);
        },
      });

      await pipeline(
        file.stream,
        meter,
        createWriteStream(path, { flags: 'wx', mode: 0o600 }),
      );
      if (file.stream.truncated)
        throw new PayloadTooLargeException(
          'Maximum company document size is 50 MiB',
        );
      finish(null, {
        path,
        stagingDirectory,
        size,
        sha256: digest.digest('hex'),
      });
    })().catch(async (error: unknown) => {
      if (stagingDirectory) {
        try {
          await rm(stagingDirectory, { recursive: true, force: true });
        } catch (cleanupError) {
          new Logger('CompanyKnowledgeUpload').error(
            'Temporary upload cleanup failed',
            cleanupError,
          );
        }
      }
      finish(
        error instanceof Error
          ? error
          : new Error('Company document upload failed'),
      );
    });
  },
  _removeFile(
    _req: object,
    file: { stagingDirectory?: string },
    callback: (error: Error | null) => void,
  ) {
    void removeCompanyKnowledgeStagedFile(file).then(
      () => callback(null),
      (error: unknown) =>
        callback(
          error instanceof Error
            ? error
            : new Error('Temporary upload cleanup failed'),
        ),
    );
  },
};

const multerInterceptor = (fields: number) =>
  FileInterceptor('file', {
    storage: boundedCompanyKnowledgeFileStorage,
    limits: {
      fileSize: COMPANY_KNOWLEDGE_UPLOAD_LIMIT + 1,
      files: 1,
      fields,
      fieldSize: 20,
      parts: fields + 1,
    },
  });
const MulterCompanyKnowledgeInterceptor = multerInterceptor(0);
const MulterCompanyKnowledgeDocumentInterceptor = multerInterceptor(1);

function isMulterFileSizeError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'LIMIT_FILE_SIZE'
  );
}

@Injectable()
export class CompanyKnowledgeFileInterceptor implements NestInterceptor {
  protected readonly delegate: NestInterceptor =
    new MulterCompanyKnowledgeInterceptor();

  intercept(
    context: ExecutionContext,
    next: CallHandler<unknown>,
  ): Observable<unknown> {
    return from(Promise.resolve(this.delegate.intercept(context, next))).pipe(
      mergeMap((result): Observable<unknown> => result),
      catchError((error: unknown) =>
        throwError(() =>
          isMulterFileSizeError(error)
            ? new PayloadTooLargeException(
                'Maximum company document size is 50 MiB',
              )
            : error,
        ),
      ),
    );
  }
}

@Injectable()
export class CompanyKnowledgeDocumentFileInterceptor extends CompanyKnowledgeFileInterceptor {
  protected override readonly delegate =
    new MulterCompanyKnowledgeDocumentInterceptor();
}

@Injectable()
export class CompanyKnowledgeUploadInterceptor implements NestInterceptor {
  private readonly logger = new Logger(CompanyKnowledgeUploadInterceptor.name);

  private async cleanup(file: { stagingDirectory?: string }) {
    try {
      await removeCompanyKnowledgeStagedFile(file);
    } catch (error) {
      this.logger.error('Temporary upload cleanup failed', error);
    }
  }

  async intercept(
    context: ExecutionContext,
    next: CallHandler<unknown>,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<{
      file?: StagedMultipartFile;
    }>();
    if (!request.file)
      throw new BadRequestException('A company document file is required');

    let upload: CompanyKnowledgeUpload;
    try {
      upload = await validateCompanyKnowledgeUpload(request.file);
      Object.assign(request.file, upload);
    } catch (error) {
      await this.cleanup(request.file);
      throw error;
    }

    return next.handle().pipe(
      concatMap((result) => from(this.cleanup(upload)).pipe(map(() => result))),
      catchError((error: unknown) =>
        from(this.cleanup(upload)).pipe(
          mergeMap(() => throwError(() => error)),
        ),
      ),
      finalize(() => {
        void this.cleanup(upload);
      }),
    );
  }
}
