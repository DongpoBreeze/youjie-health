import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackupArchive, parseBackupArchive, validateAppData } from '../src/backup';
import { evaluateCalorieTarget } from '../src/calorie-status';
import { buildDemoAppData, hasDemoData, hasOnlyEmptyData } from '../src/demo-data';
import { mealNutritionStatus, recordLocalDate, sessionProgressionSummary } from '../src/domain';
import { formatStorageBytes } from '../src/storage-web';
import { emptyData } from '../src/types';

test('demo dataset validates cleanly, provides real progression & nutrition, and round-trips through ZIP backup', async () => {
  const fresh = emptyData();
  assert.equal(hasOnlyEmptyData(fresh), true);
  assert.equal(hasDemoData(fresh), false);

  const anchor = new Date(2026, 11, 29, 14, 0, 0);
  const demo = buildDemoAppData(anchor);
  assert.equal(hasOnlyEmptyData(demo), false);
  assert.equal(hasDemoData(demo), true);

  const validated = validateAppData(demo);
  assert.ok(validated.meals.length >= 7);
  assert.ok(validated.trainings.length >= 4);
  assert.ok(validated.sleeps.length >= 7);
  assert.ok((validated.weights?.length ?? 0) >= 5);
  assert.ok((validated.workoutTemplates?.length ?? 0) >= 2);
  assert.ok(validated.summaries.length >= 1);

  // Today's reviewed meals carry known nutrition estimates without missing values
  const lunch = validated.meals.find((m) => m.id === 'demo-meal-0-lunch');
  assert.ok(lunch);
  assert.equal(lunch.analyses?.length, 2);
  const lunchStatus = mealNutritionStatus(lunch);
  assert.ok(lunchStatus.calories && lunchStatus.calories.min > 400);
  assert.ok(lunchStatus.protein && lunchStatus.protein.min > 40);

  // Today's pull session yields real per-exercise progression feedback against prior history
  const todayPull = validated.trainings.find((t) => t.id === 'demo-training-0');
  assert.ok(todayPull);
  const progression = sessionProgressionSummary(todayPull, validated.trainings);
  assert.equal(progression.items.length, 3);
  assert.equal(progression.items.some((item) => item.status === 'increase-weight'), true);

  // ZIP backup round-trip preserves everything intact
  const bytes = await createBackupArchive(validated, []);
  const restored = await parseBackupArchive(bytes);
  assert.equal(restored.data.meals.length, validated.meals.length);
  assert.equal(restored.data.trainings.length, validated.trainings.length);
  assert.equal(restored.data.weights?.length, validated.weights?.length);
});

test('formatStorageBytes formats human-readable storage sizes', () => {
  assert.equal(formatStorageBytes(0), '0 B');
  assert.equal(formatStorageBytes(512), '512 B');
  assert.equal(formatStorageBytes(1536), '1.5 KB');
  assert.equal(formatStorageBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatStorageBytes(2.25 * 1024 * 1024 * 1024), '2.25 GB');
});

test('the demo gathering day remains over target with the 5% tolerance', () => {
  const demo = buildDemoAppData(new Date(2026, 11, 29, 14));
  const gathering = demo.meals.find((meal) => meal.id === 'demo-meal-2-all');
  assert.ok(gathering);
  assert.equal(gathering.note, '周末聚餐略超预算，趋势图会标注超出提醒');
  const day = recordLocalDate(gathering);
  const total = { min: 0, max: 0 };
  for (const meal of demo.meals.filter((meal) => recordLocalDate(meal) === day)) {
    const { calories } = mealNutritionStatus(meal);
    assert.ok(calories);
    total.min += calories.min;
    total.max += calories.max;
  }
  assert.deepEqual(total, { min: 2180, max: 2180 });
  assert.equal(demo.profile.calorieTarget, 1950);
  const evaluation = evaluateCalorieTarget(total, demo.profile.calorieTarget);
  assert.equal(evaluation.state, 'over');
  assert.equal(evaluation.overBy, 230);
  assert.equal(evaluation.percentLabel, '111.8%');
});
