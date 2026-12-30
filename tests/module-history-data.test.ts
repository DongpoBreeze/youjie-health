import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCalorieTarget } from '../src/calorie-status';
import { sleepRegularityStats } from '../src/domain';
import type { MealAnalysis, MealRecord, SleepRecord, TrainingExercise, TrainingRecord, WeightRecord } from '../src/types';
import {
  effectiveExercise, exerciseHistoryInsight, exerciseNameKey, exerciseVolume, groupHistory,
  historyMatchesSearch, historyMealNutrition, historyRecordDate, historyTimeLabel, inHistoryRange,
  mealHistoryPhotoUris, mealHistoryStats, sleepHistoryHours, sleepHistoryTimeline, sortHistory,
  trainingActionOptions, trainingHistoryStats, trainingMatchesAction,
} from '../src/ui/module-history-data';
import { buildMealTrend, buildWeightTrend, rollingWeightAverageLabel } from '../src/ui/trends-data';

const at = '2026-12-01T12:00:00Z';
const range = (value: number) => ({ min: value, max: value });

function meal(id: string, changes: Partial<MealRecord> = {}): MealRecord {
  return { id, type: 'meal', createdAt: at, occurredAt: at, timezone: 'UTC', mealType: '午餐', foodName: '鸡肉饭',
    portion: '', note: '', source: 'manual', estimateStatus: 'unknown', ...changes };
}

function analysedMeal(id: string, changes: Partial<MealAnalysis> = {}): MealRecord {
  return meal(id, { analyses: [{ id: `${id}-analysis`, createdAt: at, sourceVersion: 1, model: 'fixture', analysis: {
    status: 'estimated', foodName: '鸡肉饭', calories: range(600), protein: range(30), carbs: range(70), fat: range(20),
    assumptions: [], advice: '', ...changes,
  } }] });
}

function exercise(name = '卧推', changes: Partial<TrainingExercise> = {}): TrainingExercise {
  return { name, sets: [12, 12, 12].map((reps) => ({ reps, weight: 20, unit: 'kg' })),
    weightBasis: 'total', targetSets: 3, targetMin: 8, targetMax: 12, increment: 2, ...changes };
}

function training(id: string, occurredAt = at, item = exercise(), changes: Partial<TrainingRecord> = {}): TrainingRecord {
  return { id, type: 'training', createdAt: occurredAt, occurredAt, timezone: 'UTC', exercise: '推日',
    exercises: [item], sets: item.sets, note: '', pain: 'no', controlled: 'yes', rir: '2', ...changes };
}

function sleep(id: string, changes: Partial<SleepRecord> = {}): SleepRecord {
  return { id, type: 'sleep', occurredAt: at, createdAt: at, timezone: 'UTC',
    fellAsleepAt: '2026-11-30T23:00:00Z', wokeAt: '2026-12-01T07:00:00Z', awakeMinutes: null, note: '', ...changes };
}

test('recent history windows use inclusive calendar days, saved time zones and the sleep wake date', () => {
  assert.equal(inHistoryRange(meal('start', { occurredAt: '2026-11-25T00:00:00Z' }), 7, '2026-12-01'), true);
  assert.equal(inHistoryRange(meal('too-old', { occurredAt: '2026-11-24T23:59:59Z' }), 7, '2026-12-01'), false);
  assert.equal(inHistoryRange(meal('30-start', { occurredAt: '2026-11-02T00:00:00Z' }), 30, '2026-12-01'), true);
  assert.equal(inHistoryRange(meal('future', { occurredAt: '2026-12-02T00:00:00Z' }), 7, '2026-12-01'), false);
  const tokyo = meal('tokyo', { occurredAt: '2026-11-30T23:30:00Z', timezone: 'Asia/Tokyo' });
  assert.equal(historyRecordDate(tokyo), '2026-12-01');
  assert.equal(inHistoryRange(tokyo, 7, '2026-12-01'), true);
  assert.equal(historyRecordDate(sleep('wake-day', { occurredAt: '2026-11-24T12:00:00Z' })), '2026-12-01');
  assert.equal(historyRecordDate(meal('broken', { occurredAt: 'broken' })), null);
  assert.equal(inHistoryRange(meal('broken', { occurredAt: 'broken' }), 7, '2026-12-01'), false);
  assert.equal(inHistoryRange(meal('broken', { occurredAt: 'broken' }), 'all', '2026-12-01'), true);
});

