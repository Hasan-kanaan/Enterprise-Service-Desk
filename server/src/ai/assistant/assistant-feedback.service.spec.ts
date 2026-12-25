import { unansweredSearch, withRating } from './assistant-feedback.service';
import { feedbackVote } from '../ai-feedback';

const search = (query: string, articles: object[] = [], documents = []) => ({
  toolName: 'search_help_articles',
  toolArgs: { query },
  toolResult: { kind: 'articles', articles, documents },
});
const message = (role: string, toolResult: unknown = null) => ({
  role,
  toolResult,
  feedback: null,
});

describe('unansweredSearch', () => {
  it('keeps the first search when every search of the turn found nothing', () => {
    const first = search('how do I reset the office badge');
    expect(
      unansweredSearch([first, search('reset a badge for the office')]),
    ).toEqual({ phrase: 'how do I reset the office badge', message: first });
  });

  it('redacts the search phrase', () => {
    expect(
      unansweredSearch([search('unlock the account of eve@example.test')])
        ?.phrase,
    ).toBe('unlock the account of [email]');
  });

  it.each([
    [
      'a later search found an article',
      [
        search('how do I reset my badge'),
        search('reset the office badge', [{ id: 1 }]),
      ],
    ],
    ['the text was too short to search', [search('reset badge')]],
    [
      'the search failed',
      [{ ...search('how do I reset my badge'), toolResult: { kind: 'error' } }],
    ],
    [
      'no article search ran',
      [{ toolName: 'my_work', toolResult: { kind: 'tickets', tickets: [] } }],
    ],
  ])('keeps nothing when %s', (_name, messages: object[]) => {
    expect(unansweredSearch(messages)).toBeNull();
  });
});

describe('withRating', () => {
  it('offers a vote on answers, not on errors or replies that only present a draft', () => {
    expect(
      withRating([
        message('USER'),
        message('TOOL', { kind: 'articles', articles: [] }),
        message('ASSISTANT'),
        message('USER'),
        message('TOOL', { kind: 'draft', draftId: 'd' }),
        message('ASSISTANT'),
        message('USER'),
        message('ASSISTANT', { kind: 'error' }),
        message('USER'),
        message('TOOL', { kind: 'draft_refused' }),
        message('ASSISTANT'),
      ]).flatMap(({ role, canRate }) =>
        role === 'ASSISTANT' ? [canRate] : [],
      ),
    ).toEqual([true, false, false, true]);
  });
});

describe('feedbackVote', () => {
  it('takes a reason only with a thumbs down', () => {
    expect(feedbackVote({ helpful: false, reason: 'WRONG' })).toEqual({
      helpful: false,
      reason: 'WRONG',
    });
    expect(feedbackVote({ helpful: true })).toEqual({
      helpful: true,
      reason: null,
    });
    expect(() => feedbackVote({ helpful: true, reason: 'WRONG' })).toThrow(
      'did not help',
    );
  });
});
