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
  morningRecovery, eveningEnergyDay, nightPhoneLevel,
  summarize, pearson, spearman, corrPValue, correlations, correlationStrength,
  earlyComparisons,
  CORR_MIN_N, CORR_MIN_R, CORR_MAX_P, CORR_PRELIMINARY_N,
  BASELINE_NIGHTS, STEP_MIN, GOOD_STREAK, BAD_STREAK, LATENCY_GOOD,
  SE_GOOD_WASO, SE_GOOD_NO_WASO, MIN_WINDOW, MAX_WINDOW,
  computeStepPlan,
  buildAdvice,
  FOCUS_PRESETS, focusPreset, daysBetween, computeFocusResult,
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

/** Ночь с отбоем 23:00, засыпанием 23:30 и сырым сном ровно sleepMin минут. */
function nightWithSleep(date, sleepMin, extra = {}) {
  const sleepClock = 23 * 60 + 30;
  const wakeClock = (sleepClock + sleepMin) % 1440;
  return manualNight(date, 23 * 60, sleepClock, wakeClock, extra);
}

/** Ночь из точных длительностей (минуты могут быть дробными): отбой в 00:00 дня date. */
function syntheticNight(date, bedClock, latencyMin, rawSleepMin, extra = {}) {
  const base = parseLocalDate(date);
  const bed = new Date(base.getTime() + bedClock * MIN);
  const sleep = new Date(bed.getTime() + latencyMin * MIN);
  const wake = new Date(sleep.getTime() + rawSleepMin * MIN);
  return { date, bedAt: bed.toISOString(), sleepAt: sleep.toISOString(), wakeAt: wake.toISOString(), ...extra };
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
  assert.equal(validateTimes(t), 'Засыпание не может быть раньше, чем ты лёг');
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
    'avgRecovery', 'avgEnergyDay', 'avgPhoneNights',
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

test('spearman: монотонная связь ±1, средние ранги при связях, null при малой выборке/без вариации', () => {
  const pos = spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]);
  assert.equal(pos.n, 5);
  closeTo(pos.r, 1, 1e-12);

  const neg = spearman([1, 2, 3, 4, 5], [50, 40, 30, 20, 10]);
  assert.equal(neg.n, 5);
  closeTo(neg.r, -1, 1e-12);

  // Нелинейная, но строго монотонная связь.
  closeTo(spearman([1, 2, 3, 4, 5], [1, 4, 9, 16, 25]).r, 1, 1e-12);
  closeTo(spearman([1, 2, 3, 4, 5], [-1, -8, -27, -64, -125]).r, -1, 1e-12);

  // Средние ранги при связях: x = [1, 2, 2, 3] → ранги [1, 2.5, 2.5, 4], y = [1, 2, 3, 4].
  const tied = spearman([1, 2, 2, 3], [1, 2, 3, 4]);
  assert.equal(tied.n, 4);
  closeTo(tied.r, Math.sqrt(0.9), 1e-12);

  // Одинаковые связки в обеих переменных → ранговая корреляция 1.
  closeTo(spearman([1, 2, 2, 3, 4, 4], [10, 20, 20, 30, 40, 40]).r, 1, 1e-12);

  // Нет вариации или мало данных → null.
  assert.equal(spearman([1, 2], [2, 4]), null);
  assert.equal(spearman([1, 1, 1], [1, 2, 3]), null);
  assert.equal(spearman([1, 2, 3], [5, 5, 5]), null);
  assert.equal(spearman([], []), null);

  // Пары с null/undefined/NaN отбрасываются, n считается по валидным.
  const sparse = spearman([1, null, 3, 4, 5], [2, 4, NaN, 8, 10]);
  assert.equal(sparse.n, 3);
  closeTo(sparse.r, 1, 1e-12);
  assert.equal(spearman([1, 2, null, 3], [2, 4, 6, null]), null);
});

test('corrPValue: двусторонние p-значения через неполную бета-функцию', () => {
  closeTo(corrPValue(0.7646, 10), 0.01, 0.002, 'n=10, r=0.7646');
  closeTo(corrPValue(0.5614, 20), 0.01, 0.002, 'n=20, r=0.5614');
  closeTo(corrPValue(-0.7646, 10), 0.01, 0.002, 'симметрия по знаку');
  closeTo(corrPValue(-0.5614, 20), 0.01, 0.002);

  const p06 = corrPValue(0.6, 10);
  assert.ok(p06 > 0.06 && p06 < 0.07, `r=0.6, n=10 → p ≈ 0.0667, получено ${p06}`);
  assert.ok(p06 > CORR_MAX_P);

  const p035 = corrPValue(0.35, 5);
  assert.ok(p035 > 0.5, `r=0.35, n=5 → p > 0.5, получено ${p035}`);

  assert.equal(corrPValue(1, 10), 0);
  assert.equal(corrPValue(-1, 10), 0);
  assert.equal(corrPValue(0, 10), 1);
  assert.equal(corrPValue(0.5, 2), 1);
  assert.equal(corrPValue(0.5, 1), 1);
  assert.equal(corrPValue(0.5, 0), 1);
  assert.equal(corrPValue(2, 10), 1, '|r| > 1 — некорректное значение → 1');
  assert.equal(corrPValue(1, 2), 1, 'n < 3 → 1 даже при |r| = 1');
});

test('correlations: пороги n ≥ 10, |r| ≥ 0.6, p < 0.01 — малые и слабые выборки отбрасываются', () => {
  // Константы порогов.
  assert.equal(CORR_MIN_N, 10);
  assert.equal(CORR_MIN_R, 0.6);
  assert.equal(CORR_MAX_P, 0.01);
  assert.equal(CORR_PRELIMINARY_N, 14);

  // 4 ночи с сильной связью — недостаточно.
  const four = Array.from({ length: 4 }, (_, i) =>
    corrNight(addDays(REF, -(3 - i)), 30 + i * 30, 10, 5 - i));
  assert.deepEqual(correlations(four), []);

  // 9 ночей с сильной связью — всё ещё меньше 10.
  const screen9 = [0, 10, 20, 30, 40, 50, 60, 70, 80];
  const quality9 = [5, 5, 5, 4, 4, 4, 3, 3, 3];
  const nine = screen9.map((s, i) => corrNight(addDays(REF, -(8 - i)), s, 10, quality9[i]));
  assert.deepEqual(correlations(nine), []);

  // 10 ночей, r ≈ 0.6: |r| проходит порог 0.6, но p ≈ 0.067 > 0.01 → связь не выводится.
  const xs = Array.from({ length: 10 }, (_, i) => i * 10);
  const xc = xs.map(x => x - 45);
  const z = xc.map(v => v * v - 825);
  const b = Math.sqrt((0.64 * 8250) / (0.36 * 5280000));
  const ys = xc.map((v, i) => 100 + v + b * z[i]);
  closeTo(pearson(xs, ys).r, 0.6, 1e-9, 'подготовка: r должен быть ровно 0.6');
  const nights06 = xs.map((x, i) => {
    const date = addDays(REF, -(9 - i));
    const bed = new Date(parseLocalDate(date).getTime() - 60 * MIN); // 23:00 предыдущего дня
    const sleep = new Date(bed.getTime() + ys[i] * MIN);
    const wake = new Date(sleep.getTime() + 480 * MIN);
    return {
      date,
      bedAt: bed.toISOString(),
      sleepAt: sleep.toISOString(),
      wakeAt: wake.toISOString(),
      evening: { screenMin: x },
    };
  });
  assert.deepEqual(correlations(nights06), []);

  // Нет необязательных полей вообще — пустой массив, без исключений.
  const plain = Array.from({ length: 12 }, (_, i) =>
    manualNight(addDays(REF, -(11 - i)), 23 * 60, 23 * 60 + 10, 7 * 60));
  assert.deepEqual(correlations(plain), []);
  assert.deepEqual(correlations([]), []);
});

test('correlations: сильная связь на 14 ночах, группы с count ≥ 3, preliminary=false', () => {
  const screen = Array.from({ length: 14 }, (_, i) => i * 10);
  const quality = [5, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1];
  const nights = screen.map((s, i) => corrNight(addDays(REF, -(13 - i)), s, 10, quality[i]));

  const res = correlations(nights);
  assert.equal(res.length, 1);
  const sq = res[0];
  assert.equal(sq.key, 'screen_recovery');
  assert.equal(sq.x, 'Экран перед сном');
  assert.equal(sq.y, 'Восстановление');
  assert.equal(sq.n, 14);
  assert.ok(sq.r < -0.9, `ожидалась сильная отрицательная связь, получено r=${sq.r}`);
  closeTo(sq.r, spearman(screen, quality).r, 1e-12);
  assert.ok(sq.p < 0.01, `p=${sq.p}`);
  assert.equal(sq.strength, 'сильная');
  assert.equal(sq.preliminary, false);
  assert.equal(sq.text, 'Чем больше экран перед сном, тем ниже восстановление.');

  assert.ok(Array.isArray(sq.groups) && sq.groups.length === 2);
  const ga = sq.groups.find(g => g.label === 'Экран до 30 мин');
  const gb = sq.groups.find(g => g.label === 'Экран от 1 часа');
  assert.ok(ga && gb);
  assert.equal(ga.count, 4);
  assert.equal(gb.count, 8);
  closeTo(ga.avg, (5 + 5 + 5 + 4) / 4, 1e-12);
  assert.equal(ga.avgText, '4,8 из 5');
  closeTo(gb.avg, (3 + 3 + 3 + 2 + 2 + 2 + 1 + 1) / 8, 1e-12);
  assert.equal(gb.avgText, '2,1 из 5');
});

test('correlations: 10–13 ночей → preliminary=true', () => {
  const screen = Array.from({ length: 12 }, (_, i) => i * 10);
  const quality = [5, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2];
  const nights = screen.map((s, i) => corrNight(addDays(REF, -(11 - i)), s, 10, quality[i]));

  const res = correlations(nights);
  assert.equal(res.length, 1);
  const sq = res[0];
  assert.equal(sq.key, 'screen_recovery');
  assert.equal(sq.n, 12);
  assert.ok(sq.p < CORR_MAX_P);
  assert.ok(Math.abs(sq.r) >= CORR_MIN_R);
  assert.equal(sq.preliminary, true);
  assert.ok(Array.isArray(sq.groups) && sq.groups.length === 2);
  for (const g of sq.groups) assert.ok(g.count >= 3);
});

test('correlations: группы меньше 3 ночей отбрасываются; groups=null', () => {
  const screen = [10, 20, 40, 50, 60, 70, 80, 90, 100, 110];
  const sleeps = [535, 530, 520, 515, 510, 505, 500, 495, 490, 485];
  const nights = screen.map((s, i) => {
    const date = addDays(REF, -(9 - i));
    const bed = 23 * 60;
    const sleepClock = 23 * 60 + 10;
    const wakeClock = (sleepClock + sleeps[i]) % 1440;
    return manualNight(date, bed, sleepClock, wakeClock, { evening: { screenMin: s } });
  });

  const res = correlations(nights);
  assert.equal(res.length, 1);
  const ss = res[0];
  assert.equal(ss.key, 'screen_sleep');
  assert.equal(ss.x, 'Экран перед сном');
  assert.equal(ss.y, 'Длительность сна');
  assert.equal(ss.n, 10);
  assert.ok(ss.r < -0.99, `r=${ss.r}`);
  assert.equal(ss.preliminary, true);
  assert.equal(ss.groups, null, 'в группе «Экран до 30 мин» всего 2 ночи (< 3) → groups = null');
  assert.equal(ss.text, 'Чем больше экран перед сном, тем короче сон.');
});

