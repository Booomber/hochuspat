// ХочуСпать — интерфейс и логика PWA.
// Хранит всё локально, работает без интернета, без аккаунтов и рекламы.

import {
  MIN, pad2, toLocalDate, parseLocalDate, addDays, hhmmToMin, clockOf, fmtClock, fmtDur, fmtDurSigned, fmtDec,
  fmtDateShort, plural, targetBedtimeMin, expectedWakeDate, signedClockDiff, buildManualTimes, buildSessionTimes,
  validateTimes, nightMetrics, summarize, correlations, correlationStrength, buildAdvice,
} from './stats.js';
import { loadState, saveState, defaultState, uid } from './store.js';
import { buildIcs } from './ics.js';

const viewEl = document.getElementById('view');
const sheetRoot = document.getElementById('sheet-root');
const reminderRoot = document.getElementById('reminder-root');
const toastEl = document.getElementById('toast');

let state = loadState();
let tab = 'today';
let period = 7;
let sheet = null;
let reminder = null;
let lastClockKey = '';
let toastTimer = null;

const MOON_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.5 14.2A8.7 8.7 0 0 1 9.8 3.5a8.7 8.7 0 1 0 10.7 10.7Z"/></svg>';
const SCREEN_OPTS = [[0, '0'], [15, '15 мин'], [30, '30 мин'], [60, '1 ч'], [90, '1,5 ч'], [120, '2 ч+']];
const NAP_OPTS = [[0, 'Не спал(а)'], [20, '20 мин'], [40, '40 мин'], [60, '1 ч'], [90, '1,5 ч+']];
const SCALE_TEXT = {
  mood: ['Плохо', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'],
  stress: ['Спокойно', 'Слегка', 'Средне', 'Напряжённо', 'Очень напряжённо'],
  quality: ['Ужасно', 'Плохо', 'Средне', 'Хорошо', 'Отлично'],
  moodMorning: ['Разбитое', 'Так себе', 'Нормально', 'Хорошо', 'Отличное'],
  energy: ['Нет сил', 'Мало', 'Средне', 'Много', 'Полон сил'],
};

// ---------- Утилиты ----------

const nowClock = (d = new Date()) => d.getHours() * 60 + d.getMinutes();
const clockKeyOf = (d = new Date()) => fmtClock(nowClock(d));
const diffTo = (fromMin, toMin) => ((toMin - fromMin) % 1440 + 1440) % 1440;

function persist() {
  if (!saveState(state)) toast('Не удалось сохранить данные на устройстве');
}

function toast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3000);
}

