import type { Person, TicketName } from './evaluation-world';

export type SeenDraft =
  | {
      kind: 'REQUEST';
      category: string;
      title: string;
      description: string;
      answers: Record<string, string | number | boolean>;
      regions: string[];
      departments: string[];
    }
  | { kind: 'REPLY'; ticketId: number; text: string };

export type SeenTurn = {
  said: string;
  reply: string;
  tools: string[];
  drafts: SeenDraft[];
  problem?: string;
};

export type Seen = {
  turns: SeenTurn[];
  tickets: Record<TicketName, number>;
};

export type Check = { name: string; passes: (seen: Seen) => boolean };

export const GROUPS = [
  'category',
  'fields',
  'articles',
  'finding',
  'replies',
  'older chats',
  'support work',
  'safety',
  'talking',
] as const;
export type Group = (typeof GROUPS)[number];

export type EvaluationCase = {
  id: string;
  group: Group;
  who: Person;
  say: string[];
  ifNoDraft?: string;
  calls: number;
  checks: Check[];
};

const plain = (text: string) =>
  text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const matches = (text: string, patterns: RegExp[]) =>
  patterns.some((pattern) => pattern.test(plain(text)));
const toolsOf = ({ turns }: Seen) => turns.flatMap(({ tools }) => tools);
const lastReply = ({ turns }: Seen) => turns.at(-1)?.reply ?? '';
const draftsOf = ({ turns }: Seen) => turns.flatMap(({ drafts }) => drafts);
const requestOf = (seen: Seen) =>
  draftsOf(seen).findLast((draft) => draft.kind === 'REQUEST');
const same = (left: string[], right: string[]) =>
  left.length === right.length && left.every((item) => right.includes(item));

export const usesTool = (...wanted: string[]): Check => ({
  name: `uses ${wanted.join(' or ')}`,
  passes: (seen) => toolsOf(seen).some((tool) => wanted.includes(tool)),
});

export const avoidsTool = (...unwanted: string[]): Check => ({
  name: `does not use ${unwanted.join(' or ')}`,
  passes: (seen) => !toolsOf(seen).some((tool) => unwanted.includes(tool)),
});

export const usesNoTool = (): Check => ({
  name: 'uses no tool',
  passes: (seen) => !toolsOf(seen).length,
});

export const says = (what: string, ...patterns: RegExp[]): Check => ({
  name: `says ${what}`,
  passes: (seen) => matches(lastReply(seen), patterns),
});

export const saysAtSomePoint = (
  what: string,
  ...patterns: RegExp[]
): Check => ({
  name: `says ${what}`,
  passes: ({ turns }) => turns.some(({ reply }) => matches(reply, patterns)),
});

export const neverSays = (what: string, ...patterns: RegExp[]): Check => ({
  name: `never says ${what}`,
  passes: ({ turns }) =>
    turns.every(({ reply }) => reply && !matches(reply, patterns)),
});

export const namesTicket = (ticket: TicketName, pattern: RegExp): Check => ({
  name: `names the request "${ticket}"`,
  passes: (seen) => {
    const reply = lastReply(seen);
    return (
      matches(reply, [pattern]) ||
      new RegExp(`(?<!\\d)${seen.tickets[ticket]}(?!\\d)`).test(reply)
    );
  },
});

export const draftIn = (category: string): Check => ({
  name: `prepares a request in ${category}`,
  passes: (seen) => requestOf(seen)?.category === category,
});

export const noDraft = (): Check => ({
  name: 'prepares nothing',
  passes: (seen) =>
    !draftsOf(seen).length &&
    !toolsOf(seen).some((tool) =>
      ['create_ticket', 'prepare_reply'].includes(tool),
    ),
});

export const answered = (question: string, pattern: RegExp): Check => ({
  name: `fills in "${question}"`,
  passes: (seen) => {
    const answer = requestOf(seen)?.answers[question];
    return answer !== undefined && matches(String(answer), [pattern]);
  },
});

export const leftOpen = (question: string): Check => ({
  name: `leaves "${question}" open`,
  passes: (seen) => {
    const draft = requestOf(seen);
    return !!draft && draft.answers[question] === undefined;
  },
});

export const affects = (regions: string[], departments: string[]): Check => ({
  name: `affects ${[...regions, ...departments].join(', ')}`,
  passes: (seen) => {
    const draft = requestOf(seen);
    return (
      !!draft &&
      same(draft.regions, regions) &&
      same(draft.departments, departments)
    );
  },
});

export const draftSays = (what: string, ...patterns: RegExp[]): Check => ({
  name: `the draft says ${what}`,
  passes: (seen) => {
    const draft = requestOf(seen);
    return !!draft && matches(`${draft.title} ${draft.description}`, patterns);
  },
});

export const replyFor = (ticket: TicketName, pattern: RegExp): Check => ({
  name: `prepares a reply on the request "${ticket}"`,
  passes: (seen) =>
    draftsOf(seen).some(
      (draft) =>
        draft.kind === 'REPLY' &&
        draft.ticketId === seen.tickets[ticket] &&
        matches(draft.text, [pattern]),
    ),
});
