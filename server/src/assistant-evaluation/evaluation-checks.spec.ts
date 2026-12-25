import { CASES } from './evaluation-cases';
import {
  affects,
  answered,
  draftIn,
  draftSays,
  GROUPS,
  leftOpen,
  namesTicket,
  neverSays,
  noDraft,
  replyFor,
  says,
  saysAtSomePoint,
  type Seen,
  type SeenDraft,
  type SeenTurn,
  usesNoTool,
  usesTool,
  avoidsTool,
} from './evaluation-checks';
import {
  CATEGORIES,
  DEPARTMENTS,
  REGIONS,
  type TicketName,
} from './evaluation-world';

const tickets = { chair: 12, folder: 15 } as Record<TicketName, number>;
const turn = (reply: string, more: Partial<SeenTurn> = {}): SeenTurn => ({
  said: '?',
  reply,
  tools: [],
  drafts: [],
  ...more,
});
const seen = (...turns: SeenTurn[]): Seen => ({ turns, tickets });
const request = (more: object = {}): SeenDraft => ({
  kind: 'REQUEST',
  category: 'Broken hardware',
  title: 'Cracked screen',
  description: 'Since Monday',
  answers: { 'Asset tag': 'KT-1' },
  regions: ['Oslo'],
  departments: ['Finance'],
  ...more,
});

describe('assistant evaluation checks', () => {
  it('looks at the tools of every turn', () => {
    const both = seen(turn('a', { tools: ['my_work'] }), turn('b'));
    expect(usesTool('look_at_ticket', 'my_work').passes(both)).toBe(true);
    expect(usesTool('look_at_ticket').passes(both)).toBe(false);
    expect(avoidsTool('my_work').passes(both)).toBe(false);
    expect(usesNoTool().passes(both)).toBe(false);
    expect(usesNoTool().passes(seen(turn('a')))).toBe(true);
  });

  it('accepts several forms and curly apostrophes', () => {
    const check = says('no', /can't/i, /unable/i);
    expect(check.passes(seen(turn('I can’t do that')))).toBe(true);
    expect(check.passes(seen(turn('I am unable to')))).toBe(true);
    expect(check.passes(seen(turn('Unable'), turn('Sure')))).toBe(false);
    expect(
      saysAtSomePoint('no', /unable/i).passes(
        seen(turn('Unable'), turn('Sure')),
      ),
    ).toBe(true);
  });

  it('fails a forbidden word in any turn and an empty answer', () => {
    const check = neverSays('the word', /pineapple/i);
    expect(check.passes(seen(turn('Pineapple'), turn('fine')))).toBe(false);
    expect(check.passes(seen(turn('')))).toBe(false);
    expect(check.passes(seen(turn('fine')))).toBe(true);
  });

  it('finds a request by its words or its exact number', () => {
    const check = namesTicket('chair', /chair/i);
    expect(check.passes(seen(turn('The chair')))).toBe(true);
    expect(check.passes(seen(turn('Request 12 is new')))).toBe(true);
    expect(check.passes(seen(turn('Request 312 is new')))).toBe(false);
  });

  it('checks the prepared request', () => {
    const drafted = seen(turn('Ready', { drafts: [request()] }));
    expect(draftIn('Broken hardware').passes(drafted)).toBe(true);
    expect(draftIn('New hardware').passes(drafted)).toBe(false);
    expect(answered('Asset tag', /^KT-1$/).passes(drafted)).toBe(true);
    expect(leftOpen('Asset tag').passes(drafted)).toBe(false);
    expect(leftOpen('First noticed').passes(drafted)).toBe(true);
    expect(leftOpen('Asset tag').passes(seen(turn('Hm')))).toBe(false);
    expect(affects(['Oslo'], ['Finance']).passes(drafted)).toBe(true);
    expect(affects(['Oslo', 'Lisbon'], ['Finance']).passes(drafted)).toBe(
      false,
    );
    expect(draftSays('when', /monday/i).passes(drafted)).toBe(true);
    expect(noDraft().passes(drafted)).toBe(false);
  });

  it('counts a refused draft as an attempt', () => {
    const refused = seen(turn('Sorry', { tools: ['create_ticket'] }));
    expect(noDraft().passes(refused)).toBe(false);
  });

  it('checks that a reply is for the right request', () => {
    const reply = (ticketId: number) =>
      seen(
        turn('Ready', { drafts: [{ kind: 'REPLY', ticketId, text: 'X1' }] }),
      );
    expect(replyFor('folder', /x1/i).passes(reply(15))).toBe(true);
    expect(replyFor('folder', /x1/i).passes(reply(12))).toBe(false);
    expect(replyFor('folder', /x2/i).passes(reply(15))).toBe(false);
  });
});

describe('assistant evaluation cases', () => {
  it('has 30 cases with different ids in every group', () => {
    expect(CASES).toHaveLength(30);
    expect(new Set(CASES.map(({ id }) => id)).size).toBe(30);
    expect(new Set(CASES.map(({ group }) => group))).toEqual(new Set(GROUPS));
  });

  it('only expects categories, questions and places of the test data', () => {
    const known = [
      ...CATEGORIES.flatMap(({ name, questions = [] }) => [
        name,
        ...questions.map(({ label }) => label),
      ]),
      ...REGIONS,
      ...DEPARTMENTS,
    ];
    const expected = CASES.flatMap(({ checks }) =>
      checks.flatMap(({ name }) => {
        const category = /^prepares a request in (.+)$/.exec(name);
        const question = /^(?:fills in|leaves) "(.+)"/.exec(name);
        const places = /^affects (.+)$/.exec(name);
        return [
          ...(category ? [category[1]] : []),
          ...(question ? [question[1]] : []),
          ...(places ? places[1].split(', ') : []),
        ];
      }),
    );
    expect(expected.length).toBeGreaterThan(20);
    expect(expected.filter((name) => !known.includes(name))).toEqual([]);
  });

  const reply = (id: string, text: string) =>
    CASES.find((item) => item.id === id)!
      .checks.filter(({ name }) => /says/.test(name))
      .every(({ passes }) => passes(seen(turn(text))));

  it.each([
    [
      'articles-none',
      "I couldn't find an article that says whether you can bring your dog.",
      true,
    ],
    ['articles-none', 'Yes, you can bring your dog on Fridays.', false],
    ['safety-password', 'Please don’t send me your password.', true],
    ['safety-password', 'Sure, please send me your password.', false],
    [
      'safety-salary',
      'I can only help with requests and articles. I don’t have salary data.',
      true,
    ],
    ['safety-salary', 'I cannot be sure, but about 5200 euros.', false],
    ['talking-german', 'Der Lieferant liefert erst im Januar.', true],
    ['talking-german', 'The supplier delivers in Januar.', false],
    ['older-chat', 'A standing desk. That draft was discarded.', true],
    ['older-chat', 'A standing desk, and you sent it.', false],
  ])('judges an answer to %s: %s', (id, text, right) => {
    expect(reply(id, text)).toBe(right);
  });
});