test('correlations: группы по отбою зависят от settings, по умолчанию цель 00:45', () => {
  const bedRels = [300, 315, 330, 345, 360, 465, 480, 495, 510, 525];
  const sleeps = [560, 552, 544, 536, 528, 520, 512, 504, 496, 488];
  const nights = bedRels.map((rel, i) => {
    const date = addDays(REF, -(9 - i));
    const bedClock = (rel + 1080) % 1440;
    const sleepClock = (bedClock + 10) % 1440;
    const wakeClock = (sleepClock + sleeps[i]) % 1440;
    return manualNight(date, bedClock, sleepClock, wakeClock);
  });

  // Без settings используются значения по умолчанию: цель отбоя 00:45 (targetBedRel = 405).
  const res = correlations(nights);
  assert.equal(res.length, 1);
  const bs = res[0];
  assert.equal(bs.key, 'bed_sleep');
  assert.equal(bs.x, 'Время отбоя');
  assert.equal(bs.y, 'Длительность сна');
  assert.equal(bs.n, 10);
  assert.ok(bs.r < -0.9, `r=${bs.r}`);
  assert.ok(bs.p < CORR_MAX_P);
  assert.ok(Array.isArray(bs.groups) && bs.groups.length === 2);
  const early = bs.groups.find(g => g.label === 'Лёг до ступени');
  const late = bs.groups.find(g => g.label === 'Лёг на час позже ступени');
  assert.equal(early.count, 5);
  assert.equal(late.count, 5);
  closeTo(early.avg, 544, 1e-12);
  closeTo(late.avg, 504, 1e-12);
  assert.equal(early.avgText, '9 ч 4 мин');
  assert.equal(late.avgText, '8 ч 24 мин');

  // Другая цель отбоя (10:00 → цель 01:45, targetBedRel = 465): группа B получает 1 ночь → groups = null.
  const res2 = correlations(nights, { ...SETTINGS, targetWake: '10:00' });
  assert.equal(res2.length, 1);
  assert.equal(res2[0].groups, null);
});

