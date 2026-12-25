import { xlsx, zip } from '../../../test/fixtures/xlsx';
import { parseCsv, detectDelimiter } from './csv';
import { assertSafeZip, UnsafeArchiveError } from './zip-guard';
import { ImportFileError, readImportFile } from './import-file';
import { mappingProblem, suggestMapping } from './import-mapping';

describe('CSV parsing', () => {
  it('reads quotes, escaped quotes, line breaks inside quotes and CRLF', () => {
    expect(
      parseCsv(
        'Email,Name\r\n"a@x.test","Sara ""S"" Ali"\r\nb@x.test,"Two\nlines"\r\n',
      ),
    ).toEqual([
      ['Email', 'Name'],
      ['a@x.test', 'Sara "S" Ali'],
      ['b@x.test', 'Two\nlines'],
    ]);
  });

  it('drops a BOM and detects ; and tab delimiters from the first line', () => {
    expect(parseCsv('﻿Email;Name\na@x.test;"Ali, Sara"')).toEqual([
      ['Email', 'Name'],
      ['a@x.test', 'Ali, Sara'],
    ]);
    expect(detectDelimiter('Email\tName\tManager')).toBe('\t');
    expect(detectDelimiter('"a;b",c,d')).toBe(',');
  });

  it('refuses an unclosed quote', () => {
    expect(() => parseCsv('Email\n"a@x.test')).toThrow('never closed');
  });
});

describe('zip guard', () => {
  it('accepts a normal workbook, stored or deflated', () => {
    expect(() => assertSafeZip(xlsx({ S: [['a']] }))).not.toThrow();
    expect(() =>
      assertSafeZip(xlsx({ S: [['a']] }, { deflate: true })),
    ).not.toThrow();
  });

  it('stops a zip bomb at the unpacked-size limit, even if the sizes lie', () => {
    const bomb = zip([
      {
        name: 'xl/big.xml',
        data: Buffer.alloc(2 * 1024 * 1024),
        deflate: true,
      },
    ]);
    // Rewrite the declared uncompressed size to look tiny.
    const central = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    bomb.writeUInt32LE(10, central + 24);
    expect(() => assertSafeZip(bomb, 1024 * 1024)).toThrow(
      'unpacks to too much data',
    );
  });

  it('refuses encrypted, damaged and non-zip input', () => {
    const encrypted = xlsx({ S: [['a']] });
    const central = encrypted.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    encrypted.writeUInt16LE(1, central + 8);
    expect(() => assertSafeZip(encrypted)).toThrow('Password-protected');
    expect(() =>
      assertSafeZip(Buffer.from('PK\u0003\u0004 not really')),
    ).toThrow(UnsafeArchiveError);
    const truncated = xlsx({ S: [['a']] });
    expect(() =>
      assertSafeZip(
        Buffer.concat([truncated.subarray(0, 60), truncated.subarray(-22)]),
      ),
    ).toThrow(UnsafeArchiveError);
  });
});

describe('readImportFile', () => {
  it('reads every sheet of a workbook as text, keeping row numbers and skipping empty rows', async () => {
    const sheets = await readImportFile({
      originalname: 'people.xlsx',
      buffer: xlsx(
        {
          People: [
            ['Email', 'Name', 'Phone'],
            [null, null, null],
            ['a@x.test', ' Sara ', '+962791234567'],
          ],
          Other: [['x']],
        },
        { deflate: true },
      ),
    });
    expect(sheets.map((s) => s.name)).toEqual(['People', 'Other']);
    expect(sheets[0].rows).toEqual([
      { row: 1, cells: ['Email', 'Name', 'Phone'] },
      { row: 3, cells: ['a@x.test', 'Sara', '+962791234567'] },
    ]);
  });

  it('reads a UTF-8 CSV as one sheet', async () => {
    const sheets = await readImportFile({
      originalname: 'people.CSV',
      buffer: Buffer.from('Email,Name\na@x.test,Sara\n'),
    });
    expect(sheets).toEqual([
      {
        name: 'CSV',
        rows: [
          { row: 1, cells: ['Email', 'Name'] },
          { row: 2, cells: ['a@x.test', 'Sara'] },
        ],
      },
    ]);
  });

  it.each([
    ['an empty file', 'a.csv', Buffer.alloc(0), 'empty'],
    [
      'an old .xls',
      'a.xls',
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]),
      '.xls',
    ],
    ['another type', 'a.txt', Buffer.from('Email\na'), '.xlsx or .csv'],
    ['a non-UTF-8 CSV', 'a.csv', Buffer.from([0x45, 0xe9, 0x0a]), 'UTF-8'],
    [
      'a broken workbook',
      'a.xlsx',
      zip([{ name: 'x.txt', data: Buffer.from('x') }]),
      'could not be read',
    ],
    ['over 5 MB', 'a.csv', Buffer.alloc(5 * 1024 * 1024 + 1, 0x61), '5 MB'],
  ])('refuses %s', async (_, originalname, buffer, message) => {
    await expect(readImportFile({ originalname, buffer })).rejects.toThrow(
      message,
    );
    await expect(
      readImportFile({ originalname, buffer }),
    ).rejects.toBeInstanceOf(ImportFileError);
  });

  it('refuses more than 2,000 people', async () => {
    const lines = [
      'Email',
      ...Array.from({ length: 2001 }, (_, i) => `p${i}@x.test`),
    ];
    await expect(
      readImportFile({
        originalname: 'a.csv',
        buffer: Buffer.from(lines.join('\n')),
      }),
    ).rejects.toThrow('more than 2000 rows');
    await expect(
      readImportFile({
        originalname: 'a.csv',
        buffer: Buffer.from(lines.slice(0, 2001).join('\n')),
      }),
    ).resolves.toHaveLength(1);
  });
});

describe('column mapping', () => {
  it('pre-selects common header names, each column once', () => {
    expect(
      suggestMapping([
        'E-mail',
        'Full Name',
        'Job Title',
        'Dept.',
        'Reports To',
        'Additional Managers',
        'Mobile',
        'Notes',
      ]),
    ).toEqual({
      email: 0,
      displayName: 1,
      jobTitle: 2,
      department: 3,
      primaryLineManager: 4,
      additionalLineManagers: 5,
      phone: 6,
    });
    for (const header of [
      'Manager',
      'Manager Email',
      'Line Manager',
      'Supervisor',
      'Reports To',
    ])
      expect(suggestMapping(['Email', header]).primaryLineManager).toBe(1);
  });

  it('requires email and name, and distinct columns in range', () => {
    expect(mappingProblem({ email: 0, jobTitle: 1 }, 3)).toBe(
      'Choose the column for Display name.',
    );
    expect(mappingProblem({ email: 0, displayName: 1 }, 3)).toBeNull();
    expect(mappingProblem({ email: 0, displayName: 1, jobTitle: 1 }, 3)).toBe(
      'Each column can be used for one field only.',
    );
    expect(mappingProblem({ email: 0, displayName: 1, jobTitle: 5 }, 3)).toBe(
      'A chosen column is not in the sheet.',
    );
    expect(
      mappingProblem({ email: 0, displayName: 1, jobTitle: 2 }, 3),
    ).toBeNull();
  });
});
