import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateMealNutrition as calculateShared } from '../shared/nutrition.mjs';
import { mealCalories, mealNutritionStatus } from '../src/domain';
import { createManualNutritionAnalysis } from '../src/meal-nutrition-fields';
import { applyBackgroundMealAnalysis, buildBackgroundMealPlaceholderName, isBackgroundPlaceholderName,
  revertBackgroundMealPlaceholderName, revertOrphanedBackgroundMealPlaceholders,
  BACKGROUND_MEAL_PENDING_SUFFIX, BACKGROUND_MEAL_PLACEHOLDER_SUFFIX } from '../src/meal-background';
import type { MealAnalysis, MealRecord, ModelNutritionEstimate, NutrientRanges, Profile } from '../src/types';
import { emptyData } from '../src/types';
import type { PhotoAnalysisResult } from '../src/ui/app-types';
import { mealFormHarness } from './helpers/meal-form-harness';

const createdAt = '2026-12-29T03:00:00.000Z';
const ranges: NutrientRanges = {
  calories: { min: 150, max: 180 }, protein: { min: 8, max: 12 }, carbs: { min: 22, max: 28 }, fat: { min: 3, max: 6 },
};
const nutritionEstimate: NonNullable<ModelNutritionEstimate> = {
  basisGrams: 100, method: 'typical_recipe', per100g: ranges, recipeBasis: '常见熟制配方参考。', assumptions: [], confidence: 0.8,
};
function analysis(options: { roles?: boolean } = {}): MealAnalysis {
  const components = ['熟米饭', '清蒸鸡肉'].map((label, index) => ({
    foodId: null, label, cookingMethod: index ? '蒸' : '煮',
    ...(options.roles === false ? { recommendedShare: index ? 0.35 : 0.65 }
      : { category: index ? 'main_dish' : 'staple' }),
    uncertainty: [], nutritionEstimate,
  }));
  return calculateShared({ foodName: '熟米饭、清蒸鸡肉', components, unresolved: [], assumptions: [], advice: '按实际食用量调整。' }, undefined, {
    mode: 'ai-per100g-v3', provenance: { model: 'fixture/meal-vision', createdAt },
  }) as MealAnalysis;
}
function rawResult(source = analysis()): PhotoAnalysisResult {
  return { model: 'fixture/meal-vision', createdAt, stageCount: 2, analysis: source };
}
function meal(overrides: Partial<MealRecord> = {}): MealRecord {
  return {
    id: 'meal-background-test', type: 'meal', createdAt, occurredAt: createdAt, revision: 3, mealType: '午餐',
    foodName: buildBackgroundMealPlaceholderName('午餐'), foodNameSource: 'analysis', portion: '', note: '',
    beforeImageUris: ['file:///meal.jpg'], source: 'photo', estimateStatus: 'unknown', nutritionRevision: 4,
    analyses: [], ...overrides,
  };
}
const adult: Profile = { ageYears: 30, heightCm: 170, weightKg: 68, calorieTarget: 2000 };

test('background analysis stores raw and local estimated versions and makes meal nutrition available immediately', () => {
  const before = meal();
  const result = applyBackgroundMealAnalysis(before, rawResult(), adult, 3);
  assert.equal(result.autoEstimated, true);
  assert.ok(result.estimatedCalories !== null && result.estimatedCalories > 0);
  assert.equal(result.updated.foodName, '熟米饭、清蒸鸡肉');
  assert.equal(result.updated.foodNameSource, 'analysis');
  assert.equal(result.updated.estimateStatus, 'estimated');
  assert.equal(result.updated.nutritionRevision, 5);
  assert.equal(result.updated.revision, 3);
  assert.deepEqual(result.updated.analyses?.map((version) => version.model), ['fixture/meal-vision', 'local/meal-review']);
  assert.equal(result.updated.analyses?.[0].stageCount, 2);
  assert.equal(result.updated.analyses?.[0].sourceVersion, 3);
  assert.ok(result.updated.analyses?.[1].analysis.components?.every((component) => component.userQuantity?.origin === 'estimated'));
  assert.ok(mealCalories(result.updated));
  const status = mealNutritionStatus(result.updated);
  assert.equal(status.hasCalories, true);
  assert.equal(status.hasUnconfirmedSuggestedQuantity, true);
  assert.equal(status.allSuggestedOnly, true);
});

