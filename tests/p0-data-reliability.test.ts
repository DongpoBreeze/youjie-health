import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import ts from 'typescript';
import * as backup from '../src/backup';
import { refreshSummaries, summaryMarkdown, trainingAdvice } from '../src/domain';
import * as localStore from '../src/local-store';
import { createMealAnalysisDraft } from '../src/meal-analysis-draft';
import { applyBackgroundMealAnalysis, buildBackgroundMealPlaceholderName } from '../src/meal-background';
import * as mealPhotos from '../src/meal-photos';
import { emptyData, type MealRecord, type TrainingRecord } from '../src/types';
import { mealFormHarness } from './helpers/meal-form-harness';

const storageCode = ts.transpileModule(readFileSync('src/storage.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const { DATA_KEY } = localStore;
const at = '2026-10-20T12:00:00.000Z';
const timezone = 'Asia/Shanghai';

function stored(raw?: string, legacyRaw?: string, { web = true } = {}) {
  const values = new Map<string, string>();
  if (raw !== undefined) values.set(DATA_KEY, raw);
  const store: localStore.SnapshotStore = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
  if (web) store.compareAndSetItem = async (key, expected, value) => {
    assert.equal(values.get(key) ?? null, expected);
    values.set(key, value);
  };
  const downloads: Array<{ bytes: Uint8Array; name: string }> = [];
  let failMediaCleanup = false;
  const dependencies: Record<string, unknown> = {
    '@react-native-async-storage/async-storage': { getItem: async () => legacyRaw ?? null, getAllKeys: async () => [], multiRemove: async () => {} },
    'expo-document-picker': {}, 'expo-file-system/legacy': {}, 'expo-sharing': {},
    'expo-crypto': { CryptoDigestAlgorithm: { SHA256: 'sha256' }, digest: async (algorithm: string, bytes: Uint8Array) => createHash(algorithm).update(bytes).digest() },
    'react-native': { Platform: { OS: web ? 'web' : 'android' } }, './backup': backup, './local-store': localStore, './meal-photos': mealPhotos,
    './storage-native': { nativeSnapshotStore: store },
    './storage-web': {
      webSnapshotStore: store,
      webMediaKeys: async () => { if (failMediaCleanup) throw new Error('media unavailable'); return []; },
      clearWebMedia: async () => {}, clearWebDownloads: () => {},
      downloadWebFile: (bytes: Uint8Array, name: string) => { downloads.push({ bytes, name }); },
    },
  };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', storageCode)((id: string) => {
    if (!(id in dependencies)) throw new Error(`Unexpected storage dependency: ${id}`);
    return dependencies[id];
  }, module, module.exports);
  return {
    storage: module.exports as typeof import('../src/storage'),
    raw: () => values.get(DATA_KEY)!,
    failMediaCleanup: () => { failMediaCleanup = true; },
    downloads,
  };
}

function meal(id: string, occurredAt = at): MealRecord {
  return { id, type: 'meal', createdAt: occurredAt, occurredAt, timezone,
    mealType: '午餐', foodName: '番茄炒蛋', portion: '', note: '', source: 'manual', estimateStatus: 'unknown' };
}

function backgroundMeal(id: string) {
  const initial: MealRecord = {
    ...meal(id), revision: 1, foodName: buildBackgroundMealPlaceholderName('午餐'),
    foodNameSource: 'analysis', source: 'photo', beforeImageUris: ['file:///lunch.jpg'],
  };
  const analysis = {
    status: 'estimated' as const, foodName: '清蒸鸡肉和米饭', calories: { min: 648, max: 722 },
    protein: { min: 32, max: 36 }, carbs: { min: 82, max: 90 }, fat: { min: 20, max: 24 },
    assumptions: [], advice: '',
  };
  const { updated } = applyBackgroundMealAnalysis(initial, { model: 'fixture/meal-vision', createdAt: at, analysis }, {}, 1);
  return { initial, updated, analysis };
}

