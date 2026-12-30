import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateMealNutrition, resolveStoredHouseholdMeasure } from '../shared/nutrition.mjs';
import { createBackupArchive, parseBackupArchive } from '../src/backup';
import { LEGACY_UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTION, mealNutritionStatus, type MealNutritionStatus } from '../src/domain';
import { buildMealReviewAnalysis, createMealReviewRows } from '../src/meal-review';
import { mealAnalysisSchema } from '../src/nutrition-schema';
import { emptyData, type MealAnalysis, type MealRecord } from '../src/types';

const fixture = JSON.parse(readFileSync('tests/fixtures/legacy-nutrition-snapshots.json', 'utf8')) as {
  generatedAt: string;
  legacyUnconfirmedAssumption: string;
  meals: MealRecord[];
  expected: Record<string, MealNutritionStatus>;
};
const latest = (meal: MealRecord) => meal.analyses!.at(-1)!.analysis;
const nutrients = ({ calories, protein, carbs, fat }: MealAnalysis) => ({ calories, protein, carbs, fat });

test('all four frozen v0.2.0 meals retain exact nutrition status through strict parsing and ZIP backup', async () => {
  assert.equal(fixture.meals.length, 4);
  assert.equal(fixture.legacyUnconfirmedAssumption, LEGACY_UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTION);
  for (const meal of fixture.meals) {
    for (const version of meal.analyses!) mealAnalysisSchema.parse(version.analysis);
    assert.deepEqual(mealNutritionStatus(meal), fixture.expected[meal.id], meal.id);
  }
  const restored = await parseBackupArchive(await createBackupArchive(
    { ...emptyData(), meals: fixture.meals }, [], fixture.generatedAt,
  ));
  assert.deepEqual(restored.data.meals.map(({ id }) => id), fixture.meals.map(({ id }) => id));
  for (const [index, meal] of restored.data.meals.entries()) {
    assert.deepEqual(meal.analyses, fixture.meals[index].analyses, meal.id);
    assert.deepEqual(mealNutritionStatus(meal), fixture.expected[meal.id], meal.id);
  }
});

test('legacy household snapshots replay offline and open as grams with their origins intact', () => {
  const cases = [
    { id: 'legacy-user-quantity-v2', label: '熟米饭', quantity: '150', mode: 'reference-quantity-v1' },
    { id: 'legacy-ai-v3-estimated', label: '水煮蛋', quantity: '50', mode: 'ai-per100g-v3' },
    { id: 'legacy-manual-suggested', label: '水煮蛋', quantity: '50', mode: 'ai-per100g-v3' },
  ] as const;
  for (const { id, label, quantity, mode } of cases) {
    const saved = latest(fixture.meals.find((meal) => meal.id === id)!);
    const rows = createMealReviewRows(saved);
    const row = rows.find((item) => item.label === label)!;
    assert.equal(row.quantity, quantity, id);
    assert.equal(row.quantityUnit, 'g', id);
    assert.equal(row.quantityOrigin, 'user', id);
    assert.equal(row.quantityEdited, true, id);
    const replayed = calculateMealNutrition({
      ...saved, components: saved.components!, unresolved: saved.unresolved ?? [],
    }, undefined, { mode });
    const estimatedMeal = fixture.meals.find((meal) => meal.id === 'legacy-ai-v3-estimated')!;
    const expected = id === 'legacy-manual-suggested' ? latest(estimatedMeal) : saved;
    assert.deepEqual(nutrients(replayed), nutrients(expected), id);
    assert.deepEqual(nutrients(buildMealReviewAnalysis(saved, rows)), nutrients(expected), id);
    assert.deepEqual(replayed.components!.find((item) => item.label === label)!.userQuantity, row.component.userQuantity);
    assert.equal(resolveStoredHouseholdMeasure(row.component)?.grams, id === 'legacy-user-quantity-v2' ? 100 : 50);
  }
  const photographed = latest(fixture.meals.find((meal) => meal.id === 'legacy-ingredient-v1')!);
  assert.ok(createMealReviewRows(photographed).every(({ quantity }) => quantity === ''));
});
