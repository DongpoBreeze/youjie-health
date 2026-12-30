import { calculateMealNutrition as calculateSharedMealNutrition } from '../shared/nutrition.mjs';
import type { NutritionCalculationOptions } from '../shared/nutrition.mjs';
import type { MealAnalysis } from './types';

export function calculateMealNutrition(
  recognition: MealAnalysis,
  mode: NonNullable<NutritionCalculationOptions['mode']> = 'reference-quantity-v1',
  options: Omit<NutritionCalculationOptions, 'mode'> = {},
): MealAnalysis {
  const input = {
    foodName: recognition.foodName,
    components: (recognition.components ?? []).map(({ eatenFraction: _eaten, edibleFraction: _edible, ...component }) => ({
      ...component, grams: null, quantitySource: 'unknown' as const, consumedFraction: null,
    })),
    unresolved: recognition.unresolved ?? [],
    assumptions: recognition.assumptions,
    advice: recognition.advice,
    ...(recognition.confidence === undefined ? {} : { confidence: recognition.confidence }),
    ...(recognition.nutritionSource === undefined ? {} : { nutritionSource: recognition.nutritionSource }),
  };
  return calculateSharedMealNutrition(input, undefined, { ...options, mode });
}
