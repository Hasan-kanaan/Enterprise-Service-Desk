import {
  HELP_CURSOR_MAX_LENGTH,
  HELP_SEARCH_MAX_RESULTS,
  readHelpSearchCursor,
  writeHelpSearchCursor,
} from './help-search-cursor';

const scope = { search: 'printer offline', tab: 'PUBLISHED', categoryId: 3 };
const refused = (cursor: string, where = scope) =>
  expect(() => readHelpSearchCursor(where, cursor)).toThrow(
    'Invalid list cursor',
  );
const bytes = (cursor: string) => [...Buffer.from(cursor, 'base64url')];
const code = (values: number[]) => Buffer.from(values).toString('base64url');

describe('help search cursor', () => {
  it('carries the articles already shown', () => {
    const cursor = writeHelpSearchCursor(scope, [900, 7, 2147483647, 128]);
    expect(readHelpSearchCursor(scope, cursor)).toEqual([
      7, 128, 900, 2147483647,
    ]);
    expect(readHelpSearchCursor(scope)).toEqual([]);
  });

  it('fits the longest possible list', () => {
    const count = HELP_SEARCH_MAX_RESULTS - 1;
    const large = 2 ** 28;
    const steps = Array.from({ length: count }, (_, index) =>
      index < 6 ? large : 2 ** 21,
    );
    let id = 0;
    const seen = steps.map((step) => (id += step));
    expect(id).toBeLessThanOrEqual(2147483647);
    const cursor = writeHelpSearchCursor(scope, seen);
    expect(cursor.length).toBeGreaterThan(1000);
    expect(cursor.length).toBeLessThanOrEqual(HELP_CURSOR_MAX_LENGTH);
    expect(readHelpSearchCursor(scope, cursor)).toEqual(seen);
  });

  it('only works with its own search, tab and category', () => {
    const cursor = writeHelpSearchCursor(scope, [1, 2]);
    refused(cursor, { ...scope, search: 'printer' });
    refused(cursor, { ...scope, tab: 'DRAFT' });
    refused(cursor, { ...scope, categoryId: 4 });
    expect(() =>
      readHelpSearchCursor({ search: scope.search, tab: scope.tab }, cursor),
    ).toThrow('Invalid list cursor');
  });

  it('refuses too many or invalid ids and damaged codes', () => {
    const many = Array.from(
      { length: HELP_SEARCH_MAX_RESULTS },
      (_, index) => index + 1,
    );
    refused(writeHelpSearchCursor(scope, many));
    refused(writeHelpSearchCursor(scope, []));
    refused(writeHelpSearchCursor(scope, [0, 5]));
    refused(writeHelpSearchCursor(scope, [5, 5]));
    refused(writeHelpSearchCursor(scope, [2147483648]));
    const valid = bytes(writeHelpSearchCursor(scope, [5]));
    refused(code([...valid, 200]));
    refused(code([...valid.slice(0, 9), 133, 0]));
    refused(code([1, ...valid.slice(1)]));
    refused(code([...valid.slice(0, 9), ...Array<number>(12).fill(255)]));
    refused(`${code(valid)}=`);
    refused('');
    refused('A'.repeat(HELP_CURSOR_MAX_LENGTH + 1));
  });
});
