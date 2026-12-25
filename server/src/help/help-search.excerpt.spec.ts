import { excerpt, fuseHelpResults } from './help-search.service';

describe('help excerpts', () => {
  it('shows Markdown articles as plain text', () => {
    expect(
      excerpt(
        '## Reset your password\n\nOpen **Settings** and choose [Security](https://example.test/security).\n\n1. Choose *Reset*\n2. Check your `inbox`\n\n- Works on _phone_ too',
      ),
    ).toBe(
      'Reset your password Open Settings and choose Security. Choose Reset Check your inbox Works on phone too',
    );
  });

  it('drops table rules and pipes, and keeps image alt text only', () => {
    expect(
      excerpt(
        '| Device | Steps |\n| --- | :---: |\n| Phone | Restart |\n\n![Diagram](https://x.test/a.png)',
      ),
    ).toBe('Device Steps Phone Restart Diagram');
  });

  it('leaves plain text alone and cuts long text', () => {
    expect(excerpt('Restart the VPN client.\nThen sign in again.')).toBe(
      'Restart the VPN client. Then sign in again.',
    );
    const long = excerpt('word '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('...')).toBe(true);
  });

  it('is what suggestions carry', () => {
    expect(
      fuseHelpResults(
        [{ id: 1, title: 'T', body: '# Heading\n\n**Bold** text' }],
        [],
      )[0].excerpt,
    ).toBe('Heading Bold text');
  });
});
