import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_KEY,
  defaultSettings,
  defaultState,
  normalizeSettings,
  sanitizeNight,
  sanitizeActive,
  sanitizeFocus,
  sanitizeState,
  migrate,
  loadState,
  saveState,
  uid,
} from '../js/store.js';

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

function installStorage(storage) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

function setStored(raw) {
  const storage = makeStorage();
  if (raw !== undefined) storage.setItem(STORAGE_KEY, raw);
  installStorage(storage);
  return storage;
}

beforeEach(() => {
  installStorage(makeStorage());
});

afterEach(() => {
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
  } else {
    delete globalThis.localStorage;
  }
});

function makeNight(overrides = {}) {
  return {
    id: 'n1',
    date: '2024-05-02',
    bedAt: '2024-05-01T23:30:00.000Z',
    sleepAt: '2024-05-01T23:50:00.000Z',
    wakeAt: '2024-05-02T06:30:00.000Z',
    events: [{ at: '2024-05-02T01:00:00.000Z', type: 'awake' }],
    evening: { mood: 3, stress: 2, screenMin: 45, napMin: 0, energyDay: 4, caffeine: 1, alcohol: 0 },
    morning: { recovery: 4, mood: 4, wasoMin: 20, phoneNight: 1 },
    focus: { key: 'screen_off', followed: true },
    createdAt: '2024-05-01T23:30:00.000Z',
    updatedAt: '2024-05-02T06:35:00.000Z',
    ...overrides,
  };
}

function makeActive(overrides = {}) {
  return {
    id: 'a1',
    date: '2024-05-03',
    bedAt: '2024-05-02T23:30:00.000Z',
    evening: { mood: 2, stress: 3, screenMin: 30, napMin: 10, energyDay: 3, caffeine: 1, alcohol: 0 },
    events: [{ at: '2024-05-03T01:00:00.000Z', type: 'phone' }],
    focusKey: 'wind_down',
    focusFollowed: false,
    ...overrides,
  };
}

function makeOldNight(overrides = {}) {
  return makeNight({
    evening: { mood: 3, stress: 2, screenMin: 45, napMin: 0 },
    morning: { quality: 4, mood: 4, energy: 3, wasoMin: 20 },
    ...overrides,
  });
}

const NIGHT_KEYS = [
  'bedAt',
  'createdAt',
  'date',
  'evening',
  'events',
  'focus',
  'id',
  'morning',
  'sleepAt',
  'updatedAt',
  'wakeAt',
].sort();

// ---------- Значения по умолчанию ----------

test('STORAGE_KEY остался прежним', () => {
  assert.equal(STORAGE_KEY, 'hochuspat.v1');
});

test('defaultSettings возвращает полную форму с новыми полями', () => {
  assert.deepEqual(defaultSettings(), {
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
  });
});

test('defaultState возвращает полную форму с новыми полями', () => {
  assert.deepEqual(defaultState(), {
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
  });
});

test('defaultSettings и defaultState каждый раз создают независимые объекты', () => {
  const s1 = defaultSettings();
  const s2 = defaultSettings();
  assert.notEqual(s1, s2);
  assert.notEqual(s1.reminders, s2.reminders);
  s1.targetWake = '01:02';
  s1.reminders.enabled = false;
  assert.equal(s2.targetWake, '09:00');
  assert.equal(s2.reminders.enabled, true);

  const a = defaultState();
  const b = defaultState();
  assert.notEqual(a, b);
  assert.notEqual(a.settings, b.settings);
  assert.notEqual(a.settings.reminders, b.settings.reminders);
  assert.notEqual(a.nights, b.nights);
  assert.notEqual(a.meta, b.meta);
  assert.notEqual(a.meta.reminded, b.meta.reminded);
  assert.notEqual(a.meta.onboarding, b.meta.onboarding);

  a.nights.push({ id: 'x' });
  a.meta.reminded.windDown = true;
  a.meta.onboarding.remindersDone = true;
  a.settings.targetWake = '05:00';
  assert.deepEqual(b.nights, []);
  assert.deepEqual(b.meta.reminded, {});
  assert.equal(b.meta.onboarding.remindersDone, false);
  assert.equal(b.settings.targetWake, '09:00');
});

// ---------- normalizeSettings ----------

test('normalizeSettings: не-plain объект даёт дефолты', () => {
  for (const raw of [null, undefined, 'abc', 42, [], [1, 2], true]) {
    assert.deepEqual(normalizeSettings(raw), defaultSettings());
  }
});

test('normalizeSettings: применяет валидные значения и не мутирует вход', () => {
  const raw = {
    targetWake: '07:30',
    sleepNeedMin: 450.6,
    latencyBufferMin: 12.4,
    stepwise: false,
    reminders: {
      enabled: false,
      auto: false,
      windDown: '22:15',
      bedtime: '23:05',
      late: '00:10',
      morning: '07:40',
    },
    inAppReminders: false,
  };
  const snapshot = JSON.stringify(raw);
  assert.deepEqual(normalizeSettings(raw), {
    targetWake: '07:30',
    sleepNeedMin: 451,
    latencyBufferMin: 12,
    stepwise: false,
    reminders: {
      enabled: false,
      auto: false,
      windDown: '22:15',
      bedtime: '23:05',
      late: '00:10',
      morning: '07:40',
    },
    inAppReminders: false,
  });
  assert.equal(JSON.stringify(raw), snapshot);
});

test('normalizeSettings: битые строки времени и нечисловые значения заменяются дефолтами', () => {
  assert.deepEqual(
    normalizeSettings({
      targetWake: '99:99',
      sleepNeedMin: 'abc',
      latencyBufferMin: 'abc',
      stepwise: 'yes',
      reminders: {
        enabled: 'true',
        auto: 1,
        windDown: '25:00',
        bedtime: '0:45',
        late: 145,
        morning: null,
      },
      inAppReminders: 'yes',
    }),
    defaultSettings(),
  );

  assert.equal(normalizeSettings({ targetWake: '9:00' }).targetWake, '09:00');
  assert.equal(normalizeSettings({ targetWake: '24:00' }).targetWake, '09:00');
  assert.equal(normalizeSettings({ targetWake: '23:60' }).targetWake, '09:00');
  assert.equal(normalizeSettings({ targetWake: 900 }).targetWake, '09:00');
  assert.equal(normalizeSettings({ targetWake: '00:00' }).targetWake, '00:00');
  assert.equal(normalizeSettings({ targetWake: '23:59' }).targetWake, '23:59');
});