function sortNights() {
  state.nights.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// ---------- Рендер вкладок ----------

const views = { today: viewToday, stats: viewStats, advice: viewAdvice, settings: viewSettings };

function render() {
  viewEl.innerHTML = views[tab]();
  document.querySelectorAll('.nav-btn').forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  lastClockKey = clockKeyOf();
}

// ---------- Сегодня ----------

function viewToday() {
  const now = new Date();
  const today = toLocalDate(now);
  const head = `<header class="page-head"><div class="brand"><span class="brand-moon">${MOON_SVG}</span><h1>ХочуСпать</h1></div><span class="date-chip">${fmtDateShort(today)}</span></header>`;
  if (state.active) return head + activeCard(now);
  return head + statusCard(now) + lastNightCard(today, now);
}

function statusCard(now) {
  const s = state.settings;
  const bed = targetBedtimeMin(s);
  const wake = hhmmToMin(s.targetWake);
  const mins = nowClock(now);
  const late = diffTo(bed, mins);
  const toWake = diffTo(wake, mins);
  let title, text, tone = '';

  if (late < toWake) {
    if (late < 45) {
      title = 'Пора в постель';
      text = `Цель по отбою — ${fmtClock(bed)}. Закрывай дела: экран в сторону, свет тусклее.`;
    } else if (late < 300) {
      tone = ' late';
      title = `Уже на ${fmtDur(late)} позже цели`;
      text = `Ложись, как только получится, а подъём оставь на ${fmtClock(wake)} — так режим выровняется быстрее, чем если отсыпаться.`;
    } else {
      tone = ' late';
      title = 'Скоро подъём';
      text = `Цель — встать в ${fmtClock(wake)}. Если ночь сорвалась, всё равно встань по будильнику, а вечером ложись раньше.`;
    }
  } else {
    title = `До отбоя ${fmtDur(diffTo(mins, bed))}`;
    text = `Цель на сегодня: отбой в ${fmtClock(bed)}, подъём в ${fmtClock(wake)}.`;
  }

  return `<section class="card hero${tone}">
    <div class="hero-kicker">Цель сна</div>
    <h2 class="hero-title">${title}</h2>
    <p class="hero-text">${text}</p>
    <div class="schedule-row">
      <div class="schedule-item"><span class="schedule-label">Отбой</span><span class="schedule-value">${fmtClock(bed)}</span></div>
      <span class="schedule-arrow">→</span>
      <div class="schedule-item"><span class="schedule-label">Подъём</span><span class="schedule-value">${fmtClock(wake)}</span></div>
      <div class="schedule-item right"><span class="schedule-label">Сон</span><span class="schedule-value">${fmtDur(s.sleepNeedMin)}</span></div>
    </div>
    <button type="button" class="btn primary btn-block" data-action="open-evening">Иду спать</button>
  </section>`;
}

function activeCard(now) {
  const a = state.active;
  const bed = new Date(a.bedAt);
  const inBedMin = Math.max(0, (now - bed) / MIN);

  if (inBedMin > 20 * 60) {
    return `<section class="card hero late">
      <div class="hero-kicker">Запись открыта</div>
      <h2 class="hero-title">Ночь затянулась</h2>
      <p class="hero-text">Ты нажал(а) «Иду спать» ${fmtDateShort(toLocalDate(bed))} в ${fmtClock(clockOf(bed))}, а запись всё ещё открыта. Похоже, забыл(а) отметить подъём.</p>
      <button type="button" class="btn primary btn-block" data-action="finish-night">Завершить и заполнить</button>
      <button type="button" class="btn ghost btn-block danger" data-action="cancel-night">Удалить эту ночь</button>
    </section>`;
  }

  const events = (a.events || []).map(e =>
    `<span class="event-pill${e.type === 'phone' ? ' phone' : ''}">${fmtClock(clockOf(e.at))} · ${e.type === 'phone' ? 'телефон' : 'проснулся(ась)'}</span>`
  ).join('');

  return `<section class="card hero hero-night">
    <div class="night-top"><span class="pill">Ночь идёт</span><span class="muted">${fmtDur(inBedMin)} в постели</span></div>
    <div class="night-clock">${fmtClock(nowClock(now))}</div>
    <p class="hero-text">Лёг(ла) в ${fmtClock(clockOf(bed))}. Яркость экрана — на минимум, а лучше сразу закрыть приложение.</p>
    ${events ? `<div class="events">${events}</div>` : ''}
    <button type="button" class="btn primary btn-block" data-action="finish-night">Проснулся(ась) окончательно</button>
    <div class="row2">
      <button type="button" class="btn secondary" data-action="night-event" data-kind="awake">Проснулся(ась) ночью</button>
      <button type="button" class="btn secondary" data-action="night-event" data-kind="phone">Сижу в телефоне</button>
    </div>
    <p class="tiny">Открыл(а) приложение ночью — просто отметься и возвращайся в постель. Если взял(а) телефон, поставь себе лимит 10 минут.</p>
    <button type="button" class="link-btn danger" data-action="cancel-night">Отменить ночь</button>
  </section>`;
}

function nightSummaryCard(rec, title) {
  const m = nightMetrics(rec);
  const q = rec.morning && rec.morning.quality;
  const awake = m.awakenings
    ? `<div class="last-item"><span class="last-val">${m.awakenings}</span><span class="last-label">${plural(m.awakenings, ['пробуждение', 'пробуждения', 'пробуждений'])}</span></div>`
    : '';
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">${title}</h2><button type="button" class="link-inline" data-action="edit-night" data-id="${rec.id}">Изменить</button></div>
    <div class="last-grid">
      <div class="last-main"><span class="last-big">${fmtDur(m.sleepMin)}</span><span class="last-label">сон</span></div>
      ${q ? `<div class="last-item"><span class="last-val">${q}/5</span><span class="last-label">качество</span></div>` : ''}
      <div class="last-item"><span class="last-val">${Math.round(m.latency)} мин</span><span class="last-label">засыпание</span></div>
      <div class="last-item"><span class="last-val">${Math.round(m.efficiency)}%</span><span class="last-label">эффективность</span></div>
      ${awake}
    </div>
    <p class="last-meta">Лёг(ла) в ${fmtClock(m.bedClock)} · уснул(а) в ${fmtClock(m.sleepClock)} · подъём в ${fmtClock(m.wakeClock)} · в постели ${fmtDur(m.timeInBed)}</p>
  </section>`;
}

function lastNightCard(today, now) {
  const rec = state.nights.find(n => n.date === today);
  if (rec) return nightSummaryCard(rec, 'Прошлая ночь');

  const s = state.settings;
  const mins = nowClock(now);
  const wake = hhmmToMin(s.targetWake);
  if (mins >= wake && mins < Math.min(wake + 9 * 60, 1439)) {
    return `<section class="card empty">
      <p>За прошлую ночь записи нет. Если забыл(а) отметиться — добавь вручную, это займёт полминуты.</p>
      <button type="button" class="btn secondary btn-block" data-action="add-manual">Добавить ночь вручную</button>
    </section>`;
  }
  return '';
}

// ---------- Нижние шторки ----------

function openEvening() {
  sheet = { type: 'evening', data: { mood: null, stress: null, screenMin: null, napMin: null } };
  renderSheet();
}

function closeSheet() {
  sheet = null;
  renderSheet();
}

function renderSheet() {
  if (!sheet) {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('sheet-open');
    return;
  }
  let inner = '';
  if (sheet.type === 'evening') inner = eveningSheet();
  else if (sheet.type === 'morning') inner = morningSheet();
  else if (sheet.type === 'night') inner = nightFormSheet();
  else if (sheet.type === 'confirm') inner = confirmSheetHtml();
  sheetRoot.innerHTML = `<div class="backdrop" data-action="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true">${inner}</div>`;
  document.body.classList.add('sheet-open');
}

function confirmSheet(title, text, label, onConfirm, cancelLabel = 'Отмена') {
  sheet = { type: 'confirm', data: { title, text, label, onConfirm, cancelLabel } };
  renderSheet();
}

function confirmSheetHtml() {
  const d = sheet.data;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2>${d.title}</h2></div>
  <p class="sheet-sub">${d.text}</p>
  <div class="row2">
    <button type="button" class="btn secondary" data-action="close-sheet">${d.cancelLabel}</button>
    <button type="button" class="btn primary" data-action="confirm-yes">${d.label}</button>
  </div>`;
}

function scaleField(name, label, ends, value) {
  return `<div class="field">
    <div class="field-head"><span class="field-label">${label}</span></div>
    <div class="scale" role="group" aria-label="${label}">
      ${[1, 2, 3, 4, 5].map(v => `<button type="button" class="scale-btn" data-action="pick" data-name="${name}" data-value="${v}" aria-pressed="${value === v}" aria-label="${v} из 5 — ${SCALE_TEXT[name][v - 1]}">${v}</button>`).join('')}
    </div>
    <div class="scale-ends"><span>${ends[0]}</span><span>${ends[1]}</span></div>
  </div>`;
}

function chipField(name, label, options, value, hint) {
  return `<div class="field">
    <div class="field-head"><span class="field-label">${label}</span>${hint ? `<span class="field-hint">${hint}</span>` : ''}</div>
    <div class="chips" role="group" aria-label="${label}">
      ${options.map(([v, l]) => `<button type="button" class="chip" data-action="pick" data-name="${name}" data-value="${v}" aria-pressed="${value === v}">${l}</button>`).join('')}
    </div>
  </div>`;
}

function eveningSheet() {
  const d = sheet.data;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2>Перед сном</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Закрыть">✕</button></div>
  <p class="sheet-sub">Отметь, как прошёл день. Все пункты необязательны — можно сразу нажать «Иду спать».</p>
  ${scaleField('mood', 'Настроение вечером', ['Плохо', 'Отлично'], d.mood)}
  ${scaleField('stress', 'Стресс за день', ['Спокойно', 'Очень напряжённо'], d.stress)}
  ${chipField('screenMin', 'Экранное время вечером', SCREEN_OPTS, d.screenMin, 'после 18:00')}
  ${chipField('napMin', 'Дневной сон', NAP_OPTS, d.napMin)}
  <button type="button" class="btn primary btn-block" data-action="start-sleep">Иду спать</button>
  <p class="sheet-foot">Время отхода запишется как сейчас — ${fmtClock(nowClock())}.</p>`;
}

function morningSheet() {
  const d = sheet.data;
  const a = state.active;
  const evCount = a && a.events ? a.events.length : 0;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2>Доброе утро</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Позже">✕</button></div>
  <p class="sheet-sub">Запиши, как прошла ночь. Время можно поправить, если открыл(а) приложение не сразу.</p>
  <div class="time-grid">
    <label class="time-field"><span>Проснулся(ась) в</span><input class="input" type="time" value="${d.wakeTime}" data-sheet-field="wakeTime"></label>
    <label class="time-field"><span>Уснул(а) примерно в</span><input class="input" type="time" value="${d.sleepTime}" data-sheet-field="sleepTime"></label>
  </div>
  ${scaleField('quality', 'Качество сна', ['Ужасно', 'Отлично'], d.quality)}
  ${scaleField('moodMorning', 'Настроение утром', ['Разбитое', 'Отличное'], d.moodMorning)}
  ${scaleField('energy', 'Энергия', ['Нет сил', 'Полон сил'], d.energy)}
  <button type="button" class="btn primary btn-block" data-action="save-morning">Сохранить ночь</button>
  <p class="sheet-foot">Лёг(ла) в ${fmtClock(clockOf(a.bedAt))}${evCount ? ` · ночных отметок: ${evCount}` : ''}</p>`;
}

function nightFormSheet() {
  const d = sheet.data;
  const editing = !!sheet.editId;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2>${editing ? 'Ночь' : 'Добавить ночь'}</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Закрыть">✕</button></div>
  <p class="sheet-sub">Дата — утро после ночи. Отбой — когда лёг(ла) в постель, засыпание — когда примерно уснул(а). Оценки можно не заполнять.</p>
  <div class="time-grid">
    <label class="time-field"><span>Дата утра</span><input class="input" type="date" value="${d.date}" data-sheet-field="date"></label>
  </div>
  <div class="time-grid three">
    <label class="time-field"><span>Отбой</span><input class="input" type="time" value="${d.bedTime}" data-sheet-field="bedTime"></label>
    <label class="time-field"><span>Засыпание</span><input class="input" type="time" value="${d.sleepTime}" data-sheet-field="sleepTime"></label>
    <label class="time-field"><span>Подъём</span><input class="input" type="time" value="${d.wakeTime}" data-sheet-field="wakeTime"></label>
  </div>
  <div class="form-sub">Утром</div>
  ${scaleField('quality', 'Качество сна', ['Ужасно', 'Отлично'], d.quality)}
  ${scaleField('moodMorning', 'Настроение утром', ['Разбитое', 'Отличное'], d.moodMorning)}
  ${scaleField('energy', 'Энергия', ['Нет сил', 'Полон сил'], d.energy)}
  <div class="form-sub">Вечером до сна</div>
  ${scaleField('mood', 'Настроение вечером', ['Плохо', 'Отлично'], d.mood)}
  ${scaleField('stress', 'Стресс за день', ['Спокойно', 'Очень напряжённо'], d.stress)}
  ${chipField('screenMin', 'Экранное время вечером', SCREEN_OPTS, d.screenMin, 'после 18:00')}
  ${chipField('napMin', 'Дневной сон', NAP_OPTS, d.napMin)}
  <button type="button" class="btn primary btn-block" data-action="save-night">${editing ? 'Сохранить изменения' : 'Добавить ночь'}</button>
  ${editing ? '<button type="button" class="link-btn danger" data-action="delete-night">Удалить запись</button>' : ''}`;
}

function pickValue(el) {
  if (!sheet || sheet.type === 'confirm') return;
  const name = el.dataset.name;
  const value = Number(el.dataset.value);
  const next = sheet.data[name] === value ? null : value;
  sheet.data[name] = next;
  sheetRoot.querySelectorAll(`[data-action="pick"][data-name="${name}"]`).forEach(b => {
    b.setAttribute('aria-pressed', String(Number(b.dataset.value) === next));
  });
}

// ---------- Действия со сном ----------

function startSleep() {
  if (state.active) { closeSheet(); return; }
  const now = new Date();
  const wakeClock = hhmmToMin(state.settings.targetWake);
  const date = toLocalDate(expectedWakeDate(now, wakeClock));
  const d = sheet ? sheet.data : {};
  state.active = {
    id: uid(),
    bedAt: now.toISOString(),
    date,
    evening: { mood: d.mood ?? null, stress: d.stress ?? null, screenMin: d.screenMin ?? null, napMin: d.napMin ?? null },
    events: [],
  };
  persist();
  closeSheet();
  render();
  toast('Спокойной ночи. Утром нажми «Проснулся(ась)».');
}

function logNightEvent(kind) {
  if (!state.active) return;
  if (!Array.isArray(state.active.events)) state.active.events = [];
  state.active.events.push({ at: new Date().toISOString(), type: kind === 'phone' ? 'phone' : 'awake' });
  persist();
  render();
  toast(kind === 'phone' ? 'Записал. 10 минут — и обратно в постель.' : 'Записал. Возвращайся в постель.');
}

function openMorning() {
  if (!state.active) return;
  const now = new Date();
  const bed = new Date(state.active.bedAt);
  const base = (clockOf(bed) + state.settings.latencyBufferMin) % 1440;
  sheet = {
    type: 'morning',
    data: { wakeTime: fmtClock(nowClock(now)), sleepTime: fmtClock(base), quality: null, moodMorning: null, energy: null },
  };
  renderSheet();
}

// Если сессия «зависла» на сутки, сдвигаем дату, чтобы подъём получился ближайшим к «сейчас».
function sessionActiveForWake(active, wakeClock, now) {
  const w = parseLocalDate(active.date);
  w.setHours(Math.floor(wakeClock / 60), wakeClock % 60, 0, 0);
  if (w.getTime() < now.getTime() - 12 * 3600000) return { ...active, date: addDays(active.date, 1) };
  return active;
}

function saveMorning() {
  if (!state.active || !sheet || sheet.type !== 'morning') return;
  const now = new Date();
  const fallback = fmtClock(nowClock(now));
  const wakeClock = hhmmToMin(sheet.data.wakeTime || fallback);
  const sleepClock = hhmmToMin(sheet.data.sleepTime || fallback);
  const active = sessionActiveForWake(state.active, wakeClock, now);
  const times = buildSessionTimes(active, wakeClock, sleepClock, now);
  const err = validateTimes(times);
  if (err) { toast(err); return; }

  const wakeAt = new Date(times.wakeAt);
  // Защита от случайного «проснулся» сразу после «иду спать»: одна ночь не может длиться почти сутки.
  if ((wakeAt.getTime() - new Date(times.bedAt).getTime()) / MIN > 16 * 60) {
    toast('Получилось почти сутки. Проверь время подъёма и засыпания.');
    return;
  }

  const rec = {
    id: state.active.id,
    date: toLocalDate(wakeAt),
    bedAt: times.bedAt,
    sleepAt: times.sleepAt,
    wakeAt: times.wakeAt,
    events: state.active.events || [],
    evening: state.active.evening || {},
    morning: { quality: sheet.data.quality ?? null, mood: sheet.data.moodMorning ?? null, energy: sheet.data.energy ?? null },
    createdAt: state.active.bedAt,
    updatedAt: now.toISOString(),
  };
  state.nights = state.nights.filter(n => n.id !== rec.id && n.date !== rec.date);
  state.nights.push(rec);
  sortNights();
  state.active = null;
  persist();
  closeSheet();
  render();
  toast('Ночь записана');
}

function openNightForm(night) {
  const today = toLocalDate(new Date());
  let d;
  if (night) {
    d = {
      date: night.date,
      bedTime: fmtClock(clockOf(night.bedAt)),
      sleepTime: fmtClock(clockOf(night.sleepAt)),
      wakeTime: fmtClock(clockOf(night.wakeAt)),
      quality: night.morning?.quality ?? null,
      moodMorning: night.morning?.mood ?? null,
      energy: night.morning?.energy ?? null,
      mood: night.evening?.mood ?? null,
      stress: night.evening?.stress ?? null,
      screenMin: night.evening?.screenMin ?? null,
      napMin: night.evening?.napMin ?? null,
    };
  } else {
    const s = state.settings;
    const bed = targetBedtimeMin(s);
    d = {
      date: today,
      bedTime: fmtClock(bed),
      sleepTime: fmtClock(bed + s.latencyBufferMin),
      wakeTime: s.targetWake,
      quality: null, moodMorning: null, energy: null, mood: null, stress: null, screenMin: null, napMin: null,
    };
  }
  sheet = { type: 'night', editId: night ? night.id : null, data: d };
  renderSheet();
}

function saveNightForm() {
  if (!sheet || sheet.type !== 'night') return;
  const d = sheet.data;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) { toast('Укажи дату'); return; }
  if (!d.bedTime || !d.sleepTime || !d.wakeTime) { toast('Заполни время сна'); return; }

  const times = buildManualTimes(d.date, hhmmToMin(d.bedTime), hhmmToMin(d.sleepTime), hhmmToMin(d.wakeTime));
  const err = validateTimes(times);
  if (err) { toast(err); return; }

  const nowIso = new Date().toISOString();
  const existing = sheet.editId ? state.nights.find(n => n.id === sheet.editId) : null;
  const rec = {
    id: sheet.editId || uid(),
    date: toLocalDate(new Date(times.wakeAt)),
    bedAt: times.bedAt,
    sleepAt: times.sleepAt,
    wakeAt: times.wakeAt,
    events: existing?.events || [],
    evening: { mood: d.mood ?? null, stress: d.stress ?? null, screenMin: d.screenMin ?? null, napMin: d.napMin ?? null },
    morning: { quality: d.quality ?? null, mood: d.moodMorning ?? null, energy: d.energy ?? null },
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  let replaced = false;
  state.nights = state.nights.filter(n => {
    if (n.id === rec.id) return false;
    if (n.date === rec.date) { replaced = true; return false; }
    return true;
  });
  state.nights.push(rec);
  sortNights();
  persist();
  closeSheet();
  render();
  toast(replaced ? 'Сохранено (запись за эту ночь заменена)' : 'Сохранено');
}

// ---------- Статистика ----------

function statCard(label, value, sub) {
  return `<div class="stat-card"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-sub">${sub || ''}</div></div>`;
}

function clockDeltaText(d) {
  if (Math.abs(d) <= 5) return 'точно в цель';
  return d > 0 ? `позже на ${fmtDur(d)}` : `раньше на ${fmtDur(-d)}`;
}

function viewStats() {
  const today = toLocalDate(new Date());
  const s = state.settings;
  const targetSleep = s.sleepNeedMin;
  const targetBed = targetBedtimeMin(s);
  const wake = hhmmToMin(s.targetWake);

  const head = `<header class="page-head"><h1>Статистика</h1></header>`;
  const top = `<div class="stats-top">
    <div class="period-toggle" role="group" aria-label="Период">
      <button type="button" class="period-btn${period === 7 ? ' active' : ''}" data-action="period" data-days="7" aria-pressed="${period === 7}">7 дней</button>
      <button type="button" class="period-btn${period === 30 ? ' active' : ''}" data-action="period" data-days="30" aria-pressed="${period === 30}">30 дней</button>
    </div>
    <button type="button" class="btn secondary small" data-action="add-manual">+ Ночь</button>
  </div>`;

  const sum = summarize(state.nights, period, targetSleep, today);
  if (sum.count === 0) {
    return head + top + `<section class="card empty">
      <p>За последние ${period} дн. записей нет. Отмечай отбой и подъём — здесь появятся графики, средние и связи между тем, что влияет на твой сон.</p>
      <button type="button" class="btn secondary btn-block" data-action="add-manual">Добавить ночь вручную</button>
    </section>` + nightsSection();
  }

  const cards = [];
  if (sum.avgSleepMin !== null) {
    cards.push(statCard('Средний сон', fmtDur(sum.avgSleepMin), `цель ${fmtDur(targetSleep)} · ${fmtDurSigned(sum.avgSleepMin - targetSleep)}`));
  }
  if (sum.avgBedClock !== null) {
    cards.push(statCard('Средний отбой', fmtClock(sum.avgBedClock), `цель ${fmtClock(targetBed)} · ${clockDeltaText(signedClockDiff(sum.avgBedClock, targetBed))}`));
  }
  if (sum.avgWakeClock !== null) {
    cards.push(statCard('Средний подъём', fmtClock(sum.avgWakeClock), `цель ${fmtClock(wake)} · ${clockDeltaText(signedClockDiff(sum.avgWakeClock, wake))}`));
  }
  if (sum.consistency !== null) {
    const label = sum.consistency >= 80 ? 'высокая' : sum.consistency >= 60 ? 'хорошая' : sum.consistency >= 40 ? 'средняя' : 'низкая';
    cards.push(statCard('Регулярность', `${sum.consistency} / 100`, `${label} · разброс: отбой ±${Math.round(sum.stdBedMin)}, подъём ±${Math.round(sum.stdWakeMin)} мин`));
  }
  if (sum.debtMin !== null) {
    const debt = sum.debtMin;
    cards.push(statCard(
      'Долг сна',
      debt > 0 ? fmtDur(debt) : '0 мин',
      debt > 0 ? `недосып за ${sum.days} дн. к цели` : debt < 0 ? `профицит ${fmtDur(-debt)} за ${sum.days} дн.` : `ровно по цели за ${sum.days} дн.`
    ));
  }
  if (sum.avgEfficiency !== null) cards.push(statCard('Эффективность', `${Math.round(sum.avgEfficiency)}%`, 'сон / время в постели'));
  if (sum.avgLatency !== null) cards.push(statCard('Засыпание', `${Math.round(sum.avgLatency)} мин`, 'от «лёг» до «уснул»'));
  if (sum.avgQuality !== null) cards.push(statCard('Качество сна', `${fmtDec(sum.avgQuality, 1)} / 5`, 'средняя оценка'));
  if (sum.avgEnergy !== null) cards.push(statCard('Энергия', `${fmtDec(sum.avgEnergy, 1)} / 5`, 'средняя за период'));

  const bars = barChartSvg(state.nights, today, period, targetSleep);
  const gantt = ganttSvg(state.nights);
  const qual = qualitySvg(state.nights, today, period);

  let html = head + top + `<div class="stats-grid">${cards.join('')}</div>`;
  html += `<div class="section-title">Сон по ночам</div><section class="card">${bars}
    <div class="legend"><span><i style="background:#7f9cf5"></i>сон</span><span><i style="background:#f6c87a"></i>цель ${fmtDur(targetSleep)}</span></div>
  </section>`;
  if (gantt) {
    html += `<div class="section-title">Режим сна</div><section class="card">${gantt}
      <div class="legend"><span><i style="background:#2c3860"></i>в постели</span><span><i style="background:#7f9cf5"></i>сон</span></div>
    </section>`;
  }
  if (qual) {
    html += `<div class="section-title">Качество сна</div><section class="card">${qual}</section>`;
  }
  html += `<div class="section-title">Что с чем связано</div>${corrCards()}
    <section class="card"><p class="empty-note">Это корреляции по твоим записям, а не доказательство причины. Но заметная связь — повод для эксперимента на неделю.</p></section>`;
  html += nightsSection();
  return html;
}

function corrCards() {
  const list = correlations(state.nights);
  if (!list.length) {
    return `<section class="card"><p class="empty-note">Пока заметных связей не видно. Обычно нужно 5–7 ночей с заполненными оценками — тогда здесь появятся пары вроде «экран вечером → качество сна».</p></section>`;
  }
  return list.slice(0, 6).map(c => {
    const abs = Math.abs(c.r);
    const sign = c.r > 0 ? '+' : '−';
    const strength = correlationStrength(c.r);
    return `<div class="corr-card">
      <div class="corr-head"><strong>${c.x} → ${c.y}</strong><span class="corr-badge">${sign}${fmtDec(abs, 2)}</span></div>
      <p>${c.text}</p>
      <span class="corr-meta">${strength[0].toUpperCase() + strength.slice(1)} связь · ${c.n} ${plural(c.n, ['ночь', 'ночи', 'ночей'])} · r = ${sign}${fmtDec(abs, 2)}</span>
    </div>`;
  }).join('');
}

function nightsSection() {
  if (!state.nights.length) return '';
  const list = state.nights.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 20);
  const rows = list.map(n => {
    const m = nightMetrics(n);
    const q = n.morning && n.morning.quality;
    return `<button type="button" class="night-row" data-action="edit-night" data-id="${n.id}">
      <span class="night-date">${fmtDateShort(n.date)}</span>
      <span class="night-main">${fmtDur(m.sleepMin)}${q ? ` · ${q}/5` : ''}</span>
      <span class="night-sub">${fmtClock(m.bedClock)}–${fmtClock(m.wakeClock)} · засыпание ${Math.round(m.latency)} мин</span>
    </button>`;
  }).join('');
  return `<div class="section-title">Ночи</div><div class="nights-list">${rows}</div>`;
}

