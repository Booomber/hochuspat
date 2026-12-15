import test from 'node:test';
import assert from 'node:assert/strict';

import { buildIcs } from '../js/ics.js';

const ITEMS = [
  {
    id: 'windDown',
    time: '23:45',
    title: 'Снижение активности',
    summary: 'Начни снижать активность',
    description: 'Убери яркий свет и экраны, проветри комнату.',
  },
  {
    id: 'bedtime',
    time: '00:45',
    title: 'Пора спать',
    summary: 'Пора спать',
    description: 'Закрой глаза и дыши спокойно.',
  },
  {
    id: 'late',
    time: '01:45',
    title: 'Поздно',
    summary: 'Поздно, возвращайся в постель',
    description: 'Телефон отложи, возвращайся в кровать.',
  },
  {
    id: 'morning',
    time: '09:10',
    title: 'Доброе утро',
    summary: 'Доброе утро',
    description: 'Встань, открой шторы и посмотри на свет.',
  },
];

const pad2 = (n) => String(n).padStart(2, '0');

function localStamp(year, month, day, hours, minutes, addMinutes = 0) {
  const d = new Date(year, month - 1, day, hours, minutes + addMinutes, 0, 0);
  return (
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
  );
}

function physicalLines(ics) {
  assert.ok(ics.endsWith('\r\n'), 'ICS должен заканчиваться CRLF');
  const body = ics.slice(0, -2);
  assert.equal(body.replace(/\r\n/g, '').search(/[\r\n]/), -1, 'не должно быть одиночных CR/LF');
  return body.split('\r\n');
}

