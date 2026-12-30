import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exerciseProgressionAdvice, isAiSummaryCurrent, localDate, mealCalories, mealNutrientRange, mealNutritionStatus,
  previousExercisePerformance, recordLocalDate, refreshSummaries, removeRecord, sessionProgressionSummary,
  sleepRegularityStats, summaryInputSnapshot, summaryMarkdown, todayFocusMessage, trainingAdvice,
} from '../src/domain';
import { appendNutritionCorrection } from '../src/nutrition-correction';
import { calculateProfileHealth } from '../src/profile-health';
import { syncProfileWeight, upsertMeal, upsertProfileWithWeight, upsertSleep, upsertTraining, upsertWeight } from '../src/record-updates';
import { emptyData, type AppData, type DailySummary, type MealAnalysis, type MealRecord, type Profile, type SleepRecord, type TrainingExercise, type TrainingRecord, type WeightRecord } from '../src/types';

const date = '2026-11-12';
const at = `${date}T12:00:00.000Z`;
const priorAt = '2026-11-11T12:00:00.000Z';
const earlierAt = '2026-11-10T12:00:00.000Z';
const laterAt = '2026-11-13T12:00:00.000Z';
const range = (value: number) => ({ min: value, max: value });
const nutrients = { calories: range(480), protein: range(25), carbs: range(60), fat: range(15) };

function meal(id = 'meal', changes: Partial<MealRecord> = {}): MealRecord {
  return { id, type: 'meal', createdAt: at, occurredAt: at, timezone: 'UTC', mealType: '午餐', foodName: '鸡肉饭',
    portion: '', note: '', source: 'photo', estimateStatus: 'unknown', ...changes };
}

const components = ['鸡肉', '米饭', '配菜'].map((label) => ({ label, foodId: null, grams: null, uncertainty: [] }));
const suggestedComponents: NonNullable<MealAnalysis['components']> = [
  { ...components[0], userQuantity: { amount: 120, unit: 'g', origin: 'estimated' } },
  { ...components[1], userQuantity: { amount: 90, unit: 'g', origin: 'estimated' } },
  { ...components[2], userQuantity: null },
];
function analysis(changes: Partial<MealAnalysis> = {}): MealAnalysis {
  return {
    status: 'approximate', foodName: '鸡肉饭', ...nutrients, assumptions: [], advice: '', components,
    coverage: { matched: 3, total: 3, counted: 3, unknownLabels: [], missingQuantityLabels: [], unknownNutritionLabels: [] },
    nutritionSource: { provider: 'model', method: 'ai-per100g-v3', coverage: 'complete' }, ...changes,
  };
}

function analysedMeal(value: MealAnalysis = analysis(), id = 'meal'): MealRecord {
  return meal(id, { revision: 1, analyses: [{ id: `${id}-analysis`, model: 'fixture', createdAt: at, sourceVersion: 1, analysis: value }] });
}

function partialMeal(id = 'partial', quantityMissing = true) {
  return analysedMeal(analysis({
    coverage: { matched: 2, total: 3, counted: 1, unknownLabels: ['配菜'],
      missingQuantityLabels: quantityMissing ? ['米饭', '配菜'] : [], unknownNutritionLabels: ['配菜'] },
    nutritionSource: { provider: 'model', method: 'reference-quantity-v1', coverage: 'incomplete' },
  }), id);
}

function sleep(id = 'night', changes: Partial<SleepRecord> = {}): SleepRecord {
  return {
    id, type: 'sleep', createdAt: at, occurredAt: at, timezone: 'UTC',
    fellAsleepAt: `${date}T00:00:00Z`, wokeAt: `${date}T07:30:00Z`, awakeMinutes: null, note: '', ...changes,
  };
}

const exercise = (name: string, reps = [12, 12, 12], weight = 20, settings: Partial<TrainingExercise> = {}): TrainingExercise => ({
  name, sets: reps.map((n) => ({ reps: n, weight, unit: 'kg' as const })), ...settings,
});
const pullUp = (reps?: number[]) => exercise('引体向上', reps, 20, { targetMin: 8, targetMax: 12, increment: 2, weightBasis: 'total' });
const row = (reps?: number[]) => exercise('哑铃划船', reps, 15, { targetSets: 3, targetMin: 8, targetMax: 12, increment: 1, weightBasis: 'per-hand' });
const safe = { pain: 'no', controlled: 'yes', rir: '2' } as const;
const unknown = { pain: 'unknown', controlled: 'unknown', rir: 'unknown' } as const;

function legacyTraining(id: string, occurredAt = at, item = pullUp()): TrainingRecord {
  return { id, type: 'training', createdAt: occurredAt, occurredAt, timezone: 'UTC', mode: 'strength',
    exercise: item.name, sets: item.sets, targetSets: item.targetSets ?? 3, targetMin: item.targetMin, targetMax: item.targetMax,
    increment: item.increment, weightBasis: item.weightBasis, note: '', ...safe };
}

