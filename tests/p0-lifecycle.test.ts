import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { validateAppData } from '../src/backup';
import * as demoData from '../src/demo-data';
import * as domain from '../src/domain';
import * as mealBackground from '../src/meal-background';
import { upsertProfileWithWeight } from '../src/record-updates';
import { emptyData, type AppData, type DailySummary, type MealRecord } from '../src/types';
import type { BackgroundMealJob } from '../src/ui/app-types';
import type { ToastProps } from '../src/ui/toast';
import * as weightRecords from '../src/weight-records';

function compile(path: string) {
  return ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function load<T>(code: string, dependencies: Record<string, unknown>): T {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)((name: string) => {
    assert.ok(name in dependencies, `Unexpected module: ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports as T;
}

const demoCode = compile('src/ui/useDemoData.ts');
const backgroundCode = compile('src/ui/useBackgroundMeals.ts');
const format = {
  confirmAction: (_title: string, _detail: string, _label: string, confirm: () => void) => confirm(),
  errorText: (e: unknown) => e instanceof Error ? e.message : String(e),
};
const loadDemoModule = (react: unknown, hasDemoQueryFlag = () => false) => load<typeof import('../src/ui/useDemoData')>(demoCode, {
  react, 'react-native': { Platform: { OS: 'web' } }, '../demo-data': demoData, '../domain': domain,
  '../pwa-web': { hasDemoQueryFlag }, '../weight-records': weightRecords, './format': format,
});
const { stripDemoRecords } = loadDemoModule({});
const anchor = new Date(2026, 11, 30, 12);
const demo = demoData.buildDemoAppData(anchor);
const originalMeal = demo.meals[0];

function placeholder(id: string): MealRecord {
  const stamp = anchor.toISOString();
  return {
    id, type: 'meal', createdAt: stamp, occurredAt: stamp, mealType: '午餐',
    foodName: mealBackground.buildBackgroundMealPlaceholderName('午餐'), foodNameSource: 'analysis',
    portion: '', note: '', beforeImageUris: ['file:///meal.jpg'], source: 'photo', estimateStatus: 'unknown',
  };
}

test('clearing a sample-only snapshot removes the demo profile, all sample records and their old summaries', () => {
  const cleared = stripDemoRecords(demo);
  assert.deepEqual(cleared.profile, {});
  assert.deepEqual([cleared.meals, cleared.trainings, cleared.sleeps, cleared.weights, cleared.workoutTemplates], [[], [], [], [], []]);
  assert.deepEqual(cleared.summaries, []);
  assert.equal(demoData.hasOnlyEmptyData(cleared), true);
  assert.equal(stripDemoRecords(cleared), cleared);
  assert.doesNotThrow(() => validateAppData(domain.refreshSummaries(cleared, anchor)));
});

test('clearing samples with one real meal removes untouched demo profile fields', () => {
  const meal = { ...originalMeal, id: 'my-meal', foodName: '我记录的午餐' };
  const cleared = stripDemoRecords({ ...demo, meals: [...demo.meals, meal] });

  assert.deepEqual(cleared.meals, [meal]);
  assert.deepEqual(cleared.profile, {});
});

test('clearing samples syncs the profile to the latest real weight from yesterday', () => {
  const yesterday = new Date(anchor);
  yesterday.setDate(yesterday.getDate() - 1);
  const stamp = yesterday.toISOString();
  const weight = { ...demo.weights![0], id: 'my-weight', occurredAt: stamp, createdAt: stamp, weightKg: 86 };
  const cleared = stripDemoRecords({ ...demo, weights: [...demo.weights!, weight] });

  assert.deepEqual(cleared.weights, [weight]);
  assert.deepEqual(cleared.profile, { weightKg: 86 });
});

test('clearing samples preserves edited height and age without any real records', () => {
  const cleared = stripDemoRecords({ ...demo, profile: { ...demo.profile, heightCm: 182, ageYears: 32 } });

  assert.equal(demoData.hasDemoData(cleared), false);
  assert.deepEqual(cleared.profile, { heightCm: 182, ageYears: 32 });
});

test('clearing samples removes the recalculated calorie target together with its recommended source', () => {
  const saved = upsertProfileWithWeight(demo, { ...demo.profile, heightCm: 182, ageYears: 32 }, anchor.toISOString());
  assert.equal(saved.profile.calorieTarget, 1900);
  assert.equal(saved.profile.calorieTargetSource, 'recommended');

  const cleared = stripDemoRecords(saved);
  assert.deepEqual(cleared.profile, { heightCm: 182, ageYears: 32 });
});

function snapshotWithRealRecords() {
  const meal = { ...originalMeal, id: 'my-meal', foodName: '我记录的午餐' };
  const training = { ...demo.trainings[0], id: 'my-training' };
  const weight = { ...demo.weights![0], id: 'my-weight', weightKg: 71.5 };
  const sleep = { ...demo.sleeps[0], id: 'my-sleep' };
  const workout = { ...demo.workoutTemplates![0], id: 'my-workout', name: '我的训练模板' };
  const profile = { ...demo.profile, heightCm: 180, weightKg: weight.weightKg };
  const records = {
    meals: [meal], trainings: [training], weights: [weight], sleeps: [sleep], workoutTemplates: [workout],
  };
  const mixed: AppData = {
    ...demo, profile,
    meals: [...demo.meals, meal], trainings: [...demo.trainings, training], weights: [...demo.weights!, weight],
    sleeps: [...demo.sleeps, sleep], workoutTemplates: [...demo.workoutTemplates!, workout],
  };
  return { mixed, records };
}

test('clearing a mixed snapshot preserves real records and edited profile fields, prunes mixed summary references, and rebuilds local summaries', () => {
  const { mixed, records } = snapshotWithRealRecords();
  const date = domain.recordLocalDate(originalMeal);
  const local = mixed.summaries.find((summary) => summary.date === date)!;
  const realMeal = records.meals[0];
  const sampleOnly: DailySummary = { ...local, id: 'ai-demo', source: 'ai', sourceRecordIds: [originalMeal.id] };
  const realOnly: DailySummary = { ...local, id: 'ai-real', source: 'ai', sourceRecordIds: [realMeal.id] };
  const combined: DailySummary = {
    ...local, id: 'ai-mixed', source: 'ai', markdown: '用户保存的混合总结',
    sourceRecordIds: [originalMeal.id, realMeal.id], inputSnapshot: domain.summaryInputSnapshot(mixed, date),
  };
  mixed.summaries = [...mixed.summaries, sampleOnly, realOnly, combined];
  assert.doesNotThrow(() => validateAppData(mixed));

  const cleared = stripDemoRecords(mixed);
  for (const key of Object.keys(records) as (keyof typeof records)[]) assert.deepEqual(cleared[key], records[key]);
  assert.deepEqual(cleared.profile, { heightCm: 180, weightKg: 71.5 });
  assert.equal(demoData.hasDemoData(cleared), false);
  assert.ok(cleared.summaries.includes(realOnly));
  assert.ok(!cleared.summaries.includes(sampleOnly));
  assert.ok(cleared.summaries.includes(local));
  const retainedCombined = cleared.summaries.find((summary) => summary.id === combined.id)!;
  assert.equal(retainedCombined.markdown, combined.markdown);
  assert.equal(retainedCombined.status, 'stale');
  assert.deepEqual(retainedCombined.sourceRecordIds, [realMeal.id]);
  assert.deepEqual(retainedCombined.inputSnapshot?.recordVersions, combined.inputSnapshot?.recordVersions
    .filter((record) => !record.id.startsWith(demoData.DEMO_ID_PREFIX)));
  const refreshed = validateAppData(domain.refreshSummaries(cleared, anchor));
  assert.match(refreshed.summaries.find((summary) => summary.id === local.id)!.markdown, /我记录的午餐/);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function lifecycle(initial: AppData, ready = true, readFailure = false, aiConfigured = true) {
  const dataRef = { current: initial };
  const epoch = { current: 0 };
  const toasts: string[] = [];
  const toastOptions: (Pick<ToastProps, 'tone' | 'durationMs' | 'actionLabel' | 'onAction'> | undefined)[] = [];
  const openedMeals: string[] = [];
  const errors: string[] = [];
  const requests: { signal: AbortSignal; result: ReturnType<typeof deferred<mealBackground.BackgroundMealAnalysisInput>> }[] = [];
  let settingsVersion = 1;
  let queue: Promise<unknown> = Promise.resolve();
  let jobs: Record<string, BackgroundMealJob> = {};
  const react = {
    useState: (initialJobs: typeof jobs) => {
      jobs = initialJobs;
      return [jobs, (update: typeof jobs | ((current: typeof jobs) => typeof jobs)) => {
        jobs = typeof update === 'function' ? update(jobs) : update;
      }];
    },
    useRef: <T,>(current: T) => ({ current }),
    useCallback: (callback: unknown) => callback,
    useEffect: (effect: () => unknown) => { effect(); },
  };
  const options = {
    dataRef, ready, readFailure,
    showToast: (message: string, options?: (typeof toastOptions)[number]) => {
      toasts.push(message);
      toastOptions.push(options);
    },
    onError: (message: string) => { errors.push(message); },
    commit: (change: (current: AppData) => AppData, bump = true) => {
      const next = queue.then(() => {
        const updated = change(dataRef.current);
        dataRef.current = domain.refreshSummaries(bump ? { ...updated, sourceVersion: dataRef.current.sourceVersion + 1 } : updated, anchor);
        return dataRef.current;
      });
      queue = next;
      return next;
    },
  };
  const { useBackgroundMeals } = load<typeof import('../src/ui/useBackgroundMeals')>(backgroundCode, {
    react, '../domain': domain, '../meal-background': mealBackground, './format': format,
    './useAiSettings': { aiServiceHost: () => 'example.test' },
    '../ai': {
      isAiConfigured: () => aiConfigured,
      getAiSettingsVersion: () => settingsVersion,
      analyzeMeal: (_meal: MealRecord, _profile: AppData['profile'], signal: AbortSignal) => {
        const result = deferred<mealBackground.BackgroundMealAnalysisInput>();
        requests.push({ signal, result });
        return result.promise;
      },
    },
  });
  return {
    epoch, dataRef, requests, toasts, toastOptions, openedMeals, errors, jobs: () => jobs, flush: () => queue,
    changeSettings: () => { settingsVersion += 1; },
    pauseWrites: () => {
      const gate = deferred<void>();
      queue = queue.then(() => gate.promise);
      return gate.resolve;
    },
    background: (onOpenAiSettings?: () => void) => useBackgroundMeals({
      ...options, epoch, aiSettings: null, aiSettingsIssue: '', requestAiConsent: (_title, _detail, confirm) => confirm(),
      openMealForCompletion: (id) => { openedMeals.push(id); }, onOpenAiSettings,
    }),
    demo: (query = false) => loadDemoModule(react, () => query).useDemoData({
      ...options, data: dataRef.current, beforeLoad: () => undefined, beforeClear: () => undefined,
    }),
  };
}

test('startup restores persisted placeholders only after a successful read', async () => {
  const orphan = placeholder('orphan');
  for (const [ready, readFailure, expected] of [
    [false, false, orphan.foodName], [true, true, orphan.foodName], [true, false, '午餐（待识别）'],
  ] as const) {
    const session = lifecycle({ ...emptyData(), meals: [orphan] }, ready, readFailure);
    session.background();
    await session.flush();
    assert.equal(session.dataRef.current.meals[0].foodName, expected);
  }
});

test('starting and retrying background recognition without AI can open settings', async () => {
  const meal = placeholder('unconfigured');
  const session = lifecycle({ ...emptyData(), meals: [meal] }, true, false, false);
  let settingsOpened = 0;
  const onOpenAiSettings = () => { settingsOpened += 1; };
  const hook = session.background(onOpenAiSettings);
  await hook.startBackgroundMealAnalysis(meal);
  hook.retryBackgroundMeal(meal.id);

  assert.equal(session.requests.length, 0);
  assert.equal(session.toastOptions.length, 2);
  for (const options of session.toastOptions) {
    assert.deepEqual(options, { tone: 'info', durationMs: 4200, actionLabel: '去设置', onAction: onOpenAiSettings });
    options?.onAction?.();
  }
  assert.equal(settingsOpened, 2);
  assert.equal(session.dataRef.current.meals[0].foodName, '午餐（待识别）');

  session.background().retryBackgroundMeal(meal.id);
  assert.deepEqual(session.toastOptions.at(-1), { tone: 'info', durationMs: 4200 });
});

test('background estimates ask users to verify actual grams before counting toward their target', async () => {
  const meal = placeholder('verify-portion');
  const session = lifecycle({ ...emptyData(), profile: demo.profile });
  const hook = session.background();
  session.dataRef.current = { ...session.dataRef.current, meals: [meal] };
  const result = demo.meals.flatMap((entry) => entry.analyses ?? []).find((version) => version.model === 'demo/vision-sample')!;
  const recognition = { ...result, analysis: { ...result.analysis, components: result.analysis.components!.map((component) => ({
    ...component, category: /饭|面/.test(component.label) ? 'staple' : 'main_dish',
  })) } };
  const analyzing = hook.startBackgroundMealAnalysis(meal);
  session.requests[0].result.resolve(recognition);
  await analyzing;

  const saved = session.dataRef.current.meals[0];
  const calories = domain.mealCalories(saved);
  assert.ok(calories);
  assert.equal(session.toasts.at(-1), `「${saved.foodName}」已识别菜品并按常规份量预填（约 ${Math.round((calories.min + calories.max) / 2)} kcal），核对实际克数后计入达标判断`);
  assert.equal(session.toastOptions.at(-1)?.actionLabel, '去核对');
  session.toastOptions.at(-1)?.onAction?.();
  assert.deepEqual(session.openedMeals, [meal.id]);
});

test('cancel blocks an already queued AI result and abort-all preserves photos for the other meal', async () => {
  const first = placeholder('first');
  const second = placeholder('second');
  const session = lifecycle(emptyData());
  const hook = session.background();
  session.dataRef.current = { ...emptyData(), meals: [first, second] };
  const analyzingFirst = hook.startBackgroundMealAnalysis(first);
  const analyzingSecond = hook.startBackgroundMealAnalysis(second);
  const releaseWrites = session.pauseWrites();
  session.requests[0].result.resolve(originalMeal.analyses![0]);
  await Promise.resolve();
  hook.cancelBackgroundMeal(first.id);
  releaseWrites();
  await analyzingFirst;
  await session.flush();
  assert.equal(session.requests[0].signal.aborted, true);
  assert.deepEqual(session.dataRef.current.meals, [{ ...first, foodName: '午餐（待识别）' }, second]);
  assert.equal(session.jobs()[second.id].status, 'analyzing');

  hook.abortAllBackgroundMeals();
  await session.flush();
  assert.equal(session.requests[1].signal.aborted, true);
  assert.deepEqual(session.dataRef.current.meals[1], { ...second, foodName: '午餐（待识别）' });
  session.requests[1].result.resolve(originalMeal.analyses![0]);
  await analyzingSecond;
  assert.deepEqual(session.jobs(), {});
  assert.deepEqual(session.errors, []);
});

test('late responses after a data epoch or AI settings change restore the placeholder', async () => {
  for (const invalidation of ['epoch', 'settings']) {
    const meal = placeholder('interrupted');
    const session = lifecycle(emptyData());
    const hook = session.background();
    session.dataRef.current = { ...emptyData(), meals: [meal] };
    const analyzing = hook.startBackgroundMealAnalysis(meal);
    if (invalidation === 'epoch') session.epoch.current += 1;
    else session.changeSettings();
    session.requests[0].result.resolve(originalMeal.analyses![0]);
    await analyzing;
    assert.deepEqual(session.dataRef.current.meals, [{ ...meal, foodName: '午餐（待识别）' }]);
    assert.deepEqual(session.jobs(), {});
  }
});

test('the clear action counts retained records and the Web demo flag respects existing data', async () => {
  const { mixed } = snapshotWithRealRecords();
  const session = lifecycle(mixed);
  const hook = session.demo(true);
  assert.equal(hook.hasDemo, true);
  await session.flush();
  assert.equal(session.dataRef.current, mixed);
  hook.clearDemoData();
  await session.flush();
  assert.equal(session.toasts.at(-1), '已清空示例数据，保留了你的 5 条真实记录');

  const empty = lifecycle(emptyData());
  empty.demo(true);
  await empty.flush();
  assert.equal(demoData.hasDemoData(empty.dataRef.current), true);
});
