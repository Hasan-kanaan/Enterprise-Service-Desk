import { BadRequestException } from '@nestjs/common';
import {
  AttachmentUploads,
  NON_VIDEO_LIMIT,
  validateUpload,
} from './attachment-storage';
import { LocalAttachmentStorage } from './attachment-storage';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const upload = (
  name: string,
  bytes: Buffer | string,
  mimetype = 'application/octet-stream',
) => ({
  originalname: name,
  buffer: Buffer.from(bytes),
  size: Buffer.byteLength(bytes),
  mimetype,
});
describe('Attachment file boundaries', () => {
  it('distinguishes a missing local object from an unavailable storage directory', async () => {
    const storage = new LocalAttachmentStorage(
      join(tmpdir(), `missing-attachments-${randomUUID()}`),
    );
    await expect(storage.read(randomUUID())).rejects.toMatchObject({
      status: 404,
      message: 'This file is no longer available',
    });
  });
  it.each([
    ['image.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
    ['image.jpeg', Buffer.from([255, 216, 255, 224])],
    ['image.webp', Buffer.from('RIFFxxxxWEBP')],
    ['report.pdf', Buffer.from('%PDF-1.7')],
    ['report.txt', 'plain text'],
    ['report.log', 'log\nline'],
    ['report.json', '{"ok":true}'],
    ['report.csv', 'a,b\n1,2'],
  ])('accepts %s and derives canonical metadata', (name, bytes) => {
    expect(validateUpload(upload(name, bytes))).toMatchObject({
      filename: name,
      byteSize: Buffer.byteLength(bytes),
    });
  });
  it('sanitizes paths without using a filename as a storage key', () => {
    expect(
      validateUpload(upload('../../private\\report<1>.txt', 'text')).filename,
    ).toBe('report_1_.txt');
  });
  it('refuses control and direction override characters in file names', () => {
    for (const name of [
      'report\r\n.txt',
      'a\u0000.txt',
      'inv\u202Etxt.exe.txt',
    ])
      expect(() => validateUpload(upload(name, 'text'))).toThrow(
        BadRequestException,
      );
  });
  it.each(['x.exe', 'x.html', 'x.js', 'x.zip', 'x.svg'])(
    'rejects %s regardless of claimed type',
    (name) => {
      expect(() =>
        validateUpload(upload(name, 'text', 'text/plain')),
      ).toThrow();
    },
  );
  it('rejects disguised binary, invalid UTF-8/JSON, HTML and mismatched MIME', () => {
    for (const file of [
      upload('x.txt', Buffer.from([0, 1, 2])),
      upload('x.txt', Buffer.from([255])),
      upload('x.json', '{'),
      upload('x.txt', '<html>bad</html>'),
      upload('x.png', 'not PNG'),
      upload('x.txt', 'plain', 'text/html'),
    ])
      expect(() => validateUpload(file)).toThrow();
  });
  it('enforces the non-video limit using actual bytes', () => {
    expect(() =>
      validateUpload(upload('x.txt', Buffer.alloc(NON_VIDEO_LIMIT, 65))),
    ).not.toThrow();
    expect(() =>
      validateUpload(upload('x.txt', Buffer.alloc(NON_VIDEO_LIMIT + 1, 65))),
    ).toThrow();
  });
  it('checks PDF/WebP signature bytes without ASCII high-bit masking', () => {
    for (const [name, prefix] of [
      ['x.pdf', '%PDF-1.7'],
      ['x.webp', 'RIFFxxxxWEBP'],
    ]) {
      const bytes = Buffer.from(prefix);
      bytes[0] |= 0x80;
      expect(() => validateUpload(upload(name, bytes))).toThrow(
        'does not match its file type',
      );
    }
  });
  it('cleans earlier files and never calls the database when a later store fails', async () => {
    const storage = {
      put: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('disk')),
      read: jest.fn(),
      stream: jest.fn(),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const operation = jest.fn();
    await expect(
      new AttachmentUploads(storage).run(
        [upload('a.txt', 'a'), upload('b.txt', 'b')],
        operation,
      ),
    ).rejects.toThrow('disk');
    expect(operation).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledTimes(2);
  });
  it('cleans on commit failure even if the transaction callback marked files used', async () => {
    const storage = {
      put: jest.fn(),
      read: jest.fn(),
      stream: jest.fn(),
      remove: jest.fn(),
    };
    await expect(
      new AttachmentUploads(storage).run([upload('a.txt', 'a')], (batch) => {
        batch.used = true;
        return Promise.reject(new Error('commit'));
      }),
    ).rejects.toThrow('commit');
    expect(storage.remove).toHaveBeenCalledTimes(1);
  });
});
