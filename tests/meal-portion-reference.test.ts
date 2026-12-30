import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateMealNutrition, PORTION_ROLES, type PortionRole } from '../shared/nutrition.mjs';
import {
  estimateMealPortion, hasIncompleteMealRecognition, isHotpotOrBuffetDish, isWholeEggDish, PORTION_ROLE_LABELS,
} from '../src/meal-portion-reference';
import type { MealAnalysis, MealComponent, MealRecord, NutrientRanges, Profile } from '../src/types';

const referenceProfile: Profile = { heightCm: 165, weightKg: 60 };
const exampleProfile: Profile = { heightCm: 170, weightKg: 65, goal: 'fat-loss' };

function nutrients(min = 100, max = min): NutrientRanges {
  return { calories: { min, max }, protein: { min: 2, max: 5 }, carbs: { min: 10, max: 15 }, fat: { min: 0, max: 2 } };
}

function dish(label: string, category: PortionRole | null, kcal = 100, patch: Partial<MealComponent> = {}): MealComponent {
  return { label, category, foodId: null, grams: null, uncertainty: [], source: null, userNutritionPer100g: nutrients(kcal), ...patch };
}

function meal(components: MealComponent[], patch: Partial<MealAnalysis> = {}): MealAnalysis {
  return {
    status: 'unknown', foodName: '测试菜品', calories: null, protein: null, carbs: null, fat: null,
    assumptions: [], advice: '', components, ...patch,
  };
}

const estimate = (components: MealComponent[], profile = referenceProfile, mealType: MealRecord['mealType'] = '午餐') =>
  estimateMealPortion(profile, mealType, meal(components));
const grams = (result: ReturnType<typeof estimate>) => result.dishes.map((item) => item.grams);

const ChineseMeals: Array<{ mealType: MealRecord['mealType']; dishes: MealComponent[]; expected: number[] }> = [
  { mealType: '午餐', dishes: [dish('米饭', 'staple', 130), dish('清蒸鸡胸', 'main_dish', 145), dish('西兰花', 'vegetable', 40)], expected: [150, 140, 210] },
  { mealType: '午餐', dishes: [dish('米饭', 'staple', 130), dish('红烧肉', 'main_dish', 390), dish('炒青菜', 'vegetable', 110)], expected: [150, 140, 210] },
  { mealType: '午餐', dishes: [dish('红烧牛肉面', 'bowl_meal', 125), dish('卤蛋', 'main_dish', 150)], expected: [420, 50] },
  { mealType: '午餐', dishes: [dish('米饭', 'staple', 130), dish('宫保鸡丁', 'main_dish', 195), dish('番茄炒蛋', 'main_dish', 115),
    dish('蒜蓉生菜', 'vegetable', 45), dish('紫菜汤', 'soup_drink', 20)], expected: [150, 100, 100, 210, 250] },
  { mealType: '早餐', dishes: [dish('拿铁', 'soup_drink', 55), dish('全麦面包', 'bread', 250)], expected: [250, 60] },
  { mealType: '加餐', dishes: [dish('坚果', 'snack', 650), dish('苹果', 'fruit', 52)], expected: [30, 150] },
];

for (const { mealType, dishes, expected } of ChineseMeals) {
  test(`${mealType}常规份量 · ${dishes.map(({ label }) => label).join('、')}`, () => {
    const result = estimate(dishes, exampleProfile, mealType);
    assert.equal(result.status, 'ready');
    assert.deepEqual(grams(result), expected);
    assert.deepEqual(result.dishes.map(({ index, label, role }) => [index, label, role]),
      dishes.map(({ label, category }, index) => [index, label, category]));
  });
}

function calculateAtEstimates(components: MealComponent[], estimates: ReturnType<typeof estimate>) {
  return calculateMealNutrition({ foodName: '测试菜品', unresolved: [], assumptions: [], advice: '按常规份量计算。',
    components: components.map((component, index) => ({ ...component,
      userQuantity: { amount: estimates.dishes[index].grams!, unit: 'g', origin: 'estimated' },
    })),
  }, undefined, { mode: 'reference-quantity-v1' });
}

test('matching roles keep the same portions while the braised-pork lunch has more calories', () => {
  const [lean, rich] = ChineseMeals;
  const leanTotal = calculateAtEstimates(lean.dishes, estimate(lean.dishes, exampleProfile));
  const richTotal = calculateAtEstimates(rich.dishes, estimate(rich.dishes, exampleProfile));
  assert.ok(richTotal.calories!.min > leanTotal.calories!.max + 400);
});

