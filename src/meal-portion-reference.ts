import { hasMealIdentityConflict, isPortionRole, resolveStoredNutritionReference, type PortionRole } from '../shared/nutrition.mjs';
import { profileAgeReference } from './profile-health';
import type { Goal, MealAnalysis, MealComponent, MealRecord, NutrientRange, Profile } from './types';

export type MealPortionDishEstimate = {
  index: number;
  label: string;
  role: PortionRole | null;
  grams: number | null;
  isWholeEgg: boolean;
  skipReason?: string;
};

export type MealPortionReference = {
  status: 'ready' | 'unavailable';
  reason?: string;
  reviewMayHelp?: boolean;
  weightKg?: number;
  heightCm?: number;
  bodyScale: number | null;
  effectiveGoal: Goal;
  basis?: 'body-size' | 'body-weight' | 'general-adult';
  summaryLine: string;
  dishes: MealPortionDishEstimate[];
  assumptions: string[];
};

export const PORTION_ROLE_LABELS: Record<PortionRole, string> = {
  staple: '主食', bread: '面点', main_dish: '荤菜', vegetable: '蔬菜', bowl_meal: '一碗成餐',
  wrapped_meal: '干式成餐', soup_drink: '汤饮', fruit: '水果', snack: '坚果零食',
};

const REFERENCE_HEIGHT_CM = 165;
const REFERENCE_WEIGHT_KG = 60;
const heightBounds = { min: 140, max: 210 };
const weightBounds = { min: 30, max: 250 };
const mealFactors: Record<MealRecord['mealType'], number> = { 早餐: 0.7, 午餐: 1, 晚餐: 0.9, 加餐: 0.5 };
const goalLabels: Record<Goal, string> = { 'fat-loss': '减脂', health: '维持', 'muscle-gain': '增肌' };
const goalFactors: Record<Goal, Partial<Record<PortionRole, number>>> = {
  'fat-loss': { staple: 0.8, bread: 0.8, vegetable: 1.1, bowl_meal: 0.9, wrapped_meal: 0.9 },
  health: {},
  'muscle-gain': { staple: 1.2, bread: 1.2, main_dish: 1.15, bowl_meal: 1.15, wrapped_meal: 1.15 },
};

const groupFactors = {
  staple: [1, 1.2, 1.35],
  main_dish: [1, 1.4, 1.65, 1.8],
  vegetable: [1, 1.4, 1.65, 1.8],
  composite: [1, 1.2],
  soup_drink: [1, 2, 2.4],
  fruit: [1, 1.4, 1.6],
  snack: [1, 1.4, 1.6],
};
type PortionGroup = keyof typeof groupFactors;
const roleBaselines: Record<PortionRole, { base: number; scale: 'full' | 'half' | 'none'; group: PortionGroup; solid: boolean }> = {
  staple: { base: 180, scale: 'full', group: 'staple', solid: true },
  bread: { base: 100, scale: 'full', group: 'staple', solid: true },
  main_dish: { base: 130, scale: 'full', group: 'main_dish', solid: true },
  vegetable: { base: 180, scale: 'full', group: 'vegetable', solid: true },
  bowl_meal: { base: 450, scale: 'half', group: 'composite', solid: true },
  wrapped_meal: { base: 250, scale: 'half', group: 'composite', solid: true },
  soup_drink: { base: 250, scale: 'none', group: 'soup_drink', solid: false },
  fruit: { base: 150, scale: 'none', group: 'fruit', solid: false },
  snack: { base: 30, scale: 'none', group: 'snack', solid: true },
};

export function isWholeEggDish(label: string): boolean {
  return /^(?:水煮蛋|水煮鸡蛋|白煮蛋|白水煮蛋|煮鸡蛋|卤蛋|五香卤蛋|茶叶蛋|煎蛋|煎鸡蛋|荷包蛋|溏心蛋)$/.test(label.normalize('NFKC').trim());
}

export function isHotpotOrBuffetDish(label: string): boolean {
  return /火锅|自助餐|烤肉自助|串串香/.test(label.normalize('NFKC'));
}

function within(value: unknown, bounds: NutrientRange): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= bounds.min && value <= bounds.max;
}

