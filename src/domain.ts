import type { AppData, DailySummary, MealAnalysis, MealRecord, NutrientRange, NutrientRanges, SleepRecord, TrainingExercise, TrainingRecord, WeightRecord } from './types';
import { evaluateCalorieTarget } from './calorie-status';
import { latestWeightRecord, syncProfileWeight } from './weight-records';

export function localDate(value: string | Date = new Date()): string {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function formatterByTimezone(locale: string, options: Intl.DateTimeFormatOptions) {
  const cache = new Map<string, Intl.DateTimeFormat>();
  return (timezone: string) => {
    const cached = cache.get(timezone);
    if (cached) return cached;
    const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: timezone });
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(timezone, formatter);
    return formatter;
  };
}

const recordDateFormatter = formatterByTimezone('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' });
const clockFormatter = formatterByTimezone('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

export function recordLocalDate(record: MealRecord | TrainingRecord | SleepRecord | WeightRecord): string {
  const value = record.type === 'sleep' ? record.wokeAt : record.occurredAt;
  if (!record.timezone) return localDate(value);
  const parts = recordDateFormatter(record.timezone).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function sleepStats(record: Pick<SleepRecord, 'fellAsleepAt' | 'wokeAt' | 'awakeMinutes'>) {
  const intervalMinutes = (Date.parse(record.wokeAt) - Date.parse(record.fellAsleepAt)) / 60000;
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0 || intervalMinutes > 1440) throw new Error('睡眠时间区间应大于 0 且不超过 24 小时');
  const awake = record.awakeMinutes;
  if (awake !== null && (!Number.isFinite(awake) || awake < 0 || awake > intervalMinutes)) throw new Error('清醒时长不能超过睡眠时间区间');
  // Missing optional waking time does not invalidate the entered sleep interval.
  // Keep the raw null in storage; subtract waking minutes only when supplied.
  return { intervalMinutes, asleepMinutes: intervalMinutes - (awake ?? 0) };
}

function validSleepStats(record: SleepRecord): ReturnType<typeof sleepStats> | null {
  try {
    const stats = sleepStats(record);
    return Number.isFinite(stats.asleepMinutes) ? stats : null;
  } catch {
    return null;
  }
}

export function dailySleepHours(sleeps: readonly SleepRecord[]): number | null {
  let minutes: number | null = null;
  for (const record of sleeps) {
    const stats = validSleepStats(record);
    if (stats) minutes = (minutes ?? 0) + stats.asleepMinutes;
  }
  return minutes === null ? null : minutes / 60;
}

function sleepsOnDate(sleeps: readonly SleepRecord[], date: string): SleepRecord[] {
  return sleeps.filter((record) => Number.isFinite(Date.parse(record.wokeAt)) && recordLocalDate(record) === date);
}

const minutesInDay = 1440;
const minutesToAngle = 2 * Math.PI / minutesInDay;

function clockMinutes(timestamp: string, timezone?: string): number {
  const date = new Date(timestamp);
  if (!timezone) return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  const parts = clockFormatter(timezone).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)!.value);
  return value('hour') * 60 + value('minute') + value('second') / 60;
}

function circularMean(minutes: number[]): number | null {
  if (!minutes.length) return null;
  const vector = minutes.reduce(({ x, y }, minute) => ({
    x: x + Math.cos(minute * minutesToAngle), y: y + Math.sin(minute * minutesToAngle),
  }), { x: 0, y: 0 });
  // Opposing clock times have no meaningful mean, not an arbitrary midday value.
  if (Math.hypot(vector.x, vector.y) / minutes.length < 1e-10) return null;
  return (Math.atan2(vector.y, vector.x) / minutesToAngle + minutesInDay) % minutesInDay;
}

