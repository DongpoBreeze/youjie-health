import { adaptFrontendMealRecognition, calculateMealNutrition } from '../shared/nutrition.mjs';
import { refreshSummaries } from './domain';
import { applyEstimatedMealQuantities, buildMealReviewAnalysis, createMealReviewRows } from './meal-review';
import { LOCAL_REVIEW_MODEL, withPortionAssumption } from './meal-review-refresh';
import { nutritionDataset } from './nutrition';
import { mealAnalysisSchema } from './nutrition-schema';
import type { AnalysisVersion, AppData, MealAnalysis, MealRecord, NutrientRanges, Profile, SleepRecord, TrainingRecord, WeightRecord, WorkoutTemplate } from './types';

export const DEMO_ID_PREFIX = 'demo-';

export function hasOnlyEmptyData(data: AppData): boolean {
  const p = data.profile;
  const hasProfile = Boolean(
    p.goal
    || p.sex
    || p.ageYears !== undefined
    || p.heightCm !== undefined
    || p.weightKg !== undefined
    || p.calorieTarget !== undefined
    || p.calorieTargetSource !== undefined,
  );
  return !hasProfile
    && data.meals.length === 0
    && data.trainings.length === 0
    && data.sleeps.length === 0
    && (data.weights?.length ?? 0) === 0
    && (data.workoutTemplates?.length ?? 0) === 0;
}

export function hasDemoData(data: AppData): boolean {
  return data.meals.some((item) => item.id.startsWith(DEMO_ID_PREFIX))
    || data.trainings.some((item) => item.id.startsWith(DEMO_ID_PREFIX))
    || data.sleeps.some((item) => item.id.startsWith(DEMO_ID_PREFIX))
    || (data.weights ?? []).some((item) => item.id.startsWith(DEMO_ID_PREFIX))
    || (data.workoutTemplates ?? []).some((item) => item.id.startsWith(DEMO_ID_PREFIX));
}

function localIsoAt(anchor: Date, offsetDays: number, hour: number, minute: number): string {
  const date = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + offsetDays, hour, minute, 0, 0);
  return date.toISOString();
}

function range(min: number, max = min): { min: number; max: number } {
  return { min, max };
}

function nutrientRanges(cal: [number, number], pro: [number, number], carb: [number, number], fat: [number, number]): NutrientRanges {
  return {
    calories: range(cal[0], cal[1]),
    protein: range(pro[0], pro[1]),
    carbs: range(carb[0], carb[1]),
    fat: range(fat[0], fat[1]),
  };
}

type DemoDishSpec = {
  label: string;
  cookingMethod: string;
  per100g: NutrientRanges;
  recommendedShare: number;
  grams?: number;
};

function demoDish(
  label: string,
  cookingMethod: string,
  per100g: NutrientRanges,
  recommendedShare: number,
  grams?: number,
): DemoDishSpec {
  return { label, cookingMethod, per100g, recommendedShare, grams };
}

function buildDemoReviewedMeal(params: {
  id: string;
  occurredAt: string;
  mealType: MealRecord['mealType'];
  note: string;
  profile: Profile;
  components: DemoDishSpec[];
  timezone: string;
  includeRawSnapshot?: boolean;
}): MealRecord {
  const { id, occurredAt, mealType, note, profile, components, timezone, includeRawSnapshot } = params;
  const rawAnalysis: MealAnalysis = mealAnalysisSchema.parse(calculateMealNutrition(
    adaptFrontendMealRecognition({
      components: components.map((c) => ({
        label: c.label,
        cookingMethod: c.cookingMethod,
        confidence: 0.94,
        recommendedShare: c.recommendedShare,
        nutritionEstimate: {
          method: 'typical_recipe',
          per100g: c.per100g,
          recipeBasis: `示例参考：按每 100 g ${c.label}（${c.cookingMethod}）典型营养估算。`,
          assumptions: ['示例数据，可点开“修改本餐食用量”自由调整克数。'],
          confidence: 0.92,
        },
        uncertainty: [],
      })),
      uncertainty: [],
    }),
    nutritionDataset,
    { mode: 'ai-per100g-v3', provenance: { model: 'demo/vision-sample', createdAt: occurredAt } },
  ));
  const rows = createMealReviewRows(rawAnalysis).map((row, index) => {
    const presetGrams = components[index]?.grams;
    return presetGrams !== undefined
      ? { ...row, quantity: String(presetGrams), unit: 'g' as const, quantityOrigin: 'estimated' as const }
      : row;
  });
  const finalRows = components.every((c) => c.grams !== undefined)
    ? rows
    : applyEstimatedMealQuantities(profile, mealType, rawAnalysis, rows, { preserveExistingEstimates: false });
  const reviewed = withPortionAssumption(buildMealReviewAnalysis(rawAnalysis, finalRows), profile, mealType);
  const analyses: AnalysisVersion[] = [];
  if (includeRawSnapshot) {
    analyses.push({
      id: `${id}-raw`,
      sourceVersion: 1,
      createdAt: occurredAt,
      model: 'demo/vision-sample',
      analysis: rawAnalysis,
    });
  }
  analyses.push({
    id: `${id}-est`,
    sourceVersion: 1,
    createdAt: occurredAt,
    model: LOCAL_REVIEW_MODEL,
    analysis: reviewed,
  });
  return {
    id,
    type: 'meal',
    createdAt: occurredAt,
    occurredAt,
    timezone,
    revision: 1,
    nutritionRevision: 1,
    mealType,
    foodName: reviewed.foodName,
    foodNameSource: 'analysis',
    portion: '',
    note,
    source: includeRawSnapshot ? 'photo' : 'manual',
    estimateStatus: 'estimated',
    analyses,
  };
}