test('date grouping merges interleaved saved time zones without mutating input order', () => {
  const records = [
    meal('earlier', { occurredAt: '2026-11-30T22:00:00Z', timezone: 'Asia/Tokyo' }),
    meal('later', { occurredAt: '2026-11-30T23:00:00Z', timezone: 'America/New_York' }),
    meal('latest', { occurredAt: '2026-12-01T01:00:00Z', timezone: 'Asia/Tokyo' }),
    meal('bad-date', { occurredAt: '' }),
  ];
  const sorted = sortHistory(records);
  assert.deepEqual(sorted.map((item) => item.id), ['latest', 'later', 'earlier', 'bad-date']);
  const grouped = groupHistory(sorted);
  assert.deepEqual(grouped.map(([date, items]) => [date, items.map((item) => item.id)]), [
    ['2026-12-01', ['latest', 'earlier']], ['2026-11-30', ['later']], ['unknown', ['bad-date']],
  ]);
  assert.equal(records[0].id, 'earlier');
});

test('meal daily averages exclude unknown-only dates and use independent macro samples', () => {
  const records = [
    analysedMeal('first', { calories: { min: 400, max: 600 }, protein: range(20), carbs: null, fat: null }),
    analysedMeal('second', { calories: range(300), protein: null, carbs: range(40), fat: null }),
    { ...analysedMeal('another-day', { calories: range(1000), protein: null, carbs: range(100), fat: range(30) }), occurredAt: '2026-11-30T12:00:00Z' },
    meal('no-nutrition', { occurredAt: '2026-11-29T12:00:00Z' }),
  ];
  const stats = mealHistoryStats(records);
  assert.equal(stats.days, 3);
  assert.equal(stats.meals, 4);
  assert.deepEqual(stats.averages.calories, { days: 2, range: { min: 850, max: 950 } });
  assert.deepEqual(stats.averages.protein, { days: 1, range: range(20) });
  assert.deepEqual(stats.averages.carbs, { days: 2, range: range(70) });
  assert.deepEqual(stats.averages.fat, { days: 1, range: range(30) });
  assert.equal(stats.incompleteMeals, 4);
  assert.equal(stats.caloriesIncomplete, true);
  assert.equal(mealHistoryStats([meal('only-unknown')]).averages.calories.range, null);
});

test('valid zero calories are counted; invalid nutrition and stale analysis never become zeros', () => {
  const zero = analysedMeal('zero', { calories: range(0) });
  const broken = analysedMeal('broken', { calories: range(-5), fat: { min: 10, max: 2 } });
  const stale = { ...analysedMeal('stale'), revision: 2 };
  assert.equal(historyMealNutrition(zero).needsAttention, false);
  assert.deepEqual(mealHistoryStats([zero]).averages.calories, { days: 1, range: range(0) });
  assert.equal(historyMealNutrition(broken).calories, null);
  assert.equal(historyMealNutrition(broken).fat, null);
  assert.equal(historyMealNutrition(stale).hasAnyNutrient, false);
  assert.equal(historyMealNutrition(stale).needsAttention, true);
});

test('history compares the daily calorie range and flags only gaps that affect calories', () => {
  const crossing = analysedMeal('crossing', { calories: { min: 1800, max: 2400 }, protein: null });
  const complete = mealHistoryStats([crossing]);
  assert.equal(complete.incompleteMeals, 1);
  assert.equal(complete.caloriesIncomplete, false);
  assert.equal(evaluateCalorieTarget(complete.averages.calories.range, 2000, complete.caloriesIncomplete).state, 'crossing');

  const partial = mealHistoryStats([crossing, meal('unknown')]);
  assert.equal(partial.caloriesIncomplete, true);
  assert.deepEqual(partial.averages.calories, complete.averages.calories);
  assert.equal(evaluateCalorieTarget(partial.averages.calories.range, 2400, partial.caloriesIncomplete).deltaLabel, '已知小计未超');
  assert.equal(mealHistoryStats([meal('undated', { occurredAt: '' }), crossing]).caloriesIncomplete, false);
});

