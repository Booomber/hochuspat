// Тесты чистых функций из js/stats.js (node:test + node:assert/strict).
// Запуск из папки проекта: node --test tests/stats.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN, DAY, pad2,
  toLocalDate, parseLocalDate, addDays,
  hhmmToMin, minToHhmm, clockOf, fmtClock,
  fmtDur, fmtDurSigned, fmtDec,
  WEEKDAYS, MONTHS, fmtDate, fmtDateShort, plural,
  targetBedtimeMin, expectedWakeDate, signedClockDiff,
  buildManualTimes, buildSessionTimes, validateTimes,
  nightMetrics, circularMean, circularStd,
  summarize, pearson, correlations, correlationStrength,
  buildAdvice,
} from '../js/stats.js';

// ---------- Вспомогательные функции тестов ----------

/** Локальная дата (месяц 1..12). */
function local(y, mo, d, h = 0, mi = 0, s = 0, ms = 0) {
  return new Date(y, mo - 1, d, h, mi, s, ms);
}

/** Локальные компоненты даты/ISO-строки — без привязки к UTC. */
function parts(input) {
  const d = input instanceof Date ? input : new Date(input);
  return {
    y: d.getFullYear(),
    mo: d.getMonth() + 1,
    d: d.getDate(),
    h: d.getHours(),
    mi: d.getMinutes(),
  };
}

function assertLocal(input, y, mo, d, h, mi, msg) {
  assert.deepEqual(parts(input), { y, mo, d, h, mi }, msg);
}

function closeTo(actual, expected, eps = 1e-9, msg = '') {
  assert.equal(typeof actual, 'number', `${msg}: expected number, got ${typeof actual} (${actual})`);
  assert.ok(Number.isFinite(actual), `${msg}: expected finite number, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg}: expected ${actual} ≈ ${expected} (±${eps}), diff ${Math.abs(actual - expected)}`,
  );
}

/** Целое число минут дня, представленное значением 0..1439. */
const wrapClock = m => ((Math.round(m) % 1440) + 1440) % 1440;

const REF = '2026-12-16';
const SETTINGS = { targetWake: '09:00', sleepNeedMin: 480, latencyBufferMin: 15 };
const MINUS = '\u2212'; // типографский минус, который использует fmtDurSigned

/** Ночь, собранная ручным вводом (date — дата подъёма). */
function manualNight(date, bedClock, sleepClock, wakeClock, extra = {}) {
  return { date, ...buildManualTimes(date, bedClock, sleepClock, wakeClock), ...extra };
}

// ============================================================
// 1. Помощники времени
// ============================================================

test('toLocalDate / parseLocalDate: формат и roundtrip', () => {
  assert.equal(toLocalDate(local(2026, 12, 16, 23, 30)), '2026-12-16');
  assert.equal(toLocalDate(local(2026, 1, 5, 0, 0)), '2026-01-05');
  assert.equal(pad2(3), '03');
  assert.equal(pad2(12), '12');

  // parseLocalDate создаёт локальную полночь, а не UTC.
  const d = parseLocalDate('2026-12-16');
  assertLocal(d, 2026, 12, 16, 0, 0);
  assert.equal(d.getHours(), 0);
  assert.equal(d.getMinutes(), 0);

  for (const s of ['2026-01-01', '2026-02-28', '2026-12-31', '2027-03-01', '2028-02-29']) {
    assert.equal(toLocalDate(parseLocalDate(s)), s, `roundtrip ${s}`);
    assertLocal(parseLocalDate(s), Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10)), 0, 0);
  }
});

