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
  if (!(s >= b)) return 'Засыпание не может быть раньше, чем ты лёг(ла)';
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

export function nightMetrics(n) {
  const bed = new Date(n.bedAt);
  const sleep = new Date(n.sleepAt);
  const wake = new Date(n.wakeAt);
  const timeInBed = Math.max(0, (wake - bed) / MIN);
  const latency = Math.max(0, (sleep - bed) / MIN);
  const sleepMin = Math.max(0, (wake - sleep) / MIN);
  const efficiency = timeInBed > 0 ? Math.min(100, (sleepMin / timeInBed) * 100) : 0;
  const events = Array.isArray(n.events) ? n.events : [];
  return {
    timeInBed,
    latency,
    sleepMin,
    efficiency,
    bedClock: clockOf(bed),
    sleepClock: clockOf(sleep),
    wakeClock: clockOf(wake),
    bedRel: ((clockOf(bed) - 18 * 60 + 1440) % 1440), // минут после 18:00
    awakenings: events.filter(e => e.type === 'awake' || e.type === 'phone').length,
    phoneEvents: events.filter(e => e.type === 'phone').length,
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
    avgQuality: avg(pick(n => n.morning && n.morning.quality)),
    avgMoodMorning: avg(pick(n => n.morning && n.morning.mood)),
    avgEnergy: avg(pick(n => n.morning && n.morning.energy)),
    avgMoodEvening: avg(pick(n => n.evening && n.evening.mood)),
    avgStress: avg(pick(n => n.evening && n.evening.stress)),
    avgScreenMin: avg(pick(n => n.evening && n.evening.screenMin)),
    avgNapMin: avg(pick(n => n.evening && n.evening.napMin)),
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

const CORR_PAIRS = [
  {
    key: 'screen_quality', x: 'Экран вечером', y: 'Качество сна',
    xf: n => n.evening && n.evening.screenMin, yf: n => n.morning && n.morning.quality,
    pos: 'Чем больше экранного времени вечером, тем выше оценка сна.',
    neg: 'Чем больше экранного времени вечером, тем ниже оценка сна.',
  },
  {
    key: 'screen_latency', x: 'Экран вечером', y: 'Засыпание',
    xf: n => n.evening && n.evening.screenMin, yf: n => nightMetrics(n).latency,
    pos: 'Чем больше экран вечером, тем дольше засыпаешь.',
    neg: 'Чем больше экран вечером, тем быстрее засыпаешь.',
  },
  {
    key: 'screen_sleep', x: 'Экран вечером', y: 'Длительность сна',
    xf: n => n.evening && n.evening.screenMin, yf: n => nightMetrics(n).sleepMin,
    pos: 'Чем больше экран вечером, тем дольше сон.',
    neg: 'Чем больше экран вечером, тем короче сон.',
  },
  {
    key: 'bed_sleep', x: 'Время отбоя', y: 'Длительность сна',
    xf: n => nightMetrics(n).bedRel, yf: n => nightMetrics(n).sleepMin,
    pos: 'Чем позже отбой, тем дольше сон.',
    neg: 'Чем позже отбой, тем короче сон.',
  },
  {
    key: 'bed_quality', x: 'Время отбоя', y: 'Качество сна',
    xf: n => nightMetrics(n).bedRel, yf: n => n.morning && n.morning.quality,
    pos: 'Чем позже отбой, тем выше оценка сна.',
    neg: 'Чем позже отбой, тем ниже оценка сна.',
  },
  {
    key: 'stress_quality', x: 'Стресс за день', y: 'Качество сна',
    xf: n => n.evening && n.evening.stress, yf: n => n.morning && n.morning.quality,
    pos: 'Чем выше стресс, тем выше оценка сна.',
    neg: 'Чем выше стресс за день, тем ниже оценка сна.',
  },
  {
    key: 'stress_latency', x: 'Стресс за день', y: 'Засыпание',
    xf: n => n.evening && n.evening.stress, yf: n => nightMetrics(n).latency,
    pos: 'Чем выше стресс, тем дольше засыпаешь.',
    neg: 'Чем выше стресс, тем быстрее засыпаешь.',
  },
  {
    key: 'moodE_quality', x: 'Настроение вечером', y: 'Качество сна',
    xf: n => n.evening && n.evening.mood, yf: n => n.morning && n.morning.quality,
    pos: 'Чем лучше настроение вечером, тем выше оценка сна.',
    neg: 'Чем лучше настроение вечером, тем ниже оценка сна.',
  },
  {
    key: 'moodE_moodM', x: 'Настроение вечером', y: 'Настроение утром',
    xf: n => n.evening && n.evening.mood, yf: n => n.morning && n.morning.mood,
    pos: 'Настроение утром следует за вечерним.',
    neg: 'Чем лучше настроение вечером, тем хуже утром.',
  },
  {
    key: 'quality_sleep', x: 'Длительность сна', y: 'Качество сна',
    xf: n => nightMetrics(n).sleepMin, yf: n => n.morning && n.morning.quality,
    pos: 'Чем дольше сон, тем выше оценка качества.',
    neg: 'Чем дольше сон, тем ниже оценка качества.',
  },
  {
    key: 'energy_sleep', x: 'Длительность сна', y: 'Энергия',
    xf: n => nightMetrics(n).sleepMin, yf: n => n.morning && n.morning.energy,
    pos: 'Чем дольше сон, тем больше энергии днём.',
    neg: 'Чем дольше сон, тем меньше энергии днём.',
  },
  {
    key: 'energy_quality', x: 'Качество сна', y: 'Энергия',
    xf: n => n.morning && n.morning.quality, yf: n => n.morning && n.morning.energy,
    pos: 'Чем выше оценка сна, тем больше энергии.',
    neg: 'Чем выше оценка сна, тем меньше энергии.',
  },
  {
    key: 'nap_quality', x: 'Дневной сон', y: 'Качество сна',
    xf: n => n.evening && n.evening.napMin, yf: n => n.morning && n.morning.quality,
    pos: 'Чем длиннее дневной сон, тем выше оценка ночного.',
    neg: 'Чем длиннее дневной сон, тем ниже оценка ночного.',
  },
  {
    key: 'nap_sleep', x: 'Дневной сон', y: 'Длительность сна',
    xf: n => n.evening && n.evening.napMin, yf: n => nightMetrics(n).sleepMin,
    pos: 'Чем длиннее дневной сон, тем длиннее ночной.',
    neg: 'Чем длиннее дневной сон, тем короче ночной.',
  },
];

export function correlations(nights) {
  const res = [];
  for (const p of CORR_PAIRS) {
    const xs = nights.map(p.xf);
    const ys = nights.map(p.yf);
    const c = pearson(xs, ys);
    if (c && c.n >= 5 && Math.abs(c.r) >= 0.35) {
      res.push({ key: p.key, x: p.x, y: p.y, r: c.r, n: c.n, text: c.r > 0 ? p.pos : p.neg });
    }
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

// ---------- Личные советы ----------

export function buildAdvice(nights, settings, refDateStr) {
  const targetSleep = settings.sleepNeedMin;
  const targetBed = targetBedtimeMin(settings);
  const wakeStr = settings.targetWake;
  const s7 = summarize(nights, 7, targetSleep, refDateStr);
  const s14 = summarize(nights, 14, targetSleep, refDateStr);
  const s = s7.count >= 3 ? s7 : s14;
  const cards = [];

  if (s.count < 2) {
    return [{
      title: 'Нужно чуть больше данных',
      text: 'Отметь 3–4 ночи подряд — и здесь появятся личные наблюдения: насколько отбой отличается от цели, стабилен ли подъём, как влияет экран вечером.',
    }];
  }

  // 1. Долг сна за неделю
  if (s7.count >= 2) {
    if (s7.debtMin >= 90) {
      cards.push({
        title: 'Накопился недосып',
        text: `За последние 7 дней не хватило ${fmtDur(s7.debtMin)} сна до цели ${fmtDur(targetSleep)}. Не отсыпайся радикально: лучший ход — сдвинуть отбой на 30–45 минут раньше, а подъём оставить в ${wakeStr}.`,
      });
    } else if (s7.debtMin <= -60) {
      cards.push({
        title: 'Сна достаточно',
        text: `За неделю ты спишь даже больше цели на ${fmtDur(-s7.debtMin)}. Если качество при этом низкое — дело не в количестве, а в режиме и вечере.`,
      });
    }
  }

  // 2. Отбой относительно цели
  if (s.avgBedClock !== null) {
    const diff = signedClockDiff(s.avgBedClock, targetBed);
    const periodName = s.days === 7 ? 'неделю' : 'две недели';
    if (diff >= 25) {
      cards.push({
        title: 'Отбой позже цели',
        text: `Средний отбой за ${periodName} — ${fmtClock(s.avgBedClock)}, это на ${fmtDur(diff)} позже цели (${fmtClock(targetBed)}). Не сдвигай сразу на часы: уводи отбой на 15 минут раньше каждые 2–3 дня, а подъём держи в ${wakeStr}.`,
      });
    } else if (diff <= -25) {
      cards.push({
        title: 'Отбой раньше цели',
        text: `Средний отбой — ${fmtClock(s.avgBedClock)}, на ${fmtDur(-diff)} раньше цели. Отличный запас — главное, не сдвигай подъём сильно позже на выходных.`,
      });
    } else {
      cards.push({
        title: 'Отбой близко к цели',
        text: `Средний отбой — ${fmtClock(s.avgBedClock)} при цели ${fmtClock(targetBed)}. Ритм уже почти совпадает с планом — закрепляй.`,
      });
    }
  }

  // 3. Регулярность подъёма
  if (s.stdWakeMin !== null) {
    if (s.stdWakeMin > 40) {
      cards.push({
        title: 'Подъём плавает',
        text: `Разброс подъёма — примерно ±${Math.round(s.stdWakeMin)} мин. Фиксированный подъём в ${wakeStr} семь дней в неделю — самый сильный рычаг: через несколько дней организм сам начнёт хотеть спать раньше.`,
      });
    } else {
      cards.push({
        title: 'Подъём стабильный',
        text: `Подъём держится в пределах ±${Math.max(5, Math.round(s.stdWakeMin))} мин — это уже работает на тебя. На фоне стабильного утра легче сдвигать отбой.`,
      });
    }
  }

  // 4. Длительность против цели
  if (s.avgSleepMin !== null && s.avgSleepMin < targetSleep - 40) {
    cards.push({
      title: 'Спишь меньше цели',
      text: `В среднем ${fmtDur(s.avgSleepMin)} против цели ${fmtDur(targetSleep)} — не хватает ${fmtDur(targetSleep - s.avgSleepMin)}. Если подъём в ${wakeStr} неприкосновенен, единственный резерв — более ранний отбой.`,
    });
  }

  // 5. Долгое засыпание
  if (s.avgLatency !== null && s.avgLatency > 30) {
    cards.push({
      title: 'Долго засыпаешь',
      text: `От «лёг» до «уснул» в среднем ${Math.round(s.avgLatency)} мин. Попробуй правило 20 минут: не спится — встань, тусклый свет, без экрана, вернись, когда потянет в сон. И не лежи в кровати днём и вечером вне сна.`,
    });
  }

  // 6. Низкая эффективность при нормальном засыпании
  if (s.avgEfficiency !== null && s.avgEfficiency < 85 && !(s.avgLatency > 45)) {
    cards.push({
      title: 'Много времени в постели без сна',
      text: `Эффективность сна — ${Math.round(s.avgEfficiency)}% (сон / время в постели). Чем дольше лежишь без сна, тем хуже закрепляется связь «кровать = сон». Ложись, когда действительно хочется спать, а не заранее «на всякий случай».`,
    });
  }

  // 7. Экран вечером
  if (s.avgScreenMin !== null && s.avgScreenMin >= 45) {
    const scr = s.rows.map(r => numOrNull(r.n.evening && r.n.evening.screenMin));
    const qual = s.rows.map(r => numOrNull(r.n.morning && r.n.morning.quality));
    const c = pearson(scr, qual);
    let extra = '';
    if (c && c.n >= 5 && c.r <= -0.35) {
      extra = ` И по твоим записям видно: чем больше экран вечером, тем ниже оценка сна (r = ${fmtDec(c.r, 2).replace('-', '−')}).`;
    }
    cards.push({
      title: 'Экран вечером',
      text: `В среднем ${fmtDur(s.avgScreenMin)} за экраном вечером.${extra} Эксперимент на неделю: за 60 минут до отбоя телефон — на зарядку в другую комнату.`,
    });
  }

  // 8. Стресс
  if (s.avgStress !== null && s.avgStress >= 3.5) {
    cards.push({
      title: 'Вечер проходит напряжённо',
      text: `Средний стресс за день — ${fmtDec(s.avgStress, 1)} из 5. Добавь 10 минут «выключения» до отбоя: выписать дела на завтра, медленное дыхание (вдох 4 с — выдох 6 с) или короткая прогулка.`,
    });
  }

  // 9. Низкое качество
  if (s.avgQuality !== null && s.avgQuality <= 2.6) {
    cards.push({
      title: 'Качество сна хромает',
      text: `Средняя оценка — ${fmtDec(s.avgQuality, 1)} из 5. Посмотри, что стоит перед сном: экран, кофеин после обеда, тяжёлая еда или недосып. Начни с одного изменения за раз.`,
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