test('trend calorie bars distinguish crossing, strict overage, missing and partial daily totals', () => {
  const dates = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'];
  const records = [
    analysedMeal('within', { calories: { min: 1500, max: 2000 } }),
    { ...analysedMeal('first', { calories: { min: 1000, max: 1200 } }), occurredAt: '2026-11-30T12:00:00Z' },
    { ...analysedMeal('second', { calories: { min: 1000, max: 1200 } }), occurredAt: '2026-11-30T12:00:00Z' },
    { ...analysedMeal('over', { calories: { min: 2101, max: 2300 } }), occurredAt: '2026-11-29T12:00:00Z' },
    meal('partial-unknown', { occurredAt: '2026-11-29T14:00:00Z' }),
    meal('unknown', { occurredAt: '2026-11-28T12:00:00Z' }),
  ];
  const trend = buildMealTrend(records, dates, 'calories', 2000);
  assert.deepEqual(trend.points.map(({ state, value, calorieTargetState }) => [state, value, calorieTargetState]), [
    ['unlogged', null, 'unknown'],
    ['unknown', null, 'unknown'],
    ['value', 2200.5, 'over'],
    ['value', 2200, 'crossing'],
    ['value', 1750, 'within'],
  ]);
  assert.equal(trend.overTargetDays, 1);
  assert.equal(trend.partialDays, 1);
  assert.equal(buildMealTrend(records, dates, 'calories').points[2].calorieTargetState, 'no-target');
  assert.equal(buildMealTrend(records, dates, 'protein', 2000).overTargetDays, 0);
});

test('meal trends keep today on the chart and exclude it from each daily mean when another day has a value', () => {
  const today = '2026-12-01';
  const dates = ['2026-11-29', '2026-11-30', today];
  const recent = analysedMeal('today', { calories: range(200), protein: range(10) });
  const prior = { ...analysedMeal('earlier', { calories: range(1600), protein: null }), occurredAt: '2026-11-30T12:00:00Z' };
  const options = { excludeDate: today };
  const trend = buildMealTrend([recent, prior], dates, 'calories', null, options);
  assert.deepEqual(trend.points.map((point) => point.value), [null, 1600, 200]);
  assert.equal(trend.validDays, 2);
  assert.equal(trend.mean, 1600);
  assert.equal(trend.meanDays, 1);
  assert.equal(trend.excludesToday, true);

  const protein = buildMealTrend([recent, prior], dates, 'protein', null, options);
  assert.equal(protein.mean, 10);
  assert.equal(protein.meanDays, 1);
  assert.equal(protein.excludesToday, false);
  assert.equal(buildMealTrend([recent, prior], dates, 'calories').mean, 900);

  const history = mealHistoryStats([recent, prior], options);
  assert.deepEqual(history.averages.calories, { days: 1, range: range(1600) });
  assert.deepEqual(history.averages.protein, { days: 1, range: range(10) });
  assert.equal(history.excludesToday.has('calories'), true);
  assert.equal(history.excludesToday.has('protein'), false);
  assert.equal(history.meals, 2);
});

