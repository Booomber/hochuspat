// Сборка ICS-календаря с ежедневными напоминаниями (RFC 5545).

const encoder = new TextEncoder();
const CRLF = '\r\n';

const pad2 = (n) => String(n).padStart(2, '0');

function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

// Складывает строку по 75 октетов UTF-8; пробел продолжения входит в лимит.
function foldLine(line) {
  const out = [];
  let current = '';
  let bytes = 0;

  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      out.push(current);
      current = ' ' + ch;
      bytes = 1 + size;
    } else {
      current += ch;
      bytes += size;
    }
  }
  out.push(current);
  return out;
}

function localDateTime(date) {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  );
}

function utcDateTime(date) {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

export function buildIcs(items, refDateStr, stamp = new Date()) {
  const [year, month, day] = refDateStr.split('-').map(Number);
  const dtstamp = utcDateTime(stamp);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HochuSpat//Sleep Reminders//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:ХочуСпать — напоминания',
  ];

  for (const item of items) {
    const [hours, minutes] = String(item.time).split(':').map(Number);
    const start = new Date(year, month - 1, day, hours, minutes, 0, 0);
    const end = new Date(start.getTime() + 5 * 60000);
    const summary = escapeText(item.summary);
    const description = escapeText(item.description);

    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.id}-hochuspat@local`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${localDateTime(start)}`,
      `DTEND:${localDateTime(end)}`,
      'RRULE:FREQ=DAILY',
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${summary}`,
      'TRIGGER:PT0S',
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return lines.flatMap(foldLine).join(CRLF) + CRLF;
}