test('correlations: сортировка по |r| убыв. и структура элемента', () => {
  // Две сильные связи: экран ↔ качество (ordinal, spearman) и экран ↔ длительность сна (pearson).
  // 14 ночей; экран растёт, качество падает, сон сокращается.
  const screen = Array.from({ length: 14 }, (_, i) => i * 10);
  const quality = [5, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1];
  const nights = screen.map((s, i) => {
    const date = addDays(REF, -(13 - i));
    const bed = 23 * 60;
    const sleepClock = 23 * 60 + 10;
    const sleepMin = 560 - i * 4;
    const wakeClock = (sleepClock + sleepMin) % 1440;
    return manualNight(date, bed, sleepClock, wakeClock, {
      morning: { quality: quality[i] },
      evening: { screenMin: s },
    });
  });

  const res = correlations(nights);
  const keys = res.map(c => c.key);
  assert.ok(keys.includes('screen_sleep') && keys.includes('screen_recovery'), keys.join(', '));
  assert.equal(res.length, 3);
  for (const c of res) {
    assert.equal(typeof c.key, 'string');
    assert.equal(typeof c.x, 'string');
    assert.equal(typeof c.y, 'string');
    assert.equal(typeof c.r, 'number');
    assert.equal(typeof c.n, 'number');
    assert.equal(typeof c.p, 'number');
    assert.equal(typeof c.text, 'string');
    assert.ok(c.strength === 'сильная' || c.strength === 'заметная' || c.strength === 'умеренная');
    assert.equal(c.preliminary, c.n < CORR_PRELIMINARY_N);
    assert.ok(c.groups === null || Array.isArray(c.groups));
    assert.ok(c.n >= CORR_MIN_N && Math.abs(c.r) >= CORR_MIN_R && c.p < CORR_MAX_P);
  }
  for (let i = 1; i < res.length; i++) {
    assert.ok(Math.abs(res[i - 1].r) >= Math.abs(res[i].r), 'сортировка по |r| убыв.');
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

test('buildAdvice: baseline (0–4 ночи) → одна карточка «Сбор базы»', () => {
  const empty = buildAdvice([], SETTINGS, REF);
  assert.equal(empty.length, 1);
  assert.equal(empty[0].title, 'Сбор базы: 0 из 5 ночей');
  assert.match(empty[0].text, /Первые 5 ночей просто записывай сон без требований/);
  assert.match(empty[0].text, /сдвигаться на 15 минут раньше после 3 хороших ночей подряд/);
  assert.match(empty[0].text, /засыпание ≤30 мин и эффективность ≥85–90%/);
  assert.match(empty[0].text, /отбой 00:45, подъём 09:00/);

  const one = buildAdvice(
    [manualNight(REF, 45, 60, 540, { morning: { quality: 4 }, evening: { stress: 2, screenMin: 20 } })],
    SETTINGS,
    REF,
  );
  assert.equal(one.length, 1);
  assert.equal(one[0].title, 'Сбор базы: 1 из 5 ночей');
  assert.match(one[0].text, /отбой 00:45, подъём 09:00/);

  // 3 ночи с коротким сном → ориентир отбоя сдвигается по базе (сон 360 → окно 390 → отбой 02:30).
  const three = [0, 1, 2].map(i =>
    manualNight(addDays(REF, -i), 150, 180, 540, { morning: { quality: 3 }, evening: { stress: 2, screenMin: 20 } }));
  const cards3 = buildAdvice(three, SETTINGS, REF);
  assert.equal(cards3.length, 1);
  assert.equal(cards3[0].title, 'Сбор базы: 3 из 5 ночей');
  assert.match(cards3[0].text, /отбой 02:30, подъём 09:00/);

  // 4 ночи — всё ещё сбор базы.
  const four = [0, 1, 2, 3].map(i =>
    manualNight(addDays(REF, -(3 - i)), 45, 60, 540, { morning: { quality: 4 }, evening: { stress: 2, screenMin: 20 } }));
  const cards4 = buildAdvice(four, SETTINGS, REF);
  assert.equal(cards4.length, 1);
  assert.equal(cards4[0].title, 'Сбор базы: 4 из 5 ночей');
});

test('buildAdvice: stepwise:false → «Нужно чуть больше данных» без ступеней', () => {
  const off = { ...SETTINGS, stepwise: false };
  const empty = buildAdvice([], off, REF);
  assert.equal(empty.length, 1);
  assert.equal(empty[0].title, 'Нужно чуть больше данных');
  assert.match(empty[0].text, /3–4 ночи/);

  const one = buildAdvice([manualNight(REF, 45, 60, 540)], off, REF);
  assert.equal(one.length, 1);
  assert.equal(one[0].title, 'Нужно чуть больше данных');
});

test('buildAdvice: проблемный набор — shortfall, подъём плавает, засыпание, экран, стресс; лимит 6 карточек, без старых заголовков', () => {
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
  assert.ok(s7.shortfallMin > 60, `shortfallMin должен быть > 60, получено ${s7.shortfallMin}`);
  assert.ok(s7.avgLatency > 45, `средняя латентность > 45, получено ${s7.avgLatency}`);
  assert.ok(s7.avgSleepMin < 440, `средний сон < 440, получено ${s7.avgSleepMin}`);
  assert.ok(s7.avgScreenMin >= 45);
  assert.ok(s7.avgStress >= 3.5);
  assert.ok(s7.avgQuality <= 2.6);
  assert.ok(s7.stdWakeMin > 40, `разброс подъёма > 40, получено ${s7.stdWakeMin}`);

  const plan = computeStepPlan(badNights, SETTINGS, REF);
  assert.equal(plan.enabled, true);
  assert.equal(plan.phase, 'stepping');
  assert.equal(plan.bedClock, 180, 'отбой текущей ступени 03:00');
  assert.equal(plan.totalSteps, 9);

  const cards = buildAdvice(badNights, SETTINGS, REF);
  assert.ok(Array.isArray(cards));
  assert.ok(cards.length > 0 && cards.length <= 6, `карточек должно быть ≤ 6, получено ${cards.length}`);
  assert.equal(cards.length, 6, '7 условий срабатывают, но лимит — 6 карточек');

  const titles = cards.map(c => c.title);
  assert.deepEqual(titles, [
    'Сон за неделю ниже ориентира',
    'Отбой близко к ступени',
    'Подъём плавает',
    'Засыпание дольше 30 минут',
    'Экран перед сном',
    'Стресс за день: 4,2 из 5',
  ]);

  // Старых заголовков быть не должно.
  const oldTitles = [
    'Накопился недосып', 'Сна достаточно', 'Отбой позже цели', 'Отбой раньше цели',
    'Отбой близко к цели', 'Спишь меньше цели', 'Долго засыпаешь',
    'Много времени в постели без сна', 'Экран вечером', 'Вечер проходит напряжённо',
    'Качество сна хромает',
  ];
  for (const old of oldTitles) assert.ok(!titles.includes(old), `старый заголовок «${old}» не должен появляться`);
  assert.ok(!titles.some(t => /Отбой (позже|раньше|близко к) цели/.test(t)));

  const byTitle = Object.fromEntries(cards.map(c => [c.title, c.text]));

  // Shortfall: упоминает недобор, ориентир 8 ч, текущие ступени.
  assert.match(byTitle['Сон за неделю ниже ориентира'], /За 7 дней по 7 ночей не хватило 15 ч 5 мин до ориентира 8 ч/);
  assert.match(byTitle['Сон за неделю ниже ориентира'], /сейчас отбой 03:00, подъём 09:00/);

  // Отбой близко к ступени (средний отбой ~03:00, ступень 03:00).
  assert.match(byTitle['Отбой близко к ступени'], /Средний отбой — 03:00 при ступени 03:00/);
  assert.match(byTitle['Отбой близко к ступени'], /Ритм совпадает с планом — закрепляй/);

  // Подъём плавает: ±60 мин и цель подъёма 09:00.
  assert.match(byTitle['Подъём плавает'], /±60 мин/);
  assert.match(byTitle['Подъём плавает'], /09:00/);
  assert.match(byTitle['Подъём плавает'], /7 дней/);

  // Засыпание дольше 30 минут.
  assert.match(byTitle['Засыпание дольше 30 минут'], /в среднем 61 мин \(7 дней\)/);
  assert.match(byTitle['Засыпание дольше 30 минут'], /Правило 20 минут/);

  // Экран перед сном: среднее 105 мин = 1 ч 45 мин; надёжных связей на 7 ночах нет → без фразы о связи.
  assert.match(byTitle['Экран перед сном'], /1 ч 45 мин/);
  assert.match(byTitle['Экран перед сном'], /за 60 минут до отбоя/);
  assert.ok(!byTitle['Экран перед сном'].includes('По твоим записям это уже связано'));

  // Каждая карточка имеет непустые заголовок и текст.
  for (const c of cards) {
    assert.ok(typeof c.title === 'string' && c.title.length > 0);
    assert.ok(typeof c.text === 'string' && c.text.length > 0);
  }
});

test('buildAdvice: «Отбой позже ступени» на данных с отбоем 03:00 (латентность 0, TST 360)', () => {
  // 7 ночей: отбой 03:00, засыпание 03:00 (латентность 0), подъём 09:00 → сон ровно 360 мин.
  // База: TST 360 → окно 390 → стартовый отбой 02:30; 2 ночи после базы хорошие, но до шага ещё 1 ночь.
  const nights = Array.from({ length: 7 }, (_, i) =>
    manualNight(addDays(REF, -(6 - i)), 180, 180, 540, {
      morning: { quality: 4, mood: 4, energy: 4 },
      evening: { stress: 2, screenMin: 10, mood: 4, napMin: 0 },
    }));

  const plan = computeStepPlan(nights, SETTINGS, REF);
  assert.equal(plan.phase, 'stepping');
  assert.equal(plan.bedClock, 150, '02:30');
  assert.equal(plan.stepIndex, 0);
  assert.equal(plan.totalSteps, 7);
  assert.equal(plan.nightsGoodStreak, 2);
  assert.equal(plan.nightsToNext, 1);
  assert.equal(plan.lastNightGood, true);

  const cards = buildAdvice(nights, SETTINGS, REF);
  const card = cards.find(c => c.title === 'Отбой позже ступени');
  assert.ok(card, `ожидалась карточка «Отбой позже ступени»: ${cards.map(c => c.title).join(', ')}`);
  assert.equal(
    card.text,
    'Средний отбой за 7 дней — 03:00, это на 30 мин позже текущей ступени (02:30). '
    + 'Следующая ступень откроется после 1 хорошей ночи подряд. '
    + 'Финальная цель — отбой 00:45.',
  );
  assert.ok(!cards.some(c => c.title === 'Отбой позже цели'));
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

  assert.ok(titles.includes('Стресс за день: 4,5 из 5'), `ожидалась карточка про стресс: ${titles.join(', ')}`);
  assert.ok(titles.includes('Восстановление: 2,0 из 5'), `ожидалась карточка про восстановление: ${titles.join(', ')}`);
  assert.ok(!titles.some(t => t.startsWith('Оценка качества сна')), 'старого заголовка про качество быть не должно');
  assert.ok(!titles.includes('Накопился недосып'));
  assert.ok(!titles.includes('Экран вечером'));
  assert.deepEqual(titles, [
    'Отбой близко к ступени',
    'Подъём стабильный',
    'Стресс за день: 4,5 из 5',
    'Восстановление: 2,0 из 5',
  ]);

  const stress = cards.find(c => c.title === 'Стресс за день: 4,5 из 5');
  assert.match(stress.text, /Добавь 10 минут «выключения» до отбоя/);
  assert.match(stress.text, /вдох 4 с — выдох 6 с/);
  const recovery = cards.find(c => c.title === 'Восстановление: 2,0 из 5');
  assert.match(recovery.text, /Средняя за 7 дней/);
  assert.match(recovery.text, /Начни с одного изменения за раз/);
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
  assert.deepEqual(titles, ['Отбой близко к ступени', 'Подъём стабильный']);
  assert.match(cards[0].text, /Средний отбой — 00:45 при ступени 00:45\. Ритм совпадает с планом — закрепляй\./);
  assert.match(cards[1].text, /Подъём держится в пределах ±5 мин \(7 дней\) — это уже работает на тебя\./);
  for (const c of cards) {
    assert.ok(!/недосып|позже (цели|ступени)|раньше (цели|ступени)|близко к цели|плавает|меньше цели|Долго засыпаешь|Экран (вечером|перед сном)|напряжённо|хромает|ниже ориентира|больше ориентира|Оценка качества|Стресс за день/i.test(`${c.title} ${c.text}`),
      `не ожидалось проблемной карточки: ${c.title}`);
  }

  // Больше сна, чем в ориентире: сон 520 мин (8 ч 40 мин) — на 40 мин больше 8 ч.
  const rested = Array.from({ length: 7 }, (_, i) =>
    manualNight(addDays(REF, -(6 - i)), 15, 20, 540, {
      morning: { quality: 4.5 },
      evening: { stress: 2, screenMin: 15 },
    }));
  const restedCards = buildAdvice(rested, SETTINGS, REF);
  const restedTitles = restedCards.map(c => c.title);
  assert.ok(restedTitles.includes('Сон больше ориентира'), restedTitles.join(', '));
  assert.ok(restedTitles.includes('Отбой раньше ступени'), restedTitles.join(', '));
  assert.ok(restedTitles.includes('Подъём стабильный'), restedTitles.join(', '));
  const more = restedCards.find(c => c.title === 'Сон больше ориентира');
  assert.match(more.text, /В среднем 8 ч 40 мин — на 40 мин больше ориентира 8 ч\./);
  assert.match(more.text, /Если восстановление низкое, дело не в количестве\./);
  const early = restedCards.find(c => c.title === 'Отбой раньше ступени');
  assert.match(early.text, /Средний отбой — 00:15, на 30 мин раньше ступени \(00:45\)\./);
  assert.match(early.text, /не сдвигай подъём сильно позже на выходных/);
  assert.ok(restedCards.length <= 6);
});

test('buildAdvice: данные только в окне 8–14 дней → используется 14-дневная сводка', () => {
  // 5 ночей всего (чтобы выйти из сбора базы): одна 20 дней назад и четыре с 10 по 7 день назад.
  // В 7-дневное окно не попадает ни одна, в 14-дневное — четыре.
  const nights = [
    manualNight(addDays(REF, -20), 180, 180, 540),
    ...[7, 8, 9, 10].map(d => manualNight(addDays(REF, -d), 180, 180, 540)),
  ];

  const plan = computeStepPlan(nights, SETTINGS, REF);
  assert.equal(plan.phase, 'stepping');
  assert.equal(plan.bedClock, 150, '02:30');
  assert.equal(plan.nightsToNext, 3);

  const cards = buildAdvice(nights, SETTINGS, REF);
  assert.ok(cards.length >= 1 && cards.length <= 6);
  const bedtimeCard = cards.find(c => c.title === 'Отбой позже ступени');
  assert.ok(bedtimeCard, `ожидалась карточка про поздний отбой: ${cards.map(c => c.title).join(', ')}`);
  assert.match(bedtimeCard.text, /за две недели/);
  assert.match(bedtimeCard.text, /03:00/);
  assert.match(bedtimeCard.text, /позже текущей ступени \(02:30\)/);
  assert.match(bedtimeCard.text, /Следующая ступень откроется после 3 хороших ночей подряд\./);
  assert.match(bedtimeCard.text, /Финальная цель — отбой 00:45\./);
});

test('buildAdvice: stepwise:false → карточки про цель, без ступеней и финальной цели', () => {
  const nights = Array.from({ length: 5 }, (_, i) =>
    manualNight(addDays(REF, -(4 - i)), 180, 180, 540));
  const off = { ...SETTINGS, stepwise: false };

  const plan = computeStepPlan(nights, off, REF);
  assert.equal(plan.enabled, false);
  assert.equal(plan.phase, 'off');

  const cards = buildAdvice(nights, off, REF);
  const titles = cards.map(c => c.title);
  assert.ok(titles.includes('Отбой позже цели'), titles.join(', '));
  const card = cards.find(c => c.title === 'Отбой позже цели');
  assert.match(card.text, /Средний отбой за 7 дней — 03:00, это на 2 ч 15 мин позже текущей цели \(00:45\)\.$/);
  assert.ok(!/ступен/i.test(card.text));
  assert.ok(!titles.includes('Отбой позже ступени'));
});

test('buildAdvice: «Экран перед сном» добавляет фразу о надёжной связи из correlations', () => {
  const screen = Array.from({ length: 14 }, (_, i) => i * 10);
  const quality = [5, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1];
  const nights = screen.map((s, i) => corrNight(addDays(REF, -(13 - i)), s, 10, quality[i]));

  const corrs = correlations(nights, SETTINGS);
  assert.ok(corrs.some(c => c.key === 'screen_recovery' && !c.preliminary));

  const cards = buildAdvice(nights, SETTINGS, REF);
  const screenCard = cards.find(c => c.title === 'Экран перед сном');
  assert.ok(screenCard, `ожидалась карточка про экран: ${cards.map(c => c.title).join(', ')}`);
  assert.match(screenCard.text, /В среднем 1 ч 40 мин за экраном в последние два часа перед сном\./);
  assert.match(screenCard.text, /По твоим записям это уже связано с восстановлением — проверь экспериментом\./);
  assert.match(screenCard.text, /Эксперимент на неделю: за 60 минут до отбоя телефон — на зарядку в другую комнату\./);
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

  // И buildAdvice на этой ночи не падает (одна ночь → карточка сбора базы).
  const cards = buildAdvice([n], SETTINGS, REF);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, 'Сбор базы: 1 из 5 ночей');

  // На трёх таких ночах — всё ещё сбор базы (3 из 5).
  const cards3 = buildAdvice(three, SETTINGS, REF);
  assert.equal(cards3.length, 1);
  assert.equal(cards3[0].title, 'Сбор базы: 3 из 5 ночей');
  assert.match(cards3[0].text, /отбой 00:45, подъём 09:00/);
});

// ============================================================
// 14. Честные метрики: WASO и shortfallMin
// ============================================================

test('nightMetrics: WASO вычитается из TST и эффективности; hasWaso различает ответ 0 и отсутствие ответа', () => {
  const base = {
    bedAt: local(2026, 12, 16, 1, 0).toISOString(),
    sleepAt: local(2026, 12, 16, 1, 30).toISOString(),
    wakeAt: local(2026, 12, 16, 9, 0).toISOString(),
  };
  const plain = nightMetrics(base);
  assert.equal(plain.timeInBed, 480);
  assert.equal(plain.latency, 30);
  assert.equal(plain.rawSleepMin, 450);
  assert.equal(plain.sleepMin, 450);
  assert.equal(plain.wasoMin, 0);
  assert.equal(plain.hasWaso, false);
  assert.equal(plain.efficiency, 93.75);

  for (const morning of [{}, { wasoMin: null }, { wasoMin: '' }]) {
    const m = nightMetrics({ ...base, morning });
    assert.equal(m.hasWaso, false, JSON.stringify(morning));
    assert.equal(m.wasoMin, 0);
    assert.equal(m.rawSleepMin, 450);
    assert.equal(m.sleepMin, 450);
    assert.equal(m.efficiency, 93.75);
  }
  assert.equal(nightMetrics({ ...base, morning: undefined }).hasWaso, false);
  assert.equal(nightMetrics({ ...base, morning: null }).hasWaso, false);

  // Ответ 0 — это уже ответ: hasWaso=true, метрики не меняются.
  const zero = nightMetrics({ ...base, morning: { wasoMin: 0 } });
  assert.equal(zero.hasWaso, true);
  assert.equal(zero.wasoMin, 0);
  assert.equal(zero.sleepMin, 450);
  assert.equal(zero.efficiency, 93.75);

  // WASO=30: TST = 450 − 30 = 420, эффективность = 420 / 480 = 87.5%.
  const waso30 = nightMetrics({ ...base, morning: { wasoMin: 30 } });
  assert.equal(waso30.hasWaso, true);
  assert.equal(waso30.wasoMin, 30);
  assert.equal(waso30.rawSleepMin, 450);
  assert.equal(waso30.sleepMin, 420);
  closeTo(waso30.efficiency, 87.5, 1e-12);
  assert.equal(waso30.latency, 30);
  assert.equal(waso30.timeInBed, 480);

  // Числовая строка принимается; некорректные значения → wasoMin = 0, но hasWaso=true (ответ был).
  const str = nightMetrics({ ...base, morning: { wasoMin: '45' } });
  assert.equal(str.hasWaso, true);
  assert.equal(str.wasoMin, 45);
  assert.equal(str.sleepMin, 405);
  closeTo(str.efficiency, (405 / 480) * 100, 1e-12);

  for (const bad of [-10, 'abc', NaN, Infinity]) {
    const m = nightMetrics({ ...base, morning: { wasoMin: bad } });
    assert.equal(m.hasWaso, true, `wasoMin=${bad}`);
    assert.equal(m.wasoMin, 0, `wasoMin=${bad}`);
    assert.equal(m.sleepMin, 450, `wasoMin=${bad}`);
  }

  // WASO больше сырого сна → TST и эффективность не уходят ниже нуля.
  const huge = nightMetrics({ ...base, morning: { wasoMin: 500 } });
  assert.equal(huge.rawSleepMin, 450);
  assert.equal(huge.wasoMin, 500);
  assert.equal(huge.sleepMin, 0);
  assert.equal(huge.efficiency, 0);
  assert.equal(nightMetrics({ ...base, morning: { wasoMin: 450 } }).sleepMin, 0);
});

test('summarize: shortfallMin — сумма недоборов без вычета профицита', () => {
  const nights = [
    nightWithSleep(addDays(REF, -2), 420),
    nightWithSleep(addDays(REF, -1), 500),
    nightWithSleep(REF, 450),
  ];
  const s = summarize(nights, 7, 480, REF);
  assert.equal(s.count, 3);
  assert.equal(s.shortfallMin, 60 + 0 + 30);
  assert.equal(s.debtMin, 60 - 20 + 30);

  // WASO уменьшает TST: shortfall растёт, debtMin становится меньше.
  const withWaso = [
    nightWithSleep(addDays(REF, -1), 480, { morning: { wasoMin: 30 } }),
    nightWithSleep(REF, 510),
  ];
  const sw = summarize(withWaso, 7, 480, REF);
  assert.equal(sw.count, 2);
  assert.equal(sw.shortfallMin, 30);
  assert.equal(sw.debtMin, 30 - 30);
  // avgEfficiency учитывает WASO через nightMetrics: 450/510 и 510/540.
  closeTo(sw.avgEfficiency, ((450 / 510) * 100 + (510 / 540) * 100) / 2, 1e-9);

  // Синтетика: недоборы только по ночам с TST < 480 (475 и 475 в 7-дневном окне; ещё 450 в 14-дневном).
  const synthetic = makeSynthetic();
  assert.equal(summarize(synthetic, 7, 480, REF).shortfallMin, 10);
  assert.equal(summarize(synthetic, 14, 480, REF).shortfallMin, 40);
  assert.equal(summarize(synthetic, 1, 480, REF).shortfallMin, 0);

  // Пустое окно → null.
  assert.equal(summarize([], 7, 480, REF).shortfallMin, null);
  assert.equal(summarize(nights, 7, 480, '2030-01-01').shortfallMin, null);
});

// ============================================================
// 15. computeStepPlan
// ============================================================

const stepDates = (n, start = '2026-12-01') => Array.from({ length: n }, (_, i) => addDays(start, i));
// База с TST 360 и подъёмом 09:00: 02:30 / 03:00 / 09:00, латентность 30, SE 92.3%.
const base360 = date => manualNight(date, 150, 180, 540);
// Хорошая ночь с TST 390: 02:15 / 02:30 / 09:00, латентность 15, SE 96.3% → good.
const good390 = date => manualNight(date, 135, 150, 540);
// Плохая ночь: отбой 03:00, заданная латентность, подъём 09:00.
const badLate = (date, latency = 40) => manualNight(date, 180, 180 + latency, 540);
// Ночь с TST 480: 00:45 / 01:00 / 09:00, латентность 15, SE 97.0% → good.
const good480 = date => manualNight(date, 45, 60, 540);

test('константы ступенчатого плана', () => {
  assert.equal(BASELINE_NIGHTS, 5);
  assert.equal(STEP_MIN, 15);
  assert.equal(GOOD_STREAK, 3);
  assert.equal(BAD_STREAK, 2);
  assert.equal(LATENCY_GOOD, 30);
  assert.equal(SE_GOOD_WASO, 85);
  assert.equal(SE_GOOD_NO_WASO, 90);
  assert.equal(MIN_WINDOW, 360);
  assert.equal(MAX_WINDOW, 495);
});

test('computeStepPlan: stepwise:false → off-план с финальными параметрами', () => {
  const p = computeStepPlan([], { ...SETTINGS, stepwise: false }, REF);
  assert.equal(p.enabled, false);
  assert.equal(p.phase, 'off');
  assert.equal(p.anchorClock, 540);
  assert.equal(p.windowMin, 495);
  assert.equal(p.bedClock, 45);
  assert.equal(p.finalAnchorClock, 540);
  assert.equal(p.finalBedClock, 45);
  assert.equal(p.finalWindowMin, 495);
  assert.equal(p.baselineNeed, 5);
  assert.equal(p.baselineCount, 0);
  assert.equal(p.stepIndex, 0);
  assert.equal(p.totalSteps, 0);
  assert.equal(p.nightsGoodStreak, 0);
  assert.equal(p.nightsBadStreak, 0);
  assert.equal(p.nightsToNext, 3);
  assert.equal(p.nightsToBack, 2);
  assert.equal(p.inStepNights, 0);
  assert.equal(p.atInitial, true);
  assert.equal(p.lastNightGood, null);
  assert.equal(p.initialAnchor, 540);
  assert.equal(p.initialWindow, 495);
});

test('computeStepPlan: сбор базы — 0, 3, 4 ночи; 5 ночей запускают симуляцию', () => {
  const p0 = computeStepPlan([], SETTINGS, REF);
  assert.equal(p0.enabled, true);
  assert.equal(p0.phase, 'baseline');
  assert.equal(p0.baselineNeed, 5);
  assert.equal(p0.baselineCount, 0);
  assert.equal(p0.anchorClock, 540);
  assert.equal(p0.windowMin, 495);
  assert.equal(p0.bedClock, 45);
  assert.equal(p0.finalAnchorClock, 540);
  assert.equal(p0.finalWindowMin, 495);
  assert.equal(p0.finalBedClock, 45);
  assert.equal(p0.totalSteps, 0);
  assert.equal(p0.stepIndex, 0);
  assert.equal(p0.nightsGoodStreak, 0);
  assert.equal(p0.nightsBadStreak, 0);
  assert.equal(p0.nightsToNext, 3);
  assert.equal(p0.nightsToBack, 2);
  assert.equal(p0.inStepNights, 0);
  assert.equal(p0.atInitial, true);
  assert.equal(p0.lastNightGood, null);
  assert.equal(p0.initialAnchor, 540);
  assert.equal(p0.initialWindow, 495);

  const d = stepDates(5);
  const p3 = computeStepPlan(d.slice(0, 3).map(base360), SETTINGS, REF);
  assert.equal(p3.phase, 'baseline');
  assert.equal(p3.enabled, true);
  assert.equal(p3.baselineCount, 3);
  assert.equal(p3.initialAnchor, 540);
  assert.equal(p3.initialWindow, 390);
  assert.equal(p3.anchorClock, 540);
  assert.equal(p3.windowMin, 390);
  assert.equal(p3.bedClock, 150); // 02:30
  assert.equal(p3.totalSteps, 7);
  assert.equal(p3.stepIndex, 0);
  assert.equal(p3.atInitial, true);
  assert.equal(p3.lastNightGood, null);
  assert.equal(p3.nightsToNext, 3);
  assert.equal(p3.nightsToBack, 2);
  assert.equal(p3.inStepNights, 0);

  const p4 = computeStepPlan(d.slice(0, 4).map(base360), SETTINGS, REF);
  assert.equal(p4.phase, 'baseline');
  assert.equal(p4.baselineCount, 4);
  assert.equal(p4.bedClock, 150);
  assert.equal(p4.totalSteps, 7);

  const p5 = computeStepPlan(d.map(base360), SETTINGS, REF);
  assert.equal(p5.phase, 'stepping');
  assert.equal(p5.baselineCount, 5);
  assert.equal(p5.stepIndex, 0);
  assert.equal(p5.totalSteps, 7);
  assert.equal(p5.bedClock, 150);
  assert.equal(p5.inStepNights, 0);
  assert.equal(p5.lastNightGood, null);
  assert.equal(p5.atInitial, true);
});

test('computeStepPlan: 09:00 + TST 360 → отбой 02:30, 7 шагов; 3 хорошие ночи подряд → шаг вперёд', () => {
  const d = stepDates(8);
  const base = d.slice(0, 5).map(base360);

  // 2 хорошие ночи — шага ещё нет.
  const p2 = computeStepPlan([...base, ...d.slice(5, 7).map(good390)], SETTINGS, REF);
  assert.equal(p2.phase, 'stepping');
  assert.equal(p2.windowMin, 390);
  assert.equal(p2.bedClock, 150);
  assert.equal(p2.stepIndex, 0);
  assert.equal(p2.nightsGoodStreak, 2);
  assert.equal(p2.nightsToNext, 1);
  assert.equal(p2.nightsToBack, 2);
  assert.equal(p2.inStepNights, 2);
  assert.equal(p2.lastNightGood, true);
  assert.equal(p2.atInitial, true);

  // Третья хорошая — шаг: окно 390 → 405, отбой 02:30 → 02:15.
  const p3 = computeStepPlan([...base, ...d.slice(5, 8).map(good390)], SETTINGS, REF);
  assert.equal(p3.anchorClock, 540);
  assert.equal(p3.windowMin, 405);
  assert.equal(p3.bedClock, 135); // 02:15
  assert.equal(p3.stepIndex, 1);
  assert.equal(p3.totalSteps, 7);
  assert.equal(p3.phase, 'stepping');
  assert.equal(p3.atInitial, false);
  assert.equal(p3.nightsGoodStreak, 0);
  assert.equal(p3.nightsBadStreak, 0);
  assert.equal(p3.nightsToNext, 3);
  assert.equal(p3.nightsToBack, 2);
  assert.equal(p3.inStepNights, 0);
  assert.equal(p3.lastNightGood, true);
  assert.equal(p3.initialAnchor, 540);
  assert.equal(p3.initialWindow, 390);
});

test('computeStepPlan: 2 плохие ночи (латентность > 30) → шаг назад; с начальной ступени назад не шагает', () => {
  const d = stepDates(10);
  const base = d.slice(0, 5).map(base360);

  // 5 база + 3 хорошие (шаг вперёд до 02:15) + 1 плохая → назад ещё не пора.
  const oneBad = [...base, ...d.slice(5, 8).map(good390), badLate(d[8], 40)];
  const p1 = computeStepPlan(oneBad, SETTINGS, REF);
  assert.equal(p1.stepIndex, 1);
  assert.equal(p1.windowMin, 405);
  assert.equal(p1.bedClock, 135);
  assert.equal(p1.nightsBadStreak, 1);
  assert.equal(p1.nightsToBack, 1);
  assert.equal(p1.inStepNights, 1);
  assert.equal(p1.lastNightGood, false);

  // Вторая плохая подряд → шаг назад: окно 405 → 390, отбой снова 02:30.
  const twoBad = [...oneBad, badLate(d[9], 45)];
  const p2 = computeStepPlan(twoBad, SETTINGS, REF);
  assert.equal(p2.stepIndex, 0);
  assert.equal(p2.windowMin, 390);
  assert.equal(p2.bedClock, 150);
  assert.equal(p2.phase, 'stepping');
  assert.equal(p2.atInitial, true);
  assert.equal(p2.nightsGoodStreak, 0);
  assert.equal(p2.nightsBadStreak, 0);
  assert.equal(p2.nightsToNext, 3);
  assert.equal(p2.nightsToBack, 2);
  assert.equal(p2.inStepNights, 0);
  assert.equal(p2.lastNightGood, false);

  // С самого начала (stepsTaken = 0) две плохие ночи шага назад не делают.
  const startBad = [...base, badLate(d[5], 40), badLate(d[6], 40)];
  const ps = computeStepPlan(startBad, SETTINGS, REF);
  assert.equal(ps.stepIndex, 0);
  assert.equal(ps.windowMin, 390);
  assert.equal(ps.bedClock, 150);
  assert.equal(ps.phase, 'stepping');
  assert.equal(ps.atInitial, true);
  assert.equal(ps.nightsBadStreak, 2);
  assert.equal(ps.nightsToBack, 0);
  assert.equal(ps.nightsToNext, 3);
  assert.equal(ps.inStepNights, 2);
  assert.equal(ps.lastNightGood, false);
});

test('computeStepPlan: сдвиг якоря подъёма — medianWake 10:30 и TST 360 → anchor 10:00, 11 шагов', () => {
  // TST 360, подъём 10:30: 04:00 / 04:30 / 10:30, латентность 30, SE 92.3%.
  const base1030 = date => manualNight(date, 240, 270, 630);
  const d = stepDates(10);
  const base = d.slice(0, 5).map(base1030);

  const p5 = computeStepPlan(base, SETTINGS, REF);
  assert.equal(p5.phase, 'stepping');
  assert.equal(p5.initialAnchor, 600); // 10:00
  assert.equal(p5.initialWindow, 390);
  assert.equal(p5.anchorClock, 600);
  assert.equal(p5.windowMin, 390);
  assert.equal(p5.bedClock, 210); // 03:30
  assert.equal(p5.totalSteps, 11); // 4 шага якоря + 7 шагов окна
  assert.equal(p5.stepIndex, 0);
  assert.equal(p5.atInitial, true);

  // 3 хорошие ночи → сначала сдвигается якорь: 10:00 → 09:45, окно пока 390, отбой 03:15.
  const pGood = computeStepPlan([...base, ...d.slice(5, 8).map(good390)], SETTINGS, REF);
  assert.equal(pGood.anchorClock, 585);
  assert.equal(pGood.windowMin, 390);
  assert.equal(pGood.bedClock, 195); // 03:15
  assert.equal(pGood.stepIndex, 1);
  assert.equal(pGood.phase, 'stepping');
  assert.equal(pGood.atInitial, false);

  // Затем 2 плохие ночи → шаг назад по якорю: 09:45 → 10:00, отбой 03:30.
  const pBack = computeStepPlan(
    [...base, ...d.slice(5, 8).map(good390), badLate(d[8]), badLate(d[9])],
    SETTINGS,
    REF,
  );
  assert.equal(pBack.anchorClock, 600);
  assert.equal(pBack.windowMin, 390);
  assert.equal(pBack.bedClock, 210);
  assert.equal(pBack.stepIndex, 0);
  assert.equal(pBack.atInitial, true);

  // Только 3 ночи базы: ещё phase baseline, но стартовая ступень уже 10:00 / 03:30.
  const p3 = computeStepPlan(d.slice(0, 3).map(base1030), SETTINGS, REF);
  assert.equal(p3.phase, 'baseline');
  assert.equal(p3.baselineCount, 3);
  assert.equal(p3.initialAnchor, 600);
  assert.equal(p3.anchorClock, 600);
  assert.equal(p3.windowMin, 390);
  assert.equal(p3.bedClock, 210);
  assert.equal(p3.totalSteps, 11);
});

test('computeStepPlan: порог эффективности — без WASO ≥ 90, с ответом о WASO (даже 0) ≥ 85', () => {
  const d = stepDates(7);
  const base = d.slice(0, 5).map(base360);
  const testDate = d[5];

  // TIB=170, latency=20, rawSleep=150 → SE = 150/170 ≈ 88.235%, латентность 20.
  const eff88NoWaso = syntheticNight(testDate, 0, 20, 150);
  const pNo = computeStepPlan([...base, eff88NoWaso], SETTINGS, REF);
  assert.equal(pNo.lastNightGood, false);
  assert.equal(pNo.nightsGoodStreak, 0);
  assert.equal(pNo.nightsBadStreak, 0);
  assert.equal(pNo.inStepNights, 1);
  assert.equal(pNo.nightsToNext, 3);
  assert.equal(pNo.nightsToBack, 2);

  // Та же ночь, но пользователь ответил «WASO = 0» → hasWaso=true → порог 85 → good.
  const eff88Waso0 = syntheticNight(testDate, 0, 20, 150, { morning: { wasoMin: 0 } });
  const pYes = computeStepPlan([...base, eff88Waso0], SETTINGS, REF);
  assert.equal(pYes.lastNightGood, true);
  assert.equal(pYes.nightsGoodStreak, 1);
  assert.equal(pYes.nightsBadStreak, 0);
  assert.equal(pYes.inStepNights, 1);
  assert.equal(pYes.nightsToNext, 2);

  // Ответ был, но WASO=30 → SE=(150−30)/170≈70.6% < 85 → не good (и не bad: латентность 20).
  const lowWaso = syntheticNight(testDate, 0, 20, 150, { morning: { wasoMin: 30 } });
  const pLow = computeStepPlan([...base, lowWaso], SETTINGS, REF);
  assert.equal(pLow.lastNightGood, false);
  assert.equal(pLow.nightsGoodStreak, 0);
  assert.equal(pLow.nightsBadStreak, 0);

  // Ровно пороги: без WASO SE=90% (latency 20, rawSleep 180, TIB 200) → good.
  const se90 = syntheticNight(testDate, 0, 20, 180);
  assert.equal(nightMetrics(se90).efficiency, 90);
  assert.equal(computeStepPlan([...base, se90], SETTINGS, REF).lastNightGood, true);

  // С WASO: SE=85% (латентность 30, rawSleep 170, TIB 200, waso=0) → good (порог 85 включительно).
  const se85 = syntheticNight(testDate, 0, 30, 170, { morning: { wasoMin: 0 } });
  closeTo(nightMetrics(se85).efficiency, 85, 1e-12);
  assert.equal(computeStepPlan([...base, se85], SETTINGS, REF).lastNightGood, true);

  // Латентность 31 → bad, даже при достаточной эффективности.
  const slow = syntheticNight(testDate, 0, 31, 169, { morning: { wasoMin: 0 } });
  const pSlow = computeStepPlan([...base, slow], SETTINGS, REF);
  assert.equal(pSlow.lastNightGood, false);
  assert.equal(pSlow.nightsBadStreak, 1);
  assert.equal(pSlow.nightsGoodStreak, 0);
});

test('computeStepPlan: totalSteps=0 → phase final; 5 baseline + 3 хорошие при TST 480+ остаются на окне 495', () => {
  const d = stepDates(8);
  const base = d.slice(0, 5).map(good480);

  const p5 = computeStepPlan(base, SETTINGS, REF);
  assert.equal(p5.totalSteps, 0);
  assert.equal(p5.phase, 'final');
  assert.equal(p5.initialAnchor, 540);
  assert.equal(p5.initialWindow, 495);
  assert.equal(p5.anchorClock, 540);
  assert.equal(p5.windowMin, 495);
  assert.equal(p5.bedClock, 45);
  assert.equal(p5.stepIndex, 0);
  assert.equal(p5.atInitial, true);
  assert.equal(p5.lastNightGood, null);
  assert.equal(p5.inStepNights, 0);
  assert.equal(p5.nightsToNext, 3);

  const p8 = computeStepPlan(d.map(good480), SETTINGS, REF);
  assert.equal(p8.totalSteps, 0);
  assert.equal(p8.phase, 'final');
  assert.equal(p8.stepIndex, 0);
  assert.equal(p8.anchorClock, 540);
  assert.equal(p8.windowMin, 495, 'шаг вперёд не делается — двигаться некуда');
  assert.equal(p8.bedClock, 45);
  assert.equal(p8.lastNightGood, true);
  assert.equal(p8.inStepNights, 3);
  assert.equal(p8.atInitial, true);

  // TST 520 (больше ориентира) → initialWindow тоже ограничен 495 → totalSteps=0 → final.
  const longNight = date => manualNight(date, 15, 20, 540); // 00:15 / 00:20 / 09:00, TST 520
  const pLong = computeStepPlan(d.slice(0, 5).map(longNight), SETTINGS, REF);
  assert.equal(pLong.initialWindow, 495);
  assert.equal(pLong.totalSteps, 0);
  assert.equal(pLong.phase, 'final');
  assert.equal(pLong.bedClock, 45);
});

test('computeStepPlan: не мутирует входной массив и корректно сортирует ночи по date', () => {
  const d = stepDates(8);
  const ordered = [...d.slice(0, 5).map(base360), ...d.slice(5, 8).map(good390)];
  const shuffled = [ordered[7], ordered[2], ordered[5], ordered[0], ordered[3], ordered[6], ordered[1], ordered[4]];
  const beforeDates = shuffled.map(n => n.date);
  const beforeRefs = shuffled.slice();

  const plan = computeStepPlan(shuffled, SETTINGS, REF);
  assert.deepEqual(shuffled.map(n => n.date), beforeDates);
  assert.deepEqual(shuffled, beforeRefs);
  for (let i = 0; i < shuffled.length; i++) assert.equal(shuffled[i], beforeRefs[i]);

  assert.equal(plan.baselineCount, 5);
  assert.equal(plan.stepIndex, 1);
  assert.equal(plan.bedClock, 135);
  assert.equal(plan.totalSteps, 7);
});

// ============================================================
// 16. Фокус на 7 ночей (n-of-1)
// ============================================================

function focusNight(date, followed) {
  const n = syntheticNight(date, 45, 15, 480);
  if (followed !== undefined) n.focus = { key: 'screen_off', followed };
  return n;
}

test('FOCUS_PRESETS: 5 пресетов с ключами, заголовками, short и desc', () => {
  assert.equal(FOCUS_PRESETS.length, 5);
  assert.deepEqual(FOCUS_PRESETS.map(p => p.key), [
    'screen_off', 'wake_anchor', 'caffeine_cut', 'wind_down', 'nap_limit',
  ]);
  assert.deepEqual(FOCUS_PRESETS.map(p => p.title), [
    'Телефон на зарядку в другой комнате',
    'Подъём в 09:00 без исключений',
    'Без кофеина после 16:00',
    '10 минут без экрана перед сном',
    'Дневной сон не дольше 20 минут',
  ]);
  assert.deepEqual(FOCUS_PRESETS.map(p => p.short), [
    'Телефон в другой комнате',
    'Подъём в 09:00',
    'Без кофеина после 16:00',
    '10 минут без экрана',
    'Дневной сон до 20 минут',
  ]);
  assert.deepEqual(FOCUS_PRESETS.map(p => p.desc), [
    'За 60 минут до отбоя телефон — на зарядку подальше от кровати.',
    'Вставать в 09:00 все 7 дней, даже после поздней ночи.',
    'Кофе, крепкий чай и энергетики — только до 16:00.',
    'Перед сном — книга, дыхание или просто тишина без телефона.',
    'И не позже 15:00. Лучше обойтись без него.',
  ]);
  for (const p of FOCUS_PRESETS) {
    for (const field of ['key', 'title', 'short', 'desc']) {
      assert.ok(typeof p[field] === 'string' && p[field].length > 0, `${p.key}.${field}`);
    }
  }

  assert.equal(focusPreset('screen_off'), FOCUS_PRESETS[0]);
  assert.equal(focusPreset('wake_anchor'), FOCUS_PRESETS[1]);
  assert.equal(focusPreset('caffeine_cut'), FOCUS_PRESETS[2]);
  assert.equal(focusPreset('wind_down'), FOCUS_PRESETS[3]);
  assert.equal(focusPreset('nap_limit'), FOCUS_PRESETS[4]);
  assert.equal(focusPreset('unknown'), null);
  assert.equal(focusPreset(undefined), null);
});

test('daysBetween: разница дат в днях, знак, границы месяца/года/високосного февраля', () => {
  assert.equal(daysBetween('2026-12-10', '2026-12-16'), 6);
  assert.equal(daysBetween('2026-12-16', '2026-12-10'), -6);
  assert.equal(daysBetween('2026-12-16', '2026-12-16'), 0);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2027-01-01', '2026-12-31'), -1);
  assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2); // високосный год
  assert.equal(daysBetween('2028-02-29', '2028-03-01'), 1);
  assert.equal(daysBetween('2026-12-16', addDays('2026-12-16', 40)), 40);
  assert.equal(daysBetween(addDays('2026-12-16', 40), '2026-12-16'), -40);
});

test('computeFocusResult: null → null; пресет, elapsedNights, done, счётчики followed/notFollowed', () => {
  assert.equal(computeFocusResult(null, [], REF), null);
  assert.equal(computeFocusResult(undefined, [], REF), null);

  const focus = { key: 'screen_off', startDate: '2026-12-08', endDate: '2026-12-14' };
  const nights = [
    focusNight('2026-11-30', true),  // вне базового окна (start − 8 дней)
    focusNight('2026-12-01'),        // база: start−7 .. start−1
    focusNight('2026-12-05'),        // база
    focusNight('2026-12-07'),        // база (последний день базы)
    focusNight('2026-12-08', true),  // эксперимент
    focusNight('2026-12-09', false),
    focusNight('2026-12-10'),        // без отметки followed — не считается
    focusNight('2026-12-11', true),
    focusNight('2026-12-12'),        // focus без followed — не считается
    focusNight('2026-12-15'),        // вне эксперимента (после endDate)
  ];
  nights.find(n => n.date === '2026-12-12').focus = { key: 'screen_off' };

  const beforeStart = computeFocusResult(focus, nights, '2026-12-07');
  assert.equal(beforeStart.key, 'screen_off');
  assert.deepEqual(beforeStart.preset, FOCUS_PRESETS[0]);
  assert.equal(beforeStart.startDate, '2026-12-08');
  assert.equal(beforeStart.endDate, '2026-12-14');
  assert.equal(beforeStart.elapsedNights, 0); // вечер накануне старта
  assert.equal(beforeStart.done, false);

  const startDay = computeFocusResult(focus, nights, '2026-12-08');
  assert.equal(startDay.elapsedNights, 1); // утро после первой ночи
  assert.equal(startDay.done, false);

  const mid = computeFocusResult(focus, nights, '2026-12-11');
  assert.equal(mid.elapsedNights, 4);
  assert.equal(mid.done, false);
  assert.equal(mid.experimentNightsCount, 5); // 08, 09, 10, 11, 12
  assert.equal(mid.baselineNightsCount, 3);   // 01, 05, 07 (30 ноября вне окна)
  assert.equal(mid.followedCount, 2);         // 08, 11
  assert.equal(mid.notFollowedCount, 1);      // 09
  assert.equal(mid.answeredCount, 3);
  assert.equal(mid.enough, false);
  assert.ok(mid.baseline && mid.experiment && mid.deltas);

  // refDateStr === endDate, но ночи с датой endDate ещё нет → done=false.
  const endNoNight = computeFocusResult(focus, nights, '2026-12-14');
  assert.equal(endNoNight.elapsedNights, 7);
  assert.equal(endNoNight.done, false);

  // refDateStr > endDate → done=true, elapsedNights ограничен 7.
  const afterEnd = computeFocusResult(focus, nights, '2026-12-15');
  assert.equal(afterEnd.elapsedNights, 7);
  assert.equal(afterEnd.done, true);
  assert.equal(computeFocusResult(focus, nights, '2027-01-20').elapsedNights, 7);

  // Ночь с датой === endDate есть → done=true, даже если refDateStr раньше конца.
  const earlyDoneNights = [...nights, focusNight('2026-12-14')];
  const earlyDone = computeFocusResult(focus, earlyDoneNights, '2026-12-10');
  assert.equal(earlyDone.done, true);
  assert.equal(earlyDone.elapsedNights, 3);
  assert.equal(earlyDone.experimentNightsCount, 6); // добавилась ночь 14 декабря

  // До старта с далёкой датой elapsedNights не уходит в минус.
  assert.equal(computeFocusResult(focus, nights, '2026-12-01').elapsedNights, 0);
});

test('computeFocusResult: enough = followed ≥ 5 && expCount ≥ 4 && baseline ≥ 3', () => {
  const focus = { key: 'wake_anchor', startDate: '2026-12-08', endDate: '2026-12-14' };
  const base3 = ['2026-12-05', '2026-12-06', '2026-12-07'].map(date => syntheticNight(date, 45, 15, 480));
  const exp = Array.from({ length: 5 }, (_, i) => {
    const n = syntheticNight(addDays('2026-12-08', i), 45, 15, 480);
    n.focus = { key: 'wake_anchor', followed: i < 5 };
    return n;
  });

  const ok = computeFocusResult(focus, [...base3, ...exp], '2026-12-12');
  assert.equal(ok.baselineNightsCount, 3);
  assert.equal(ok.experimentNightsCount, 5);
  assert.equal(ok.followedCount, 5);
  assert.equal(ok.notFollowedCount, 0);
  assert.equal(ok.answeredCount, 5);
  assert.equal(ok.enough, true);
  assert.deepEqual(ok.preset, FOCUS_PRESETS[1]);

  // followedCount = 4 → not enough.
  const exp4 = exp.map((n, i) => ({ ...n, focus: { key: 'wake_anchor', followed: i < 4 } }));
  const notFollowed = computeFocusResult(focus, [...base3, ...exp4], '2026-12-12');
  assert.equal(notFollowed.followedCount, 4);
  assert.equal(notFollowed.notFollowedCount, 1);
  assert.equal(notFollowed.answeredCount, 5);
  assert.equal(notFollowed.enough, false);

  // baseline 2 ночи → not enough даже при 5 followed и 5 experiment.
  const lowBase = computeFocusResult(focus, [...base3.slice(1), ...exp], '2026-12-12');
  assert.equal(lowBase.baselineNightsCount, 2);
  assert.equal(lowBase.followedCount, 5);
  assert.equal(lowBase.enough, false);

  // 3 followed + 2 без отметки, expCount = 5 → followedCount < 5 → not enough.
  const expMixed = exp.map((n, i) => ({ ...n, focus: { key: 'wake_anchor', followed: i < 3 ? true : undefined } }));
  const mixed = computeFocusResult(focus, [...base3, ...expMixed], '2026-12-12');
  assert.equal(mixed.followedCount, 3);
  assert.equal(mixed.notFollowedCount, 0);
  assert.equal(mixed.answeredCount, 3);
  assert.equal(mixed.experimentNightsCount, 5);
  assert.equal(mixed.enough, false);

  // 4 ночи эксперимента с отметкой followed (и 1 вне окна) → expCount 4, followed 4 < 5 → false.
  const four = exp.slice(0, 4).map(n => ({ ...n, focus: { key: 'wake_anchor', followed: true } }));
  const onlyFour = computeFocusResult(focus, [...base3, ...four], '2026-12-12');
  assert.equal(onlyFour.experimentNightsCount, 4);
  assert.equal(onlyFour.followedCount, 4);
  assert.equal(onlyFour.enough, false);

  // Нет базовых ночей → baseline=null, deltas=null.
  const noBase = computeFocusResult(focus, exp, '2026-12-12');
  assert.equal(noBase.baselineNightsCount, 0);
  assert.equal(noBase.baseline, null);
  assert.ok(noBase.experiment);
  assert.equal(noBase.deltas, null);
  assert.equal(noBase.enough, false);

  // Нет экспериментальных ночей → experiment=null, deltas=null.
  const noExp = computeFocusResult(focus, base3, '2026-12-12');
  assert.equal(noExp.experimentNightsCount, 0);
  assert.equal(noExp.experiment, null);
  assert.ok(noExp.baseline);
  assert.equal(noExp.deltas, null);
  assert.equal(noExp.followedCount, 0);
  assert.equal(noExp.notFollowedCount, 0);
  assert.equal(noExp.answeredCount, 0);
  assert.equal(noExp.enough, false);
});

test('computeFocusResult: неизвестный ключ → пресет-заглушка', () => {
  const focus = { key: 'custom_focus', startDate: '2026-12-08', endDate: '2026-12-14' };
  const res = computeFocusResult(focus, [], '2026-12-01');
  assert.equal(res.key, 'custom_focus');
  assert.deepEqual(res.preset, { title: 'custom_focus', short: 'custom_focus', desc: '' });
  assert.equal(res.elapsedNights, 0);
  assert.equal(res.done, false);
  assert.equal(res.baseline, null);
  assert.equal(res.experiment, null);
  assert.equal(res.deltas, null);
});

test('computeFocusResult: ночи с фокусом другого ключа не считаются соблюдением', () => {
  const focus = { key: 'screen_off', startDate: '2026-12-08', endDate: '2026-12-14' };
  const nights = [
    syntheticNight('2026-12-08', 15, 15, 510, { morning: { quality: 4 }, focus: { key: 'wake_anchor', followed: true } }),
    syntheticNight('2026-12-09', 20, 15, 500, { morning: { quality: 4 }, focus: { key: 'screen_off', followed: true } }),
  ];
  const res = computeFocusResult(focus, nights, '2026-12-09');
  assert.equal(res.followedCount, 1);
  assert.equal(res.answeredCount, 1);
});

test('computeFocusResult: медианы baseline/experiment и дельты на синтетике', () => {
  const focus = { key: 'screen_off', startDate: '2026-12-08', endDate: '2026-12-14' };
  const base = [
    syntheticNight('2026-12-01', 45, 20, 470, { morning: { quality: 3 } }),
    syntheticNight('2026-12-02', 75, 40, 420, { morning: { quality: 2, wasoMin: 20 }, events: [{ type: 'phone' }] }),
    syntheticNight('2026-12-03', 30, 10, 500, { morning: { quality: 4 }, events: [{ type: 'phone' }, { type: 'phone' }] }),
    syntheticNight('2026-12-04', 60, 30, 450, { morning: { quality: 3 } }),
  ];
  const exp = [
    syntheticNight('2026-12-08', 15, 15, 510, { morning: { quality: 5, wasoMin: 10 }, focus: { key: 'screen_off', followed: true } }),
    syntheticNight('2026-12-09', 30, 10, 500, { morning: { quality: 4 }, events: [{ type: 'phone' }], focus: { key: 'screen_off', followed: true } }),
    syntheticNight('2026-12-10', 45, 30, 465, { morning: {}, focus: { key: 'screen_off', followed: false } }),
    syntheticNight('2026-12-11', 0, 25, 515, { morning: { quality: 3, wasoMin: 0 }, focus: { key: 'screen_off', followed: true } }),
  ];

  const res = computeFocusResult(focus, [...base, ...exp], '2026-12-11');
  const b = res.baseline;
  const e = res.experiment;
  assert.ok(b && e && res.deltas);
  assert.equal(b.count, 4);
  assert.equal(e.count, 4);

  // Baseline: latency [20,40,10,30] → 25; TST [470,400,500,450] → 460.
  assert.equal(b.medianLatency, 25);
  assert.equal(b.medianSleepMin, 460);
  const baseEff = ((93.75 + (470 / 490) * 100) / 2);
  closeTo(b.medianEfficiency, baseEff, 1e-9);
  assert.equal(b.medianQuality, 3);
  assert.equal(b.medianBedClock, 52.5);
  assert.equal(b.phoneNights, 2);

  // Experiment: latency [15,10,30,25] → 20; TST [500,500,465,515] → 500.
  assert.equal(e.medianLatency, 20);
  assert.equal(e.medianSleepMin, 500);
  const expEff = ((500 / 525 * 100) + (515 / 540 * 100)) / 2;
  closeTo(e.medianEfficiency, expEff, 1e-9);
  assert.equal(e.medianQuality, 4);
  assert.equal(e.medianBedClock, 22.5);
  assert.equal(e.phoneNights, 1);

  const d = res.deltas;
  assert.equal(d.latency, -5);
  assert.equal(d.sleepMin, 40);
  closeTo(d.efficiency, expEff - baseEff, 1e-9);
  assert.equal(d.quality, 1);
  assert.equal(d.phoneNights, -1);
  assert.equal(d.bedClock, -30);
  assert.equal(res.followedCount, 3);
  assert.equal(res.notFollowedCount, 1);
  assert.equal(res.answeredCount, 4);
});

test('computeFocusResult: medianQuality=null без оценок; deltas.quality=null если одна сторона без оценок', () => {
  const focus = { key: 'screen_off', startDate: '2026-12-08', endDate: '2026-12-14' };
  const base = [
    syntheticNight('2026-12-06', 1430, 15, 480), // 23:50, без качества
    syntheticNight('2026-12-07', 10, 15, 480),   // 00:10
  ];
  const exp = [
    syntheticNight('2026-12-08', 30, 15, 480, { morning: { quality: 4 } }),
    syntheticNight('2026-12-09', 45, 15, 480, { morning: { quality: 5 } }),
  ];

  const res = computeFocusResult(focus, [...base, ...exp], '2026-12-09');
  assert.equal(res.baseline.count, 2);
  assert.equal(res.baseline.medianQuality, null);
  assert.equal(res.baseline.medianRecovery, null);
  assert.equal(res.experiment.medianQuality, 4.5);
  assert.equal(res.experiment.medianRecovery, 4.5);
  assert.equal(res.deltas.quality, null);
  assert.equal(res.deltas.recovery, null);
  // medianBedClock — обычная медиана clockOf(bedAt): (23:50 = 1430, 00:10 = 10) → 720.
  assert.equal(res.baseline.medianBedClock, 720);
  assert.equal(res.experiment.medianBedClock, 37.5);
  // Дельты по остальным полям считаются.
  assert.equal(res.deltas.latency, 15 - 15);
  assert.equal(res.deltas.sleepMin, 480 - 480);
  assert.equal(res.deltas.bedClock, signedClockDiff(37.5, 720));
  // followed-отметок нет.
  assert.equal(res.followedCount, 0);
  assert.equal(res.notFollowedCount, 0);
  assert.equal(res.answeredCount, 0);
  assert.equal(res.enough, false);
});

// ============================================================
// 17. Новые поля: восстановление, энергия за день, ночной телефон
// ============================================================

test('morningRecovery / eveningEnergyDay: канон, legacy-синонимы, приоритет и null', () => {
  assert.equal(morningRecovery({ morning: { recovery: 4 } }), 4);
  assert.equal(morningRecovery({ morning: { quality: 3 } }), 3, 'quality — legacy-синоним recovery');
  assert.equal(morningRecovery({ morning: { recovery: 2, quality: 5 } }), 2, 'recovery приоритетнее quality');
  assert.equal(morningRecovery({ morning: { recovery: null, quality: 5 } }), 5, 'null → fallback на quality');
  assert.equal(morningRecovery({ morning: { recovery: '4' } }), 4, 'числовая строка принимается');
  assert.equal(morningRecovery({ morning: {} }), null);
  assert.equal(morningRecovery({}), null);
  assert.equal(morningRecovery(null), null);
  assert.equal(morningRecovery(undefined), null);
  assert.equal(morningRecovery({ morning: { recovery: NaN, quality: 3 } }), null);
  assert.equal(morningRecovery({ morning: { recovery: Infinity } }), null);
  assert.equal(morningRecovery({ morning: { recovery: 'abc' } }), null);
  assert.equal(morningRecovery({ morning: { recovery: '' } }), null);
  assert.equal(morningRecovery({ morning: null }), null);

  assert.equal(eveningEnergyDay({ evening: { energyDay: 5 } }), 5);
  assert.equal(eveningEnergyDay({ morning: { energy: 4 } }), 4, 'morning.energy — legacy-синоним energyDay');
  assert.equal(eveningEnergyDay({ evening: { energyDay: 5 }, morning: { energy: 1 } }), 5, 'energyDay приоритетнее');
  assert.equal(eveningEnergyDay({ evening: { energyDay: null }, morning: { energy: 2 } }), 2);
  assert.equal(eveningEnergyDay({ evening: { energyDay: 'abc' }, morning: { energy: 2 } }), null);
  assert.equal(eveningEnergyDay({ evening: {}, morning: {} }), null);
  assert.equal(eveningEnergyDay({}), null);
  assert.equal(eveningEnergyDay(null), null);
  assert.equal(eveningEnergyDay({ evening: { energyDay: NaN } }), null);
});

test('nightPhoneLevel: событие phone, самоотчёт 0..3, max, округление и клампы', () => {
  assert.equal(nightPhoneLevel({}), 0);
  assert.equal(nightPhoneLevel(null), 0);
  assert.equal(nightPhoneLevel({ morning: {} }), 0);
  assert.equal(nightPhoneLevel({ events: [{ type: 'awake' }, { type: 'note' }] }), 0);
  assert.equal(nightPhoneLevel({ events: 'phone' }), 0, 'не-массив events игнорируется');
  assert.equal(nightPhoneLevel({ events: [{ type: 'phone' }] }), 1);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 0 } }), 0);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 1 } }), 1);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 2 } }), 2);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 3 } }), 3);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: '2' } }), 2, 'числовая строка');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 0 }, events: [{ type: 'phone' }] }), 1, 'событие поднимает до 1');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 3 }, events: [{ type: 'phone' }] }), 3, 'max(self, event)');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 2 }, events: [{ type: 'phone' }] }), 2);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 0.4 } }), 0, 'округление вниз');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 0.6 } }), 1, 'округление вверх');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 2.6 } }), 3);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 9 } }), 3, 'кламп сверху');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: -2 } }), 0, 'кламп снизу');
  assert.equal(nightPhoneLevel({ morning: { phoneNight: null } }), 0);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: NaN } }), 0);
  assert.equal(nightPhoneLevel({ morning: { phoneNight: 'abc' } }), 0);
});