test('all nine roles have labels and direct lunch baselines', () => {
  assert.deepEqual(Object.keys(PORTION_ROLE_LABELS).sort(), [...PORTION_ROLES].sort());
  const bases: Record<PortionRole, number> = {
    staple: 180, bread: 100, main_dish: 130, vegetable: 180, bowl_meal: 450, wrapped_meal: 250, soup_drink: 250, fruit: 150, snack: 30,
  };
  for (const role of PORTION_ROLES) assert.deepEqual(grams(estimate([dish(role, role)])), [bases[role]]);
});

test('calorie targets, old AI shares, past quantities and photo values never shape a role estimate', () => {
  const rice = dish('米饭', 'staple', 130);
  const baseline = estimate([rice]);
  const component = { ...rice, grams: { min: 1, max: 70_000 }, quantitySource: 'visual' as const,
    consumedFraction: { min: 0.1, max: 0.5 }, userQuantity: { amount: 900, unit: 'g' as const, origin: 'user' as const }, recommendedShare: 0.1 };
  const analysis = meal([component], { calories: { min: 1, max: 20_000 }, assumptions: ['旧估计'] });
  Object.freeze(analysis);
  Object.freeze(component);
  for (const calorieTarget of [400, 2_000, 8_000]) {
    const profile = Object.freeze({ ...referenceProfile, calorieTarget });
    assert.deepEqual(estimateMealPortion(profile, '午餐', analysis), baseline);
  }
});

test('different valid nutrition densities produce identical grams before contradiction limits', () => {
  for (const role of PORTION_ROLES) {
    const low = dish(role, role, 0);
    const high = dish(role, role, role === 'soup_drink' ? 149 : 449);
    assert.deepEqual(estimate([low]), estimate([high]));
  }
});

test('doubling each per-100 g calorie reference doubles meal calories without changing portions', () => {
  const original = [dish('米饭', 'staple', 100), dish('鸡胸', 'main_dish', 150), dish('蔬菜', 'vegetable', 50)];
  const doubled = original.map((component) => {
    const calories = component.userNutritionPer100g!.calories.min;
    return { ...component, userNutritionPer100g: nutrients(calories * 2) };
  });
  const baseline = estimate(original);
  const updated = estimate(doubled);
  assert.deepEqual(grams(updated), grams(baseline));
  const calories = calculateAtEstimates(original, baseline).calories!;
  assert.deepEqual(calculateAtEstimates(doubled, updated).calories, { min: calories.min * 2, max: calories.max * 2 });
});

test('body size scales full and half roles and never directly scales soup, fruit or snacks', () => {
  const light: Profile = { ...referenceProfile, weightKg: 40, sex: 'female' };
  const heavy: Profile = { ...referenceProfile, weightKg: 140, sex: 'male' };
  for (const [role, lightGrams, heavyGrams] of [
    ['staple', 150, 230], ['bowl_meal', 410, 510], ['soup_drink', 250, 250], ['fruit', 150, 150], ['snack', 30, 30],
  ] as const) {
    assert.deepEqual(grams(estimate([dish(role, role)], light)), [lightGrams]);
    assert.deepEqual(grams(estimate([dish(role, role)], heavy)), [heavyGrams]);
  }
});

test('goal and meal factors apply only to the configured roles', () => {
  for (const [role, fatLoss, muscleGain] of [
    ['staple', 140, 220], ['bread', 80, 120], ['main_dish', 130, 150], ['vegetable', 200, 180],
    ['bowl_meal', 410, 520], ['wrapped_meal', 230, 290], ['soup_drink', 250, 250], ['fruit', 150, 150], ['snack', 30, 30],
  ] as const) {
    assert.deepEqual(grams(estimate([dish(role, role)], { ...referenceProfile, goal: 'fat-loss' })), [fatLoss]);
    assert.deepEqual(grams(estimate([dish(role, role)], { ...referenceProfile, goal: 'muscle-gain' })), [muscleGain]);
  }
  const components = [dish('米饭', 'staple'), dish('汤', 'soup_drink'), dish('橙子', 'fruit'), dish('饼干', 'snack')];
  assert.deepEqual(grams(estimate(components, referenceProfile, '早餐')), [130, 250, 150, 30]);
  assert.deepEqual(grams(estimate(components, referenceProfile, '晚餐')), [160, 250, 150, 30]);
  assert.deepEqual(grams(estimate(components, referenceProfile, '加餐')), [90, 250, 150, 30]);
});

