import {
  documentIdOf,
  evaluationPart,
  expectedDocuments,
  parseQuestions,
  summarize,
  type EvaluationRow,
} from './search-evaluation';

const row = (
  id: string,
  expected: string[],
  returned: string[],
): EvaluationRow => ({
  id,
  type: expected.length ? 'policy' : 'unanswerable',
  group: expected[0] ?? id,
  expected,
  returned,
  milliseconds: 1,
});

describe('search evaluation', () => {
  it('reads questions and document ids', () => {
    const [first, second] = parseQuestions(
      '{"id":"A","type":"policy","question":"?","expected_doc":"POL-1"}\n\n{"id":"B","type":"unanswerable","question":"?","expected_doc":null}\n',
    );
    expect(expectedDocuments(first)).toEqual(['POL-1']);
    expect(expectedDocuments(second)).toEqual([]);
    expect(documentIdOf('POL-003-V1_code_of_conduct.pdf')).toBe('POL-003-V1');
  });

  it('counts hits, misses and unanswerable questions with results', () => {
    const summary = summarize(
      [
        row('first', ['A'], ['A', 'B']),
        row('third', ['A'], ['B', 'C', 'A']),
        row('late', ['A'], ['B', 'C', 'D', 'A']),
        row('empty', ['A'], []),
        row('answered', [], ['A']),
        row('silent', [], []),
      ],
      3,
    );
    expect(summary.all.overall).toEqual({
      questions: 6,
      answerable: 4,
      'hit@1': 25,
      'hit@3': 50,
      answerableWithoutResults: 1,
      unanswerable: 2,
      unanswerableWithResults: 1,
    });
    expect(summary.misses.map(({ id }) => id)).toEqual(['late', 'empty']);
    expect(summary.unanswerableWithResults.map(({ id }) => id)).toEqual([
      'answered',
    ]);
  });

  it('always puts a document in the same part and keeps 40% aside', () => {
    const groups = Array.from({ length: 2000 }, (_, index) => `DOC-${index}`);
    const heldOut = groups.filter(
      (group) => evaluationPart(group) === 'held-out',
    ).length;
    expect(heldOut / groups.length).toBeGreaterThan(0.36);
    expect(heldOut / groups.length).toBeLessThan(0.44);
    expect(evaluationPart('POL-010')).toBe(evaluationPart('POL-010'));
  });
});