test('addDays: границы месяца, года и високосного февраля', () => {
  assert.equal(addDays('2026-12-16', 0), '2026-12-16');
  assert.equal(addDays('2026-12-16', -6), '2026-12-10');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(addDays('2026-12-16', 16), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2028-02-29', 1), '2028-03-01');
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-04-30', 1), '2026-05-01');
  assert.equal(addDays('2026-12-16', 365), '2027-12-16');
  // addDays(addDays(d, n), -n) === d
  assert.equal(addDays(addDays('2026-12-16', 40), -40), '2026-12-16');
});

test('hhmmToMin / minToHhmm: парсинг, форматирование, закольцовывание', () => {
  assert.equal(hhmmToMin('00:00'), 0);
  assert.equal(hhmmToMin('00:45'), 45);
  assert.equal(hhmmToMin('08:00'), 480);
  assert.equal(hhmmToMin('09:00'), 540);
  assert.equal(hhmmToMin('23:59'), 1439);

  assert.equal(minToHhmm(0), '00:00');
  assert.equal(minToHhmm(45), '00:45');
  assert.equal(minToHhmm(90), '01:30');
  assert.equal(minToHhmm(540), '09:00');
  assert.equal(minToHhmm(1439), '23:59');
  assert.equal(minToHhmm(1440), '00:00');
  assert.equal(minToHhmm(-15), '23:45');
  assert.equal(minToHhmm(-1440), '00:00');
  assert.equal(minToHhmm(1500), '01:00');
  assert.equal(minToHhmm(-1500), '23:00');

  // Полный roundtrip по всем минутам суток.
  for (let m = 0; m < 1440; m++) {
    assert.equal(hhmmToMin(minToHhmm(m)), m, `roundtrip ${m}`);
  }
  // fmtClock — то же форматирование.
  assert.equal(fmtClock(1425), '23:45');
  assert.equal(fmtClock(-15), '23:45');
});

test('clockOf: принимает Date и ISO-строку, возвращает локальные минуты суток', () => {
  assert.equal(clockOf(local(2026, 12, 16, 0, 30)), 30);
  assert.equal(clockOf(local(2026, 12, 16, 23, 45)), 1425);
  const iso = local(2026, 12, 16, 9, 5).toISOString();
  assert.equal(clockOf(iso), 545);
});

test('fmtDur: 0, 45, 60, 90, 480 и прочие значения', () => {
  assert.equal(fmtDur(0), '0 мин');
  assert.equal(fmtDur(45), '45 мин');
  assert.equal(fmtDur(60), '1 ч');
  assert.equal(fmtDur(90), '1 ч 30 мин');
  assert.equal(fmtDur(480), '8 ч');
  assert.equal(fmtDur(121), '2 ч 1 мин');
  assert.equal(fmtDur(59), '59 мин');
  assert.equal(fmtDur(-30), '30 мин'); // берётся модуль
  assert.equal(fmtDur(59.6), '1 ч'); // округление до целых минут
});

test('fmtDurSigned: знак, ноль и типографский минус', () => {
  assert.equal(fmtDurSigned(0), '0 мин');
  assert.equal(fmtDurSigned(45), '+45 мин');
  assert.equal(fmtDurSigned(-45), `${MINUS}45 мин`);
  assert.equal(fmtDurSigned(60), '+1 ч');
  assert.equal(fmtDurSigned(-60), `${MINUS}1 ч`);
  assert.equal(fmtDurSigned(90), '+1 ч 30 мин');
  assert.equal(fmtDurSigned(-90), `${MINUS}1 ч 30 мин`);
  assert.equal(fmtDurSigned(480), '+8 ч');
  assert.equal(fmtDurSigned(-480), `${MINUS}8 ч`);
  assert.equal(fmtDurSigned(-0.2), '0 мин'); // округляется до нуля — без знака
  assert.ok(!fmtDurSigned(-45).includes('-'), 'должен использоваться U+2212, а не ASCII-дефис');
});

test('fmtDec: десятичная запятая и округление', () => {
  assert.equal(fmtDec(93.75, 1), '93,8');
  assert.equal(fmtDec(93.75), '93,8'); // digits = 1 по умолчанию
  assert.equal(fmtDec(3.14159, 2), '3,14');
  assert.equal(fmtDec(2, 0), '2');
  assert.equal(fmtDec(4.04, 1), '4,0');
  assert.equal(fmtDec(-0.5, 1), '-0,5');
  assert.ok(!fmtDec(12.345, 2).includes('.'), 'точка не должна оставаться');
  assert.ok(fmtDec(12.345, 2).includes(','));
});

test('plural: русские формы для минут', () => {
  const forms = ['минута', 'минуты', 'минут'];
  const cases = [
    [0, 'минут'], [1, 'минута'], [2, 'минуты'], [3, 'минуты'], [4, 'минуты'],
    [5, 'минут'], [10, 'минут'], [11, 'минут'], [12, 'минут'], [13, 'минут'], [14, 'минут'],
    [20, 'минут'], [21, 'минута'], [22, 'минуты'], [24, 'минуты'], [25, 'минут'],
    [101, 'минута'], [102, 'минуты'], [111, 'минут'], [112, 'минут'], [114, 'минут'],
    [121, 'минута'], [122, 'минуты'], [125, 'минут'],
  ];
  for (const [n, expected] of cases) {
    assert.equal(plural(n, forms), expected, `plural(${n})`);
  }
});

test('fmtDate / fmtDateShort: русские даты', () => {
  assert.equal(fmtDate('2026-12-16'), 'ср, 16 декабря');
  assert.equal(fmtDate('2026-01-01'), 'чт, 1 января');
  assert.equal(fmtDateShort('2026-12-16'), 'ср, 16.12');
  assert.equal(fmtDateShort('2026-01-05'), 'пн, 05.01');
  assert.equal(WEEKDAYS.length, 7);
  assert.equal(MONTHS.length, 12);
});

// ============================================================
// 2. Целевое время отбоя
// ============================================================

test('targetBedtimeMin: базовый случай, перенос через полночь, дневной отбой', () => {
  const base = targetBedtimeMin(SETTINGS);
  assert.equal(base, 45);
  assert.equal(minToHhmm(base), '00:45');

  // 08:00 − 8 ч − 15 мин = −15 мин → 23:45
  const wrap = targetBedtimeMin({ targetWake: '08:00', sleepNeedMin: 480, latencyBufferMin: 15 });
  assert.equal(wrap, 1425);
  assert.equal(minToHhmm(wrap), '23:45');

  // 00:30 − 8 ч − 15 мин = −465 мин → 16:15
  const daytime = targetBedtimeMin({ targetWake: '00:30', sleepNeedMin: 480, latencyBufferMin: 15 });
  assert.equal(daytime, 975);
  assert.equal(minToHhmm(daytime), '16:15');

  // 07:00 − 8 ч − 15 мин = −75 мин → 22:45
  const early = targetBedtimeMin({ targetWake: '07:00', sleepNeedMin: 480, latencyBufferMin: 15 });
  assert.equal(early, 1365);
  assert.equal(minToHhmm(early), '22:45');

  // Результат всегда в диапазоне 0..1439.
  for (const targetWake of ['00:00', '00:30', '06:30', '08:00', '09:00', '12:00', '23:30']) {
    for (const sleepNeedMin of [360, 450, 480, 540]) {
      for (const latencyBufferMin of [0, 15, 30]) {
        const v = targetBedtimeMin({ targetWake, sleepNeedMin, latencyBufferMin });
        assert.ok(v >= 0 && v < 1440, `${targetWake}/${sleepNeedMin}/${latencyBufferMin} → ${v}`);
        const expected = wrapClock(hhmmToMin(targetWake) - sleepNeedMin - latencyBufferMin);
        assert.equal(v, expected);
      }
    }
  }
});

// ============================================================
// 3. Ожидаемое время подъёма
// ============================================================

test('expectedWakeDate: подъём строго после отбоя', () => {
  // 23:30 → следующий день 09:00
  const bedLate = local(2026, 12, 15, 23, 30);
  const w1 = expectedWakeDate(bedLate, 540);
  assertLocal(w1, 2026, 12, 16, 9, 0);
  assert.equal(w1.getSeconds(), 0);
  assert.equal(w1.getMilliseconds(), 0);
  assert.ok(w1.getTime() > bedLate.getTime());

  // 00:30 → тот же день 09:00
  const w2 = expectedWakeDate(local(2026, 12, 16, 0, 30), 540);
  assertLocal(w2, 2026, 12, 16, 9, 0);

  // 08:59 → тот же день 09:00 (строго позже)
  const w3 = expectedWakeDate(local(2026, 12, 16, 8, 59), 540);
  assertLocal(w3, 2026, 12, 16, 9, 0);

  // Ровно 09:00 → уже следующие сутки (строго после)
  const w4 = expectedWakeDate(local(2026, 12, 16, 9, 0), 540);
  assertLocal(w4, 2026, 12, 17, 9, 0);

  // Граница месяца/года
  const w5 = expectedWakeDate(local(2026, 12, 31, 23, 30), 540);
  assertLocal(w5, 2027, 1, 1, 9, 0);

  // Входной Date не мутируется
  const bed = local(2026, 12, 15, 23, 30);
  expectedWakeDate(bed, 540);
  assert.equal(bed.getTime(), local(2026, 12, 15, 23, 30).getTime());
});

// ============================================================
// 4. Знамённая разница часовых меток
// ============================================================

test('signedClockDiff: знак, закольцовывание, ноль', () => {
  assert.equal(signedClockDiff(45, 1380), 105);   // 00:45 позже 23:00 на 1 ч 45 мин
  assert.equal(signedClockDiff(1380, 45), -105);  // 23:00 раньше 00:45
  assert.equal(signedClockDiff(30, 30), 0);
  assert.equal(signedClockDiff(45, 30), 15);
  assert.equal(signedClockDiff(30, 45), -15);
  assert.equal(signedClockDiff(10, 1430), 20);
  assert.equal(signedClockDiff(1430, 10), -20);
  assert.equal(signedClockDiff(0, 60), -60);
  assert.equal(signedClockDiff(0, 1380), 60);
  // Противоположные точки (ровно 12 ч) → +720
  assert.equal(signedClockDiff(0, 720), 720);
  // Результат всегда в диапазоне (-720, 720]
  for (const [a, b] of [[0, 0], [1439, 0], [0, 1439], [540, 180], [180, 540], [720, 1], [1, 720]]) {
    const d = signedClockDiff(a, b);
    assert.ok(d > -720 && d <= 720, `${a},${b} → ${d}`);
    assert.equal(wrapClock(b + d), wrapClock(a), `a=b+d для ${a},${b}`);
  }
});

// ============================================================
// 5. buildManualTimes
// ============================================================

test('buildManualTimes: отбой 23:30 → вечер предыдущего дня', () => {
  const t = buildManualTimes('2026-12-16', 23 * 60 + 30, 23 * 60 + 50, 9 * 60);

  assertLocal(t.bedAt, 2026, 12, 15, 23, 30);
  assertLocal(t.sleepAt, 2026, 12, 15, 23, 50);
  assertLocal(t.wakeAt, 2026, 12, 16, 9, 0);

  assert.equal(toLocalDate(new Date(t.bedAt)), '2026-12-15');
  assert.equal(toLocalDate(new Date(t.sleepAt)), '2026-12-15');
  assert.equal(toLocalDate(new Date(t.wakeAt)), '2026-12-16');
  assert.equal(clockOf(t.bedAt), 1410);
  assert.equal(clockOf(t.sleepAt), 1430);
  assert.equal(clockOf(t.wakeAt), 540);

  const m = nightMetrics(t);
  assert.equal(m.timeInBed, 570);  // 23:30 → 09:00 = 9 ч 30 мин
  assert.equal(m.sleepMin, 550);   // 23:50 → 09:00 = 9 ч 10 мин
  assert.equal(m.latency, 20);
  closeTo(m.efficiency, (550 / 570) * 100, 1e-9);
  assert.equal(validateTimes(t), null);
});

test('buildManualTimes: отбой 00:30 → тот же календарный день, что и подъём', () => {
  const t = buildManualTimes('2026-12-16', 30, 50, 9 * 60);

  assertLocal(t.bedAt, 2026, 12, 16, 0, 30);
  assertLocal(t.sleepAt, 2026, 12, 16, 0, 50);
  assertLocal(t.wakeAt, 2026, 12, 16, 9, 0);

  assert.equal(toLocalDate(new Date(t.bedAt)), toLocalDate(new Date(t.wakeAt)));
  assert.equal(toLocalDate(new Date(t.sleepAt)), '2026-12-16');
  assert.ok(new Date(t.bedAt).getTime() < new Date(t.sleepAt).getTime());
  assert.ok(new Date(t.sleepAt).getTime() < new Date(t.wakeAt).getTime());

  const m = nightMetrics(t);
  assert.equal(m.timeInBed, 510);  // 00:30 → 09:00 = 8 ч 30 мин
  assert.equal(m.sleepMin, 490);   // 00:50 → 09:00 = 8 ч 10 мин
  assert.equal(m.latency, 20);
  assert.equal(m.bedClock, 30);
  assert.equal(m.bedRel, 390);     // 00:30 = 6 ч 30 мин после 18:00
  closeTo(m.efficiency, (490 / 510) * 100, 1e-9);
  assert.equal(validateTimes(t), null);
});

test('buildManualTimes: засыпание после полуночи (00:10) при отбое 23:30', () => {
  const t = buildManualTimes('2026-12-16', 23 * 60 + 30, 10, 9 * 60);

  assertLocal(t.bedAt, 2026, 12, 15, 23, 30);
  assertLocal(t.sleepAt, 2026, 12, 16, 0, 10);
  assertLocal(t.wakeAt, 2026, 12, 16, 9, 0);

  assert.equal(toLocalDate(new Date(t.sleepAt)), '2026-12-16');
  assert.ok(new Date(t.sleepAt).getTime() > new Date(t.bedAt).getTime());
  assert.ok(new Date(t.wakeAt).getTime() > new Date(t.sleepAt).getTime());

  const m = nightMetrics(t);
  assert.equal(m.timeInBed, 570);
  assert.equal(m.latency, 40);     // 23:30 → 00:10
  assert.equal(m.sleepMin, 530);   // 00:10 → 09:00 = 8 ч 50 мин
  closeTo(m.efficiency, (530 / 570) * 100, 1e-9);
  assert.equal(validateTimes(t), null);
});

test('buildManualTimes: границы года и короткий отбой до полуночи', () => {
  // Ночь 31 декабря → подъём 1 января.
  const nye = buildManualTimes('2027-01-01', 23 * 60 + 30, 23 * 60 + 45, 9 * 60);
  assertLocal(nye.bedAt, 2026, 12, 31, 23, 30);
  assertLocal(nye.sleepAt, 2026, 12, 31, 23, 45);
  assertLocal(nye.wakeAt, 2027, 1, 1, 9, 0);

  // Отбой 22:15, подъём 06:45 — обычная ночь через полночь.
  const early = buildManualTimes('2026-12-16', 22 * 60 + 15, 22 * 60 + 30, 6 * 60 + 45);
  assertLocal(early.bedAt, 2026, 12, 15, 22, 15);
  assertLocal(early.sleepAt, 2026, 12, 15, 22, 30);
  assertLocal(early.wakeAt, 2026, 12, 16, 6, 45);
  const m = nightMetrics(early);
  assert.equal(m.timeInBed, 510);
  assert.equal(m.sleepMin, 495);
  assert.equal(m.latency, 15);
});

// ============================================================
// 6. buildSessionTimes
// ============================================================

test('buildSessionTimes: завершение сессии, подъём и засыпание в тот же день', () => {
  const active = { bedAt: local(2026, 12, 16, 1, 0).toISOString(), date: '2026-12-16' };
  const now = local(2026, 12, 16, 9, 5);
  const t = buildSessionTimes(active, 9 * 60, 1 * 60 + 20, now);

  assertLocal(t.bedAt, 2026, 12, 16, 1, 0);
  assertLocal(t.sleepAt, 2026, 12, 16, 1, 20);
  assertLocal(t.wakeAt, 2026, 12, 16, 9, 0);
  assert.equal(toLocalDate(new Date(t.wakeAt)), '2026-12-16');
  assert.equal(toLocalDate(new Date(t.sleepAt)), '2026-12-16');
  assert.equal(validateTimes(t), null);

  const m = nightMetrics(t);
  assert.equal(m.timeInBed, 480);
  assert.equal(m.latency, 20);
  assert.equal(m.sleepMin, 460);
  closeTo(m.efficiency, (460 / 480) * 100, 1e-9);
});

test('buildSessionTimes: нажатие в 08:50 при цели 09:00 не переносит подъём на сутки', () => {
  const active = { bedAt: local(2026, 12, 16, 1, 0).toISOString(), date: '2026-12-16' };
  const now = local(2026, 12, 16, 8, 50); // на 10 минут раньше цели (допустимо +15 мин)
  const t = buildSessionTimes(active, 9 * 60, 1 * 60 + 20, now);

  assertLocal(t.wakeAt, 2026, 12, 16, 9, 0);
  assertLocal(t.sleepAt, 2026, 12, 16, 1, 20);
  assertLocal(t.bedAt, 2026, 12, 16, 1, 0);
  assert.equal(toLocalDate(new Date(t.wakeAt)), '2026-12-16');
  assert.equal(validateTimes(t), null);
});

test('buildSessionTimes: дата «ночи» в будущем — подъём откатывается на сегодня, а не в будущее', () => {
  // Лёг под утро 16 декабря 08:30, дата ночи ошибочно/условно 17 декабря,
  // сейчас 16 декабря 11:00, цель подъёма 11:00 → подъём должен быть 16 декабря 11:00.
  const active = { bedAt: local(2026, 12, 16, 8, 30).toISOString(), date: '2026-12-17' };
  const now = local(2026, 12, 16, 11, 0);
  const t = buildSessionTimes(active, 11 * 60, 8 * 60 + 40, now);

  assertLocal(t.wakeAt, 2026, 12, 16, 11, 0);
  assert.notEqual(toLocalDate(new Date(t.wakeAt)), '2026-12-17');
  assert.equal(toLocalDate(new Date(t.wakeAt)), '2026-12-16');
  assert.ok(new Date(t.wakeAt).getTime() <= now.getTime(), 'подъём не должен быть в будущем');
  assertLocal(t.sleepAt, 2026, 12, 16, 8, 40);
  assertLocal(t.bedAt, 2026, 12, 16, 8, 30);
  assert.equal(validateTimes(t), null);

  const m = nightMetrics(t);
  assert.equal(m.timeInBed, 150);
  assert.equal(m.latency, 10);
  assert.equal(m.sleepMin, 140);
});

// ============================================================
// 7. validateTimes
// ============================================================

function times(bed, sleep, wake) {
  return { bedAt: bed.toISOString(), sleepAt: sleep.toISOString(), wakeAt: wake.toISOString() };
}

test('validateTimes: корректная ночь → null', () => {
  const t = times(local(2026, 12, 15, 23, 30), local(2026, 12, 15, 23, 50), local(2026, 12, 16, 9, 0));
  assert.equal(validateTimes(t), null);
  assert.equal(validateTimes(buildManualTimes('2026-12-16', 30, 50, 540)), null);
});

test('validateTimes: подъём не позже засыпания → ошибка', () => {
  const same = times(local(2026, 12, 15, 23, 0), local(2026, 12, 15, 23, 30), local(2026, 12, 15, 23, 30));
  assert.equal(validateTimes(same), 'Подъём должен быть позже времени засыпания');

  const earlier = times(local(2026, 12, 15, 23, 0), local(2026, 12, 16, 8, 0), local(2026, 12, 16, 7, 0));
  assert.equal(validateTimes(earlier), 'Подъём должен быть позже времени засыпания');
});

test('validateTimes: засыпание раньше отбоя → ошибка', () => {
  const t = times(local(2026, 12, 15, 23, 30), local(2026, 12, 15, 23, 0), local(2026, 12, 16, 9, 0));
  assert.equal(validateTimes(t), 'Засыпание не может быть раньше, чем ты лёг(ла)');
});

test('validateTimes: ночь длиннее 24 часов → ошибка, ровно 24 часа допустимо', () => {
  const tooLong = times(local(2026, 12, 15, 23, 0), local(2026, 12, 15, 23, 30), local(2026, 12, 17, 0, 0));
  assert.equal(validateTimes(tooLong), 'Слишком долго: проверь дату и время');

  const exactly24 = times(local(2026, 12, 15, 9, 0), local(2026, 12, 15, 9, 30), local(2026, 12, 16, 9, 0));
  assert.equal(validateTimes(exactly24), null);

  const justOver = times(local(2026, 12, 15, 9, 0), local(2026, 12, 15, 9, 30), local(2026, 12, 16, 9, 1));
  assert.equal(validateTimes(justOver), 'Слишком долго: проверь дату и время');
});

test('validateTimes: слишком короткая ночь (< 15 мин) → ошибка, 15 мин допустимо', () => {
  const tooShort = times(local(2026, 12, 16, 9, 0), local(2026, 12, 16, 9, 0), local(2026, 12, 16, 9, 10));
  assert.equal(validateTimes(tooShort), 'Слишком короткая ночь: проверь время');

  const almost = times(local(2026, 12, 16, 9, 0), local(2026, 12, 16, 9, 0), local(2026, 12, 16, 9, 14));
  assert.equal(validateTimes(almost), 'Слишком короткая ночь: проверь время');

  const exactly15 = times(local(2026, 12, 16, 9, 0), local(2026, 12, 16, 9, 0), local(2026, 12, 16, 9, 15));
  assert.equal(validateTimes(exactly15), null);
});

// ============================================================
// 8. nightMetrics
// ============================================================

test('nightMetrics: 01:00 / 01:30 / 09:00 — длительности, эффективность, часы', () => {
  const n = {
    bedAt: local(2026, 12, 16, 1, 0).toISOString(),
    sleepAt: local(2026, 12, 16, 1, 30).toISOString(),
    wakeAt: local(2026, 12, 16, 9, 0).toISOString(),
  };
  const m = nightMetrics(n);

  assert.equal(m.timeInBed, 480);
  assert.equal(m.sleepMin, 450);
  assert.equal(m.latency, 30);
  assert.equal(m.efficiency, 93.75);
  assert.equal(m.bedClock, 60);
  assert.equal(m.sleepClock, 90);
  assert.equal(m.wakeClock, 540);
  assert.equal(m.bedRel, 420); // 01:00 = 7 ч после 18:00
  assert.equal(m.awakenings, 0);
  assert.equal(m.phoneEvents, 0);
});

test('nightMetrics: подсчёт пробуждений и телефонных событий', () => {
  const base = {
    bedAt: local(2026, 12, 15, 23, 30).toISOString(),
    sleepAt: local(2026, 12, 16, 0, 0).toISOString(),
    wakeAt: local(2026, 12, 16, 8, 0).toISOString(),
  };
  const m = nightMetrics({
    ...base,
    events: [
      { type: 'awake' },
      { type: 'phone' },
      { type: 'phone' },
      { type: 'awake' },
      { type: 'note' },
      { type: 'coffee' },
    ],
  });

  assert.equal(m.awakenings, 4);   // awake + phone
  assert.equal(m.phoneEvents, 2);  // только phone
  assert.equal(m.timeInBed, 510);  // 23:30 → 08:00
  assert.equal(m.sleepMin, 480);   // 00:00 → 08:00
  assert.equal(m.latency, 30);
  closeTo(m.efficiency, (480 / 510) * 100, 1e-9);
  assert.equal(m.bedClock, 1410);
  assert.equal(m.sleepClock, 0);
  assert.equal(m.wakeClock, 480);
  assert.equal(m.bedRel, 330);     // 23:30 = 5 ч 30 мин после 18:00

  // Без массива events / с пустым массивом — нули, без исключений.
  assert.equal(nightMetrics(base).awakenings, 0);
  assert.equal(nightMetrics({ ...base, events: [] }).phoneEvents, 0);
});

// ============================================================
// 9. Круговая статистика
// ============================================================

test('circularMean: 23:00 и 01:00 → полночь; одиночное значение; пусто', () => {
  const mean = circularMean([1380, 60]);
  closeTo(mean, 0, 1e-9);

  closeTo(circularMean([45]), 45, 1e-9);
  closeTo(circularMean([540]), 540, 1e-9);
  closeTo(circularMean([1439]), 1439, 1e-9);

  // Три раза 23:00 и один раз 01:00 → около 23:30 (круговая средняя не линейна:
  // atan2 даёт ≈ 1409.477 мин, т.е. 23:29.5 — в пределах минуты от 23:30).
  const skewed = circularMean([1380, 1380, 1380, 60]);
  closeTo(skewed, 1409.477, 0.01);
  assert.ok(Math.abs(skewed - 1410) < 1, 'круговая средняя 3×23:00 и 1×01:00 должна быть около 23:30');

  // Некорректные значения игнорируются.
  closeTo(circularMean([NaN, 60, 1380, null, undefined]), 0, 1e-9);

  assert.equal(circularMean([]), null);
  assert.equal(circularMean([NaN, null, undefined]), null);
});

test('circularStd: одинаковые значения → 0; разброс растёт; потолок 720', () => {
  closeTo(circularStd([45, 45]), 0, 1e-9);
  closeTo(circularStd([45, 45, 45, 45, 45]), 0, 1e-9);

  assert.equal(circularStd([]), 0);
  assert.equal(circularStd([45]), 0);
  assert.equal(circularStd([null, 45, undefined]), 0);

  const s1 = circularStd([0, 60]);    // 00:00 и 01:00
  const s2 = circularStd([0, 120]);   // 00:00 и 02:00
  const s3 = circularStd([0, 240]);   // 00:00 и 04:00
  assert.ok(s1 > 0, `std([0,60]) > 0, got ${s1}`);
  assert.ok(s2 > s1, `std должно расти: ${s2} > ${s1}`);
  assert.ok(s3 > s2, `std должно расти: ${s3} > ${s2}`);
  assert.ok(s3 < 720);

  // Противоположные точки (00:00 и 12:00) и равномерный разброс → потолок 720.
  assert.equal(circularStd([0, 720]), 720);
  assert.equal(circularStd([0, 360, 720, 1080]), 720);
  assert.equal(circularStd([0, 480, 960]), 720); // 00:00, 08:00, 16:00 — равномерно по кругу
  // 00:00 и 06:00 — не противоположны, std меньше потолка.
  const s90 = circularStd([0, 360]);
  assert.ok(s90 > 0 && s90 < 720, `std([0,360]) = ${s90}`);

  // Значение никогда не превышает 720 и не отрицательно.
  for (const set of [[0, 1], [0, 180], [0, 300], [0, 480], [10, 500, 1000], [0, 360, 720], [45, 1440 + 45]]) {
    const s = circularStd(set);
    assert.ok(s >= 0 && s <= 720, `std(${set.join(',')}) = ${s}`);
  }
});

// ============================================================
// 10. summarize
// ============================================================

// Синтетические 20 ночей: индекс i соответствует дате REF − i дней.
const BED = [1430, 10, 25, 40, 15, 35, 50, 1435, 5, 20, 30, 45, 10, 25, 40, 1430, 15, 35, 50, 20];
const LAT = [15, 20, 10, 25, 15, 30, 20, 15, 45, 20, 10, 15, 35, 20, 15, 25, 10, 30, 15, 20];
const WAKE = [540, 540, 550, 540, 530, 540, 560, 540, 540, 540, 540, 510, 570, 540, 540, 540, 540, 525, 555, 540];
const QUALITY = [4, null, 3, 5, null, 2, 4, 1, 3, null, 5, 2, 4, 3, null, 1, 5, 2, 4, 3];
const STRESS = [3, 2, 4, null, 3.5, 2, 4, 3, null, 2.5, 3, 4, 2, 3.5, 4, 2, 3, null, 2.5, 3];
const SCREEN = [30, 60, 90, 120, 45, 75, 105, 20, 50, 80, 110, 35, 65, 95, 125, 15, 40, 70, 100, 55];
const NO_MORNING = new Set([5, 12, 17]);
const NO_EVENING = new Set([3, 11, 16]);

function sleepMinFor(i) {
  // Все ночи в наборе укладываются в течение одних суток: подъём всегда позже засыпания.
  return WAKE[i] - ((BED[i] + LAT[i]) % 1440);
}

function makeSynthetic() {
  const arr = [];
  for (let i = 0; i < 20; i++) {
    const date = addDays(REF, -i);
    const sleepClock = (BED[i] + LAT[i]) % 1440;
    const base = buildManualTimes(date, BED[i], sleepClock, WAKE[i]);
    const n = { date, ...base };
    if (!NO_MORNING.has(i)) {
      n.morning = {
        quality: QUALITY[i],
        mood: (i % 5) + 1,
        energy: ((i + 1) % 5) + 1,
      };
    }
    if (!NO_EVENING.has(i)) {
      n.evening = {
        mood: (i % 4) + 1,
        stress: STRESS[i],
        screenMin: SCREEN[i],
        napMin: i % 3 === 0 ? 0 : (i % 4) * 10,
      };
    }
    arr.push(n);
  }
  return arr;
}

/** Независимый расчёт ожиданий по первым `days` ночам набора (даты REF..REF-days+1). */
function expectedWindow(days) {
  const idx = Array.from({ length: Math.min(days, 20) }, (_, i) => i);
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const sleeps = idx.map(sleepMinFor);
  const qualities = idx.filter(i => !NO_MORNING.has(i) && QUALITY[i] !== null).map(i => QUALITY[i]);
  const stresses = idx.filter(i => !NO_EVENING.has(i) && STRESS[i] !== null).map(i => STRESS[i]);
  const screens = idx.filter(i => !NO_EVENING.has(i)).map(i => SCREEN[i]);
  return {
    count: idx.length,
    avgSleep: mean(sleeps),
    sumSleep: sleeps.reduce((a, b) => a + b, 0),
    avgQuality: mean(qualities),
    avgStress: mean(stresses),
    avgScreen: mean(screens),
  };
}

test('summarize: окна 7/14/30 дней, сортировка, метрики и игнорирование null', () => {
  const synthetic = makeSynthetic();
  const futureNight = manualNight(addDays(REF, 1), 30, 45, 540, {
    morning: { quality: 1 },
    evening: { screenMin: 999, stress: 5 },
  });
  const oldNight = manualNight(addDays(REF, -40), 30, 45, 540, {
    morning: { quality: 1 },
    evening: { screenMin: 999, stress: 5 },
  });

  // Перемешиваем вход, чтобы проверить сортировку и отсутствие мутации.
  const all = [...synthetic, futureNight, oldNight];
  const reversed = [...all].reverse();
  const input = [...reversed.slice(5), ...reversed.slice(0, 5)];
  const inputDatesBefore = input.map(n => n.date);

  const s7 = summarize(input, 7, 480, REF);
  const s14 = summarize(input, 14, 480, REF);
  const s30 = summarize(input, 30, 480, REF);

  // Входной массив не мутирован.
  assert.deepEqual(input.map(n => n.date), inputDatesBefore);

  // --- Окно 7 дней ---
  const e7 = expectedWindow(7);
  assert.equal(s7.count, 7);
  assert.equal(s7.days, 7);
  assert.equal(s7.from, '2026-12-10');
  assert.equal(s7.to, REF);
  assert.equal(s7.rows.length, 7);
  assert.deepEqual(
    s7.rows.map(r => r.n.date),
    ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'],
  );
  // Каждая строка содержит исходную ночь и её метрики.
  const sleepByDate = new Map(synthetic.map((n, i) => [n.date, sleepMinFor(i)]));
  for (const r of s7.rows) {
    assert.ok(r.n && r.m);
    assert.equal(r.m.sleepMin, sleepByDate.get(r.n.date), `sleepMin для ${r.n.date}`);
  }
  closeTo(s7.avgSleepMin, e7.avgSleep, 1e-9, 's7.avgSleepMin');
  closeTo(s7.debtMin, 7 * 480 - e7.sumSleep, 1e-9, 's7.debtMin');
  closeTo(s7.avgQuality, e7.avgQuality, 1e-9, 's7.avgQuality');
  assert.equal(s7.avgQuality, 4, 'качество за 7 дней: [4, 3, 5, 4] → 4 (null и пропуски игнорируются)');
  closeTo(s7.avgStress, e7.avgStress, 1e-9, 's7.avgStress');
  closeTo(s7.avgScreenMin, e7.avgScreen, 1e-9, 's7.avgScreenMin');
  assert.equal(s7.avgLatency, (15 + 20 + 10 + 25 + 15 + 30 + 20) / 7);
  closeTo(s7.avgBedClock, 165 / 7, 0.5, 's7.avgBedClock около 23:34');
  assert.ok(s7.avgBedClock >= 0 && s7.avgBedClock < 1440);
  assert.ok(s7.avgWakeClock >= 0 && s7.avgWakeClock < 1440);
  assert.ok(s7.avgSleepClock >= 0 && s7.avgSleepClock < 1440);
  assert.ok(Number.isInteger(s7.consistency) && s7.consistency >= 0 && s7.consistency <= 100);
  assert.ok(s7.stdBedMin >= 0 && s7.stdBedMin <= 720);
  assert.ok(s7.stdWakeMin >= 0 && s7.stdWakeMin <= 720);

  // --- Окно 14 дней ---
  const e14 = expectedWindow(14);
  assert.equal(s14.count, 14);
  assert.equal(s14.days, 14);
  assert.equal(s14.from, '2026-12-03');
  assert.equal(s14.to, REF);
  assert.equal(s14.rows.length, 14);
  assert.deepEqual(
    s14.rows.map(r => r.n.date),
    Array.from({ length: 14 }, (_, i) => addDays('2026-12-03', i)),
  );
  closeTo(s14.avgSleepMin, e14.avgSleep, 1e-9, 's14.avgSleepMin');
  closeTo(s14.debtMin, 14 * 480 - e14.sumSleep, 1e-9, 's14.debtMin');
  closeTo(s14.avgQuality, e14.avgQuality, 1e-9, 's14.avgQuality');
  assert.ok(Number.isInteger(s14.consistency) && s14.consistency >= 0 && s14.consistency <= 100);
  assert.ok(s14.stdBedMin !== null && s14.stdBedMin >= 0 && s14.stdBedMin <= 720);
  assert.ok(s14.stdWakeMin !== null && s14.stdWakeMin >= 0 && s14.stdWakeMin <= 720);

  // --- Окно 30 дней: все 20 синтетических ночей, будущая и старая отфильтрованы ---
  const e30 = expectedWindow(30);
  assert.equal(s30.count, 20);
  assert.equal(s30.days, 30);
  assert.equal(s30.from, '2026-11-17');
  assert.equal(s30.to, REF);
  assert.equal(s30.rows.length, 20);
  const dates30 = s30.rows.map(r => r.n.date);
  assert.deepEqual(dates30, [...dates30].sort());
  assert.equal(dates30[0], '2026-11-27');
  assert.equal(dates30[dates30.length - 1], REF);
  assert.ok(!dates30.includes(addDays(REF, 1)), 'будущая ночь не попадает в окно');
  assert.ok(!dates30.includes(addDays(REF, -40)), 'ночь старше окна не попадает');
  closeTo(s30.avgSleepMin, e30.avgSleep, 1e-9, 's30.avgSleepMin');
  closeTo(s30.debtMin, e30.count * 480 - e30.sumSleep, 1e-9, 's30.debtMin');
  closeTo(s30.avgQuality, e30.avgQuality, 1e-9, 's30.avgQuality (будущая/старая ночи с quality=1 не влияют)');
  closeTo(s30.avgBedClock, 22.25, 0.5, 's30.avgBedClock около 00:22');
  assert.ok(s30.consistency >= 0 && s30.consistency <= 100);
  assert.ok(s30.stdBedMin !== null && s30.stdBedMin <= 720);
  assert.ok(s30.stdWakeMin !== null && s30.stdWakeMin <= 720);

  // DebtMin — это сумма (цель − сон) по ночам окна, а не среднее.
  closeTo(s30.debtMin, s30.count * 480 - s30.avgSleepMin * s30.count, 1e-9);

  // Другая цель сна меняет долг ровно на count * Δ (цель 420 вместо 480 → долг меньше на 7×60).
  const s7less = summarize(input, 7, 420, REF);
  closeTo(s7less.debtMin, s7.debtMin - 7 * 60, 1e-9);
});

test('summarize: окно в одну ночь — std и consistency null, долг считается', () => {
  const synthetic = makeSynthetic();
  const s1 = summarize(synthetic, 1, 480, REF);

  assert.equal(s1.count, 1);
  assert.equal(s1.from, REF);
  assert.equal(s1.to, REF);
  assert.deepEqual(s1.rows.map(r => r.n.date), [REF]);
  assert.equal(s1.stdBedMin, null);
  assert.equal(s1.stdWakeMin, null);
  assert.equal(s1.consistency, null);
  assert.equal(s1.avgSleepMin, sleepMinFor(0));
  assert.equal(s1.debtMin, 480 - sleepMinFor(0));
  closeTo(s1.avgBedClock, 1430, 1e-9);
  assert.equal(s1.avgWakeClock, 540);
  assert.equal(s1.avgQuality, 4);
});

test('summarize: пустой набор и только ночи вне окна → count 0, все средние null', () => {
  const empty = summarize([], 7, 480, REF);
  assert.equal(empty.count, 0);
  assert.equal(empty.days, 7);
  assert.equal(empty.from, '2026-12-10');
  assert.equal(empty.to, REF);
  assert.deepEqual(empty.rows, []);
  for (const key of [
    'avgSleepMin', 'avgTimeInBed', 'avgLatency', 'avgEfficiency',
    'avgBedClock', 'avgWakeClock', 'avgSleepClock',
    'stdBedMin', 'stdWakeMin', 'consistency', 'debtMin',
    'avgQuality', 'avgMoodMorning', 'avgEnergy', 'avgMoodEvening',
    'avgStress', 'avgScreenMin', 'avgNapMin',
  ]) {
    assert.equal(empty[key], null, `${key} должен быть null`);
  }

  // Ночи только вне окна (старше и будущая) — тот же результат.
  const outside = [
    manualNight(addDays(REF, -10), 30, 45, 540, { morning: { quality: 5 }, evening: { stress: 1 } }),
    manualNight(addDays(REF, 1), 30, 45, 540, { morning: { quality: 5 }, evening: { stress: 1 } }),
  ];
  const out = summarize(outside, 7, 480, REF);
  assert.equal(out.count, 0);
  assert.equal(out.avgSleepMin, null);
  assert.equal(out.avgQuality, null);
  assert.equal(out.debtMin, null);
  assert.equal(out.avgBedClock, null);
  assert.deepEqual(out.rows, []);
});

// ============================================================
// 11. pearson
// ============================================================

test('pearson: идеальная положительная и отрицательная корреляция', () => {
  const pos = pearson([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]);
  assert.equal(pos.n, 5);
  closeTo(pos.r, 1, 1e-12);

  const neg = pearson([1, 2, 3, 4, 5], [10, 8, 6, 4, 2]);
  assert.equal(neg.n, 5);
  closeTo(neg.r, -1, 1e-12);

  // Ручной пример: r = 0.8
  const mixed = pearson([1, 2, 3, 4], [1, 3, 2, 4]);
  assert.equal(mixed.n, 4);
  closeTo(mixed.r, 0.8, 1e-12);
});

test('pearson: нет дисперсии → r = 0; меньше 3 пар → null', () => {
  assert.equal(pearson([5, 5, 5], [1, 2, 3]).r, 0);
  assert.equal(pearson([1, 2, 3], [7, 7, 7]).r, 0);
  assert.equal(pearson([5, 5, 5, 5], [1, 2, 3, 4]).r, 0);
  assert.equal(pearson([4, 4, 4], [100, 200, 300]).r, 0);
  // Меньше 3 пар — даже при отсутствии дисперсии возвращается null.
  assert.equal(pearson([4, 4], [100, 200]), null);

  assert.equal(pearson([], []), null);
  assert.equal(pearson([1], [2]), null);
  assert.equal(pearson([1, 2], [2, 4]), null);
  assert.equal(pearson([1, 2, 3], [2, 4, null]), null);
  assert.equal(pearson([1, 2, null], [2, 4, 6]), null);
  assert.equal(pearson([1, null, undefined], [2, 4, 6]), null);
});

test('pearson: игнорирует null/undefined/NaN-пары и считает n по валидным', () => {
  const c = pearson([1, 2, 3, 4, null, 5], [2, 4, 6, 8, 10, null]);
  assert.equal(c.n, 4);
  closeTo(c.r, 1, 1e-12);

  const c2 = pearson([1, null, 2, undefined, 3, 4, NaN], [2, 5, 4, 9, 6, 8, 1]);
  assert.equal(c2.n, 4);
  closeTo(c2.r, 1, 1e-12);

  // Меньше 3 валидных пар после очистки → null.
  assert.equal(pearson([1, 2, null, undefined], [2, 4, 6, 8]), null);
  // Разная длина массивов: отсутствующие y считаются undefined и отбрасываются.
  const c3 = pearson([1, 2, 3, 4], [2, 4, 6]);
  assert.equal(c3.n, 3);
  closeTo(c3.r, 1, 1e-12);
});

// ============================================================
// 12. correlations
// ============================================================

/** Ночь для корреляций: отбой 23:00, засыпание 23:00+latency, сон ровно 480 мин. */
function corrNight(date, screenMin, latencyMin, quality) {
  const bedClock = 23 * 60;
  const sleepClock = (bedClock + latencyMin) % 1440;
  const wakeClock = (sleepClock + 480) % 1440;
  return {
    date,
    ...buildManualTimes(date, bedClock, sleepClock, wakeClock),
    morning: { quality },
    evening: { screenMin },
  };
}

test('correlations: меньше 5 ночей или слабые данные → пустой массив', () => {
  // 4 ночи с сильной связью — недостаточно (нужно ≥ 5).
  const four = Array.from({ length: 4 }, (_, i) =>
    corrNight(addDays(REF, -(3 - i)), 30 + i * 30, 10, 5 - i));
  assert.deepEqual(correlations(four), []);

  // 6 ночей, но связь экран↔качество слабая (|r| ≈ 0.29 < 0.35); остальные пары без дисперсии.
  const screenWeak = [10, 20, 30, 40, 50, 60];
  const qualityWeak = [1, 5, 1, 5, 1, 5];
  const weak = screenWeak.map((s, i) => corrNight(addDays(REF, -(5 - i)), s, 10, qualityWeak[i]));
  const weakPairs = pearson(screenWeak, qualityWeak);
  assert.ok(Math.abs(weakPairs.r) < 0.35, `подготовка теста: |r| = ${Math.abs(weakPairs.r)}`);
  assert.deepEqual(correlations(weak), []);

  // 6 ночей без необязательных полей вообще — пустой массив, без исключений.
  const plain = Array.from({ length: 6 }, (_, i) =>
    manualNight(addDays(REF, -(5 - i)), 23 * 60, 23 * 60 + 10, 7 * 60));
  assert.deepEqual(correlations(plain), []);
  assert.deepEqual(correlations([]), []);
});

test('correlations: сильная отрицательная связь экран↔качество и сортировка по |r|', () => {
  const screen = [20, 40, 60, 80, 100, 120, 140];
  const latency = [10, 45, 20, 55, 25, 70, 40];
  const quality = [5, 5, 4, 4, 3, 2, 1];
  const nights = screen.map((s, i) => corrNight(addDays(REF, -(6 - i)), s, latency[i], quality[i]));

  const res = correlations(nights);

  // Ожидаем две связи: screen_quality (сильная, отрицательная) и screen_latency (положительная, заметно слабее).
  assert.equal(res.length, 2);
  assert.deepEqual(res.map(c => c.key), ['screen_quality', 'screen_latency']);

  const sq = res[0];
  assert.equal(sq.key, 'screen_quality');
  assert.equal(sq.x, 'Экран вечером');
  assert.equal(sq.y, 'Качество сна');
  assert.equal(sq.n, 7);
  assert.ok(sq.r < -0.9, `r должен быть сильно отрицательным, получено ${sq.r}`);
  closeTo(sq.r, pearson(screen, quality).r, 1e-12);
  // Текст сообщает о снижении/ухудшении качества при росте экрана.
  assert.match(sq.text, /ниже|сниж/i);
  assert.match(sq.text, /экран/i);
  assert.match(sq.text, /оценк/i);

  const sl = res[1];
  assert.equal(sl.key, 'screen_latency');
  assert.equal(sl.n, 7);
  assert.ok(sl.r > 0.35 && sl.r < 0.9, `r должен быть умеренно положительным, получено ${sl.r}`);
  assert.match(sl.text, /дольше засыпаешь/i);

  // Сортировка по убыванию |r|.
  for (let i = 1; i < res.length; i++) {
    assert.ok(Math.abs(res[i - 1].r) >= Math.abs(res[i].r), 'результаты должны быть отсортированы по |r| по убыванию');
  }
  // Все возвращённые связи проходят пороги: n ≥ 5 и |r| ≥ 0.35.
  for (const c of res) {
    assert.ok(c.n >= 5, `${c.key}: n=${c.n}`);
    assert.ok(Math.abs(c.r) >= 0.35, `${c.key}: |r|=${Math.abs(c.r)}`);
    assert.ok(typeof c.text === 'string' && c.text.length > 0);
  }
});

test('correlationStrength: пороги силы связи', () => {
  assert.equal(correlationStrength(0.9), 'сильная');
  assert.equal(correlationStrength(-0.7), 'сильная');
  assert.equal(correlationStrength(0.69), 'заметная');
  assert.equal(correlationStrength(-0.5), 'заметная');
  assert.equal(correlationStrength(0.49), 'умеренная');
  assert.equal(correlationStrength(0), 'умеренная');
});

// ============================================================
// 13. buildAdvice
// ============================================================

test('buildAdvice: без данных или с одной ночью → одна вводная карточка', () => {
  const empty = buildAdvice([], SETTINGS, REF);
  assert.equal(empty.length, 1);
  assert.equal(empty[0].title, 'Нужно чуть больше данных');
  assert.match(empty[0].text, /3–4 ночи/);

  const one = buildAdvice(
    [manualNight(REF, 45, 60, 540, { morning: { quality: 4 }, evening: { stress: 2, screenMin: 20 } })],
    SETTINGS,
    REF,
  );
  assert.equal(one.length, 1);
  assert.equal(one[0].title, 'Нужно чуть больше данных');
});

test('buildAdvice: проблемный набор — недосып, поздний отбой, плавающий подъём, экран; карточек ≤ 6', () => {
  const badBed = [175, 180, 185, 178, 182, 183, 177]; // около 03:00
  const badLat = [55, 65, 60, 70, 50, 65, 60];        // среднее ≈ 61 мин
  const badWake = [540, 660, 540, 660, 540, 660, 540]; // 09:00 / 11:00 → разброс ≈ ±60 мин

  const badNights = badBed.map((b, i) => {
    const date = addDays(REF, -(6 - i));
    return manualNight(date, b, (b + badLat[i]) % 1440, badWake[i], {
      morning: { quality: 2, mood: 2, energy: 2 },
      evening: { stress: 4.2, screenMin: 105, mood: 2, napMin: 30 },
    });
  });

  // Проверка входных условий теста (независимо от buildAdvice).
  const s7 = summarize(badNights, 7, 480, REF);
  assert.ok(s7.debtMin > 90, `долг сна должен быть > 90, получено ${s7.debtMin}`);
  assert.ok(s7.avgLatency > 45, `средняя латентность > 45, получено ${s7.avgLatency}`);
  assert.ok(s7.avgSleepMin < 440, `средний сон < 440, получено ${s7.avgSleepMin}`);
  assert.ok(s7.avgScreenMin >= 45);
  assert.ok(s7.avgStress >= 3.5);
  assert.ok(s7.avgQuality <= 2.6);
  assert.ok(s7.stdWakeMin > 40, `разброс подъёма > 40, получено ${s7.stdWakeMin}`);
  assert.ok(Math.abs(signedClockDiff(s7.avgBedClock, 45) - 135) < 20);

  const cards = buildAdvice(badNights, SETTINGS, REF);
  assert.ok(Array.isArray(cards));
  assert.ok(cards.length > 0 && cards.length <= 6, `карточек должно быть ≤ 6, получено ${cards.length}`);
  assert.equal(cards.length, 6);

  const titles = cards.map(c => c.title);
  assert.deepEqual(titles, [
    'Накопился недосып',
    'Отбой позже цели',
    'Подъём плавает',
    'Спишь меньше цели',
    'Долго засыпаешь',
    'Экран вечером',
  ]);

  const byTitle = Object.fromEntries(cards.map(c => [c.title, c.text]));

  // Недосып: упоминает долг и цель 8 ч.
  assert.match(byTitle['Накопился недосып'], /не хватило/i);
  assert.match(byTitle['Накопился недосып'], /8 ч/);

  // Отбой позже цели: средний отбой ~03:00, цель 00:45.
  assert.match(byTitle['Отбой позже цели'], /03:00/);
  assert.match(byTitle['Отбой позже цели'], /00:45/);
  assert.match(byTitle['Отбой позже цели'], /позже цели/);
  assert.match(byTitle['Отбой позже цели'], /неделю/);

  // Подъём плавает.
  assert.match(byTitle['Подъём плавает'], /Разброс подъёма/);

  // Экран вечером: среднее 105 мин = 1 ч 45 мин.
  assert.match(byTitle['Экран вечером'], /1 ч 45 мин/);
  assert.match(byTitle['Экран вечером'], /за 60 минут до отбоя/);

  // Каждая карточка имеет непустые заголовок и текст.
  for (const c of cards) {
    assert.ok(typeof c.title === 'string' && c.title.length > 0);
    assert.ok(typeof c.text === 'string' && c.text.length > 0);
  }
});

test('buildAdvice: высокий стресс и низкое качество дают свои карточки', () => {
  // Всё в цели (отбой 00:45, сон 485 мин, латентность 10 мин, подъём стабильный),
  // но стресс 4.5 и качество 2 — срабатывают только «стресс» и «качество».
  const nights = Array.from({ length: 7 }, (_, i) =>
    manualNight(addDays(REF, -(6 - i)), 45, 55, 540, {
      morning: { quality: 2, mood: 3, energy: 2 },
      evening: { stress: 4.5, screenMin: 10, mood: 2, napMin: 0 },
    }));

  const cards = buildAdvice(nights, SETTINGS, REF);
  const titles = cards.map(c => c.title);

  assert.ok(titles.includes('Вечер проходит напряжённо'), `ожидалась карточка про стресс: ${titles.join(', ')}`);
  assert.ok(titles.includes('Качество сна хромает'), `ожидалась карточка про качество: ${titles.join(', ')}`);
  assert.ok(!titles.includes('Накопился недосып'));
  assert.ok(!titles.includes('Экран вечером'));
  assert.deepEqual(titles, [
    'Отбой близко к цели',
    'Подъём стабильный',
    'Вечер проходит напряжённо',
    'Качество сна хромает',
  ]);

  const stress = cards.find(c => c.title === 'Вечер проходит напряжённо');
  assert.match(stress.text, /4,5 из 5/);
  const quality = cards.find(c => c.title === 'Качество сна хромает');
  assert.match(quality.text, /2,0 из 5/);
  assert.ok(cards.length <= 6);
});

test('buildAdvice: идеальный стабильный режим → позитивные карточки, без исключений', () => {
  const ideal = Array.from({ length: 7 }, (_, i) =>
    manualNight(addDays(REF, -(6 - i)), 45, 60, 540, {
      // отбой 00:45, засыпание 01:00, подъём 09:00 → сон ровно 480 мин, латентность 15 мин
      morning: { quality: 4.5, mood: 4, energy: 4 },
      evening: { stress: 2, screenMin: 15, mood: 4, napMin: 0 },
    }));

  let cards;
  assert.doesNotThrow(() => { cards = buildAdvice(ideal, SETTINGS, REF); });
  assert.ok(Array.isArray(cards) && cards.length >= 1 && cards.length <= 6);

  const titles = cards.map(c => c.title);
  assert.deepEqual(titles, ['Отбой близко к цели', 'Подъём стабильный']);
  for (const c of cards) {
    assert.ok(!/недосып|позже цели|плавает|меньше цели|Долго засыпаешь|Экран вечером|напряжённо|хромает/i.test(`${c.title} ${c.text}`),
      `не ожидалось проблемной карточки: ${c.title}`);
  }

  // Больше сна, чем в цели (сон 490 мин → избыток 70 мин за неделю) → карточка «Сна достаточно».
  const rested = Array.from({ length: 7 }, (_, i) =>
    manualNight(addDays(REF, -(6 - i)), 45, 50, 540, {
      morning: { quality: 4.5 },
      evening: { stress: 2, screenMin: 15 },
    }));
  const restedCards = buildAdvice(rested, SETTINGS, REF);
  assert.ok(restedCards.some(c => c.title === 'Сна достаточно'));
  assert.ok(restedCards.some(c => c.title === 'Отбой близко к цели'));
  assert.ok(restedCards.some(c => c.title === 'Подъём стабильный'));
  assert.ok(restedCards.length <= 6);
});

test('buildAdvice: данные только в окне 8–14 дней → используется 14-дневная сводка', () => {
  // Ночи с 10 по 7 день назад: в 7-дневное окно не попадают, в 14-дневное — попадают.
  const lateNights = Array.from({ length: 4 }, (_, i) =>
    manualNight(addDays(REF, -(10 - i)), 180, 240, 540, {
      morning: { quality: 3 },
      evening: { stress: 2, screenMin: 20 },
    }));

  const cards = buildAdvice(lateNights, SETTINGS, REF);
  assert.ok(cards.length >= 1 && cards.length <= 6);
  const bedtimeCard = cards.find(c => c.title === 'Отбой позже цели');
  assert.ok(bedtimeCard, `ожидалась карточка про поздний отбой: ${cards.map(c => c.title).join(', ')}`);
  assert.match(bedtimeCard.text, /две недели/);
});

test('buildAdvice + summarize: ночь с отбоем 00:30 из buildManualTimes обрабатывается корректно', () => {
  const n = manualNight(REF, 30, 45, 540, {
    morning: { quality: 4, mood: 4, energy: 4 },
    evening: { stress: 2, screenMin: 30, mood: 4, napMin: 0 },
  });

  // Времена собраны как 16 декабря 00:30 / 00:45 / 09:00 по локальному времени.
  assertLocal(n.bedAt, 2026, 12, 16, 0, 30);
  assertLocal(n.sleepAt, 2026, 12, 16, 0, 45);
  assertLocal(n.wakeAt, 2026, 12, 16, 9, 0);

  // Одна ночь в summarize.
  const s1 = summarize([n], 7, 480, REF);
  assert.equal(s1.count, 1);
  assert.equal(s1.rows[0].m.bedClock, 30);
  assert.equal(s1.rows[0].m.sleepClock, 45);
  assert.equal(s1.rows[0].m.wakeClock, 540);
  assert.equal(s1.rows[0].m.timeInBed, 510);
  assert.equal(s1.rows[0].m.sleepMin, 495);
  assert.equal(s1.rows[0].m.latency, 15);
  closeTo(s1.avgSleepMin, 495, 1e-9);
  closeTo(s1.debtMin, 480 - 495, 1e-9);
  closeTo(s1.avgBedClock, 30, 1e-6, 'средний отбой должен быть 00:30, а не ~12:30/23:xx');
  closeTo(s1.avgSleepClock, 45, 1e-6);
  assert.equal(s1.avgWakeClock, 540);
  assert.equal(s1.stdBedMin, null);
  assert.equal(s1.stdWakeMin, null);
  assert.equal(s1.consistency, null);
  assert.equal(s1.avgQuality, 4);

  // Три ночи с отбоем 00:30 → среднее остаётся около 00:30, согласованность высокая.
  const three = [0, 1, 2].map(i => manualNight(addDays(REF, -i), 30, 45, 540, {
    morning: { quality: 4 },
    evening: { stress: 2, screenMin: 30 },
  }));
  const s3 = summarize(three, 7, 480, REF);
  assert.equal(s3.count, 3);
  closeTo(s3.avgBedClock, 30, 1e-6);
  // Одинаковые часовые метки дают std ~0 (микроскопическая погрешность float ~3e-6 мин).
  assert.ok(s3.stdBedMin >= 0 && s3.stdBedMin < 1e-4, `stdBedMin ≈ 0, получено ${s3.stdBedMin}`);
  assert.ok(s3.stdWakeMin >= 0 && s3.stdWakeMin < 1e-4, `stdWakeMin ≈ 0, получено ${s3.stdWakeMin}`);
  assert.equal(s3.consistency, 100);
  closeTo(s3.debtMin, 3 * (480 - 495), 1e-9);

  // И buildAdvice на этой ночи не падает (одна ночь → вводная карточка).
  const cards = buildAdvice([n], SETTINGS, REF);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, 'Нужно чуть больше данных');

  // И на трёх таких ночах buildAdvice тоже не падает.
  const cards3 = buildAdvice(three, SETTINGS, REF);
  assert.ok(Array.isArray(cards3) && cards3.length >= 1 && cards3.length <= 6);
});

// ============================================================
// Константы
// ============================================================

test('константы MIN и DAY', () => {
  assert.equal(MIN, 60000);
  assert.equal(DAY, 86400000);
});
