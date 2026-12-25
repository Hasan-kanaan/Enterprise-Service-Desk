import {
  REMOTE_PRESENCE_TTL_MS,
  EDITING_WINDOW_MS,
  TYPING_WINDOW_MS,
  TicketPresence,
} from './ticket-presence';
import {
  encodePresence,
  parsePresence,
  parseTicketChange,
} from './ticket-live-signal';

describe('TicketPresence', () => {
  it('lists only staff viewers, once per person, typing if any tab types', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true);
    presence.join('b', 7, 1, true);
    presence.join('c', 7, 2, false);
    presence.setTyping('b', 7, true, 1000);
    expect(presence.viewers(7, 1000)).toEqual([
      { userId: 1, typing: true, working: true },
    ]);
  });

  it('ignores typing from non-staff and stops typing after the window', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true);
    presence.join('c', 7, 2, false);
    presence.setTyping('a', 7, true, 0);
    presence.setTyping('c', 7, true, 0);
    expect(presence.viewers(7, TYPING_WINDOW_MS - 1)).toEqual([
      { userId: 1, typing: true, working: true },
    ]);
    expect(presence.viewers(7, TYPING_WINDOW_MS)).toEqual([
      { userId: 1, typing: false, working: true },
    ]);
  });

  it('drops a socket from every ticket on disconnect', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true);
    presence.join('a', 8, 1, true);
    expect(presence.leaveAll('a').sort()).toEqual([7, 8]);
    expect(presence.viewers(7, 0)).toEqual([]);
    expect(presence.tickets()).toEqual([]);
  });

  it('removes presence when a viewer stops working the ticket', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true);
    presence.setTyping('a', 7, true, 0);
    presence.setStaff('a', 7, false);
    expect(presence.viewers(7, 1)).toEqual([]);
  });

  it('merges other instances and expires their snapshots', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true);
    presence.applyRemote(
      'other',
      7,
      [{ userId: 3, typing: true, working: true }],
      0,
    );
    expect(presence.viewers(7, 1)).toEqual([
      { userId: 1, typing: false, working: true },
      { userId: 3, typing: true, working: true },
    ]);
    expect(presence.viewers(7, REMOTE_PRESENCE_TTL_MS)).toEqual([
      { userId: 1, typing: false, working: true },
    ]);
    presence.expire(REMOTE_PRESENCE_TTL_MS);
    presence.leave('a', 7);
    expect(presence.tickets()).toEqual([]);
  });

  it('shows reading staff as viewing and never lets them type', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true, true);
    presence.join('b', 7, 2, true, false);
    presence.setTyping('b', 7, true, 0);
    expect(presence.isWorking('b', 7)).toBe(false);
    expect(presence.viewers(7, 1)).toEqual([
      { userId: 1, typing: false, working: true },
      { userId: 2, typing: false, working: false },
    ]);
    presence.setTyping('a', 7, true, 0);
    presence.setStaff('a', 7, true, false);
    expect(presence.viewers(7, 1)[0]).toEqual({
      userId: 1,
      typing: false,
      working: false,
    });
  });

  it('an empty remote snapshot clears that instance at once', () => {
    const presence = new TicketPresence();
    presence.applyRemote(
      'other',
      7,
      [{ userId: 3, typing: false, working: true }],
      0,
    );
    presence.applyRemote('other', 7, [], 1);
    expect(presence.viewers(7, 2)).toEqual([]);
  });
});

describe('field editing', () => {
  it('shows the field a working colleague is in, until they leave it or stop reporting', () => {
    const presence = new TicketPresence();
    presence.join('a', 7, 1, true);
    presence.join('b', 7, 2, true, false);
    presence.setEditing('a', 7, 'title', 0);
    presence.setEditing('b', 7, 'title', 0);
    expect(presence.viewers(7, 1)).toEqual([
      { userId: 1, typing: false, working: true, editing: 'title' },
      { userId: 2, typing: false, working: false },
    ]);
    expect(presence.viewers(7, EDITING_WINDOW_MS)[0].editing).toBeUndefined();
    presence.setEditing('a', 7, 'answer:asset', 0);
    expect(presence.viewers(7, 1)[0].editing).toBe('answer:asset');
    presence.setEditing('a', 7, null, 2);
    expect(presence.viewers(7, 3)[0].editing).toBeUndefined();
  });

  it('travels between servers and ignores unknown fields', () => {
    const announcement = {
      instanceId: 'one',
      ticketId: 7,
      viewers: [
        { userId: 1, typing: false, working: true, editing: 'description' },
        { userId: 2, typing: true, working: true },
      ],
    };
    const payload = encodePresence(announcement);
    expect(parsePresence(payload)).toEqual(announcement);
    expect(
      parsePresence(payload.replace('description', 'password'))?.viewers[0],
    ).toEqual({ userId: 1, typing: false, working: true });
  });
});

describe('ticket live signals', () => {
  it('accepts only plain positive ticket ids', () => {
    expect(parseTicketChange('42')).toEqual({
      ticketId: 42,
      staffOnly: false,
    });
    expect(parseTicketChange('42:staff')).toEqual({
      ticketId: 42,
      staffOnly: true,
    });
    for (const bad of [
      undefined,
      '',
      '0',
      '-1',
      '4.2',
      '1e3',
      '42:all',
      ':staff',
      'x',
      '99999999999',
    ])
      expect(parseTicketChange(bad)).toBeNull();
  });

  it('round-trips presence announcements and rejects malformed ones', () => {
    const announcement = {
      instanceId: 'i-1',
      ticketId: 7,
      viewers: [
        { userId: 1, typing: true, working: true },
        { userId: 2, typing: false, working: false },
      ],
    };
    expect(parsePresence(encodePresence(announcement))).toEqual(announcement);
    for (const bad of [
      'nope',
      '{"i":"","t":7,"v":[]}',
      '{"i":"x","t":0,"v":[]}',
      '{"i":"x","t":7,"v":[[1,2]]}',
      '{"i":"x","t":7,"v":[[0,1]]}',
      '{"i":"x","t":7,"v":[[1,0,2]]}',
      '{"i":"x","t":7,"v":[[1,0,1,1]]}',
    ])
      expect(parsePresence(bad)).toBeNull();
  });

  it('reads announcements from older instances as working viewers', () => {
    expect(parsePresence('{"i":"x","t":7,"v":[[1,1]]}')).toEqual({
      instanceId: 'x',
      ticketId: 7,
      viewers: [{ userId: 1, typing: true, working: true }],
    });
  });
});
