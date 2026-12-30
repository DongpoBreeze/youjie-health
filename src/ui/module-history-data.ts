import {
  exerciseProgressionAdvice,
  localDate,
  mealNutritionStatus,
  previousExercisePerformance,
  recordLocalDate,
  sleepStats,
  sumConfirmedMealMinCalories,
  trainingExercises,
  type MealNutrient,
} from '../domain';
import { mealBeforePhotoUris } from '../meal-photos';
import type { ExerciseSet, MealRecord, NutrientRange, SleepRecord, TrainingExercise, TrainingRecord } from '../types';

export const HISTORY_PAGE_SIZE = 25;
export const HISTORY_KINDS = ['meal', 'training', 'sleep'] as const;
export type HistoryRange = 7 | 30 | 'all';
export type HistoryRecord = MealRecord | TrainingRecord | SleepRecord;
export type TrainingHistoryFilter = 'all' | 'strength' | 'cardio';
export type WeightBasis = TrainingRecord['weightBasis'];
export const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat'] as const;
const KG_PER_LB = 0.45359237;

export const exerciseNameKey = (name: string) => name.trim().toLocaleLowerCase();
export const validNutrientRange = (value: NutrientRange | null | undefined): value is NutrientRange =>
  Boolean(value && Number.isFinite(value.min) && Number.isFinite(value.max) && value.min >= 0 && value.max >= value.min);

export function historyRecordDate(record: HistoryRecord): string | null {
  const at = record.type === 'sleep' ? record.wokeAt : record.occurredAt;
  if (!Number.isFinite(Date.parse(at))) return null;
  try { return recordLocalDate(record); }
  catch { return localDate(at); }
}

/** Calendar dates, including today; future records do not enter a recent window. */
export function inHistoryRange(record: HistoryRecord, range: HistoryRange, today = localDate()): boolean {
  if (range === 'all') return true;
  const date = historyRecordDate(record);
  if (!date || date > today) return false;
  const start = new Date(`${today}T12:00:00`);
  start.setDate(start.getDate() - range + 1);
  return date >= localDate(start);
}

export function sortHistory<T extends HistoryRecord>(records: readonly T[]): T[] {
  const timestamp = (record: HistoryRecord) => {
    const value = Date.parse(record.type === 'sleep' ? record.wokeAt : record.occurredAt);
    return Number.isFinite(value) ? value : -Infinity;
  };
  return [...records].sort((a, b) => timestamp(b) - timestamp(a) || a.id.localeCompare(b.id));
}

export function groupHistory<T extends HistoryRecord>(records: readonly T[]) {
  const groups = new Map<string, T[]>();
  // Group by the saved local date even when records from different time zones interleave.
  for (const record of records) {
    const key = historyRecordDate(record) ?? 'unknown';
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  }
  return [...groups].sort(([a], [b]) => a === 'unknown' ? 1 : b === 'unknown' ? -1 : b.localeCompare(a));
}

export function currentMealAnalysis(meal: MealRecord) {
  const version = meal.analyses?.at(-1);
  return version?.sourceVersion === (meal.revision ?? 1) ? version.analysis : undefined;
}

export function mealDishNames(meal: MealRecord): string[] {
  return [...new Set(currentMealAnalysis(meal)?.components?.map((dish) => dish.label.trim()).filter(Boolean) ?? [])];
}

export function historyMatchesSearch(record: HistoryRecord, query: string): boolean {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const details = record.type === 'meal'
    ? [record.foodName, record.mealType, record.portion, record.remaining, currentMealAnalysis(record)?.foodName,
      ...(currentMealAnalysis(record)?.components?.flatMap((dish) => [dish.label, dish.preparation, dish.cookingMethod]) ?? [])]
    : record.type === 'training'
      ? [record.exercise, ...trainingExercises(record).map((exercise) => exercise.name), record.mode === 'cardio' ? '有氧' : '力量']
      : ['睡眠'];
  const text = [...details, record.note].filter(Boolean).join(' ').toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}

