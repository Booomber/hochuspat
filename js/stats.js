// Чистые функции: время, метрики сна, статистика, корреляции, советы.
// Ничего не знают о DOM и localStorage — их можно тестировать в Node.

export const MIN = 60000;
export const DAY = 86400000;

export function pad2(n) { return String(n).padStart(2, '0'); }

export function toLocalDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseLocalDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(dateStr, n) {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + n);
  return toLocalDate(d);
}

export function hhmmToMin(s) {
  const [h, m] = String(s).split(':').map(Number);
  return (h * 60 + m) || 0;
}

export function minToHhmm(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

export function clockOf(iso) {
  const d = iso instanceof Date ? iso : new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}

export function fmtClock(min) { return minToHhmm(min); }

export function fmtDur(min) {
  const m = Math.max(0, Math.round(Math.abs(min)));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} мин`;
  if (r === 0) return `${h} ч`;
  return `${h} ч ${r} мин`;
}

export function fmtDurSigned(min) {
  const m = Math.round(min);
  const sign = m > 0 ? '+' : m < 0 ? '−' : '';
  return sign + fmtDur(Math.abs(m));
}

export function fmtDec(x, digits = 1) {
  return Number(x).toFixed(digits).replace('.', ',');
}

export const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
export const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

export function fmtDate(dateStr) {
  const d = parseLocalDate(dateStr);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function fmtDateShort(dateStr) {
  const d = parseLocalDate(dateStr);
  return `${WEEKDAYS[d.getDay()]}, ${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}`;
}

export function plural(n, forms) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
  return forms[2];
}

// ---------- Цель сна ----------

export function targetBedtimeMin(settings) {
  return (((hhmmToMin(settings.targetWake) - settings.sleepNeedMin - settings.latencyBufferMin) % 1440) + 1440) % 1440;
}

// Ближайший подъём в wakeClockMin строго после bedAt.
export function expectedWakeDate(bedAt, wakeClockMin) {
  const w = new Date(bedAt);
  w.setHours(Math.floor(wakeClockMin / 60), wakeClockMin % 60, 0, 0);
  if (w.getTime() <= bedAt.getTime()) w.setDate(w.getDate() + 1);
  return w;
}

// Разница часов по модулю суток: >0 — a позже b, <0 — раньше.
export function signedClockDiff(a, b) {
  let d = (a - b + 1440) % 1440;
  if (d > 720) d -= 1440;
  return d;
}

// ---------- Сборка времён ночи ----------

// Ручной ввод / редактирование: dateStr — дата утра (подъёма).
export function buildManualTimes(dateStr, bedClock, sleepClock, wakeClock) {
  const wakeAt = parseLocalDate(dateStr);
  wakeAt.setHours(Math.floor(wakeClock / 60), wakeClock % 60, 0, 0);

  let bedAt = parseLocalDate(dateStr);
  bedAt.setDate(bedAt.getDate() - 1);
  bedAt.setHours(Math.floor(bedClock / 60), bedClock % 60, 0, 0);
  // Если «лёг в 00:30», а подъём в 09:00 — это уже сегодняшняя ночь, а не прошлые сутки.
  if (wakeAt.getTime() - bedAt.getTime() > 20 * 3600000) {
    bedAt = new Date(bedAt.getTime() + DAY);
  }

  let sleepAt = new Date(bedAt);
  sleepAt.setHours(Math.floor(sleepClock / 60), sleepClock % 60, 0, 0);
  if (sleepAt.getTime() < bedAt.getTime()) sleepAt = new Date(sleepAt.getTime() + DAY);

  return { bedAt: bedAt.toISOString(), sleepAt: sleepAt.toISOString(), wakeAt: wakeAt.toISOString() };
}

// Завершение активной сессии: часы подъёма/засыпания + «сейчас».
export function buildSessionTimes(active, wakeClock, sleepClock, now = new Date()) {
  const bedAt = new Date(active.bedAt);

  let wakeAt = parseLocalDate(active.date);
  wakeAt.setHours(Math.floor(wakeClock / 60), wakeClock % 60, 0, 0);
  // Если дата «ночи» оказалась в будущем (лёг под утро) — переносим на сутки назад.
  if (wakeAt.getTime() > now.getTime() + 15 * MIN) wakeAt = new Date(wakeAt.getTime() - DAY);
  if (wakeAt.getTime() <= bedAt.getTime()) wakeAt = new Date(wakeAt.getTime() + DAY);

  let sleepAt = new Date(bedAt);
  sleepAt.setHours(Math.floor(sleepClock / 60), sleepClock % 60, 0, 0);
  if (sleepAt.getTime() < bedAt.getTime()) sleepAt = new Date(sleepAt.getTime() + DAY);

  return { bedAt: bedAt.toISOString(), sleepAt: sleepAt.toISOString(), wakeAt: wakeAt.toISOString() };
}

export function validateTimes({ bedAt, sleepAt, wakeAt }) {
  const b = new Date(bedAt).getTime();
  const s = new Date(sleepAt).getTime();
  const w = new Date(wakeAt).getTime();
  if (!(w > s)) return 'Подъём должен быть позже времени засыпания';
  if (!(s >= b)) return 'Засыпание не может быть раньше, чем ты лёг';
  if (w - b > 24 * 3600000) return 'Слишком долго: проверь дату и время';
  if (w - b < 15 * MIN) return 'Слишком короткая ночь: проверь время';
  return null;
}

// ---------- Метрики ночи ----------

function numOrNull(x) {
  if (x === null || x === undefined || x === '') return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
}

function numOrZero(x) {
  if (x === null || x === undefined || x === '') return 0;
  const v = Number(x);
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

function median(values) {
  const v = values
    .filter(x => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x)))
    .map(Number)
    .sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

export function morningRecovery(n) {
  const m = n && n.morning;
  if (!m || typeof m !== 'object') return null;
  return numOrNull(m.recovery ?? m.quality);
}

export function eveningEnergyDay(n) {
  const e = n && n.evening;
  const m = n && n.morning;
  const raw = (e && typeof e === 'object' ? e.energyDay : undefined) ?? (m && typeof m === 'object' ? m.energy : undefined);
  return numOrNull(raw);
}

export function nightPhoneLevel(n) {
  const events = n && Array.isArray(n.events) ? n.events : [];
  const hasPhoneEvent = events.some(e => e && e.type === 'phone');
  const raw = n && n.morning && typeof n.morning === 'object' ? numOrNull(n.morning.phoneNight) : null;
  const self = raw === null ? 0 : clamp(Math.round(raw), 0, 3);
  return Math.max(hasPhoneEvent ? 1 : 0, self);
}

export function nightMetrics(n) {
  const bed = new Date(n.bedAt);
  const sleep = new Date(n.sleepAt);
  const wake = new Date(n.wakeAt);
  const timeInBed = Math.max(0, (wake - bed) / MIN);
  const latency = Math.max(0, (sleep - bed) / MIN);
  const rawSleepMin = Math.max(0, (wake - sleep) / MIN);
  const rawWaso = n.morning && typeof n.morning === 'object' ? n.morning.wasoMin : undefined;
  const hasWaso = rawWaso !== undefined && rawWaso !== null && rawWaso !== '';
  const wasoMin = hasWaso ? numOrZero(rawWaso) : 0;
  const sleepMin = Math.max(0, rawSleepMin - wasoMin);
  const efficiency = timeInBed > 0 ? Math.min(100, (sleepMin / timeInBed) * 100) : 0;
  const events = Array.isArray(n.events) ? n.events : [];
  return {
    timeInBed,
    latency,
    rawSleepMin,
    wasoMin,
    hasWaso,
    sleepMin,
    efficiency,
    bedClock: clockOf(bed),
    sleepClock: clockOf(sleep),
    wakeClock: clockOf(wake),
    bedRel: ((clockOf(bed) - 18 * 60 + 1440) % 1440), // минут после 18:00
    awakenings: events.filter(e => e.type === 'awake' || e.type === 'phone').length,
    phoneEvents: events.filter(e => e.type === 'phone').length,
    recovery: morningRecovery(n),
    energyDay: eveningEnergyDay(n),
    phoneNightLevel: nightPhoneLevel(n),
  };
}

// ---------- Круговая статистика времени ----------

export function circularMean(mins) {
  const v = mins.filter(m => Number.isFinite(m));
  if (!v.length) return null;
  let s = 0, c = 0;
  for (const m of v) {
    const a = (m / 1440) * Math.PI * 2;
    s += Math.sin(a);
    c += Math.cos(a);
  }
  s /= v.length;
  c /= v.length;
  let a = Math.atan2(s, c);
  if (a < 0) a += Math.PI * 2;
  return (a / (Math.PI * 2)) * 1440;
}

export function circularStd(mins) {
  const v = mins.filter(m => Number.isFinite(m));
  if (v.length < 2) return 0;
  let s = 0, c = 0;
  for (const m of v) {
    const a = (m / 1440) * Math.PI * 2;
    s += Math.sin(a);
    c += Math.cos(a);
  }
  const n = v.length;
  const R = Math.min(1, Math.hypot(s / n, c / n));
  if (R < 0.05) return 720;
  const rad = Math.sqrt(-2 * Math.log(R));
  return Math.min(720, (rad / (Math.PI * 2)) * 1440);
}

// ---------- Сводка за период ----------

export function summarize(nights, days, targetSleepMin, refDateStr) {
  const from = addDays(refDateStr, -(days - 1));
  const list = nights
    .filter(n => n.date >= from && n.date <= refDateStr)
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const rows = list.map(n => ({ n, m: nightMetrics(n) }));
  const count = rows.length;

  const avg = arr => {
    const v = arr.filter(x => x !== null && x !== undefined && Number.isFinite(x));
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };

  const pick = fn => rows.map(r => numOrNull(fn(r.n)));
  const bedClocks = rows.map(r => r.m.bedClock);
  const wakeClocks = rows.map(r => r.m.wakeClock);
  const sleepClocks = rows.map(r => r.m.sleepClock);

  const stdBed = count >= 2 ? circularStd(bedClocks) : null;
  const stdWake = count >= 2 ? circularStd(wakeClocks) : null;
  const consistency = count >= 2
    ? Math.max(0, Math.min(100, Math.round(100 - (stdBed * 0.5 + stdWake * 1.0))))
    : null;
  const avgRecovery = avg(rows.map(r => r.m.recovery));
  const avgEnergyDay = avg(rows.map(r => r.m.energyDay));
  const phoneNights = rows.filter(r => r.m.phoneNightLevel >= 1).length;

  return {
    count,
    days,
    from,
    to: refDateStr,
    rows,
    avgSleepMin: avg(rows.map(r => r.m.sleepMin)),
    avgTimeInBed: avg(rows.map(r => r.m.timeInBed)),
    avgLatency: avg(rows.map(r => r.m.latency)),
    avgEfficiency: avg(rows.map(r => r.m.efficiency)),
    avgBedClock: circularMean(bedClocks),
    avgWakeClock: circularMean(wakeClocks),
    avgSleepClock: circularMean(sleepClocks),
    stdBedMin: stdBed,
    stdWakeMin: stdWake,
    consistency,
    debtMin: count ? rows.reduce((acc, r) => acc + (targetSleepMin - r.m.sleepMin), 0) : null,
    shortfallMin: count ? rows.reduce((acc, r) => acc + Math.max(0, targetSleepMin - r.m.sleepMin), 0) : null,
    avgRecovery,
    avgEnergyDay,
    avgPhoneNights: count ? phoneNights : null,
    avgQuality: avgRecovery,
    avgMoodMorning: avg(pick(n => n.morning && n.morning.mood)),
    avgEnergy: avgEnergyDay,
    avgMoodEvening: avg(pick(n => n.evening && n.evening.mood)),
    avgStress: avg(pick(n => n.evening && n.evening.stress)),
    avgScreenMin: avg(pick(n => n.evening && n.evening.screenMin)),
    avgNapMin: avg(pick(n => n.evening && n.evening.napMin)),
  };
}

// ---------- Ступенчатая цель отбоя ----------

export const BASELINE_NIGHTS = 5;
export const STEP_MIN = 15;
export const GOOD_STREAK = 3;
export const BAD_STREAK = 2;
export const LATENCY_GOOD = 30;
export const SE_GOOD_WASO = 85;
export const SE_GOOD_NO_WASO = 90;
export const MIN_WINDOW = 360;
export const MAX_WINDOW = 495;

const DEFAULT_SETTINGS = { targetWake: '09:00', sleepNeedMin: 480, latencyBufferMin: 15 };

function normalizeSettings(settings) {
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

function roundTo15(x) {
  return Math.round(x / STEP_MIN) * STEP_MIN;
}

function isValidNight(n) {
  if (!n || typeof n.date !== 'string' || !n.bedAt || !n.sleepAt || !n.wakeAt) return false;
  return Number.isFinite(new Date(n.bedAt).getTime())
    && Number.isFinite(new Date(n.sleepAt).getTime())
    && Number.isFinite(new Date(n.wakeAt).getTime());
}

function modClock(min) {
  return ((min % 1440) + 1440) % 1440;
}

export function computeStepPlan(nights, settings, refDateStr) {
  const st = normalizeSettings(settings);
  const finalAnchorClock = hhmmToMin(st.targetWake);
  const finalWindowMin = st.sleepNeedMin + st.latencyBufferMin;
  const finalBedClock = targetBedtimeMin(st);

  if (st.stepwise === false) {
    return {
      enabled: false,
      phase: 'off',
      anchorClock: finalAnchorClock,
      windowMin: finalWindowMin,
      bedClock: finalBedClock,
      finalAnchorClock,
      finalBedClock,
      finalWindowMin,
      baselineNeed: BASELINE_NIGHTS,
      baselineCount: 0,
      stepIndex: 0,
      totalSteps: 0,
      nightsGoodStreak: 0,
      nightsBadStreak: 0,
      nightsToNext: GOOD_STREAK,
      nightsToBack: BAD_STREAK,
      inStepNights: 0,
      atInitial: true,
      lastNightGood: null,
      initialAnchor: finalAnchorClock,
      initialWindow: finalWindowMin,
    };
  }

  // Отсортированная копия валидных ночей — входной массив не мутируем.
  const sorted = (Array.isArray(nights) ? nights : [])
    .filter(isValidNight)
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const base = sorted.slice(0, BASELINE_NIGHTS);
  const baselineCount = Math.min(BASELINE_NIGHTS, sorted.length);

  let initialAnchor = finalAnchorClock;
  let initialWindow = finalWindowMin;
  let totalSteps = 0;

  if (base.length > 0) {
    const wakeAdj = base.map(n => {
      const w = clockOf(n.wakeAt);
      return w < 240 ? w + 1440 : w;
    });
    const medianWake = modClock(median(wakeAdj));
    const medianTst = median(base.map(n => nightMetrics(n).sleepMin));

    initialWindow = clamp(roundTo15(medianTst + 30), MIN_WINDOW, MAX_WINDOW);
    initialWindow = Math.max(Math.min(initialWindow, finalWindowMin), Math.min(MIN_WINDOW, finalWindowMin));

    const lateWake = signedClockDiff(medianWake, finalAnchorClock);
    if (lateWake > 30) {
      initialAnchor = Math.max(
        finalAnchorClock + STEP_MIN,
        Math.floor((medianWake - 30) / STEP_MIN) * STEP_MIN,
      );
    } else {
      initialAnchor = finalAnchorClock;
    }

    const anchorSteps = Math.max(0, Math.round((initialAnchor - finalAnchorClock) / STEP_MIN));
    const windowSteps = Math.max(0, Math.round((finalWindowMin - initialWindow) / STEP_MIN));
    totalSteps = anchorSteps + windowSteps;
  }

  const initialBed = modClock(initialAnchor - initialWindow);

  if (sorted.length < BASELINE_NIGHTS) {
    return {
      enabled: true,
      phase: 'baseline',
      baselineNeed: BASELINE_NIGHTS,
      baselineCount,
      anchorClock: initialAnchor,
      windowMin: initialWindow,
      bedClock: initialBed,
      finalAnchorClock,
      finalBedClock,
      finalWindowMin,
      stepIndex: 0,
      totalSteps,
      nightsGoodStreak: 0,
      nightsBadStreak: 0,
      nightsToNext: GOOD_STREAK,
      nightsToBack: BAD_STREAK,
      inStepNights: 0,
      atInitial: true,
      lastNightGood: null,
      initialAnchor,
      initialWindow,
    };
  }

  let anchor = initialAnchor;
  let windowMin = initialWindow;
  let goodStreak = 0;
  let badStreak = 0;
  let stepsTaken = 0;
  let inStepNights = 0;
  let lastNightGood = null;

  for (const n of sorted.slice(BASELINE_NIGHTS)) {
    const m = nightMetrics(n);
    const isGood = m.latency <= LATENCY_GOOD
      && m.efficiency >= (m.hasWaso ? SE_GOOD_WASO : SE_GOOD_NO_WASO);
    const isBad = m.latency > LATENCY_GOOD;

    if (isGood) {
      goodStreak++;
      badStreak = 0;
    } else if (isBad) {
      badStreak++;
      goodStreak = 0;
    } else {
      goodStreak = 0;
      badStreak = 0;
    }

    inStepNights++;

    if (goodStreak >= GOOD_STREAK && stepsTaken < totalSteps) {
      if (anchor > finalAnchorClock) {
        anchor -= STEP_MIN;
      } else if (windowMin < finalWindowMin) {
        windowMin += STEP_MIN;
      }
      stepsTaken++;
      goodStreak = 0;
      badStreak = 0;
      inStepNights = 0;
    } else if (badStreak >= BAD_STREAK && stepsTaken > 0) {
      if (windowMin > initialWindow) {
        windowMin -= STEP_MIN;
      } else if (anchor < initialAnchor) {
        anchor += STEP_MIN;
      }
      stepsTaken--;
      goodStreak = 0;
      badStreak = 0;
      inStepNights = 0;
    }

    lastNightGood = isGood;
  }

  const bedClock = modClock(anchor - windowMin);
  const phase = stepsTaken >= totalSteps ? 'final' : 'stepping';

  return {
    enabled: true,
    phase,
    baselineNeed: BASELINE_NIGHTS,
    baselineCount,
    anchorClock: anchor,
    windowMin,
    bedClock,
    finalAnchorClock,
    finalBedClock,
    finalWindowMin,
    stepIndex: stepsTaken,
    totalSteps,
    nightsGoodStreak: goodStreak,
    nightsBadStreak: badStreak,
    nightsToNext: GOOD_STREAK - goodStreak,
    nightsToBack: BAD_STREAK - badStreak,
    inStepNights,
    atInitial: stepsTaken === 0,
    lastNightGood,
    initialAnchor,
    initialWindow,
  };
}

// ---------- Корреляции ----------

export function pearson(xs, ys) {
  const pairs = [];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    if (x !== null && x !== undefined && y !== null && y !== undefined && Number.isFinite(x) && Number.isFinite(y)) {
      pairs.push([x, y]);
    }
  }
  const n = pairs.length;
  if (n < 3) return null;
  let sx = 0, sy = 0;
  for (const [x, y] of pairs) { sx += x; sy += y; }
  const mx = sx / n, my = sy / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pairs) {
    const dx = x - mx, dy = y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx === 0 || syy === 0) return { r: 0, n: 0 };
  return { r: sxy / Math.sqrt(sxx * syy), n };
}

export const CORR_MIN_N = 10;
export const CORR_MIN_R = 0.6;
export const CORR_MAX_P = 0.01;
export const CORR_PRELIMINARY_N = 14;

function validPair(x, y) {
  return x !== null && x !== undefined && y !== null && y !== undefined
    && Number.isFinite(x) && Number.isFinite(y);
}

function averageRanks(values) {
  const n = values.length;
  const idx = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const res = new Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[idx[j + 1]] === values[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) res[idx[k]] = avg;
    i = j + 1;
  }
  return res;
}

export function spearman(xs, ys) {
  const pairs = [];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    if (validPair(x, y)) pairs.push([x, y]);
  }
  const n = pairs.length;
  if (n < 3) return null;
  const xv = pairs.map(p => p[0]);
  const yv = pairs.map(p => p[1]);
  if (xv.every(v => v === xv[0]) || yv.every(v => v === yv[0])) return null;
  const rx = averageRanks(xv);
  const ry = averageRanks(yv);
  const c = pearson(rx, ry);
  if (!c || !c.n) return null;
  return { r: c.r, n };
}

function logGamma(x) {
  const cof = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}

function betacf(a, b, x) {
  const MAXIT = 300;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b)
    + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
  return 1 - bt * betacf(b, a, 1 - x) / b;
}

export function corrPValue(r, n) {
  if (!Number.isFinite(r) || !Number.isFinite(n)) return 1;
  if (n < 3) return 1;
  const ar = Math.abs(r);
  if (ar === 1) return 0;
  if (ar > 1) return 1;
  const df = n - 2;
  const t = ar * Math.sqrt(df / (1 - ar * ar));
  const x = df / (df + t * t);
  return clamp(betai(df / 2, 0.5, x), 0, 1);
}

const SCREEN_GROUPS = [
  { label: 'Экран до 30 мин', test: q => q.x <= 30 },
  { label: 'Экран от 1 часа', test: q => q.x >= 60 },
];

const PHONE_GROUPS = [
  { label: 'Без ночного телефона', test: q => q.x === 0 },
  { label: 'С телефоном ночью', test: q => q.x >= 1 },
];

function bedGroups(settings) {
  const targetBedRel = ((targetBedtimeMin(settings) - 1080) % 1440 + 1440) % 1440;
  return [
    { label: 'Лёг до ступени', test: q => q.x <= targetBedRel },
    { label: 'Лёг на час позже ступени', test: q => q.x >= targetBedRel + 60 },
  ];
}

const STRESS_GROUPS = [
  { label: 'Стресс 1–2', test: q => q.x <= 2 },
  { label: 'Стресс 4–5', test: q => q.x >= 4 },
];

const CAFFEINE_GROUPS = [
  { label: 'Без кофеина после 16:00', test: q => q.x === 0 },
  { label: 'С кофеином после 16:00', test: q => q.x >= 1 },
];

const ALCOHOL_GROUPS = [
  { label: 'Без алкоголя', test: q => q.x === 0 },
  { label: 'С алкоголем', test: q => q.x >= 1 },
];

const NAP_GROUPS = [
  { label: 'Без дневного сна', test: q => q.x === 0 },
  { label: 'С дневным сном', test: q => q.x > 0 },
];

const fmtOutOf5 = v => `${fmtDec(v, 1)} из 5`;
const fmtMin = v => `${Math.round(v)} мин`;

const CORR_PAIRS = [
  {
    key: 'screen_recovery', x: 'Экран перед сном', y: 'Восстановление',
    xf: n => n.evening && n.evening.screenMin, yf: morningRecovery,
    ordinal: true, groups: () => SCREEN_GROUPS, fmtY: fmtOutOf5,
    pos: 'Чем больше экран перед сном, тем выше восстановление.',
    neg: 'Чем больше экран перед сном, тем ниже восстановление.',
  },
  {
    key: 'screen_latency', x: 'Экран перед сном', y: 'Засыпание',
    xf: n => n.evening && n.evening.screenMin, yf: n => nightMetrics(n).latency,
    ordinal: false, groups: () => SCREEN_GROUPS, fmtY: fmtMin,
    pos: 'Чем больше экран перед сном, тем дольше засыпаешь.',
    neg: 'Чем больше экран перед сном, тем быстрее засыпаешь.',
  },
  {
    key: 'screen_sleep', x: 'Экран перед сном', y: 'Длительность сна',
    xf: n => n.evening && n.evening.screenMin, yf: n => nightMetrics(n).sleepMin,
    ordinal: false, groups: () => SCREEN_GROUPS, fmtY: fmtDur,
    pos: 'Чем больше экран перед сном, тем дольше сон.',
    neg: 'Чем больше экран перед сном, тем короче сон.',
  },
  {
    key: 'phone_recovery', x: 'Ночной телефон', y: 'Восстановление',
    xf: nightPhoneLevel, yf: morningRecovery,
    ordinal: true, groups: () => PHONE_GROUPS, fmtY: fmtOutOf5,
    pos: 'С телефоном ночью восстановление выше.',
    neg: 'С телефоном ночью восстановление ниже.',
  },
  {
    key: 'phone_sleep', x: 'Ночной телефон', y: 'Длительность сна',
    xf: nightPhoneLevel, yf: n => nightMetrics(n).sleepMin,
    ordinal: false, groups: () => PHONE_GROUPS, fmtY: fmtDur,
    pos: 'С телефоном ночью сон дольше.',
    neg: 'С телефоном ночью сон короче.',
  },
  {
    key: 'bed_sleep', x: 'Время отбоя', y: 'Длительность сна',
    xf: n => nightMetrics(n).bedRel, yf: n => nightMetrics(n).sleepMin,
    ordinal: false, groups: bedGroups, fmtY: fmtDur,
    pos: 'Чем позже отбой, тем дольше сон.',
    neg: 'Чем позже отбой, тем короче сон.',
  },
  {
    key: 'bed_recovery', x: 'Время отбоя', y: 'Восстановление',
    xf: n => nightMetrics(n).bedRel, yf: morningRecovery,
    ordinal: true, groups: bedGroups, fmtY: fmtOutOf5,
    pos: 'Чем позже отбой, тем выше восстановление.',
    neg: 'Чем позже отбой, тем ниже восстановление.',
  },
  {
    key: 'stress_recovery', x: 'Стресс за день', y: 'Восстановление',
    xf: n => n.evening && n.evening.stress, yf: morningRecovery,
    ordinal: true, groups: () => STRESS_GROUPS, fmtY: fmtOutOf5,
    pos: 'Чем выше стресс, тем выше восстановление.',
    neg: 'Чем выше стресс за день, тем ниже восстановление.',
  },
  {
    key: 'stress_latency', x: 'Стресс за день', y: 'Засыпание',
    xf: n => n.evening && n.evening.stress, yf: n => nightMetrics(n).latency,
    ordinal: true, groups: () => STRESS_GROUPS, fmtY: fmtMin,
    pos: 'Чем выше стресс, тем дольше засыпаешь.',
    neg: 'Чем выше стресс, тем быстрее засыпаешь.',
  },
  {
    key: 'caffeine_recovery', x: 'Кофеин после 16:00', y: 'Восстановление',
    xf: n => n.evening && n.evening.caffeine, yf: morningRecovery,
    ordinal: true, groups: () => CAFFEINE_GROUPS, fmtY: fmtOutOf5,
    pos: 'С кофеином после 16:00 восстановление выше.',
    neg: 'С кофеином после 16:00 восстановление ниже.',
  },
  {
    key: 'caffeine_latency', x: 'Кофеин после 16:00', y: 'Засыпание',
    xf: n => n.evening && n.evening.caffeine, yf: n => nightMetrics(n).latency,
    ordinal: true, groups: () => CAFFEINE_GROUPS, fmtY: fmtMin,
    pos: 'С кофеином после 16:00 засыпаешь дольше.',
    neg: 'С кофеином после 16:00 засыпаешь быстрее.',
  },
  {
    key: 'alcohol_recovery', x: 'Алкоголь вечером', y: 'Восстановление',
    xf: n => n.evening && n.evening.alcohol, yf: morningRecovery,
    ordinal: true, groups: () => ALCOHOL_GROUPS, fmtY: fmtOutOf5,
    pos: 'С алкоголем вечером восстановление выше.',
    neg: 'С алкоголем вечером восстановление ниже.',
  },
  {
    key: 'moodE_moodM', x: 'Настроение вечером', y: 'Настроение утром',
    xf: n => n.evening && n.evening.mood, yf: n => n.morning && n.morning.mood,
    ordinal: true, groups: 'median', fmtY: fmtOutOf5,
    pos: 'Настроение утром следует за вечерним.',
    neg: 'Чем лучше настроение вечером, тем хуже утром.',
  },
  {
    key: 'sleep_recovery', x: 'Длительность сна', y: 'Восстановление',
    xf: n => nightMetrics(n).sleepMin, yf: morningRecovery,
    ordinal: true, groups: 'median', fmtY: fmtOutOf5,
    pos: 'Чем дольше сон, тем выше восстановление.',
    neg: 'Чем дольше сон, тем ниже восстановление.',
  },
  {
    key: 'sleep_energyDay', x: 'Длительность сна', y: 'Энергия за день',
    xf: n => nightMetrics(n).sleepMin, yf: eveningEnergyDay,
    ordinal: true, groups: 'median', fmtY: fmtOutOf5,
    pos: 'Чем дольше сон, тем больше энергии за день.',
    neg: 'Чем дольше сон, тем меньше энергии за день.',
  },
  {
    key: 'recovery_energyDay', x: 'Восстановление', y: 'Энергия за день',
    xf: morningRecovery, yf: eveningEnergyDay,
    ordinal: true, groups: 'median', fmtY: fmtOutOf5,
    pos: 'Чем лучше восстановление утром, тем больше энергии за день.',
    neg: 'Чем лучше восстановление утром, тем меньше энергии за день.',
  },
  {
    key: 'nap_recovery', x: 'Дневной сон', y: 'Восстановление',
    xf: n => n.evening && n.evening.napMin, yf: morningRecovery,
    ordinal: true, groups: () => NAP_GROUPS, fmtY: fmtOutOf5,
    pos: 'С дневным сном восстановление выше.',
    neg: 'С дневным сном восстановление ниже.',
  },
];

function buildGroups(pair, pairs, settings) {
  let defs = null;
  if (pair.groups === 'median') {
    if (!pairs.length) return null;
    const vals = pairs.map(q => q.x);
    const mn = Math.min(...vals);
    const mx = Math.max(...vals);
    if (mn === mx) return null;
    const med = median(vals);
    defs = [
      { label: `${pair.x} ниже обычного`, test: q => q.x <= med },
      { label: `${pair.x} выше обычного`, test: q => q.x > med },
    ];
  } else {
    defs = pair.groups(settings);
  }
  const groups = [];
  for (const d of defs) {
    const ys = pairs.filter(d.test).map(q => q.y);
    if (ys.length >= 3) {
      const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
      groups.push({ label: d.label, avg, avgText: pair.fmtY(avg), count: ys.length });
    }
  }
  return groups.length >= 2 ? groups : null;
}

export function correlations(nights, settings) {
  const st = normalizeSettings(settings);
  const list = Array.isArray(nights) ? nights : [];
  const res = [];
  for (const p of CORR_PAIRS) {
    const pairs = [];
    for (const n of list) {
      const x = p.xf(n);
      const y = p.yf(n);
      if (validPair(x, y)) pairs.push({ n, x, y });
    }
    const xs = pairs.map(q => q.x);
    const ys = pairs.map(q => q.y);
    const c = p.ordinal ? spearman(xs, ys) : pearson(xs, ys);
    if (!c || !c.n) continue;
    if (c.n < CORR_MIN_N || Math.abs(c.r) < CORR_MIN_R) continue;
    const pv = corrPValue(clamp(c.r, -1, 1), c.n);
    if (!(pv < CORR_MAX_P)) continue;
    res.push({
      key: p.key,
      x: p.x,
      y: p.y,
      r: c.r,
      n: c.n,
      p: pv,
      text: c.r > 0 ? p.pos : p.neg,
      strength: correlationStrength(c.r),
      preliminary: c.n < CORR_PRELIMINARY_N,
      groups: buildGroups(p, pairs, st),
    });
  }
  res.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  return res;
}

export function correlationStrength(r) {
  const a = Math.abs(r);
  if (a >= 0.7) return 'сильная';
  if (a >= 0.5) return 'заметная';
  return 'умеренная';
}

// ---------- Ранние сравнения по группам (пока correlations пуст) ----------

const NIGHT_FORMS = ['ночь', 'ночи', 'ночей'];

function avgOf(values) {
  const v = values.filter(x => x !== null && x !== undefined && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function pushRecoveryComparison(out, key, title, a, b, labelA, labelB) {
  if (a.length < 3 || b.length < 3) return;
  const avgA = avgOf(a.map(r => r.y));
  const avgB = avgOf(b.map(r => r.y));
  if (avgA === null || avgB === null) return;
  out.push({
    key,
    title,
    text: `${labelA}: восстановление в среднем ${fmtDec(avgA, 1)} из 5 (${a.length} ${plural(a.length, NIGHT_FORMS)}). ${labelB}: ${fmtDec(avgB, 1)} из 5 (${b.length}).`,
    aCount: a.length,
    bCount: b.length,
  });
}

export function earlyComparisons(nights, settings) {
  const list = Array.isArray(nights) ? nights : [];
  const items = [];
  for (const n of list) {
    if (!n || typeof n !== 'object' || !n.bedAt || !n.sleepAt || !n.wakeAt) continue;
    if (![n.bedAt, n.sleepAt, n.wakeAt].every(t => Number.isFinite(new Date(t).getTime()))) continue;
    items.push({ n, m: nightMetrics(n) });
  }
  if (!items.length) return [];
  const st = normalizeSettings(settings);
  const out = [];

  // 1. Отбой и длительность сна
  {
    const rows = items.map(({ m }) => ({ x: m.bedRel, y: m.sleepMin }));
    const plan = computeStepPlan(list, st);
    const targetRel = modClock(plan.bedClock - 1080);
    let a = rows.filter(r => r.x <= targetRel);
    let b = rows.filter(r => r.x > targetRel);
    let labelA = `Лёг до ступени (${fmtClock(plan.bedClock)})`;
    let labelB = 'Позже ступени';
    if (a.length < 3 || b.length < 3) {
      const med = median(rows.map(r => r.x));
      if (med !== null) {
        a = rows.filter(r => r.x <= med);
        b = rows.filter(r => r.x > med);
        labelA = `Лёг раньше обычного (до ${fmtClock(modClock(med + 1080))})`;
        labelB = 'Лёг позже обычного';
      }
    }
    if (a.length >= 3 && b.length >= 3) {
      const avgA = avgOf(a.map(r => r.y));
      const avgB = avgOf(b.map(r => r.y));
      if (avgA !== null && avgB !== null) {
        out.push({
          key: 'bed_sleep',
          title: 'Отбой и длительность сна',
          text: `${labelA}: сон в среднем ${fmtDur(avgA)} (${a.length} ${plural(a.length, NIGHT_FORMS)}). ${labelB}: ${fmtDur(avgB)} (${b.length}).`,
          aCount: a.length,
          bCount: b.length,
        });
      }
    }
  }

  // 2. Экран перед сном и восстановление
  {
    const rows = items
      .map(({ n }) => ({ x: numOrNull(n.evening && n.evening.screenMin), y: morningRecovery(n) }))
      .filter(r => r.x !== null && r.y !== null);
    let a = rows.filter(r => r.x <= 30);
    let b = rows.filter(r => r.x >= 60);
    let labelA = 'Экран до 30 мин';
    let labelB = 'Экран от 1 часа';
    if (a.length < 3 || b.length < 3) {
      const med = median(rows.map(r => r.x));
      if (med !== null) {
        a = rows.filter(r => r.x <= med);
        b = rows.filter(r => r.x > med);
        labelA = `Экран меньше обычного (≤ ${Math.round(med)} мин)`;
        labelB = 'Экран больше обычного';
      }
    }
    if (a.length >= 3 && b.length >= 3) {
      const avgA = avgOf(a.map(r => r.y));
      const avgB = avgOf(b.map(r => r.y));
      if (avgA !== null && avgB !== null) {
        out.push({
          key: 'screen_recovery',
          title: 'Экран перед сном и восстановление',
          text: `${labelA}: восстановление в среднем ${fmtDec(avgA, 1)} из 5 (${a.length} ${plural(a.length, NIGHT_FORMS)}). ${labelB}: ${fmtDec(avgB, 1)} из 5 (${b.length}).`,
          aCount: a.length,
          bCount: b.length,
        });
      }
    }
  }

  // 3. Ночной телефон и восстановление
  {
    const rows = items
      .map(({ n }) => ({ x: nightPhoneLevel(n), y: morningRecovery(n) }))
      .filter(r => r.y !== null);
    pushRecoveryComparison(
      out, 'phone_recovery', 'Ночной телефон и восстановление',
      rows.filter(r => r.x === 0), rows.filter(r => r.x >= 1),
      'Без ночного телефона', 'С телефоном ночью',
    );
  }

  // 4. Кофеин после 16:00 и засыпание
  {
    const rows = items
      .map(({ n, m }) => ({ x: numOrNull(n.evening && n.evening.caffeine), y: m.latency }))
      .filter(r => r.x !== null);
    const a = rows.filter(r => r.x === 0);
    const b = rows.filter(r => r.x >= 1);
    if (a.length >= 3 && b.length >= 3) {
      const avgA = avgOf(a.map(r => r.y));
      const avgB = avgOf(b.map(r => r.y));
      if (avgA !== null && avgB !== null) {
        out.push({
          key: 'caffeine_latency',
          title: 'Кофеин после 16:00 и засыпание',
          text: `Без кофеина после 16:00: засыпание в среднем ${Math.round(avgA)} мин (${a.length} ${plural(a.length, NIGHT_FORMS)}). С кофеином: ${Math.round(avgB)} мин (${b.length}).`,
          aCount: a.length,
          bCount: b.length,
        });
      }
    }
  }

  // 5. Стресс за день и восстановление
  {
    const rows = items
      .map(({ n }) => ({ x: numOrNull(n.evening && n.evening.stress), y: morningRecovery(n) }))
      .filter(r => r.x !== null && r.y !== null);
    pushRecoveryComparison(
      out, 'stress_recovery', 'Стресс за день и восстановление',
      rows.filter(r => r.x <= 2), rows.filter(r => r.x >= 4),
      'Стресс 1–2', 'Стресс 4–5',
    );
  }

  // 6. Дневной сон и восстановление
  {
    const rows = items
      .map(({ n }) => ({ x: numOrNull(n.evening && n.evening.napMin), y: morningRecovery(n) }))
      .filter(r => r.x !== null && r.y !== null);
    pushRecoveryComparison(
      out, 'nap_recovery', 'Дневной сон и восстановление',
      rows.filter(r => r.x === 0), rows.filter(r => r.x > 0),
      'Без дневного сна', 'С дневным сном',
    );
  }

  // 7. Алкоголь вечером и восстановление
  {
    const rows = items
      .map(({ n }) => ({ x: numOrNull(n.evening && n.evening.alcohol), y: morningRecovery(n) }))
      .filter(r => r.x !== null && r.y !== null);
    pushRecoveryComparison(
      out, 'alcohol_recovery', 'Алкоголь вечером и восстановление',
      rows.filter(r => r.x === 0), rows.filter(r => r.x >= 1),
      'Без алкоголя', 'С алкоголем',
    );
  }

  return out;
}

// ---------- Личные советы ----------

export function buildAdvice(nights, settings, refDateStr, plan = computeStepPlan(nights, settings, refDateStr)) {
  const targetSleep = settings.sleepNeedMin;
  const s7 = summarize(nights, 7, targetSleep, refDateStr);
  const s14 = summarize(nights, 14, targetSleep, refDateStr);
  const s = s7.count >= 3 ? s7 : s14;
  const periodName = s.days === 7 ? '7 дней' : 'две недели';
  const cards = [];

  if (plan.enabled && plan.phase === 'baseline') {
    return [{
      title: `Сбор базы: ${plan.baselineCount} из 5 ночей`,
      text: `Первые 5 ночей просто записывай сон без требований. Дальше отбой будет сдвигаться на 15 минут раньше после 3 хороших ночей подряд (засыпание ≤30 мин и эффективность ≥85–90%). Ориентир сейчас — отбой ${fmtClock(plan.bedClock)}, подъём ${fmtClock(plan.anchorClock)}.`,
    }];
  }

  if (s.count < 2) {
    return [{
      title: 'Нужно чуть больше данных',
      text: 'Отметь 3–4 ночи подряд — и здесь появятся личные наблюдения: насколько отбой отличается от цели, стабилен ли подъём, как влияет экран вечером.',
    }];
  }

  // a) Недобор или профицит сна за неделю
  if (s7.count >= 2 && s7.shortfallMin >= 60) {
    cards.push({
      title: 'Сон за неделю ниже ориентира',
      text: `За 7 дней по ${s7.count} ${plural(s7.count, ['ночи', 'ночей', 'ночей'])} не хватило ${fmtDur(s7.shortfallMin)} до ориентира ${fmtDur(targetSleep)}. Не отсыпайся радикально — иди по ступеням: сейчас отбой ${fmtClock(plan.bedClock)}, подъём ${fmtClock(plan.anchorClock)}.`,
    });
  } else if (s7.count >= 2 && s7.avgSleepMin > targetSleep + 30) {
    cards.push({
      title: 'Сон больше ориентира',
      text: `В среднем ${fmtDur(s7.avgSleepMin)} — на ${fmtDur(s7.avgSleepMin - targetSleep)} больше ориентира ${fmtDur(targetSleep)}. Если восстановление низкое, дело не в количестве.`,
    });
  }

  // b) Отбой относительно текущей ступени (или цели, если ступени выключены)
  if (s.avgBedClock !== null) {
    const ref = plan.bedClock;
    const diff = signedClockDiff(s.avgBedClock, ref);
    const stepWord = plan.enabled ? 'ступени' : 'цели';
    if (diff >= 25) {
      const next = plan.enabled && plan.phase !== 'final'
        ? ` Следующая ступень откроется после ${plan.nightsToNext} ${plural(plan.nightsToNext, ['хорошей ночи', 'хороших ночей', 'хороших ночей'])} подряд.`
        : '';
      const final = plan.enabled ? ` Финальная цель — отбой ${fmtClock(plan.finalBedClock)}.` : '';
      cards.push({
        title: `Отбой позже ${stepWord}`,
        text: `Средний отбой за ${periodName} — ${fmtClock(s.avgBedClock)}, это на ${fmtDur(diff)} позже текущей ${stepWord} (${fmtClock(ref)}).${next}${final}`,
      });
    } else if (diff <= -25) {
      cards.push({
        title: `Отбой раньше ${stepWord}`,
        text: `Средний отбой — ${fmtClock(s.avgBedClock)}, на ${fmtDur(-diff)} раньше ${stepWord} (${fmtClock(ref)}). Хороший запас — не сдвигай подъём сильно позже на выходных.`,
      });
    } else {
      cards.push({
        title: `Отбой близко к ${stepWord}`,
        text: `Средний отбой — ${fmtClock(s.avgBedClock)} при ${stepWord} ${fmtClock(ref)}. Ритм совпадает с планом — закрепляй.`,
      });
    }
  }

  // c) Регулярность подъёма
  if (s.stdWakeMin !== null) {
    if (s.stdWakeMin > 40) {
      cards.push({
        title: 'Подъём плавает',
        text: `Разброс подъёма — примерно ±${Math.round(s.stdWakeMin)} мин (${periodName}). Фиксированный подъём в ${fmtClock(plan.anchorClock)} семь дней в неделю — самый сильный рычаг: через несколько дней организм сам начнёт хотеть спать раньше.`,
      });
    } else {
      cards.push({
        title: 'Подъём стабильный',
        text: `Подъём держится в пределах ±${Math.max(5, Math.round(s.stdWakeMin))} мин (${periodName}) — это уже работает на тебя.`,
      });
    }
  }

  // d) Засыпание
  if (s.avgLatency !== null && s.avgLatency > 30) {
    cards.push({
      title: 'Засыпание дольше 30 минут',
      text: `От «лёг» до «уснул» в среднем ${Math.round(s.avgLatency)} мин (${periodName}). Правило 20 минут: не спится — встань, тусклый свет, без экрана, вернись, когда потянет в сон. И не лежи в кровати вне сна.`,
    });
  }

  // e) Низкая эффективность при нормальном засыпании
  if (s.avgEfficiency !== null && s.avgEfficiency < 85 && !(s.avgLatency > 45)) {
    cards.push({
      title: 'Эффективность сна ниже 85%',
      text: `${Math.round(s.avgEfficiency)}% (сон / время в постели) за ${periodName}. Чем дольше лежишь без сна, тем хуже закрепляется связь «кровать = сон». Ложись, когда действительно хочется спать.`,
    });
  }

  // f) Экран перед сном
  if (s.avgScreenMin !== null && s.avgScreenMin >= 45) {
    const corrs = correlations(nights, settings);
    const linkedParts = [];
    if (corrs.some(c => c.key === 'screen_recovery')) linkedParts.push('восстановлением');
    if (corrs.some(c => c.key === 'screen_sleep')) linkedParts.push('длительностью сна');
    if (corrs.some(c => c.key === 'screen_latency')) linkedParts.push('засыпанием');
    const extra = linkedParts.length
      ? ` По твоим записям это уже связано с ${linkedParts.join(', ')} — проверь экспериментом.`
      : '';
    cards.push({
      title: 'Экран перед сном',
      text: `В среднем ${fmtDur(s.avgScreenMin)} за экраном в последние два часа перед сном.${extra} Эксперимент на неделю: за 60 минут до отбоя телефон — на зарядку в другую комнату.`,
    });
  }

  // g) Стресс
  if (s.avgStress !== null && s.avgStress >= 3.5) {
    cards.push({
      title: `Стресс за день: ${fmtDec(s.avgStress, 1)} из 5`,
      text: 'Добавь 10 минут «выключения» до отбоя: выписать дела на завтра, медленное дыхание (вдох 4 с — выдох 6 с) или короткая прогулка.',
    });
  }

  // h) Восстановление
  if (s.avgRecovery !== null && s.avgRecovery <= 2.6) {
    cards.push({
      title: `Восстановление: ${fmtDec(s.avgRecovery, 1)} из 5`,
      text: `Средняя за ${periodName}. Посмотри, что стоит перед сном: экран, кофеин после обеда, тяжёлая еда или недосып. Начни с одного изменения за раз.`,
    });
  }

  if (!cards.length) {
    cards.push({
      title: 'Всё выглядит неплохо',
      text: 'Продолжай отмечать ночи — чем больше данных, тем точнее личные наблюдения.',
    });
  }
  return cards.slice(0, 6);
}

// ---------- Фокус на 7 ночей (n-of-1) ----------

export const FOCUS_PRESETS = [
  {
    key: 'screen_off',
    title: 'Телефон на зарядку в другой комнате',
    short: 'Телефон в другой комнате',
    desc: 'За 60 минут до отбоя телефон — на зарядку подальше от кровати.',
  },
  {
    key: 'wake_anchor',
    title: 'Подъём в 09:00 без исключений',
    short: 'Подъём в 09:00',
    desc: 'Вставать в 09:00 все 7 дней, даже после поздней ночи.',
  },
  {
    key: 'caffeine_cut',
    title: 'Без кофеина после 16:00',
    short: 'Без кофеина после 16:00',
    desc: 'Кофе, крепкий чай и энергетики — только до 16:00.',
  },
  {
    key: 'wind_down',
    title: '10 минут без экрана перед сном',
    short: '10 минут без экрана',
    desc: 'Перед сном — книга, дыхание или просто тишина без телефона.',
  },
  {
    key: 'nap_limit',
    title: 'Дневной сон не дольше 20 минут',
    short: 'Дневной сон до 20 минут',
    desc: 'И не позже 15:00. Лучше обойтись без него.',
  },
];

export function focusPreset(key) {
  return FOCUS_PRESETS.find(p => p.key === key) || null;
}

export function daysBetween(fromDate, toDate) {
  return Math.round((parseLocalDate(toDate) - parseLocalDate(fromDate)) / DAY);
}

function focusStatsOf(list) {
  const metrics = list.map(n => ({ n, m: nightMetrics(n) }));
  const recoveries = list
    .map(morningRecovery)
    .filter(v => v !== null && Number.isFinite(v));
  const medianRecovery = recoveries.length ? median(recoveries) : null;
  const bedClocks = list.map(n => modClock(clockOf(n.bedAt)));
  return {
    count: list.length,
    medianLatency: median(metrics.map(x => x.m.latency)),
    medianSleepMin: median(metrics.map(x => x.m.sleepMin)),
    medianEfficiency: median(metrics.map(x => x.m.efficiency)),
    medianRecovery,
    medianQuality: medianRecovery,
    medianBedClock: bedClocks.length ? modClock(median(bedClocks)) : null,
    phoneNights: metrics.filter(x => x.m.phoneNightLevel >= 1).length,
  };
}

export function computeFocusResult(focus, nights, refDateStr) {
  if (!focus) return null;
  const preset = focusPreset(focus.key) || { title: focus.key, short: focus.key, desc: '' };
  const startDate = focus.startDate;
  const endDate = focus.endDate;
  const list = Array.isArray(nights) ? nights : [];

  const elapsedNights = clamp(daysBetween(startDate, refDateStr) + 1, 0, 7);

  const experimentNights = list.filter(n => n.date >= startDate && n.date <= endDate);
  const expCount = experimentNights.length;
  const baseFrom = addDays(startDate, -7);
  const baseTo = addDays(startDate, -1);
  const baselineNights = list.filter(n => n.date >= baseFrom && n.date <= baseTo);

  const done = refDateStr > endDate || list.some(n => n.date === endDate);

  const followedCount = experimentNights.filter(n => n.focus && n.focus.key === focus.key && n.focus.followed === true).length;
  const notFollowedCount = experimentNights.filter(n => n.focus && n.focus.key === focus.key && n.focus.followed === false).length;
  const answeredCount = followedCount + notFollowedCount;

  const base = baselineNights.length ? focusStatsOf(baselineNights) : null;
  const exp = expCount ? focusStatsOf(experimentNights) : null;

  const enough = followedCount >= 5 && expCount >= 4 && baselineNights.length >= 3;

  let deltas = null;
  if (base && exp) {
    deltas = {
      latency: exp.medianLatency - base.medianLatency,
      sleepMin: exp.medianSleepMin - base.medianSleepMin,
      efficiency: exp.medianEfficiency - base.medianEfficiency,
      recovery: (exp.medianRecovery !== null && base.medianRecovery !== null)
        ? exp.medianRecovery - base.medianRecovery
        : null,
      quality: (exp.medianRecovery !== null && base.medianRecovery !== null)
        ? exp.medianRecovery - base.medianRecovery
        : null,
      phoneNights: exp.phoneNights - base.phoneNights,
      bedClock: signedClockDiff(exp.medianBedClock, base.medianBedClock),
    };
  }

  return {
    key: focus.key,
    preset,
    startDate,
    endDate,
    done,
    elapsedNights,
    experimentNightsCount: expCount,
    baselineNightsCount: baselineNights.length,
    followedCount,
    notFollowedCount,
    answeredCount,
    enough,
    baseline: base,
    experiment: exp,
    deltas,
  };
}
