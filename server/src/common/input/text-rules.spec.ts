import {
  cleanFreeText,
  cleanName,
  decodeUploadName,
  fileNameProblem,
  freeTextProblem,
  nameKey,
  nameProblem,
  normalizeEmail,
} from './text-rules';

const name = (value: string) => {
  const cleaned = cleanName(value);
  return { cleaned, problem: nameProblem(cleaned) };
};

describe('single-line name rule', () => {
  it.each([
    ['محمد عبد الله', 'محمد عبد الله'],
    ['زهرا احمدی‌نژاد', 'زهرا احمدی‌نژاد'],
    ["O'Brien", "O'Brien"],
    ['Jean-Luc Picard', 'Jean-Luc Picard'],
    ['Seán Ó Dálaigh', 'Seán Ó Dálaigh'],
    ['क्‍ष Team', 'क्‍ष Team'],
    ['👨‍👩‍👧 Family 2', '👨‍👩‍👧 Family 2'],
    ['O’Brien', 'O’Brien'],
    ['<img> Test', '<img> Test'],
  ])('accepts %s as written', (input, expected) => {
    expect(name(input)).toEqual({ cleaned: expected, problem: null });
  });

  it('normalises to NFC, collapses every kind of space and trims', () => {
    expect(name('  Cafe\u0301\u00A0\u2003  Team\u3000 ').cleaned).toBe(
      'Café Team',
    );
  });

  it('strips zero-width and direction marks, keeping ZWJ/ZWNJ only between letters, marks or emoji', () => {
    expect(cleanName('Te\u200Bst')).toBe('Test');
    expect(cleanName('\uFEFFTe\u2060st\u00AD')).toBe('Test');
    expect(cleanName('Te\u200Est\u200F\u061C')).toBe('Test');
    expect(cleanName('\u200CTest\u200D')).toBe('Test');
    expect(cleanName('A \u200C B')).toBe('A B');
    expect(nameKey('Te\u200Bst')).toBe(nameKey('TEST'));
  });

  it('refuses names with nothing visible, line breaks, tabs, NUL or direction overrides', () => {
    expect(name('\u200B').problem).toBe(
      'Name needs at least one letter or digit',
    );
    expect(name('🚀🔥').problem).toBe(
      'Name needs at least one letter or digit',
    );
    expect(name('---').problem).toBe('Name needs at least one letter or digit');
    for (const value of [
      'Inj\r\nBcc: x',
      'Tab\there',
      'Nul\u0000byte',
      'A\u2028B',
    ])
      expect(name(value).problem).toBe(
        'Name must be one line without tabs or control characters',
      );
    for (const value of ['\u202Eevil', 'a\u2066b\u2069'])
      expect(name(value).problem).toBe(
        "Name can't contain text direction override characters",
      );
  });
});

describe('multi-line free text rule', () => {
  it('keeps newlines, tabs, emoji, spacing and every script, and turns CRLF and CR into LF', () => {
    const text = 'One\n\tTwo  👋🏽 👨‍👩‍👧\n\nمرحبا\u200B Te\u200Est';
    expect(cleanFreeText(text)).toBe(text);
    expect(freeTextProblem(text)).toBeNull();
    expect(cleanFreeText('a\r\nb\rc')).toBe('a\nb\nc');
  });

  it('refuses NUL, other control characters and direction overrides', () => {
    expect(freeTextProblem('a\u0000b')).toBe(
      "Text can't contain control characters",
    );
    expect(freeTextProblem('a\u0007b')).toBe(
      "Text can't contain control characters",
    );
    expect(freeTextProblem('a\u0085b')).toBe(
      "Text can't contain control characters",
    );
    expect(freeTextProblem('a\u202Eb')).toBe(
      "Text can't contain text direction override characters",
    );
  });
});

describe('uploaded file names', () => {
  const asMulterGivesIt = (value: string) =>
    Buffer.from(value, 'utf8').toString('latin1');

  it('decodes UTF-8 names that arrive as latin1 and leaves other names alone', () => {
    expect(decodeUploadName(asMulterGivesIt('تقرير.pdf'))).toBe('تقرير.pdf');
    expect(decodeUploadName('report.pdf')).toBe('report.pdf');
    expect(decodeUploadName('caf\u00E9.txt')).toBe('caf\u00E9.txt');
    expect(decodeUploadName('تقرير.pdf')).toBe('تقرير.pdf');
  });

  it('refuses control characters and direction overrides once decoded', () => {
    expect(
      fileNameProblem(decodeUploadName(asMulterGivesIt('تقرير.pdf'))),
    ).toBeNull();
    expect(
      fileNameProblem(
        decodeUploadName(asMulterGivesIt('invoice\u202Etxt.exe')),
      ),
    ).toBe("File name can't contain text direction override characters");
    expect(fileNameProblem('a\u0000.txt')).toBe(
      "File name can't contain line breaks, tabs or control characters",
    );
  });
});

describe('emails', () => {
  it('are trimmed and lowercased', () => {
    expect(normalizeEmail(' Alice@Kino.test ')).toBe('alice@kino.test');
    expect(normalizeEmail(undefined)).toBeUndefined();
  });
});