export function historyMealNutrition(meal: MealRecord) {
  const status = mealNutritionStatus(meal);
  const nutrients = Object.fromEntries(NUTRIENTS.map((key) => [key, validNutrientRange(status[key]) ? status[key] : null])) as Record<MealNutrient, NutrientRange | null>;
  const missingNutrients = NUTRIENTS.filter((key) => nutrients[key] === null);
  return {
    ...status, ...nutrients,
    hasCalories: nutrients.calories !== null,
    hasAnyNutrient: NUTRIENTS.some((key) => nutrients[key] !== null),
    missingNutrients,
    needsAttention: status.hasUnconfirmedSuggestedQuantity || status.isIncomplete || status.needsPortionInput || missingNutrients.length > 0,
  };
}

/** Each nutrient uses only dates containing a valid value for that nutrient. */
export function mealHistoryStats(meals: readonly MealRecord[], { excludeDate }: { excludeDate?: string } = {}) {
  const dates = new Set<string>();
  const nutrientDays = Object.fromEntries(NUTRIENTS.map((key) => [key, new Map<string, NutrientRange>()])) as Record<MealNutrient, Map<string, NutrientRange>>;
  const datedNutrition = meals.map((meal) => ({ date: historyRecordDate(meal), nutrition: historyMealNutrition(meal) }));
  let incompleteMeals = 0;
  for (const { date, nutrition } of datedNutrition) {
    if (nutrition.needsAttention) incompleteMeals++;
    if (!date) continue;
    dates.add(date);
    for (const key of NUTRIENTS) {
      const value = nutrition[key];
      if (!value) continue;
      const total = nutrientDays[key].get(date) ?? { min: 0, max: 0 };
      nutrientDays[key].set(date, { min: total.min + value.min, max: total.max + value.max });
    }
  }
  const excludesToday = new Set<MealNutrient>();
  const averages = Object.fromEntries(NUTRIENTS.map((key) => {
    const days = [...nutrientDays[key]];
    const completed = excludeDate === undefined ? [] : days.filter(([date]) => date !== excludeDate);
    if (completed.length > 0) excludesToday.add(key);
    const values = (excludesToday.has(key) ? completed : days).map(([, value]) => value);
    const total = values.reduce((sum, value) => ({ min: sum.min + value.min, max: sum.max + value.max }), { min: 0, max: 0 });
    return [key, { days: values.length, range: values.length ? { min: total.min / values.length, max: total.max / values.length } : null }];
  })) as Record<MealNutrient, { days: number; range: NutrientRange | null }>;
  const calorieMeals = datedNutrition.filter(({ date }) => date && (!excludesToday.has('calories') || date !== excludeDate));
  const knownCalorieMeals = calorieMeals.filter(({ nutrition }) => nutrition.hasCalories);
  const confirmedTotal = sumConfirmedMealMinCalories(knownCalorieMeals.map(({ nutrition }) => nutrition));
  return {
    days: dates.size, meals: meals.length, incompleteMeals, averages, excludesToday,
    caloriesIncomplete: calorieMeals.some(({ nutrition }) => !nutrition.hasCalories || nutrition.isIncomplete),
    unconfirmedOnly: knownCalorieMeals.length > 0 && knownCalorieMeals.every(({ nutrition }) => nutrition.allSuggestedOnly),
    hasSuggestedOnly: calorieMeals.some(({ nutrition }) => nutrition.hasUnconfirmedSuggestedQuantity),
    confirmedMinCalories: confirmedTotal === null ? null : confirmedTotal / averages.calories.days,
  };
}

export function mealHistoryPhotoUris(meal: MealRecord) {
  return [...new Set([...mealBeforePhotoUris(meal), ...(meal.afterImageUri ? [meal.afterImageUri] : [])])];
}

export function effectiveExercise(record: TrainingRecord, exercise: TrainingExercise): TrainingExercise {
  return {
    ...exercise,
    weightBasis: exercise.weightBasis ?? record.weightBasis,
    targetSets: exercise.targetSets ?? record.targetSets,
    targetMin: exercise.targetMin ?? record.targetMin,
    targetMax: exercise.targetMax ?? record.targetMax,
    increment: exercise.increment ?? record.increment,
  };
}

export function workSets(sets: readonly ExerciseSet[]) {
  return sets.filter((set) => !set.isWarmup);
}

const validWorkSet = (set: ExerciseSet) => Number.isFinite(set.weight) && set.weight >= 0
  && Number.isInteger(set.reps) && set.reps > 0 && (set.unit === 'kg' || set.unit === 'lb');
