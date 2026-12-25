import { businessDayOf, businessDays } from './business-days';

describe('business days', () => {
  it('starts each day at local midnight', () => {
    expect(
      businessDays(
        new Date('2026-12-20T21:59:00Z'),
        new Date('2026-12-21T22:00:00Z'),
        'Asia/Beirut',
      ),
    ).toEqual({
      labels: ['2026-12-20', '2026-12-21', '2026-12-22'],
      starts: [
        '2026-12-19T22:00:00.000Z',
        '2026-12-20T22:00:00.000Z',
        '2026-12-21T22:00:00.000Z',
      ],
    });
  });

  it('keeps every day when the clock changes', () => {
    const { labels, starts } = businessDays(
      new Date('2027-01-10T12:00:00Z'),
      new Date('2027-04-10T12:00:00Z'),
      'Asia/Beirut',
    );
    expect(labels).toHaveLength(91);
    expect(new Set(labels).size).toBe(91);
    expect(labels[0]).toBe('2027-01-10');
    expect(labels[90]).toBe('2027-04-10');
    expect([...starts].sort()).toEqual(starts);
  });

  it('names the local day', () => {
    const late = new Date('2026-12-21T23:30:00Z');
    expect(businessDayOf(late, 'Asia/Beirut')).toBe('2026-12-22');
    expect(businessDayOf(late, 'America/New_York')).toBe('2026-12-21');
  });
});