test('normalizeSettings: числа обрезаются по границам (clamp) и округляются', () => {
  assert.equal(normalizeSettings({ sleepNeedMin: 100 }).sleepNeedMin, 240);
  assert.equal(normalizeSettings({ sleepNeedMin: 1000 }).sleepNeedMin, 720);
  assert.equal(normalizeSettings({ sleepNeedMin: -50 }).sleepNeedMin, 240);
  assert.equal(normalizeSettings({ sleepNeedMin: 239.6 }).sleepNeedMin, 240);
  assert.equal(normalizeSettings({ sleepNeedMin: 719.4 }).sleepNeedMin, 719);
  assert.equal(normalizeSettings({ sleepNeedMin: 240.5 }).sleepNeedMin, 241);
  assert.equal(normalizeSettings({ sleepNeedMin: 720.4 }).sleepNeedMin, 720);
  assert.equal(normalizeSettings({ sleepNeedMin: NaN }).sleepNeedMin, 480);
  assert.equal(normalizeSettings({ sleepNeedMin: Infinity }).sleepNeedMin, 480);
  assert.equal(normalizeSettings({ sleepNeedMin: -Infinity }).sleepNeedMin, 480);

  assert.equal(normalizeSettings({ latencyBufferMin: -10 }).latencyBufferMin, 0);
  assert.equal(normalizeSettings({ latencyBufferMin: 500 }).latencyBufferMin, 120);
  assert.equal(normalizeSettings({ latencyBufferMin: 0 }).latencyBufferMin, 0);
  assert.equal(normalizeSettings({ latencyBufferMin: 120 }).latencyBufferMin, 120);
  assert.equal(normalizeSettings({ latencyBufferMin: 0.4 }).latencyBufferMin, 0);
  assert.equal(normalizeSettings({ latencyBufferMin: 119.6 }).latencyBufferMin, 120);
  assert.equal(normalizeSettings({ latencyBufferMin: NaN }).latencyBufferMin, 15);
});

test('normalizeSettings: частичные данные добираются дефолтами', () => {
  const result = normalizeSettings({ stepwise: false, reminders: { bedtime: '22:22' } });
  assert.equal(result.stepwise, false);
  assert.equal(result.reminders.bedtime, '22:22');
  assert.equal(result.reminders.windDown, '23:45');
  assert.equal(result.targetWake, '09:00');
  assert.equal(result.reminders.enabled, true);
});

// ---------- migrate ----------

test('migrate: не-plain значения дают null', () => {
  for (const raw of [null, undefined, [], [1], 'str', 42, true]) {
    assert.equal(migrate(raw), null);
  }
});

test('migrate: приводит version к числу и возвращает новый объект', () => {
  const empty = {};
  const m1 = migrate(empty);
  assert.deepEqual(m1, { version: 1 });
  assert.notEqual(m1, empty);

  assert.equal(migrate({ version: 2 }).version, 2);
  assert.equal(migrate({ version: 1 }).version, 1);
  assert.equal(migrate({ version: 0 }).version, 1);
  assert.equal(migrate({ version: -5 }).version, 1);
  assert.equal(migrate({ version: '2' }).version, 1);
  assert.equal(migrate({ version: null }).version, 1);
  assert.equal(migrate({ version: NaN }).version, 1);
  assert.equal(migrate({ version: Infinity }).version, 1);

  const src = { version: 3, nights: [], extra: { a: 1 } };
  const res = migrate(src);
  assert.deepEqual(res, { version: 3, nights: [], extra: { a: 1 } });
  assert.notEqual(res, src);
});

test('migrate: объект с null-прототипом считается plain', () => {
  const raw = Object.create(null);
  raw.version = 2;
  const res = migrate(raw);
  assert.equal(res.version, 2);
});

// ---------- sanitizeNight ----------

test('sanitizeNight: валидная ночь очищается и содержит только известные поля', () => {
  const raw = { ...makeNight(), extra: 'drop me', unknown: 123 };
  const res = sanitizeNight(raw);
  assert.deepEqual(Object.keys(res).sort(), NIGHT_KEYS);
  assert.deepEqual(res, makeNight());
});

test('sanitizeNight: не-plain и невалидные даты/времена отбрасываются', () => {
  for (const raw of [null, undefined, 'night', 7, [], true]) {
    assert.equal(sanitizeNight(raw), null);
  }

  assert.equal(sanitizeNight(makeNight({ date: undefined })), null);
  assert.equal(sanitizeNight(makeNight({ date: '2024-5-2' })), null);
  assert.equal(sanitizeNight(makeNight({ date: '2024/05/02' })), null);
  assert.equal(sanitizeNight(makeNight({ date: '2024-02-30' })), null);
  assert.equal(sanitizeNight(makeNight({ date: '2023-02-29' })), null);
  assert.equal(sanitizeNight(makeNight({ date: 20240502 })), null);
  assert.notEqual(sanitizeNight(makeNight({ date: '2024-02-29' })), null);
  assert.notEqual(sanitizeNight(makeNight({ date: '2024-12-31' })), null);
});

test('sanitizeNight: проверяет порядок bedAt <= sleepAt < wakeAt', () => {
  const bed = '2024-05-01T23:30:00.000Z';
  const sleep = '2024-05-01T23:50:00.000Z';
  const wake = '2024-05-02T06:30:00.000Z';

  // sleep == bed допустимо, wake > sleep
  assert.notEqual(
    sanitizeNight(makeNight({ bedAt: bed, sleepAt: bed, wakeAt: wake })),
    null,
  );
  // wake == sleep недопустимо
  assert.equal(
    sanitizeNight(makeNight({ bedAt: bed, sleepAt: sleep, wakeAt: sleep })),
    null,
  );
  // sleep < bed недопустимо
  assert.equal(
    sanitizeNight(makeNight({ bedAt: sleep, sleepAt: bed, wakeAt: wake })),
    null,
  );
  // wake < sleep недопустимо
  assert.equal(
    sanitizeNight(makeNight({ bedAt: bed, sleepAt: wake, wakeAt: sleep })),
    null,
  );
  // невалидные/нестроковые времена
  assert.equal(sanitizeNight(makeNight({ bedAt: 'not-a-date' })), null);
  assert.equal(sanitizeNight(makeNight({ sleepAt: 12345 })), null);
  assert.equal(sanitizeNight(makeNight({ wakeAt: null })), null);
  assert.equal(sanitizeNight(makeNight({ bedAt: undefined })), null);
  assert.equal(sanitizeNight(makeNight({ wakeAt: '' })), null);
});