function minuteClock(minute: number | null): string | null {
  if (minute === null) return null;
  const rounded = Math.round(minute) % minutesInDay;
  return `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
}

export function sleepRegularityStats(sleeps: SleepRecord[]) {
  const bedtimes: number[] = [];
  const wakeTimes: number[] = [];
  let sleepMinutes = 0;
  let quality = 0;
  let qualitySampleCount = 0;
  for (const record of sleeps) {
    try {
      const { asleepMinutes } = sleepStats(record);
      const bedtime = clockMinutes(record.fellAsleepAt, record.timezone);
      const wakeTime = clockMinutes(record.wokeAt, record.timezone);
      bedtimes.push(bedtime);
      wakeTimes.push(wakeTime);
      sleepMinutes += asleepMinutes;
      if (record.quality !== undefined) {
        quality += record.quality;
        qualitySampleCount++;
      }
    } catch {
      // A damaged interval or time zone doesn't become a zero-valued sample.
    }
  }
  const sampleCount = bedtimes.length;
  const meanBedtime = circularMean(bedtimes);
  // Population deviation using each time's shortest distance around the clock.
  const bedtimeVariabilityMinutes = meanBedtime === null ? null : Math.sqrt(bedtimes.reduce((sum, minute) => {
    const distance = Math.abs(minute - meanBedtime);
    return sum + Math.min(distance, minutesInDay - distance) ** 2;
  }, 0) / sampleCount);
  return {
    sampleCount, qualitySampleCount,
    averageBedtime: minuteClock(meanBedtime), averageWakeTime: minuteClock(circularMean(wakeTimes)),
    bedtimeVariabilityMinutes,
    averageSleepMinutes: sampleCount ? sleepMinutes / sampleCount : null,
    averageQuality: qualitySampleCount ? quality / qualitySampleCount : null,
  };
}

export function parseSleepTimes(date: string, start: string, end: string): { fellAsleepAt: string; wokeAt: string } {
  const clock = /^([01]\d|2[0-3]):([0-5]\d)$/;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !clock.test(start) || !clock.test(end)) throw new Error('日期和时间格式不正确，请使用 YYYY-MM-DD 和 HH:mm');
  const wake = new Date(`${date}T${end}:00`);
  const sleep = new Date(`${date}T${start}:00`);
  if (!Number.isFinite(wake.getTime()) || localDate(wake) !== date) throw new Error('日期不存在');
  if (sleep >= wake) sleep.setDate(sleep.getDate() - 1);
  if (start === end) throw new Error('入睡与起床时间不能相同');
  return { fellAsleepAt: sleep.toISOString(), wokeAt: wake.toISOString() };
}

/** Per-exercise view of a session; legacy records become a single exercise named after the record. */
export function trainingExercises(record: Pick<TrainingRecord, 'exercise' | 'sets' | 'exercises'>): TrainingExercise[] {
  return record.exercises?.length ? record.exercises : [{ name: record.exercise, sets: record.sets }];
}

const setsText = (sets: TrainingExercise['sets']) => sets.map((s) => `${s.isWarmup ? '热身' : '工作组'} ${s.weight} ${s.unit} × ${s.reps} 次`).join('，');

type ExerciseTargets = Pick<TrainingExercise, 'weightBasis' | 'targetSets' | 'targetMin' | 'targetMax' | 'increment'>;

export type ExercisePerformance = ExerciseTargets & {
  sets: TrainingExercise['sets'];
  occurredAt: string;
  recordId: string;
};

export function previousExercisePerformance(exerciseName: string, beforeOccurredAt: string, excludeRecordId: string | undefined, history: TrainingRecord[]): ExercisePerformance | undefined {
  const name = exerciseName.trim().toLocaleLowerCase();
  const before = Date.parse(beforeOccurredAt);
  if (!name) return undefined;
  let previous: { record: TrainingRecord; exercise: TrainingExercise } | undefined;
  let previousTime = -Infinity;
  for (const record of history) {
    if (record.id === excludeRecordId || record.mode === 'cardio') continue;
    const time = Date.parse(record.occurredAt);
    if (!(time < before) || time < previousTime || (time === previousTime && previous && record.id >= previous.record.id)) continue;
    const exercise = trainingExercises(record).find((item) => item.name.trim().toLocaleLowerCase() === name && item.sets.some((set) => !set.isWarmup));
    if (exercise) {
      previous = { record, exercise };
      previousTime = time;
    }
  }
  if (!previous) return undefined;
  const { record, exercise } = previous;
  return {
    sets: exercise.sets.filter((set) => !set.isWarmup),
    weightBasis: exercise.weightBasis ?? record.weightBasis,
    targetSets: exercise.targetSets ?? record.targetSets,
    targetMin: exercise.targetMin ?? record.targetMin,
    targetMax: exercise.targetMax ?? record.targetMax,
    increment: exercise.increment ?? record.increment,
    occurredAt: record.occurredAt,
    recordId: record.id,
  };
}

type ExerciseAdviceContext = Pick<TrainingRecord, 'occurredAt' | 'pain' | 'controlled' | 'rir'> & {
  recordId?: string;
  fallbackWeightBasis?: TrainingRecord['weightBasis'];
  fallbackTargetSets?: number;
  fallbackTargetMin?: number;
  fallbackTargetMax?: number;
  fallbackIncrement?: number;
};

export type ExerciseAdviceResult = {
  exerciseName: string;
  status: 'increase-weight' | 'increase-reps' | 'hold' | 'caution' | 'baseline' | 'needs-info';
  message: string;
  /** Empty when there's nothing additional to suggest, or no historical performance to show. */
  nextHint: string;
  previousSummary: string;
};

const positiveNumber = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const positiveInteger = (value: number | undefined): value is number => positiveNumber(value) && Number.isInteger(value);

function uniformLoad(sets: TrainingExercise['sets']) {
  const first = sets[0];
  return first && Number.isFinite(first.weight) && first.weight >= 0
    && sets.every((set) => positiveInteger(set.reps) && set.weight === first.weight && set.unit === first.unit) ? first : undefined;
}

function trainingLoadLabel(set: TrainingExercise['sets'][number], basis: TrainingRecord['weightBasis']): string {
  if (basis === 'bodyweight') return '自重';
  return `${set.weight} ${set.unit}${basis === 'per-hand' ? '（每只）' : ''}`;
}

function progressionAdvice(exercise: TrainingExercise, context: ExerciseAdviceContext, history: TrainingRecord[], legacy = false): ExerciseAdviceResult {
  const exerciseName = exercise.name.trim();
  const previous = previousExercisePerformance(exerciseName, context.occurredAt, context.recordId, history);
  const previousSummary = previous ? `上次：${previous.sets.map((set) => `工作组 ${trainingLoadLabel(set, previous.weightBasis)} × ${set.reps} 次`).join('，')}。` : '';
  const result = (status: ExerciseAdviceResult['status'], message: string, nextHint = ''): ExerciseAdviceResult =>
    ({ exerciseName, status, message, nextHint, previousSummary });
  if (context.pain === 'yes') return result('caution', '记录了疼痛，暂停增加负荷，先评估不适原因。');
  if (context.controlled === 'no' || context.rir === '0' || context.rir === '1') {
    return result('hold', '本次动作控制或余力不足，暂不增加重量和次数。');
  }

  const work = exercise.sets.filter((set) => !set.isWarmup);
  const basis = exercise.weightBasis ?? context.fallbackWeightBasis;
  const targetSets = exercise.targetSets ?? context.fallbackTargetSets ?? (legacy ? undefined : work.length);
  const targetMin = exercise.targetMin ?? context.fallbackTargetMin;
  const targetMax = exercise.targetMax ?? context.fallbackTargetMax;
  const increment = exercise.increment ?? context.fallbackIncrement;
  const load = uniformLoad(work);
  const previousLoad = previous && uniformLoad(previous.sets);
  const sameLoad = Boolean(previous && previous.weightBasis === basis && load && previousLoad
    && load.weight === previousLoad.weight && load.unit === previousLoad.unit);
  const feedback = '补充疼痛、动作控制与剩余次数反馈后，再提供进阶参考。';
  const safe = context.pain === 'no' && context.controlled === 'yes' && ['2', '3', '4+'].includes(context.rir);

  if (!positiveInteger(targetSets) || !positiveInteger(targetMin) || !positiveInteger(targetMax) || targetMin > targetMax
    || (legacy && (!positiveNumber(increment) || !basis || basis === 'bodyweight'))) {
    const hint = '补充目标组数、次数区间和最小加重后，再提供进阶参考。';
    if (sameLoad && previous) {
      const reps = work.reduce((sum, set) => sum + set.reps, 0);
      const difference = reps - previous.sets.reduce((sum, set) => sum + set.reps, 0);
      const change = difference > 0 ? `增加 ${difference} 次` : difference < 0 ? `略减 ${-difference} 次` : '持平';
      return result('needs-info', `同重量下，本次工作组总次数为 ${reps} 次，较上次${change}。`, hint);
    }
    return result('needs-info', previous ? '可回顾上次工作组；重量或口径不同时不直接比较总次数。' : hint, previous ? hint : '');
  }
  // The legacy string surface never gives tentative progression numbers without feedback.
  if (legacy && !safe) return result('needs-info', feedback);
  if (!basis || basis === 'bodyweight' || !load || load.weight <= 0 || work.length !== targetSets) {
    return result('hold', '工作组数量或重量无法与目标比较，暂不提供进阶建议。');
  }
  if (!previous || !sameLoad || previous.sets.length !== targetSets || (previous.targetSets ?? previous.sets.length) !== targetSets) {
    return result(previous ? 'hold' : 'baseline', '还没有可比较的同动作、同重量、同目标组数记录，先保持当前记录。');
  }

  if (work.every((set) => set.reps >= targetMax)) {
    const reached = '本次已达目标上限。';
    if (!positiveNumber(increment)) return result('needs-info', reached, safe ? '填写最小加重后，再评估下次重量。' : feedback);
    const step = trainingLoadLabel({ ...load, weight: increment }, basis);
    if (!safe) return result('needs-info', reached, `勾选无疼痛、动作可控且余力≥2 后，可评估下次加重 ${step}。`);
    const nextWeight = Number((load.weight + increment).toPrecision(15));
    if (!Number.isFinite(nextWeight) || nextWeight <= load.weight) return result('hold', reached, '请核对重量和最小加重。');
    return result('increase-weight', '全部工作组达标。', `下次可尝试 ${trainingLoadLabel({ ...load, weight: nextWeight }, basis)}，增加 ${step}。`);
  }
  const nextReps = work.map((set) => Math.min(set.reps + 1, targetMax)).join('/');
  const weight = trainingLoadLabel(load, basis);
  return safe
    ? result('increase-reps', '部分工作组未达目标上限。', `保持 ${weight}，下次可尝试 ${nextReps} 次。`)
    : result('needs-info', feedback, `保持 ${weight}，巩固动作，状态良好时可尝试 ${nextReps} 次。`);
}

export function exerciseProgressionAdvice(exercise: TrainingExercise, context: ExerciseAdviceContext, history: TrainingRecord[]): ExerciseAdviceResult {
  return progressionAdvice(exercise, context, history);
}

function progressionSummary(record: TrainingRecord, history: TrainingRecord[], legacy = false): { headline: string; items: ExerciseAdviceResult[] } {
  if (record.mode === 'cardio') {
    const completed = record.durationMinutes === undefined ? `${record.exercise}时长未填写。` : `已完成 ${record.durationMinutes} 分钟${record.exercise}。`;
    return { headline: `${completed}根据身体感受安排恢复。`, items: [] };
  }
  const exercises = trainingExercises(record);
  const context: ExerciseAdviceContext = {
    occurredAt: record.occurredAt, recordId: record.id, pain: record.pain, controlled: record.controlled, rir: record.rir,
    fallbackWeightBasis: record.weightBasis, fallbackTargetSets: record.targetSets,
    fallbackTargetMin: record.targetMin, fallbackTargetMax: record.targetMax, fallbackIncrement: record.increment,
  };
  const items = exercises.map((exercise) => progressionAdvice(exercise, context, history, legacy));
  const work = exercises.reduce((sum, exercise) => sum + exercise.sets.filter((set) => !set.isWarmup).length, 0);
  const headline = items.length === 1 ? items[0].message : `本次完成 ${items.length} 个动作、${work} 个工作组。`;
  return { headline, items };
}

function trainingRecoveryHint(items: ExerciseAdviceResult[], recentSleepHours?: number | null): string | null {
  if (recentSleepHours == null || recentSleepHours < 0 || recentSleepHours >= 6 || !Number.isFinite(recentSleepHours)) return null;
  return items.some(({ status }) => status === 'increase-weight' || status === 'increase-reps')
    ? '本次睡眠不足 6 小时，下次训练可先维持当前重量并观察恢复状态。'
    : null;
}

export function sessionProgressionSummary(
  record: TrainingRecord, history: TrainingRecord[], recentSleepHours?: number | null,
): { headline: string; items: ExerciseAdviceResult[] } {
  const { headline, items } = progressionSummary(record, history);
  const recovery = trainingRecoveryHint(items, recentSleepHours);
  return { headline: recovery ? `${headline} ${recovery}` : headline, items };
}

export function trainingAdvice(record: TrainingRecord, history: TrainingRecord[], recentSleepHours?: number | null): string {
  const { headline, items } = progressionSummary(record, history, !record.exercises?.length);
  const text = (item: ExerciseAdviceResult) => [item.message, item.nextHint, item.previousSummary].filter(Boolean).join(' ');
  if (!items.length) return headline;
  const advice = items.length === 1 ? text(items[0]) : [headline, ...items.map((item) => `${item.exerciseName}：${text(item)}`)].join(' ');
  const recovery = trainingRecoveryHint(items, recentSleepHours);
  return recovery ? `${advice} ${recovery}` : advice;
}

export type MealNutrient = keyof NutrientRanges;
export type MealNutritionStatus = Record<MealNutrient, NutrientRange | null> & {
  hasCalories: boolean;
  hasAnyNutrient: boolean;
  hasUnconfirmedSuggestedQuantity: boolean;
  allSuggestedOnly: boolean;
  isIncomplete: boolean;
  missingLabels: string[];
  countedDishes: number;
  totalDishes: number;
  needsPortionInput: boolean;
};

const quantityNutritionMethods = new Set(['user-quantity-v2', 'ai-per100g-v3', 'reference-quantity-v1']);
export const LEGACY_UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTION = '热量仍沿用按目标建议量预填，尚未核对实际克数。';
export const UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTION = '热量仍沿用按常规份量预填，尚未核对实际克数。';
export const UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTIONS = [
  UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTION, LEGACY_UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTION,
] as const;

export function isQuantityBasedMealAnalysis(analysis?: MealAnalysis): boolean {
  return quantityNutritionMethods.has(analysis?.nutritionSource?.method ?? '');
}

export function hasSuggestedMealCalories(analysis?: MealAnalysis): boolean {
  return (analysis?.nutritionSource?.method === 'manual-total-v1'
    && UNCONFIRMED_SUGGESTED_CALORIES_ASSUMPTIONS.some((marker) => analysis.assumptions?.includes(marker)))
    || (isQuantityBasedMealAnalysis(analysis)
      && (analysis?.components?.some(({ userQuantity }) => userQuantity?.origin === 'estimated') ?? false));
}

/** Only the latest analysis of the saved revision can contribute to today's totals. */
export function mealNutritionStatus(meal: MealRecord): MealNutritionStatus {
  const version = meal.analyses?.at(-1);
  const analysis = version?.sourceVersion === (meal.revision ?? 1) ? version.analysis : undefined;
  const coverage = analysis?.coverage;
  const components = analysis?.components?.length ?? 0;
  const totalDishes = coverage?.total ?? components;
  const quantityBased = isQuantityBasedMealAnalysis(analysis);
  const countedDishes = coverage?.counted ?? (analysis?.status === 'estimated' && !quantityBased ? totalDishes : 0);
  const missingQuantity = coverage?.missingQuantityLabels ?? [];
  const unknownNutrition = coverage?.unknownNutritionLabels ?? [];
  const analysisIsCountable = analysis?.status === 'estimated'
    || (analysis?.status === 'approximate' && countedDishes > 0);
  const estimate = meal.estimateStatus === 'estimated' ? meal.estimate : undefined;
  const quantities = quantityBased && !estimate
    ? analysis?.components?.flatMap(({ userQuantity }) => userQuantity ? [userQuantity] : []) ?? []
    : [];
  const hasEstimatedQuantity = quantities.some(({ origin }) => origin === 'estimated');
  const range = (nutrient: MealNutrient): NutrientRange | null => {
    if (estimate) {
      const value = estimate[nutrient];
      return Number.isFinite(value) ? { min: value, max: value } : null;
    }
    return analysisIsCountable ? analysis?.[nutrient] ?? null : null;
  };
  const calories = range('calories');
  const preservedSuggestedCalories = !estimate && calories !== null && analysis?.nutritionSource?.method === 'manual-total-v1'
    && hasSuggestedMealCalories(analysis);
  const protein = range('protein');
  const carbs = range('carbs');
  const fat = range('fat');
  return {
    calories, protein, carbs, fat,
    hasCalories: calories !== null,
    hasAnyNutrient: [calories, protein, carbs, fat].some((value) => value !== null),
    hasUnconfirmedSuggestedQuantity: preservedSuggestedCalories || hasEstimatedQuantity,
    allSuggestedOnly: preservedSuggestedCalories || (hasEstimatedQuantity && quantities.every(({ origin }) => origin === 'estimated')),
    isIncomplete: quantityBased && (analysis?.nutritionSource?.coverage === 'incomplete' || missingQuantity.length > 0 || unknownNutrition.length > 0),
    missingLabels: quantityBased ? [...new Set([...missingQuantity, ...unknownNutrition])] : [],
    countedDishes,
    totalDishes,
    needsPortionInput: missingQuantity.length > 0 || ((components > 0 || totalDishes > 0) && countedDishes === 0),
  };
}

export function mealNutrientRange(meal: MealRecord, nutrient: MealNutrient): NutrientRange | null {
  return mealNutritionStatus(meal)[nutrient];
}

export function mealCalories(meal: MealRecord): NutrientRange | null {
  return mealNutrientRange(meal, 'calories');
}

function sumMealNutrient(nutrition: MealNutritionStatus[], nutrient: MealNutrient): NutrientRange | null {
  return nutrition.reduce<NutrientRange | null>((total, status) => {
    const range = status[nutrient];
    if (!range) return total;
    return { min: (total?.min ?? 0) + range.min, max: (total?.max ?? 0) + range.max };
  }, null);
}

export function sumConfirmedMealMinCalories(nutrition: readonly MealNutritionStatus[]): number | null {
  let total: number | null = null;
  for (const status of nutrition) {
    if (status.hasCalories && status.calories && !status.hasUnconfirmedSuggestedQuantity) {
      total = (total ?? 0) + status.calories.min;
    }
  }
  return total;
}

function evaluateDailyMealCalories(nutrition: MealNutritionStatus[], target: number | null) {
  const known = nutrition.filter((status) => status.hasCalories);
  const confirmedMinCalories = sumConfirmedMealMinCalories(nutrition);
  const unconfirmedOnly = known.length > 0 && known.every((status) => status.allSuggestedOnly);
  const calorieStatus = evaluateCalorieTarget(
    sumMealNutrient(nutrition, 'calories'), target, known.length < nutrition.length || nutrition.some((status) => status.isIncomplete),
    { unconfirmedOnly, hasSuggestedOnly: !unconfirmedOnly && known.some((status) => status.hasUnconfirmedSuggestedQuantity), confirmedMinCalories },
  );
  return { calorieStatus, confirmedMinCalories, knownMeals: known.length };
}

export function todayFocusMessage(data: AppData, date = localDate()): string {
  const training = data.trainings.filter((record) => recordLocalDate(record) === date);
  if (training.some((record) => record.pain === 'yes')) return '训练时有疼痛，暂停增加负荷，先评估不适原因。';
  const hours = dailySleepHours(sleepsOnDate(data.sleeps, date));
  const nutrition = data.meals.filter((record) => recordLocalDate(record) === date).map(mealNutritionStatus);
  if (!training.length && hours === null && !nutrition.length) {
    const weightOnly = data.weights?.some((record) => recordLocalDate(record) === date);
    return `今天暂无${weightOnly ? '饮食、训练或睡眠' : ''}记录，可从一餐、一次训练或一段睡眠开始。`;
  }
  const unconfirmedMeals = nutrition.filter((status) => status.hasUnconfirmedSuggestedQuantity).length;
  if (!unconfirmedMeals && nutrition.length && nutrition.every((status) => !status.hasAnyNutrient)) {
    return '补充本餐食用量或确认识别结果，即可实时查看今日热量与三大营养素。';
  }
  const partial = nutrition.filter((status) => status.isIncomplete);
  const { calorieStatus, confirmedMinCalories, knownMeals } = evaluateDailyMealCalories(nutrition, data.profile.calorieTarget ?? null);
  const { range, target } = calorieStatus;
  let calorieFocus: string | undefined;
  if (calorieStatus.state === 'over' && range && target !== null) {
    const overage = range.min === range.max
      ? (calorieStatus.overBy === 0 ? '已略微超出目标（不足 1 kcal）' : `已超出目标约 ${calorieStatus.overBy} kcal`)
      : calorieStatus.deltaLabel;
    const statusLabel = calorieStatus.hasSuggestedOnly ? `今日${calorieStatus.deltaLabel}` : `今日已知热量${overage}`;
    calorieFocus = `${statusLabel}，下一餐可适当控制份量。`;
    if (confirmedMinCalories !== null && confirmedMinCalories - target > target / 10) return calorieFocus;
  }
  if (hours !== null && hours < 6) return `本次估算睡眠偏短（${hours.toFixed(1)} 小时），今晚尽量提前安排休息。`;
  if (unconfirmedMeals) {
    return `有 ${unconfirmedMeals} 餐目前按常规份量预填，核对实际克数后热量与达标判断会更准确。`;
  }
  if (knownMeals >= 2 && !calorieStatus.incomplete && range && target !== null && range.max < Math.min(900, target * 0.45)) {
    return '今日已记录热量偏低，请确认是否漏记餐食或摄入过少。';
  }
  if (nutrition.length && hours === null) return '补充睡眠记录，回顾休息是否充足。';
  if (partial.length) {
    const reason = partial.every((status) => status.countedDishes > 0 && status.needsPortionInput)
      ? '尚未填写食用量' : '尚未填写食用量或缺少有效营养参考';
    return `有 ${partial.length} 餐部分菜品${reason}，补全后小计会更准确。`;
  }
  return calorieFocus ?? '根据身体感受安排饮食、活动与休息。';
}

export function summaryMarkdown(data: AppData, date = localDate(), { includeFocus = true }: { includeFocus?: boolean } = {}): string {
  const meals = data.meals.filter((r) => recordLocalDate(r) === date);
  const training = data.trainings.filter((r) => recordLocalDate(r) === date);
  const sleep = sleepsOnDate(data.sleeps, date);
  const recentSleepHours = dailySleepHours(sleep);
  const sleepLines = sleep.flatMap((record) => {
    const stats = validSleepStats(record);
    if (!stats) return [];
    return [[`- 时间区间 ${(stats.intervalMinutes / 60).toFixed(1)} 小时`, `估算睡眠 ${(stats.asleepMinutes / 60).toFixed(1)} 小时`,
      ...(record.awakeMinutes === null ? [] : [`清醒 ${record.awakeMinutes} 分钟`]),
      ...(record.quality === undefined ? [] : [`主观质量 ${record.quality}/5`]),
      ...(record.note ? [`备注：${record.note}`] : [])].join('；')];
  });
  const weight = latestWeightRecord((data.weights ?? []).filter((r) => recordLocalDate(r) === date));
  const nutrition = meals.map(mealNutritionStatus);
  const { calorieStatus, knownMeals } = evaluateDailyMealCalories(nutrition, data.profile.calorieTarget ?? null);
  const missingCalories = nutrition.length - knownMeals;
  const partialMeals = nutrition.filter((status) => status.isIncomplete).length;
  const unconfirmedMeals = nutrition.filter((status) => status.hasUnconfirmedSuggestedQuantity).length;
  const calories = calorieStatus.range;
  const macros = ([['protein', '蛋白质'], ['carbs', '碳水'], ['fat', '脂肪']] as const).flatMap(([nutrient, label]) => {
    const range = sumMealNutrient(nutrition, nutrient);
    return range ? [`${label} ${Number(range.min.toFixed(1))}～${Number(range.max.toFixed(1))} g`] : [];
  });
  const mealSummary = [
    `${meals.length} 餐`,
    calories ? `已填写菜品小计 ${Math.floor(calories.min)}～${Math.ceil(calories.max)} kcal` : '热量未记录',
    ...macros,
  ].join('，');
  const lines = [
    `# ${date} 健康摘要`, '', '## 饮食',
    meals.length ? [
      `${mealSummary}${unconfirmedMeals ? `（含 ${unconfirmedMeals} 餐按常规份量预填、尚未核对克数）` : ''}。`,
      ...(missingCalories ? [`${missingCalories} 餐未记录热量或可计算的食用量。`] : []),
      ...(partialMeals ? [`${partialMeals} 餐数据不完整，有菜品缺少实际食用数量或有效营养参考。`] : []),
    ].join(' ') : '未记录',
    ...meals.map((r, index) => {
      const { missingLabels: missing } = nutrition[index];
      return [`- ${r.mealType}：${r.foodName}${r.portion ? ` ${r.portion}` : ''}`,
        ...(missing.length ? [`未计入：${missing.join('、')}`] : []),
        ...(r.remaining ? [`剩余：${r.remaining}`] : []),
        ...(r.note ? [`备注：${r.note}`] : [])].join('；');
    }),
    '', '## 训练',
    ...(training.length ? training.map((r) => [
      `- ${r.exercise}：${r.mode === 'cardio' ? (r.durationMinutes === undefined ? '时长未填写' : `${r.durationMinutes} 分钟`) : r.exercises?.length ? r.exercises.map((e) => `${e.name}（${setsText(e.sets)}）`).join('；') : setsText(r.sets)}`,
      ...(r.pain === 'unknown' ? [] : [`疼痛：${r.pain === 'yes' ? '有' : '无'}`]),
      ...(r.controlled === 'unknown' ? [] : [`动作可控：${r.controlled === 'yes' ? '是' : '否'}`]),
      ...(r.rir === 'unknown' ? [] : [`最少剩余次数：${r.rir}`]),
      ...(r.note ? [`备注：${r.note}`] : []),
    ].join('；') + `\n  训练参考：${trainingAdvice(r, data.trainings, recentSleepHours)}`) : ['未记录']),
    '', '## 睡眠',
    ...(sleepLines.length ? sleepLines : ['未记录']),
    ...(weight ? ['', '## 体重', `体重：${weight.weightKg} kg`] : []),
    ...(includeFocus ? ['', '## 今日关注', todayFocusMessage(data, date)] : []),
    '', '来源：本地记录与规则整理。',
  ];
  return lines.join('\n');
}

