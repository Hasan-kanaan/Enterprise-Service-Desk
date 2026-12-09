const test = require('node:test');
const assert = require('node:assert/strict');
const { testDatabaseUrl } = require('./reset-test-db.cjs');

const url = 'postgresql://u:p@localhost:5432/desk_test';

test('accepts a database whose name ends in _test', () => {
  assert.equal(testDatabaseUrl({ TEST_DATABASE_URL: url }, {}).name, 'desk_test');
  assert.equal(testDatabaseUrl({}, { TEST_DATABASE_URL: url }).name, 'desk_test');
});

test('refuses anything that is not clearly a test database', () => {
  assert.throws(() => testDatabaseUrl({}, {}), /Set TEST_DATABASE_URL/);
  assert.throws(
    () =>
      testDatabaseUrl(
        { TEST_DATABASE_URL: 'postgresql://u:p@localhost/desk' },
        {},
      ),
    /must end in _test/,
  );
  assert.throws(
    () =>
      testDatabaseUrl(
        { TEST_DATABASE_URL: 'postgresql://u:p@localhost/desk_test_copy' },
        {},
      ),
    /must end in _test/,
  );
  assert.throws(
    () => testDatabaseUrl({ TEST_DATABASE_URL: 'mysql://localhost/x_test' }, {}),
    /PostgreSQL/,
  );
  assert.throws(
    () => testDatabaseUrl({ TEST_DATABASE_URL: url, DATABASE_URL: url }, {}),
    /also DATABASE_URL/,
  );
});
