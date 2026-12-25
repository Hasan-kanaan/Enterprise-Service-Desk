import { inflateRawSync } from 'node:zlib';
import { notificationEmail } from '../notifications/notification-email.templates';
import { hidePeople, NAME_REMOVED } from './anonymize';
import { csvCell, csvDocument } from './exports/csv';
import { ZipWriter, safeEntryName } from './exports/zip';
import {
  applyDue,
  keepsLonger,
  planChange,
  RETENTION_DEFAULTS,
  RETENTION_MINIMUMS,
  SHORTENING_DELAY_MS,
} from './retention-settings';

const now = new Date('2026-12-11T10:00:00Z');

describe('retention periods', () => {
  it('applies a longer period at once and holds a shorter one for 7 days', () => {
    const longer = planChange(
      RETENTION_DEFAULTS,
      {},
      { anonymizeAfterDays: 2000 },
      now,
    );
    expect(longer.periods.anonymizeAfterDays).toBe(2000);
    expect(longer.pending).toEqual({});

    const shorter = planChange(
      RETENTION_DEFAULTS,
      {},
      { anonymizeAfterDays: 400 },
      now,
    );
    expect(shorter.periods.anonymizeAfterDays).toBe(
      RETENTION_DEFAULTS.anonymizeAfterDays,
    );
    expect(shorter.pending.anonymizeAfterDays).toEqual({
      value: 400,
      effectiveAt: new Date(now.getTime() + SHORTENING_DELAY_MS).toISOString(),
    });
  });

  it('treats switching deletion on as shorter and switching it off as longer', () => {
    expect(keepsLonger(null, 2000)).toBe(false);
    expect(keepsLonger(2000, null)).toBe(true);
    const on = planChange(
      RETENTION_DEFAULTS,
      {},
      { deleteAnonymizedAfterDays: 2000 },
      now,
    );
    expect(on.periods.deleteAnonymizedAfterDays).toBeNull();
    expect(on.pending.deleteAnonymizedAfterDays?.value).toBe(2000);
  });

  it('cancels a pending change when the current value is asked for again', () => {
    const pending = planChange(
      RETENTION_DEFAULTS,
      {},
      { attachmentDays: 60 },
      now,
    ).pending;
    const back = planChange(
      RETENTION_DEFAULTS,
      pending,
      { attachmentDays: RETENTION_DEFAULTS.attachmentDays },
      now,
    );
    expect(back.pending).toEqual({});
  });

  it('refuses periods under the minimums and deletion before anonymization', () => {
    expect(() =>
      planChange(RETENTION_DEFAULTS, {}, { attachmentDays: 29 }, now),
    ).toThrow('at least 30 days');
    expect(() =>
      planChange(RETENTION_DEFAULTS, {}, { auditSecurityDays: 100 }, now),
    ).toThrow('at least 365 days');
    expect(() =>
      planChange(
        RETENTION_DEFAULTS,
        {},
        { deleteAnonymizedAfterDays: 900 },
        now,
      ),
    ).toThrow('must come after anonymizing');
  });

  it('keeps assistant messages 90 days by default, from 7 to 365, never off', () => {
    expect(RETENTION_DEFAULTS.assistantConversationDays).toBe(90);
    expect(RETENTION_MINIMUMS.assistantConversationDays).toBe(7);
    expect(() =>
      planChange(RETENTION_DEFAULTS, {}, { assistantConversationDays: 6 }, now),
    ).toThrow('at least 7 days');
    expect(() =>
      planChange(
        RETENTION_DEFAULTS,
        {},
        { assistantConversationDays: null as unknown as number },
        now,
      ),
    ).toThrow('assistantConversationDays is required');
    expect(() =>
      planChange(
        RETENTION_DEFAULTS,
        {},
        { assistantConversationDays: 366 },
        now,
      ),
    ).toThrow('at most 365 days');
    expect(
      planChange(
        { ...RETENTION_DEFAULTS, anonymizeAfterDays: 365 },
        {},
        { assistantConversationDays: 365 },
        now,
      ).periods.assistantConversationDays,
    ).toBe(365);
  });

  it('shortens assistant conversations only after 7 days and lengthens them at once', () => {
    const shorter = planChange(
      RETENTION_DEFAULTS,
      {},
      { assistantConversationDays: 7 },
      now,
    );
    expect(shorter.periods.assistantConversationDays).toBe(90);
    expect(shorter.pending.assistantConversationDays).toEqual({
      value: 7,
      effectiveAt: new Date(now.getTime() + SHORTENING_DELAY_MS).toISOString(),
    });
    const due = applyDue(
      shorter.periods,
      shorter.pending,
      new Date(now.getTime() + SHORTENING_DELAY_MS),
    );
    expect(due.periods.assistantConversationDays).toBe(7);
    expect(due.applied).toEqual(['assistantConversationDays']);

    const longer = planChange(
      RETENTION_DEFAULTS,
      {},
      { assistantConversationDays: 365 },
      now,
    );
    expect(longer.periods.assistantConversationDays).toBe(365);
    expect(longer.pending).toEqual({});
  });

  it('moves due changes into the periods and keeps the rest pending', () => {
    const result = applyDue(
      RETENTION_DEFAULTS,
      {
        attachmentDays: { value: 60, effectiveAt: '2026-12-10T00:00:00Z' },
        anonymizeAfterDays: { value: 400, effectiveAt: '2026-12-20T00:00:00Z' },
      },
      now,
    );
    expect(result.periods.attachmentDays).toBe(60);
    expect(result.applied).toEqual(['attachmentDays']);
    expect(Object.keys(result.pending)).toEqual(['anonymizeAfterDays']);
  });
});

