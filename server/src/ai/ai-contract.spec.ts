import { contactDetails, redact, redactPublishedTitle } from './ai-contract';

describe('AI redaction', () => {
  it.each([
    'person@example.test',
    '+961 71 123 456',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjF9.abcdefghi',
    'AIza' + 'x'.repeat(35),
    'sk-' + 'a'.repeat(35),
    'Bearer abcdef',
    'API_KEY=privatevalue',
    'refresh_token: abcdefghijk',
    'a'.repeat(40),
  ])('redacts obvious sensitive text %#', (value) => {
    expect(redact(`Before ${value} after`, 6000)).not.toContain(value);
  });
  it('redacts before clipping and bounds text', () => {
    expect(redact('person@example.test', 6)).toBe('[email');
    expect(redact('x '.repeat(7000), 6000)).toHaveLength(6000);
  });
  it.each([
    'Server 192.168.1.10 is unreachable',
    'Windows patch 10.0.19045 failed on 2026-10-29',
    'Client version 3.5.1 cannot connect',
    'See rules-20261224.pdf',
  ])('preserves technical numeric patterns in %s', (text) => {
    expect(redact(text, 6000)).toBe(text);
  });
  it.each(['+961 71 123 456', '(212) 555-0199'])(
    'still redacts phone number %s',
    (phone) => expect(redact(`Call ${phone}`, 6000)).toBe('Call [phone]'),
  );
  it('still treats digits that are no date as a phone number', () => {
    expect(redact('Call 71123456 or 20269999', 6000)).toBe(
      'Call [phone] or [phone]',
    );
    expect(contactDetails('Since 20261224, call 71123456')).toEqual([
      '71123456',
    ]);
  });
  it('keeps numbers in published titles but hides everything else', () => {
    expect(redactPublishedTitle('Form 55501234.pdf', 200)).toBe(
      'Form 55501234.pdf',
    );
    expect(
      redactPublishedTitle(
        'POL-012_information_classification_and_handling_policy.md',
        200,
      ),
    ).toBe('POL-012_information_classification_and_handling_policy.md');
    expect(redactPublishedTitle('Ask person@example.test', 200)).toBe(
      'Ask [email]',
    );
  });
});
