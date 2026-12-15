// Хранилище состояния в localStorage: значения по умолчанию, загрузка и сохранение.

export const STORAGE_KEY = 'hochuspat.v1';

export function defaultSettings() {
  return {
    targetWake: '09:00',
    sleepNeedMin: 480,
    latencyBufferMin: 15,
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
    meta: { reminded: {} },
  };
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function loadState() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return defaultState();

    const data = JSON.parse(raw);
    if (!isPlainObject(data)) return defaultState();

    const def = defaultState();
    const settings = isPlainObject(data.settings) ? data.settings : {};
    const reminders = isPlainObject(settings.reminders) ? settings.reminders : {};
    const meta = isPlainObject(data.meta) ? data.meta : {};

    return {
      ...def,
      ...data,
      settings: {
        ...def.settings,
        ...settings,
        reminders: { ...def.settings.reminders, ...reminders },
      },
      nights: Array.isArray(data.nights) ? data.nights : [],
      active: isPlainObject(data.active) ? data.active : null,
      meta: {
        ...def.meta,
        ...meta,
        reminded: isPlainObject(meta.reminded) ? meta.reminded : {},
      },
    };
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