test('BMI adjustment is continuous at 24 and profile fallbacks retain their basis', () => {
  const rice = [dish('米饭', 'staple')];
  const weightAt24 = 24 * (referenceProfile.heightCm! / 100) ** 2;
  const below = estimate(rice, { ...referenceProfile, weightKg: weightAt24 - 1e-6 });
  const at = estimate(rice, { ...referenceProfile, weightKg: weightAt24 });
  const above = estimate(rice, { ...referenceProfile, weightKg: weightAt24 + 1e-6 });
  assert.ok(at.bodyScale! > below.bodyScale! && above.bodyScale! > at.bodyScale!);
  assert.ok(above.bodyScale! - below.bodyScale! < 1e-6);
  const tenthBelow = estimate(rice, { ...referenceProfile, weightKg: weightAt24 - 0.05 });
  const tenthAbove = estimate(rice, { ...referenceProfile, weightKg: weightAt24 + 0.05 });
  assert.ok((tenthAbove.bodyScale! - tenthBelow.bodyScale!) / tenthBelow.bodyScale! < 0.003);
  assert.deepEqual(grams(below), grams(above));
  assert.equal(at.basis, 'body-size');
  assert.match(at.summaryLine, /165 cm · .* kg · 维持 · 午餐常规份量预填/);
  const weightOnly = estimate(rice, { weightKg: 62, heightCm: 211 });
  assert.equal(weightOnly.basis, 'body-weight');
  assert.equal(weightOnly.heightCm, undefined);
  assert.match(weightOnly.summaryLine, /体重 62 kg/);
  const heightOnly = estimate(rice, { heightCm: 188, weightKg: Infinity });
  assert.equal(heightOnly.basis, 'general-adult');
  assert.equal(heightOnly.weightKg, undefined);
  assert.match(heightOnly.summaryLine, /一般成人默认体格/);
  assert.ok(heightOnly.bodyScale! > estimate(rice, {}).bodyScale!);
  assert.equal(estimate(rice, { ...referenceProfile, sex: 'female' }).bodyScale, 0.95);
  assert.equal(estimate(rice, { ...referenceProfile, sex: 'male' }).bodyScale, 1.05);
});

test('BMI goal guardrails select maintenance and preserve transparent wording', () => {
  const rice = [dish('米饭', 'staple')];
  const low = { ...referenceProfile, weightKg: 45, goal: 'fat-loss' as const };
  const high = { ...referenceProfile, weightKg: 80, goal: 'muscle-gain' as const };
  for (const profile of [low, high]) {
    const guarded = estimate(rice, profile);
    assert.equal(guarded.effectiveGoal, 'health');
    assert.deepEqual(grams(guarded), grams(estimate(rice, { ...profile, goal: 'health' })));
    assert.match(guarded.summaryLine, /维持（已调整(?:减脂|增肌)目标）/);
  }
});

test('minor, older-adult and invalid ages gate all estimates including whole eggs', () => {
  const egg = [dish('水煮蛋', 'main_dish')];
  for (const [ageYears, label] of [[17, /未成年/], [65, /老年/], [0, /年龄/], [64.5, /年龄/]] as const) {
    const result = estimate(egg, { ...referenceProfile, ageYears, calorieTarget: 2200, goal: 'fat-loss' });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.bodyScale, null);
    assert.equal(result.effectiveGoal, 'fat-loss');
    assert.deepEqual(result.dishes, []);
    assert.match(result.reason!, label);
  }
  for (const ageYears of [undefined, 18, 64]) assert.deepEqual(grams(estimate(egg, { ...referenceProfile, ageYears })), [50]);
});