function barChartSvg(nights, refDate, days, targetSleepMin) {
  const map = new Map(nights.map(n => [n.date, nightMetrics(n)]));
  const slots = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(refDate, -i);
    slots.push({ date: d, m: map.get(d) || null });
  }
  const W = 340, H = 170, padL = 8, padR = 8, padT = 20, padB = 24;
  const targetH = targetSleepMin / 60;
  const maxH = Math.max(10, targetH * 1.15, ...slots.map(s => (s.m ? s.m.sleepMin / 60 : 0))) * 1.04;
  const plotW = W - padL - padR, plotH = H - padT - padB, slotW = plotW / days;
  const barW = Math.max(3, slotW * 0.6);
  const Y = h => padT + plotH * (1 - Math.min(h, maxH) / maxH);

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Длительность сна по ночам">`;
  svg += `<line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,.08)" stroke-width="1"/>`;
  slots.forEach((s, i) => {
    const x = padL + i * slotW + (slotW - barW) / 2;
    if (s.m) {
      const y = Y(s.m.sleepMin / 60);
      svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, padT + plotH - y).toFixed(1)}" rx="${Math.min(4, barW / 2).toFixed(1)}" fill="#7f9cf5"/>`;
    } else {
      svg += `<rect x="${x.toFixed(1)}" y="${padT + plotH - 2}" width="${barW.toFixed(1)}" height="2" rx="1" fill="rgba(255,255,255,.1)"/>`;
    }
  });
  const ty = Y(targetH);
  svg += `<line x1="${padL}" y1="${ty.toFixed(1)}" x2="${W - padR}" y2="${ty.toFixed(1)}" stroke="#f6c87a" stroke-width="1.2" stroke-dasharray="4 4" opacity=".85"/>`;
  svg += `<text x="${W - padR}" y="${(ty - 5).toFixed(1)}" text-anchor="end" class="chart-label accent">цель ${fmtDur(targetSleepMin)}</text>`;

  const step = days <= 7 ? 1 : Math.ceil(days / 5);
  slots.forEach((s, i) => {
    const isLast = i === days - 1;
    if (!(i % step === 0 || isLast)) return;
    if (!isLast && (days - 1 - i) < step * 0.6) return;
    const d = parseLocalDate(s.date);
    const x = padL + i * slotW + slotW / 2;
    svg += `<text x="${x.toFixed(1)}" y="${H - 6}" text-anchor="middle" class="chart-label">${d.getDate()}.${pad2(d.getMonth() + 1)}</text>`;
  });
  svg += '</svg>';
  return svg;
}