test('background analysis preserves a food name explicitly entered by the user', () => {
  const result = applyBackgroundMealAnalysis(meal({ foodName: '我填写的午餐名', foodNameSource: 'user' }), rawResult(), adult, 3);
  assert.equal(result.updated.foodName, '我填写的午餐名');
  assert.equal(result.updated.foodNameSource, 'user');
  assert.equal(result.autoEstimated, true);
  assert.equal(result.updated.analyses?.length, 2);
});

test('late background recognition keeps the effective confirmed version last and preserves the raw result for audit', () => {
  const checked = createManualNutritionAnalysis(analysis(), {
    calories: { min: 520, max: 600 }, protein: null, carbs: null, fat: null,
  }, '已核对的午餐', createdAt);
  const previous = { ...rawResult(), id: 'old', sourceVersion: 2 };
  const confirmed = { ...rawResult(checked), id: 'checked', model: 'local/manual-nutrition', sourceVersion: 3 };
  const before = meal({ foodName: checked.foodName, analyses: [previous, confirmed] });
  const incoming = rawResult();
  const result = applyBackgroundMealAnalysis(before, incoming, adult, 3);
  assert.equal(result.preservedConfirmedNutrition, true);
  assert.equal(result.autoEstimated, false);
  assert.equal(result.estimatedCalories, null);
  assert.equal(result.updated.nutritionRevision, 5);
  assert.equal(result.updated.foodName, checked.foodName);
  assert.equal(result.updated.estimateStatus, before.estimateStatus);
  assert.equal(result.updated.estimate, before.estimate);
  assert.equal(result.updated.analyses?.length, 3);
  const [old, raw, latest] = result.updated.analyses!;
  assert.equal(old, previous);
  assert.equal(latest, confirmed);
  assert.equal(raw.sourceVersion, 3);
  assert.equal(raw.analysis, incoming.analysis);
  assert.equal(raw.stageCount, incoming.stageCount);
  assert.deepEqual(mealNutritionStatus(result.updated), mealNutritionStatus(before));
});

test('late background recognition appends audit history when the confirmed nutrition is a manual estimate', () => {
  const estimate = { calories: 0, protein: 30, carbs: 50, fat: 11 };
  for (const analyses of [[], [{ ...rawResult(), id: 'stale', sourceVersion: 2 }]]) {
    const before = meal({ foodName: '手填午餐', estimateStatus: 'estimated', estimate, analyses });
    const result = applyBackgroundMealAnalysis(before, rawResult(), adult, 3);
    assert.equal(result.preservedConfirmedNutrition, true);
    assert.equal(result.autoEstimated, false);
    assert.equal(result.estimatedCalories, null);
    assert.equal(result.updated.estimate, estimate);
    assert.equal(result.updated.estimateStatus, 'estimated');
    assert.equal(result.updated.analyses?.length, analyses.length + 1);
    assert.equal(result.updated.analyses?.at(-1)?.model, 'fixture/meal-vision');
    assert.deepEqual(mealCalories(result.updated), { min: 0, max: 0 });
    assert.equal(mealNutritionStatus(result.updated).hasUnconfirmedSuggestedQuantity, false);
  }
});

test('background analysis skips a result from an obsolete record revision without mutating the edited record', () => {
  const edited = meal({ revision: 4, foodName: '用户刚改的名称', note: '后台分析时补充的备注' });
  const result = applyBackgroundMealAnalysis(edited, rawResult(), adult, 3);
  assert.equal(result.updated, edited);
  assert.equal(result.estimatedCalories, null);
  assert.equal(result.autoEstimated, false);
  assert.equal(result.skippedReason, 'stale_revision');
  assert.equal(result.updated.analyses?.length, 0);
});

