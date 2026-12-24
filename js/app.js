// ХочуСпать — интерфейс и логика PWA.
// Хранит всё локально, работает без интернета, без аккаунтов и рекламы.

import {
  MIN, pad2, toLocalDate, parseLocalDate, addDays, daysBetween, hhmmToMin, clockOf, fmtClock, fmtDur, fmtDurSigned, fmtDec,
  fmtDateShort, plural, targetBedtimeMin, expectedWakeDate, signedClockDiff, buildManualTimes, buildSessionTimes,
  validateTimes, nightMetrics, summarize, correlations, correlationStrength, buildAdvice, computeStepPlan,
  FOCUS_PRESETS, focusPreset, computeFocusResult, earlyComparisons, morningRecovery, eveningEnergyDay,
} from './stats.js';
import { loadState, saveState, defaultState, uid, sanitizeState } from './store.js';
import { buildIcs } from './ics.js';

const viewEl = document.getElementById('view');
const sheetRoot = document.getElementById('sheet-root');
const reminderRoot = document.getElementById('reminder-root');
const updateRoot = document.getElementById('update-root');
const toastEl = document.getElementById('toast');

let state = loadState();
let tab = 'today';
let period = 7;
let sheet = null;
let reminder = null;
let lastClockKey = '';
let toastTimer = null;
let saveFailed = false;
let updateReady = false;
let reloadingForUpdate = false;
let swRegistration = null;
let persistGranted; // undefined — неизвестно, true/false — ответ браузера

