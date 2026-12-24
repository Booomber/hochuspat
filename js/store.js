// Хранилище состояния в localStorage: значения по умолчанию, санитизация, миграции, загрузка и сохранение.

export const STORAGE_KEY = 'hochuspat.v1';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const FOCUS_KEY_RE = /^[a-zA-Z0-9_]{1,30}$/;
const FOCUS_KEYS = ['screen_off', 'wake_anchor', 'caffeine_cut', 'wind_down', 'nap_limit'];
const MAX_EVENTS = 50;

export function defaultSettings() {
  return {
    targetWake: '09:00',
    sleepNeedMin: 480,
    latencyBufferMin: 15,
    stepwise: true,
    reminders: {
      enabled: true,
      auto: true,
      windDown: '23:45',
      bedtime: '00:45',
      late: '01:45',
      morning: '09:10',
    },
    inAppReminders: true,
  };
}

export function defaultState() {
  return {
    version: 1,
    settings: defaultSettings(),
    nights: [],
    active: null,
    focus: null,
    meta: {
      reminded: {},
      pendingReminder: null,
      lastBackupAt: null,
      lastBackupCount: 0,
      onboarding: {
        remindersDone: false,
        remindersSnapshot: null,
        focusDone: false,
        dismissed: false,
      },
      loadRejected: 0,
    },
  };
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isValidTime(value) {
  return typeof value === 'string' && TIME_RE.test(value);
}

function isValidDateStr(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function boolOr(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function timeOr(value, fallback) {
  return isValidTime(value) ? value : fallback;
}

function intInRangeOrNull(value, min, max) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}

function roundedNumberInRangeOrNull(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? Math.round(value)
    : null;
}

export function normalizeSettings(raw) {
  const def = defaultSettings();
  if (!isPlainObject(raw)) return def;

  const reminders = isPlainObject(raw.reminders) ? raw.reminders : {};
  const numberOr = (value, fallback, min, max) =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.round(clamp(value, min, max))
      : fallback;

  return {
    targetWake: timeOr(raw.targetWake, def.targetWake),
    sleepNeedMin: numberOr(raw.sleepNeedMin, def.sleepNeedMin, 240, 720),
    latencyBufferMin: numberOr(raw.latencyBufferMin, def.latencyBufferMin, 0, 120),
    stepwise: boolOr(raw.stepwise, def.stepwise),
    reminders: {
      enabled: boolOr(reminders.enabled, def.reminders.enabled),
      auto: boolOr(reminders.auto, def.reminders.auto),
      windDown: timeOr(reminders.windDown, def.reminders.windDown),
      bedtime: timeOr(reminders.bedtime, def.reminders.bedtime),
      late: timeOr(reminders.late, def.reminders.late),
      morning: timeOr(reminders.morning, def.reminders.morning),
    },
    inAppReminders: boolOr(raw.inAppReminders, def.inAppReminders),
  };
}

function sanitizeEvents(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= MAX_EVENTS) break;
    if (!isPlainObject(item)) continue;
    if (!isValidTimestamp(item.at)) continue;
    out.push({
      at: item.at,
      type: item.type === 'phone' ? 'phone' : 'awake',
    });
  }
  return out;
}

function sanitizeEvening(raw, legacyMorning) {
  const src = isPlainObject(raw) ? raw : {};
  const legacy = isPlainObject(legacyMorning) ? legacyMorning : {};
  return {
    mood: intInRangeOrNull(src.mood, 1, 5),
    stress: intInRangeOrNull(src.stress, 1, 5),
    screenMin: roundedNumberInRangeOrNull(src.screenMin, 0, 1440),
    napMin: roundedNumberInRangeOrNull(src.napMin, 0, 1440),
    energyDay:
      intInRangeOrNull(src.energyDay, 1, 5) ?? intInRangeOrNull(legacy.energy, 1, 5),
    caffeine: intInRangeOrNull(src.caffeine, 0, 2),
    alcohol: intInRangeOrNull(src.alcohol, 0, 2),
  };
}

function sanitizeMorning(raw) {
  const src = isPlainObject(raw) ? raw : {};
  return {
    recovery:
      intInRangeOrNull(src.recovery, 1, 5) ?? intInRangeOrNull(src.quality, 1, 5),
    mood: intInRangeOrNull(src.mood, 1, 5),
    wasoMin: roundedNumberInRangeOrNull(src.wasoMin, 0, 720),
    phoneNight: roundedNumberInRangeOrNull(src.phoneNight, 0, 3),
  };
}

function sanitizeNightFocus(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.key !== 'string' || !FOCUS_KEY_RE.test(raw.key)) return null;
  return {
    key: raw.key,
    followed: typeof raw.followed === 'boolean' ? raw.followed : null,
  };
}