export function summaryInputSnapshot(data: AppData, date: string): NonNullable<DailySummary['inputSnapshot']> {
  const records = [...data.meals, ...data.trainings, ...data.sleeps, ...(data.weights ?? [])].filter((record) => recordLocalDate(record) === date);
  const dependencies = new Map(records.map((record) => [record.id, record]));
  const trainingsById = new Map(data.trainings.map((record) => [record.id, record]));
  for (const record of records) {
    if (record.type !== 'training' || record.mode === 'cardio') continue;
    for (const exercise of trainingExercises(record)) {
      const previous = previousExercisePerformance(exercise.name, record.occurredAt, record.id, data.trainings);
      const previousRecord = previous && trainingsById.get(previous.recordId);
      if (previousRecord) dependencies.set(previousRecord.id, previousRecord);
    }
  }
  return {
    date,
    profile: { ...data.profile },
    summary: summaryMarkdown(data, date),
    recordVersions: Array.from(dependencies.values(), (record) => ({
      id: record.id,
      version: record.type === 'meal'
        ? `${record.revision ?? 1}${record.nutritionRevision ? `:${record.nutritionRevision}` : ''}`
        : record.updatedAt ?? record.createdAt,
    })),
  };
}

const byKey = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const summaryProfileFields = ['goal', 'calorieTarget', 'calorieTargetSource', 'heightCm', 'sex', 'ageYears'] as const;