test('sanitizeNight: id сохраняется валидный или генерируется', () => {
  assert.equal(sanitizeNight(makeNight({ id: 'abc_DEF-123' })).id, 'abc_DEF-123');
  const long40 = 'a'.repeat(40);
  assert.equal(sanitizeNight(makeNight({ id: long40 })).id, long40);

  for (const badId of ['a'.repeat(41), 'with space', 'кириллица', '', 123, null, undefined, 'bad!']) {
    const res = sanitizeNight(makeNight({ id: badId }));
    assert.match(res.id, /^[a-zA-Z0-9_-]{1,40}$/);
    assert.notEqual(res.id, badId);
  }
});

test('sanitizeNight: events фильтруются, нормализуются и ограничены 50', () => {
  const at1 = '2024-05-02T01:00:00.000Z';
  const at2 = '2024-05-02T02:00:00.000Z';
  const res = sanitizeNight(
    makeNight({
      events: [
        null,
        'x',
        [],
        { type: 'phone' },
        { at: 'not-a-date', type: 'phone' },
        { at: 123, type: 'phone' },
        { at: at1, type: 'phone', extra: true },
        { at: at1, type: 'PHONE' },
        { at: at1, type: 'awake' },
        { at: at2 },
        { at: at2, type: 'other' },
      ],
    }),
  );
  assert.deepEqual(res.events, [
    { at: at1, type: 'phone' },
    { at: at1, type: 'awake' },
    { at: at1, type: 'awake' },
    { at: at2, type: 'awake' },
    { at: at2, type: 'awake' },
  ]);

  const many = Array.from({ length: 60 }, (_, i) => ({
    at: new Date(Date.UTC(2024, 4, 2, 0, i, 0)).toISOString(),
    type: i % 2 ? 'phone' : 'awake',
  }));
  const limited = sanitizeNight(makeNight({ events: many }));
  assert.equal(limited.events.length, 50);
  assert.deepEqual(limited.events[0], many[0]);
  assert.deepEqual(limited.events[49], many[49]);

  assert.deepEqual(sanitizeNight(makeNight({ events: 'nope' })).events, []);
});