function assessDish(component: MealComponent, index: number): MealPortionDishEstimate {
  const role = isPortionRole(component.category) ? component.category : null;
  const dish = { index, label: component.label, role, grams: null, isWholeEgg: false };
  if (component.userQuantityCleared === true) return { ...dish, skipReason: 'cleared' };
  if (!component.label.trim() || hasMealIdentityConflict(component)) return { ...dish, skipReason: 'identity' };
  const reference = resolveStoredNutritionReference(component);
  if (!reference) return { ...dish, skipReason: 'unknown-nutrition' };
  if (isWholeEggDish(component.label)) return { ...dish, isWholeEgg: true, grams: 50 };
  if (!role) return { ...dish, skipReason: 'missing-role' };
  const calMid = (reference.calories.min + reference.calories.max) / 2;
  if ((role === 'soup_drink' && calMid >= 150) || (role !== 'snack' && role !== 'main_dish' && calMid >= 450))
    return { ...dish, skipReason: 'calorie-role-conflict' };
  return dish;
}


function incompleteMeal(analysis: MealAnalysis, components: MealComponent[]): boolean {
  const coverage = analysis.coverage;
  if (coverage && (!Number.isInteger(coverage.total) || coverage.total !== components.length)) return true;
  // Aggregate counts often exclude dishes solely because actual quantities are blank. Those counts
  // must not veto a preparation reference. Named dishes absent from the component list are different.
  const labels = new Set(components.map((component) => component.label.trim()));
  if ([...(coverage?.unknownLabels ?? []), ...(coverage?.unknownNutritionLabels ?? [])]
    .some((label) => !labels.has(label.trim()))) return true;
  return (analysis.unresolved ?? []).some((issue) =>
    /遗漏|漏识别|漏掉|未识别|未辨认|无法(?:识别|辨认)|(?:菜品|食材|主食|成分).*(?:不完整|不全|身份不明)|缺少.*(?:菜品|食材|主食|成分)|(?:missing|unidentified|unrecognized|incomplete).*(?:dish|ingredient|food)|(?:dish|ingredient|food).*(?:missing|unidentified|unrecognized|incomplete)/iu.test(issue));
}

/** Recognition completeness only; quantity and recipe uncertainty are separate checks. */
export function hasIncompleteMealRecognition(analysis: MealAnalysis): boolean {
  const components = analysis.components;
  return !components?.length || components.length > 20
    || components.some((component) => !component.label.trim()) || incompleteMeal(analysis, components);
}

