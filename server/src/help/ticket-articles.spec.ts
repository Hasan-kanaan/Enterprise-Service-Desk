import { contactDetails, redact } from '../ai/ai-contract';
import { stageOf } from './ticket-articles';

describe('stageOf', () => {
  const open = { state: 'OPEN' as const, writerId: 1, article: null };

  it('follows the writer and the article while the request is open', () => {
    expect(stageOf(open)).toBe('WRITING');
    expect(stageOf({ ...open, article: { status: 'DRAFT' } })).toBe('WRITING');
    expect(stageOf({ ...open, writerId: null })).toBe('NEEDS_PERSON');
    expect(stageOf({ ...open, article: { status: 'IN_REVIEW' } })).toBe(
      'IN_REVIEW',
    );
    expect(
      stageOf({ ...open, writerId: null, article: { status: 'IN_REVIEW' } }),
    ).toBe('IN_REVIEW');
  });

  it('keeps how the request ended', () => {
    for (const state of [
      'PUBLISHED',
      'NOT_USEFUL',
      'REJECTED',
      'ARCHIVED',
      'ENDED',
    ] as const)
      expect(stageOf({ ...open, state })).toBe(state);
  });
});

describe('contactDetails', () => {
  it('finds what redact hides and nothing else', () => {
    const text =
      'Mail sam@example.com or call +961 1 234 567. Set 10.0.0.12, version 1.2.3, on 2026-12-24.';
    expect(contactDetails(text)).toEqual(['sam@example.com', '+961 1 234 567']);
    expect(redact(text, 500)).toBe(
      'Mail [email] or call [phone]. Set 10.0.0.12, version 1.2.3, on 2026-12-24.',
    );
    expect(contactDetails('Restart the printer twice.')).toEqual([]);
  });

  it('lists each one once', () => {
    expect(contactDetails('a@b.co a@b.co')).toEqual(['a@b.co']);
  });
});