test('a pristine new meal does not autosave or write a draft when closed', async () => {
  const form = mealFormHarness({ draftKey: 'meal-new-untouched' });
  try {
    await form.flush();
    await delay(450);
    assert.equal(form.writes.length, 0);
    await form.act(() => form.sheet().onClose());
    assert.equal(form.closed(), true);
    assert.equal(form.writes.length, 0);
  } finally { form.unmount(); }
});

test('opening and closing 105 saved records creates no drafts', async () => {
  const data = { ...emptyData(), meals: Array.from({ length: 105 }, (_, index) => meal(`saved-${index}`)) };
  const { storage, raw } = stored();
  await storage.saveData(data);
  const initial = raw();
  for (const record of data.meals) {
    const key = `meal-${record.id}`;
    const form = mealFormHarness({ initial: record, load: () => storage.loadDraft(key) });
    try {
      await form.flush();
      await form.act(() => form.sheet().onClose());
      assert.equal(form.closed(), true, key);
      for (const draft of form.writes) await storage.saveDraft(key, draft);
    } finally { form.unmount(); }
  }
  assert.equal(raw(), initial);
  assert.equal((await storage.loadData()).meals.length, 105);
});

test('viewing a saved meal does not create a draft that can mask a newer background result', async () => {
  const initial = { ...meal('background'), foodName: '午餐（AI 识别中…）', revision: 1 };
  const drafts = new Map<string, unknown>();
  const form = mealFormHarness({ initial, drafts });
  const updated = { ...initial, foodName: 'AI 识别完成的午餐', foodNameSource: 'analysis' as const, nutritionRevision: 1 };
  const reopen = () => mealFormHarness({ initial: updated, drafts });
  try {
    await form.flush();
    await delay(450);
    await form.act(() => form.sheet().onClose());
    assert.equal(form.closed(), true);
    assert.equal(form.writes.length, 0);
    assert.equal(drafts.size, 0);
    const refreshed = reopen();
    try {
      await refreshed.flush();
      assert.equal(refreshed.field('食物名称').value, updated.foodName);
    } finally { refreshed.unmount(); }

    const key = `meal-${initial.id}`;
    drafts.set(key, { note: '我的备注' });
    const withPartialDraft = reopen();
    try {
      await withPartialDraft.flush();
      assert.equal(withPartialDraft.field('食物名称').value, updated.foodName);
      await withPartialDraft.act(() => withPartialDraft.sheet().onClose());
      assert.equal(withPartialDraft.closed(), true);
      assert.deepEqual(drafts.get(key), { note: '我的备注' });
    } finally { withPartialDraft.unmount(); }
  } finally { form.unmount(); }
});

test('a note-only draft survives reopening and saving without overwriting completed background nutrition', async () => {
  const { initial, updated, analysis } = backgroundMeal('background-closed');
  const drafts = new Map<string, unknown>();
  const note = '米饭只吃了一半';
  const form = mealFormHarness({ initial, drafts });
  try {
    await form.flush();
    await form.act(() => form.field('备注（可选）').onChangeText(note));
    await form.act(() => form.sheet().onClose());
    assert.equal(form.closed(), true);
    assert.deepEqual(drafts.get(`meal-${initial.id}`), { note });
  } finally { form.unmount(); }

  const reopened = mealFormHarness({ initial: updated, drafts });
  try {
    await reopened.flush();
    assert.equal(reopened.field('备注（可选）').value, note);
    assert.equal(reopened.field('食物名称').value, updated.foodName);
    assert.equal(reopened.field('热量 kcal').value, '648～722');
    await reopened.act(() => reopened.sheet().onSave());
    assert.equal(reopened.saved.length, 1);
    assert.equal(reopened.saved[0].meal.note, note);
    assert.equal(reopened.saved[0].meal.foodName, updated.foodName);
    assert.deepEqual(reopened.saved[0].analysis?.analysis, analysis);
  } finally { reopened.unmount(); }
});

