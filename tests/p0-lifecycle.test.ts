import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { calculateMealNutrition } from '../shared/nutrition.mjs';
import * as domain from '../src/domain';
import * as mealBackground from '../src/meal-background';
import { emptyData, type AppData, type MealRecord } from '../src/types';
import type { BackgroundMealJob } from '../src/ui/app-types';
import type { ToastProps } from '../src/ui/toast';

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

const backgroundCode = compile('src/ui/useBackgroundMeals.ts');
const format = {
  confirmAction: (_title: string, _detail: string, _label: string, confirm: () => void) => confirm(),
  errorText: (e: unknown) => e instanceof Error ? e.message : String(e),
};
const anchor = new Date(2026, 11, 30, 12);
const provenance = { model: 'fixture/meal-vision', createdAt: anchor.toISOString() };
const recognizedMeal: mealBackground.BackgroundMealAnalysisInput = {
  ...provenance,
  analysis: calculateMealNutrition({
    foodName: '熟米饭',
    components: [{
      label: '熟米饭', foodId: null, cookingMethod: '蒸煮', category: 'staple', uncertainty: [],
      nutritionEstimate: {
        basisGrams: 100, method: 'typical_recipe', recipeBasis: '常见熟制配方参考。', assumptions: [], confidence: 0.9,
        per100g: {
          calories: { min: 115, max: 130 }, protein: { min: 2, max: 3 },
          carbs: { min: 25, max: 29 }, fat: { min: 0, max: 1 },
        },
      },
    }],
    unresolved: [], assumptions: [], advice: '按实际食用量调整。',
  }, undefined, { mode: 'ai-per100g-v3', provenance }),
};

function placeholder(id: string): MealRecord {
  const stamp = anchor.toISOString();
  return {
    id, type: 'meal', createdAt: stamp, occurredAt: stamp, mealType: '午餐',
    foodName: mealBackground.buildBackgroundMealPlaceholderName('午餐'), foodNameSource: 'analysis',
    portion: '', note: '', beforeImageUris: ['file:///meal.jpg'], source: 'photo', estimateStatus: 'unknown',
  };
}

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
  const session = lifecycle({ ...emptyData(), profile: { ageYears: 30 } });
  const hook = session.background();
  session.dataRef.current = { ...session.dataRef.current, meals: [meal] };
  const analyzing = hook.startBackgroundMealAnalysis(meal);
  session.requests[0].result.resolve(recognizedMeal);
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
  session.requests[0].result.resolve(recognizedMeal);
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
  session.requests[1].result.resolve(recognizedMeal);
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
    session.requests[0].result.resolve(recognizedMeal);
    await analyzing;
    assert.deepEqual(session.dataRef.current.meals, [{ ...meal, foodName: '午餐（待识别）' }]);
    assert.deepEqual(session.jobs(), {});
  }
});
