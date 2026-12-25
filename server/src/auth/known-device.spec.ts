import { knownDeviceId, rememberDevice } from './known-device';

describe('Known devices', () => {
  const now = Date.now();
  const eve = 'eve@example.test';

  it('recognises an account that signed in on this browser, and no other', () => {
    const cookie = rememberDevice(undefined, eve, now);
    const id = knownDeviceId(cookie, eve, now);
    expect(id).toBeTruthy();
    expect(knownDeviceId(cookie, 'adam@example.test', now)).toBeUndefined();
    expect(cookie).not.toContain('eve');
    expect(knownDeviceId(rememberDevice(cookie, eve, now), eve, now)).toBe(id);
  });

  it('keeps the last five accounts of a shared browser', () => {
    let cookie: string | undefined;
    for (let i = 0; i < 7; i++)
      cookie = rememberDevice(cookie, `person-${i}@example.test`, now);
    const known = Array.from({ length: 7 }, (_, i) =>
      Boolean(knownDeviceId(cookie, `person-${i}@example.test`, now)),
    );
    expect(known).toEqual([false, false, true, true, true, true, true]);
  });

  it('refuses expired, changed and malformed cookies', () => {
    const cookie = rememberDevice(undefined, eve, now);
    const later = now + 181 * 24 * 60 * 60 * 1000;
    expect(knownDeviceId(cookie, eve, later)).toBeUndefined();
    const [id, expires, signed] = cookie.split('.');
    for (const changed of [
      `${id}x.${expires}.${signed}`,
      `${id}.${Number(expires) + 1}.${signed}`,
      `${id}.${expires}.${signed.slice(1)}`,
      `${id}.${expires}`,
      `${id}.abc.${signed}`,
      '~~~',
      'x'.repeat(5000),
      '',
    ])
      expect(knownDeviceId(changed, eve, now)).toBeUndefined();
  });
});
