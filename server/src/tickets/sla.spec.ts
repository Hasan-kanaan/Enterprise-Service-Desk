import {
  SETTINGS_DEFAULTS,
  RuntimeSettings,
} from '../settings/runtime-settings';
import {
  addBusinessMinutes,
  businessMinutesBetween,
  dueTimes,
  resumeAfterWaiting,
  Schedule,
  slaSummary,
  validTimezone,
  zonedTime,
} from './sla';

const utc: Schedule = {
  timezone: 'UTC',
  days: [1, 2, 3, 4, 5],
  start: 540,
  end: 1020,
};
const at = (iso: string) => new Date(iso);

describe('business hours', () => {
  it('adds minutes within the same working day', () => {
    // Monday 2026-12-07 10:00 UTC + 60 min.
    expect(addBusinessMinutes(at('2026-12-07T10:00:00Z'), 60, utc)).toEqual(
      at('2026-12-07T11:00:00Z'),
    );
  });

  it('starts counting at opening time when created outside hours', () => {
    expect(addBusinessMinutes(at('2026-12-07T06:00:00Z'), 30, utc)).toEqual(
      at('2026-12-07T09:30:00Z'),
    );
  });

  it('rolls over evenings and weekends', () => {
    // Friday 16:00 + 2h = Monday 10:00.
    expect(addBusinessMinutes(at('2026-12-11T16:00:00Z'), 120, utc)).toEqual(
      at('2026-12-14T10:00:00Z'),
    );
    // Saturday counts nothing until Monday.
    expect(addBusinessMinutes(at('2026-12-12T12:00:00Z'), 480, utc)).toEqual(
      at('2026-12-14T17:00:00Z'),
    );
  });

  it('measures business time between two instants', () => {
    expect(
      businessMinutesBetween(
        at('2026-12-11T16:00:00Z'),
        at('2026-12-14T10:00:00Z'),
        utc,
      ),
    ).toBe(120);
    expect(
      businessMinutesBetween(
        at('2026-12-12T00:00:00Z'),
        at('2026-12-13T23:00:00Z'),
        utc,
      ),
    ).toBe(0);
  });

  it('follows a real timezone, including daylight saving', () => {
    const ny: Schedule = { ...utc, timezone: 'America/New_York' };
    // 09:00 in New York is 14:00 UTC in winter and 13:00 UTC in summer.
    expect(zonedTime(2026, 12, 7, 540, 'America/New_York')).toEqual(
      at('2026-12-07T14:00:00Z'),
    );
    expect(zonedTime(2026, 7, 6, 540, 'America/New_York')).toEqual(
      at('2026-07-06T13:00:00Z'),
    );
    expect(addBusinessMinutes(at('2026-12-07T12:00:00Z'), 60, ny)).toEqual(
      at('2026-12-07T15:00:00Z'),
    );
  });

  it('validates timezones', () => {
    expect(validTimezone('Asia/Beirut')).toBe(true);
    expect(validTimezone('Mars/Olympus')).toBe(false);
  });
});

describe('due times', () => {
  const settings: RuntimeSettings = { ...SETTINGS_DEFAULTS };
  const base = {
    createdAt: at('2026-12-07T09:00:00Z'),
    firstRespondedAt: null,
    resolutionClockStartedAt: null,
    slaPausedMinutes: 0,
  };

  it('uses business time for Medium', () => {
    const due = dueTimes({ ...base, priority: 'MEDIUM' }, settings);
    expect(due.firstResponseDueAt).toEqual(at('2026-12-07T17:00:00Z'));
    // Five business days: Monday 09:00 → next Monday 09:00 (counted as Friday 17:00).
    expect(due.resolutionDueAt).toEqual(at('2026-12-11T17:00:00Z'));
    expect(due.firstResponseWarnAt).toEqual(at('2026-12-07T15:00:00Z'));
  });

  it('runs Critical around the clock unless turned off', () => {
    const created = {
      ...base,
      createdAt: at('2026-12-12T22:00:00Z'),
      priority: 'CRITICAL' as const,
    };
    expect(dueTimes(created, settings).firstResponseDueAt).toEqual(
      at('2026-12-12T23:00:00Z'),
    );
    expect(
      dueTimes(created, { ...settings, slaCriticalAroundClock: false })
        .firstResponseDueAt,
    ).toEqual(at('2026-12-14T10:00:00Z'));
  });

  it('extends resolution by time spent waiting on the requester', () => {
    const ticket = {
      ...base,
      priority: 'HIGH' as const,
      waitingSince: at('2026-12-07T10:00:00Z'),
    };
    // Two business days: due Tuesday 17:00.
    expect(dueTimes(ticket, settings).resolutionDueAt).toEqual(
      at('2026-12-08T17:00:00Z'),
    );
    const resumed = resumeAfterWaiting(ticket, at('2026-12-07T13:00:00Z'));
    expect(resumed.slaPausedMinutes).toBe(180);
    // Three more business hours carry into Wednesday morning.
    expect(resumed.resolutionDueAt).toEqual(at('2026-12-09T12:00:00Z'));
  });
});