test('whole eggs use exactly 50 g independently of role, sharing, composite scaling and body size', () => {
  const names = ['水煮蛋', '水煮鸡蛋', '白煮蛋', '白水煮蛋', '煮鸡蛋', '卤蛋', '五香卤蛋', '茶叶蛋', '煎蛋', '煎鸡蛋', '荷包蛋', '溏心蛋'];
  assert.ok(names.every(isWholeEggDish));
  assert.equal(isWholeEggDish('　卤蛋　'), true);
  assert.equal(isWholeEggDish('西红柿煎蛋'), false);
  assert.equal(isWholeEggDish('两个水煮蛋'), false);
  const bowl = dish('鸡肉盖饭', 'bowl_meal');
  const result = estimate([bowl, ...names.map((label) => dish(label, null)), dish('蒸鸡肉', 'main_dish')],
    { ...referenceProfile, weightKg: 40, goal: 'muscle-gain' }, '加餐');
  assert.deepEqual(grams(result).slice(1, -1), Array(names.length).fill(50));
  assert.ok(result.dishes.slice(1, -1).every(({ isWholeEgg }) => isWholeEgg));
  assert.equal(result.dishes[0].grams, estimate([bowl], { ...referenceProfile, weightKg: 40, goal: 'muscle-gain' }, '加餐').dishes[0].grams);
  assert.equal(result.dishes.at(-1)!.grams, 25);
  assert.equal(estimate([dish('卤蛋', 'main_dish', 100, { userNutritionPer100g: null })]).dishes[0].grams, null);
});

test('hotpot and buffet names are recognized by the exported matcher', () => {
  for (const label of ['麻辣火锅', '酒店自助餐', '烤肉自助', '串串香']) assert.equal(isHotpotOrBuffetDish(label), true);
  assert.equal(isHotpotOrBuffetDish('牛肉盖饭'), false);
});

test('spirits and implausibly energy-dense roles stay blank at the midpoint limits', () => {
  const result = estimate([
    dish('白酒', 'soup_drink', 240), dish('浓饮', 'soup_drink', 150), dish('多油炒饭', 'bowl_meal', 450),
    dish('沙拉', 'vegetable', 449), dish('巧克力', 'snack', 550), dish('五花肉', 'main_dish', 500),
  ]);
  assert.deepEqual(grams(result), [null, null, null, 180, 30, 130]);
  assert.deepEqual(result.dishes.slice(0, 3).map(({ skipReason }) => skipReason), Array(3).fill('calorie-role-conflict'));
  const mixedCalorieRange = dish('浓汤', 'soup_drink', 0, { userNutritionPer100g: nutrients(100, 200) });
  assert.equal(estimate([mixedCalorieRange]).status, 'unavailable');
  assert.equal(estimate([mixedCalorieRange]).reviewMayHelp, undefined);
});

test('missing roles, nutrition and identities only blank their own rows and cleared dishes never share grams', () => {
  const rice = dish('米饭', 'staple');
  const unknown = dish('生熟不明的米饭', 'staple', 0, { userNutritionPer100g: null });
  const ambiguous = dish('疑似肉菜', 'main_dish', 80, { uncertainty: ['菜品身份不明。'] });
  const result = estimate([rice, unknown, ambiguous, dish('', 'staple'), dish('其他菜', null),
    dish('玉米', 'staple', 100, { userQuantityCleared: true })]);
  assert.equal(result.status, 'ready');
  assert.deepEqual(grams(result), [110, null, null, null, null, null]);
  assert.deepEqual(result.dishes.map(({ skipReason }) => skipReason),
    [undefined, 'unknown-nutrition', 'identity', 'identity', 'missing-role', 'cleared']);
  const unavailable = estimate([unknown, ambiguous]);
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.reviewMayHelp, true);
  assert.match(unavailable.reason!, /请核对/);
  const incomplete = { ...meal([rice]), unresolved: ['还有一道菜遗漏。'] };
  assert.equal(hasIncompleteMealRecognition(incomplete), true);
  assert.deepEqual(grams(estimateMealPortion(referenceProfile, '午餐', incomplete)), [180]);
});

test('effective local per-100 g overrides replace stale snapshots while explicit unknown stays blank', () => {
  const ranges = nutrients(120);
  const source = { provider: 'local-category' as const, dataset: 'snapshot', per100gRange: ranges };
  assert.deepEqual(grams(estimate([
    dish('青菜', 'vegetable', 0, { source, userNutritionPer100g: undefined }),
    dish('青菜 2', 'vegetable', 0, { source, nutritionReferenceStale: true, userNutritionPer100g: undefined }),
    dish('青菜 3', 'vegetable', 0, { source, nutritionReferenceStale: true, userNutritionPer100g: ranges }),
    dish('青菜 4', 'vegetable', 0, { source, userNutritionPer100g: null }),
  ])), [80, null, 80, null]);
});