export function isAiSummaryCurrent(summary: DailySummary, data: AppData): boolean {
  const input = summary.inputSnapshot;
  if (!input) return summary.sourceVersion === data.sourceVersion;
  const current = summaryInputSnapshot(data, summary.date);
  if (input.date !== current.date || summaryProfileFields.some((field) => input.profile[field] !== current.profile[field])
    || input.recordVersions.length !== current.recordVersions.length) return false;
  const sortVersions = (versions: typeof input.recordVersions) =>
    [...versions].sort((a, b) => byKey(a.id, b.id) || byKey(a.version, b.version));
  const saved = sortVersions(input.recordVersions);
  return sortVersions(current.recordVersions).every((record, index) =>
    record.id === saved[index].id && record.version === saved[index].version);
}

export function refreshSummaries(data: AppData, now = new Date()): AppData {
  const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
  const dates = new Set([localDate(now), localDate(yesterday), ...data.meals.map(recordLocalDate), ...data.trainings.map(recordLocalDate), ...data.sleeps.map(recordLocalDate), ...(data.weights ?? []).map(recordLocalDate)]);
  const ai = data.summaries.filter((r) => r.source === 'ai').map((r): DailySummary =>
    r.status === 'stale' || isAiSummaryCurrent(r, data) ? r : { ...r, status: 'stale' });
  return { ...data, summaries: [...ai, ...Array.from(dates, (date): DailySummary => ({ id: `local-${date}`, date, markdown: summaryMarkdown(data, date), sourceVersion: data.sourceVersion, source: 'local', status: 'current', createdAt: now.toISOString() }))] };
}