describe('summary', () => {
  const now = at('2026-12-07T12:00:00Z');
  const ticket = {
    priority: 'MEDIUM' as const,
    status: 'IN_PROGRESS' as const,
    firstResponseDueAt: at('2026-12-07T13:00:00Z'),
    firstResponseWarnAt: at('2026-12-07T11:30:00Z'),
    firstRespondedAt: null,
    resolutionDueAt: at('2026-12-09T13:00:00Z'),
    resolutionWarnAt: at('2026-12-09T01:00:00Z'),
    resolvedAt: null,
  };

  it('tracks first response until support replies', () => {
    expect(slaSummary(ticket, now).current).toMatchObject({
      target: 'FIRST_RESPONSE',
      state: 'DUE_SOON',
    });
    expect(
      slaSummary(
        { ...ticket, firstRespondedAt: at('2026-12-07T11:00:00Z') },
        now,
      ).current,
    ).toMatchObject({ target: 'RESOLUTION', state: 'ON_TRACK' });
  });

  it('reports overdue, paused, met and missed', () => {
    expect(slaSummary(ticket, at('2026-12-07T14:00:00Z')).current.state).toBe(
      'OVERDUE',
    );
    expect(
      slaSummary(
        { ...ticket, firstRespondedAt: now, status: 'WAITING_FOR_EMPLOYEE' },
        now,
      ).current.state,
    ).toBe('PAUSED');
    const resolved = {
      ...ticket,
      firstRespondedAt: now,
      status: 'RESOLVED' as const,
    };
    expect(
      slaSummary({ ...resolved, resolvedAt: at('2026-12-08T00:00:00Z') })
        .resolution.state,
    ).toBe('MET');
    expect(
      slaSummary({ ...resolved, resolvedAt: at('2026-12-10T00:00:00Z') })
        .resolution.state,
    ).toBe('MISSED');
    expect(
      slaSummary({ ...ticket, status: 'CANCELLED' }).current.state,
    ).toBeNull();
  });

  it('says when a running clock stands still outside working hours', () => {
    const settings: RuntimeSettings = { ...SETTINGS_DEFAULTS };
    // Monday 12:00 UTC is inside 9:00–17:00.
    expect(slaSummary(ticket, now, settings).current.outsideHours).toBe(false);
    // Monday 20:00 and Saturday noon are outside.
    expect(
      slaSummary(ticket, at('2026-12-07T20:00:00Z'), settings).current
        .outsideHours,
    ).toBe(true);
    expect(
      slaSummary(ticket, at('2026-12-12T12:00:00Z'), settings).current
        .outsideHours,
    ).toBe(true);
    // Critical runs around the clock by default.
    expect(
      slaSummary(
        { ...ticket, priority: 'CRITICAL' },
        at('2026-12-12T12:00:00Z'),
        settings,
      ).current.outsideHours,
    ).toBe(false);
    // Paused or finished clocks are not "outside hours".
    expect(
      slaSummary(
        { ...ticket, firstRespondedAt: now, status: 'WAITING_FOR_EMPLOYEE' },
        at('2026-12-12T12:00:00Z'),
        settings,
      ).current.outsideHours,
    ).toBe(false);
  });
});