test('inapplicable age keeps only the raw AI version and invents no portion or nutrition', () => {
  const result = applyBackgroundMealAnalysis(meal(), rawResult(), { ...adult, ageYears: 14 }, 3);
  assert.equal(result.autoEstimated, false);
  assert.equal(result.estimatedCalories, null);
  assert.equal(result.updated.estimateStatus, 'unknown');
  assert.deepEqual(result.updated.analyses?.map((version) => version.model), ['fixture/meal-vision']);
  assert.ok(result.updated.analyses?.[0].analysis.components?.every((component) => !component.userQuantity));
  assert.equal(mealCalories(result.updated), null);
});

test('missing roles keep raw model results without fabricating grams from legacy shares', () => {
  const result = applyBackgroundMealAnalysis(meal(), rawResult(analysis({ roles: false })), adult, 3);
  assert.equal(result.autoEstimated, false);
  assert.equal(result.estimatedCalories, null);
  assert.deepEqual(result.updated.analyses?.map((version) => version.model), ['fixture/meal-vision']);
  assert.ok(result.updated.analyses?.[0].analysis.components?.every((component) => !component.userQuantity));
});

test('background analysis saves the eligible dish subtotal when one reference is unknown', () => {
  const base = analysis();
  base.components![1] = { ...base.components![1], source: null, uncertainty: ['配方未知。'] };
  const result = applyBackgroundMealAnalysis(meal(), rawResult(base), adult, 3);
  assert.equal(result.autoEstimated, true);
  const estimated = result.updated.analyses!.at(-1)!.analysis;
  assert.equal(estimated.components![0].userQuantity?.origin, 'estimated');
  assert.equal(estimated.components![1].userQuantity, null);
  assert.deepEqual(estimated.coverage?.unknownNutritionLabels, ['清蒸鸡肉']);
  assert.ok(estimated.assumptions.some((item) => /^常规份量参考：.*熟米饭（主食）\d+ g/.test(item)));
});

test('placeholder names revert to pending while custom names are untouched', () => {
  const placeholder = meal();
  const reverted = revertBackgroundMealPlaceholderName(placeholder);
  assert.equal(reverted.foodName, `午餐${BACKGROUND_MEAL_PENDING_SUFFIX}`);
  assert.equal(isBackgroundPlaceholderName(reverted.foodName), true);
  assert.equal(BACKGROUND_MEAL_PLACEHOLDER_SUFFIX, '（AI 识别中…）');
  assert.equal(buildBackgroundMealPlaceholderName('早餐'), `早餐${BACKGROUND_MEAL_PLACEHOLDER_SUFFIX}`);
  const custom = meal({ foodName: '香煎鸡腿', foodNameSource: 'user' });
  assert.equal(revertBackgroundMealPlaceholderName(custom), custom);
  assert.equal(isBackgroundPlaceholderName('香煎鸡腿'), false);
});

test('startup reverts persisted analyzing names and leaves other meal data untouched', () => {
  const orphan = meal();
  const custom = meal({ id: 'custom-meal', foodName: '自制寿司（AI 识别中…）', foodNameSource: 'user' });
  const pending = meal({ id: 'pending-meal', foodName: `午餐${BACKGROUND_MEAL_PENDING_SUFFIX}` });
  const namedByUser = meal({ id: 'user-name', foodNameSource: 'user' });
  const data = { ...emptyData(), meals: [orphan, custom, pending, namedByUser] };
  const result = revertOrphanedBackgroundMealPlaceholders(data, new Set());

  assert.equal(result.revertedCount, 1);
  assert.deepEqual(result.data.meals[0], { ...orphan, foodName: pending.foodName });
  assert.equal(result.data.meals[1], custom);
  assert.equal(result.data.meals[2], pending);
  assert.equal(result.data.meals[3], namedByUser);
  assert.equal(data.meals[0].foodName, buildBackgroundMealPlaceholderName('午餐'));
  assert.deepEqual(revertOrphanedBackgroundMealPlaceholders(result.data, new Set()), { data: result.data, revertedCount: 0 });
});