export const setWeightKg = (set: ExerciseSet) => set.weight * (set.unit === 'lb' ? KG_PER_LB : 1);

export function exerciseVolume(exercise: TrainingExercise) {
  const sets = workSets(exercise.sets);
  const valid = sets.filter(validWorkSet);
  return {
    workSets: sets.length,
    reps: valid.reduce((sum, set) => sum + set.reps, 0),
    volumeKg: exercise.weightBasis === 'bodyweight' || !valid.length
      ? null : valid.reduce((sum, set) => sum + setWeightKg(set) * set.reps, 0),
    complete: valid.length === sets.length,
  };
}

export const basisLabel = (basis: WeightBasis) => basis === 'total' ? '总重量' : basis === 'per-hand' ? '每只' : basis === 'bodyweight' ? '自重' : '口径未填';
export const historyNumber = (value: number, digits = 1) => Number(value.toFixed(digits)).toLocaleString('zh-CN', { maximumFractionDigits: digits });

export function trainingHistoryStats(records: readonly TrainingRecord[]) {
  const buckets = new Map<WeightBasis, number>();
  let strengthSessions = 0;
  let cardioSessions = 0;
  let cardioMinutes = 0;
  let missingCardioDuration = 0;
  let workSetCount = 0;
  let bodyweightReps = 0;
  for (const record of records) {
    if (record.mode === 'cardio') {
      cardioSessions++;
      if (record.durationMinutes !== undefined && Number.isFinite(record.durationMinutes) && record.durationMinutes > 0) cardioMinutes += record.durationMinutes;
      else missingCardioDuration++;
      continue;
    }
    strengthSessions++;
    for (const item of trainingExercises(record)) {
      const exercise = effectiveExercise(record, item);
      const volume = exerciseVolume(exercise);
      workSetCount += volume.workSets;
      if (exercise.weightBasis === 'bodyweight') bodyweightReps += volume.reps;
      else if (volume.volumeKg !== null) buckets.set(exercise.weightBasis, (buckets.get(exercise.weightBasis) ?? 0) + volume.volumeKg);
    }
  }
  const volumes = [...buckets].map(([basis, volumeKg]) => ({ basis, volumeKg }));
  return { strengthSessions, cardioSessions, cardioMinutes, missingCardioDuration, workSetCount, bodyweightReps, volumes };
}