/** Estimates edible grams for each dish from its role, profile and meal type. */
export function estimateMealPortion(profile: Profile, mealType: MealRecord['mealType'], analysis: MealAnalysis | null): MealPortionReference {
  const rawGoal = profile.goal ?? 'health';
  const age = profileAgeReference(profile.ageYears);
  const assumptions = ['克数指可食用成品，供一般成人参考，未从照片推断重量，也未称重实测。'];
  if (!age.adultApplicable) {
    const reason = `${age.reason} 暂不自动生成成人常规份量，仍可逐菜填写实际食用量。`;
    return { status: 'unavailable', reason, bodyScale: null, effectiveGoal: rawGoal, summaryLine: reason, dishes: [], assumptions };
  }

  const heightCm = within(profile.heightCm, heightBounds) ? profile.heightCm : undefined;
  const weightKg = within(profile.weightKg, weightBounds) ? profile.weightKg : undefined;
  const h = (heightCm ?? REFERENCE_HEIGHT_CM) / 100;
  const squareMetres = h * h;
  const w = weightKg ?? 22 * squareMetres;
  const bmi = w / squareMetres;
  const equivalentWeight = bmi < 18.5 ? 18.5 * squareMetres
    : bmi <= 24 ? w : 24 * squareMetres + 0.25 * (w - 24 * squareMetres);
  const sexFactor = profile.sex === 'male' ? 1.05 : profile.sex === 'female' ? 0.95 : 1;
  const bodyScale = Math.min(1.25, Math.max(0.8, Math.pow(equivalentWeight / REFERENCE_WEIGHT_KG, 0.75) * sexFactor));
  const basis = weightKg === undefined ? 'general-adult' : heightCm === undefined ? 'body-weight' : 'body-size';
  const effectiveGoal = (rawGoal === 'fat-loss' && bmi < 18.5) || (rawGoal === 'muscle-gain' && bmi >= 28) ? 'health' : rawGoal;
  const bodyText = basis === 'body-size' ? `${heightCm} cm · ${weightKg} kg`
    : basis === 'body-weight' ? `体重 ${weightKg} kg` : '一般成人默认体格';
  const goalText = effectiveGoal === rawGoal ? goalLabels[effectiveGoal] : `维持（已调整${goalLabels[rawGoal]}目标）`;
  const summaryLine = `按 ${bodyText} · ${goalText} · ${mealType}常规份量预填（非照片称重）`;
  assumptions.push(`${age.label}，体格系数 ${bodyScale.toFixed(2)}。`);
  if (effectiveGoal !== rawGoal) assumptions.push(`BMI ${bmi.toFixed(1)} 时采用维持份量。`);

  const details = { weightKg, heightCm, basis, bodyScale, effectiveGoal, summaryLine, assumptions } as const;
  const mealFactor = mealFactors[mealType];
  if (!mealFactor || !analysis?.components?.length) {
    const reason = mealFactor ? '请先补充本餐菜品和每 100 g 营养参考。' : '请先选择早餐、午餐、晚餐或加餐。';
    return { ...details, status: 'unavailable', reason, dishes: [] };
  }

  const dishes = analysis.components.map(assessDish);
  const groups = new Map<PortionGroup, Array<{ index: number; weight: number }>>();
  for (const dish of dishes) {
    // An identifiable dish with unknown nutrition still occupies its share of the meal.
    if (!dish.role || isWholeEggDish(dish.label) || (dish.skipReason && dish.skipReason !== 'unknown-nutrition')) continue;
    const { base, scale, group } = roleBaselines[dish.role];
    const scaleFactor = scale === 'full' ? bodyScale : scale === 'half' ? 1 + 0.5 * (bodyScale - 1) : 1;
    const weight = base * scaleFactor * (goalFactors[effectiveGoal][dish.role] ?? 1) * (scale === 'none' ? 1 : mealFactor);
    const members = groups.get(group) ?? [];
    members.push({ index: dish.index, weight });
    groups.set(group, members);
  }

  const rawGrams: Array<number | undefined> = [];
  const hasComposite = groups.has('composite');
  let solidSum = 0;
  let standaloneSolidSum = 0;
  for (const [group, members] of groups) {
    const factors = groupFactors[group];
    members.sort((left, right) => right.weight - left.weight);
    const isSide = group === 'staple' || group === 'main_dish' || group === 'vegetable';
    const compositeFactor = hasComposite && isSide ? 0.4 : 1;
    let total = 0;
    let share = 0;
    // Each weight tier is split among the dishes that reach it. Adding a
    // dish can grow the tier's total, but the per-dish factor never grows.
    for (let index = members.length - 1; index >= 0; index--) {
      const member = members[index];
      const count = index + 1;
      const tierWeight = member.weight - (members[index + 1]?.weight ?? 0);
      const tierTotal = tierWeight * factors[Math.min(count, factors.length) - 1];
      total += tierTotal;
      share += tierTotal / count;
      rawGrams[member.index] = share * compositeFactor;
    }
    if (group !== 'soup_drink' && group !== 'fruit') {
      solidSum += total * compositeFactor;
      if (group !== 'composite') standaloneSolidSum += total;
    }
  }
  const solidCap = 700 * bodyScale * mealFactor;
  // The first composite can displace sides, but cannot release cap pressure on existing dishes.
  const capFactor = Math.min(1, solidCap / Math.max(solidSum, standaloneSolidSum));

  const estimates = dishes.map((dish, index) => {
    const raw = rawGrams[index];
    if (raw === undefined || !dish.role || dish.skipReason) return dish;
    const grams = raw * (roleBaselines[dish.role].solid ? capFactor : 1);
    return { ...dish, grams: grams >= 50 ? Math.round(grams / 10) * 10 : Math.max(5, Math.round(grams / 5) * 5) };
  });
  if (estimates.some((dish) => dish.grams !== null)) return { ...details, status: 'ready', dishes: estimates };

  const reviewMayHelp = estimates.some(({ skipReason }) =>
    skipReason === 'missing-role' || skipReason === 'identity' || skipReason === 'unknown-nutrition');
  const reason = reviewMayHelp ? '暂无可预填菜品，请核对菜名、食物形态和每 100 g 营养参考。'
    : estimates.every(({ skipReason }) => skipReason === 'cleared') ? '本餐菜品的食用量均已清空，可按实际食用量填写。'
      : '菜品的每 100 g 热量与食物形态不符，请核对后填写实际食用量。';
  return { ...details, status: 'unavailable', reason, ...(reviewMayHelp ? { reviewMayHelp } : {}), dishes: estimates };
}
