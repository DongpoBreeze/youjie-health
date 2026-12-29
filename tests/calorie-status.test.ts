import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCalorieTarget } from '../src/calorie-status';
import { todayFocusMessage } from '../src/domain';
import { emptyData, type MealRecord, type SleepRecord } from '../src/types';

test('missing and invalid targets take precedence over the calorie range', () => {
  for (const target of [null, 0, -1, NaN, Infinity]) {
    const result = evaluateCalorieTarget({ min: 500, max: 1000 }, target);
    assert.equal(result.state, 'no-target');
    assert.equal(result.target, null);
    assert.equal(result.midpoint, 750);
    assert.equal(result.percentLabel, '—');
    assert.equal(result.barMinRatio, null);
    assert.equal(result.barMaxRatio, null);
  }
  assert.equal(evaluateCalorieTarget(null, null).state, 'no-target');
});

test('missing, non-finite, negative and reversed calorie ranges are unknown', () => {
  const ranges = [null, { min: NaN, max: 100 }, { min: 0, max: Infinity }, { min: -1, max: 100 }, { min: 250, max: 200 }];
  for (const range of ranges) {
    const result = evaluateCalorieTarget(range, 1000);
    assert.equal(result.state, 'unknown');
    assert.equal(result.range, null);
    assert.equal(result.midpoint, null);
    assert.equal(result.percent, null);
    assert.equal(result.barMinRatio, null);
    assert.equal(result.barMaxRatio, null);
    assert.equal(result.barTargetPosition, 0.8);
  }
});

test('within uses the midpoint for remaining calories and preserves the full interval on the bar', () => {
  const result = evaluateCalorieTarget({ min: 250, max: 750 }, 1000);
  assert.equal(result.state, 'within');
  assert.equal(result.incomplete, false);
  assert.equal(result.midpoint, 500);
  assert.equal(result.percent, 50);
  assert.equal(result.percentLabel, '50%');
  assert.equal(result.remaining, 500);
  assert.equal(result.overBy, null);
  assert.equal(result.deltaLabel, '还剩 500 kcal');
  assert.equal(result.barMinRatio, 0.2);
  assert.equal(Math.round(result.barMaxRatio! * 100), 60);
  assert.equal(evaluateCalorieTarget({ min: 0, max: 0 }, 1000).percentLabel, '0%');
});

test('the upper endpoint can equal the target and an exact target is within', () => {
  const result = evaluateCalorieTarget({ min: 500, max: 1000 }, 1000);
  assert.equal(result.state, 'within');
  assert.equal(result.barMaxRatio, result.barTargetPosition);
  assert.equal(result.remaining, 250);
  const exact = evaluateCalorieTarget({ min: 1000, max: 1000 }, 1000);
  assert.equal(exact.state, 'within');
  assert.equal(exact.remaining, 0);
  assert.equal(exact.deltaLabel, '已达目标');
});

test('an incomplete range at or below target is described as a known subtotal', () => {
  const result = evaluateCalorieTarget({ min: 1000, max: 1000 }, 1000, true);
  assert.equal(result.state, 'within');
  assert.equal(result.incomplete, true);
  assert.equal(result.deltaLabel, '已知小计未超');
  assert.equal(result.remaining, 0);
  assert.equal(evaluateCalorieTarget(null, 1000, true).incomplete, true);
});

test('a nonzero calorie difference that rounds to zero uses verbal guidance', () => {
  const nearBelow = evaluateCalorieTarget({ min: 1999.5, max: 1999.9 }, 2000);
  assert.equal(nearBelow.state, 'within');
  assert.equal(nearBelow.midpoint, 1999.7);
  assert.equal(nearBelow.deltaLabel, '接近目标');
  assert.equal(evaluateCalorieTarget({ min: 1999.5, max: 1999.5 }, 2000).deltaLabel, '还剩 1 kcal');

  const nearAbove = evaluateCalorieTarget({ min: 2050.3, max: 2100 }, 2050);
  assert.equal(nearAbove.state, 'over');
  assert.equal(nearAbove.deltaLabel, '至少超出不足 1 kcal');
  assert.equal(evaluateCalorieTarget({ min: 2050.5, max: 2100 }, 2050).deltaLabel, '至少超出 1 kcal');
});

