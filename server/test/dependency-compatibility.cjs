const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { test } = require('node:test');

test('GCS gaxios builds multipart requests with the overridden UUID implementation', async () => {
  const storageRequire = createRequire(require.resolve('@google-cloud/storage'));
  const { Gaxios } = storageRequire('gaxios');
  let intercepted = false;
  const response = await new Gaxios().request({
    url: 'https://storage.invalid/never-contacted',
    method: 'POST',
    multipart: [
      { headers: { 'Content-Type': 'application/json' }, content: '{"name":"test"}' },
      { headers: { 'Content-Type': 'text/plain' }, content: 'attachment bytes' },
    ],
    adapter: async (options) => {
      intercepted = true;
      const type = options.headers['Content-Type'];
      assert.match(type, /^multipart\/related; boundary=[0-9a-f-]{36}$/);
      const boundary = type.split('boundary=')[1];
      let body = '';
      for await (const chunk of options.body) body += chunk.toString();
      assert.ok(body.includes(`--${boundary}`));
      assert.ok(body.includes('{"name":"test"}'));
      assert.ok(body.includes('attachment bytes'));
      return { status: 200, statusText: 'OK', headers: {}, data: 'ok', config: options };
    },
  });
  assert.equal(intercepted, true);
  assert.equal(response.data, 'ok');
});

test('Prisma config deepmerge preserves the plain configuration contract', () => {
  const prismaRequire = createRequire(require.resolve('prisma/config'));
  const configRequire = createRequire(prismaRequire.resolve('@prisma/config'));
  const { deepmerge } = configRequire('deepmerge-ts');
  const base = { migrations: { path: 'prisma/migrations' }, datasource: { url: 'old' } };
  const override = { datasource: { url: 'postgresql://localhost/isolated_test' } };
  assert.deepEqual(deepmerge(base, override), {
    migrations: { path: 'prisma/migrations' },
    datasource: { url: 'postgresql://localhost/isolated_test' },
  });
  assert.equal(base.datasource.url, 'old');
});

test('JWT sign-in tokens sign and verify with the overridden semver', () => {
  const nestJwtRequire = createRequire(require.resolve('@nestjs/jwt'));
  const jwtRequire = createRequire(nestJwtRequire.resolve('jsonwebtoken'));
  assert.ok(jwtRequire('semver').gte(jwtRequire('semver/package.json').version, '7.8.6'));
  const jwt = jwtRequire('jsonwebtoken');
  const token = jwt.sign({ sub: 42, sid: 'session' }, 'isolated-test-secret', {
    algorithm: 'HS256',
    expiresIn: '15m',
  });
  const payload = jwt.verify(token, 'isolated-test-secret', { algorithms: ['HS256'] });
  assert.equal(payload.sub, 42);
  assert.equal(payload.sid, 'session');
  assert.throws(() => jwt.verify(token, 'other-secret', { algorithms: ['HS256'] }), {
    name: 'JsonWebTokenError',
  });
  assert.throws(
    () =>
      jwt.verify(jwt.sign({ sub: 1 }, 'isolated-test-secret', { expiresIn: -10 }), 'isolated-test-secret'),
    { name: 'TokenExpiredError' },
  );
});

test('Prisma CLI loads the overridden mysql2', () => {
  const prismaRequire = createRequire(require.resolve('prisma/package.json'));
  const version = prismaRequire('mysql2/package.json').version;
  const [major, minor, patch] = version.split('.').map(Number);
  assert.equal(major, 3);
  assert.ok(minor > 24 || (minor === 24 && patch >= 7), version);
  assert.equal(typeof prismaRequire('mysql2').createConnection, 'function');
});