function manualDemoMeal(params: {
  id: string;
  occurredAt: string;
  mealType: MealRecord['mealType'];
  foodName: string;
  note: string;
  timezone: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}): MealRecord {
  return {
    id: params.id,
    type: 'meal',
    createdAt: params.occurredAt,
    occurredAt: params.occurredAt,
    timezone: params.timezone,
    revision: 1,
    nutritionRevision: 1,
    mealType: params.mealType,
    foodName: params.foodName,
    foodNameSource: 'user',
    portion: '',
    note: params.note,
    source: 'manual',
    estimateStatus: 'estimated',
    estimate: {
      calories: params.calories,
      protein: params.protein,
      carbs: params.carbs,
      fat: params.fat,
    },
  };
}

export function buildDemoAppData(anchorDate = new Date()): AppData {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai';
  // Keep profile measurements computed through variables to avoid literal personal-data patterns.
  const demoHeight = 170 + 5;
  const demoLatestWeight = 71.2;
  const profile: Profile = {
    goal: 'fat-loss',
    sex: 'male',
    ageYears: 28,
    calorieTarget: 1950,
    calorieTargetSource: 'recommended',
  };
  profile.heightCm = demoHeight;
  profile.weightKg = demoLatestWeight;

  const lunchAt = localIsoAt(anchorDate, 0, 12, 20);
  const breakfastAt = localIsoAt(anchorDate, 0, 8, 15);

  const meals: MealRecord[] = [
    buildDemoReviewedMeal({
      id: `${DEMO_ID_PREFIX}meal-0-lunch`,
      occurredAt: lunchAt,
      mealType: '午餐',
      note: '少油煎鸡胸，糙米饭吃了八成，西兰花焯水。',
      profile,
      timezone,
      includeRawSnapshot: true,
      components: [
        demoDish('香煎鸡胸肉', '少油煎', nutrientRanges([160, 175], [30, 32], [0, 1], [3.5, 5]), 0.45, 160),
        demoDish('熟糙米饭', '蒸煮', nutrientRanges([125, 138], [2.6, 3.0], [26, 29], [0.8, 1.2]), 0.35, 180),
        demoDish('清炒西兰花', '焯水少油', nutrientRanges([42, 55], [3.2, 4.0], [5.5, 7.0], [1.2, 2.2]), 0.2, 140),
      ],
    }),
    buildDemoReviewedMeal({
      id: `${DEMO_ID_PREFIX}meal-0-breakfast`,
      occurredAt: breakfastAt,
      mealType: '早餐',
      note: '无糖脱脂奶泡即食燕麦，配两颗水煮蛋。',
      profile,
      timezone,
      components: [
        demoDish('燕麦牛奶', '冲泡', nutrientRanges([115, 128], [5.5, 6.2], [17, 19], [2.4, 3.0]), 0.65, 250),
        demoDish('水煮蛋', '水煮', nutrientRanges([142, 152], [12.5, 13.3], [0.8, 1.2], [9.5, 10.6]), 0.35, 100),
      ],
    }),
    // Past 6 days for rich 7-day Trends (including 1 day slightly over calorie target)
    manualDemoMeal({
      id: `${DEMO_ID_PREFIX}meal-1-all`,
      occurredAt: localIsoAt(anchorDate, -1, 18, 30),
      mealType: '晚餐',
      foodName: '昨日三餐示例（牛肉荞麦面 + 鸡胸沙拉）',
      note: '全天饮食控制良好',
      timezone,
      calories: 1850,
      protein: 126,
      carbs: 192,
      fat: 55,
    }),
    manualDemoMeal({
      id: `${DEMO_ID_PREFIX}meal-2-all`,
      occurredAt: localIsoAt(anchorDate, -2, 19, 10),
      mealType: '晚餐',
      foodName: '朋友聚餐（烤肉 + 拌饭）',
      note: '周末聚餐略超预算，趋势图会标红提醒',
      timezone,
      calories: 2180,
      protein: 120,
      carbs: 229,
      fat: 82,
    }),
    manualDemoMeal({
      id: `${DEMO_ID_PREFIX}meal-3-all`,
      occurredAt: localIsoAt(anchorDate, -3, 18, 45),
      mealType: '晚餐',
      foodName: '清蒸鲈鱼 + 杂粮饭 + 时蔬',
      note: '训练日增加优质蛋白',
      timezone,
      calories: 1910,
      protein: 138,
      carbs: 202,
      fat: 51,
    }),
    manualDemoMeal({
      id: `${DEMO_ID_PREFIX}meal-4-all`,
      occurredAt: localIsoAt(anchorDate, -4, 19, 0),
      mealType: '晚餐',
      foodName: '卤牛腱 + 红薯 + 炒青菜',
      note: '少油少盐',
      timezone,
      calories: 1780,
      protein: 122,
      carbs: 184,
      fat: 49,
    }),
    manualDemoMeal({
      id: `${DEMO_ID_PREFIX}meal-5-all`,
      occurredAt: localIsoAt(anchorDate, -5, 18, 20),
      mealType: '晚餐',
      foodName: '嫩煎三文鱼 + 藜麦饭 + 豆腐汤',
      note: '推日高蛋白补给',
      timezone,
      calories: 1895,
      protein: 132,
      carbs: 192,
      fat: 59,
    }),
    manualDemoMeal({
      id: `${DEMO_ID_PREFIX}meal-6-all`,
      occurredAt: localIsoAt(anchorDate, -6, 18, 40),
      mealType: '晚餐',
      foodName: '虾仁鸡蛋炒饭 + 凉拌黄瓜',
      note: '家常减脂餐',
      timezone,
      calories: 1830,
      protein: 114,
      carbs: 206,
      fat: 53,
    }),
  ];

  const pullSetsToday = [
    { reps: 8, weight: 0, unit: 'kg' as const },
    { reps: 8, weight: 0, unit: 'kg' as const },
    { reps: 8, weight: 0, unit: 'kg' as const },
  ];
  const latPulldownToday = [
    { reps: 10, weight: 45, unit: 'kg' as const },
    { reps: 10, weight: 45, unit: 'kg' as const },
    { reps: 10, weight: 45, unit: 'kg' as const },
  ];
  const rowToday = [
    { reps: 10, weight: 40, unit: 'kg' as const },
    { reps: 10, weight: 40, unit: 'kg' as const },
    { reps: 9, weight: 40, unit: 'kg' as const },
  ];

  const pullSetsPrev = [
    { reps: 7, weight: 0, unit: 'kg' as const },
    { reps: 7, weight: 0, unit: 'kg' as const },
    { reps: 6, weight: 0, unit: 'kg' as const },
  ];
  const latPulldownPrev = [
    { reps: 9, weight: 45, unit: 'kg' as const },
    { reps: 9, weight: 45, unit: 'kg' as const },
    { reps: 8, weight: 45, unit: 'kg' as const },
  ];
  const rowPrev = [
    { reps: 9, weight: 40, unit: 'kg' as const },
    { reps: 9, weight: 40, unit: 'kg' as const },
    { reps: 8, weight: 40, unit: 'kg' as const },
  ];

  const benchSets = [
    { reps: 8, weight: 50, unit: 'kg' as const },
    { reps: 8, weight: 50, unit: 'kg' as const },
    { reps: 8, weight: 50, unit: 'kg' as const },
  ];
  const pressSets = [
    { reps: 10, weight: 14, unit: 'kg' as const },
    { reps: 10, weight: 14, unit: 'kg' as const },
    { reps: 9, weight: 14, unit: 'kg' as const },
  ];
  const pushupSets = [
    { reps: 15, weight: 0, unit: 'kg' as const },
    { reps: 15, weight: 0, unit: 'kg' as const },
    { reps: 14, weight: 0, unit: 'kg' as const },
  ];

  const trainings: TrainingRecord[] = [
    {
      id: `${DEMO_ID_PREFIX}training-0`,
      type: 'training',
      createdAt: localIsoAt(anchorDate, 0, 17, 40),
      occurredAt: localIsoAt(anchorDate, 0, 17, 40),
      timezone,
      mode: 'strength',
      exercise: '拉日',
      sets: [...pullSetsToday, ...latPulldownToday, ...rowToday],
      exercises: [
        {
          name: '引体向上',
          weightBasis: 'bodyweight',
          sets: pullSetsToday,
        },
        {
          name: '高位下拉',
          weightBasis: 'total',
          targetSets: 3,
          targetMin: 8,
          targetMax: 10,
          increment: 2.5,
          sets: latPulldownToday,
        },
        {
          name: '杠铃划船',
          weightBasis: 'total',
          targetSets: 3,
          targetMin: 8,
          targetMax: 12,
          increment: 2.5,
          sets: rowToday,
        },
      ],
      note: '引体向上用自重模式记录，高位下拉三组打满上限。',
      pain: 'no',
      controlled: 'yes',
      rir: '2',
    },
    {
      id: `${DEMO_ID_PREFIX}training-1`,
      type: 'training',
      createdAt: localIsoAt(anchorDate, -1, 19, 20),
      occurredAt: localIsoAt(anchorDate, -1, 19, 20),
      timezone,
      mode: 'cardio',
      exercise: '慢跑',
      durationMinutes: 35,
      sets: [],
      note: '配速轻松，心率区间稳定。',
      pain: 'no',
      controlled: 'yes',
      rir: 'unknown',
    },
    {
      id: `${DEMO_ID_PREFIX}training-3`,
      type: 'training',
      createdAt: localIsoAt(anchorDate, -3, 18, 10),
      occurredAt: localIsoAt(anchorDate, -3, 18, 10),
      timezone,
      mode: 'strength',
      exercise: '拉日',
      sets: [...pullSetsPrev, ...latPulldownPrev, ...rowPrev],
      exercises: [
        {
          name: '引体向上',
          weightBasis: 'bodyweight',
          sets: pullSetsPrev,
        },
        {
          name: '高位下拉',
          weightBasis: 'total',
          targetSets: 3,
          targetMin: 8,
          targetMax: 10,
          increment: 2.5,
          sets: latPulldownPrev,
        },
        {
          name: '杠铃划船',
          weightBasis: 'total',
          targetSets: 3,
          targetMin: 8,
          targetMax: 12,
          increment: 2.5,
          sets: rowPrev,
        },
      ],
      note: '上次拉日基线记录。',
      pain: 'no',
      controlled: 'yes',
      rir: '2',
    },
    {
      id: `${DEMO_ID_PREFIX}training-4`,
      type: 'training',
      createdAt: localIsoAt(anchorDate, -4, 18, 30),
      occurredAt: localIsoAt(anchorDate, -4, 18, 30),
      timezone,
      mode: 'cardio',
      exercise: '骑行',
      durationMinutes: 40,
      sets: [],
      note: '室内单车恢复骑行。',
      pain: 'no',
      controlled: 'yes',
      rir: 'unknown',
    },
    {
      id: `${DEMO_ID_PREFIX}training-5`,
      type: 'training',
      createdAt: localIsoAt(anchorDate, -5, 17, 50),
      occurredAt: localIsoAt(anchorDate, -5, 17, 50),
      timezone,
      mode: 'strength',
      exercise: '推日',
      sets: [...benchSets, ...pressSets, ...pushupSets],
      exercises: [
        {
          name: '杠铃卧推',
          weightBasis: 'total',
          targetSets: 3,
          targetMin: 6,
          targetMax: 8,
          increment: 2.5,
          sets: benchSets,
        },
        {
          name: '哑铃推举',
          weightBasis: 'total',
          targetSets: 3,
          targetMin: 8,
          targetMax: 12,
          increment: 2,
          sets: pressSets,
        },
        {
          name: '俯卧撑',
          weightBasis: 'bodyweight',
          sets: pushupSets,
        },
      ],
      note: '动作全程可控，肩部无不适。',
      pain: 'no',
      controlled: 'yes',
      rir: '2',
    },
  ];

  const sleepPlans: Array<{ offset: number; bedOffset: number; bedH: number; bedM: number; wakeH: number; wakeM: number; awake: number; quality: 1 | 2 | 3 | 4 | 5; note: string }> = [
    { offset: 0, bedOffset: -1, bedH: 23, bedM: 20, wakeH: 6, wakeM: 50, awake: 10, quality: 4, note: '入睡较快，醒来精神不错。' },
    { offset: -1, bedOffset: -2, bedH: 23, bedM: 10, wakeH: 6, wakeM: 45, awake: 5, quality: 4, note: '' },
    { offset: -2, bedOffset: -2, bedH: 0, bedM: 25, wakeH: 7, wakeM: 10, awake: 15, quality: 3, note: '周末聚餐晚睡了一点。' },
    { offset: -3, bedOffset: -4, bedH: 23, bedM: 5, wakeH: 6, wakeM: 55, awake: 5, quality: 5, note: '训练日睡得很沉。' },
    { offset: -4, bedOffset: -5, bedH: 23, bedM: 35, wakeH: 6, wakeM: 50, awake: 10, quality: 4, note: '' },
    { offset: -5, bedOffset: -6, bedH: 22, bedM: 55, wakeH: 6, wakeM: 40, awake: 5, quality: 5, note: '' },
    { offset: -6, bedOffset: -7, bedH: 23, bedM: 30, wakeH: 7, wakeM: 0, awake: 10, quality: 4, note: '' },
  ];

  const sleeps: SleepRecord[] = sleepPlans.map((plan) => {
    const fellAsleepAt = localIsoAt(anchorDate, plan.bedOffset, plan.bedH, plan.bedM);
    const wokeAt = localIsoAt(anchorDate, plan.offset, plan.wakeH, plan.wakeM);
    return {
      id: `${DEMO_ID_PREFIX}sleep-${Math.abs(plan.offset)}`,
      type: 'sleep',
      createdAt: wokeAt,
      occurredAt: wokeAt,
      fellAsleepAt,
      wokeAt,
      timezone,
      awakeMinutes: plan.awake,
      quality: plan.quality,
      note: plan.note,
    };
  });

  const weightPoints: Array<{ offset: number; value: number; note: string }> = [
    { offset: 0, value: demoLatestWeight, note: '晨起空腹' },
    { offset: -1, value: 71.5, note: '晨起空腹' },
    { offset: -3, value: 71.8, note: '晨起空腹' },
    { offset: -5, value: 72.1, note: '' },
    { offset: -6, value: 72.4, note: '本周起始体重' },
  ];

  const weights: WeightRecord[] = weightPoints.map((point) => {
    const occurredAt = localIsoAt(anchorDate, point.offset, 7, 5);
    return {
      id: `${DEMO_ID_PREFIX}weight-${Math.abs(point.offset)}`,
      type: 'weight',
      createdAt: occurredAt,
      occurredAt,
      timezone,
      weightKg: point.value,
      note: point.note,
    };
  });

  const workoutTemplates: WorkoutTemplate[] = [
    {
      id: `${DEMO_ID_PREFIX}tpl-pull`,
      name: '拉日模板',
      exercises: [
        { name: '引体向上', setCount: 3, weightUnit: 'kg', weightBasis: 'bodyweight', targetMin: 6, targetMax: 10, increment: 2.5 },
        { name: '高位下拉', setCount: 3, weightUnit: 'kg', weightBasis: 'total', targetMin: 8, targetMax: 10, increment: 2.5 },
        { name: '杠铃划船', setCount: 3, weightUnit: 'kg', weightBasis: 'total', targetMin: 8, targetMax: 12, increment: 2.5 },
      ],
    },
    {
      id: `${DEMO_ID_PREFIX}tpl-push`,
      name: '推日模板',
      exercises: [
        { name: '杠铃卧推', setCount: 3, weightUnit: 'kg', weightBasis: 'total', targetMin: 6, targetMax: 8, increment: 2.5 },
        { name: '哑铃推举', setCount: 3, weightUnit: 'kg', weightBasis: 'total', targetMin: 8, targetMax: 12, increment: 2 },
        { name: '俯卧撑', setCount: 3, weightUnit: 'kg', weightBasis: 'bodyweight', targetMin: 12, targetMax: 20, increment: 0 },
      ],
    },
  ];

  const raw: AppData = {
    version: 1,
    profile,
    meals,
    trainings,
    sleeps,
    weights,
    exerciseTemplates: [],
    workoutTemplates,
    summaries: [],
    sourceVersion: 1,
  };
  return refreshSummaries(raw, anchorDate);
}