test('an open meal form refreshes untouched nutrition and title when background analysis completes', async () => {
  const { initial, updated } = backgroundMeal('background-open');
  const draftKey = `meal-${initial.id}`;
  const previousDraft = { portion: '一碗', imageUri: 'file:///draft-lunch.jpg' };
  const drafts = new Map<string, unknown>([[draftKey, previousDraft]]);
  const options = { initial, drafts };
  const form = mealFormHarness(options);
  const note = '少油';
  try {
    await form.flush();
    await form.act(() => form.field('备注（可选）').onChangeText(note));
    assert.equal(form.field('食物名称').value, initial.foodName);
    assert.equal(form.field('热量 kcal').value, '');

    options.initial = updated;
    // The harness reads updated props on the next render. Keep the current input unchanged.
    await form.act(() => form.field('备注（可选）').onChangeText(note));
    assert.equal(form.field('备注（可选）').value, note);
    assert.equal(form.field('食物名称').value, updated.foodName);
    assert.equal(form.field('热量 kcal').value, '648～722');
    assert.equal(form.field('蛋白质 g').value, '32～36');
    assert.equal(form.field('碳水 g').value, '82～90');
    assert.equal(form.field('脂肪 g').value, '20～24');
    await form.act(() => form.sheet().onClose());
    assert.equal(form.closed(), true);
    assert.deepEqual(drafts.get(draftKey), { ...previousDraft, note });
  } finally { form.unmount(); }
});

test('unreadable, malformed or stale drafts allow closing and preserve the original draft', async () => {
  const initial = { ...meal('updated-on-another-tab'), revision: 2 };
  const key = `meal-${initial.id}`;
  const cases = [
    { value: { note: 'keep unreadable draft' }, error: /read failed/, readFailure: true },
    { value: { foodName: 27 }, error: /餐食草稿校验失败/ },
    { value: { analysisDraft: createMealAnalysisDraft({ ...initial, revision: 1 }) }, error: /餐食记录版本已变更/ },
  ];
  for (const { value, error, readFailure } of cases) {
    const drafts = new Map<string, unknown>([[key, value]]);
    const form = mealFormHarness({ initial, drafts, ...(readFailure ? { load: async () => { throw new Error('read failed'); } } : {}) });
    try {
      await form.flush();
      assert.match(form.get('DraftStatus').error, error);
      await form.act(() => form.sheet().onClose());
      assert.equal(form.closed(), true);
      assert.equal(form.writes.length, 0);
      assert.strictEqual(drafts.get(key), value);
    } finally { form.unmount(); }
  }
});

test('105 abandoned edited forms retain the eight latest writes and allow normal record saves', async () => {
  const { storage, raw } = stored();
  const draftKey = (index: number) => `${index % 2 === 0 ? 'meal' : 'training'}-new-${index}`;
  await storage.saveDraft('meal-existing-record', { note: 'keep edited record' });
  for (let index = 0; index < 105; index++) {
    await storage.saveDraft(draftKey(index), { note: `editable draft ${index}` });
    assert.ok(Object.keys(JSON.parse(raw()).drafts).length <= 9);
  }
  await storage.saveDraft(draftKey(97), { note: 'rewritten' });
  await storage.saveDraft(draftKey(105), { note: 'one more draft' });
  assert.deepEqual(Object.keys(JSON.parse(raw()).drafts), ['meal-existing-record', ...[99, 100, 101, 102, 103, 104, 97, 105].map(draftKey)]);
  assert.equal(await storage.loadDraft(draftKey(98)), null);
  assert.deepEqual(await storage.loadDraft(draftKey(97)), { note: 'rewritten' });
  await storage.saveData((current) => ({ ...current, meals: [meal('saved-after-drafts')] }));
  assert.equal((await storage.loadData()).meals[0].id, 'saved-after-drafts');
  assert.deepEqual(await storage.loadDraft('meal-existing-record'), { note: 'keep edited record' });
});