export function trainingActionOptions(records: readonly TrainingRecord[]) {
  const options = new Map<string, { key: string; name: string; sessions: number }>();
  for (const record of sortHistory(records)) {
    if (record.mode === 'cardio') continue;
    const seen = new Set<string>();
    for (const exercise of trainingExercises(record)) {
      const key = exerciseNameKey(exercise.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const option = options.get(key);
      if (option) option.sessions++;
      else options.set(key, { key, name: exercise.name.trim(), sessions: 1 });
    }
  }
  return [...options.values()];
}

export function trainingMatchesAction(record: TrainingRecord, action: string | null) {
  return !action || (record.mode !== 'cardio' && trainingExercises(record).some((exercise) => exerciseNameKey(exercise.name) === action));
}

export function exerciseSetSummary(sets: readonly ExerciseSet[], basis: WeightBasis) {
  const groups: Array<{ text: string; count: number }> = [];
  for (const set of sets) {
    const text = basis === 'bodyweight' ? `自重 × ${set.reps} 次` : `${historyNumber(set.weight)} ${set.unit} × ${set.reps} 次`;
    const last = groups.at(-1);
    if (last?.text === text) last.count++;
    else groups.push({ text, count: 1 });
  }
  return groups.map((group) => `${group.text}${group.count > 1 ? ` · ${group.count} 组` : ''}`);
}

/** All-time PRs stay separate for each load basis; warm-ups never qualify. */
export function exerciseHistoryInsight(action: string, recordsInRange: readonly TrainingRecord[], allHistory: TrainingRecord[]) {
  const latestRecord = sortHistory(recordsInRange).find((record) => trainingMatchesAction(record, action) && record.mode !== 'cardio');
  const rawExercise = latestRecord && trainingExercises(latestRecord).find((exercise) => exerciseNameKey(exercise.name) === action);
  if (!latestRecord || !rawExercise) return null;
  const latest = effectiveExercise(latestRecord, rawExercise);
  const previous = previousExercisePerformance(latest.name, latestRecord.occurredAt, latestRecord.id, allHistory);
  const advice = exerciseProgressionAdvice(latest, {
    occurredAt: latestRecord.occurredAt, recordId: latestRecord.id,
    pain: latestRecord.pain, controlled: latestRecord.controlled, rir: latestRecord.rir,
  }, allHistory);
  const prs = new Map<WeightBasis, { basis: WeightBasis; set: ExerciseSet; weightKg: number; recordId: string }>();
  for (const record of allHistory) {
    if (record.mode === 'cardio') continue;
    for (const item of trainingExercises(record)) {
      if (exerciseNameKey(item.name) !== action) continue;
      const basis = item.weightBasis ?? record.weightBasis;
      for (const set of workSets(item.sets).filter(validWorkSet)) {
        const old = prs.get(basis);
        const weightKg = setWeightKg(set);
        if (!old || (basis === 'bodyweight' ? set.reps > old.set.reps
          : weightKg > old.weightKg + 1e-8 || (Math.abs(weightKg - old.weightKg) <= 1e-8 && set.reps > old.set.reps))) {
          prs.set(basis, { basis, set, weightKg, recordId: record.id });
        }
      }
    }
  }
  const currentVolume = exerciseVolume(latest);
  const previousVolume = previous ? exerciseVolume({ name: latest.name, ...previous }) : null;
  const comparable = Boolean(previous && latest.weightBasis && latest.weightBasis === previous.weightBasis
    && currentVolume.complete && previousVolume?.complete && currentVolume.workSets > 0 && previousVolume.workSets > 0);
  const unit = latest.weightBasis === 'bodyweight' ? '次' : 'kg·次';
  const currentValue = latest.weightBasis === 'bodyweight' ? currentVolume.reps : currentVolume.volumeKg;
  const previousValue = latest.weightBasis === 'bodyweight' ? previousVolume?.reps : previousVolume?.volumeKg;
  const delta = comparable && currentValue !== null && previousValue !== null && previousValue !== undefined
    ? { value: currentValue - previousValue, percent: previousValue > 0 ? (currentValue - previousValue) / previousValue * 100 : null, unit }
    : null;
  const previousTimezone = previous ? allHistory.find((record) => record.id === previous.recordId)?.timezone : undefined;
  return { latestRecord, latest, previous, previousTimezone, advice, prs: [...prs.values()], delta };
}

function zonedParts(iso: string, timezone?: string) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  const format = (zone?: string) => new Intl.DateTimeFormat('en-GB', {
    ...(zone ? { timeZone: zone } : {}), year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  let parts: Intl.DateTimeFormatPart[];
  try { parts = format(timezone); } catch { parts = format(); }
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
}

export function historyTimeLabel(iso: string, timezone?: string, includeDate = false) {
  const parts = zonedParts(iso, timezone);
  if (!parts) return '时间未知';
  const pad = (value: number) => String(value).padStart(2, '0');
  const clock = `${pad(parts.hour)}:${pad(parts.minute)}`;
  return includeDate ? `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${clock}` : clock;
}

/** Fixed local wall-clock axis: 21:00 before the wake date through 09:00 on it. */
export function sleepHistoryTimeline(record: SleepRecord) {
  try { sleepStats(record); } catch { return null; }
  const fell = zonedParts(record.fellAsleepAt, record.timezone);
  const woke = zonedParts(record.wokeAt, record.timezone);
  if (!fell || !woke) return null;
  const day = (parts: NonNullable<ReturnType<typeof zonedParts>>) => Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000;
  const startMinutes = (day(fell) - day(woke)) * 1440 + fell.hour * 60 + fell.minute;
  const endMinutes = woke.hour * 60 + woke.minute;
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const start = clamp((startMinutes + 180) / 720);
  const end = clamp((endMinutes + 180) / 720);
  return {
    start, end, visible: end > start,
    clippedStart: startMinutes < -180, clippedEnd: endMinutes > 540,
    description: end > start
      ? [startMinutes < -180 ? '21:00 前的部分未显示' : '', endMinutes > 540 ? '09:00 后的部分未显示' : ''].filter(Boolean).join('；')
      : '该时段在 21:00–09:00 刻度之外',
  };
}

export function sleepHistoryHours(record: SleepRecord) {
  try { return sleepStats(record).asleepMinutes / 60; } catch { return null; }
}