test('sanitizeNight: evening и morning проверяют границы и округляют минуты', () => {
  const res = sanitizeNight(
    makeNight({
      evening: {
        mood: 5,
        stress: 1,
        screenMin: 1440,
        napMin: 59.6,
        energyDay: 4,
        caffeine: 2,
        alcohol: 1,
      },
      morning: { recovery: 1, mood: 5, wasoMin: 719.6, phoneNight: 3 },
    }),
  );
  assert.deepEqual(res.evening, {
    mood: 5,
    stress: 1,
    screenMin: 1440,
    napMin: 60,
    energyDay: 4,
    caffeine: 2,
    alcohol: 1,
  });
  assert.deepEqual(res.morning, { recovery: 1, mood: 5, wasoMin: 720, phoneNight: 3 });

  const zeros = sanitizeNight(
    makeNight({
      evening: { mood: 0, stress: 6, screenMin: 0, napMin: 1440, energyDay: 0, caffeine: 3, alcohol: 3 },
      morning: { recovery: 0, mood: 6, wasoMin: 0, phoneNight: 4 },
    }),
  );
  assert.deepEqual(zeros.evening, {
    mood: null,
    stress: null,
    screenMin: 0,
    napMin: 1440,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(zeros.morning, { recovery: null, mood: null, wasoMin: 0, phoneNight: null });

  const strings = sanitizeNight(
    makeNight({
      evening: {
        mood: '3',
        stress: '2',
        screenMin: '10',
        napMin: Infinity,
        energyDay: '5',
        caffeine: '1',
        alcohol: 1.5,
      },
      morning: { recovery: '4', mood: null, wasoMin: 721, phoneNight: '-1' },
    }),
  );
  assert.deepEqual(strings.evening, {
    mood: null,
    stress: null,
    screenMin: null,
    napMin: null,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(strings.morning, { recovery: null, mood: null, wasoMin: null, phoneNight: null });

  assert.deepEqual(sanitizeNight(makeNight({ evening: { screenMin: -1, napMin: 1441 } })).evening, {
    mood: null,
    stress: null,
    screenMin: null,
    napMin: null,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });

  // отсутствующие/битые evening и morning превращаются в объект из null
  assert.deepEqual(sanitizeNight(makeNight({ evening: null, morning: [] })).evening, {
    mood: null,
    stress: null,
    screenMin: null,
    napMin: null,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(sanitizeNight(makeNight({ morning: 'bad' })).morning, {
    recovery: null,
    mood: null,
    wasoMin: null,
    phoneNight: null,
  });
});

test('sanitizeNight: старый формат мигрирует в канонический', () => {
  const res = sanitizeNight(makeOldNight());
  assert.deepEqual(res.evening, {
    mood: 3,
    stress: 2,
    screenMin: 45,
    napMin: 0,
    energyDay: 3,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(res.morning, { recovery: 4, mood: 4, wasoMin: 20, phoneNight: null });
  assert.equal('quality' in res.morning, false);
  assert.equal('energy' in res.morning, false);
  assert.deepEqual(Object.keys(res.evening).sort(), [
    'alcohol',
    'caffeine',
    'energyDay',
    'mood',
    'napMin',
    'screenMin',
    'stress',
  ]);
  assert.deepEqual(Object.keys(res.morning).sort(), ['mood', 'phoneNight', 'recovery', 'wasoMin']);
});

test('sanitizeNight: новые поля приоритетнее legacy, битые новые падают на legacy', () => {
  const both = sanitizeNight(
    makeNight({
      evening: { mood: 2, stress: 1, screenMin: 10, napMin: 5, energyDay: 5, caffeine: 2, alcohol: 2 },
      morning: { recovery: 5, mood: 2, wasoMin: 10, phoneNight: 2, quality: 1, energy: 1 },
    }),
  );
  assert.equal(both.morning.recovery, 5);
  assert.equal(both.evening.energyDay, 5);
  assert.equal('quality' in both.morning, false);
  assert.equal('energy' in both.morning, false);
  assert.equal('energy' in both.evening, false);

  const badNew = sanitizeNight(
    makeNight({
      evening: { energyDay: 9 },
      morning: { recovery: 0, quality: 3, energy: 2 },
    }),
  );
  assert.equal(badNew.morning.recovery, 3);
  assert.equal(badNew.evening.energyDay, 2);

  const strings = sanitizeNight(
    makeNight({
      evening: { energyDay: '5' },
      morning: { recovery: '5', quality: 2, energy: 4 },
    }),
  );
  assert.equal(strings.morning.recovery, 2);
  assert.equal(strings.evening.energyDay, 4);
});

test('sanitizeNight: границы recovery, phoneNight, caffeine, alcohol, energyDay и wasoMin', () => {
  const at = (patch) => sanitizeNight(makeNight(patch));

  assert.equal(at({ morning: { recovery: 1 } }).morning.recovery, 1);
  assert.equal(at({ morning: { recovery: 5 } }).morning.recovery, 5);
  for (const bad of [0, 6, 1.5, '3', null, undefined]) {
    assert.equal(at({ morning: { recovery: bad } }).morning.recovery, null, `recovery=${String(bad)}`);
  }

  assert.equal(at({ morning: { phoneNight: 0 } }).morning.phoneNight, 0);
  assert.equal(at({ morning: { phoneNight: 3 } }).morning.phoneNight, 3);
  assert.equal(at({ morning: { phoneNight: 1.5 } }).morning.phoneNight, 2);
  for (const bad of [4, -1, -0.4, 3.4, '1', null, undefined]) {
    assert.equal(at({ morning: { phoneNight: bad } }).morning.phoneNight, null, `phoneNight=${String(bad)}`);
  }

  for (const field of ['caffeine', 'alcohol']) {
    assert.equal(at({ evening: { [field]: 0 } }).evening[field], 0);
    assert.equal(at({ evening: { [field]: 2 } }).evening[field], 2);
    for (const bad of [3, -1, 1.5, '1', null, undefined]) {
      assert.equal(at({ evening: { [field]: bad } }).evening[field], null, `${field}=${String(bad)}`);
    }
  }

  assert.equal(at({ evening: { energyDay: 1 } }).evening.energyDay, 1);
  assert.equal(at({ evening: { energyDay: 5 } }).evening.energyDay, 5);
  for (const bad of [0, 6, 2.5, '3', null, undefined]) {
    assert.equal(at({ evening: { energyDay: bad } }).evening.energyDay, null, `energyDay=${String(bad)}`);
  }

  assert.equal(at({ morning: { wasoMin: 0 } }).morning.wasoMin, 0);
  assert.equal(at({ morning: { wasoMin: 720 } }).morning.wasoMin, 720);
  assert.equal(at({ morning: { wasoMin: 719.6 } }).morning.wasoMin, 720);
  assert.equal(at({ morning: { wasoMin: 721 } }).morning.wasoMin, null);
  assert.equal(at({ morning: { wasoMin: -1 } }).morning.wasoMin, null);
});

test('sanitizeNight: focus, createdAt и updatedAt', () => {
  assert.deepEqual(sanitizeNight(makeNight({ focus: { key: 'wind_down', followed: null } })).focus, {
    key: 'wind_down',
    followed: null,
  });
  assert.deepEqual(sanitizeNight(makeNight({ focus: { key: 'A1_b', followed: false } })).focus, {
    key: 'A1_b',
    followed: false,
  });
  assert.deepEqual(sanitizeNight(makeNight({ focus: { key: 'nap_limit' } })).focus, {
    key: 'nap_limit',
    followed: null,
  });
  assert.equal(sanitizeNight(makeNight({ focus: { key: 'screen_off', followed: 'yes' } })).focus.followed, null);
  assert.equal(sanitizeNight(makeNight({ focus: { key: 'bad-key', followed: true } })).focus, null);
  assert.equal(sanitizeNight(makeNight({ focus: { key: 'ключ', followed: true } })).focus, null);
  assert.equal(sanitizeNight(makeNight({ focus: { key: 'a'.repeat(31), followed: true } })).focus, null);
  assert.notEqual(sanitizeNight(makeNight({ focus: { key: 'a'.repeat(30), followed: true } })).focus, null);
  assert.equal(sanitizeNight(makeNight({ focus: { key: '', followed: true } })).focus, null);
  assert.equal(sanitizeNight(makeNight({ focus: { key: 'screen_off', followed: true }, })).focus.key, 'screen_off');
  assert.equal(sanitizeNight(makeNight({ focus: 'screen_off' })).focus, null);

  const raw = makeNight();
  const fallback = sanitizeNight(
    makeNight({ createdAt: 'not-date', updatedAt: 12345 }),
  );
  assert.equal(fallback.createdAt, raw.bedAt);
  assert.equal(fallback.updatedAt, raw.wakeAt);

  const kept = sanitizeNight(
    makeNight({
      createdAt: '2024-05-01T20:00:00.000Z',
      updatedAt: '2024-05-02T07:00:00.000Z',
    }),
  );
  assert.equal(kept.createdAt, '2024-05-01T20:00:00.000Z');
  assert.equal(kept.updatedAt, '2024-05-02T07:00:00.000Z');
});

// ---------- sanitizeActive ----------

test('sanitizeActive: валидный объект очищается, id генерируется при необходимости', () => {
  const raw = { ...makeActive(), extra: 'drop' };
  const res = sanitizeActive(raw);
  assert.deepEqual(res, makeActive());
  assert.deepEqual(Object.keys(res).sort(), [
    'bedAt',
    'date',
    'evening',
    'events',
    'focusFollowed',
    'focusKey',
    'id',
  ]);

  const minimal = sanitizeActive({
    id: 'bad id',
    bedAt: '2024-05-02T23:30:00.000Z',
    date: '2024-05-03',
  });
  assert.match(minimal.id, /^[a-zA-Z0-9_-]{1,40}$/);
  assert.deepEqual(minimal.evening, {
    mood: null,
    stress: null,
    screenMin: null,
    napMin: null,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(minimal.events, []);
  assert.equal(minimal.focusKey, null);
  assert.equal(minimal.focusFollowed, null);
});

test('sanitizeActive: невалидные обязательные поля и не-plain дают null', () => {
  for (const raw of [null, undefined, 'active', 5, [], true]) {
    assert.equal(sanitizeActive(raw), null);
  }
  assert.equal(sanitizeActive(makeActive({ bedAt: 'nope' })), null);
  assert.equal(sanitizeActive(makeActive({ bedAt: undefined })), null);
  assert.equal(sanitizeActive(makeActive({ date: '2024-02-30' })), null);
  assert.equal(sanitizeActive(makeActive({ date: '03.05.2024' })), null);
  assert.equal(sanitizeActive(makeActive({ date: undefined })), null);
});

test('sanitizeActive: focusKey/focusFollowed, evening и events', () => {
  const okTrue = sanitizeActive(makeActive({ focusFollowed: true }));
  assert.equal(okTrue.focusFollowed, true);
  const okFalse = sanitizeActive(makeActive({ focusFollowed: false }));
  assert.equal(okFalse.focusFollowed, false);
  const okNull = sanitizeActive(makeActive({ focusFollowed: null }));
  assert.equal(okNull.focusFollowed, null);
  assert.equal(sanitizeActive(makeActive({ focusFollowed: 'true' })).focusFollowed, null);

  assert.equal(sanitizeActive(makeActive({ focusKey: 'screen_off' })).focusKey, 'screen_off');
  assert.equal(sanitizeActive(makeActive({ focusKey: 'a'.repeat(30) })).focusKey, 'a'.repeat(30));
  assert.equal(sanitizeActive(makeActive({ focusKey: 'a'.repeat(31) })).focusKey, null);
  assert.equal(sanitizeActive(makeActive({ focusKey: 'bad-key' })).focusKey, null);
  assert.equal(sanitizeActive(makeActive({ focusKey: 123 })).focusKey, null);
  assert.equal(sanitizeActive(makeActive({ focusKey: null })).focusKey, null);

  const cleaned = sanitizeActive(
    makeActive({
      evening: { mood: 9, stress: 4, screenMin: 30.6, napMin: -1, energyDay: 5, caffeine: 2, alcohol: 1 },
      events: [
        { at: '2024-05-03T01:00:00.000Z', type: 'phone' },
        { at: 'bad', type: 'awake' },
        { at: '2024-05-03T02:00:00.000Z', type: 'weird' },
      ],
    }),
  );
  assert.deepEqual(cleaned.evening, {
    mood: null,
    stress: 4,
    screenMin: 31,
    napMin: null,
    energyDay: 5,
    caffeine: 2,
    alcohol: 1,
  });
  assert.deepEqual(cleaned.events, [
    { at: '2024-05-03T01:00:00.000Z', type: 'phone' },
    { at: '2024-05-03T02:00:00.000Z', type: 'awake' },
  ]);
});

test('sanitizeActive: старый evening (4 поля) мигрирует, новые поля null', () => {
  const res = sanitizeActive({
    ...makeActive(),
    evening: { mood: 2, stress: 3, screenMin: 30, napMin: 10 },
  });
  assert.deepEqual(res.evening, {
    mood: 2,
    stress: 3,
    screenMin: 30,
    napMin: 10,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(Object.keys(res.evening).sort(), [
    'alcohol',
    'caffeine',
    'energyDay',
    'mood',
    'napMin',
    'screenMin',
    'stress',
  ]);
  assert.deepEqual(Object.keys(res).sort(), [
    'bedAt',
    'date',
    'evening',
    'events',
    'focusFollowed',
    'focusKey',
    'id',
  ]);
});

test('sanitizeActive: новый evening валидируется по границам', () => {
  const res = sanitizeActive(
    makeActive({
      evening: { mood: 1, stress: 5, screenMin: 0.4, napMin: 1440, energyDay: 5, caffeine: 2, alcohol: 2 },
    }),
  );
  assert.deepEqual(res.evening, {
    mood: 1,
    stress: 5,
    screenMin: 0,
    napMin: 1440,
    energyDay: 5,
    caffeine: 2,
    alcohol: 2,
  });

  const bad = sanitizeActive(
    makeActive({
      evening: { mood: 6, stress: 0, screenMin: -1, napMin: 1441, energyDay: 6, caffeine: 3, alcohol: -1 },
    }),
  );
  assert.deepEqual(bad.evening, {
    mood: null,
    stress: null,
    screenMin: null,
    napMin: null,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });

  assert.equal(sanitizeActive(makeActive({ evening: { energyDay: 1.5 } })).evening.energyDay, null);
  assert.equal(sanitizeActive(makeActive({ evening: { energyDay: '3' } })).evening.energyDay, null);
});

// ---------- sanitizeFocus ----------

test('sanitizeFocus: все пять ключей принимаются', () => {
  for (const key of ['screen_off', 'wake_anchor', 'caffeine_cut', 'wind_down', 'nap_limit']) {
    const raw = {
      key,
      startDate: '2024-05-01',
      endDate: '2024-05-07',
      startedAt: '2024-05-01T10:00:00.000Z',
      extra: 'drop',
    };
    assert.deepEqual(sanitizeFocus(raw), {
      key,
      startDate: '2024-05-01',
      endDate: '2024-05-07',
      startedAt: '2024-05-01T10:00:00.000Z',
    });
  }
});

test('sanitizeFocus: невалидные значения дают null', () => {
  const base = {
    key: 'wind_down',
    startDate: '2024-05-01',
    endDate: '2024-05-07',
    startedAt: '2024-05-01T10:00:00.000Z',
  };
  for (const raw of [null, undefined, [], 'wind_down', 5, true]) {
    assert.equal(sanitizeFocus(raw), null);
  }
  assert.equal(sanitizeFocus({ ...base, key: 'unknown' }), null);
  assert.equal(sanitizeFocus({ ...base, key: 'WIND_DOWN' }), null);
  assert.equal(sanitizeFocus({ ...base, key: undefined }), null);
  assert.equal(sanitizeFocus({ ...base, startDate: '2024-13-01' }), null);
  assert.equal(sanitizeFocus({ ...base, endDate: 'not-date' }), null);
  assert.equal(sanitizeFocus({ ...base, startDate: undefined }), null);
  assert.equal(sanitizeFocus({ ...base, startedAt: 'not-iso' }), null);
  assert.equal(sanitizeFocus({ ...base, startedAt: 123 }), null);
  assert.equal(sanitizeFocus({ ...base, startedAt: undefined }), null);
});

// ---------- sanitizeState ----------

test('sanitizeState: не-plain вход даёт дефолтное состояние и rejected=0', () => {
  for (const raw of [null, undefined, 'str', 42, [], true]) {
    const res = sanitizeState(raw);
    assert.deepEqual(res, { state: defaultState(), rejected: 0 });
  }
});

test('sanitizeState: пустой объект даёт дефолты, version=1, loadRejected=0', () => {
  const { state, rejected } = sanitizeState({});
  assert.equal(rejected, 0);
  assert.deepEqual(state, defaultState());
});

test('sanitizeState: nights — отброшенные считаются, дубликаты схлопываются, сортировка по date', () => {
  const n1 = makeNight({
    id: 'old',
    date: '2024-05-03',
    updatedAt: '2024-05-03T07:00:00.000Z',
  });
  const n2 = makeNight({
    id: 'new',
    date: '2024-05-03',
    updatedAt: '2024-05-03T08:00:00.000Z',
  });
  const earlier = makeNight({
    id: 'earlier',
    date: '2024-05-03',
    updatedAt: '2024-05-03T06:00:00.000Z',
  });
  const tieFirst = makeNight({
    id: 'tie-first',
    date: '2024-05-04',
    updatedAt: '2024-05-04T08:00:00.000Z',
  });
  const tieLast = makeNight({
    id: 'tie-last',
    date: '2024-05-04',
    updatedAt: '2024-05-04T08:00:00.000Z',
  });
  const jan = makeNight({
    id: 'jan',
    date: '2024-01-10',
    updatedAt: '2024-01-10T08:00:00.000Z',
  });

  const raw = {
    nights: [n1, null, 'garbage', n2, earlier, tieFirst, tieLast, { date: '2024-05-05' }, jan],
  };
  const { state, rejected } = sanitizeState(raw);
  assert.equal(rejected, 3);
  assert.deepEqual(state.meta.loadRejected, 0);
  assert.deepEqual(
    state.nights.map((n) => n.id),
    ['jan', 'new', 'tie-last'],
  );
  assert.deepEqual(state.nights.map((n) => n.date), ['2024-01-10', '2024-05-03', '2024-05-04']);
  // исходный массив не мутирован
  assert.equal(raw.nights[0].id, 'old');
});

test('sanitizeState: ночи старого формата загружаются и мигрируют в канонический', () => {
  const oldNight = makeOldNight({ id: 'legacy', date: '2024-05-02' });
  const { state, rejected } = sanitizeState({ nights: [oldNight, { date: '2024-05-03' }] });
  assert.equal(rejected, 1);
  assert.equal(state.nights.length, 1);
  const n = state.nights[0];
  assert.deepEqual(n.evening, {
    mood: 3,
    stress: 2,
    screenMin: 45,
    napMin: 0,
    energyDay: 3,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(n.morning, { recovery: 4, mood: 4, wasoMin: 20, phoneNight: null });
  assert.equal('quality' in n.morning, false);
  assert.equal('energy' in n.morning, false);
});

test('sanitizeState: не-массив nights превращается в пустой массив без rejected', () => {
  for (const nights of [null, undefined, 'x', 5, {}]) {
    const { state, rejected } = sanitizeState({ nights });
    assert.deepEqual(state.nights, []);
    assert.equal(rejected, 0);
  }
});

test('sanitizeState: active, focus и версия очищаются/сбрасываются', () => {
  const focus = {
    key: 'caffeine_cut',
    startDate: '2024-05-01',
    endDate: '2024-05-07',
    startedAt: '2024-05-01T10:00:00.000Z',
  };
  const { state } = sanitizeState({
    version: 99,
    active: makeActive(),
    focus,
    extraTopLevel: 'ignored',
  });
  assert.equal(state.version, 1);
  assert.deepEqual(state.active, makeActive());
  assert.deepEqual(state.focus, focus);
  assert.equal('extraTopLevel' in state, false);
  assert.deepEqual(Object.keys(state).sort(), ['active', 'focus', 'meta', 'nights', 'settings', 'version']);

  const broken = sanitizeState({
    active: { bedAt: 'bad', date: '2024-05-03' },
    focus: { key: 'nope' },
  });
  assert.equal(broken.state.active, null);
  assert.equal(broken.state.focus, null);
});

test('sanitizeState: meta.reminded чистится до true-значений', () => {
  const { state } = sanitizeState({
    meta: {
      reminded: {
        windDown: true,
        bedtime: 1,
        late: 'yes',
        morning: 0,
        noon: false,
        empty: '',
        nil: null,
      },
    },
  });
  assert.deepEqual(state.meta.reminded, { windDown: true, bedtime: true, late: true });
  assert.deepEqual(sanitizeState({ meta: { reminded: ['x'] } }).state.meta.reminded, {});
  assert.deepEqual(sanitizeState({ meta: { reminded: 'x' } }).state.meta.reminded, {});
});

test('sanitizeState: pendingReminder валидный сохраняется, битый обнуляется', () => {
  const valid = {
    id: 'bedtime-1',
    title: 'Пора спать',
    text: 'Закрой глаза',
    at: '2024-05-01T21:45:00.000Z',
    kind: 'bedtime',
  };
  assert.deepEqual(
    sanitizeState({ meta: { pendingReminder: { ...valid, extra: 'drop' } } }).state.meta.pendingReminder,
    valid,
  );

  for (const field of ['id', 'title', 'text', 'at', 'kind']) {
    const broken = { ...valid, [field]: field === 'at' ? 'not-a-date' : 42 };
    assert.equal(
      sanitizeState({ meta: { pendingReminder: broken } }).state.meta.pendingReminder,
      null,
      `поле ${field} должно ломать pendingReminder`,
    );
    const missing = { ...valid };
    delete missing[field];
    assert.equal(sanitizeState({ meta: { pendingReminder: missing } }).state.meta.pendingReminder, null);
  }
  assert.equal(sanitizeState({ meta: { pendingReminder: 'x' } }).state.meta.pendingReminder, null);
  assert.equal(sanitizeState({ meta: { pendingReminder: [] } }).state.meta.pendingReminder, null);
});

test('sanitizeState: lastBackupAt, lastBackupCount и loadRejected', () => {
  const good = sanitizeState({
    meta: {
      lastBackupAt: '2024-05-01T12:00:00.000Z',
      lastBackupCount: 7,
      loadRejected: 42,
    },
  }).state.meta;
  assert.equal(good.lastBackupAt, '2024-05-01T12:00:00.000Z');
  assert.equal(good.lastBackupCount, 7);
  assert.equal(good.loadRejected, 0);

  for (const count of [-1, 1.5, '3', NaN, Infinity, null, undefined]) {
    assert.equal(
      sanitizeState({ meta: { lastBackupCount: count } }).state.meta.lastBackupCount,
      0,
      `count=${String(count)}`,
    );
  }
  assert.equal(sanitizeState({ meta: { lastBackupCount: 0 } }).state.meta.lastBackupCount, 0);
  assert.equal(sanitizeState({ meta: { lastBackupAt: 'nope' } }).state.meta.lastBackupAt, null);
  assert.equal(sanitizeState({ meta: { lastBackupAt: 123 } }).state.meta.lastBackupAt, null);
});

test('sanitizeState: onboarding и remindersSnapshot', () => {
  const snapshot = {
    windDown: '22:30',
    bedtime: '23:15',
    late: '00:15',
    morning: '08:15',
  };
  const full = sanitizeState({
    meta: {
      onboarding: {
        remindersDone: true,
        remindersSnapshot: { ...snapshot, extra: 'drop' },
        focusDone: true,
        dismissed: true,
      },
    },
  }).state.meta.onboarding;
  assert.deepEqual(full, {
    remindersDone: true,
    remindersSnapshot: snapshot,
    focusDone: true,
    dismissed: true,
  });

  for (const field of ['windDown', 'bedtime', 'late', 'morning']) {
    const broken = sanitizeState({
      meta: { onboarding: { remindersDone: true, remindersSnapshot: { ...snapshot, [field]: '99:99' } } },
    }).state.meta.onboarding;
    assert.equal(broken.remindersSnapshot, null, `поле ${field} должно ломать snapshot`);
    assert.equal(broken.remindersDone, true);
  }
  assert.equal(
    sanitizeState({ meta: { onboarding: { remindersSnapshot: { windDown: '22:30' } } } }).state.meta.onboarding
      .remindersSnapshot,
    null,
  );

  const brokenTypes = sanitizeState({
    meta: {
      onboarding: {
        remindersDone: 'yes',
        remindersSnapshot: 'nope',
        focusDone: 1,
        dismissed: null,
      },
    },
  }).state.meta.onboarding;
  assert.deepEqual(brokenTypes, {
    remindersDone: false,
    remindersSnapshot: null,
    focusDone: false,
    dismissed: false,
  });

  assert.deepEqual(
    sanitizeState({ meta: { onboarding: 'bad' } }).state.meta.onboarding,
    defaultState().meta.onboarding,
  );
  assert.deepEqual(
    sanitizeState({ meta: 'bad' }).state.meta,
    defaultState().meta,
  );
});

test('sanitizeState: settings нормализуются внутри состояния', () => {
  const { state } = sanitizeState({
    settings: {
      targetWake: '99:99',
      sleepNeedMin: 'abc',
      latencyBufferMin: -20,
      stepwise: 'nope',
      reminders: { windDown: '88:88', morning: '07:00' },
      inAppReminders: 0,
    },
  });
  assert.deepEqual(state.settings, {
    targetWake: '09:00',
    sleepNeedMin: 480,
    latencyBufferMin: 0,
    stepwise: true,
    reminders: {
      enabled: true,
      auto: true,
      windDown: '23:45',
      bedtime: '00:45',
      late: '01:45',
      morning: '07:00',
    },
    inAppReminders: true,
  });
});

// ---------- loadState / saveState ----------

test('loadState: пустое хранилище, битый JSON и не-объект дают дефолтное состояние', () => {
  setStored(undefined);
  assert.deepEqual(loadState(), defaultState());

  for (const raw of ['{bad json', '', 'null', '[]', '[1,2]', '5', '"str"', 'true']) {
    setStored(raw);
    assert.deepEqual(loadState(), defaultState(), `raw=${raw}`);
  }
});

test('loadState: отсутствие localStorage или исключение getItem дают дефолт', () => {
  delete globalThis.localStorage;
  assert.deepEqual(loadState(), defaultState());

  installStorage({
    getItem() {
      throw new Error('boom');
    },
    setItem() {},
  });
  assert.deepEqual(loadState(), defaultState());

  installStorage({});
  assert.deepEqual(loadState(), defaultState());
});

test('loadState: частичные старые данные дополняются дефолтами', () => {
  setStored(JSON.stringify({ settings: { targetWake: '07:15' }, nights: [] }));
  const state = loadState();
  assert.equal(state.version, 1);
  assert.equal(state.settings.targetWake, '07:15');
  assert.equal(state.settings.sleepNeedMin, 480);
  assert.equal(state.settings.stepwise, true);
  assert.equal(state.settings.inAppReminders, true);
  assert.equal(state.settings.reminders.windDown, '23:45');
  assert.deepEqual(state.nights, []);
  assert.equal(state.active, null);
  assert.equal(state.focus, null);
  assert.deepEqual(state.meta, defaultState().meta);
});

test('loadState: битые ночи отбрасываются, loadRejected считается', () => {
  setStored(
    JSON.stringify({
      nights: [
        makeNight({ id: 'ok' }),
        null,
        { date: '2024-05-03' },
        makeNight({ id: 'bad-order', date: '2024-05-04', sleepAt: '2024-05-02T07:00:00.000Z' }),
        makeNight({ id: 'bad-date', date: '2024-13-40' }),
      ],
    }),
  );
  const state = loadState();
  assert.equal(state.nights.length, 1);
  assert.equal(state.nights[0].id, 'ok');
  assert.equal(state.meta.loadRejected, 4);
});

test('loadState: старое состояние с ночами и active старого формата мигрирует', () => {
  setStored(
    JSON.stringify({
      version: 1,
      nights: [
        makeOldNight({ id: 'old-1', date: '2024-05-01' }),
        makeOldNight({ id: 'old-2', date: '2024-05-02' }),
        { date: '2024-05-03' },
      ],
      active: {
        id: 'a-old',
        date: '2024-05-04',
        bedAt: '2024-05-03T23:30:00.000Z',
        evening: { mood: 2, stress: 3, screenMin: 30, napMin: 10 },
        events: [],
        focusKey: 'wind_down',
        focusFollowed: false,
      },
    }),
  );
  const state = loadState();
  assert.equal(state.meta.loadRejected, 1);
  assert.deepEqual(state.nights.map((n) => n.id), ['old-1', 'old-2']);
  assert.deepEqual(state.nights[0].evening, {
    mood: 3,
    stress: 2,
    screenMin: 45,
    napMin: 0,
    energyDay: 3,
    caffeine: null,
    alcohol: null,
  });
  assert.deepEqual(state.nights[0].morning, { recovery: 4, mood: 4, wasoMin: 20, phoneNight: null });
  assert.deepEqual(state.nights.map((n) => n.morning.recovery), [4, 4]);
  assert.deepEqual(state.active.evening, {
    mood: 2,
    stress: 3,
    screenMin: 30,
    napMin: 10,
    energyDay: null,
    caffeine: null,
    alcohol: null,
  });
  assert.equal('quality' in state.nights[0].morning, false);
});

test('loadState: дубликаты по date схлопываются и сортируются', () => {
  setStored(
    JSON.stringify({
      nights: [
        makeNight({ id: 'b-new', date: '2024-05-02', updatedAt: '2024-05-02T09:00:00.000Z' }),
        makeNight({ id: 'a', date: '2024-05-01', updatedAt: '2024-05-01T09:00:00.000Z' }),
        makeNight({ id: 'b-old', date: '2024-05-02', updatedAt: '2024-05-02T07:00:00.000Z' }),
      ],
    }),
  );
  const state = loadState();
  assert.deepEqual(state.nights.map((n) => n.id), ['a', 'b-new']);
  assert.equal(state.meta.loadRejected, 0);
});

test('loadState: битые active/focus/pendingReminder/onboarding/reminded чистятся', () => {
  setStored(
    JSON.stringify({
      version: 5,
      settings: {
        targetWake: '99:99',
        sleepNeedMin: 'abc',
        latencyBufferMin: -50,
        stepwise: 'yes',
        inAppReminders: 0,
        reminders: {
          enabled: 'x',
          auto: 0,
          windDown: '25:00',
          bedtime: '22:15',
          late: 123,
          morning: '9:10',
        },
      },
      active: { id: 'a1', bedAt: 'not-a-date', date: '2024-05-03' },
      focus: {
        key: 'unknown',
        startDate: '2024-05-01',
        endDate: '2024-05-07',
        startedAt: '2024-05-01T10:00:00.000Z',
      },
      meta: {
        reminded: { windDown: true, bedtime: 1, late: 0, morning: false, custom: 'yes' },
        pendingReminder: {
          id: 'p1',
          title: 't',
          text: 'x',
          at: 'not-a-date',
          kind: 'bedtime',
        },
        lastBackupAt: 'nope',
        lastBackupCount: -3,
        onboarding: {
          remindersDone: 'yes',
          remindersSnapshot: {
            windDown: '23:00',
            bedtime: '00:00',
            late: '01:00',
            morning: 'bad',
          },
          focusDone: 1,
          dismissed: 0,
        },
        loadRejected: 9,
      },
    }),
  );
  const state = loadState();
  assert.equal(state.version, 1);
  assert.deepEqual(state.settings, {
    targetWake: '09:00',
    sleepNeedMin: 480,
    latencyBufferMin: 0,
    stepwise: true,
    reminders: {
      enabled: true,
      auto: true,
      windDown: '23:45',
      bedtime: '22:15',
      late: '01:45',
      morning: '09:10',
    },
    inAppReminders: true,
  });
  assert.equal(state.active, null);
  assert.equal(state.focus, null);
  assert.deepEqual(state.meta.reminded, { windDown: true, bedtime: true, custom: true });
  assert.equal(state.meta.pendingReminder, null);
  assert.equal(state.meta.lastBackupAt, null);
  assert.equal(state.meta.lastBackupCount, 0);
  assert.deepEqual(state.meta.onboarding, defaultState().meta.onboarding);
  assert.equal(state.meta.loadRejected, 0);
});

test('loadState: огромные значения настроек обрезаются по границам', () => {
  setStored(
    JSON.stringify({
      settings: {
        targetWake: '07:05',
        sleepNeedMin: 999999,
        latencyBufferMin: 999999,
        stepwise: false,
        reminders: { enabled: false, auto: false, windDown: '21:00', bedtime: '22:00', late: '23:00', morning: '07:10' },
        inAppReminders: false,
      },
    }),
  );
  const s = loadState().settings;
  assert.equal(s.targetWake, '07:05');
  assert.equal(s.sleepNeedMin, 720);
  assert.equal(s.latencyBufferMin, 120);
  assert.equal(s.stepwise, false);
  assert.equal(s.inAppReminders, false);
  assert.equal(s.reminders.windDown, '21:00');
  assert.equal(s.reminders.bedtime, '22:00');
  assert.equal(s.reminders.late, '23:00');
  assert.equal(s.reminders.morning, '07:10');

  setStored(JSON.stringify({ settings: { sleepNeedMin: -999, latencyBufferMin: -999 } }));
  const s2 = loadState().settings;
  assert.equal(s2.sleepNeedMin, 240);
  assert.equal(s2.latencyBufferMin, 0);
});

test('saveState и loadState: round-trip валидного состояния', () => {
  const state = defaultState();
  state.settings.targetWake = '08:15';
  state.settings.stepwise = false;
  state.nights.push(makeNight({ id: 'n1', date: '2024-05-02' }));
  state.active = makeActive();
  state.focus = {
    key: 'screen_off',
    startDate: '2024-05-01',
    endDate: '2024-05-07',
    startedAt: '2024-05-01T10:00:00.000Z',
  };
  state.meta.reminded = { windDown: true, bedtime: true };
  state.meta.pendingReminder = {
    id: 'r1',
    title: 'Заголовок',
    text: 'Текст',
    at: '2024-05-02T20:45:00.000Z',
    kind: 'windDown',
  };
  state.meta.lastBackupAt = '2024-05-02T12:00:00.000Z';
  state.meta.lastBackupCount = 2;
  state.meta.onboarding = {
    remindersDone: true,
    remindersSnapshot: { windDown: '23:45', bedtime: '00:45', late: '01:45', morning: '09:10' },
    focusDone: false,
    dismissed: true,
  };
  state.meta.loadRejected = 3; // saveState сохраняет как есть, loadState сбрасывает

  assert.equal(saveState(state), true);
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY)), state);

  const loaded = loadState();
  const expected = { ...state, meta: { ...state.meta, loadRejected: 0 } };
  assert.deepEqual(loaded, expected);
  assert.equal(loaded.meta.loadRejected, 0);
});

test('saveState: возвращает false при ошибке записи или отсутствии localStorage', () => {
  installStorage({
    getItem() {
      return null;
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  });
  assert.equal(saveState(defaultState()), false);

  delete globalThis.localStorage;
  assert.equal(saveState(defaultState()), false);

  installStorage({});
  assert.equal(saveState(defaultState()), false);
});

test('saveState: сохраняет именно под STORAGE_KEY', () => {
  const storage = makeStorage();
  installStorage(storage);
  const state = defaultState();
  assert.equal(saveState(state), true);
  assert.deepEqual([...storage.map.keys()], [STORAGE_KEY]);
});

// ---------- uid ----------

test('uid: уникальные строки из допустимого алфавита', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i += 1) {
    const id = uid();
    assert.equal(typeof id, 'string');
    assert.match(id, /^[a-zA-Z0-9_-]{1,40}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 300);
});