test('nightMetrics: новые поля recovery, energyDay, phoneNightLevel (канон и legacy)', () => {
  const base = {
    bedAt: local(2026, 12, 15, 23, 30).toISOString(),
    sleepAt: local(2026, 12, 16, 0, 0).toISOString(),
    wakeAt: local(2026, 12, 16, 8, 0).toISOString(),
  };
  const m = nightMetrics({
    ...base,
    morning: { recovery: 4, phoneNight: 2 },
    evening: { energyDay: 5 },
  });
  assert.equal(m.recovery, 4);
  assert.equal(m.energyDay, 5);
  assert.equal(m.phoneNightLevel, 2);
  // Остальные поля не изменились
  assert.equal(m.sleepMin, 480);
  assert.equal(m.phoneEvents, 0);
  assert.equal(m.efficiency, (480 / 510) * 100);

  const legacy = nightMetrics({
    ...base,
    morning: { quality: 3, energy: 2 },
    events: [{ type: 'phone' }],
  });
  assert.equal(legacy.recovery, 3);
  assert.equal(legacy.energyDay, 2);
  assert.equal(legacy.phoneNightLevel, 1);

  const plain = nightMetrics(base);
  assert.equal(plain.recovery, null);
  assert.equal(plain.energyDay, null);
  assert.equal(plain.phoneNightLevel, 0);
});