function session(id: string, occurredAt: string, ...exercises: TrainingExercise[]): TrainingRecord {
  return { id, type: 'training', createdAt: occurredAt, occurredAt, timezone: 'UTC', mode: 'strength',
    exercise: '拉日', exercises, sets: exercises.flatMap((item) => item.sets), weightBasis: 'total', note: '', ...safe };
}

const context = { occurredAt: at, recordId: 'current', ...safe };

function aiSummary(data: AppData, id = 'ai'): DailySummary {
  return { id, date, source: 'ai', status: 'current', markdown: 'AI 结果', createdAt: at,
    sourceVersion: data.sourceVersion, inputSnapshot: summaryInputSnapshot(data, date) };
}

test('meal nutrition status and per-nutrient reader handle complete, partial and unknown coverage', () => {
  const complete = analysedMeal();
  assert.deepEqual(mealNutritionStatus(complete), { ...nutrients, hasCalories: true, hasAnyNutrient: true,
    hasUnconfirmedSuggestedQuantity: false, allSuggestedOnly: false,
    isIncomplete: false, missingLabels: [], countedDishes: 3, totalDishes: 3, needsPortionInput: false });

  const partial = mealNutritionStatus(partialMeal());
  assert.equal(partial.isIncomplete, true);
  assert.deepEqual(partial.missingLabels, ['米饭', '配菜']);
  assert.equal(partial.countedDishes, 1);
  assert.equal(partial.totalDishes, 3);
  assert.equal(partial.needsPortionInput, true);
  assert.equal(mealNutritionStatus(partialMeal('unknown-nutrition', false)).needsPortionInput, false);

  const uncounted = analysedMeal(analysis({ status: 'approximate', coverage: { matched: 3, total: 3, counted: 0, unknownLabels: [] } }));
  assert.equal(mealNutritionStatus(uncounted).needsPortionInput, true);
  assert.equal(mealNutritionStatus(uncounted).hasAnyNutrient, false);
  const unknownMeal = analysedMeal(analysis({ status: 'unknown', calories: null, protein: null, carbs: null, fat: null,
    coverage: { matched: 0, total: 3, counted: 0, unknownLabels: [] }, nutritionSource: { provider: 'model', method: 'ai-per100g-v3', coverage: 'incomplete' } }));
  assert.equal(mealNutritionStatus(unknownMeal).isIncomplete, true);
  assert.equal(mealNutritionStatus(unknownMeal).hasAnyNutrient, false);

  for (const method of ['user-quantity-v2', 'ai-per100g-v3', 'reference-quantity-v1', 'legacy-method']) {
    const macroOnly = analysedMeal(analysis({ calories: null, nutritionSource: { provider: 'model', method },
      coverage: { matched: 3, total: 3, counted: 2, unknownLabels: [], missingQuantityLabels: ['配菜'] } }));
    const status = mealNutritionStatus(macroOnly);
    assert.equal(status.isIncomplete, method !== 'legacy-method');
    assert.equal(status.hasCalories, false);
    assert.equal(status.hasAnyNutrient, true);
    assert.deepEqual(mealNutrientRange(macroOnly, 'protein'), range(25));
  }
});

test('manual nutrition remains authoritative, zero is known, and stale meal analysis contributes nothing', () => {
  const old = { ...partialMeal(), revision: 2 };
  assert.deepEqual(mealNutritionStatus(old), { calories: null, protein: null, carbs: null, fat: null, hasCalories: false,
    hasUnconfirmedSuggestedQuantity: false, allSuggestedOnly: false,
    hasAnyNutrient: false, isIncomplete: false, missingLabels: [], totalDishes: 0, countedDishes: 0, needsPortionInput: false });
  const manual = { ...old, estimateStatus: 'estimated' as const, estimate: { calories: 350, protein: 20, carbs: 40, fat: 0 } };
  assert.deepEqual(mealCalories(manual), range(350));
  assert.deepEqual(mealNutrientRange(manual, 'fat'), range(0));
  assert.equal(mealNutritionStatus(manual).needsPortionInput, false);
  const legacy = analysedMeal(analysis({ status: 'estimated', coverage: undefined, nutritionSource: undefined }));
  assert.equal(mealNutritionStatus(legacy).hasCalories, true);
  assert.equal(mealNutritionStatus(legacy).needsPortionInput, false);
  const override = analysedMeal(analysis({ status: 'estimated', fat: null, nutritionSource: { provider: 'manual', method: 'manual-total-v1' } }));
  assert.equal(mealNutritionStatus(override).fat, null);
  assert.equal(mealNutritionStatus(override).hasAnyNutrient, true);
});