const MOON_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.5 14.2A8.7 8.7 0 0 1 9.8 3.5a8.7 8.7 0 1 0 10.7 10.7Z"/></svg>';
const SCREEN_OPTS = [[0, '0'], [15, '15 мин'], [30, '30 мин'], [60, '1 ч'], [90, '1,5 ч'], [120, '2 ч+']];
const NAP_OPTS = [[0, 'Не спал'], [20, '20 мин'], [40, '40 мин'], [60, '1 ч'], [90, '1,5 ч+']];
const WASO_OPTS = [[0, 'Не просыпался'], [10, 'меньше 15 мин'], [20, '15–30 мин'], [45, '30–60 мин'], [75, 'больше часа']];
const PHONE_OPTS = [[0, 'Нет'], [1, '1 раз'], [2, '2–3 раза'], [3, 'Долго сидел']];
const CAFFEINE_OPTS = [[0, '0'], [1, '1 порция'], [2, '2+']];
const ALCOHOL_OPTS = [[0, 'Нет'], [1, '1–2'], [2, '3+']];
const SCALE_TEXT = {
  mood: ['Плохо', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'],
  stress: ['Спокойно', 'Слегка', 'Средне', 'Напряжённо', 'Очень напряжённо'],
  recovery: ['Разбитый', 'Так себе', 'Нормально', 'Отдохнувший', 'Полностью восстановился'],
  moodMorning: ['Подавленное', 'Так себе', 'Нейтральное', 'Хорошее', 'Отличное'],
  energyDay: ['Выжат', 'Мало сил', 'Средне', 'Много сил', 'Полон сил'],
};
const EVENING_KEYS = ['mood', 'stress', 'screenMin', 'napMin', 'energyDay'];
const HARD_SLEEP_MIN = 360;
const HARD_FALL_ASLEEP_CLOCK = 180; // 03:00

// ---------- Утилиты ----------

const nowClock = (d = new Date()) => d.getHours() * 60 + d.getMinutes();
const clockKeyOf = (d = new Date()) => fmtClock(nowClock(d));
const diffTo = (fromMin, toMin) => ((toMin - fromMin) % 1440 + 1440) % 1440;

function persist() {
  const ok = saveState(state);
  if (!ok) {
    saveFailed = true;
    toast('Не удалось сохранить данные на устройстве', 6000);
  } else if (saveFailed) {
    saveFailed = false;
  }
  return ok;
}

function toast(text, ms = 3000) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function sortNights() {
  state.nights.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function currentPlan() {
  return computeStepPlan(state.nights, state.settings, toLocalDate(new Date()));
}

function isStandalone() {
  try {
    return (typeof navigator !== 'undefined' && navigator.standalone === true) ||
      (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  } catch (e) {
    return false;
  }
}

function tabWarned() {
  try { return sessionStorage.getItem('hochuspat.tabWarned') === '1'; } catch (e) { return false; }
}

function markTabWarned() {
  try { sessionStorage.setItem('hochuspat.tabWarned', '1'); } catch (e) { /* ignore */ }
}

// Дата подъёма для текущего вечера/ночи.
function tonightWakeDate() {
  return toLocalDate(expectedWakeDate(new Date(), hhmmToMin(state.settings.targetWake)));
}

function activeFocusPreset(dateStr) {
  if (!state.focus) return null;
  if (dateStr < state.focus.startDate || dateStr > state.focus.endDate) return null;
  return focusPreset(state.focus.key) || { key: state.focus.key, title: state.focus.key, short: state.focus.key, desc: '' };
}

function remindersSnapshot() {
  const r = state.settings.reminders;
  return { windDown: r.windDown, bedtime: r.bedtime, late: r.late, morning: r.morning };
}

function remindersMatchSnapshot() {
  const snap = state.meta.onboarding && state.meta.onboarding.remindersSnapshot;
  if (!snap) return false;
  const cur = remindersSnapshot();
  return ['windDown', 'bedtime', 'late', 'morning'].every(k => snap[k] === cur[k]);
}

function banners(install) {
  let h = '';
  if (saveFailed) {
    h += '<div class="save-error">Не удалось сохранить данные — возможно, закончилось место или хранилище недоступно. Сделай экспорт и освободи место.</div>';
  }
  if (install && !isStandalone()) {
    h += '<section class="card install-banner"><strong>Это вкладка браузера</strong><p>Данные отсюда не попадут в приложение с экрана «Домой». Открой сайт в Safari → «Поделиться» → «На экран „Домой“» и пользуйся иконкой.</p></section>';
  }
  return h;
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
  if (state.active) return banners(false) + head + activeCard(now);
  return banners(true) + head + statusCard(now) + onboardingCard(today) + lastNightCard(today, now) + hardNightCard(today) + focusCard(today);
}

function stepNoteHtml(plan) {
  if (!plan.enabled) return '';
  if (plan.phase === 'baseline') {
    return `<p class="step-note">Сбор базы: <b>${plan.baselineCount} из ${plan.baselineNeed}</b> ночей${plan.totalSteps > 0 ? ` · цель — отбой <b>${fmtClock(plan.finalBedClock)}</b>` : ''}</p>`;
  }
  if (plan.phase === 'final') {
    return `<p class="step-note">Финальная ступень · цель <b>${fmtClock(plan.finalBedClock)}–${fmtClock(plan.finalAnchorClock)}</b></p>`;
  }
  return `<p class="step-note">Ступень <b>${plan.stepIndex + 1} из ${plan.totalSteps + 1}</b> · до следующей — ${plan.nightsToNext} ${plural(plan.nightsToNext, ['хорошая ночь', 'хорошие ночи', 'хороших ночей'])} · цель ${fmtClock(plan.finalBedClock)}</p>`;
}

function statusCard(now) {
  const s = state.settings;
  const plan = currentPlan();
  const bed = plan.bedClock;
  const wake = plan.anchorClock;
  const mins = nowClock(now);
  let title, text, tone = '';
  const baseline = plan.enabled && plan.phase === 'baseline';

  if (baseline) {
    title = `Сбор базы: ${plan.baselineCount} из ${plan.baselineNeed} ночей`;
    text = plan.baselineCount > 0
      ? `Первые 5 ночей просто записывай сон без требований и оценок. Дальше отбой будет сдвигаться на 15 минут раньше после 3 хороших ночей подряд. Ориентир сейчас — отбой ${fmtClock(bed)}, подъём ${fmtClock(wake)}.`
      : `Просто записывай сон первые 5 ночей — без требований. Дальше отбой начнёт сдвигаться к цели ${fmtClock(plan.finalBedClock)} шагами по 15 минут.`;
  } else {
    const late = diffTo(bed, mins);
    const toWake = diffTo(wake, mins);
    const remaining = diffTo(mins, wake);
    if (late < toWake) {
      if (late < 45) {
        title = 'Пора в постель';
        text = `Цель по отбою — ${fmtClock(bed)}. Закрывай дела: экран в сторону, свет тусклее.` +
          (plan.enabled && plan.phase !== 'final' ? ` Если в начале окна ещё не хочется спать — не заставляй себя, но подъём в ${fmtClock(wake)} остаётся.` : '');
      } else if (remaining <= 240) {
        tone = ' late';
        title = 'Скоро подъём';
        text = `Цель — встать в ${fmtClock(wake)}. Если ночь сорвалась, всё равно встань по будильнику, а вечером ложись по ступени.`;
      } else {
        tone = ' late';
        title = plan.enabled ? `Уже на ${fmtDur(late)} позже ступени` : `Уже на ${fmtDur(late)} позже цели`;
        text = `Ложись, как только получится, а подъём оставь на ${fmtClock(wake)} — так режим выровняется быстрее, чем если отсыпаться.` +
          (plan.enabled && plan.nightsBadStreak === 0 && plan.nightsToNext === 1 ? ' Одна хорошая ночь — и ступень сдвинется раньше.' : '');
      }
    } else {
      title = `До отбоя ${fmtDur(diffTo(mins, bed))}`;
      text = plan.enabled && plan.phase !== 'final'
        ? `Текущая ступень: отбой в ${fmtClock(bed)}, подъём в ${fmtClock(wake)}. Если в начале окна ещё не хочется спать — не заставляй себя, но подъём в ${fmtClock(wake)} остаётся.`
        : `Цель на сегодня: отбой в ${fmtClock(bed)}, подъём в ${fmtClock(wake)}.`;
    }
  }

  return `<section class="card hero${tone}">
    <div class="hero-kicker">${baseline ? 'База' : 'Цель сна'}</div>
    <h2 class="hero-title">${title}</h2>
    <p class="hero-text">${text}</p>
    <div class="schedule-row">
      <div class="schedule-item"><span class="schedule-label">Отбой</span><span class="schedule-value">${fmtClock(bed)}</span></div>
      <span class="schedule-arrow">→</span>
      <div class="schedule-item"><span class="schedule-label">Подъём</span><span class="schedule-value">${fmtClock(wake)}</span></div>
      <div class="schedule-item right"><span class="schedule-label">В постели</span><span class="schedule-value">${fmtDur(plan.windowMin)}</span></div>
    </div>
    ${stepNoteHtml(plan)}
    <button type="button" class="btn primary btn-block" data-action="start-sleep-now">Иду спать</button>
    <button type="button" class="link-btn accent" data-action="open-evening">Отметить вечер</button>
  </section>`;
}

function activeCard(now) {
  const a = state.active;
  const bed = new Date(a.bedAt);
  const inBedMin = Math.max(0, (now - bed) / MIN);
  const plan = currentPlan();

  if (inBedMin > 20 * 60) {
    return `<section class="card hero late">
      <div class="hero-kicker">Запись открыта</div>
      <h2 class="hero-title">Ночь затянулась</h2>
      <p class="hero-text">Ты нажал «Иду спать» ${fmtDateShort(toLocalDate(bed))} в ${fmtClock(clockOf(bed))}, а запись всё ещё открыта. Похоже, забыл отметить подъём.</p>
      <button type="button" class="btn primary btn-block" data-action="finish-night">Завершить и заполнить</button>
      <button type="button" class="btn ghost btn-block danger" data-action="cancel-night">Удалить эту ночь</button>
    </section>`;
  }

  // Подъём не отмечен, а день уже давно идёт.
  let expectedWake = parseLocalDate(a.date);
  expectedWake.setHours(Math.floor(plan.anchorClock / 60), plan.anchorClock % 60, 0, 0);
  if (expectedWake.getTime() <= bed.getTime()) expectedWake = new Date(expectedWake.getTime() + 86400000);
  if (now.getTime() > expectedWake.getTime() + 120 * MIN) {
    return `<section class="card hero late">
      <div class="hero-kicker">Подъём не отмечен</div>
      <h2 class="hero-title">Ты не отметил подъём</h2>
      <p class="hero-text">Ночь началась ${fmtDateShort(toLocalDate(bed))} в ${fmtClock(clockOf(bed))}, а подъём так и не записан. Во сколько ты встал? Время можно поправить в следующем окне.</p>
      <button type="button" class="btn primary btn-block" data-action="finish-night" data-wake="anchor">Записать подъём</button>
      <button type="button" class="btn ghost btn-block danger" data-action="cancel-night">Удалить ночь</button>
    </section>`;
  }

  const ev = a.evening || {};
  const needEvening = EVENING_KEYS.some(k => ev[k] === null || ev[k] === undefined);
  const focusP = a.focusKey && state.focus && a.focusKey === state.focus.key ? focusPreset(state.focus.key) : null;
  const needFocus = !!(focusP && a.focusFollowed === null || focusP && a.focusFollowed === undefined);
  let eveningLink = '';
  if (needEvening || needFocus) {
    const label = needEvening && needFocus
      ? 'Добавить вечерние оценки и отметку фокуса'
      : needEvening
        ? 'Добавить вечерние оценки'
        : `Отметить фокус: ${focusP.short}`;
    eveningLink = `<button type="button" class="link-btn accent" data-action="edit-evening">${label}</button>`;
  }

  const events = (a.events || []).map(e =>
    `<span class="event-pill${e.type === 'phone' ? ' phone' : ''}">${fmtClock(clockOf(e.at))} · ${e.type === 'phone' ? 'телефон' : 'проснулся'}</span>`
  ).join('');

  return `<section class="card hero hero-night">
    <div class="night-top"><span class="pill">Ночь идёт</span><span class="muted">${fmtDur(inBedMin)} в постели</span></div>
    <div class="night-clock">${fmtClock(nowClock(now))}</div>
    <p class="hero-text">Лёг в ${fmtClock(clockOf(bed))}. Яркость экрана — на минимум, а лучше сразу закрыть приложение.</p>
    ${eveningLink ? `<div class="events">${eveningLink}</div>` : ''}
    ${events ? `<div class="events">${events}</div>` : ''}
    <button type="button" class="btn primary btn-block" data-action="finish-night">Проснулся окончательно</button>
    <div class="row2">
      <button type="button" class="btn secondary" data-action="night-event" data-kind="awake">Проснулся ночью</button>
      <button type="button" class="btn secondary" data-action="night-event" data-kind="phone">Сижу в телефоне</button>
    </div>
    <p class="tiny">Открыл приложение ночью — просто отметься и возвращайся в постель. Если взял телефон, поставь себе лимит 10 минут.</p>
    <button type="button" class="link-btn danger" data-action="cancel-night">Отменить ночь</button>
  </section>`;
}

function onboardingCard(today) {
  const ob = state.meta.onboarding;
  if (ob.dismissed) return '';
  const standalone = isStandalone();
  const nightsDone = state.nights.length > 0;
  const remindersOk = !!ob.remindersDone && remindersMatchSnapshot();
  const remindersStale = !!ob.remindersDone && !remindersOk;
  const focusOk = !!ob.focusDone;
  const doneCount = [standalone, remindersOk, focusOk, nightsDone].filter(Boolean).length;
  if (doneCount >= 4) return '';
  const plan = currentPlan();

  const check = ok => `<span class="onboard-check">${ok ? '✓' : ''}</span>`;
  return `<section class="card onboard">
    <div class="card-head"><h2 class="card-title">Настройка: ${doneCount} из 4</h2><button type="button" class="link-inline" data-action="onboard-dismiss">Скрыть</button></div>
    <ul class="onboard-list">
      <li class="onboard-item${standalone ? ' done' : ''}">${check(standalone)}<div class="onboard-body"><span class="onboard-title">Открыто с иконки на экране «Домой»</span><span class="onboard-desc">${standalone ? 'Готово — данные сохраняются в приложении.' : 'В Safari: «Поделиться» → «На экран „Домой“», потом открывай «ХочуСпать» с иконки.'}</span></div></li>
      <li><button type="button" class="onboard-item${remindersOk ? ' done' : ''}" data-action="onboard-toggle" data-key="reminders">${check(remindersOk)}<span class="onboard-body"><span class="onboard-title">Напоминания добавлены в Календарь</span><span class="onboard-desc">${remindersOk ? 'Готово. Если время изменится, приложение подскажет обновить файл.' : remindersStale ? 'Время изменилось — скачай .ics заново в Настройках и отметь этот пункт снова.' : 'Настройки → «Скачать .ics для Календаря» → добавить события. Потом нажми сюда.'}</span></span></button></li>
      <li><button type="button" class="onboard-item${focusOk ? ' done' : ''}" data-action="onboard-toggle" data-key="focus">${check(focusOk)}<span class="onboard-body"><span class="onboard-title">Фокус «Сон» настроен</span><span class="onboard-desc">${focusOk ? 'Готово.' : `Настройки iPhone → Фокус → Сон: расписание с ${fmtClock(plan.bedClock)} до ${fmtClock(plan.anchorClock)}. Потом нажми сюда.`}</span></span></button></li>
      <li class="onboard-item${nightsDone ? ' done' : ''}">${check(nightsDone)}<div class="onboard-body"><span class="onboard-title">Первая ночь записана</span><span class="onboard-desc">${nightsDone ? 'Готово — можно смотреть статистику.' : 'Вечером нажми «Иду спать», утром — «Проснулся».'}</span></div></li>
    </ul>
  </section>`;
}

function nightSummaryCard(rec, title) {
  const m = nightMetrics(rec);
  const r = morningRecovery(rec);
  const plan = currentPlan();
  const targetSleep = state.settings.sleepNeedMin;
  const bedDiff = signedClockDiff(m.bedClock, plan.bedClock);
  const bedCompare = Math.abs(bedDiff) <= 5
    ? `как ${plan.enabled ? 'ступень' : 'цель'}`
    : `${bedDiff > 0 ? 'позже' : 'раньше'} ${plan.enabled ? 'ступени' : 'цели'} на ${fmtDur(Math.abs(bedDiff))}`;
  const awake = m.awakenings
    ? `<div class="last-item"><span class="last-val">${m.awakenings}</span><span class="last-label">${plural(m.awakenings, ['пробуждение', 'пробуждения', 'пробуждений'])}</span></div>`
    : '';
  return `<section class="card">
    <div class="card-head"><h2 class="card-title">${title}</h2><button type="button" class="link-inline" data-action="edit-night" data-id="${rec.id}">Изменить</button></div>
    <div class="last-grid">
      <div class="last-main"><span class="last-big">${fmtDur(m.sleepMin)}</span><span class="last-label">сон</span></div>
      ${r !== null ? `<div class="last-item"><span class="last-val">${r}/5</span><span class="last-label">восстановление</span></div>` : ''}
      <div class="last-item"><span class="last-val">${Math.round(m.latency)} мин</span><span class="last-label">засыпание</span></div>
      <div class="last-item"><span class="last-val">${Math.round(m.efficiency)}%</span><span class="last-label">эффективность</span></div>
      ${awake}
    </div>
    <p class="last-meta">Лёг в ${fmtClock(m.bedClock)} · уснул в ${fmtClock(m.sleepClock)} · подъём в ${fmtClock(m.wakeClock)} · в постели ${fmtDur(m.timeInBed)}${m.wasoMin > 0 ? ` · не спал ночью ${fmtDur(m.wasoMin)}` : ''}</p>
    <p class="last-meta">Сон ${fmtDur(m.sleepMin)} · ориентир ${fmtDur(targetSleep)} (${fmtDurSigned(m.sleepMin - targetSleep)}) · отбой ${bedCompare}${m.phoneNightLevel > 0 ? ' · ночной телефон' : ''}</p>
  </section>`;
}

function lastNightCard(today, now) {
  const rec = state.nights.find(n => n.date === today);
  if (rec) return nightSummaryCard(rec, 'Прошлая ночь');

  const plan = currentPlan();
  const mins = nowClock(now);
  if (diffTo(plan.anchorClock, mins) < diffTo(plan.anchorClock, plan.bedClock)) {
    return `<section class="card empty">
      <p>За прошлую ночь записи нет. Если забыл отметиться — добавь вручную, это займёт полминуты.</p>
      <button type="button" class="btn secondary btn-block" data-action="add-manual">Добавить ночь вручную</button>
    </section>`;
  }
  return '';
}

function hardNightCard(today) {
  const rec = state.nights.find(n => n.date === today);
  if (!rec) return '';
  const m = nightMetrics(rec);
  if (!(m.sleepMin < HARD_SLEEP_MIN || m.sleepClock >= HARD_FALL_ASLEEP_CLOCK)) return '';
  const plan = currentPlan();
  return `<section class="card">
    <h2 class="card-title">План трудной ночи</h2>
    <p class="setting-desc">Прошлая ночь была короткой (${fmtDur(m.sleepMin)} сна). Что сделать сегодня:</p>
    <p class="setting-desc" style="margin-top:8px">Не садись за руль сонным. Если совсем тяжело — днём не больше 20 минут и до 15:00. Не отсыпайся до полудня: подъём в ${fmtClock(plan.anchorClock)} (максимум +30–60 мин, если совсем не спал). Вечером ложись по ступени в ${fmtClock(plan.bedClock)}.</p>
  </section>`;
}

function focusCard(today) {
  const plan = currentPlan();
  const f = state.focus;
  if (!f) {
    return `<section class="card focus-card">
      <div class="card-head"><h2 class="card-title">Фокус на 7 ночей</h2><span class="pill">эксперимент</span></div>
      <p class="focus-desc">Один маленький эксперимент на неделю. Выбери, что будешь проверять 7 ночей, отмечай соблюдение вечером — а в конце посмотрим, что изменилось.</p>
      <button type="button" class="btn secondary btn-block" data-action="open-focus">Выбрать фокус</button>
    </section>`;
  }
  const res = computeFocusResult(f, state.nights, today);
  const preset = (res && res.preset) || focusPreset(f.key) || { title: f.key, short: f.key, desc: '' };
  if (res && res.done) {
    return `<section class="card focus-card">
      <div class="card-head"><h2 class="card-title">Фокус завершён</h2><span class="pill">7 ночей</span></div>
      <h3 class="focus-title">${preset.title}</h3>
      <p class="focus-desc">Неделя эксперимента позади. Итог — в разделе «Советы».</p>
      <div class="row2" style="margin-top:0">
        <button type="button" class="btn primary" data-action="tab" data-tab="advice">Открыть итог</button>
        <button type="button" class="btn secondary" data-action="finish-focus">Завершить</button>
      </div>
    </section>`;
  }
  const currentNight = Math.min(7, ((res ? res.elapsedNights : 0) + 1));
  const followed = res ? res.followedCount : 0;
  const answered = res ? res.answeredCount : 0;
  const expCount = res ? res.experimentNightsCount : 0;
  return `<section class="card focus-card">
    <div class="card-head"><h2 class="card-title">Фокус на 7 ночей</h2><span class="pill">Ночь ${currentNight} из 7</span></div>
    <h3 class="focus-title">${preset.title}</h3>
    <p class="focus-desc">${preset.desc}</p>
    <p class="focus-progress">Соблюдал: ${followed} из ${answered} ${plural(answered, ['отмеченной ночи', 'отмеченных ночей', 'отмеченных ночей'])}${expCount > answered ? ` · записей за фокус: ${expCount}` : ''}</p>
    <button type="button" class="link-btn danger" data-action="cancel-focus">Прервать фокус</button>
  </section>`;
}

// ---------- Нижние шторки ----------

function openEveningPre() {
  if (state.active) { openEveningActive(); return; }
  sheet = { type: 'evening', mode: 'pre', data: { mood: null, stress: null, energyDay: null, screenMin: null, napMin: null, caffeine: null, alcohol: null, focusFollowed: null } };
  renderSheet();
}

function openEveningActive() {
  if (!state.active) return;
  const ev = state.active.evening || {};
  sheet = {
    type: 'evening', mode: 'active',
    data: {
      mood: ev.mood ?? null, stress: ev.stress ?? null, energyDay: ev.energyDay ?? null,
      screenMin: ev.screenMin ?? null, napMin: ev.napMin ?? null, caffeine: ev.caffeine ?? null, alcohol: ev.alcohol ?? null,
      focusFollowed: state.active.focusFollowed === true ? 1 : state.active.focusFollowed === false ? 0 : null,
    },
  };
  renderSheet();
}

function closeSheet() {
  sheet = null;
  renderSheet();
}

function renderSheet() {
  const app = document.querySelector('.app');
  if (!sheet) {
    sheetRoot.innerHTML = '';
    document.body.classList.remove('sheet-open');
    if (app) app.inert = false;
    if (sheetReturnFocus && document.contains(sheetReturnFocus) && typeof sheetReturnFocus.focus === 'function') {
      try { sheetReturnFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    sheetReturnFocus = null;
    return;
  }
  let inner = '';
  if (sheet.type === 'evening') inner = eveningSheet();
  else if (sheet.type === 'morning') inner = morningSheet();
  else if (sheet.type === 'night') inner = nightFormSheet();
  else if (sheet.type === 'confirm') inner = confirmSheetHtml();
  else if (sheet.type === 'focus') inner = focusSheet();
  const prevFocus = document.activeElement;
  if (prevFocus && !sheetRoot.contains(prevFocus) && prevFocus !== document.body && typeof prevFocus.focus === 'function') {
    sheetReturnFocus = prevFocus;
  }
  sheetRoot.innerHTML = `<div class="backdrop" data-action="close-sheet"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">${inner}</div>`;
  document.body.classList.add('sheet-open');
  if (app) app.inert = true;
  const sheetEl = sheetRoot.querySelector('.sheet');
  if (sheetEl) {
    try { sheetEl.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
}

let sheetReturnFocus = null;

function confirmSheet(title, text, label, onConfirm, cancelLabel = 'Отмена') {
  sheet = { type: 'confirm', data: { title, text, label, onConfirm, cancelLabel } };
  renderSheet();
}

function confirmSheetHtml() {
  const d = sheet.data;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2 id="sheet-title">${d.title}</h2></div>
  <p class="sheet-sub">${d.text}</p>
  <div class="row2">
    <button type="button" class="btn secondary" data-action="close-sheet">${d.cancelLabel}</button>
    <button type="button" class="btn primary" data-action="confirm-yes">${d.label}</button>
  </div>`;
}

function scaleField(name, label, ends, value, hint = '') {
  return `<div class="field">
    <div class="field-head"><span class="field-label">${label}</span>${hint ? `<span class="field-hint">${hint}</span>` : ''}</div>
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

function eveningFocusPresetForSheet() {
  const nightDate = sheet && sheet.mode === 'active' && state.active ? state.active.date : tonightWakeDate();
  return activeFocusPreset(nightDate);
}

function eveningSheet() {
  const d = sheet.data;
  const f = eveningFocusPresetForSheet();
  const isActive = sheet.mode === 'active';
  const focusHtml = f ? chipField('focusFollowed', `Фокус: ${f.short}`, [[1, 'Соблюдал'], [0, 'Не соблюдал']], d.focusFollowed, 'эта ночь') : '';
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2 id="sheet-title">${isActive ? 'Вечерние оценки' : 'Перед сном'}</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Закрыть">✕</button></div>
  <p class="sheet-sub">${isActive ? 'Добавь то, что не успел отметить. Все пункты необязательны.' : 'Отметь, как прошёл день. Все пункты необязательны — можно сразу нажать «Иду спать».'}</p>
  ${focusHtml}
  ${scaleField('mood', 'Настроение вечером', ['Плохо', 'Отлично'], d.mood, 'про эмоции')}
  ${scaleField('stress', 'Стресс за день', ['Спокойно', 'Очень напряжённо'], d.stress)}
  ${scaleField('energyDay', 'Энергии за день хватило?', ['Выжат', 'Полон сил'], d.energyDay, 'за весь день')}
  ${chipField('screenMin', 'Экран перед сном', SCREEN_OPTS, d.screenMin, 'за последние 2 часа')}
  ${chipField('napMin', 'Дневной сон', NAP_OPTS, d.napMin)}
  ${chipField('caffeine', 'Кофеин после 16:00', CAFFEINE_OPTS, d.caffeine, 'кофе, чай, энергетики')}
  ${chipField('alcohol', 'Алкоголь', ALCOHOL_OPTS, d.alcohol, 'порции за вечер')}
  ${isActive
    ? `<button type="button" class="btn primary btn-block" data-action="save-evening">Сохранить</button>
       <p class="sheet-foot">Ночь идёт с ${fmtClock(clockOf(state.active.bedAt))} · сейчас ${fmtClock(nowClock())}</p>`
    : `<button type="button" class="btn primary btn-block" data-action="start-sleep-now">Иду спать</button>
       <p class="sheet-foot">Время отхода запишется как сейчас — ${fmtClock(nowClock())}.</p>`}`;
}

function focusSheet() {
  const d = sheet.data;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2 id="sheet-title">Фокус на 7 ночей</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Закрыть">✕</button></div>
  <p class="sheet-sub">Выбери один маленький эксперимент. Вечером в чек-ине отмечай, соблюдал ли его; через 7 ночей приложение сравнит результаты с предыдущей неделей.</p>
  <div class="focus-options">
    ${FOCUS_PRESETS.map(p => `<button type="button" class="focus-option" data-action="pick-focus" data-key="${p.key}" aria-pressed="${d.key === p.key}"><strong>${p.title}</strong><span>${p.desc}</span></button>`).join('')}
  </div>
  <button type="button" class="btn primary btn-block" data-action="start-focus"${d.key ? '' : ' disabled'}>Начать фокус</button>
  <p class="sheet-foot">7 ночей · можно прервать в любой момент</p>`;
}

function morningSheet() {
  const d = sheet.data;
  const a = state.active;
  const plan = currentPlan();
  const evCount = a && a.events ? a.events.length : 0;
  const anchor = fmtClock(plan.anchorClock);
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2 id="sheet-title">Доброе утро</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Позже">✕</button></div>
  <p class="sheet-sub">Запиши, как прошла ночь. Время можно поправить, если открыл приложение не сразу.</p>
  <div class="time-grid">
    <label class="time-field"><span>Проснулся в</span><input class="input" type="time" value="${d.wakeTime}" data-sheet-field="wakeTime"></label>
    <label class="time-field"><span>Уснул примерно в</span><input class="input" type="time" value="${d.sleepTime}" data-sheet-field="sleepTime"></label>
  </div>
  <div class="field" style="margin-top:-6px">
    <div class="chips"><button type="button" class="chip" data-action="set-wake-anchor" data-value="${anchor}" aria-pressed="${d.wakeTime === anchor}">Встал в ${anchor} (цель)</button></div>
  </div>
  <p class="sheet-hint">Время засыпания подставлено как «отбой + ${state.settings.latencyBufferMin} мин» — поправь, если засыпал иначе.</p>
  ${chipField('wasoMin', 'Сколько не спал после засыпания?', WASO_OPTS, d.wasoMin, 'необязательно')}
  ${chipField('phoneNight', 'Брал телефон ночью?', PHONE_OPTS, d.phoneNight, 'после того, как лёг')}
  ${scaleField('recovery', 'Проснулся отдохнувшим?', ['Разбитый', 'Отдохнувший'], d.recovery, 'про тело и голову, не про настроение')}
  ${scaleField('moodMorning', 'Настроение утром', ['Подавленное', 'Хорошее'], d.moodMorning, 'про эмоции')}
  <button type="button" class="btn primary btn-block" data-action="save-morning">Сохранить ночь</button>
  <p class="sheet-foot">Лёг в ${fmtClock(clockOf(a.bedAt))}${evCount ? ` · ночных отметок: ${evCount}` : ''}</p>`;
}

function nightFormSheet() {
  const d = sheet.data;
  const editing = !!sheet.editId;
  return `<div class="sheet-grab"></div>
  <div class="sheet-head"><h2 id="sheet-title">${editing ? 'Ночь' : 'Добавить ночь'}</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Закрыть">✕</button></div>
  <p class="sheet-sub">Дата — утро после ночи. Отбой — когда лёг в постель, засыпание — когда примерно уснул. Оценки можно не заполнять.</p>
  <div class="time-grid">
    <label class="time-field"><span>Дата утра</span><input class="input" type="date" value="${d.date}" data-sheet-field="date"></label>
  </div>
  <div class="time-grid three">
    <label class="time-field"><span>Отбой</span><input class="input" type="time" value="${d.bedTime}" data-sheet-field="bedTime"></label>
    <label class="time-field"><span>Засыпание</span><input class="input" type="time" value="${d.sleepTime}" data-sheet-field="sleepTime"></label>
    <label class="time-field"><span>Подъём</span><input class="input" type="time" value="${d.wakeTime}" data-sheet-field="wakeTime"></label>
  </div>
  <div class="form-sub">Утром</div>
  ${chipField('wasoMin', 'Сколько не спал после засыпания?', WASO_OPTS, d.wasoMin, 'необязательно')}
  ${chipField('phoneNight', 'Брал телефон ночью?', PHONE_OPTS, d.phoneNight, 'после того, как лёг')}
  ${scaleField('recovery', 'Проснулся отдохнувшим?', ['Разбитый', 'Отдохнувший'], d.recovery, 'про тело и голову, не про настроение')}
  ${scaleField('moodMorning', 'Настроение утром', ['Подавленное', 'Хорошее'], d.moodMorning, 'про эмоции')}
  <div class="form-sub">Вечером до сна</div>
  ${scaleField('energyDay', 'Энергии за день хватило?', ['Выжат', 'Полон сил'], d.energyDay, 'за весь день')}
  ${scaleField('mood', 'Настроение вечером', ['Плохо', 'Отлично'], d.mood, 'про эмоции')}
  ${scaleField('stress', 'Стресс за день', ['Спокойно', 'Очень напряжённо'], d.stress)}
  ${chipField('screenMin', 'Экран перед сном', SCREEN_OPTS, d.screenMin, 'за последние 2 часа')}
  ${chipField('napMin', 'Дневной сон', NAP_OPTS, d.napMin)}
  ${chipField('caffeine', 'Кофеин после 16:00', CAFFEINE_OPTS, d.caffeine, 'кофе, чай, энергетики')}
  ${chipField('alcohol', 'Алкоголь', ALCOHOL_OPTS, d.alcohol, 'порции за вечер')}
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

function requestStart(data) {
  if (state.active) { closeSheet(); return; }
  if (!isStandalone() && !tabWarned()) {
    confirmSheet(
      'Это вкладка браузера, а не приложение',
      'Данные вкладки Safari и приложения с экрана «Домой» хранятся отдельно: записи отсюда не попадут в приложение. Лучше открой сайт в Safari → «Поделиться» → «На экран „Домой“».',
      'Всё равно начать',
      () => { markTabWarned(); beginSleep(data); },
      'Отмена'
    );
    return;
  }
  beginSleep(data);
}

function beginSleep(data) {
  if (state.active) { closeSheet(); return; }
  const now = new Date();
  const wakeClock = hhmmToMin(state.settings.targetWake);
  const date = toLocalDate(expectedWakeDate(now, wakeClock));
  const focusForNight = activeFocusPreset(date);
  const ff = data && (data.focusFollowed === 1 || data.focusFollowed === 0) ? data.focusFollowed === 1 : null;
  state.active = {
    id: uid(),
    bedAt: now.toISOString(),
    date,
    evening: {
      mood: data ? (data.mood ?? null) : null,
      stress: data ? (data.stress ?? null) : null,
      screenMin: data ? (data.screenMin ?? null) : null,
      napMin: data ? (data.napMin ?? null) : null,
      energyDay: data ? (data.energyDay ?? null) : null,
      caffeine: data ? (data.caffeine ?? null) : null,
      alcohol: data ? (data.alcohol ?? null) : null,
    },
    events: [],
    focusKey: focusForNight ? focusForNight.key : null,
    focusFollowed: focusForNight ? ff : null,
  };
  persist();
  closeSheet();
  render();
  toast(`Ночь пошла · ${fmtClock(nowClock(now))}. Утром нажми «Проснулся».`);
}

function saveEveningActive() {
  if (!state.active || !sheet || sheet.type !== 'evening') return;
  const d = sheet.data;
  state.active.evening = {
    mood: d.mood ?? null, stress: d.stress ?? null, screenMin: d.screenMin ?? null, napMin: d.napMin ?? null,
    energyDay: d.energyDay ?? null, caffeine: d.caffeine ?? null, alcohol: d.alcohol ?? null,
  };
  if (state.active.focusKey) {
    state.active.focusFollowed = d.focusFollowed === 1 ? true : d.focusFollowed === 0 ? false : null;
  }
  persist();
  closeSheet();
  render();
  toast('Сохранено');
}

function logNightEvent(kind) {
  if (!state.active) return;
  if (!Array.isArray(state.active.events)) state.active.events = [];
  state.active.events.push({ at: new Date().toISOString(), type: kind === 'phone' ? 'phone' : 'awake' });
  persist();
  render();
  toast(kind === 'phone' ? 'Записал. 10 минут — и обратно в постель.' : 'Записал. Возвращайся в постель.');
}

function openMorning(wakeOverride = null) {
  if (!state.active) return;
  const now = new Date();
  const bed = new Date(state.active.bedAt);
  const plan = currentPlan();
  const base = (clockOf(bed) + state.settings.latencyBufferMin) % 1440;
  const wakeTime = wakeOverride === 'anchor' ? fmtClock(plan.anchorClock) : fmtClock(nowClock(now));
  sheet = {
    type: 'morning',
    data: { wakeTime, sleepTime: fmtClock(base), wasoMin: null, phoneNight: null, recovery: null, moodMorning: null },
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

  const focusActive = state.focus && state.active.focusKey === state.focus.key;
  const rec = {
    id: state.active.id,
    date: toLocalDate(wakeAt),
    bedAt: times.bedAt,
    sleepAt: times.sleepAt,
    wakeAt: times.wakeAt,
    events: state.active.events || [],
    evening: state.active.evening || { mood: null, stress: null, screenMin: null, napMin: null, energyDay: null, caffeine: null, alcohol: null },
    morning: {
      recovery: sheet.data.recovery ?? null,
      mood: sheet.data.moodMorning ?? null,
      wasoMin: sheet.data.wasoMin ?? null,
      phoneNight: sheet.data.phoneNight ?? null,
    },
    focus: focusActive ? { key: state.focus.key, followed: state.active.focusFollowed === true ? true : state.active.focusFollowed === false ? false : null } : null,
    createdAt: state.active.bedAt,
    updatedAt: now.toISOString(),
  };
  state.nights = state.nights.filter(n => n.id !== rec.id && n.date !== rec.date);
  state.nights.push(rec);
  sortNights();
  state.active = null;
  syncReminders();
  persist();
  closeSheet();
  render();
  toast('Ночь записана');
}

function openNightForm(night, dateStr = null) {
  const today = toLocalDate(new Date());
  let d;
  if (night) {
    d = {
      date: night.date,
      bedTime: fmtClock(clockOf(night.bedAt)),
      sleepTime: fmtClock(clockOf(night.sleepAt)),
      wakeTime: fmtClock(clockOf(night.wakeAt)),
      wasoMin: night.morning?.wasoMin ?? null,
      phoneNight: night.morning?.phoneNight ?? null,
      recovery: morningRecovery(night),
      moodMorning: night.morning?.mood ?? null,
      energyDay: eveningEnergyDay(night),
      mood: night.evening?.mood ?? null,
      stress: night.evening?.stress ?? null,
      screenMin: night.evening?.screenMin ?? null,
      napMin: night.evening?.napMin ?? null,
      caffeine: night.evening?.caffeine ?? null,
      alcohol: night.evening?.alcohol ?? null,
    };
  } else {
    d = {
      date: dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : today,
      bedTime: '', sleepTime: '', wakeTime: '',
      wasoMin: null, phoneNight: null, recovery: null, moodMorning: null,
      energyDay: null, mood: null, stress: null, screenMin: null, napMin: null, caffeine: null, alcohol: null,
    };
  }
  sheet = { type: 'night', editId: night ? night.id : null, data: d };
  renderSheet();
}

function saveNightForm() {
  if (!sheet || sheet.type !== 'night') return;
  const d = sheet.data;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) { toast('Укажи дату'); return; }
  if (!d.bedTime || !d.sleepTime || !d.wakeTime) { toast('Заполни время сна: отбой, засыпание и подъём'); return; }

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
    evening: {
      mood: d.mood ?? null, stress: d.stress ?? null, screenMin: d.screenMin ?? null, napMin: d.napMin ?? null,
      energyDay: d.energyDay ?? null, caffeine: d.caffeine ?? null, alcohol: d.alcohol ?? null,
    },
    morning: { recovery: d.recovery ?? null, mood: d.moodMorning ?? null, wasoMin: d.wasoMin ?? null, phoneNight: d.phoneNight ?? null },
    focus: existing?.focus || null,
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
  syncReminders();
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
  const plan = currentPlan();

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
    return banners(false) + head + top + `<section class="card empty">
      <p>За последние ${period} дн. записей нет. Отмечай отбой и подъём — здесь появятся графики, средние и связи между тем, что влияет на твой сон.</p>
      <button type="button" class="btn secondary btn-block" data-action="add-manual">Добавить ночь вручную</button>
    </section>` + nightsSection();
  }

  const refBed = plan.bedClock;
  const refWake = plan.anchorClock;
  const refBedWord = plan.enabled && plan.phase !== 'baseline' ? 'ступень' : 'цель';

  const main = [
    statCard('Средний сон', fmtDur(sum.avgSleepMin), `ориентир ${fmtDur(targetSleep)} · ${fmtDurSigned(sum.avgSleepMin - targetSleep)}`),
    statCard('Средний отбой', fmtClock(sum.avgBedClock), `${refBedWord} ${fmtClock(refBed)} · ${clockDeltaText(signedClockDiff(sum.avgBedClock, refBed))}`),
    statCard('Средний подъём', fmtClock(sum.avgWakeClock), `цель ${fmtClock(refWake)} · ${clockDeltaText(signedClockDiff(sum.avgWakeClock, refWake))}`),
  ].join('');

  const extra = [];
  extra.push(statCard('Недобор к ориентиру', fmtDur(sum.shortfallMin), `за ${sum.days} дн. · записей ${sum.count} из ${sum.days}`));
  if (sum.stdWakeMin !== null) {
    extra.push(statCard('Стабильность', `±${Math.round(sum.stdWakeMin)} мин`, `разброс подъёма · отбой ±${Math.round(sum.stdBedMin)} мин`));
  }
  if (sum.avgEfficiency !== null) extra.push(statCard('Эффективность', `${Math.round(sum.avgEfficiency)}%`, 'сон / время в постели'));
  if (sum.avgLatency !== null) extra.push(statCard('Засыпание', `${Math.round(sum.avgLatency)} мин`, 'от «лёг» до «уснул»'));
  if (sum.avgRecovery !== null) extra.push(statCard('Восстановление', `${fmtDec(sum.avgRecovery, 1)} / 5`, 'проснулся отдохнувшим'));
  if (sum.avgEnergyDay !== null) extra.push(statCard('Энергия за день', `${fmtDec(sum.avgEnergyDay, 1)} / 5`, 'хватило ли сил за день'));
  if (sum.avgPhoneNights !== null) extra.push(statCard('Ночной телефон', `${sum.avgPhoneNights} из ${sum.count}`, `${plural(sum.count, ['ночь', 'ночи', 'ночей'])} с телефоном ночью`));

  const bars = barChartSvg(state.nights, today, period, targetSleep);
  const gantt = ganttSvg(state.nights, today, period, plan);
  const qual = qualitySvg(state.nights, today, period);

  let html = banners(false) + head + top + `<div class="stats-main">${main}</div>
    <details class="howto stats-more">
      <summary>Подробнее: ${extra.length} ${plural(extra.length, ['показатель', 'показателя', 'показателей'])}</summary>
      <div class="stats-grid">${extra.join('')}</div>
    </details>`;
  html += `<div class="section-title">Сон по ночам</div><section class="card">${bars}
    <div class="legend"><span><i style="background:#7f9cf5"></i>сон</span><span><i style="background:#f6c87a"></i>цель ${fmtDur(targetSleep)}</span><span><i style="background:rgba(255,255,255,.15)"></i>нет записи</span></div>
    <p class="legend-note">Нажми на столбик, чтобы открыть ночь или добавить пропущенную.</p>
  </section>`;
  if (gantt) {
    html += `<div class="section-title">Режим сна</div><section class="card">${gantt}
      <div class="legend"><span><i style="background:#2c3860"></i>в постели</span><span><i style="background:#7f9cf5"></i>сон</span><span><i style="background:#f6c87a;width:12px;height:2px;border-radius:0"></i>${plan.enabled ? 'ступень' : 'цель'}: отбой ${fmtClock(plan.bedClock)} и подъём ${fmtClock(plan.anchorClock)}</span></div>
      <p class="legend-note">Нажми на строку, чтобы открыть ночь или добавить пропущенную.</p>
    </section>`;
  }
  if (qual) {
    html += `<div class="section-title">Восстановление утром</div><section class="card">${qual}</section>`;
  }
  html += `<div class="section-title">Что с чем связано</div>${corrCards()}
    <section class="card"><p class="empty-note">Это средние и корреляции по твоим записям, а не доказательство причины. Надёжные связи остаются, только если им хватает данных: минимум 10 ночей с оценками и p &lt; 0,01. Пока связей нет — это нормально.</p></section>`;
  html += nightsSection();
  return html;
}

function corrCards() {
  const list = correlations(state.nights, state.settings);
  if (!list.length) {
    const early = earlyComparisons(state.nights, state.settings);
    const rated = state.nights.filter(n => morningRecovery(n) !== null || eveningEnergyDay(n) !== null).length;
    const need = Math.max(0, 10 - rated);
    const progress = need > 0
      ? `Надёжные связи появятся, когда наберётся минимум 10 ночей с оценками: сейчас ${rated}, осталось ещё ${need} ${plural(need, ['ночь', 'ночи', 'ночей'])}.`
      : 'Оценок уже достаточно, но заметных надёжных связей пока нет.';
    const earlyHtml = early.slice(0, 3).map(e => `<div class="corr-card">
      <div class="corr-head"><strong>${e.title}</strong></div>
      <p>${e.text}</p>
      <span class="corr-meta">В сравнении ${e.aCount + e.bCount} ${plural(e.aCount + e.bCount, ['ночь', 'ночи', 'ночей'])} (${e.aCount} + ${e.bCount}) · просто средние, без вывода о причине</span>
    </div>`).join('');
    return earlyHtml + `<section class="card"><p class="empty-note">${progress} Связи на 5–7 ночах обычно оказываются случайностью — лучше подождать данных.</p></section>`;
  }
  const top = list.slice(0, 3).map(c => {
    const abs = Math.abs(c.r);
    const sign = c.r > 0 ? '+' : '−';
    const strength = correlationStrength(c.r);
    const groups = c.groups
      ? `<div class="corr-groups">${c.groups.map(g => `<div class="corr-group-line">${g.label} — ${c.y.toLowerCase()} в среднем <b>${g.avgText}</b> (${g.count} ${plural(g.count, ['ночь', 'ночи', 'ночей'])})</div>`).join('')}</div>`
      : '';
    return `<div class="corr-card">
      <div class="corr-head"><strong>${c.x} → ${c.y}</strong><span class="corr-badge">${sign}${fmtDec(abs, 2)}</span></div>
      <p>${c.text}</p>
      ${groups}
      <span class="corr-meta">${strength[0].toUpperCase() + strength.slice(1)} связь · ${c.n} ${plural(c.n, ['ночь', 'ночи', 'ночей'])} · p &lt; 0,01${c.preliminary ? ` · предварительно: нужно ещё ${Math.max(1, 14 - c.n)} ${plural(Math.max(1, 14 - c.n), ['ночь', 'ночи', 'ночей'])}` : ''}</span>
    </div>`;
  }).join('');
  const more = list.length > 3 ? `<p class="legend-note" style="margin:0 4px 10px">Показаны 3 самые заметные связи из ${list.length}.</p>` : '';
  return top + more;
}

function nightsSection() {
  if (!state.nights.length) return '';
  const list = state.nights.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 20);
  const rows = list.map(n => {
    const m = nightMetrics(n);
    const r = morningRecovery(n);
    return `<button type="button" class="night-row" data-action="edit-night" data-id="${n.id}">
      <span class="night-date">${fmtDateShort(n.date)}</span>
      <span class="night-main">${fmtDur(m.sleepMin)}${r !== null ? ` · восст. ${r}/5` : ''}</span>
      <span class="night-sub">${fmtClock(m.bedClock)}–${fmtClock(m.wakeClock)} · засыпание ${Math.round(m.latency)} мин</span>
    </button>`;
  }).join('');
  return `<div class="section-title">Ночи</div><div class="nights-list">${rows}</div>`;
}

function barChartSvg(nights, refDate, days, targetSleepMin) {
  const map = new Map(nights.map(n => [n.date, n]));
  const slots = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(refDate, -i);
    const rec = map.get(d) || null;
    slots.push({ date: d, rec, m: rec ? nightMetrics(rec) : null });
  }
  const W = 340, H = 170, padL = 8, padR = 8, padT = 20, padB = 24;
  const targetH = targetSleepMin / 60;
  const maxH = Math.max(10, targetH * 1.15, ...slots.map(s => (s.m ? s.m.sleepMin / 60 : 0))) * 1.04;
  const plotW = W - padL - padR, plotH = H - padT - padB, slotW = plotW / days;
  const barW = Math.max(3, slotW * 0.6);
  const Y = h => padT + plotH * (1 - Math.min(h, maxH) / maxH);

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Длительность сна по ночам"><title>Длительность сна по ночам</title>`;
  svg += `<line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,.08)" stroke-width="1"/>`;
  slots.forEach((s, i) => {
    const x = padL + i * slotW + (slotW - barW) / 2;
    if (s.m) {
      const y = Y(s.m.sleepMin / 60);
      svg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, padT + plotH - y).toFixed(1)}" rx="${Math.min(4, barW / 2).toFixed(1)}" fill="#7f9cf5"/>`;
    } else {
      svg += `<rect x="${x.toFixed(1)}" y="${padT + plotH - 2}" width="${barW.toFixed(1)}" height="2" rx="1" fill="rgba(255,255,255,.14)"/>`;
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
  slots.forEach((s, i) => {
    const hx = padL + i * slotW;
    const act = s.rec
      ? `data-action="edit-night" data-id="${s.rec.id}"`
      : `data-action="add-night-for-date" data-date="${s.date}"`;
    const tip = s.m
      ? `${fmtDateShort(s.date)}: сон ${fmtDur(s.m.sleepMin)}, лёг ${fmtClock(s.m.bedClock)}, встал ${fmtClock(s.m.wakeClock)}`
      : `${fmtDateShort(s.date)}: нет записи — нажми, чтобы добавить`;
    svg += `<rect class="chart-hit" x="${hx.toFixed(1)}" y="${padT}" width="${slotW.toFixed(1)}" height="${(plotH + padB).toFixed(1)}" ${act}><title>${tip}</title></rect>`;
  });
  svg += '</svg>';
  return svg;
}

function ganttSvg(nights, refDate, days, plan) {
  const map = new Map(nights.map(n => [n.date, n]));
  const rowH = days > 14 ? 16 : 22, top = 22, left = 46, right = 6, W = 340;
  const H = top + days * rowH + 6;
  const axisLen = 16 * 60; // 20:00 → 12:00
  const x0 = left, plotW = W - left - right;
  const X = rel => x0 + plotW * Math.min(1, Math.max(0, rel / axisLen));
  const bh = rowH - 8;

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Режим сна по ночам"><title>Режим сна: время в постели и время сна</title>`;
  for (let t = 0; t <= 16; t += 2) {
    const x = X(t * 60);
    const clock = (20 + t) % 24;
    svg += `<line x1="${x.toFixed(1)}" y1="${top - 4}" x2="${x.toFixed(1)}" y2="${H - 4}" stroke="rgba(255,255,255,.05)" stroke-width="1"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${top - 10}" text-anchor="middle" class="chart-label">${pad2(clock)}:00</text>`;
  }

  // Пунктирные линии цели/ступени: отбой и подъём.
  const relOfClock = clock => ((clock - 1200) % 1440 + 1440) % 1440;
  [plan.bedClock, plan.anchorClock].forEach(clock => {
    const rel = relOfClock(clock);
    if (rel > axisLen) return;
    const x = X(rel);
    svg += `<line x1="${x.toFixed(1)}" y1="${top - 4}" x2="${x.toFixed(1)}" y2="${H - 4}" stroke="#f6c87a" stroke-width="1.1" stroke-dasharray="3 4" opacity=".55"/>`;
  });

  for (let i = 0; i < days; i++) {
    const date = addDays(refDate, -(days - 1 - i));
    const rec = map.get(date);
    const d = parseLocalDate(date);
    const yy = top + i * rowH + (rowH - bh) / 2;
    const cy = yy + bh / 2 + 3.5;
    svg += `<text x="${left - 6}" y="${cy.toFixed(1)}" text-anchor="end" class="chart-label">${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}</text>`;
    if (rec) {
      const evening20 = parseLocalDate(addDays(date, -1));
      evening20.setHours(20, 0, 0, 0);
      const base = evening20.getTime();
      const rel = iso => (new Date(iso).getTime() - base) / MIN;
      const rb = rel(rec.bedAt), rs = rel(rec.sleepAt), rw = rel(rec.wakeAt);
      const xb = X(rb), xw = X(rw), xs = X(Math.min(Math.max(rs, rb), rw));
      if (xw > xb) {
        const br = Math.min(4, bh / 2);
        svg += `<rect x="${xb.toFixed(1)}" y="${yy.toFixed(1)}" width="${Math.max(2, xw - xb).toFixed(1)}" height="${bh}" rx="${br}" fill="#2c3860"/>`;
        if (xw > xs) {
          svg += `<rect x="${xs.toFixed(1)}" y="${yy.toFixed(1)}" width="${Math.max(2, xw - xs).toFixed(1)}" height="${bh}" rx="${br}" fill="#7f9cf5"/>`;
        }
      }
    } else {
      svg += `<text x="${(x0 + 6).toFixed(1)}" y="${cy.toFixed(1)}" class="chart-label" opacity=".75">нет записи</text>`;
    }
    const act = rec
      ? `data-action="edit-night" data-id="${rec.id}"`
      : `data-action="add-night-for-date" data-date="${date}"`;
    svg += `<rect class="chart-hit" x="0" y="${(top + i * rowH).toFixed(1)}" width="${W}" height="${rowH}" ${act}><title>${fmtDateShort(date)}${rec ? '' : ' — нет записи'}</title></rect>`;
  }
  svg += '</svg>';
  return svg;
}

function qualitySvg(nights, refDate, days) {
  const map = new Map(nights.map(n => [n.date, morningRecovery(n)]));
  const vals = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(refDate, -i);
    const q = map.get(d);
    vals.push({ date: d, q: q === null || q === undefined || q === '' ? null : Number(q) });
  }
  const W = 340, H = 112, padL = 24, padR = 10, padT = 10, padB = 18;
  const X = i => padL + (W - padL - padR) * (days <= 1 ? 0.5 : i / (days - 1));
  const Y = q => padT + (H - padT - padB) * (1 - (q - 1) / 4);

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Восстановление по ночам"><title>Восстановление по ночам</title>`;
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

function deltaCell(value, goodWhen, fmtAbs, precision = 0) {
  if (!Number.isFinite(value)) return '';
  const mult = Math.pow(10, precision);
  const rounded = Math.round(value * mult) / mult;
  if (rounded === 0) return `<span class="compare-delta flat">без изменений</span>`;
  const absText = fmtAbs(Math.abs(rounded));
  const positive = rounded > 0;
  const good = goodWhen === 'up' ? positive : !positive;
  return `<span class="compare-delta${good ? '' : ' bad'}">${positive ? '+' : '−'}${absText}</span>`;
}

function compareRow(label, valText, deltaHtml) {
  return `<div class="compare-row"><span class="compare-label">${label}</span><span class="compare-val">${valText}</span>${deltaHtml}</div>`;
}

function focusResultCard(res) {
  const base = res.baseline;
  const exp = res.experiment;
  const preset = res.preset || { title: res.key, short: res.key };
  let body = '';
  if (!res.enough || !base || !exp || !res.deltas) {
    body = `<p class="focus-desc">Для честного сравнения пока мало данных: фокус соблюдался в ${res.followedCount} из 7 ночей, записей за эксперимент — ${res.experimentNightsCount}, до фокуса — ${res.baselineNightsCount}. Это нормально — можно выбрать новый фокус и попробовать ещё раз.</p>`;
  } else {
    const d = res.deltas;
    const rows = [];
    rows.push(compareRow('Засыпание', `${Math.round(base.medianLatency)} → ${Math.round(exp.medianLatency)} мин`, deltaCell(d.latency, 'down', v => `${Math.round(v)} мин`, 0)));
    rows.push(compareRow('Сон', `${fmtDur(base.medianSleepMin)} → ${fmtDur(exp.medianSleepMin)}`, deltaCell(d.sleepMin, 'up', v => fmtDur(v), 0)));
    rows.push(compareRow('Эффективность', `${Math.round(base.medianEfficiency)} → ${Math.round(exp.medianEfficiency)}%`, deltaCell(d.efficiency, 'up', v => `${Math.round(v)}%`, 0)));
    if (d.recovery !== null && d.recovery !== undefined) {
      rows.push(compareRow('Восстановление', `${fmtDec(base.medianRecovery, 1)} → ${fmtDec(exp.medianRecovery, 1)} из 5`, deltaCell(d.recovery, 'up', v => fmtDec(v, 1), 1)));
    }
    if (base.phoneNights + exp.phoneNights > 0) {
      rows.push(compareRow('Ночей с телефоном', `${base.phoneNights} → ${exp.phoneNights}`, deltaCell(d.phoneNights, 'down', v => String(Math.round(v)), 0)));
    }
    body = `<div class="compare-list">${rows.join('')}</div>
      <p class="focus-desc">Соблюдал фокус: ${res.followedCount} из 7 ночей · записей в эксперименте: ${res.experimentNightsCount} · для сравнения — ${res.baselineNightsCount} ${plural(res.baselineNightsCount, ['ночь', 'ночи', 'ночей'])} до фокуса. Это наблюдение на маленькой выборке, а не доказательство.</p>`;
  }
  return `<section class="card focus-card focus-result">
    <div class="card-head"><h2 class="card-title">Итог фокуса</h2><span class="pill">7 ночей</span></div>
    <h3 class="focus-title">${preset.title}</h3>
    ${body}
    <button type="button" class="btn primary btn-block" data-action="finish-focus">Завершить фокус</button>
  </section>`;
}

function viewAdvice() {
  const today = toLocalDate(new Date());
  const s = state.settings;
  const plan = currentPlan();
  const cards = buildAdvice(state.nights, s, today, plan);
  const focusRes = computeFocusResult(state.focus, state.nights, today);
  const focusHtml = focusRes && focusRes.done ? focusResultCard(focusRes) : '';

  const sum7 = summarize(state.nights, 7, s.sleepNeedMin, today);
  const sum = sum7.count >= 3 ? sum7 : summarize(state.nights, 14, s.sleepNeedMin, today);

  const tips = [
    { key: 'anchor', t: `Якорь — подъём в ${fmtClock(plan.anchorClock)}`, d: `Вставай в ${fmtClock(plan.anchorClock)} семь дней в неделю, даже после поздней ночи. Режим выравнивается по подъёму, а не по отбою.` },
    { key: 'twenty', t: 'Не спится 20+ минут?', d: 'Не лежи в кровати: встань, включи тусклый свет, без экрана. Вернись, когда снова потянет в сон.' },
    { key: 'caffeine', t: `Кофеин — до ${fmtClock(plan.bedClock - 8 * 60)}`, d: `Кофе, крепкий чай, энергетики и кола после этого времени — мимо. Ориентир — 8 часов до ступени отбоя (${fmtClock(plan.bedClock)}).` },
    { key: 'screen', t: 'Экран — в другую комнату', d: `За 60 минут до отбоя (в ${fmtClock(plan.bedClock - 60)}) телефон — на зарядку подальше от кровати. Для будильника хватит нативного.` },
    { key: 'bed', t: 'Кровать — только для сна', d: 'Не работай, не ешь и не смотри видео в постели. Так мозг снова начнёт связывать кровать со сном.' },
    { key: 'phone10', t: 'Ночной телефон — 10 минут', d: 'Проснулся и взял телефон? Поставь себе лимит 10 минут и вернись в постель. Отметка о ночном телефоне в приложении — уже шаг.' },
    { key: 'light', t: 'Яркий свет утром', d: 'В первые 30 минут после подъёма — окно, балкон или улица. Свет запускает внутренние часы и помогает заснуть вечером.' },
    { key: 'nap', t: 'Дневной сон — коротко', d: 'Если совсем невмоготу — 20–30 минут и не позже 15:00. Длинный сон днём съедает ночной.' },
    { key: 'oversleep', t: 'Не отсыпайся больше чем на час', d: `На выходных подъём не позже ${fmtClock(plan.anchorClock + 60)}, иначе в понедельник режим придётся выстраивать заново.` },
    { key: 'drama', t: 'Если ночь сорвалась — без драмы', d: `Одна плохая ночь ничего не ломает. Встань в ${fmtClock(plan.anchorClock)}, не отсыпайся днём надолго и ложись раньше вечером.` },
  ];

  const selected = [];
  const add = key => { if (selected.length < 3 && !selected.includes(key)) selected.push(key); };
  const bedLater = sum.avgBedClock !== null && signedClockDiff(sum.avgBedClock, plan.bedClock) >= 25;
  if (sum.avgWakeClock !== null && sum.stdWakeMin > 40) add('anchor');
  if (bedLater) add('screen');
  if (sum.avgScreenMin !== null && sum.avgScreenMin >= 45) add('screen');
  if (sum.avgLatency !== null && sum.avgLatency > 30) add('twenty');
  if (bedLater) add('caffeine');
  if (sum.avgSleepMin !== null && sum.avgSleepMin < s.sleepNeedMin - 40) add('anchor');
  add('anchor'); add('screen'); add('caffeine');

  const tipHtml = (tip, idx) => `<div class="tip"><span class="tip-num">${idx + 1}</span><div class="tip-body"><h3>${tip.t}</h3><p>${tip.d}</p></div></div>`;
  const selectedTips = selected.map(key => tips.find(t => t.key === key)).filter(Boolean);
  const restTips = tips.map((tip, idx) => ({ tip, idx })).filter(({ tip }) => !selected.includes(tip.key));

  return banners(false) + `<header class="page-head"><h1>Советы</h1></header>
  <p class="page-sub">Сверху — итог фокуса и наблюдения по твоим записям, ниже — правила, которые реально работают при позднем отбое и бессоннице.</p>
  ${focusHtml ? `<div class="section-title">Итог фокуса</div>${focusHtml}` : ''}
  <div class="section-title">По твоим данным</div>
  ${cards.map(c => `<div class="advice-card"><h3>${c.title}</h3><p>${c.text}</p></div>`).join('')}
  <div class="section-title">Правила под твою ситуацию</div>
  <div class="tips-list">${selectedTips.map(t => tipHtml(t, tips.indexOf(t))).join('')}</div>
  <details class="howto" style="margin-top:10px">
    <summary>Все правила (${tips.length})</summary>
    <div class="tips-list" style="margin:4px 0 12px">${restTips.map(({ tip, idx }) => tipHtml(tip, idx)).join('')}</div>
  </details>
  <p class="about">Это общие принципы поведенческой терапии бессонницы (КПТ-И) и гигиены сна, а не медицинская помощь. Если бессонница длится месяцами или есть храп с остановками дыхания — стоит обратиться к врачу.</p>`;
}

// ---------- Настройки ----------

function recalcReminders() {
  const s = state.settings;
  const plan = computeStepPlan(state.nights, s, toLocalDate(new Date()));
  s.reminders.bedtime = fmtClock(plan.bedClock);
  s.reminders.windDown = fmtClock(plan.bedClock - 60);
  s.reminders.late = fmtClock(plan.bedClock + 60);
  s.reminders.morning = fmtClock(plan.anchorClock + 10);
}

function syncReminders() {
  if (state.settings.reminders.auto) recalcReminders();
}

function reminderItems(s, plan = currentPlan()) {
  const r = s.reminders;
  const bed = plan.bedClock;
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
  const today = toLocalDate(new Date());
  const plan = currentPlan();
  const ob = state.meta.onboarding;
  const remindersOk = !!ob.remindersDone && remindersMatchSnapshot();
  const remindersStale = !!ob.remindersDone && !remindersOk;
  const dis = r.enabled ? '' : ' disabled';

  let goalTiny;
  if (!plan.enabled) {
    goalTiny = `Подъём ${fmtClock(plan.finalAnchorClock)} − сон ${fmtDur(s.sleepNeedMin)} − засыпание ${s.latencyBufferMin} мин = отбой ${fmtClock(plan.finalBedClock)}.`;
  } else if (plan.phase === 'baseline') {
    goalTiny = `Сбор базы: ${plan.baselineCount} из ${plan.baselineNeed} ночей. Ориентир отбоя — ${fmtClock(plan.bedClock)}, подъём — ${fmtClock(plan.anchorClock)}. Финальная цель — отбой ${fmtClock(plan.finalBedClock)}.`;
  } else if (plan.phase === 'final') {
    goalTiny = `Финальная ступень · подъём ${fmtClock(plan.anchorClock)}, отбой ${fmtClock(plan.bedClock)}. Цель — отбой ${fmtClock(plan.finalBedClock)} (подъём ${fmtClock(plan.finalAnchorClock)} − сон ${fmtDur(s.sleepNeedMin)} − засыпание ${s.latencyBufferMin} мин).`;
  } else {
    goalTiny = `Ступень ${plan.stepIndex + 1} из ${plan.totalSteps + 1} · подъём ${fmtClock(plan.anchorClock)}, отбой ${fmtClock(plan.bedClock)}. Финальная цель — отбой ${fmtClock(plan.finalBedClock)} (подъём ${fmtClock(plan.finalAnchorClock)} − сон ${fmtDur(s.sleepNeedMin)} − засыпание ${s.latencyBufferMin} мин).`;
  }

  const lastAt = state.meta.lastBackupAt;
  const lastN = state.meta.lastBackupCount || 0;
  const newSince = Math.max(0, state.nights.length - lastN);
  let backupText;
  let backupStale = false;
  if (!lastAt) {
    backupText = 'Резервная копия ещё не делалась.';
    backupStale = state.nights.length > 0;
  } else {
    const daysAgo = Math.max(0, daysBetween(toLocalDate(new Date(lastAt)), today));
    backupText = `Последняя копия: ${daysAgo === 0 ? 'сегодня' : `${daysAgo} ${plural(daysAgo, ['день', 'дня', 'дней'])} назад`}${newSince > 0 ? ` · новых ночей: ${newSince}` : ''}.`;
    backupStale = daysAgo > 14 || newSince > 10;
  }
  const storageText = persistGranted === true
    ? 'Хранилище: браузер подтвердил защиту от автоочистки.'
    : persistGranted === false
      ? 'Хранилище: браузер не гарантирует защиту от автоочистки — делай резервные копии.'
      : '';

  return banners(false) + `<header class="page-head"><h1>Настройки</h1></header>

  <section class="card">
    <h2 class="card-title">Цель сна</h2>
    <div class="setting-row">
      <div><div class="setting-name">Подъём</div><div class="setting-desc">Фиксируй семь дней в неделю</div></div>
      <input class="input time-input" type="time" value="${s.targetWake}" data-bind="targetWake" aria-label="Целевое время подъёма">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Нужно сна, ч</div><div class="setting-desc">Ориентир 7,5–8,5 ч; уточняй по самочувствию</div></div>
      <input class="input num-input" type="number" inputmode="decimal" min="4" max="12" step="0.25" value="${+(s.sleepNeedMin / 60).toFixed(2)}" data-bind="sleepNeedMin" aria-label="Нужно часов сна">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">На засыпание, мин</div><div class="setting-desc">Запас от «лёг» до «уснул»</div></div>
      <input class="input num-input" type="number" inputmode="numeric" min="0" max="120" step="5" value="${s.latencyBufferMin}" data-bind="latencyBufferMin" aria-label="Запас на засыпание в минутах">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Ступенчатая цель</div><div class="setting-desc">Первые 5 ночей — сбор базы, потом отбой на 15 минут раньше после 3 хороших ночей подряд; 2 ночи с долгим засыпанием — шаг назад</div></div>
      <label class="switch"><input type="checkbox" ${s.stepwise ? 'checked' : ''} data-bind="stepwise" aria-label="Ступенчатая цель"><span></span></label>
    </div>
    <div class="calc-box"><span>${plan.enabled && plan.phase !== 'final' ? 'Отбой сейчас (ступень)' : 'Отбой по цели'}</span><strong>${fmtClock(plan.bedClock)}</strong></div>
    <p class="tiny">${goalTiny}</p>
  </section>

  <section class="card">
    <div class="card-head"><h2 class="card-title">Напоминания</h2>
      <label class="switch"><input type="checkbox" ${r.enabled ? 'checked' : ''} data-bind="remEnabled" aria-label="Включить напоминания"><span></span></label>
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Начать расслабляться</div><div class="setting-desc">За час до отбоя</div></div>
      <input class="input time-input" type="time" value="${r.windDown}" data-bind="remWindDown" aria-label="Напоминание о расслаблении">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Пора в постель</div><div class="setting-desc">Текущая ступень отбоя</div></div>
      <input class="input time-input" type="time" value="${r.bedtime}" data-bind="remBedtime" aria-label="Напоминание об отбое">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Хватит сидеть в телефоне</div><div class="setting-desc">Через час после отбоя</div></div>
      <input class="input time-input" type="time" value="${r.late}" data-bind="remLate" aria-label="Ночное напоминание">
    </div>
    <div class="setting-row">
      <div><div class="setting-name">Записать утро</div><div class="setting-desc">После подъёма</div></div>
      <input class="input time-input" type="time" value="${r.morning}" data-bind="remMorning" aria-label="Утреннее напоминание">
    </div>
    <label class="check-row"><input type="checkbox" ${r.auto ? 'checked' : ''} data-bind="remAuto"><span>Пересчитывать время от цели и ступени</span></label>
    <button type="button" class="btn secondary btn-block" data-action="rem-calc">Пересчитать от цели</button>
    <button type="button" class="btn primary btn-block" data-action="download-ics"${dis}>Скачать .ics для Календаря</button>
    ${remindersStale ? '<p class="rem-stale">Время напоминаний изменилось — скачай .ics заново и обнови события в Календаре.</p>' : ''}
    <p class="tiny">Файл добавляет 4 ежедневных напоминания в Apple Календарь — они приходят, даже когда приложение закрыто. При переходе на новую ступень время меняется: приложение подскажет перескачать файл. Совет: создай в Календаре отдельный календарь «ХочуСпать», чтобы обновлять события одним движением.</p>
    <details class="howto">
      <summary>Как добавить в Календарь</summary>
      <ol>
        <li>Нажми <b>«Скачать .ics для Календаря»</b>. Файл <b>hochuspat-reminders.ics</b> сохранится в «Файлы» → «Загрузки» (или сразу откроется).</li>
        <li>Открой файл и выбери <b>«Календарь»</b>, затем <b>«Добавить всё»</b>.</li>
        <li>Готово: 4 события повторяются каждый день и будят уведомлениями.</li>
        <li>Если время напоминаний изменилось — удали старые события «ХочуСпать» и добавь новые из свежего файла.</li>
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
    <p class="setting-desc">Пока «ХочуСпать» открыто на экране, напоминания показываются баннером с кнопками действия. Когда приложение закрыто, работают только события в Календаре (или Команды).</p>
  </section>

  <section class="card">
    <h2 class="card-title">Фокус «Сон»</h2>
    <p class="setting-desc">Настрой один раз в iPhone: Настройки → Фокус → Сон → Расписание: с ${fmtClock(plan.bedClock)} до ${fmtClock(plan.anchorClock)}. Включи «Экран приглушается» и поставь расписание на все дни. Так экран сам погаснет в момент отбоя, а утром мягко засветится.</p>
  </section>

  <section class="card">
    <h2 class="card-title">Данные</h2>
    <p class="setting-desc">Всё хранится только на этом iPhone, в браузере. Удаление иконки с экрана «Домой» или очистка данных сайтов в Safari стирают записи — поэтому иногда делай резервную копию (экспорт сохраняет файл в «Файлы»).</p>
    <p class="setting-desc${backupStale ? ' rem-stale' : ''}" style="margin-top:10px">${backupText}</p>
    ${storageText ? `<p class="setting-desc" style="margin-top:6px">${storageText}</p>` : ''}
    <div class="row2">
      <button type="button" class="btn secondary" data-action="export-data">Экспорт</button>
      <button type="button" class="btn secondary" data-action="import-data">Импорт</button>
    </div>
    <input type="file" id="import-file" accept=".json,application/json" hidden>
    <button type="button" class="link-btn danger" data-action="clear-data">Удалить все данные</button>
  </section>

  <p class="about">ХочуСпать · v1.2 · работает офлайн · без аккаунтов и рекламы</p>`;
}

function handleBind(el) {
  const s = state.settings;
  const key = el.dataset.bind;

  if (el.type === 'checkbox') {
    if (key === 'remEnabled') s.reminders.enabled = el.checked;
    else if (key === 'inApp') s.inAppReminders = el.checked;
    else if (key === 'stepwise') { s.stepwise = el.checked; if (s.reminders.auto) recalcReminders(); }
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
  const items = reminderItems(s, currentPlan()).map(it => ({ id: it.id, time: it.time, summary: it.summary, description: it.text }));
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
    settings: state.settings, nights: state.nights, focus: state.focus, active: state.active,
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
  state.meta.lastBackupAt = new Date().toISOString();
  state.meta.lastBackupCount = state.nights.length;
  persist();
  if (tab === 'settings' && !sheet) render();
  toast('Резервная копия сохранена');
}

async function onImportFile(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  let data;
  try {
    const text = await file.text();
    data = JSON.parse(text);
    if (!data || typeof data !== 'object' || (!Array.isArray(data) && !Array.isArray(data.nights))) throw new Error('bad file');
  } catch (e) {
    toast('Не получилось прочитать файл. Нужен JSON из экспорта «ХочуСпать».');
    return;
  }
  const raw = Array.isArray(data) ? { nights: data } : data;
  const { state: clean, rejected } = sanitizeState(raw);
  const n = clean.nights.length;
  if (!n && rejected > 0) { toast('В файле не нашлось ни одной целой записи'); return; }
  const parts = [`В файле: ${n} ${plural(n, ['ночь', 'ночи', 'ночей'])}${rejected ? ` (повреждённых пропущено: ${rejected})` : ''}.`];
  parts.push(`Сейчас в приложении: ${state.nights.length} ${plural(state.nights.length, ['ночь', 'ночи', 'ночей'])}. Заменить текущие записи данными из файла?`);
  confirmSheet('Импорт из файла', parts.join(' '), 'Заменить', () => {
    state.nights = clean.nights;
    state.active = null;
    state.meta.reminded = {};
    state.meta.pendingReminder = null;
    reminder = null;
    renderReminder();
    if (!Array.isArray(data) && data.settings) state.settings = clean.settings;
    if (!Array.isArray(data) && data.settings && typeof data.settings.reminders === 'object' && data.settings.reminders) state.settings.reminders = clean.settings.reminders;
    if (!Array.isArray(data) && Object.prototype.hasOwnProperty.call(data, 'focus')) state.focus = clean.focus;
    if (!Array.isArray(data) && data.meta) {
      state.meta.onboarding = clean.meta.onboarding;
      state.meta.lastBackupAt = clean.meta.lastBackupAt;
      state.meta.lastBackupCount = clean.meta.lastBackupCount;
    }
    syncReminders();
    persist();
    closeSheet();
    render();
    toast(`Импортировано ночей: ${n}`);
  });
}

// ---------- Напоминания в приложении ----------

function renderReminder() {
  if (!reminder) { reminderRoot.innerHTML = ''; return; }
  const primary = reminder.kind === 'bedtime'
    ? { label: 'Иду спать', action: 'start' }
    : reminder.kind === 'morning'
      ? { label: 'Записать', action: 'morning' }
      : { label: 'Ок', action: 'ok' };
  reminderRoot.innerHTML = `<div class="reminder" role="alert">
    <div class="reminder-body"><strong>${reminder.title}</strong><span>${reminder.text}</span></div>
    <button type="button" class="btn primary small" data-action="reminder-action" data-kind="${primary.action}">${primary.label}</button>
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

function triggerReminder(it, now) {
  const rem = { id: it.id, kind: it.id, title: it.title, text: it.text, at: now.toISOString() };
  state.meta.pendingReminder = rem;
  showReminder(rem);
  if (document.hidden) notifySystem(it.title, it.text);
}

function checkReminders(now) {
  if (reminder) return;
  const s = state.settings;
  if (!s.inAppReminders || !s.reminders.enabled) return;
  const mins = nowClock(now);
  const today = toLocalDate(now);
  const active = !!state.active;
  const plan = currentPlan();
  let changed = false;
  for (const it of reminderItems(s, plan)) {
    const scheduled = hhmmToMin(it.time);
    const elapsed = diffTo(scheduled, mins);
    const eligible = it.id === 'morning' ? active : !active;
    if (!eligible) continue;
    const within = it.id === 'morning' && active ? elapsed <= 240 : elapsed <= 9;
    if (!within) continue;
    const key = `${today}:${it.id}`;
    if (state.meta.reminded[key]) continue;
    state.meta.reminded[key] = true;
    changed = true;
    triggerReminder(it, now);
    break;
  }
  if (changed) { pruneReminded(today); persist(); }
}

function showReminder(rem) {
  reminder = rem;
  renderReminder();
}

function restorePendingReminder() {
  const pr = state.meta.pendingReminder;
  if (!pr) return;
  const age = Date.now() - new Date(pr.at).getTime();
  if (Number.isFinite(age) && age >= 0 && age < 10 * 3600000) {
    showReminder(pr);
  } else {
    state.meta.pendingReminder = null;
    persist();
  }
}

// ---------- Обновление приложения ----------

function renderUpdateBanner() {
  if (!updateRoot) return;
  updateRoot.innerHTML = updateReady
    ? `<div class="update-banner" role="status"><span>Доступна новая версия</span><button type="button" class="btn primary small" data-action="apply-update">Обновить</button></div>`
    : '';
}

function showUpdateBanner() {
  if (updateReady) return;
  updateReady = true;
  renderUpdateBanner();
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadingForUpdate) {
      reloadingForUpdate = false;
      location.reload();
    }
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    swRegistration = reg;
    const check = () => {
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner();
    };
    check();
    // Воркер мог начать установку ещё до того, как мы повесили обработчик updatefound,
    // поэтому отдельно слушаем уже устанавливающийся воркер.
    if (reg.installing) reg.installing.addEventListener('statechange', check);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) nw.addEventListener('statechange', check);
    });
    reg.update().catch(() => {});
  }).catch(() => {});
}

// ---------- Действия ----------

const actions = {
  tab(el) { tab = el.dataset.tab; render(); window.scrollTo(0, 0); },
  'open-evening'() { openEveningPre(); },
  'edit-evening'() { openEveningActive(); },
  'close-sheet'() { closeSheet(); },
  'confirm-yes'() {
    const fn = sheet && sheet.type === 'confirm' ? sheet.data.onConfirm : null;
    if (fn) fn();
  },
  pick(el) { pickValue(el); },
  'set-wake-anchor'(el) {
    if (!sheet || sheet.type !== 'morning') return;
    const v = el.dataset.value;
    sheet.data.wakeTime = v;
    const inp = sheetRoot.querySelector('[data-sheet-field="wakeTime"]');
    if (inp) inp.value = v;
    sheetRoot.querySelectorAll('[data-action="set-wake-anchor"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === v)));
  },
  'start-sleep-now'() {
    const data = sheet && sheet.type === 'evening' ? { ...sheet.data } : null;
    requestStart(data);
  },
  'save-evening'() { saveEveningActive(); },
  'night-event'(el) { logNightEvent(el.dataset.kind); },
  'finish-night'(el) { openMorning(el.dataset.wake || null); },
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
  'add-night-for-date'(el) { openNightForm(null, el.dataset.date || null); },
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
      syncReminders();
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
    toast('Время напоминаний пересчитано от цели и ступени');
  },
  'download-ics'() { downloadIcs(); },
  'export-data'() { exportData(); },
  'import-data'() {
    const inp = document.getElementById('import-file');
    if (inp) inp.click();
  },
  'clear-data'() {
    confirmSheet('Удалить все данные?', 'Все ночи, настройки, фокус и активная запись исчезнут с этого iPhone. Резервную копию лучше сделать заранее.', 'Удалить всё', () => {
      state = defaultState();
      reminder = null;
      renderReminder();
      persist();
      closeSheet();
      render();
      toast('Данные удалены');
    });
  },
  'reminder-action'(el) {
    const kind = el.dataset.kind;
    reminder = null;
    state.meta.pendingReminder = null;
    persist();
    renderReminder();
    if (kind === 'start') {
      if (!state.active) requestStart(null);
    } else if (kind === 'morning' && state.active) {
      openMorning();
    }
  },
  'open-focus'() {
    sheet = { type: 'focus', data: { key: null } };
    renderSheet();
  },
  'pick-focus'(el) {
    if (!sheet || sheet.type !== 'focus') return;
    sheet.data.key = el.dataset.key;
    sheetRoot.querySelectorAll('.focus-option').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.key === sheet.data.key)));
    const btn = sheetRoot.querySelector('[data-action="start-focus"]');
    if (btn) btn.toggleAttribute('disabled', !sheet.data.key);
  },
  'start-focus'() {
    if (!sheet || sheet.type !== 'focus' || !sheet.data.key) return;
    const key = sheet.data.key;
    const preset = focusPreset(key);
    const startDate = tonightWakeDate();
    const endDate = addDays(startDate, 6);
    state.focus = { key, startedAt: new Date().toISOString(), startDate, endDate };
    if (state.active) {
      state.active.focusKey = key;
      state.active.focusFollowed = null;
    }
    persist();
    closeSheet();
    render();
    toast(`Фокус начат: ${preset ? preset.short : key}. 7 ночей — поехали.`);
  },
  'cancel-focus'() {
    confirmSheet('Прервать фокус?', 'Эксперимент закончится без итогов.', 'Прервать', () => {
      state.focus = null;
      if (state.active) { state.active.focusKey = null; state.active.focusFollowed = null; }
      persist();
      closeSheet();
      render();
      toast('Фокус прерван');
    });
  },
  'finish-focus'() {
    state.focus = null;
    if (state.active) { state.active.focusKey = null; state.active.focusFollowed = null; }
    persist();
    render();
    toast('Фокус завершён');
  },
  'onboard-toggle'(el) {
    const key = el.dataset.key;
    const ob = state.meta.onboarding;
    if (key === 'reminders') {
      const ok = !!ob.remindersDone && remindersMatchSnapshot();
      if (ok) ob.remindersDone = false;
      else { ob.remindersDone = true; ob.remindersSnapshot = remindersSnapshot(); }
    } else if (key === 'focus') {
      ob.focusDone = !ob.focusDone;
    }
    persist();
    render();
  },
  'onboard-dismiss'() {
    state.meta.onboarding.dismissed = true;
    persist();
    render();
  },
  'apply-update'() {
    if (swRegistration && swRegistration.waiting) {
      reloadingForUpdate = true;
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      reloadingForUpdate = true;
      location.reload();
    }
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

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheet) { closeSheet(); return; }
  if (e.key !== 'Tab' || !sheet) return;
  const sheetEl = sheetRoot.querySelector('.sheet');
  if (!sheetEl) return;
  const focusables = [...sheetEl.querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])')].filter(el => !el.disabled && el.offsetParent !== null);
  if (!focusables.length) { e.preventDefault(); sheetEl.focus(); return; }
  const first = focusables[0], last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === sheetEl || !sheetEl.contains(active))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !sheetEl.contains(active))) { e.preventDefault(); first.focus(); }
});

function tick() {
  if (!updateReady && swRegistration && swRegistration.waiting && navigator.serviceWorker.controller) showUpdateBanner();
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
  checkReminders(new Date());
  if (swRegistration) swRegistration.update().catch(() => {});
});

syncReminders();
persist();
render();
setupServiceWorker();
if (state.meta.loadRejected > 0) toast(`Пропущено повреждённых записей: ${state.meta.loadRejected}. Остальные сохранены.`, 5000);
restorePendingReminder();
checkReminders(new Date());
setInterval(tick, 15000);

(async () => {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      persistGranted = await navigator.storage.persist();
    }
  } catch (e) { persistGranted = false; }
  if (tab === 'settings' && !sheet) render();
})();