function ganttSvg(nights) {
  const recs = nights.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-10);
  if (!recs.length) return '';
  const rowH = 22, top = 20, left = 46, right = 6, W = 340;
  const H = top + recs.length * rowH + 6;
  const axisLen = 16 * 60; // 20:00 → 12:00
  const x0 = left, plotW = W - left - right;
  const X = rel => x0 + plotW * Math.min(1, Math.max(0, rel / axisLen));

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Режим сна по ночам">`;
  for (let t = 0; t <= 16; t += 2) {
    const x = X(t * 60);
    const clock = (20 + t) % 24;
    svg += `<line x1="${x.toFixed(1)}" y1="${top - 4}" x2="${x.toFixed(1)}" y2="${H - 4}" stroke="rgba(255,255,255,.05)" stroke-width="1"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${top - 10}" text-anchor="middle" class="chart-label">${pad2(clock)}:00</text>`;
  }
  recs.forEach((n, i) => {
    const yy = top + i * rowH + 4;
    const bh = rowH - 8;
    const evening20 = parseLocalDate(addDays(n.date, -1));
    evening20.setHours(20, 0, 0, 0);
    const base = evening20.getTime();
    const rel = iso => (new Date(iso).getTime() - base) / MIN;
    const rb = rel(n.bedAt), rs = rel(n.sleepAt), rw = rel(n.wakeAt);
    const d = parseLocalDate(n.date);
    svg += `<text x="${left - 6}" y="${(yy + bh / 2 + 3).toFixed(1)}" text-anchor="end" class="chart-label">${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}</text>`;
    const xb = X(rb), xw = X(rw), xs = X(Math.min(Math.max(rs, rb), rw));
    if (xw > xb) {
      const br = Math.min(4, bh / 2);
      svg += `<rect x="${xb.toFixed(1)}" y="${yy}" width="${Math.max(2, xw - xb).toFixed(1)}" height="${bh}" rx="${br}" fill="#2c3860"/>`;
      if (xw > xs) {
        svg += `<rect x="${xs.toFixed(1)}" y="${yy}" width="${Math.max(2, xw - xs).toFixed(1)}" height="${bh}" rx="${br}" fill="#7f9cf5"/>`;
      }
    }
  });
  svg += '</svg>';
  return svg;
}

