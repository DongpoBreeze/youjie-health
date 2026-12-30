import { calculateMealNutrition, hasMealIdentityConflict, validateMealRecognition } from '../shared/nutrition.mjs';
import { resolveDiagnosticHouseholdMeasure } from './legacy-nutrition/calculate.mjs';
import { nutritionDataset } from './legacy-nutrition/dataset.mjs';

export { nutritionDataset };
export const nutritionCatalog = nutritionDataset.foods.map(({ id, label, aliases, description, preparation }) => ({ id, label, aliases, description, preparation }));
const allowed = new Set(nutritionCatalog.map((food) => food.id));

export function analyseRecognition(value, { provenance } = {}) {
  const recognition = validateMealRecognition(value);
  if (recognition.components.some((component) => component.foodId !== null && !allowed.has(component.foodId)
    || component.candidates?.some((candidate) => candidate.foodId !== null && !allowed.has(candidate.foodId)))) {
    throw new TypeError('Unlisted nutrition candidate.');
  }
  const components = recognition.components.map((component) => {
    if (component.foodId === null || !hasMealIdentityConflict(component)) return component;
    return { ...component, foodId: null };
  });
  const analysis = calculateMealNutrition({ ...recognition, components }, undefined, { mode: 'ai-per100g-v3', provenance });
  return { ...analysis, components: analysis.components.map((component) => ({
    ...component, householdMeasure: resolveDiagnosticHouseholdMeasure(component),
  })) };
}
