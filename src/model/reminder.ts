// Builds a repeating calendar event (iCalendar, RFC 5545) reminding you to update the budget each month.

export const REMINDER_UID = 'budget-planner-month-end@localhost';
const REMINDER_HOUR = 18;

const pad = (n: number) => String(n).padStart(2, '0');

/** The first reminder: 6pm on the last day of this month, or next month's if that has already passed. */
export function firstReminder(now: Date): Date {
  const lastDayAt6 = (y: number, m: number) => new Date(y, m + 1, 0, REMINDER_HOUR, 0, 0);
  const thisMonth = lastDayAt6(now.getFullYear(), now.getMonth());
  return now < thisMonth ? thisMonth : lastDayAt6(now.getFullYear(), now.getMonth() + 1);
}

const localStamp = (d: Date) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;

const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/** Escapes text values: backslashes, commas, semicolons and newlines. */
function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds a content line so no physical line exceeds 75 octets (continuations start with a space). */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74; // continuation lines lose one octet to the leading space
    if (size + n > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

// UK clock changes: last Sunday of March and of October.
const LONDON_TIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/London',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0000',
  'TZOFFSETTO:+0100',
  'TZNAME:BST',
  'DTSTART:19700329T010000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0000',
  'TZNAME:GMT',
  'DTSTART:19701025T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

export function reminderIcs({ now, appUrl }: { now: Date; appUrl: string }): string {
  const start = firstReminder(now);
  const end = new Date(start.getTime() + 15 * 60_000);
  const description = [
    'Month-end budget check:',
    '- Confirm estimated bills with the actual amounts',
    '- Add any one-off costs, with a note saying what they were',
    "- Check next month's Left to assign",
    '',
    appUrl,
  ].join('\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Budget Planner//Monthly reminder//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...LONDON_TIMEZONE,
    'BEGIN:VEVENT',
    `UID:${REMINDER_UID}`,
    `DTSTAMP:${utcStamp(now)}`,
    `DTSTART;TZID=Europe/London:${localStamp(start)}`,
    `DTEND;TZID=Europe/London:${localStamp(end)}`,
    'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1',
    `SUMMARY:${escapeText('Update your budget')}`,
    `DESCRIPTION:${escapeText(description)}`,
    `URL:${appUrl}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText('Update your budget')}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