test('pure and mixed suggested quantities count as over target only when confirmed calories alone exceed the threshold', () => {
  const suggested = analysedMeal('pure', {
    status: 'approximate',
    calories: range(2200),
    nutritionSource: { provider: 'model', method: 'ai-per100g-v3' },
    coverage: { total: 1, counted: 1, matched: 1, unknownLabels: [] },
    components: [{ label: '鸡肉饭', foodId: null, grams: null, uncertainty: [], userQuantity: { amount: 220, unit: 'g', origin: 'estimated' } }],
  });
  const confirmed = { ...analysedMeal('confirmed', { calories: range(2200) }), occurredAt: '2026-11-29T12:00:00Z' };
  const mixedDay = '2026-11-30T12:00:00Z';
  const belowThreshold = [
    { ...suggested, occurredAt: mixedDay, analyses: suggested.analyses!.map((version) => ({
      ...version, analysis: { ...version.analysis, calories: range(1200) },
    })) },
    { ...analysedMeal('mixed-confirmed-below', { calories: range(1200) }), occurredAt: mixedDay },
  ];
  const overThreshold = [
    { ...suggested, id: 'mixed-suggested-over', occurredAt: confirmed.occurredAt, analyses: suggested.analyses!.map((version) => ({
      ...version, analysis: { ...version.analysis, calories: range(500) },
    })) },
    confirmed,
  ];
  const dates = ['2026-11-29', '2026-11-30', '2026-12-01'];
  const trend = buildMealTrend([suggested, ...belowThreshold, ...overThreshold], dates, 'calories', 2000);
  assert.deepEqual(trend.points.map((point) => point.calorieTargetState), ['over', 'crossing', 'crossing']);
  assert.deepEqual(trend.points.map((point) => point.value), [2700, 2400, 2200]);
  assert.equal(trend.overTargetDays, 1);
  assert.equal(trend.points.at(-1)?.calorieTargetLabel, '含按常规份量预填，待核对克数');
  for (const [records, confirmedMinCalories, state] of [
    [belowThreshold, 1200, 'crossing'], [overThreshold, 2200, 'over'],
    [[...belowThreshold, ...overThreshold], 1700, 'crossing'],
  ] as const) {
    const stats = mealHistoryStats(records);
    assert.equal(stats.confirmedMinCalories, confirmedMinCalories);
    assert.equal(evaluateCalorieTarget(stats.averages.calories.range, 2000, stats.caloriesIncomplete, stats).state, state);
  }

  const withFallback = mealHistoryStats([suggested], { excludeDate: '2026-12-01' });
  assert.equal(withFallback.unconfirmedOnly, true);
  assert.equal(withFallback.hasSuggestedOnly, true);
  assert.equal(withFallback.incompleteMeals, 1);
  assert.equal(evaluateCalorieTarget(withFallback.averages.calories.range, 2000, withFallback.caloriesIncomplete, withFallback).state, 'crossing');
  const completed = mealHistoryStats([suggested, confirmed], { excludeDate: '2026-12-01' });
  assert.equal(completed.hasSuggestedOnly, false);
  assert.equal(completed.confirmedMinCalories, 2200);
  assert.equal(evaluateCalorieTarget(completed.averages.calories.range, 2000, completed.caloriesIncomplete, completed).state, 'over');
});

test('weight trend compares two adjacent seven-day windows with one latest measurement per calendar day', () => {
  function weight(id: string, occurredAt: string, weightKg: number): WeightRecord {
    return { id, type: 'weight', occurredAt, createdAt: occurredAt, timezone: 'UTC', weightKg, note: '' };
  }
  const latest = weight('latest', at, 68);
  const dates = ['2026-11-25', '2026-12-01'];
  const trend = buildWeightTrend([
    latest,
    weight('recent-start', '2026-11-25T12:00:00Z', 70),
    weight('same-day-earlier', '2026-12-01T08:00:00Z', 80),
    weight('previous-end', '2026-11-24T12:00:00Z', 72),
    weight('previous-start', '2026-11-18T12:00:00Z', 74),
    weight('outside-both', '2026-11-17T12:00:00Z', 90),
    weight('invalid', '2026-12-02T12:00:00Z', -1),
  ], dates);
  assert.equal(trend.rolling7Mean, 69);
  assert.equal(trend.rolling7AnchorDate, '2026-12-01');
  assert.equal(rollingWeightAverageLabel(trend.rolling7AnchorDate, '2026-12-07'), '近 7 日均值');
  assert.equal(rollingWeightAverageLabel(trend.rolling7AnchorDate, '2026-12-08'), '截至 12-01 的 7 日均值');
  assert.equal(trend.previousRolling7Mean, 73);
  assert.equal(trend.rolling7Delta, -4);
  assert.equal(trend.rolling7Days, 2);
  assert.equal(trend.previousRolling7Days, 2);
  assert.equal(trend.points.length, 3);
  assert.equal(buildWeightTrend([latest], dates).rolling7Mean, 68);
  assert.equal(buildWeightTrend([latest], dates).previousRolling7Mean, null);
  assert.equal(buildWeightTrend([latest], dates).rolling7Delta, null);
  assert.equal(buildWeightTrend([], dates).rolling7Mean, null);
});

test('incomplete dishes remain partial even when all four nutrient subtotals have values', () => {
  const partial = analysedMeal('partial', {
    status: 'approximate', coverage: { total: 2, matched: 2, counted: 1, unknownLabels: [], missingQuantityLabels: ['汤'] },
    nutritionSource: { provider: 'model', method: 'ai-per100g-v3', coverage: 'incomplete' },
  });
  assert.equal(historyMealNutrition(partial).hasAnyNutrient, true);
  assert.equal(historyMealNutrition(partial).isIncomplete, true);
  assert.equal(historyMealNutrition(partial).needsAttention, true);
  assert.equal(mealHistoryStats([partial]).caloriesIncomplete, true);
  assert.deepEqual(historyMealNutrition(partial).missingLabels, ['汤']);
});