export function sanitizeNight(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isValidDateStr(raw.date)) return null;
  if (!isValidTimestamp(raw.bedAt) || !isValidTimestamp(raw.sleepAt) || !isValidTimestamp(raw.wakeAt)) {
    return null;
  }

  const bedT = Date.parse(raw.bedAt);
  const sleepT = Date.parse(raw.sleepAt);
  const wakeT = Date.parse(raw.wakeAt);
  if (!(wakeT > sleepT && sleepT >= bedT)) return null;

  const id = typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : uid();

  return {
    id,
    date: raw.date,
    bedAt: raw.bedAt,
    sleepAt: raw.sleepAt,
    wakeAt: raw.wakeAt,
    events: sanitizeEvents(raw.events),
    evening: sanitizeEvening(raw.evening, raw.morning),
    morning: sanitizeMorning(raw.morning),
    focus: sanitizeNightFocus(raw.focus),
    createdAt: isValidTimestamp(raw.createdAt) ? raw.createdAt : raw.bedAt,
    updatedAt: isValidTimestamp(raw.updatedAt) ? raw.updatedAt : raw.wakeAt,
  };
}

export function sanitizeActive(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isValidTimestamp(raw.bedAt)) return null;
  if (!isValidDateStr(raw.date)) return null;

  return {
    id: typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : uid(),
    date: raw.date,
    bedAt: raw.bedAt,
    evening: sanitizeEvening(raw.evening, null),
    events: sanitizeEvents(raw.events),
    focusKey:
      typeof raw.focusKey === 'string' && FOCUS_KEY_RE.test(raw.focusKey) ? raw.focusKey : null,
    focusFollowed: typeof raw.focusFollowed === 'boolean' ? raw.focusFollowed : null,
  };
}

export function sanitizeFocus(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.key !== 'string' || !FOCUS_KEYS.includes(raw.key)) return null;
  if (!isValidDateStr(raw.startDate) || !isValidDateStr(raw.endDate)) return null;
  if (!isValidTimestamp(raw.startedAt)) return null;

  return {
    key: raw.key,
    startDate: raw.startDate,
    endDate: raw.endDate,
    startedAt: raw.startedAt,
  };
}

function sanitizeReminded(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (!value) continue;
    Object.defineProperty(out, key, {
      value: true,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return out;
}

function sanitizePendingReminder(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string') return null;
  if (typeof raw.title !== 'string') return null;
  if (typeof raw.text !== 'string') return null;
  if (!isValidTimestamp(raw.at)) return null;
  if (typeof raw.kind !== 'string') return null;
  return {
    id: raw.id,
    title: raw.title,
    text: raw.text,
    at: raw.at,
    kind: raw.kind,
  };
}

function sanitizeRemindersSnapshot(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isValidTime(raw.windDown)) return null;
  if (!isValidTime(raw.bedtime)) return null;
  if (!isValidTime(raw.late)) return null;
  if (!isValidTime(raw.morning)) return null;
  return {
    windDown: raw.windDown,
    bedtime: raw.bedtime,
    late: raw.late,
    morning: raw.morning,
  };
}

function sanitizeOnboarding(raw) {
  const src = isPlainObject(raw) ? raw : {};
  return {
    remindersDone: boolOr(src.remindersDone, false),
    remindersSnapshot: sanitizeRemindersSnapshot(src.remindersSnapshot),
    focusDone: boolOr(src.focusDone, false),
    dismissed: boolOr(src.dismissed, false),
  };
}

function sanitizeMeta(raw) {
  const src = isPlainObject(raw) ? raw : {};
  return {
    reminded: sanitizeReminded(src.reminded),
    pendingReminder: sanitizePendingReminder(src.pendingReminder),
    lastBackupAt: isValidTimestamp(src.lastBackupAt) ? src.lastBackupAt : null,
    lastBackupCount:
      typeof src.lastBackupCount === 'number' &&
      Number.isInteger(src.lastBackupCount) &&
      src.lastBackupCount >= 0
        ? src.lastBackupCount
        : 0,
    onboarding: sanitizeOnboarding(src.onboarding),
    loadRejected: 0,
  };
}

export function sanitizeState(raw) {
  if (!isPlainObject(raw)) {
    return { state: defaultState(), rejected: 0 };
  }

  let rejected = 0;
  const nights = [];
  if (Array.isArray(raw.nights)) {
    const byDate = new Map();
    for (const item of raw.nights) {
      const night = sanitizeNight(item);
      if (!night) {
        rejected += 1;
        continue;
      }
      const prev = byDate.get(night.date);
      if (!prev) {
        byDate.set(night.date, night);
      } else if (Date.parse(night.updatedAt) >= Date.parse(prev.updatedAt)) {
        byDate.set(night.date, night);
      }
    }
    nights.push(...byDate.values());
    nights.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  const state = {
    version: 1,
    settings: normalizeSettings(raw.settings),
    nights,
    active: sanitizeActive(raw.active),
    focus: sanitizeFocus(raw.focus),
    meta: sanitizeMeta(raw.meta),
  };

  return { state, rejected };
}

export function migrate(data) {
  if (!isPlainObject(data)) return null;
  const version =
    typeof data.version === 'number' && Number.isFinite(data.version) && data.version >= 1
      ? data.version
      : 1;
  return { ...data, version };
}

export function loadState() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return defaultState();

    const parsed = JSON.parse(raw);
    const migrated = migrate(parsed);
    if (!migrated) return defaultState();

    const { state, rejected } = sanitizeState(migrated);
    state.meta.loadRejected = rejected;
    return state;
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
