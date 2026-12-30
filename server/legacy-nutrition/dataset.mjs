import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const datasetDirectory = fileURLToPath(new URL('.', import.meta.url));
export const LEGACY_NUTRITION_SOURCE_FILES = Object.freeze([
  'server/legacy-nutrition/usda-sr-legacy.json',
  'server/legacy-nutrition/category-ranges.json',
]);

export function readLegacyNutritionDataset(directory = datasetDirectory) {
  const usda = JSON.parse(readFileSync(join(directory, 'usda-sr-legacy.json'), 'utf8'));
  const { categories, aliases, householdMeasures } = JSON.parse(readFileSync(join(directory, 'category-ranges.json'), 'utf8'));
  return { ...usda, categories, aliases, householdMeasures };
}

export const nutritionDataset = readLegacyNutritionDataset();

/** @returns {{ foods: NonNullable<Parameters<typeof import('../../shared/nutrition.mjs').mealRecognitionInstructions>[1]>, categoryIds: string[] }} */
export function legacyMealPromptCatalog(dataset = nutritionDataset) {
  return { foods: dataset.foods, categoryIds: Object.keys(dataset.categories) };
}