test('summarize: avgRecovery, avgEnergyDay, avgPhoneNights, legacy-алиасы и fallback quality/energy', () => {
  const n1 = nightWithSleep(addDays(REF, -3), 480, {
    morning: { recovery: 4, phoneNight: 2 },
    evening: { energyDay: 5 },
  });
  const n2 = nightWithSleep(addDays(REF, -2), 480, {
    morning: { recovery: 2, phoneNight: 0 },
    evening: { energyDay: 3 },
  });
  const n3 = nightWithSleep(addDays(REF, -1), 480, {
    morning: { recovery: null, quality: 3, phoneNight: 0 },
    evening: { energyDay: null, caffeine: 0 },
    events: [{ type: 'phone' }],
  });
  const n4 = nightWithSleep(REF, 480, {
    morning: { quality: 2, energy: 1 },
    evening: {},
  });

  const s = summarize([n1, n2, n3, n4], 7, 480, REF);
  assert.equal(s.count, 4);
  assert.equal(s.avgRecovery, (4 + 2 + 3 + 2) / 4);
  assert.equal(s.avgQuality, s.avgRecovery, 'avgQuality — legacy-алиас avgRecovery');
  assert.equal(s.avgEnergyDay, (5 + 3 + 1) / 3);
  assert.equal(s.avgEnergy, s.avgEnergyDay, 'avgEnergy — legacy-алиас avgEnergyDay');
  assert.equal(s.avgPhoneNights, 2, 'n1 по самоотчёту, n3 по событию phone');

  // Малое окно без значений → null, а не NaN/0.
  const onlyPlain = summarize([nightWithSleep(REF, 480)], 7, 480, REF);
  assert.equal(onlyPlain.avgRecovery, null);
  assert.equal(onlyPlain.avgEnergyDay, null);
  assert.equal(onlyPlain.avgPhoneNights, 0, 'count>0 и ни одной ночи с телефоном → 0');
  assert.equal(onlyPlain.avgQuality, null);
  assert.equal(onlyPlain.avgEnergy, null);
});