test('search includes current dish names, workout title, exercise and notes; old dish revisions stay out', () => {
  const record = analysedMeal('dishes', { components: [{ label: '三文鱼', foodId: null, grams: null, uncertainty: [], cookingMethod: '烤' }] });
  assert.equal(historyMatchesSearch(record, '三文鱼'), true);
  assert.equal(historyMatchesSearch({ ...record, note: '外食' }, '三文鱼 外食'), true);
  assert.equal(historyMatchesSearch({ ...record, revision: 2 }, '三文鱼'), false);
  assert.equal(historyMatchesSearch(training('session', at, exercise('  Pull-UP '), { note: '辅助带' }), 'pull-up 辅助带'), true);
  assert.equal(historyMatchesSearch(training('session'), '推日'), true);
  assert.equal(historyMatchesSearch(sleep('nap', { note: '午后补觉' }), '补觉'), true);
  assert.equal(historyMatchesSearch(meal('unrelated'), '三文鱼'), false);
});

test('photo count deduplicates the legacy alias, array mirrors and an after-photo URI', () => {
  assert.deepEqual(mealHistoryPhotoUris(meal('photos', {
    imageUri: 'file:///one.jpg', beforeImageUris: ['file:///one.jpg', 'file:///two.jpg'], afterImageUri: 'file:///three.jpg',
  })), ['file:///one.jpg', 'file:///two.jpg', 'file:///three.jpg']);
  assert.deepEqual(mealHistoryPhotoUris(meal('old', { afterImageUri: 'file:///after.jpg' })), ['file:///after.jpg']);
});

test('training volume converts pounds and separates load bases, bodyweight and cardio', () => {
  const session = training('mixed', at, exercise(), {
    exercises: [
      exercise('杠铃', { sets: [{ reps: 5, weight: 100, unit: 'lb' }, { reps: 50, weight: 200, unit: 'kg', isWarmup: true }] }),
      exercise('哑铃', { weightBasis: 'per-hand', sets: [{ reps: 10, weight: 20, unit: 'kg' }] }),
      exercise('引体', { weightBasis: 'bodyweight', sets: [{ reps: 12, weight: 0, unit: 'kg' }] }),
      exercise('旧记录', { weightBasis: undefined, sets: [{ reps: 8, weight: 10, unit: 'kg' }] }),
    ],
  });
  const stats = trainingHistoryStats([session, training('run', at, exercise(), { mode: 'cardio', durationMinutes: 30 }), training('walk', at, exercise(), { mode: 'cardio' })]);
  assert.equal(stats.workSetCount, 4);
  assert.equal(stats.strengthSessions, 1);
  assert.equal(stats.cardioSessions, 2);
  assert.equal(stats.cardioMinutes, 30);
  assert.equal(stats.missingCardioDuration, 1);
  assert.equal(stats.bodyweightReps, 12);
  assert.ok(Math.abs(stats.volumes.find((item) => item.basis === 'total')!.volumeKg - 226.796185) < 1e-6);
  assert.equal(stats.volumes.find((item) => item.basis === 'per-hand')!.volumeKg, 200);
  assert.equal(stats.volumes.find((item) => item.basis === undefined)!.volumeKg, 80);
});

test('legacy strength records use domain exercise fallback and keep record targets', () => {
  const record = training('old', at, exercise(), { exercises: undefined, exercise: '卧推', weightBasis: 'per-hand', targetMin: 8, targetMax: 12, targetSets: 3, increment: 2 });
  assert.equal(trainingHistoryStats([record]).workSetCount, 3);
  assert.deepEqual(trainingActionOptions([record]), [{ key: '卧推', name: '卧推', sessions: 1 }]);
  const effective = effectiveExercise(record, { name: '卧推', sets: record.sets });
  assert.equal(effective.weightBasis, 'per-hand');
  assert.equal(effective.increment, 2);
  assert.equal(effectiveExercise(record, { ...effective, increment: 0 }).increment, 0);
});