function unfold(lines) {
  const out = [];
  for (const line of lines) {
    if (line.startsWith(' ')) {
      assert.ok(out.length > 0, 'строка-продолжение не может быть первой');
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

function veventBlocks(unfolded) {
  const blocks = [];
  let current = null;
  for (const line of unfolded) {
    if (line === 'BEGIN:VEVENT') {
      current = [];
    } else if (line === 'END:VEVENT') {
      assert.notEqual(current, null);
      blocks.push(current);
      current = null;
    } else if (current) {
      current.push(line);
    }
  }
  assert.equal(current, null, 'незакрытый VEVENT');
  return blocks;
}

function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

test('buildIcs: структура VCALENDAR, 4 VEVENT с ежедневным RRULE и VALARM', () => {
  const stamp = new Date(Date.UTC(2024, 4, 2, 21, 5, 9));
  const ics = buildIcs(ITEMS, '2024-05-02', stamp);
  const lines = physicalLines(ics);
  const unfolded = unfold(lines);

  assert.equal(unfolded[0], 'BEGIN:VCALENDAR');
  assert.equal(unfolded[unfolded.length - 1], 'END:VCALENDAR');
  assert.ok(unfolded.includes('VERSION:2.0'));
  assert.ok(unfolded.includes('CALSCALE:GREGORIAN'));
  assert.ok(unfolded.includes('METHOD:PUBLISH'));
  assert.ok(unfolded.some((l) => l.startsWith('PRODID:')));
  assert.ok(unfolded.includes('X-WR-CALNAME:ХочуСпать — напоминания'));

  const count = (prefix) => unfolded.filter((l) => l === prefix).length;
  assert.equal(count('BEGIN:VEVENT'), 4);
  assert.equal(count('END:VEVENT'), 4);
  assert.equal(unfolded.filter((l) => l === 'RRULE:FREQ=DAILY').length, 4);
  assert.equal(count('BEGIN:VALARM'), 4);
  assert.equal(count('END:VALARM'), 4);
  assert.equal(unfolded.filter((l) => l === 'TRIGGER:PT0S').length, 4);
  assert.equal(unfolded.filter((l) => l === 'ACTION:DISPLAY').length, 4);
  assert.equal(count('END:VCALENDAR'), 1);

  const blocks = veventBlocks(unfolded);
  assert.equal(blocks.length, 4);

  const expectedTimes = [
    ['23:45', '23:50'],
    ['00:45', '00:50'],
    ['01:45', '01:50'],
    ['09:10', '09:15'],
  ];

  blocks.forEach((block, index) => {
    const item = ITEMS[index];
    const [startHm, endHm] = expectedTimes[index];
    const [sh, sm] = startHm.split(':').map(Number);
    const [eh, em] = endHm.split(':').map(Number);

    assert.ok(block.includes(`UID:${item.id}-hochuspat@local`), `UID для ${item.id}`);
    assert.ok(block.includes('DTSTAMP:20240502T210509Z'));
    assert.ok(block.includes(`DTSTART:${localStamp(2024, 5, 2, sh, sm)}`));
    assert.ok(block.includes(`DTEND:${localStamp(2024, 5, 2, eh, em)}`));
    assert.ok(block.includes('RRULE:FREQ=DAILY'));
    assert.ok(block.includes('TRIGGER:PT0S'));
    assert.ok(block.includes(`SUMMARY:${escapeText(item.summary)}`));
    assert.ok(block.includes(`DESCRIPTION:${escapeText(item.description)}`));
    assert.ok(block.includes('BEGIN:VALARM'));
    assert.ok(block.includes('END:VALARM'));
  });
});

test('buildIcs: DTSTART/DTEND на границе года, месяца и високосного февраля', () => {
  const items = [{ id: 'late', time: '23:58', summary: 'Поздно', description: 'Пора спать' }];
  const stamp = new Date(Date.UTC(2024, 11, 31, 12, 0, 0));

  const endOfYear = unfold(physicalLines(buildIcs(items, '2024-12-31', stamp)));
  assert.ok(endOfYear.includes('DTSTART:20241231T235800'));
  assert.ok(endOfYear.includes('DTEND:20250101T000300'));

  const endOfMonth = unfold(physicalLines(buildIcs(items, '2024-01-31', stamp)));
  assert.ok(endOfMonth.includes('DTSTART:20240131T235800'));
  assert.ok(endOfMonth.includes('DTEND:20240201T000300'));

  const leapFeb = unfold(physicalLines(buildIcs(items, '2024-02-28', stamp)));
  assert.ok(leapFeb.includes('DTSTART:20240228T235800'));
  assert.ok(leapFeb.includes('DTEND:20240229T000300'));

  const normal = unfold(physicalLines(buildIcs(items, '2024-05-02', stamp)));
  assert.ok(normal.includes('DTSTART:20240502T235800'));
  assert.ok(normal.includes('DTEND:20240503T000300'));
});

test('buildIcs: каждая физическая строка ≤75 байт UTF-8 и строки не рвут символы', () => {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const longItems = [
    {
      id: 'long',
      time: '23:45',
      summary:
        'Очень длинное напоминание о том, что пора снижать активность, убирать яркий свет, ' +
        'проветривать комнату и готовиться ко сну — без спешки и тревоги 😴🌙',
      description:
        'Длинное описание с кириллицей, эмодзи 😴 и знаками: запятая, точка с запятой; ' +
        'обратный слэш \\ и перенос строки.\n' +
        'Вторая строка описания, которая тоже достаточно длинная, чтобы её пришлось складывать ' +
        'на несколько физических строк календаря.',
    },
  ];
  const ics = buildIcs(longItems, '2024-05-02', new Date(Date.UTC(2024, 4, 2, 21, 5, 9)));
  const lines = physicalLines(ics);

  assert.ok(lines.length > 15, 'длинные строки должны быть разложены на несколько физических');

  for (const line of lines) {
    const bytes = Buffer.from(line, 'utf8');
    assert.ok(bytes.length <= 75, `строка длиннее 75 байт (${bytes.length}): ${line}`);
    const decoded = decoder.decode(bytes);
    assert.equal(decoded, line, 'строка не должна содержать битых UTF-8 последовательностей');
    assert.equal(line.includes('\uFFFD'), false);
  }

  let continued = 0;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].startsWith(' ')) continued += 1;
  }
  assert.ok(continued > 0, 'должны быть строки-продолжения');
  for (const line of lines) {
    if (line.startsWith(' ')) {
      assert.equal(Buffer.from(line.slice(1), 'utf8').length <= 74, true);
    }
  }

  const unfolded = unfold(lines);
  const text = unfolded.join('\r\n');
  assert.ok(text.includes(`SUMMARY:${escapeText(longItems[0].summary)}`));
  assert.ok(text.includes(`DESCRIPTION:${escapeText(longItems[0].description)}`));
});