test('meal nutrition distinguishes pure suggestions, mixed and confirmed quantities, and skips inactive analyses', () => {
  const suggested = analysedMeal(analysis({ components: suggestedComponents }));
  const flags = (record: MealRecord) => {
    const { hasUnconfirmedSuggestedQuantity, allSuggestedOnly } = mealNutritionStatus(record);
    return [hasUnconfirmedSuggestedQuantity, allSuggestedOnly];
  };
  assert.deepEqual(flags(suggested), [true, true]);
  for (const origin of ['user', undefined] as const) {
    const confirmedDish = { ...components[0], userQuantity: { amount: 120, unit: 'g' as const, origin } };
    assert.deepEqual(flags(analysedMeal(analysis({ components: [confirmedDish, ...suggestedComponents.slice(1)] }))), [true, false]);
    assert.deepEqual(flags(analysedMeal(analysis({ components: [confirmedDish] }))), [false, false]);
  }
  assert.deepEqual(flags({ ...suggested, revision: 2 }), [false, false]);
  assert.deepEqual(flags({
    ...suggested, analyses: [...suggested.analyses!, ...analysedMeal().analyses!],
  }), [false, false]);
  assert.deepEqual(flags(analysedMeal(analysis({ components: suggestedComponents, status: 'estimated', nutritionSource: undefined }))), [false, false]);
  assert.deepEqual(flags({
    ...suggested, estimateStatus: 'estimated', estimate: { calories: 400, protein: 20, carbs: 35, fat: 10 },
  }), [false, false]);
});

test('daily focus applies each priority in order and reuses its exact sentence in Markdown', () => {
  const empty = emptyData();
  const known = analysedMeal();
  const incomplete = partialMeal();
  const short = sleep('short', { awakeMinutes: 150 });
  const pain = { ...legacyTraining('pain'), pain: 'yes' as const };
  const target = { calorieTarget: 400 };
  const missing = meal('unknown');
  const examples: Array<[Partial<AppData>, RegExp]> = [
    [{ trainings: [pain], meals: [missing], sleeps: [short] }, /暂停增加负荷/],
    [{ meals: [{ ...known, occurredAt: laterAt }] }, /今天暂无记录，可从/],
    [{ meals: [missing], sleeps: [short] }, /补充本餐食用量或确认识别结果.*实时.*三大营养素/],
    [{ meals: [incomplete], sleeps: [short], profile: target }, /已超出目标约 80 kcal/],
    [{ meals: [incomplete], sleeps: [short], profile: { calorieTarget: 0 } }, /本次估算睡眠偏短（5\.0 小时）/],
    [{ meals: [incomplete] }, /补充睡眠记录/],
    [{ meals: [incomplete, partialMeal('second-partial')], sleeps: [sleep()] }, /有 2 餐部分菜品尚未填写食用量，补全后/],
    [{ meals: [partialMeal('nutrient-unknown', false)], sleeps: [sleep()] }, /缺少有效营养参考/],
    [{ meals: [known], sleeps: [sleep()] }, /根据身体感受安排饮食、活动与休息/],
    [{ trainings: [legacyTraining('training-only')] }, /根据身体感受安排饮食、活动与休息/],
  ];
  for (const [fields, expected] of examples) {
    const data = { ...empty, ...fields };
    const message = todayFocusMessage(data, date);
    assert.match(message, expected);
    assert.equal(summaryMarkdown(data, date).split('\n## 今日关注\n')[1].split('\n')[0], message);
  }
});

test('daily focus does not claim an overage on the 110% boundary or from uncertain ranges', () => {
  for (const calories of [range(440), { min: 430, max: 510 }]) {
    const data = { ...emptyData(), profile: { calorieTarget: 400 }, meals: [analysedMeal(analysis({ calories }))] };
    assert.match(todayFocusMessage(data, date), /补充睡眠记录/);
  }
  for (const calorieTarget of [undefined, -1, NaN, Infinity]) {
    const data = { ...emptyData(), profile: { calorieTarget }, meals: [analysedMeal()] };
    assert.doesNotMatch(todayFocusMessage(data, date), /已超出目标/);
  }
  const boundarySleep = sleep('six-hours', { awakeMinutes: 90 });
  assert.doesNotMatch(todayFocusMessage({ ...emptyData(), sleeps: [boundarySleep] }, date), /睡眠偏短/);
});

test('focus prioritizes checking suggested grams on both pure and mixed days after pain and short sleep', () => {
  const suggested = analysedMeal(analysis({ components: suggestedComponents }), 'suggested');
  const confirmed = analysedMeal(analysis({ calories: range(440) }));
  const data = { ...emptyData(), profile: { calorieTarget: 400 }, meals: [suggested] };
  assert.match(todayFocusMessage(data, date), /有 1 餐目前按目标建议量预填，核对实际克数/);
  assert.match(todayFocusMessage({ ...data, meals: [suggested, confirmed] }, date), /有 1 餐目前按目标建议量预填，核对实际克数/);
  assert.match(todayFocusMessage({ ...data, meals: [suggested, analysedMeal()] }, date), /已核对部分已至少超出 80 kcal/);
  assert.match(todayFocusMessage({ ...data, sleeps: [sleep('short', { awakeMinutes: 150 })] }, date), /睡眠偏短/);
  assert.match(todayFocusMessage({ ...data, trainings: [{ ...legacyTraining('pain'), pain: 'yes' }] }, date), /暂停增加负荷/);
});

