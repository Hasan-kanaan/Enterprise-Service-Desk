import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  CompanyKnowledgeExtractionError,
  CompanyKnowledgeTextExtractionService,
} from './company-knowledge-text-extraction.service';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';

const PDF_TYPE = 'application/pdf';
const TEXT_TYPE = 'text/plain';
const MARKDOWN_TYPE = 'text/markdown';

function pdfFixture(text: string) {
  const escaped = text.replace(/([\\()])/g, '\\$1');
  const content = text
    ? `BT /F1 18 Tf 50 750 Td (${escaped}) Tj ET`
    : '0 0 m 100 100 l S';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1))
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function warningPdfFixture() {
  const pdf = pdfFixture('Text recovered after an xref warning').toString(
    'latin1',
  );
  return Buffer.from(pdf.replace(/startxref\n\d+/, 'startxref\n0'), 'latin1');
}

function rc4(key: Buffer, input: Buffer) {
  const state = Array.from({ length: 256 }, (_, index) => index);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 0xff;
    [state[i], state[j]] = [state[j], state[i]];
  }
  const output = Buffer.alloc(input.length);
  let i = 0;
  j = 0;
  for (let offset = 0; offset < input.length; offset++) {
    i = (i + 1) & 0xff;
    j = (j + state[i]) & 0xff;
    [state[i], state[j]] = [state[j], state[i]];
    output[offset] = input[offset] ^ state[(state[i] + state[j]) & 0xff];
  }
  return output;
}