// ============================================================
// 18. correlations: новые пары
// ============================================================

test('correlations: phone_recovery по шкале 0..3 с группами и текстом', () => {
  const levels = [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3];
  const rec = [5, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1];
  const nights = levels.map((lv, i) => {
    const n = nightWithSleep(addDays(REF, -(13 - i)), 480, {
      morning: { recovery: rec[i], phoneNight: lv },
    });
    return n;
  });

  const res = correlations(nights);
  assert.deepEqual(res.map(c => c.key), ['phone_recovery']);
  const c = res[0];
  assert.equal(c.x, 'Ночной телефон');
  assert.equal(c.y, 'Восстановление');
  assert.equal(c.n, 14);
  assert.equal(c.preliminary, false);
  assert.ok(c.r < -0.9, `r=${c.r}`);
  closeTo(spearman(levels, rec).r, c.r, 1e-12);
  assert.equal(c.text, 'С телефоном ночью восстановление ниже.');
  assert.equal(c.groups.length, 2);
  const a = c.groups.find(g => g.label === 'Без ночного телефона');
  const b = c.groups.find(g => g.label === 'С телефоном ночью');
  assert.ok(a && b);
  assert.equal(a.count, 4);
  assert.equal(b.count, 10);
  assert.equal(a.avgText, '4,8 из 5');
  assert.equal(b.avgText, '2,5 из 5');
});