test('legacy and newly written drafts retain independent limits of 60 saved-record drafts and eight new drafts', async () => {
  const regular = Array.from({ length: 105 }, (_, index) => [`meal-existing-${index}`, { note: 'edit' }] as const);
  const transient = Array.from({ length: 12 }, (_, index) => [`meal-new-${index}`, { note: 'unfinished' }] as const);
  const data = emptyData();
  const { storage, raw } = stored(JSON.stringify({ storageVersion: 1, data, drafts: Object.fromEntries([...regular, ...transient]) }));
  assert.deepEqual(await storage.loadData(), data);
  assert.equal(await storage.loadDraft('meal-new-3'), null);
  assert.equal(await storage.loadDraft('meal-existing-44'), null);
  await storage.saveData(data);
  assert.deepEqual(Object.keys(backup.validateFormDrafts(JSON.parse(raw()).drafts)), [...regular.slice(-60), ...transient.slice(-8)].map(([key]) => key));
  await storage.saveDraft('meal-existing-45', { note: 'recent rewrite' });
  await storage.saveDraft('meal-existing-105', { note: 'new saved-record draft' });
  assert.equal(await storage.loadDraft('meal-existing-46'), null);
  assert.deepEqual(await storage.loadDraft('meal-existing-45'), { note: 'recent rewrite' });
  assert.deepEqual(await storage.loadDraft('meal-new-4'), { note: 'unfinished' });
  assert.equal(Object.keys(backup.validateFormDrafts(JSON.parse(raw()).drafts)).length, 68);
});

test('daily summary refresh for 90 days of meals and sleep takes less than 1500 ms', () => {
  const data = emptyData();
  const lastDay = new Date(at);
  for (let index = 0; index < 90; index++) {
    const day = new Date(lastDay.getTime() - index * 86_400_000);
    const date = day.toISOString().slice(0, 10);
    for (const [hour, mealType] of [['00', '早餐'], ['04', '午餐'], ['10', '晚餐']] as const) {
      data.meals.push({ ...meal(`meal-${date}-${hour}`, `${date}T${hour}:00:00.000Z`), mealType });
    }
    const wokeAt = `${date}T00:00:00.000Z`;
    const fellAsleepAt = new Date(Date.parse(wokeAt) - 8 * 3_600_000).toISOString();
    data.sleeps.push({ id: `sleep-${date}`, type: 'sleep', createdAt: wokeAt, occurredAt: wokeAt,
      wokeAt, fellAsleepAt, awakeMinutes: null, note: '', timezone });
  }
  const start = performance.now();
  const summaries = refreshSummaries(data, new Date(2026, 9, 20, 12)).summaries;
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 1500, `summary refresh took ${elapsed.toFixed(1)} ms`);
  assert.equal(summaries.length, 90);
  assert.match(summaries[0].markdown, /3 餐/);
  assert.match(summaries[0].markdown, /估算睡眠 8\.0 小时/);
});

test('native snapshot size warns from exactly eight million UTF-8 bytes', async () => {
  const { storage, raw } = stored(undefined, undefined, { web: false });
  assert.equal(storage.SNAPSHOT_SIZE_WARNING_BYTES, 8_000_000);
  const entry = meal('large-meal');
  const data = { ...emptyData(), meals: [entry] };
  const fixedBytes = Buffer.byteLength(JSON.stringify({ storageVersion: 1, data, drafts: {} }));
  const budget = storage.SNAPSHOT_SIZE_WARNING_BYTES - fixedBytes;
  const multibyte = '餐'.repeat(Math.floor((budget - 1) / 3));
  entry.note = multibyte + 'x'.repeat((budget - 1) % 3);
  await storage.saveData(data);
  assert.equal(Buffer.byteLength(raw()), storage.SNAPSHOT_SIZE_WARNING_BYTES - 1);
  assert.equal(storage.consumeStorageWarning(), undefined);

  entry.note += 'x';
  await storage.saveData(data);
  assert.equal(Buffer.byteLength(raw()), storage.SNAPSHOT_SIZE_WARNING_BYTES);
  assert.match(storage.consumeStorageWarning() ?? '', /设置页导出完整 ZIP 备份/);
  assert.equal(storage.consumeStorageWarning(), undefined);
});