test('an added same-group dish shares the group allocation without increasing the existing dish', () => {
  const types = [['白米饭', 'staple'], ['玉米', 'staple'], ['米面', 'bread'], ['馒头', 'bread']] as const;
  let previous: Array<number | null> = [];
  for (let count = 1; count <= types.length; count += 1) {
    const quantities = grams(estimate(types.slice(0, count).map(([label, role]) => dish(label, role))));
    assert.ok(previous.every((quantity, index) => quantities[index]! <= quantity!));
    previous = quantities;
  }
  assert.deepEqual(previous, [80, 80, 35, 35]);
  const soups = Array.from({ length: 4 }, (_, index) => dish(`汤饮${index}`, 'soup_drink'));
  assert.deepEqual(grams(estimate(soups.slice(0, 2))), [250, 250]);
  assert.deepEqual(grams(estimate(soups)), [150, 150, 150, 150]);
});

test('composite dishes attenuate sides and all solids share one cap before rounding', () => {
  const bowl = dish('牛肉面', 'bowl_meal');
  const rice = dish('米饭', 'staple');
  assert.deepEqual(grams(estimate([bowl, rice, dish('面包', 'bread'), dish('清蒸鸡', 'main_dish'), dish('凉拌黄瓜', 'vegetable')])),
    [450, 60, 25, 50, 70]);
  const items = (role: PortionRole, count: number) => Array.from({ length: count }, (_, index) => dish(`${role}${index}`, role));
  const capped = estimate([
    bowl, dish('卷饼', 'wrapped_meal'), ...items('staple', 2), ...items('main_dish', 4), ...items('vegetable', 4),
    ...items('snack', 3), dish('果汁', 'soup_drink'), dish('苹果', 'fruit'), dish('荷包蛋', 'main_dish'),
  ], referenceProfile, '早餐');
  assert.deepEqual(grams(capped), [200, 80, 25, 25, 15, 15, 15, 15, 20, 20, 20, 20, 15, 15, 15, 250, 150, 50]);
});

test('a heavier new dish never increases existing lighter dishes before or after rounding', (context) => {
  const originalRound = Math.round;
  const roundedInput = context.mock.method(Math, 'round', (value: number) => originalRound(value));
  const breads = Array.from({ length: 7 }, (_, index) => dish(`面包${index}`, 'bread'));
  const before = estimate(breads);
  // All these portions are below 50 g, so their inputs to Math.round are grams / 5.
  const beforeRaw = roundedInput.mock.calls.map(({ arguments: [value] }) => value * 5);
  roundedInput.mock.resetCalls();
  const after = estimate([...breads, dish('熟米饭', 'staple')]);
  const afterRaw = roundedInput.mock.calls.slice(0, breads.length).map(({ arguments: [value] }) => value * 5);
  assert.equal(beforeRaw.length, breads.length);
  assert.equal(afterRaw.length, breads.length);
  assert.ok(beforeRaw.every((value, index) => afterRaw[index] < value));
  assert.ok(grams(before).every((value, index) => after.dishes[index].grams! <= value!));
});

test('additional mixed roles and the first composite never increase existing capped portions', () => {
  const profile = { ...referenceProfile, weightKg: 40, sex: 'female', goal: 'muscle-gain' } as const;
  const items = (role: PortionRole, count: number) => Array.from({ length: count }, (_, index) => dish(`${role}${index}`, role));
  const initial = [...items('staple', 3), ...items('main_dish', 4), ...items('vegetable', 4), ...items('snack', 3)];
  const mealGrams = (components: MealComponent[]) => grams(estimate(components, profile, '加餐'));
  for (const added of [...PORTION_ROLES.map((role) => dish('新增菜', role)),
    dish('未知份量菜', 'wrapped_meal', 100, { userNutritionPer100g: null })]) {
    const before = mealGrams(initial);
    const after = mealGrams([...initial, added]);
    assert.ok(before.every((value, index) => after[index]! <= value!), added.category ?? added.label);
  }
  const composite = [...initial, dish('牛肉面', 'bowl_meal')];
  const before = mealGrams(composite);
  const after = mealGrams([...composite, dish('薄饼', 'wrapped_meal')]);
  assert.ok(before.every((value, index) => after[index]! <= value!));
});