function encryptedPdfFixture() {
  const padding = Buffer.from(
    '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
    'hex',
  );
  const userPassword = Buffer.from('secret');
  const paddedUser = Buffer.concat([
    userPassword,
    padding.subarray(0, padding.length - userPassword.length),
  ]);
  const ownerPassword = Buffer.from('owner');
  const paddedOwner = Buffer.concat([
    ownerPassword,
    padding.subarray(0, padding.length - ownerPassword.length),
  ]);
  const ownerKey = createHash('md5')
    .update(paddedOwner)
    .digest()
    .subarray(0, 5);
  const ownerEntry = rc4(ownerKey, paddedUser);
  const id = Buffer.from('0123456789abcdef');
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(-4);
  const fileKey = createHash('md5')
    .update(paddedUser)
    .update(ownerEntry)
    .update(permissions)
    .update(id)
    .digest()
    .subarray(0, 5);
  const userEntry = rc4(fileKey, padding);
  const objectKey = createHash('md5')
    .update(fileKey)
    .update(Buffer.from([4, 0, 0, 0, 0]))
    .digest()
    .subarray(0, 10);
  const plainContent = Buffer.from(
    'BT /F1 18 Tf 50 750 Td (private) Tj ET',
    'latin1',
  );
  const encryptedContent = rc4(objectKey, plainContent);
  const streamText = encryptedContent.toString('latin1');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${encryptedContent.length} >>\nstream\n${streamText}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 1 /R 2 /O <${ownerEntry.toString('hex')}> /U <${userEntry.toString('hex')}${'00'.repeat(16)}> /P -4 >>`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1))
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R /Encrypt 6 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>] >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function createExtractor(original: Buffer) {
  const stream = jest.fn(() => Readable.from([original]));
  const storage = { stream } as unknown as CompanyKnowledgeStorage;
  return {
    service: new CompanyKnowledgeTextExtractionService(storage),
    storage,
    stream,
  };
}

describe('CompanyKnowledgeTextExtractionService', () => {
  it.each([
    [PDF_TYPE, pdfFixture('Text from PDF'), 'Text from PDF'],
    [TEXT_TYPE, Buffer.from('Text from TXT'), 'Text from TXT'],
    [
      MARKDOWN_TYPE,
      Buffer.from('# Heading\n\nText from Markdown'),
      '# Heading\n\nText from Markdown',
    ],
  ])(
    'extracts usable text from %s',
    async (contentType, original, expected) => {
      const { service, stream } = createExtractor(original);
      await expect(
        service.extract('original-key', contentType),
      ).resolves.toContain(expected);
      expect(stream).toHaveBeenCalledWith('original-key');
      expect(original).toEqual(expect.any(Buffer));
    },
  );

  it('rejects PDFs whose parser reports recovery warnings', async () => {
    const { service } = createExtractor(warningPdfFixture());

    await expect(
      service.extract('warning-pdf', PDF_TYPE),
    ).rejects.toMatchObject({
      name: 'CompanyKnowledgeExtractionError',
      message: 'PDF parser reported warnings; extraction may be incomplete',
    });
  });

  it('keeps warning diagnostics isolated across concurrent PDF extractions', async () => {
    const originalWarn = console.warn;
    const { service: warningService } = createExtractor(warningPdfFixture());
    const { service: validService } = createExtractor(
      pdfFixture('Concurrent valid PDF'),
    );

    const results = await Promise.allSettled([
      warningService.extract('warning-pdf', PDF_TYPE),
      validService.extract('valid-pdf', PDF_TYPE),
    ]);

    const warningResult = results[0];
    if (warningResult.status !== 'rejected')
      throw new Error('Expected warning PDF extraction to reject');
    const warningError: unknown = warningResult.reason;
    if (!(warningError instanceof CompanyKnowledgeExtractionError))
      throw new Error('Expected a safe CompanyKnowledge extraction error');
    expect(warningError.message).toBe(
      'PDF parser reported warnings; extraction may be incomplete',
    );

    const validResult = results[1];
    if (validResult.status !== 'fulfilled')
      throw new Error('Expected valid PDF extraction to succeed');
    expect(validResult.value).toContain('Concurrent valid PDF');
    expect(console.warn).toBe(originalWarn);
  });

  it('does not treat unrelated application warnings as PDF parser diagnostics', async () => {
    const originalWarn = console.warn;
    const { service } = createExtractor(
      pdfFixture('Valid despite app warning'),
    );
    const extraction = service.extract('valid-pdf', PDF_TYPE);

    console.warn('Warning: unrelated application warning');
    await expect(extraction).resolves.toContain('Valid despite app warning');
    expect(console.warn).toBe(originalWarn);
  });

  it.each([
    [PDF_TYPE, pdfFixture('')],
    [TEXT_TYPE, Buffer.alloc(0)],
    [MARKDOWN_TYPE, Buffer.from(' \n\t ')],
  ])(
    'rejects empty or textless content of %s',
    async (contentType, original) => {
      const { service } = createExtractor(original);
      await expect(
        service.extract('empty-key', contentType),
      ).rejects.toBeInstanceOf(CompanyKnowledgeExtractionError);
    },
  );

  it.each([
    [PDF_TYPE, Buffer.from('%PDF-1.7\ntruncated')],
    [PDF_TYPE, encryptedPdfFixture()],
    [TEXT_TYPE, Buffer.from([0xff, 0xfe, 0x00])],
  ])(
    'rejects malformed, encrypted, or unreadable %s input',
    async (type, bytes) => {
      const { service } = createExtractor(bytes);
      await expect(service.extract('invalid-key', type)).rejects.toBeInstanceOf(
        CompanyKnowledgeExtractionError,
      );
    },
  );

  it('rejects unsupported content types and never mutates the stored original', async () => {
    const original = pdfFixture('Original bytes remain intact');
    const before = Buffer.from(original);
    const { service } = createExtractor(original);

    await expect(
      service.extract('original-key', 'application/octet-stream'),
    ).rejects.toThrow('Unsupported company document content type');
    await expect(
      service.extract(
        'original-key',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).rejects.toThrow('Unsupported company document content type');
    await expect(service.extract('original-key', PDF_TYPE)).resolves.toContain(
      'Original bytes remain intact',
    );
    expect(original).toEqual(before);
  });

  it('rejects extraction failures without altering the source buffer', async () => {
    const original = Buffer.from('not a PDF');
    const before = Buffer.from(original);
    const { service } = createExtractor(original);

    const error = await service.extract('broken-key', PDF_TYPE).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({
      name: 'CompanyKnowledgeExtractionError',
      message: 'Company document is corrupted, encrypted, or unreadable',
    });
    expect(error).not.toHaveProperty('cause');
    expect(original).toEqual(before);
  });
});