test('Web allows an inline 1.2 MB photo and warns once per launch from the 20 MB fallback', async () => {
  const { storage, raw, failMediaCleanup } = stored();
  assert.equal(localStore.WEB_SNAPSHOT_SIZE_WARNING_BYTES, 20_000_000);
  const bytes = Buffer.alloc(1_200_000);
  const imageUri = `data:image/png;base64,${bytes.toString('base64')}`;
  const entry = { ...meal('inline-photo'), imageUri, beforeImageUris: [imageUri], source: 'photo' as const };
  const data = { ...emptyData(), meals: [entry] };
  await storage.saveData(data);
  const fixedBytes = Buffer.byteLength(raw());
  assert.ok(fixedBytes > 1_500_000 && fixedBytes < localStore.WEB_SNAPSHOT_SIZE_WARNING_BYTES);
  assert.equal(storage.consumeStorageWarning(), undefined);

  entry.note = 'x'.repeat(localStore.WEB_SNAPSHOT_SIZE_WARNING_BYTES - fixedBytes);
  failMediaCleanup();
  await storage.saveData(data);
  assert.equal(Buffer.byteLength(raw()), localStore.WEB_SNAPSHOT_SIZE_WARNING_BYTES);
  const largeWarning = storage.consumeStorageWarning() ?? '';
  assert.match(largeWarning, /媒体清理未完成/);
  assert.match(largeWarning, /设置页导出完整 ZIP 备份/);

  await storage.saveData(data);
  const cleanupWarning = '媒体清理未完成，已保存的数据不受影响。稍后将重试。';
  assert.equal(storage.consumeStorageWarning(), cleanupWarning);
  await storage.clearData();
  await storage.saveData(data);
  assert.equal(storage.consumeStorageWarning(), cleanupWarning);

  const nextLaunch = stored(raw()).storage;
  await nextLaunch.saveData(data);
  assert.match(nextLaunch.consumeStorageWarning() ?? '', /设置页导出完整 ZIP 备份/);
});

test('cardio with missing duration remains unknown in its summary and advice', () => {
  const cardio: TrainingRecord = { id: 'cardio', type: 'training', mode: 'cardio', createdAt: at, occurredAt: at,
    timezone, exercise: '散步', sets: [], note: '', pain: 'unknown', controlled: 'unknown', rir: 'unknown' };
  const summary = summaryMarkdown({ ...emptyData(), trainings: [cardio] }, '2026-10-20');
  const advice = trainingAdvice(cardio, [cardio]);
  assert.match(summary, /散步：时长未填写/);
  assert.match(advice, /时长未填写/);
  assert.doesNotMatch(summary, /undefined 分钟|已完成 0 分钟/);
  assert.doesNotMatch(advice, /undefined 分钟|已完成 0 分钟/);
});

test('raw recovery reads and exports corrupt snapshots verbatim, including legacy Web storage', async () => {
  const broken = '{"内容":"原始体重😀",\n';
  for (const fixture of [stored(broken), stored(undefined, broken)]) {
    const { storage, downloads } = fixture;
    await assert.rejects(storage.loadData(), (error: unknown) => error instanceof backup.BackupError && error.code === 'invalid-data');
    assert.deepEqual(await storage.readRawSnapshotForRecovery(), { raw: broken, byteLength: Buffer.byteLength(broken), key: DATA_KEY });
    await storage.exportRawRecoverySnapshot(broken);
    assert.equal(downloads.length, 1);
    assert.equal(Buffer.from(downloads[0].bytes).toString('utf8'), broken);
    assert.match(downloads[0].name, /^health-compass-raw-recovery-.*\.json$/);
  }
});