test('buildIcs: экранирование запятых, точек с запятой, слэшей и переносов', () => {
  const items = [
    {
      id: 'esc',
      time: '23:45',
      summary: 'Заголовок, с запятой; точкой с запятой \\ и\nпереносом',
      description: 'Описание\r\nс CRLF, запятой; точкой с запятой \\ слэшем\rи ещё\nпереносом',
    },
  ];
  const ics = buildIcs(items, '2024-05-02', new Date(Date.UTC(2024, 4, 2, 21, 5, 9)));
  const lines = physicalLines(ics);
  const unfolded = unfold(lines);

  const expectedSummary = 'Заголовок\\, с запятой\\; точкой с запятой \\\\ и\\nпереносом';
  const expectedDescription =
    'Описание\\nс CRLF\\, запятой\\; точкой с запятой \\\\ слэшем\\nи ещё\\nпереносом';

  assert.ok(unfolded.includes(`SUMMARY:${expectedSummary}`));
  assert.ok(unfolded.includes(`DESCRIPTION:${expectedDescription}`));
  // summary дублируется в DESCRIPTION у VALARM
  assert.equal(
    unfolded.filter((l) => l === `DESCRIPTION:${expectedSummary}`).length,
    1,
  );

  // исходные переводы строк не попали в ICS как настоящие переносы
  const body = ics.slice(0, -2);
  assert.equal(body.replace(/\r\n/g, '').search(/[\r\n]/), -1);
});

test('buildIcs: UID стабильны и не зависят от даты/stamp', () => {
  const stamp1 = new Date(Date.UTC(2024, 0, 1, 0, 0, 0));
  const stamp2 = new Date(Date.UTC(2025, 6, 15, 10, 20, 30));

  const first = unfold(physicalLines(buildIcs(ITEMS, '2024-05-02', stamp1)));
  const second = unfold(physicalLines(buildIcs(ITEMS, '2025-08-20', stamp2)));

  const uidsOf = (lines) => lines.filter((l) => l.startsWith('UID:'));
  const expected = ITEMS.map((item) => `UID:${item.id}-hochuspat@local`);

  assert.deepEqual(uidsOf(first), expected);
  assert.deepEqual(uidsOf(second), expected);
});

test('buildIcs: DTSTAMP формируется из stamp в UTC с ведущими нулями', () => {
  const items = [{ id: 'a', time: '09:10', summary: 'Утро', description: 'Вставай' }];
  const ics = buildIcs(items, '2024-05-02', new Date(Date.UTC(2025, 11, 31, 23, 59, 58)));
  const unfolded = unfold(physicalLines(ics));
  const stamps = unfolded.filter((l) => l.startsWith('DTSTAMP:'));
  assert.deepEqual(stamps, ['DTSTAMP:20251231T235958Z']);

  const ics2 = buildIcs(items, '2024-05-02', new Date(Date.UTC(2024, 0, 2, 3, 4, 5)));
  const stamps2 = unfold(physicalLines(ics2)).filter((l) => l.startsWith('DTSTAMP:'));
  assert.deepEqual(stamps2, ['DTSTAMP:20240102T030405Z']);
});

test('buildIcs: пустой список items даёт только оболочку VCALENDAR', () => {
  const ics = buildIcs([], '2024-05-02', new Date(Date.UTC(2024, 4, 2, 21, 5, 9)));
  const lines = physicalLines(ics);
  const unfolded = unfold(lines);
  assert.equal(unfolded[0], 'BEGIN:VCALENDAR');
  assert.equal(unfolded[unfolded.length - 1], 'END:VCALENDAR');
  assert.equal(unfolded.filter((l) => l === 'BEGIN:VEVENT').length, 0);
  assert.equal(unfolded.includes('X-WR-CALNAME:ХочуСпать — напоминания'), true);
  for (const line of lines) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75);
  }
});