test('removing a canceled job from the active set reverts it while other jobs keep their labels', () => {
  const canceled = meal({ id: 'canceled-meal' });
  const active = meal({ id: 'active-meal' });
  const data = { ...emptyData(), meals: [canceled, active] };
  assert.equal(revertOrphanedBackgroundMealPlaceholders(data, new Set([canceled.id, active.id])).data, data);

  const result = revertOrphanedBackgroundMealPlaceholders(data, new Set([active.id]));
  assert.equal(result.revertedCount, 1);
  assert.equal(result.data.meals[0].foodName, `午餐${BACKGROUND_MEAL_PENDING_SUFFIX}`);
  assert.equal(result.data.meals[1], active);
});

test('background analysis replaces a placeholder foodName while preserving confirmed manual nutrition', () => {
  const placeholderWithManual = meal({
    estimateStatus: 'estimated',
    estimate: { calories: 520, protein: 32, carbs: 58, fat: 14 },
  });
  const result = applyBackgroundMealAnalysis(placeholderWithManual, rawResult(), adult, 3);
  assert.equal(result.preservedConfirmedNutrition, true);
  assert.equal(result.autoEstimated, false);
  assert.equal(result.updated.foodName, '熟米饭、清蒸鸡肉');
  assert.equal(result.updated.foodNameSource, 'analysis');
  assert.deepEqual(result.updated.estimate, { calories: 520, protein: 32, carbs: 58, fat: 14 });
  assert.deepEqual(mealCalories(result.updated), { min: 520, max: 520 });
  assert.deepEqual(result.updated.analyses?.map((version) => version.model), ['fixture/meal-vision']);
});


test('meal form defers consent until the quick action and saves a placeholder meal through the optional callback', async () => {
  let consentConfirm: (() => void) | undefined;
  const initial = meal({ foodName: '', foodNameSource: undefined });
  const harness = mealFormHarness({
    initial,
    onSaveAndAnalyze: async () => {},
    requestAiConsent: (_title, _message, onConfirm) => { consentConfirm = onConfirm; },
  });
  try {
    await harness.flush();
    assert.equal(harness.get('View', (props) => props.testID === 'meal-quick-ai-panel').testID, 'meal-quick-ai-panel');
    assert.ok(harness.nodes().some((node) => node.type === 'Field'
      && node.props.label === '备注（可选）'
      && node.props.placeholder === '补充菜名、烹调方式或少油去皮等信息（选填）'));
    assert.equal(harness.nodes().filter((node) => node.type === 'Field' && node.props.label === '备注（可选）').length, 1);
    assert.equal(harness.savedAndAnalyzed.length, 0);
    await harness.act(() => harness.get('Pressable', (props) => props.testID === 'meal-save-and-analyze').onPress());
    assert.equal(harness.savedAndAnalyzed.length, 0);
    assert.ok(consentConfirm);
    await harness.act(() => consentConfirm!());
    assert.equal(harness.savedAndAnalyzed.length, 1);
    assert.equal(harness.savedAndAnalyzed[0].foodName, buildBackgroundMealPlaceholderName('午餐'));
    assert.equal(harness.savedAndAnalyzed[0].foodNameSource, 'analysis');
    assert.equal(harness.closed(), true);
  } finally {
    harness.unmount();
  }
});


test('picking a photo keeps the form open and does not start synchronous AI analysis', async () => {
  const harness = mealFormHarness();
  try {
    await harness.flush();
    await harness.act(() => harness.get('Pressable', (props) => props.accessibilityLabel === '选择照片').onPress());
    assert.equal(harness.requests.length, 0);
    assert.equal(harness.closed(), false);
    assert.equal(harness.get('View', (props) => props.testID === 'meal-quick-ai-panel').testID, 'meal-quick-ai-panel');
    assert.equal(harness.get('Pressable', (props) => props.testID === 'meal-save-and-analyze').disabled, true);
    assert.equal(harness.values.has('meal-new'), true);
  } finally {
    harness.unmount();
  }
});