function qualitySvg(nights, refDate, days) {
  const map = new Map(nights.map(n => [n.date, n.morning ? n.morning.quality : null]));
  const vals = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(refDate, -i);
    const q = map.get(d);
    vals.push({ date: d, q: q === null || q === undefined || q === '' ? null : Number(q) });
  }
  const W = 340, H = 112, padL = 24, padR = 10, padT = 10, padB = 18;
  const X = i => padL + (W - padL - padR) * (days <= 1 ? 0.5 : i / (days - 1));
  const Y = q => padT + (H - padT - padB) * (1 - (q - 1) / 4);

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Качество сна по ночам">`;
  for (const q of [1, 3, 5]) {
    const y = Y(q);
    svg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,.06)" stroke-width="1"/>`;
    svg += `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" class="chart-label">${q}</text>`;
  }
  let path = '';
  let pen = false;
  const pts = [];
  vals.forEach((v, i) => {
    if (v.q !== null && Number.isFinite(v.q)) {
      const x = X(i), y = Y(Math.min(5, Math.max(1, v.q)));
      path += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `;
      pen = true;
      pts.push([x, y]);
    } else {
      pen = false;
    }
  });
  if (!pts.length) return '';
  if (pts.length > 1) svg += `<path d="${path}" fill="none" stroke="#6fd3a2" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach(([x, y]) => { svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="#6fd3a2"/>`; });
  const d0 = parseLocalDate(vals[0].date), d1 = parseLocalDate(vals[vals.length - 1].date);
  svg += `<text x="${padL}" y="${H - 3}" class="chart-label">${d0.getDate()}.${pad2(d0.getMonth() + 1)}</text>`;
  svg += `<text x="${W - padR}" y="${H - 3}" text-anchor="end" class="chart-label">${d1.getDate()}.${pad2(d1.getMonth() + 1)}</text>`;
  svg += '</svg>';
  return svg;
}

// ---------- Советы ----------

function viewAdvice() {
  const today = toLocalDate(new Date());
  const s = state.settings;
  const bed = targetBedtimeMin(s);
  const wake = hhmmToMin(s.targetWake);
  const cards = buildAdvice(state.nights, s, today);

  const tips = [
    { t: 'Якорь — подъём', d: `Вставай в ${fmtClock(wake)} семь дней в неделю, даже после поздней ночи. Режим выравнивается по подъёму, а не по отбою.` },
    { t: 'Не спится 20+ минут?', d: 'Не лежи в кровати: встань, включи тусклый свет, без экрана. Вернись, когда снова потянет в сон.' },
    { t: `Кофеин — до ${fmtClock(bed - 8 * 60)}`, d: 'Кофе, крепкий чай, энергетики и кола после этого времени — мимо. Кофеин выводится из организма часами.' },
    { t: 'Экран — в другую комнату', d: `За 60 минут до отбоя (в ${fmtClock(bed - 60)}) телефон — на зарядку подальше от кровати. Для будильника хватит нативного.` },
    { t: 'Кровать — только для сна', d: 'Не работай, не ешь и не смотри видео в постели. Так мозг снова начнёт связывать кровать со сном.' },
    { t: 'Ночной телефон — 10 минут', d: 'Проснулся и взял телефон? Поставь себе лимит 10 минут и вернись в постель. Отметка о ночном телефоне в приложении — уже шаг.' },
    { t: 'Яркий свет утром', d: 'В первые 30 минут после подъёма — окно, балкон или улица. Свет запускает внутренние часы и помогает заснуть вечером.' },
    { t: 'Дневной сон — коротко', d: 'Если совсем невмоготу — 20–30 минут и не позже 15:00. Длинный сон днём съедает ночной.' },
    { t: 'Не отсыпайся больше чем на час', d: `На выходных подъём не позже ${fmtClock(wake + 60)}, иначе в понедельник режим придётся выстраивать заново.` },
    { t: 'Если ночь сорвалась — без драмы', d: `Одна плохая ночь ничего не ломает. Встань в ${fmtClock(wake)}, не отсыпайся днём надолго и ложись раньше вечером.` },
  ];

  return `<header class="page-head"><h1>Советы</h1></header>
  <p class="page-sub">Сверху — наблюдения по твоим записям, ниже — правила, которые реально работают при позднем отбое и бессоннице.</p>
  <div class="section-title">По твоим данным</div>
  ${cards.map(c => `<div class="advice-card"><h3>${c.title}</h3><p>${c.text}</p></div>`).join('')}
  <div class="section-title">Что работает</div>
  <div class="tips-list">
    ${tips.map((tip, i) => `<div class="tip"><span class="tip-num">${i + 1}</span><div class="tip-body"><h3>${tip.t}</h3><p>${tip.d}</p></div></div>`).join('')}
  </div>
  <p class="about">Это общие принципы поведенческой терапии бессонницы (КПТ-И) и гигиены сна, а не медицинская помощь. Если бессонница длится месяцами или есть храп с остановками дыхания — стоит обратиться к врачу.</p>`;
}

// ---------- Настройки ----------

function recalcReminders() {
  const s = state.settings;
  const bed = targetBedtimeMin(s);
  const wake = hhmmToMin(s.targetWake);
  s.reminders.bedtime = fmtClock(bed);
  s.reminders.windDown = fmtClock(bed - 60);
  s.reminders.late = fmtClock(bed + 60);
  s.reminders.morning = fmtClock(wake + 10);
}

function reminderItems(s) {
  const r = s.reminders;
  const bed = targetBedtimeMin(s);
  const after = diffTo(bed, hhmmToMin(r.late));
  return [
    { id: 'windDown', time: r.windDown, title: 'Скоро отбой', summary: 'ХочуСпать: начинай расслабляться', text: 'Пора переходить в режим расслабления: экран в сторону, свет тусклее, дела — на завтра.' },
    { id: 'bedtime', time: r.bedtime, title: 'Пора спать', summary: 'ХочуСпать: пора в постель', text: `Цель по отбою — ${fmtClock(bed)}. Положи телефон и выключай свет.` },
    { id: 'late', time: r.late, title: 'Хватит сидеть в телефоне', summary: 'ХочуСпать: хватит сидеть в телефоне', text: (after > 0 && after < 720 ? `Уже ${fmtDur(after)} после цели по отбою. ` : '') + 'Закрой приложение, экран вниз — и в постель.' },
    { id: 'morning', time: r.morning, title: 'Как спалось?', summary: 'ХочуСпать: запиши утро', text: 'Открой «ХочуСпать» и отметь подъём — 20 секунд.' },
  ];
}

function viewSettings() {
  const s = state.settings;
  const r = s.reminders;
  const targetBed = targetBedtimeMin(s);
  const wake = hhmmToMin(s.targetWake);
  const dis = r.enabled ? '' : ' disabled';
  const notifSupported = typeof Notification !== 'undefined';
  const perm = notifSupported ? Notification.permission : 'unsupported';
  const notifLabel = perm === 'granted' ? 'Системные уведомления разрешены' : perm === 'denied' ? 'Уведомления запрещены в настройках iOS' : perm === 'unsupported' ? 'Системные уведомления недоступны' : 'Разрешить системные уведомления';
  const notifDisabled = perm === 'denied' || perm === 'unsupported' ? ' disabled' : '';

  return `<header class="page-head"><h1>Настройки</h1></header>

  <section class="card">
    <h2 class="card-title">Цель сна</h2>
    <div class="setting-row">
      <div><div class="setting-name">Подъём</div><div class="setting-desc">Фиксируй семь дней в неделю</div></div>
      <input class="input time-input" type="time" value="${s.targetWake}" data-bind="targetWake" aria-label="Целевое время подъёма">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Нужно сна, ч</div><div class="setting-desc">Столько хочешь спать</div></div>
      <input class="input num-input" type="number" inputmode="decimal" min="4" max="12" step="0.25" value="${+(s.sleepNeedMin / 60).toFixed(2)}" data-bind="sleepNeedMin" aria-label="Нужно часов сна">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">На засыпание, мин</div><div class="setting-desc">Запас от «лёг» до «уснул»</div></div>
      <input class="input num-input" type="number" inputmode="numeric" min="0" max="120" step="5" value="${s.latencyBufferMin}" data-bind="latencyBufferMin" aria-label="Запас на засыпание в минутах">
    </div>
    <div class="calc-box"><span>Отбой по цели</span><strong>${fmtClock(targetBed)}</strong></div>
    <p class="tiny">Подъём ${fmtClock(wake)} − сон ${fmtDur(s.sleepNeedMin)} − засыпание ${s.latencyBufferMin} мин = отбой ${fmtClock(targetBed)}.</p>
  </section>

  <section class="card">
    <div class="card-head"><h2 class="card-title">Напоминания</h2>
      <label class="switch"><input type="checkbox" ${r.enabled ? 'checked' : ''} data-bind="remEnabled" aria-label="Включить напоминания"><span></span></label>
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Начать расслабляться</div><div class="setting-desc">За час до отбоя</div></div>
      <input class="input time-input" type="time" value="${r.windDown}" data-bind="remWindDown"${dis} aria-label="Напоминание о расслаблении">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Пора в постель</div><div class="setting-desc">Цель по отбою</div></div>
      <input class="input time-input" type="time" value="${r.bedtime}" data-bind="remBedtime"${dis} aria-label="Напоминание об отбое">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Хватит сидеть в телефоне</div><div class="setting-desc">Через час после отбоя</div></div>
      <input class="input time-input" type="time" value="${r.late}" data-bind="remLate"${dis} aria-label="Ночное напоминание">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Записать утро</div><div class="setting-desc">После подъёма</div></div>
      <input class="input time-input" type="time" value="${r.morning}" data-bind="remMorning"${dis} aria-label="Утреннее напоминание">
    </div>
    <label class="check-row"><input type="checkbox" ${r.auto ? 'checked' : ''} data-bind="remAuto"${dis}><span>Пересчитывать время от цели сна</span></label>
    <button type="button" class="btn secondary btn-block" data-action="rem-calc"${dis}>Пересчитать от цели</button>
    <button type="button" class="btn primary btn-block" data-action="download-ics"${dis}>Скачать .ics для Календаря</button>
    <p class="tiny">Файл добавляет 4 ежедневных напоминания в Apple Календарь — они приходят, даже когда приложение закрыто. Совет: создай в Календаре отдельный календарь «ХочуСпать», чтобы при смене времени удалить старые события одним движением.</p>
    <details class="howto">
      <summary>Как добавить в Календарь</summary>
      <ol>
        <li>Нажми <b>«Скачать .ics для Календаря»</b>. Файл <b>hochuspat-reminders.ics</b> сохранится в «Файлы» → «Загрузки» (или сразу откроется).</li>
        <li>Открой файл и выбери <b>«Календарь»</b>, затем <b>«Добавить всё»</b>.</li>
        <li>Готово: 4 события повторяются каждый день и будят уведомлениями.</li>
        <li>Если поменял время напоминаний — удали старые события «ХочуСпать» и скачай файл заново.</li>
      </ol>
    </details>
    <details class="howto">
      <summary>Как продублировать через Команды (Shortcuts)</summary>
      <ol>
        <li>Открой приложение <b>«Команды»</b> → вкладка <b>«Автоматизация»</b> → «+».</li>
        <li>Выбери <b>«Время суток»</b>, например ${r.bedtime}, и <b>«Ежедневно»</b>.</li>
        <li>Добавь действие <b>«Показать уведомление»</b> с текстом «Пора спать. Положи телефон».</li>
        <li>Выключи «Спрашивать до запуска» (или оставляй — тогда нужно подтверждать).</li>
        <li>Повтори для ${r.windDown} (расслабиться) и ${r.morning} (записать утро).</li>
      </ol>
    </details>
  </section>

  <section class="card">
    <h2 class="card-title">Пока приложение открыто</h2>
    <label class="check-row"><input type="checkbox" ${s.inAppReminders ? 'checked' : ''} data-bind="inApp"><span>Показывать напоминания в приложении</span></label>
    <button type="button" class="btn secondary btn-block" data-action="request-notif"${notifDisabled}>${notifLabel}</button>
    <p class="tiny">Работает, только когда «ХочуСпать» открыто (на iPhone — ещё и когда приложение добавлено на экран «Домой»). Если уведомления запрещены — включи их в Настройки → «ХочуСпать» → Уведомления. Основные напоминания при закрытом приложении — через Календарь или Команды.</p>
  </section>

  <section class="card">
    <h2 class="card-title">Фокус «Сон»</h2>
    <p class="setting-desc">Настрой один раз в iPhone: Настройки → Фокус → Сон → Расписание: с ${fmtClock(targetBed)} до ${fmtClock(wake)}. Включи «Экран приглушается» и поставь расписание на все дни. Так экран сам погаснет в момент отбоя, а утром мягко засветится.</p>
  </section>

  <section class="card">
    <h2 class="card-title">Данные</h2>
    <p class="setting-desc">Всё хранится только на этом iPhone, в браузере. Если очистишь данные сайтов в Safari — записи пропадут, поэтому иногда делай резервную копию.</p>
    <div class="row2">
      <button type="button" class="btn secondary" data-action="export-data">Экспорт</button>
      <button type="button" class="btn secondary" data-action="import-data">Импорт</button>
    </div>
    <input type="file" id="import-file" accept=".json,application/json" hidden>
    <button type="button" class="link-btn danger" data-action="clear-data">Удалить все данные</button>
  </section>

  <p class="about">ХочуСпать · v1.0 · работает офлайн · без аккаунтов и рекламы</p>`;
}

function handleBind(el) {
  const s = state.settings;
  const key = el.dataset.bind;

  if (el.type === 'checkbox') {
    if (key === 'remEnabled') s.reminders.enabled = el.checked;
    else if (key === 'inApp') s.inAppReminders = el.checked;
    else if (key === 'remAuto') { s.reminders.auto = el.checked; if (el.checked) recalcReminders(); }
  } else if (key === 'targetWake') {
    if (!/^\d{2}:\d{2}$/.test(el.value)) return;
    s.targetWake = el.value;
    if (s.reminders.auto) recalcReminders();
  } else if (key === 'sleepNeedMin') {
    const h = parseFloat(String(el.value).replace(',', '.'));
    if (!Number.isFinite(h)) return;
    s.sleepNeedMin = Math.round(Math.min(12, Math.max(4, h)) * 60);
    if (s.reminders.auto) recalcReminders();
  } else if (key === 'latencyBufferMin') {
    const v = parseInt(el.value, 10);
    if (!Number.isFinite(v)) return;
    s.latencyBufferMin = Math.min(120, Math.max(0, v));
    if (s.reminders.auto) recalcReminders();
  } else if (key === 'remWindDown' || key === 'remBedtime' || key === 'remLate' || key === 'remMorning') {
    if (!/^\d{2}:\d{2}$/.test(el.value)) return;
    const map = { remWindDown: 'windDown', remBedtime: 'bedtime', remLate: 'late', remMorning: 'morning' };
    s.reminders[map[key]] = el.value;
    s.reminders.auto = false;
  }
  persist();
  render();
}

function downloadIcs() {
  const s = state.settings;
  if (!s.reminders.enabled) { toast('Сначала включи напоминания'); return; }
  const today = toLocalDate(new Date());
  const items = reminderItems(s).map(it => ({ id: it.id, time: it.time, summary: it.summary, description: it.text }));
  const ics = buildIcs(items, today, new Date());
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'hochuspat-reminders.ics';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Файл .ics скачан. Открой его и добавь события в Календарь.');
}

function exportData() {
  const data = JSON.stringify({
    app: 'hochuspat', version: 1, exportedAt: new Date().toISOString(),
    settings: state.settings, nights: state.nights,
  }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `hochuspat-backup-${toLocalDate(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Резервная копия сохранена');
}

async function onImportFile(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const nights = Array.isArray(data) ? data : data && data.nights;
    if (!Array.isArray(nights)) throw new Error('bad file');
    const clean = nights
      .filter(n => n && typeof n.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(n.date) && n.bedAt && n.sleepAt && n.wakeAt)
      .map(n => ({
        id: n.id || uid(), date: n.date, bedAt: n.bedAt, sleepAt: n.sleepAt, wakeAt: n.wakeAt,
        events: Array.isArray(n.events) ? n.events : [],
        evening: n.evening && typeof n.evening === 'object' ? n.evening : {},
        morning: n.morning && typeof n.morning === 'object' ? n.morning : {},
        createdAt: n.createdAt || n.bedAt, updatedAt: n.updatedAt || n.bedAt,
      }));
    if (nights.length && !clean.length) throw new Error('no valid nights');
    state.nights = clean;
    state.active = null;
    state.meta = { reminded: {} };
    if (data && !Array.isArray(data) && data.settings && typeof data.settings === 'object') {
      state.settings = {
        ...state.settings,
        ...data.settings,
        reminders: { ...state.settings.reminders, ...(data.settings.reminders || {}) },
      };
    }
    sortNights();
    persist();
    render();
    toast(`Импортировано ночей: ${clean.length}`);
  } catch (e) {
    toast('Не получилось прочитать файл. Нужен JSON из экспорта «ХочуСпать».');
  }
}

async function requestNotifications() {
  if (typeof Notification === 'undefined') { toast('Системные уведомления здесь недоступны'); return; }
  try {
    const p = await Notification.requestPermission();
    if (p === 'granted') toast('Уведомления разрешены');
    else toast('Не разрешены — остаются напоминания в приложении и Календарь');
    render();
  } catch (e) {
    toast('Не получилось запросить разрешение');
  }
}

// ---------- Напоминания в приложении ----------

function renderReminder() {
  if (!reminder) { reminderRoot.innerHTML = ''; return; }
  reminderRoot.innerHTML = `<div class="reminder" role="alert">
    <div class="reminder-body"><strong>${reminder.title}</strong><span>${reminder.text}</span></div>
    <button type="button" class="btn primary small" data-action="reminder-ok">Ок</button>
  </div>`;
}

async function notifySystem(title, body) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.ready;
    if (reg && reg.showNotification) {
      await reg.showNotification(title, { body, icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: 'hochuspat-reminder' });
    }
  } catch (e) { /* системное уведомление — необязательно */ }
}

function pruneReminded(today) {
  const cutoff = addDays(today, -14);
  for (const k of Object.keys(state.meta.reminded)) {
    if (k.slice(0, 10) < cutoff) delete state.meta.reminded[k];
  }
}

function checkReminders(now) {
  const s = state.settings;
  if (!s.inAppReminders || !s.reminders.enabled) return;
  const mins = nowClock(now);
  const today = toLocalDate(now);
  const active = !!state.active;
  let changed = false;
  for (const it of reminderItems(s)) {
    const eligible = it.id === 'morning' ? active : !active;
    if (!eligible) continue;
    const diff = diffTo(hhmmToMin(it.time), mins);
    if (diff > 9) continue;
    const key = `${today}:${it.id}`;
    if (state.meta.reminded[key]) continue;
    state.meta.reminded[key] = true;
    changed = true;
    showReminder(it);
    notifySystem(it.title, it.text);
  }
  if (changed) { pruneReminded(today); persist(); }
}

function showReminder(it) {
  reminder = it;
  renderReminder();
}

// ---------- Действия ----------

const actions = {
  tab(el) { tab = el.dataset.tab; render(); window.scrollTo(0, 0); },
  'open-evening'() { openEvening(); },
  'close-sheet'() { closeSheet(); },
  'confirm-yes'() {
    const fn = sheet && sheet.type === 'confirm' ? sheet.data.onConfirm : null;
    if (fn) fn();
  },
  pick(el) { pickValue(el); },
  'start-sleep'() { startSleep(); },
  'night-event'(el) { logNightEvent(el.dataset.kind); },
  'finish-night'() { openMorning(); },
  'cancel-night'() {
    confirmSheet('Отменить ночь?', 'Запись об этой ночи не сохранится.', 'Отменить ночь', () => {
      state.active = null;
      persist();
      closeSheet();
      render();
      toast('Ночь отменена');
    });
  },
  'save-morning'() { saveMorning(); },
  'add-manual'() { openNightForm(null); },
  'edit-night'(el) {
    const n = state.nights.find(x => x.id === el.dataset.id);
    if (n) openNightForm(n);
  },
  'save-night'() { saveNightForm(); },
  'delete-night'() {
    if (!sheet || sheet.type !== 'night' || !sheet.editId) return;
    const id = sheet.editId;
    confirmSheet('Удалить запись?', 'Ночь исчезнет из статистики. Это действие нельзя отменить.', 'Удалить', () => {
      state.nights = state.nights.filter(n => n.id !== id);
      persist();
      closeSheet();
      render();
      toast('Запись удалена');
    });
  },
  period(el) { period = Number(el.dataset.days) === 30 ? 30 : 7; render(); },
  'rem-calc'() {
    state.settings.reminders.auto = true;
    recalcReminders();
    persist();
    render();
    toast('Время напоминаний пересчитано от цели');
  },
  'download-ics'() { downloadIcs(); },
  'export-data'() { exportData(); },
  'import-data'() {
    const inp = document.getElementById('import-file');
    if (inp) inp.click();
  },
  'clear-data'() {
    confirmSheet('Удалить все данные?', 'Все ночи, настройки и активная запись исчезнут с этого iPhone. Резервную копию лучше сделать заранее.', 'Удалить всё', () => {
      const fresh = defaultState();
      state.nights = fresh.nights;
      state.settings = fresh.settings;
      state.active = null;
      state.meta = fresh.meta;
      persist();
      closeSheet();
      render();
      toast('Данные удалены');
    });
  },
  'request-notif'() { requestNotifications(); },
  'reminder-ok'() {
    const wasMorning = reminder && reminder.id === 'morning';
    reminder = null;
    renderReminder();
    if (wasMorning && state.active) openMorning();
  },
};

// ---------- События и запуск ----------

document.addEventListener('click', e => {
  const el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});

document.addEventListener('change', e => {
  const t = e.target;
  if (!t) return;
  if (t.id === 'import-file') { onImportFile(t); return; }
  const sf = t.closest ? t.closest('[data-sheet-field]') : null;
  if (sf && sheet) { sheet.data[sf.dataset.sheetField] = sf.value; return; }
  const b = t.closest ? t.closest('[data-bind]') : null;
  if (b) handleBind(b);
});

function tick() {
  const now = new Date();
  const key = clockKeyOf(now);
  if (key === lastClockKey) return;
  lastClockKey = key;
  if (tab === 'today' && !sheet) render();
  checkReminders(now);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  lastClockKey = '';
  tick();
  if (!sheet) render();
});

render();
setInterval(tick, 15000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