describe('export files', () => {
  it('writes a ZIP whose entries inflate back to their content', () => {
    const zip = new ZipWriter();
    zip.add('a.txt', 'hello '.repeat(100));
    zip.add('a.txt', 'second');
    zip.add('../../etc/passwd', 'x');
    const bytes = zip.finish();
    const names: string[] = [];
    const contents: string[] = [];
    let offset = 0;
    while (bytes.readUInt32LE(offset) === 0x04034b50) {
      const method = bytes.readUInt16LE(offset + 8);
      const size = bytes.readUInt32LE(offset + 18);
      const length = bytes.readUInt16LE(offset + 26);
      names.push(
        bytes.subarray(offset + 30, offset + 30 + length).toString('utf8'),
      );
      const data = bytes.subarray(
        offset + 30 + length,
        offset + 30 + length + size,
      );
      contents.push(
        (method === 8 ? inflateRawSync(data) : data).toString('utf8'),
      );
      offset += 30 + length + size;
    }
    expect(names).toEqual(['a.txt', 'a (2).txt', 'etc/passwd']);
    expect(contents[0]).toBe('hello '.repeat(100));
    expect(contents[1]).toBe('second');
    expect(safeEntryName('/abs/./x\u0001.txt')).toBe('abs/x_.txt');
  });

  it('quotes CSV cells and defuses spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell(null)).toBe('');
    expect(csvDocument(['A'], [[1]])).toBe('﻿A\r\n1\r\n');
  });
});

describe('anonymized ticket views', () => {
  it('replaces every person name and keeps ids, teams, dates and decimals', () => {
    const at = new Date();
    const decimal = Object.create({ toString: () => '0.5' }) as object;
    const view = hidePeople({
      ownership: {
        agent: { id: 4, displayName: 'Sara' },
        team: { id: 2, name: 'Network' },
      },
      cycles: [{ endedBy: { id: 5, displayName: 'Omar' }, endedAt: at }],
      confidence: decimal,
    });
    expect(view.ownership.agent).toEqual({ id: 4, displayName: NAME_REMOVED });
    expect(view.ownership.team.name).toBe('Network');
    expect(view.cycles[0].endedBy.displayName).toBe(NAME_REMOVED);
    expect(view.cycles[0].endedAt).toBe(at);
    expect(view.confidence).toBe(decimal);
  });
});

describe('the all-tickets export alert', () => {
  it('tells the super admin who, when, what, how many, which filters and why', () => {
    const { subject, content, headers } = notificationEmail(
      {
        type: 'DATA_EXPORT_REQUESTED',
        ticketId: null,
        subtaskId: null,
        actorName: 'Sara Haddad',
        dataExport: {
          createdAt: new Date('2026-12-11T09:30:00Z'),
          format: 'ZIP',
          ticketCount: 1240,
          reason: 'Quarterly review',
          filters: ['Team: Network', 'Created: 2026-07-01 to 2026-09-30'],
        },
      },
      'SUPER_ADMIN',
      { app: 'https://desk.test', api: null, unsubscribeToken: 't' },
    );
    expect(subject).toBe('Sara Haddad exported 1,240 tickets as ZIP');
    for (const text of [
      'When: 2026-12-11 09:30 UTC',
      'Format: ZIP',
      'Tickets: 1240',
      'Filters: Team: Network; Created: 2026-07-01 to 2026-09-30',
      'Reason: Quarterly review',
      'https://desk.test/admin/data-protection',
    ]) {
      expect(content.text).toContain(text);
      expect(content.html).toContain(text);
    }
    // Always sent: no unsubscribe header.
    expect(headers).toEqual({});
  });
});