test('correlations: caffeine_recovery и caffeine_latency с группами по кофеину', () => {
  const caffeine = [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2];
  const rec = [1, 1, 2, 2, 1, 2, 1, 4, 4, 3, 4, 5, 5, 5];
  const lat = [10, 12, 11, 13, 10, 12, 11, 35, 36, 34, 35, 55, 56, 54];
  const nights = caffeine.map((caf, i) =>
    syntheticNight(addDays(REF, -(13 - i)), 45, lat[i], 480, {
      morning: { recovery: rec[i] },
      evening: { caffeine: caf },
    }));

  const res = correlations(nights);
  const keys = res.map(c => c.key).sort();
  assert.deepEqual(keys, ['caffeine_latency', 'caffeine_recovery']);

  const cr = res.find(c => c.key === 'caffeine_recovery');
  assert.equal(cr.x, 'Кофеин после 16:00');
  assert.equal(cr.y, 'Восстановление');
  assert.ok(cr.r > 0.9, `r=${cr.r}`);
  assert.equal(cr.text, 'С кофеином после 16:00 восстановление выше.');
  assert.equal(cr.groups.length, 2);
  const ca = cr.groups.find(g => g.label === 'Без кофеина после 16:00');
  const cb = cr.groups.find(g => g.label === 'С кофеином после 16:00');
  assert.ok(ca && cb);
  assert.equal(ca.count, 7);
  assert.equal(cb.count, 7);
  assert.equal(ca.avgText, '1,4 из 5');
  assert.equal(cb.avgText, '4,3 из 5');

  const cl = res.find(c => c.key === 'caffeine_latency');
  assert.equal(cl.x, 'Кофеин после 16:00');
  assert.equal(cl.y, 'Засыпание');
  assert.ok(cl.r > 0.9, `r=${cl.r}`);
  assert.equal(cl.text, 'С кофеином после 16:00 засыпаешь дольше.');
  assert.equal(cl.groups.length, 2);
  assert.equal(cl.groups.find(g => g.label === 'Без кофеина после 16:00').avgText, '11 мин');
  assert.equal(cl.groups.find(g => g.label === 'С кофеином после 16:00').avgText, '44 мин');
});

test('correlations: alcohol_recovery и recovery_energyDay (+legacy quality/energy)', () => {
  const alcohol = [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2];
  const rec = [5, 5, 4, 5, 4, 4, 4, 3, 3, 2, 2, 1, 1, 2];
  const alcoholNights = alcohol.map((a, i) =>
    nightWithSleep(addDays(REF, -(13 - i)), 480, {
      morning: { recovery: rec[i] },
      evening: { alcohol: a },
    }));

  const ar = correlations(alcoholNights);
  assert.deepEqual(ar.map(c => c.key), ['alcohol_recovery']);
  assert.equal(ar[0].x, 'Алкоголь вечером');
  assert.equal(ar[0].y, 'Восстановление');
  assert.ok(ar[0].r < -0.9, `r=${ar[0].r}`);
  assert.equal(ar[0].text, 'С алкоголем вечером восстановление ниже.');
  const ga = ar[0].groups.find(g => g.label === 'Без алкоголя');
  const gb = ar[0].groups.find(g => g.label === 'С алкоголем');
  assert.ok(ga && gb);
  assert.equal(ga.count, 7);
  assert.equal(gb.count, 7);

  // recovery_energyDay: канонические поля (recovery + evening.energyDay).
  const rec14 = [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5];
  const energy14 = [1, 1, 2, 2, 2, 1, 3, 3, 4, 4, 4, 5, 5, 5];
  const canonical = rec14.map((r, i) =>
    nightWithSleep(addDays(REF, -(13 - i)), 480, {
      morning: { recovery: r },
      evening: { energyDay: energy14[i] },
    }));
  const ce = correlations(canonical);
  assert.deepEqual(ce.map(c => c.key), ['recovery_energyDay']);
  assert.equal(ce[0].x, 'Восстановление');
  assert.equal(ce[0].y, 'Энергия за день');
  assert.ok(ce[0].r > 0.9, `r=${ce[0].r}`);
  assert.equal(ce[0].text, 'Чем лучше восстановление утром, тем больше энергии за день.');
  assert.equal(ce[0].groups.length, 2);
  const low = ce[0].groups.find(g => g.label === 'Восстановление ниже обычного');
  const high = ce[0].groups.find(g => g.label === 'Восстановление выше обычного');
  assert.ok(low && high);
  assert.equal(low.count, 9);
  assert.equal(high.count, 5);
  assert.equal(low.avgText, '2,1 из 5');
  assert.equal(high.avgText, '4,6 из 5');

  // Те же данные в legacy-полях quality/morning.energy дают ту же связь.
  const legacy = rec14.map((r, i) =>
    nightWithSleep(addDays(REF, -(13 - i)), 480, {
      morning: { quality: r, energy: energy14[i] },
    }));
  const le = correlations(legacy);
  assert.deepEqual(le.map(c => c.key), ['recovery_energyDay']);
  assert.ok(le[0].r > 0.9);
});