test('no recognition and an invalid meal type are unavailable without inventing dishes', () => {
  for (const analysis of [null, meal([]), meal([], { components: undefined })]) {
    const result = estimateMealPortion(referenceProfile, '午餐', analysis);
    assert.equal(result.status, 'unavailable');
    assert.deepEqual(result.dishes, []);
  }
  assert.equal(estimate([dish('米饭', 'staple')], referenceProfile, '宵夜' as MealRecord['mealType']).status, 'unavailable');
});

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

test('public recognition completeness flags explicit omissions even with complete dish references and totals', () => {
  const components = [dish('鸡肉烩饭', 'bowl_meal', 160, { label: '米饭', userQuantity: { amount: 100, unit: 'g', origin: 'user' } }),
    dish('鸡肉烩饭', 'bowl_meal', 160, { label: '鸡肉烩菜', userQuantity: { amount: 100, unit: 'g', origin: 'user' } })];
  const complete = meal(components, { status: 'approximate', ...nutrients(240, 320),
    coverage: { matched: 2, total: 2, counted: 2, referenceCount: 2,
      unknownLabels: [], unknownNutritionLabels: [], missingQuantityLabels: [] } });
  assert.equal(hasIncompleteMealRecognition(complete), false);
  for (const unresolved of [['还有一道主食未识别。'], ['菜品有遗漏。'], ['Unidentified food behind the bowl.']])
    assert.equal(hasIncompleteMealRecognition({ ...complete, unresolved }), true);
  for (const coverage of [
    { ...complete.coverage!, unknownLabels: ['漏掉的汤'] },
    { ...complete.coverage!, unknownNutritionLabels: ['未记录的主食'] },
  ]) assert.equal(hasIncompleteMealRecognition({ ...complete, coverage }), true);
});

test('public recognition completeness flags absent records and counts that disagree with the dish list', () => {
  const components = [dish('鸡肉烩饭', 'bowl_meal', 160, { label: '米饭' }), dish('鸡肉烩饭', 'bowl_meal', 160, { label: '肉菜' })];
  for (const total of [0, 1, 3, 2.5]) assert.equal(hasIncompleteMealRecognition(meal(components, {
    coverage: { matched: 0, total, unknownLabels: [] },
  })), true);
  for (const incomplete of [meal([]), meal([], { components: undefined }), meal([dish('鸡肉烩饭', 'bowl_meal', 160, { label: ' ' })]),
    meal(Array.from({ length: 21 }, (_, index) => dish('鸡肉烩饭', 'bowl_meal', 160, { label: `菜品 ${index + 1}` })))])
    assert.equal(hasIncompleteMealRecognition(incomplete), true);
});
test('public recognition completeness keeps a normal reference-only meal complete without actual quantities', () => {
  const components = [dish('鸡肉烩饭', 'bowl_meal', 160, { label: '米饭' }), dish('鸡肉烩饭', 'bowl_meal', 160, { label: '肉菜' })];
  const noQuantities = meal(components, {
    coverage: { matched: 2, total: 2, counted: 0, referenceCount: 2,
      unknownLabels: [], unknownNutritionLabels: [], missingQuantityLabels: ['米饭', '肉菜'] },
    nutritionSource: { provider: 'model', method: 'ai-per100g-v3', coverage: 'incomplete' },
  });
  assert.equal(hasIncompleteMealRecognition(noQuantities), false);
  assert.equal(hasIncompleteMealRecognition(meal(components)), false);
  assert.equal(hasIncompleteMealRecognition(meal(components, {
    coverage: { matched: 0, total: 2, counted: 0, unknownLabels: ['米饭', '肉菜'], unknownNutritionLabels: ['米饭', '肉菜'] },
  })), false);
});

test('public recognition completeness is read-only and oil, salt or quantity uncertainty does not imply a missing dish', () => {
  const complete = freezeDeep(meal([dish('鸡肉烩饭', 'bowl_meal', 160, { uncertainty: ['烹调油和盐用量未知。'] })], {
    unresolved: ['烹调油和盐用量未知。', '无法从照片确认酱汁用量。', '实际食用量尚未填写。'],
  }));
  const before = JSON.stringify(complete);
  assert.equal(hasIncompleteMealRecognition(complete), false);
  assert.equal(JSON.stringify(complete), before);
});
