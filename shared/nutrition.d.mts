import type { MealAnalysis, MealComponent, MealHouseholdMeasure, ModelNutritionEstimate, NutrientRange, NutrientRanges, NutritionSource } from '../src/types';
export type { ModelNutritionEstimate } from '../src/types';

/** Raw model estimates are transient; normalized analyses persist component.source. */
export type MealRecognitionComponent = Omit<MealComponent, 'grams'> & {
  grams?: NutrientRange | null;
  nutritionEstimate?: ModelNutritionEstimate;
};
export type NutritionProvenance = { model: string; reasoningEffort?: string; createdAt: string };
export type MealPromptProfile = 'current' | 'concise' | 'frontend';
export const PORTION_ROLES: readonly [
  'soup_drink', 'fruit', 'snack', 'bowl_meal', 'wrapped_meal',
  'bread', 'staple', 'main_dish', 'vegetable',
];
export type PortionRole = typeof PORTION_ROLES[number];
export function isPortionRole(value: unknown): value is PortionRole;
export type FrontendMealRecognition = {
  components: Array<{
    label: string;
    cookingMethod: string | null;
    role: PortionRole | null;
    recommendedShare?: number;
    confidence: number;
    nutritionEstimate: Omit<NonNullable<ModelNutritionEstimate>, 'basisGrams'> | null;
    uncertainty: string[];
  }>;
  uncertainty: string[];
};
export type NutritionCalculationOptions = {
  mode?: 'ai-per100g-v3' | 'reference-quantity-v1';
  provenance?: NutritionProvenance;
};

export type MealRecognition = {
  foodName: string;
  components: MealRecognitionComponent[];
  unresolved: string[];
  assumptions: string[];
  advice: string;
  confidence?: number;
  nutritionSource?: MealAnalysis['nutritionSource'];
};
/** Strict model input excludes local quantities, origins, explicit clears and saved reference metadata. */
export function validateMealRecognition(value: unknown, options?: { strict?: boolean }): MealRecognition;
export function validateModelNutritionEstimate(value: unknown): ModelNutritionEstimate;
export function validateFrontendMealRecognition(value: unknown): FrontendMealRecognition;
export function adaptFrontendMealRecognition(value: unknown): MealRecognition;
export function frontendMealRecognitionSnapshot(value: MealRecognition): FrontendMealRecognition;
export function frontendMealInput(value: Record<string, unknown>): Record<string, unknown>;
export function mealRecognitionInstructions(stage?: 'whole' | 'crop_review' | 'final_merge', catalog?: Array<{ id: string; label: string; aliases?: string[]; preparation: string }>, categoryIds?: string[], profile?: MealPromptProfile): string;
export function hasMealIdentityConflict(component: Pick<MealComponent, 'foodId' | 'uncertainty' | 'candidates'>): boolean;
/** Replay a saved conversion for a historical household quantity. */
export function resolveStoredHouseholdMeasure(component: Pick<MealComponent, 'householdMeasure' | 'source'>): MealHouseholdMeasure | null;
/** Local overrides take precedence; a missing, stale or incomplete saved snapshot is unknown. */
export function resolveStoredNutritionReference(component: Pick<MealComponent, 'source' | 'nutritionReferenceStale' | 'userNutritionPer100g'>): NutrientRanges | null;
export function storedReferenceProvider(components: MealComponent[]): NutritionSource['provider'];
export function preservesMealComponents(previous: { components?: unknown[] } | undefined, next: { components?: unknown[] } | undefined, options?: { allowUncertainIdentityChanges?: boolean }): boolean;
export function calculateMealNutrition(value: MealRecognition, dataset?: unknown, options?: NutritionCalculationOptions): MealAnalysis;