test('action chips match normalized action names and count each session once', () => {
  const record = training('one', at, exercise('  Pull-UP '), { exercises: [exercise('  Pull-UP '), exercise('pull-up')] });
  const records = [record, training('old', '2026-11-20T12:00:00Z', exercise('pull-UP')), training('cardio', at, exercise('Pull-UP'), { mode: 'cardio' })];
  assert.deepEqual(trainingActionOptions(records), [{ key: 'pull-up', name: 'Pull-UP', sessions: 2 }]);
  assert.equal(trainingMatchesAction(record, exerciseNameKey(' PULL-UP ')), true);
  assert.equal(trainingMatchesAction(record, 'push-up'), false);
  assert.equal(trainingMatchesAction(records[2], 'pull-up'), false);
});

test('recent selected action keeps all-time PR, excludes warmups and separates each load basis', () => {
  const recent = training('recent', at, exercise());
  const old = training('old-pr', '2026-10-01T12:00:00Z', exercise(' 卧推 ', {
    sets: [{ weight: 100, reps: 5, unit: 'kg', isWarmup: true }, { weight: 60, reps: 8, unit: 'lb' }],
  }));
  const perHand = training('hand', '2026-09-01T12:00:00Z', exercise('卧推', { weightBasis: 'per-hand', sets: [{ reps: 8, weight: 40, unit: 'kg' }] }));
  const insight = exerciseHistoryInsight('卧推', [recent], [old, perHand, recent])!;
  assert.equal(insight.latestRecord.id, 'recent');
  assert.equal(insight.prs.length, 2);
  assert.equal(insight.prs.find((pr) => pr.basis === 'total')!.recordId, 'old-pr');
  assert.ok(Math.abs(insight.prs.find((pr) => pr.basis === 'total')!.weightKg - 27.2155422) < 1e-6);
  assert.equal(insight.prs.find((pr) => pr.basis === 'per-hand')!.set.weight, 40);
  assert.equal(old.exercises![0].sets[0].isWarmup, true);
});

test('action insight uses domain previous performance and progression with feedback gates', () => {
  const old = training('prior', '2026-11-29T12:00:00Z', exercise('卧推', { sets: [10, 10, 10].map((reps) => ({ reps, weight: 20, unit: 'kg' })) }));
  const latest = training('latest');
  const insight = exerciseHistoryInsight('卧推', [latest], [latest, old])!;
  assert.equal(insight.previous!.recordId, 'prior');
  assert.deepEqual(insight.delta, { value: 120, percent: 20, unit: 'kg·次' });
  assert.equal(insight.advice.status, 'increase-weight');
  assert.match(insight.advice.nextHint, /22 kg/);
  const caution = exerciseHistoryInsight('卧推', [{ ...latest, pain: 'yes' }], [old, latest])!;
  assert.equal(caution.advice.status, 'caution');
  assert.doesNotMatch(caution.advice.nextHint, /22 kg/);
  const missing = exerciseHistoryInsight('卧推', [{ ...latest, rir: 'unknown' }], [old, latest])!;
  assert.equal(missing.advice.status, 'needs-info');
  assert.doesNotMatch(missing.advice.nextHint, /22 kg/);
});

test('cross-unit deltas normalize kg/lb while progression respects the original unit gate', () => {
  const old = training('prior', '2026-11-29T12:00:00Z', exercise('卧推', { sets: [{ weight: 100, reps: 10, unit: 'lb' }] }));
  const current = training('current', at, exercise('卧推', { sets: [{ weight: 50, reps: 10, unit: 'kg' }] }));
  const insight = exerciseHistoryInsight('卧推', [current], [old, current])!;
  assert.ok(Math.abs(insight.delta!.value - 46.40763) < 1e-6);
  assert.notEqual(insight.advice.status, 'increase-weight');
  const differentBasis = training('basis', at, exercise('卧推', { weightBasis: 'per-hand' }));
  assert.equal(exerciseHistoryInsight('卧推', [differentBasis], [old, differentBasis])!.delta, null);
  const missingBasis = training('basis', at, exercise('卧推', { weightBasis: undefined }));
  assert.equal(exerciseHistoryInsight('卧推', [missingBasis], [old, missingBasis])!.delta, null);
});

