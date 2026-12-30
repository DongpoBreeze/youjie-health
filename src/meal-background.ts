import type { AnalysisVersion, AppData, MealRecord, Profile } from './types';
import { mealNutritionStatus, uid } from './domain';
import { applyEstimatedMealQuantities, buildMealReviewAnalysis, createMealReviewRows } from './meal-review';
import { LOCAL_REVIEW_MODEL, withPortionAssumption } from './meal-review-refresh';

export const BACKGROUND_MEAL_PLACEHOLDER_SUFFIX = '（AI 识别中…）';
export const BACKGROUND_MEAL_PENDING_SUFFIX = '（待识别）';

export type BackgroundMealAnalysisInput = Pick<AnalysisVersion, 'model' | 'createdAt' | 'stageCount' | 'analysis'>;

export type BackgroundMealAnalysisResult = {
  updated: MealRecord;
  estimatedCalories: number | null;
  autoEstimated: boolean;
  preservedConfirmedNutrition?: boolean;
  skippedReason?: 'stale_revision';
};

export function isBackgroundPlaceholderName(name: string): boolean {
  const mealTypes: MealRecord['mealType'][] = ['早餐', '午餐', '晚餐', '加餐'];
  return mealTypes.some((mealType) => name === `${mealType}${BACKGROUND_MEAL_PLACEHOLDER_SUFFIX}`
    || name === `${mealType}${BACKGROUND_MEAL_PENDING_SUFFIX}`);
}

export function buildBackgroundMealPlaceholderName(mealType: MealRecord['mealType']): string {
  return `${mealType}${BACKGROUND_MEAL_PLACEHOLDER_SUFFIX}`;
}

export function revertBackgroundMealPlaceholderName<T extends Pick<MealRecord, 'mealType' | 'foodName' | 'foodNameSource'>>(meal: T): T {
  if (meal.foodNameSource === 'user' || !meal.foodName.endsWith(BACKGROUND_MEAL_PLACEHOLDER_SUFFIX)
    || !isBackgroundPlaceholderName(meal.foodName)) return meal;
  return { ...meal, foodName: `${meal.mealType}${BACKGROUND_MEAL_PENDING_SUFFIX}` };
}

export function revertOrphanedBackgroundMealPlaceholders(data: AppData, activeIds: ReadonlySet<string>): { data: AppData; revertedCount: number } {
  let revertedCount = 0;
  const meals = data.meals.map((meal) => {
    if (activeIds.has(meal.id)) return meal;
    const reverted = revertBackgroundMealPlaceholderName(meal);
    if (reverted !== meal) revertedCount += 1;
    return reverted;
  });
  return { data: revertedCount > 0 ? { ...data, meals } : data, revertedCount };
}

export function applyBackgroundMealAnalysis(
  meal: MealRecord,
  rawResult: BackgroundMealAnalysisInput,
  profile: Profile,
  expectedRevision: number,
): BackgroundMealAnalysisResult {
  if ((meal.revision ?? 1) !== expectedRevision) {
    return { updated: meal, estimatedCalories: null, autoEstimated: false, skippedReason: 'stale_revision' };
  }

  const rawVersion = {
    id: uid(),
    model: rawResult.model,
    createdAt: rawResult.createdAt,
    ...(rawResult.stageCount === undefined ? {} : { stageCount: rawResult.stageCount }),
    sourceVersion: expectedRevision,
    analysis: rawResult.analysis,
  };
  const existing = meal.analyses ?? [];
  const existingStatus = mealNutritionStatus(meal);
  const hasConfirmedNutrition = existingStatus.hasAnyNutrient && !existingStatus.hasUnconfirmedSuggestedQuantity;
  if (hasConfirmedNutrition) {
    const latest = existing.at(-1);
    const analyses = latest?.sourceVersion === expectedRevision
      ? [...existing.slice(0, -1), rawVersion, latest]
      : [...existing, rawVersion];
    const recognizedName = rawResult.analysis.foodName.trim();
    const replaceName = isBackgroundPlaceholderName(meal.foodName) && Boolean(recognizedName);
    const updated: MealRecord = {
      ...meal,
      ...(replaceName ? { foodName: recognizedName, foodNameSource: 'analysis' as const } : {}),
      analyses,
      nutritionRevision: (meal.nutritionRevision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    return { updated, estimatedCalories: null, autoEstimated: false, preservedConfirmedNutrition: true };
  }

  let estimatedVersion: AnalysisVersion | undefined;
  let estimatedCalories: number | null = null;
  let reviewedFoodName = '';

  try {
    const rows = createMealReviewRows(rawResult.analysis);
    const estimatedRows = applyEstimatedMealQuantities(profile, meal.mealType, rawResult.analysis, rows, {
      preserveExistingEstimates: false,
    });
    const hasEstimatedQuantity = estimatedRows.some((row) => row.quantityOrigin === 'estimated' && row.quantity.trim());
    const reviewed = hasEstimatedQuantity ? withPortionAssumption(
      buildMealReviewAnalysis(rawResult.analysis, estimatedRows), profile, meal.mealType,
    ) : null;
    if (reviewed && reviewed.calories !== null) {
      estimatedVersion = {
        id: uid(),
        model: LOCAL_REVIEW_MODEL,
        createdAt: new Date().toISOString(),
        sourceVersion: expectedRevision,
        analysis: reviewed,
      };
      estimatedCalories = (reviewed.calories.min + reviewed.calories.max) / 2;
      reviewedFoodName = reviewed.foodName;
    }
  } catch {
    // Preserve the auditable model result when safe local estimation is unavailable.
  }

  const recognizedName = reviewedFoodName || rawResult.analysis.foodName;
  const replaceName = (meal.foodNameSource !== 'user' || isBackgroundPlaceholderName(meal.foodName))
    && Boolean(recognizedName.trim());
  const analyses = [...existing, rawVersion, ...(estimatedVersion ? [estimatedVersion] : [])];
  const updated: MealRecord = {
    ...meal,
    ...(replaceName ? { foodName: recognizedName, foodNameSource: 'analysis' as const } : {}),
    ...(estimatedVersion ? { estimate: undefined } : {}),
    estimateStatus: estimatedCalories !== null ? 'estimated' : meal.estimateStatus,
    nutritionRevision: (meal.nutritionRevision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
    analyses,
  };
  return { updated, estimatedCalories, autoEstimated: estimatedCalories !== null };
}
