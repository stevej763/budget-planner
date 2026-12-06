import { describe, expect, it } from 'vitest';
import { firstReminder, REMINDER_UID, reminderIcs } from './reminder';

const ics = (now: Date, appUrl = 'http://localhost:5173/#/budget') => reminderIcs({ now, appUrl });

describe('firstReminder', () => {
  it('is 6pm on the last day of this month', () => {
    expect(firstReminder(new Date(2026, 11, 6, 10))).toEqual(new Date(2026, 11, 31, 18));
  });

  it('rolls to next month once this month’s reminder has passed', () => {
    expect(firstReminder(new Date(2026, 11, 31, 19))).toEqual(new Date(2027, 0, 31, 18));
  });

  it('handles short months', () => {
    expect(firstReminder(new Date(2027, 1, 10))).toEqual(new Date(2027, 1, 28, 18));
    expect(firstReminder(new Date(2028, 1, 10))).toEqual(new Date(2028, 1, 29, 18));
  });
});

describe('reminderIcs', () => {
  const text = ics(new Date(2026, 11, 6, 10));
  const unfolded = text.replace(/\r\n /g, '');

  it('repeats on the last day of each month at 6pm UK time with an alert', () => {
    expect(unfolded).toContain('DTSTART;TZID=Europe/London:20261231T180000');
    expect(unfolded).toContain('DTEND;TZID=Europe/London:20261231T181500');
    expect(unfolded).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=-1');
    expect(unfolded).toContain('BEGIN:VTIMEZONE');
    expect(unfolded).toContain('BEGIN:VALARM');
    expect(unfolded).toContain('TRIGGER:PT0M');
  });

  it('uses a fixed UID so re-adding updates the same event', () => {
    expect(unfolded).toContain(`UID:${REMINDER_UID}`);
    expect(ics(new Date(2027, 3, 1))).toContain(`UID:${REMINDER_UID}`);
  });

  it('links back to the app and escapes the description', () => {
    expect(unfolded).toContain('URL:http://localhost:5173/#/budget');
    expect(unfolded).toContain('- Add any one-off costs\\, with a note');
    expect(unfolded).toContain('\\n\\nhttp://localhost:5173/#/budget');
  });

  it('follows the line rules: CRLF endings, nothing over 75 octets', () => {
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const line of text.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