test('bodyweight PR and history delta use repetitions without inventing kilogram volume', () => {
  const old = training('prior', '2026-11-29T12:00:00Z', exercise('引体', { weightBasis: 'bodyweight', sets: [{ weight: 0, reps: 8, unit: 'kg' }] }));
  const current = training('current', at, exercise('引体', { weightBasis: 'bodyweight', sets: [{ weight: 0, reps: 10, unit: 'kg' }] }));
  const insight = exerciseHistoryInsight('引体', [current], [old, current])!;
  assert.equal(insight.prs[0].set.reps, 10);
  assert.deepEqual(insight.delta, { value: 2, percent: 25, unit: '次' });
  assert.equal(exerciseVolume(current.exercises![0]).volumeKg, null);
  assert.equal(trainingHistoryStats([current]).volumes.length, 0);
});

test('overnight timeline clips early and late sleep while preserving the full estimate', () => {
  const normal = sleepHistoryTimeline(sleep('normal'))!;
  assert.ok(Math.abs(normal.start - 1 / 6) < 1e-9);
  assert.ok(Math.abs(normal.end - 5 / 6) < 1e-9);
  assert.equal(normal.description, '');
  const clipped = sleep('long', { fellAsleepAt: '2026-11-30T19:00:00Z', wokeAt: '2026-12-01T11:00:00Z', awakeMinutes: 30 });
  const timeline = sleepHistoryTimeline(clipped)!;
  assert.equal(timeline.start, 0);
  assert.equal(timeline.end, 1);
  assert.equal(timeline.clippedStart, true);
  assert.equal(timeline.clippedEnd, true);
  assert.equal(sleepHistoryHours(clipped), 15.5);
  assert.match(timeline.description, /21:00 前.*09:00 后/);
});

test('daytime and invalid sleep never produce negative, overflowing or fabricated bars', () => {
  const daytime = sleep('nap', { fellAsleepAt: '2026-12-01T12:00:00Z', wokeAt: '2026-12-01T14:00:00Z' });
  const timeline = sleepHistoryTimeline(daytime)!;
  assert.equal(timeline.start, 1);
  assert.equal(timeline.end, 1);
  assert.equal(timeline.visible, false);
  assert.equal(sleepHistoryHours(daytime), 2);
  assert.equal(sleepHistoryTimeline(sleep('bad', { fellAsleepAt: '' })), null);
  assert.equal(sleepHistoryTimeline(sleep('bad-awake', { awakeMinutes: 600 })), null);
  assert.equal(sleepHistoryHours(sleep('backwards', { wokeAt: '2026-11-30T22:00:00Z' })), null);
});

test('sleep exact times and timeline follow saved timezone across DST, while duration uses elapsed time', () => {
  const record = sleep('dst', { timezone: 'Europe/Paris', fellAsleepAt: '2026-10-24T23:00:00Z', wokeAt: '2026-10-25T07:00:00Z' });
  assert.equal(historyTimeLabel(record.fellAsleepAt, record.timezone, true), '2026-10-25 01:00');
  assert.equal(historyTimeLabel(record.wokeAt, record.timezone, true), '2026-10-25 08:00');
  const timeline = sleepHistoryTimeline(record)!;
  assert.ok(Math.abs(timeline.start - 1 / 3) < 1e-9);
  assert.ok(Math.abs(timeline.end - 11 / 12) < 1e-9);
  assert.equal(sleepHistoryHours(record), 8);
});

test('sleep regularity uses circular midnight averages, independent quality counts and valid intervals', () => {
  const records = [
    sleep('before-midnight', { fellAsleepAt: '2026-11-29T23:30:00Z', wokeAt: '2026-11-30T07:30:00Z', quality: 4 }),
    sleep('after-midnight', { fellAsleepAt: '2026-12-01T00:30:00Z', wokeAt: '2026-12-01T08:30:00Z' }),
    sleep('broken', { fellAsleepAt: 'broken' }),
  ];
  const stats = sleepRegularityStats(records);
  assert.equal(stats.sampleCount, 2);
  assert.equal(stats.averageBedtime, '00:00');
  assert.equal(stats.averageWakeTime, '08:00');
  assert.ok(Math.abs(stats.bedtimeVariabilityMinutes! - 30) < 1e-9);
  assert.equal(stats.qualitySampleCount, 1);
  assert.equal(stats.averageQuality, 4);
  assert.equal(stats.averageSleepMinutes, 480);
});