export function removeRecord(data: AppData, type: 'meal' | 'training' | 'sleep' | 'weight', recordId: string): AppData {
  const drafts = data.drafts ? { ...data.drafts } : undefined;
  if (type !== 'weight' && drafts?.[type]?.id === recordId) delete drafts[type];
  const summaries = data.summaries.filter((summary) => summary.source !== 'ai'
    || (Boolean(summary.inputSnapshot || summary.sourceRecordIds)
      && !summary.sourceRecordIds?.includes(recordId)
      && !summary.inputSnapshot?.recordVersions.some((record) => record.id === recordId)));
  const weights = type === 'weight' ? (data.weights ?? []).filter((r) => r.id !== recordId) : undefined;
  return refreshSummaries({
    ...data,
    ...(drafts ? { drafts } : {}),
    ...(weights ? { weights, profile: syncProfileWeight(data.profile, weights) } : {}),
    meals: type === 'meal' ? data.meals.filter((r) => r.id !== recordId) : data.meals,
    trainings: type === 'training' ? data.trainings.filter((r) => r.id !== recordId) : data.trainings,
    sleeps: type === 'sleep' ? data.sleeps.filter((r) => r.id !== recordId) : data.sleeps,
    summaries,
    sourceVersion: data.sourceVersion + 1,
  });
}

/** Removes a single saved AI summary version while leaving local summaries and raw records intact. */
export function removeAiSummary(data: AppData, summaryId: string): AppData {
  const exists = data.summaries.some((summary) => summary.source === 'ai' && summary.id === summaryId);
  if (!exists) return data;
  return {
    ...data,
    summaries: data.summaries.filter((summary) => !(summary.source === 'ai' && summary.id === summaryId)),
  };
}
