import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  PayloadTooLargeException,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Readable } from 'node:stream';
import { AuthGuard } from '../../auth/auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { UserRole } from '../user-role.enum';
import { UserRole as PrismaUserRole } from '../../../generated/prisma/client';
import { MAX_IMPORT_FILE_BYTES } from './import-file';
import { IMPORT_FIELDS, type ImportMapping } from './import-mapping';
import { UsersImportService } from './users-import.service';

/** Keeps the upload in memory and stops reading past the size limit. */
const boundedMemory = {
  _handleFile(
    _req: object,
    file: { stream: Readable },
    callback: (
      error: Error | null,
      info?: { buffer: Buffer; size: number },
    ) => void,
  ) {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    file.stream.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_IMPORT_FILE_BYTES) {
        done = true;
        callback(new PayloadTooLargeException('The file is larger than 5 MB.'));
        return;
      }
      chunks.push(chunk);
    });
    file.stream.on('error', (error: Error) => {
      if (!done) {
        done = true;
        callback(error);
      }
    });
    file.stream.on('end', () => {
      if (done) return;
      done = true;
      callback(null, { buffer: Buffer.concat(chunks, size), size });
    });
  },
  _removeFile(
    _req: object,
    file: { buffer?: Buffer },
    callback: (e: null) => void,
  ) {
    delete file.buffer;
    callback(null);
  },
};

const ImportFile = FileInterceptor('file', {
  storage: boundedMemory,
  limits: {
    fileSize: MAX_IMPORT_FILE_BYTES,
    files: 1,
    fields: 3,
    fieldSize: 16 * 1024,
    parts: 4,
  },
});

type Upload = { buffer: Buffer; originalname: string } | undefined;
type AdminRequest = {
  user: {
    sub: number;
    role: PrismaUserRole;
    sessionVersion: number;
    sid: string;
  };
};

function parseMapping(text: unknown): ImportMapping {
  if (typeof text !== 'string')
    throw new BadRequestException('Choose the columns to import.');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BadRequestException('The column choice is not valid.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException('The column choice is not valid.');
  const mapping: ImportMapping = {};
  for (const [field, column] of Object.entries(value)) {
    if (!(IMPORT_FIELDS as readonly string[]).includes(field))
      throw new BadRequestException(`Unknown field "${field}".`);
    if (column === null) continue;
    if (!Number.isInteger(column))
      throw new BadRequestException('The column choice is not valid.');
    mapping[field as keyof ImportMapping] = column as number;
  }
  return mapping;
}

function sheetName(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 200)
    throw new BadRequestException('Choose a sheet.');
  return value;
}

/** Import accounts from Excel or CSV: inspect → preview → import. */
@Controller('users/import')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class UsersImportController {
  constructor(private readonly imports: UsersImportService) {}

  @Post('inspect')
  @HttpCode(200)
  @UseInterceptors(ImportFile)
  inspect(@UploadedFile() file: Upload) {
    return this.imports.inspect(file);
  }

  @Post('preview')
  @HttpCode(200)
  @UseInterceptors(ImportFile)
  preview(
    @UploadedFile() file: Upload,
    @Body() body: Record<string, unknown>,
    @Req() request: AdminRequest,
  ) {
    return this.imports.preview(
      { ...request.user, id: request.user.sub },
      file,
      sheetName(body.sheet),
      parseMapping(body.mapping),
    );
  }

  @Post()
  @UseInterceptors(ImportFile)
  commit(
    @UploadedFile() file: Upload,
    @Body() body: Record<string, unknown>,
    @Req() request: AdminRequest,
  ) {
    if (
      typeof body.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/.test(body.fingerprint)
    )
      throw new BadRequestException('Preview the file before importing it.');
    return this.imports.commit(
      { ...request.user, id: request.user.sub },
      file,
      sheetName(body.sheet),
      parseMapping(body.mapping),
      body.fingerprint,
    );
  }
}