test('a range crossing the target stays uncertain even when its lower endpoint equals the target', () => {
  for (const min of [900, 1000]) {
    const result = evaluateCalorieTarget({ min, max: 1100 }, 1000);
    assert.equal(result.state, 'crossing');
    assert.equal(result.deltaLabel, '可能超出目标');
    assert.equal(result.remaining, null);
    assert.equal(result.overBy, null);
    assert.ok(result.barMinRatio! <= result.barTargetPosition);
    assert.ok(result.barMaxRatio! > result.barTargetPosition);
  }
});

test('over reports the rounded lower-bound excess and caps only the bar at 125% of target', () => {
  const result = evaluateCalorieTarget({ min: 1119.6, max: 1600 }, 1000, true);
  assert.equal(result.state, 'over');
  assert.equal(result.incomplete, true);
  assert.equal(result.overBy, 120);
  assert.equal(result.deltaLabel, '至少超出 120 kcal');
  assert.equal(result.percentLabel, '136%');
  assert.ok(result.barMinRatio! < 1);
  assert.equal(result.barMaxRatio, 1);
  const edge = evaluateCalorieTarget({ min: 1250, max: 1250 }, 1000);
  assert.equal(edge.barMinRatio, 1);
  assert.equal(edge.barMaxRatio, 1);
  assert.equal(edge.percentLabel, '125%');
  const clipped = evaluateCalorieTarget({ min: 1600, max: 1800 }, 1000);
  assert.equal(clipped.barMinRatio, 1);
  assert.equal(clipped.barMaxRatio, 1);
  assert.equal(clipped.overBy, 600);
  assert.equal(clipped.percentLabel, '170%');
});

test('daily focus reports the lower bound and uses the 10% buffer to schedule the message', () => {
  const date = '2026-11-12';
  const at = `${date}T07:30:00Z`;
  const meal: MealRecord = {
    id: 'meal', type: 'meal', createdAt: at, occurredAt: at, timezone: 'UTC', mealType: '早餐',
    foodName: '早餐', portion: '', note: '', source: 'manual', estimateStatus: 'unknown',
    analyses: [{
      id: 'version', model: 'fixture', createdAt: at, sourceVersion: 1, analysis: {
        status: 'estimated', foodName: '早餐', calories: { min: 1050, max: 1400 },
        protein: null, carbs: null, fat: null, assumptions: [], advice: '',
      },
    }],
  };
  const sleep: SleepRecord = {
    id: 'sleep', type: 'sleep', createdAt: at, occurredAt: at, timezone: 'UTC',
    fellAsleepAt: `${date}T00:00:00Z`, wokeAt: at, awakeMinutes: null, note: '',
  };
  const data = { ...emptyData(), profile: { calorieTarget: 1000 }, meals: [meal] };
  assert.match(todayFocusMessage(data, date), /补充睡眠记录/);
  assert.match(todayFocusMessage({ ...data, sleeps: [{ ...sleep, awakeMinutes: 150 }] }, date), /睡眠偏短/);
  assert.match(todayFocusMessage({ ...data, sleeps: [sleep] }, date), /至少超出 50 kcal/);
  assert.match(todayFocusMessage({ ...data, profile: { calorieTarget: 900 }, sleeps: [sleep] }, date), /至少超出 150 kcal/);
  const exactSubKcalMeal: MealRecord = {
    ...meal,
    analyses: [{
      id: 'version-sub-kcal', model: 'fixture', createdAt: at, sourceVersion: 1, analysis: {
        status: 'estimated', foodName: '早餐', calories: { min: 2050.3, max: 2050.3 },
        protein: null, carbs: null, fat: null, assumptions: [], advice: '',
      },
    }],
  };
  assert.match(
    todayFocusMessage({ ...emptyData(), profile: { calorieTarget: 2050 }, meals: [exactSubKcalMeal], sleeps: [sleep] }, date),
    /已略微超出目标（不足 1 kcal）/,
  );
});
