import { createHash } from 'node:crypto';

export type EvaluationQuestion = {
  id: string;
  type: string;
  question: string;
  set?: string;
  expected_doc?: string | null;
  expected_docs?: string[];
};

export type EvaluationRow = {
  id: string;
  type: string;
  group: string;
  expected: string[];
  returned: string[];
  milliseconds: number;
};

export type EvaluationPart = 'tuning' | 'held-out';

const HELD_OUT_SHARE = 0.4;

export function documentIdOf(title: string) {
  return title.split('_')[0];
}

export function expectedDocuments(question: EvaluationQuestion) {
  if (question.expected_docs) return question.expected_docs;
  return question.expected_doc ? [question.expected_doc] : [];
}

export function evaluationGroup(question: EvaluationQuestion) {
  return expectedDocuments(question)[0] ?? question.id;
}

export function evaluationPart(group: string): EvaluationPart {
  const digest = createHash('sha256').update(`m8:${group}`).digest();
  return digest.readUInt32BE(0) / 2 ** 32 < HELD_OUT_SHARE
    ? 'held-out'
    : 'tuning';
}

export function parseQuestions(text: string): EvaluationQuestion[] {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as EvaluationQuestion);
}

function share(count: number, total: number) {
  return total ? Math.round((count / total) * 1000) / 10 : null;
}

function measure(rows: readonly EvaluationRow[], depth: number) {
  const answerable = rows.filter((row) => row.expected.length > 0);
  const unanswerable = rows.filter((row) => row.expected.length === 0);
  const within = (row: EvaluationRow, limit: number) =>
    row.returned.slice(0, limit).some((id) => row.expected.includes(id));
  const hitFirst = answerable.filter((row) => within(row, 1)).length;
  const hitDepth = answerable.filter((row) => within(row, depth)).length;
  const empty = answerable.filter((row) => !row.returned.length).length;
  const answered = unanswerable.filter((row) => row.returned.length).length;
  return {
    questions: rows.length,
    answerable: answerable.length,
    'hit@1': share(hitFirst, answerable.length),
    [`hit@${depth}`]: share(hitDepth, answerable.length),
    answerableWithoutResults: empty,
    unanswerable: unanswerable.length,
    unanswerableWithResults: answered,
  };
}

export function summarize(rows: readonly EvaluationRow[], depth: number) {
  const split = (items: readonly EvaluationRow[]) => {
    const types = [...new Set(items.map((row) => row.type))].sort();
    return {
      overall: measure(items, depth),
      byType: Object.fromEntries(
        types.map((type) => [
          type,
          measure(
            items.filter((row) => row.type === type),
            depth,
          ),
        ]),
      ),
    };
  };
  const times = rows.map((row) => row.milliseconds).sort((a, b) => a - b);
  return {
    all: split(rows),
    tuning: split(rows.filter((row) => evaluationPart(row.group) === 'tuning')),
    heldOut: split(
      rows.filter((row) => evaluationPart(row.group) === 'held-out'),
    ),
    medianMilliseconds: times[Math.floor(times.length / 2)] ?? null,
    misses: rows
      .filter(
        (row) =>
          row.expected.length > 0 &&
          !row.returned.slice(0, depth).some((id) => row.expected.includes(id)),
      )
      .map((row) => ({
        id: row.id,
        part: evaluationPart(row.group),
        expected: row.expected,
        returned: row.returned.slice(0, depth),
      })),
    unanswerableWithResults: rows
      .filter((row) => row.expected.length === 0 && row.returned.length)
      .map((row) => ({
        id: row.id,
        part: evaluationPart(row.group),
        returned: row.returned.slice(0, depth),
      })),
  };
}