test('focus warns about low logged energy only with at least two checked meals, complete calories and a valid target', () => {
  const confirmed = (id: string, max: number) => analysedMeal(analysis({ calories: { min: 200, max } }), id);
  const first = confirmed('first', 400);
  const second = confirmed('second', 499);
  const data = { ...emptyData(), profile: { calorieTarget: 2500 }, meals: [first, second] };
  const low = /今日已记录热量偏低，请确认是否漏记餐食或摄入过少/;
  assert.match(todayFocusMessage(data, date), low);
  assert.match(todayFocusMessage({ ...data, profile: { calorieTarget: 1600 }, meals: [first, confirmed('second', 319)] }, date), low);
  for (const changes of [
    { meals: [first] },
    { meals: [first, second, meal('unknown')] },
    { meals: [first, second, partialMeal()] },
    { meals: [first, confirmed('second', 500)] },
    { profile: { calorieTarget: 1600 }, meals: [first, confirmed('second', 320)] },
    { profile: { calorieTarget: 0 } },
  ]) assert.doesNotMatch(todayFocusMessage({ ...data, ...changes }, date), low);
});

test('daily Markdown includes known macro ranges and labels suggested meals even without the focus section', () => {
  const suggested = analysedMeal(analysis({ components: suggestedComponents, calories: { min: 460, max: 480 },
    protein: { min: 24, max: 25 }, carbs: { min: 55.5, max: 60 }, fat: { min: 14, max: 15 } }), 'suggested');
  const confirmed = analysedMeal(analysis({ calories: null, protein: { min: 9, max: 11 }, carbs: null, fat: range(0) }));
  const data = { ...emptyData(), meals: [suggested, confirmed] };
  const defaultMarkdown = summaryMarkdown(data, date);
  const noFocus = summaryMarkdown(data, date, { includeFocus: false });
  assert.match(noFocus, /## 饮食\n2 餐，已填写菜品小计 460～480 kcal，蛋白质 33～36 g，碳水 55\.5～60 g，脂肪 14～15 g（含 1 餐按目标建议量预填、尚未核对克数）/);
  assert.match(noFocus, /1 餐未记录热量/);
  assert.match(defaultMarkdown, /## 今日关注\n有 1 餐目前按目标建议量预填/);
  assert.doesNotMatch(noFocus, /今日关注|目前按目标建议量预填/);
  assert.match(noFocus, /来源：本地记录与规则整理。/);
  assert.equal(defaultMarkdown, summaryMarkdown(data, date, { includeFocus: true }));
});

test('snapshots ignore unrelated date changes and normalize profile keys and record order', () => {
  const current = session('current', at, pullUp(), row());
  const referencedPullUp = legacyTraining('prior-pull', priorAt);
  const referencedRow = legacyTraining('prior-row', earlierAt, row());
  const olderPull = legacyTraining('older-pull', earlierAt);
  const outsideMeal = meal('outside', { occurredAt: laterAt });
  const data = { ...emptyData(), sourceVersion: 1, profile: { goal: 'health' as const, weightKg: 70, heightCm: 175 },
    meals: [meal(), outsideMeal], trainings: [current, referencedPullUp, referencedRow, olderPull], sleeps: [sleep()] };
  const summary = aiSummary(data);
  assert.deepEqual(summary.inputSnapshot!.recordVersions.map(({ id }) => id).sort(), ['current', 'meal', 'night', 'prior-pull', 'prior-row']);
  summary.inputSnapshot!.recordVersions.reverse();
  const unrelated = { ...data, sourceVersion: 2, profile: { heightCm: 175, weightKg: 70, goal: 'health' as const, ageYears: undefined },
    meals: [{ ...outsideMeal, revision: 2 }, meal(), meal('new-other', { occurredAt: priorAt })],
    trainings: [{ ...olderPull, updatedAt: at }, referencedRow, current, referencedPullUp], summaries: [summary] };
  assert.equal(isAiSummaryCurrent(summary, unrelated), true);
  assert.equal(refreshSummaries(unrelated).summaries.find((r) => r.id === summary.id)?.status, 'current');
  for (const [kind, id] of [['meal', outsideMeal.id], ['training', olderPull.id]] as const) {
    assert.equal(removeRecord(unrelated, kind, id).summaries.find((r) => r.id === summary.id)?.status, 'current');
  }
});

test('same-day edits, new or edited reference history and profile edits make an AI summary stale', () => {
  const prior = legacyTraining('prior-pull', priorAt);
  const priorRow = legacyTraining('prior-row', earlierAt, row());
  const data = { ...emptyData(), profile: { heightCm: 175, weightKg: 70 }, meals: [analysedMeal()],
    trainings: [session('current', at, pullUp(), row()), prior, priorRow], sleeps: [sleep()] };
  const summary = aiSummary(data);
  const profileChanges: Partial<Profile>[] = [
    { goal: 'health' }, { calorieTarget: 1800 }, { calorieTargetSource: 'manual' },
    { heightCm: 176 }, { sex: 'female' }, { ageYears: 30 },
  ];
  for (const changed of [
    upsertMeal(data, { ...data.meals[0], note: '修改备注' }, data.meals[0].id),
    { ...data, meals: [...data.meals, meal('added')] },
    { ...data, meals: [] },
    upsertSleep(data, { ...data.sleeps[0], quality: 4 }, data.sleeps[0].id),
    upsertTraining(data, { ...prior, note: '上次训练备注' }, prior.id),
    upsertTraining(data, { ...priorRow, sets: row([11, 10, 9]).sets }, priorRow.id),
    { ...data, trainings: [...data.trainings, legacyTraining('closer-pull', `${date}T09:00:00Z`)] },
    { ...data, trainings: data.trainings.filter((r) => r.id !== priorRow.id) },
    ...profileChanges.map((profileChange) => ({ ...data, profile: { ...data.profile, ...profileChange } })),
  ]) {
    assert.equal(isAiSummaryCurrent(summary, changed), false);
    assert.equal(refreshSummaries({ ...changed, summaries: [summary] }).summaries.find((r) => r.id === summary.id)?.status, 'stale');
  }
  for (const [kind, id] of [['meal', data.meals[0].id], ['training', priorRow.id]] as const) {
    assert.equal(removeRecord({ ...data, summaries: [summary] }, kind, id).summaries.some((r) => r.id === summary.id), false);
  }
  const stale = { ...summary, status: 'stale' as const };
  assert.equal(isAiSummaryCurrent(summary, { ...data, profile: { ...data.profile, weightKg: 70.2 } }), true);
  assert.equal(isAiSummaryCurrent(stale, data), true);
  assert.equal(refreshSummaries({ ...data, summaries: [stale] }).summaries.find((r) => r.id === summary.id)?.status, 'stale');
  const legacy = { ...summary, inputSnapshot: undefined };
  assert.equal(isAiSummaryCurrent(legacy, data), true);
  assert.equal(isAiSummaryCurrent(legacy, { ...data, sourceVersion: data.sourceVersion + 1 }), false);
});

test('a saved nutrition correction updates totals and AI dependencies without changing the input revision', () => {
  const original = { ...analysedMeal(), estimateStatus: 'estimated' as const, estimate: { calories: 380, protein: 20, carbs: 30, fat: 10 } };
  const originalAnalysis = original.analyses![0];
  const data = { ...emptyData(), meals: [original] };
  const summary = aiSummary(data);
  const corrected = appendNutritionCorrection(original, 1, originalAnalysis.id, {
    ...originalAnalysis, id: 'correction', analysis: analysis({ calories: range(510) }),
  });
  const updated = { ...data, meals: [corrected] };
  assert.equal(corrected.revision, original.revision);
  assert.equal(corrected.nutritionRevision, 1);
  assert.deepEqual(mealCalories(original), range(380));
  assert.deepEqual(corrected.estimate, original.estimate);
  assert.deepEqual(mealCalories(corrected), range(510));
  assert.equal(isAiSummaryCurrent(summary, updated), false);
  assert.equal(isAiSummaryCurrent(aiSummary(updated), updated), true);
});

test('previous exercise matching uses work sets and normalized names within sessions', () => {
  const item = pullUp();
  const historical = session('pull-day', priorAt, row(), { ...item, targetSets: 3,
    sets: [{ reps: 8, weight: 15, unit: 'kg', isWarmup: true }, ...item.sets] });
  const old = legacyTraining('prior-single', earlierAt);
  const warmupOnly = session('warmup', `${date}T08:00:00Z`, { ...item, sets: [{ ...item.sets[0], isWarmup: true }] });
  const history = [old, historical, warmupOnly, { ...legacyTraining('cardio', `${date}T10:00:00Z`), mode: 'cardio' as const },
    legacyTraining('same-time'), legacyTraining('later', laterAt)];
  const found = previousExercisePerformance('  引体向上 ', at, undefined, history);
  assert.deepEqual(found, { recordId: historical.id, occurredAt: priorAt, sets: item.sets, weightBasis: 'total',
    targetSets: 3, targetMin: 8, targetMax: 12, increment: 2 });
  assert.equal(previousExercisePerformance(item.name, at, historical.id, history)?.recordId, old.id);
  const english = session('english', priorAt, exercise('  Pull-UP '));
  assert.equal(previousExercisePerformance('pull-up', at, undefined, [english])?.recordId, english.id);
  assert.equal(previousExercisePerformance('弓步蹲', at, undefined, history), undefined);
  assert.match(trainingAdvice(legacyTraining('legacy-current'), [historical]), /22 kg/);
});

test('progression advice is cautious about pain, feedback, load, and missing goals', () => {
  const history = [legacyTraining('prior', priorAt)];
  const item = pullUp();
  const advice = exerciseProgressionAdvice(item, context, history);
  assert.equal(advice.status, 'increase-weight');
  assert.match(advice.nextHint, /22 kg/);
  assert.match(advice.previousSummary, /20 kg × 12/);

  const noFeedback = exerciseProgressionAdvice(item, { ...context, ...unknown }, history);
  assert.equal(noFeedback.status, 'needs-info');
  assert.match(noFeedback.message + noFeedback.nextHint, /已达目标上限.*无疼痛.*余力≥2.*2 kg/);
  assert.doesNotMatch(noFeedback.nextHint, /22 kg/);
  const old = { ...legacyTraining('current'), ...unknown };
  assert.match(trainingAdvice(old, history), /补充疼痛、动作控制与剩余次数反馈/);
  assert.doesNotMatch(trainingAdvice(old, history), /22 kg|可尝试/);
  assert.doesNotMatch(trainingAdvice({ ...old, ...safe, targetSets: undefined }, history), /22 kg|可尝试/);

  const caution = exerciseProgressionAdvice(item, { ...context, pain: 'yes', controlled: 'no' }, history);
  assert.equal(caution.status, 'caution');
  assert.match(caution.message, /暂停增加负荷/);
  assert.equal(caution.nextHint, '');
  for (const change of [{ controlled: 'no' }, { rir: '0' }, { rir: '1' }] as const) {
    const hold = exerciseProgressionAdvice(item, { ...context, ...change }, history);
    assert.equal(hold.status, 'hold');
    assert.equal(hold.nextHint, '');
  }

  const partial = pullUp([14, 10, 8]);
  assert.equal(exerciseProgressionAdvice(partial, context, history).status, 'increase-reps');
  assert.match(exerciseProgressionAdvice(partial, context, history).nextHint, /保持 20 kg.*12\/11\/9 次/);
  const tentative = exerciseProgressionAdvice(partial, { ...context, ...unknown }, history);
  assert.equal(tentative.status, 'needs-info');
  assert.match(tentative.nextHint, /保持 20 kg，巩固动作，状态良好时可尝试 12\/11\/9 次/);
  assert.equal(exerciseProgressionAdvice(item, context, []).status, 'baseline');
  assert.equal(exerciseProgressionAdvice({ ...item, weightBasis: 'bodyweight' }, context, history).status, 'hold');
  assert.equal(exerciseProgressionAdvice({ ...item, increment: 0 }, { ...context, fallbackIncrement: 2 }, history).status, 'needs-info');
  assert.equal(exerciseProgressionAdvice(item, context, [{ ...history[0], sets: history[0].sets.map((s) => ({ ...s, unit: 'lb' })) }]).status, 'hold');
  for (const [reps, comparison] of [[[13, 12, 12], /增加 1 次/], [[12, 12, 12], /持平/], [[10, 12, 12], /略减 2 次/]] as const) {
    const noTargets = exercise(item.name, [...reps], 20, { weightBasis: 'total' });
    const actual = exerciseProgressionAdvice(noTargets, context, history);
    assert.match(actual.message, comparison);
    assert.match(actual.previousSummary, /上次/);
    assert.doesNotMatch(actual.nextHint, /下次可尝试/);
  }
});

test('training session advice is per exercise, applies fallbacks and preserves weight basis', () => {
  const prior1 = legacyTraining('prior-pull', priorAt);
  const prior2 = session('prior-row', earlierAt, row());
  const record = session('current', at, pullUp(), row([12, 10, 11]));
  const advice = sessionProgressionSummary(record, [prior1, prior2]);
  assert.equal(advice.headline, '本次完成 2 个动作、6 个工作组。');
  assert.deepEqual(advice.items.map((item) => [item.exerciseName, item.status]), [['引体向上', 'increase-weight'], ['哑铃划船', 'increase-reps']]);
  assert.match(advice.items[1].nextHint, /15 kg（每只）.*12\/11\/12/);
  assert.match(trainingAdvice(record, [prior1, prior2]), /引体向上.*22 kg.*哑铃划船.*12\/11\/12/);
  const fallback = exerciseProgressionAdvice(exercise(' 引体向上 '), { ...context, fallbackWeightBasis: 'total',
    fallbackTargetSets: 3, fallbackTargetMin: 8, fallbackTargetMax: 12, fallbackIncrement: 2 }, [prior1]);
  assert.equal(fallback.status, 'increase-weight');
  assert.equal(sessionProgressionSummary({ ...record, mode: 'cardio' }, []).items.length, 0);
});

test('short total daily sleep adds one recovery hint to strength progression and Markdown', () => {
  const recovery = '本次睡眠不足 6 小时，下次训练可先维持当前重量并观察恢复状态。';
  const history = [legacyTraining('prior-pull', priorAt), session('prior-row', earlierAt, row())];
  const short = sleep('short', { awakeMinutes: 150 });
  const adequate = sleep('adequate', { wokeAt: `${date}T08:00:00Z` });
  const nap = sleep('nap', { fellAsleepAt: `${date}T13:00:00Z`, wokeAt: `${date}T13:30:00Z` });
  for (const current of [legacyTraining('legacy-progress'), session('session-progress', at, row([12, 10, 11]))]) {
    assert.ok(trainingAdvice(current, history, 5.5).endsWith(recovery));
    assert.ok(sessionProgressionSummary(current, history, 5.5).headline.endsWith(recovery));
    for (const hours of [6, undefined, null]) assert.ok(!trainingAdvice(current, history, hours).includes(recovery));
    assert.ok(!trainingAdvice(current, [], 5.5).includes(recovery));
    assert.ok(!trainingAdvice({ ...current, mode: 'cardio' }, history, 5.5).includes(recovery));
    const data = { ...emptyData(), trainings: [current, ...history], sleeps: [short, nap] };
    assert.ok(summaryMarkdown(data, date).split('\n').find((line) => line.includes('训练参考'))?.endsWith(recovery));
    assert.ok(!summaryMarkdown({ ...data, sleeps: [adequate, nap] }, date).includes(recovery));
  }
});

const weigh = (weightKg: number, occurredAt = at) => ({ weightKg, occurredAt, timezone: 'UTC', note: '起床后' });
const profile: Profile = { goal: 'health', ageYears: 30, heightCm: 175, weightKg: 70, calorieTarget: 2100, calorieTargetSource: 'recommended' };

test('weight create, edit and delete synchronize by measurement date, not insertion order', () => {
  const { weights: _legacyMissing, ...oldData } = emptyData();
  const first = upsertWeight({ ...oldData, profile }, weigh(68.4));
  const record = first.weights![0];
  assert.equal(record.type, 'weight');
  assert.equal(first.profile.weightKg, 68.4);
  assert.equal(first.profile.calorieTarget, profile.calorieTarget);
  const withBackfill = upsertWeight(first, weigh(69, earlierAt));
  assert.equal(withBackfill.profile.weightKg, 68.4);

  const edited = upsertWeight(withBackfill, weigh(66, laterAt), record.id);
  const sameId = edited.weights!.find((w) => w.id === record.id)!;
  assert.equal(sameId.createdAt, record.createdAt);
  assert.equal(sameId.weightKg, 66);
  assert.ok(Date.parse(sameId.updatedAt!) > Date.parse(record.createdAt));
  const reedited = upsertWeight(edited, { ...sameId, note: '仅更新备注' }, record.id);
  assert.ok(Date.parse(reedited.weights!.find((w) => w.id === record.id)!.updatedAt!) > Date.parse(sameId.updatedAt!));
  assert.equal(reedited.profile.weightKg, 66);

  const removedLatest = removeRecord(reedited, 'weight', record.id);
  assert.equal(removedLatest.profile.weightKg, 69);
  assert.equal(removedLatest.profile.calorieTarget, profile.calorieTarget);
  const removedAll = removeRecord(removedLatest, 'weight', removedLatest.weights![0].id);
  assert.deepEqual(removedAll.weights, []);
  assert.deepEqual(removedAll.profile, removedLatest.profile);
  assert.equal(first.weights?.[0].weightKg, 68.4);
});

test('weight validation and synchronization leave calorie targets and their sources intact', () => {
  for (const value of [NaN, Infinity, 19.99, 300.01]) assert.throws(() => upsertWeight(emptyData(), weigh(value)), /20–300 kg/);
  for (const value of [20, 300]) assert.equal(upsertWeight(emptyData(), weigh(value)).profile.weightKg, value);
  assert.throws(() => upsertWeight(emptyData(), weigh(68, 'bad-date')), /时间无效/);
  assert.throws(() => upsertWeight(emptyData(), weigh(68), 'missing'), /体重记录已不存在/);
  const recorded = upsertWeight(emptyData(), weigh(69)).weights!;
  for (const ageYears of [17, 65, 121]) {
    const synced = syncProfileWeight({ ...profile, ageYears }, recorded);
    assert.equal(synced.calorieTarget, profile.calorieTarget);
    assert.equal(synced.calorieTargetSource, 'recommended');
  }
  assert.equal(upsertWeight({ ...emptyData(), profile }, weigh(130)).profile.calorieTarget, profile.calorieTarget);
  for (const calorieTargetSource of ['manual', undefined] as const) {
    const synced = syncProfileWeight({ ...profile, calorieTargetSource, calorieTarget: 1950 }, recorded);
    assert.equal(synced.weightKg, 69);
    assert.equal(synced.calorieTarget, 1950);
  }
  const manualEmpty = syncProfileWeight({ ...profile, calorieTargetSource: 'manual', calorieTarget: undefined }, recorded);
  assert.equal(manualEmpty.calorieTarget, undefined);
});

test('saving a changed profile weight adds an entry once per exact local-day value', () => {
  const initial = { ...emptyData(), profile };
  const saved = upsertProfileWithWeight(initial, { ...profile, weightKg: 68.4 }, at);
  assert.equal(saved.weights?.length, 1);
  assert.equal(saved.weights![0].occurredAt, at);
  assert.equal(saved.weights![0].weightKg, 68.4);
  assert.equal(recordLocalDate(saved.weights![0]), localDate(at));
  assert.equal(saved.profile.calorieTarget, calculateProfileHealth(saved.profile).calories.target);
  assert.equal(upsertProfileWithWeight(saved, saved.profile, at).weights?.length, 1);
  const newInput = { ...saved, profile: { ...profile, weightKg: 70 } };
  assert.equal(upsertProfileWithWeight(newInput, saved.profile, at).weights?.length, 1);
  assert.equal(upsertProfileWithWeight(newInput, saved.profile, laterAt).weights?.length, 2);
  assert.equal(upsertProfileWithWeight(saved, { ...profile, weightKg: 10 }, at).weights?.length, 1);
  const manual = upsertProfileWithWeight(initial, { ...profile, weightKg: 68.4, calorieTargetSource: 'manual', calorieTarget: 1900 }, at);
  assert.equal(manual.profile.calorieTarget, 1900);
});

test('weight-only dates get local summaries and body weight participates in snapshot deletion and edits', () => {
  const measured: WeightRecord = { ...weigh(68.4, '2026-11-11T18:00:00Z'), timezone: 'Asia/Shanghai',
    id: 'weight-today', type: 'weight', createdAt: at, note: '' };
  const older = { ...measured, id: 'weight-old', occurredAt: '2026-11-11T17:00:00Z', weightKg: 68.8 };
  const data = { ...emptyData(), profile: { weightKg: 68.4 }, weights: [measured, older] };
  const summary = aiSummary(data);
  assert.equal(recordLocalDate(measured), date);
  assert.match(summary.inputSnapshot!.summary, /体重：68\.4 kg/);
  assert.doesNotMatch(summary.inputSnapshot!.summary, /68\.8 kg/);
  assert.deepEqual(summary.inputSnapshot!.recordVersions.map((r) => r.id), ['weight-today', 'weight-old']);
  assert.match(todayFocusMessage(data, date), /暂无饮食、训练或睡眠记录/);
  assert.equal(isAiSummaryCurrent(summary, upsertWeight(data, { ...measured, note: '备注修改' }, measured.id)), false);
  assert.ok(refreshSummaries(data, new Date(laterAt)).summaries.some((r) => r.date === date && r.markdown.includes('体重：68.4 kg')));
  const deleted = removeRecord({ ...data, summaries: [summary] }, 'weight', measured.id);
  assert.equal(deleted.summaries.some((r) => r.id === summary.id), false);
  assert.equal(deleted.profile.weightKg, 68.8);
});

test('editing today’s weight invalidates only the same-day AI summary even when a new calorie recommendation would change', () => {
  const data = upsertWeight({ ...emptyData(), profile }, weigh(70));
  const today = aiSummary(data, 'today');
  const yesterday = { ...today, id: 'yesterday', date: priorAt.slice(0, 10), inputSnapshot: summaryInputSnapshot(data, priorAt.slice(0, 10)) };
  const edited = upsertWeight({ ...data, summaries: [today, yesterday] }, weigh(70.9), data.weights![0].id);
  assert.equal(edited.profile.weightKg, 70.9);
  assert.equal(edited.profile.calorieTarget, 2100);
  assert.equal(calculateProfileHealth(edited.profile).calories.target, 2150);
  const refreshed = refreshSummaries({ ...edited, sourceVersion: data.sourceVersion + 1 }, new Date(at));
  assert.equal(refreshed.summaries.find(({ id }) => id === today.id)?.status, 'stale');
  assert.equal(refreshed.summaries.find(({ id }) => id === yesterday.id)?.status, 'current');
});

test('sleep regularity crosses midnight and excludes unknown quality and invalid durations from their averages', () => {
  const beforeMidnight = sleep('first', { timezone: 'Asia/Shanghai', fellAsleepAt: '2026-11-11T15:30:00Z', wokeAt: '2026-11-11T23:30:00Z', awakeMinutes: 30, quality: 4 });
  const afterMidnight = sleep('second', { timezone: 'Asia/Shanghai', fellAsleepAt: '2026-11-12T16:30:00Z', wokeAt: '2026-11-12T23:00:00Z' });
  assert.deepEqual(sleepRegularityStats([beforeMidnight, afterMidnight, sleep('invalid', { awakeMinutes: 500, quality: 1 })]), {
    sampleCount: 2, qualitySampleCount: 1, averageBedtime: '00:00', averageWakeTime: '07:15',
    bedtimeVariabilityMinutes: 30, averageSleepMinutes: 420, averageQuality: 4,
  });
  assert.deepEqual(sleepRegularityStats([]), { sampleCount: 0, qualitySampleCount: 0, averageBedtime: null, averageWakeTime: null,
    bedtimeVariabilityMinutes: null, averageSleepMinutes: null, averageQuality: null });
  assert.equal(sleepRegularityStats([beforeMidnight]).bedtimeVariabilityMinutes, 0);
  const opposite = sleep('opposite', { timezone: 'Asia/Shanghai', fellAsleepAt: '2026-11-12T03:30:00Z', wokeAt: '2026-11-12T11:30:00Z' });
  assert.equal(sleepRegularityStats([beforeMidnight, opposite]).averageBedtime, null);
});