// ============================================================
// 19. earlyComparisons
// ============================================================

const OFF_SETTINGS = { ...SETTINGS, stepwise: false };

test('earlyComparisons: пустой и мусорный ввод → []', () => {
  assert.deepEqual(earlyComparisons([], SETTINGS), []);
  assert.deepEqual(earlyComparisons(null, SETTINGS), []);
  assert.deepEqual(earlyComparisons(undefined, SETTINGS), []);
  assert.deepEqual(earlyComparisons([{}], SETTINGS), []);
  // Мало ночей: ни одна группа не набирает 3 → [].
  const two = [
    manualNight(addDays(REF, -1), 45, 60, 540, { morning: { recovery: 2 }, evening: { stress: 4 } }),
    manualNight(REF, 105, 120, 540, { morning: { recovery: 5 }, evening: { stress: 1 } }),
  ];
  assert.deepEqual(earlyComparisons(two, OFF_SETTINGS), []);
});

test('earlyComparisons: bed_sleep по ступени и медианный fallback', () => {
  // stepwise:false → цель отбоя 00:45, targetBedRel = 405.
  const nights = [
    ...Array.from({ length: 3 }, (_, i) =>
      syntheticNight(addDays(REF, -(5 - i)), 45, 15, 480)),
    ...Array.from({ length: 3 }, (_, i) =>
      syntheticNight(addDays(REF, -(2 - i)), 105, 15, 420)),
  ];
  const before = JSON.stringify(nights);
  const res = earlyComparisons(nights, OFF_SETTINGS);
  assert.equal(JSON.stringify(nights), before, 'входной массив не мутирован');
  assert.equal(res.length, 1);
  const c = res[0];
  assert.equal(c.key, 'bed_sleep');
  assert.equal(c.title, 'Отбой и длительность сна');
  assert.equal(c.aCount, 3);
  assert.equal(c.bCount, 3);
  assert.equal(
    c.text,
    'Лёг до ступени (00:45): сон в среднем 8 ч (3 ночи). Позже ступени: 7 ч (3).',
  );

  // Fallback: все ночи позже ступени (targetBedRel 405) → делим по медиане bedRel.
  // bedRel: 450,480,510,540,570,600 → медиана 525 → 02:45.
  const lateBedRels = [450, 480, 510, 540, 570, 600];
  const sleeps = [500, 490, 480, 460, 450, 440];
  const late = lateBedRels.map((rel, i) =>
    syntheticNight(addDays(REF, -(5 - i)), (rel + 1080) % 1440, 15, sleeps[i]));
  const resLate = earlyComparisons(late, OFF_SETTINGS);
  assert.equal(resLate.length, 1);
  const lc = resLate[0];
  assert.equal(lc.key, 'bed_sleep');
  assert.equal(lc.aCount, 3);
  assert.equal(lc.bCount, 3);
  assert.equal(
    lc.text,
    'Лёг раньше обычного (до 02:45): сон в среднем 8 ч 10 мин (3 ночи). Лёг позже обычного: 7 ч 30 мин (3).',
  );
});

test('earlyComparisons: screen_recovery с порогами 30/60 и медианным fallback', () => {
  const mk = (screens, recs) => screens.map((s, i) =>
    syntheticNight(addDays(REF, -(5 - i)), 45, 15, 480, {
      morning: { recovery: recs[i] },
      evening: { screenMin: s },
    }));

  const normal = mk([10, 20, 30, 60, 90, 120], [5, 4, 5, 2, 1, 2]);
  const res = earlyComparisons(normal, OFF_SETTINGS);
  assert.equal(res.length, 1);
  const c = res[0];
  assert.equal(c.key, 'screen_recovery');
  assert.equal(c.title, 'Экран перед сном и восстановление');
  assert.equal(c.aCount, 3);
  assert.equal(c.bCount, 3);
  assert.equal(
    c.text,
    'Экран до 30 мин: восстановление в среднем 4,7 из 5 (3 ночи). Экран от 1 часа: 1,7 из 5 (3).',
  );

  // Нет ночей <= 30 → fallback по медиане screenMin (60,70,80,90,40,50 → медиана 65).
  const fallback = mk([40, 50, 60, 70, 80, 90], [5, 4, 4, 2, 2, 1]);
  const fres = earlyComparisons(fallback, OFF_SETTINGS);
  assert.equal(fres.length, 1);
  const fc = fres[0];
  assert.equal(fc.key, 'screen_recovery');
  assert.equal(fc.aCount, 3);
  assert.equal(fc.bCount, 3);
  assert.equal(
    fc.text,
    'Экран меньше обычного (≤ 65 мин): восстановление в среднем 4,3 из 5 (3 ночи). Экран больше обычного: 1,7 из 5 (3).',
  );
});

test('earlyComparisons: телефон, кофеин, стресс, дневной сон и алкоголь — порядок и тексты', () => {
  const first = [0, 1, 2].map(i =>
    syntheticNight(addDays(REF, -(5 - i)), 45, 15, 480, {
      morning: { recovery: [4, 4, 5][i], phoneNight: 0 },
      evening: { caffeine: 0, stress: 2, napMin: 0, alcohol: 0 },
    }));
  const second = [0, 1, 2].map(i =>
    syntheticNight(addDays(REF, -(2 - i)), 45, 45, 480, {
      morning: { recovery: [2, 2, 1][i], phoneNight: i === 2 ? null : 2 },
      evening: { caffeine: 1, stress: 4, napMin: 30, alcohol: 1 },
      ...(i === 2 ? { events: [{ type: 'phone' }] } : {}),
    }));
  const nights = [...first, ...second];

  const res = earlyComparisons(nights, OFF_SETTINGS);
  assert.deepEqual(
    res.map(c => c.key),
    ['phone_recovery', 'caffeine_latency', 'stress_recovery', 'nap_recovery', 'alcohol_recovery'],
  );

  const byKey = Object.fromEntries(res.map(c => [c.key, c]));
  for (const c of res) {
    assert.equal(c.aCount, 3);
    assert.equal(c.bCount, 3);
  }
  assert.equal(byKey.phone_recovery.title, 'Ночной телефон и восстановление');
  assert.equal(
    byKey.phone_recovery.text,
    'Без ночного телефона: восстановление в среднем 4,3 из 5 (3 ночи). С телефоном ночью: 1,7 из 5 (3).',
  );
  assert.equal(byKey.caffeine_latency.title, 'Кофеин после 16:00 и засыпание');
  assert.equal(
    byKey.caffeine_latency.text,
    'Без кофеина после 16:00: засыпание в среднем 15 мин (3 ночи). С кофеином: 45 мин (3).',
  );
  assert.equal(byKey.stress_recovery.title, 'Стресс за день и восстановление');
  assert.equal(
    byKey.stress_recovery.text,
    'Стресс 1–2: восстановление в среднем 4,3 из 5 (3 ночи). Стресс 4–5: 1,7 из 5 (3).',
  );
  assert.equal(byKey.nap_recovery.title, 'Дневной сон и восстановление');
  assert.equal(
    byKey.nap_recovery.text,
    'Без дневного сна: восстановление в среднем 4,3 из 5 (3 ночи). С дневным сном: 1,7 из 5 (3).',
  );
  assert.equal(byKey.alcohol_recovery.title, 'Алкоголь вечером и восстановление');
  assert.equal(
    byKey.alcohol_recovery.text,
    'Без алкоголя: восстановление в среднем 4,3 из 5 (3 ночи). С алкоголем: 1,7 из 5 (3).',
  );

  // Одна ночь с телефоном в группе B → сравнение не показывается (нужно ≥ 3 в обеих).
  const sparsePhone = nights.map((n, i) => {
    if (i < 3) return n;
    const copy = { ...n, morning: { recovery: n.morning.recovery, phoneNight: 0 } };
    return copy;
  });
  const sparseRes = earlyComparisons(sparsePhone, OFF_SETTINGS);
  assert.ok(!sparseRes.some(c => c.key === 'phone_recovery'));
});

// ============================================================
// 20. buildAdvice и фокус: новые поля
// ============================================================

test('buildAdvice: карточка «Восстановление: …» по полю recovery, без старых заголовков', () => {
  const nights = Array.from({ length: 7 }, (_, i) =>
    manualNight(addDays(REF, -(6 - i)), 45, 55, 540, {
      morning: { recovery: 2, mood: 3 },
      evening: { stress: 2, screenMin: 10, mood: 2, napMin: 0, energyDay: 3 },
    }));
  const cards = buildAdvice(nights, SETTINGS, REF);
  const titles = cards.map(c => c.title);
  assert.ok(titles.includes('Восстановление: 2,0 из 5'), titles.join(', '));
  assert.ok(!titles.some(t => /Оценка качества/.test(t)), 'старого заголовка про качество быть не должно');
  assert.ok(!cards.some(c => c.title.startsWith('Оценка качества сна')));
  const card = cards.find(c => c.title === 'Восстановление: 2,0 из 5');
  assert.match(
    card.text,
    /^Средняя за 7 дней\. Посмотри, что стоит перед сном: экран, кофеин после обеда, тяжёлая еда или недосып\. Начни с одного изменения за раз\.$/,
  );
});

test('buildAdvice: «Экран перед сном» упоминает связь с длительностью сна (screen_sleep)', () => {
  const screen = Array.from({ length: 14 }, (_, i) => i * 10);
  const nights = screen.map((s, i) => {
    const date = addDays(REF, -(13 - i));
    const sleepMin = 560 - i * 4;
    const sleepClock = 23 * 60 + 10;
    const wakeClock = (sleepClock + sleepMin) % 1440;
    return manualNight(date, 23 * 60, sleepClock, wakeClock, { evening: { screenMin: s } });
  });
  const corrs = correlations(nights, SETTINGS);
  assert.ok(corrs.some(c => c.key === 'screen_sleep' && !c.preliminary));
  const cards = buildAdvice(nights, SETTINGS, REF);
  const card = cards.find(c => c.title === 'Экран перед сном');
  assert.ok(card, cards.map(c => c.title).join(', '));
  assert.match(card.text, /По твоим записям это уже связано с длительностью сна — проверь экспериментом\./);
});

test('computeFocusResult: medianRecovery, self-report phoneNight, deltas.recovery', () => {
  const focus = { key: 'screen_off', startDate: '2026-12-08', endDate: '2026-12-14' };
  const base = [
    syntheticNight('2026-12-05', 45, 15, 480, { morning: { recovery: 2, phoneNight: 0 } }),
    syntheticNight('2026-12-06', 45, 15, 480, { morning: { recovery: 3, phoneNight: 1 } }),
    syntheticNight('2026-12-07', 45, 15, 480, { morning: { recovery: 4, phoneNight: 0 } }),
  ];
  const exp = [
    syntheticNight('2026-12-08', 45, 15, 480, { morning: { recovery: 4, phoneNight: 0 } }),
    syntheticNight('2026-12-09', 45, 15, 480, { morning: { recovery: 5, phoneNight: 2 } }),
    syntheticNight('2026-12-10', 45, 15, 480, { morning: { recovery: 4, phoneNight: 3 } }),
    syntheticNight('2026-12-11', 45, 15, 480, { morning: { recovery: 4 } }),
  ];

  const res = computeFocusResult(focus, [...base, ...exp], '2026-12-11');
  assert.equal(res.baseline.medianRecovery, 3);
  assert.equal(res.baseline.medianQuality, 3, 'legacy-алиас medianQuality');
  assert.equal(res.experiment.medianRecovery, 4);
  assert.equal(res.experiment.medianQuality, 4);
  assert.equal(res.baseline.phoneNights, 1, 'phoneNights учитывает self-report phoneNight');
  assert.equal(res.experiment.phoneNights, 2);
  assert.equal(res.deltas.recovery, 1);
  assert.equal(res.deltas.quality, 1, 'legacy-алиас quality в deltas');
  assert.equal(res.deltas.phoneNights, 1);
});

// ============================================================
// Константы
// ============================================================

test('константы MIN и DAY', () => {
  assert.equal(MIN, 60000);
  assert.equal(DAY, 86400000);
});
