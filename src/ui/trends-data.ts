import { mealNutritionStatus, recordLocalDate, sleepRegularityStats, sleepStats, sumConfirmedMealMinCalories, trainingExercises } from "../domain";
import { evaluateCalorieTarget, type CalorieTargetState } from "../calorie-status";
import { estimateMaintenance } from "../profile-health";
import type { AppData, MealRecord, NutrientRange, SleepRecord, TrainingRecord, WeightRecord } from "../types";
import { isValidWeightKg } from "../weight-records";

export type TrendDay = {
  date: string;
  value: number | null;
  state: "value" | "unknown" | "unlogged";
  count: number;
  partial?: boolean;
  knownAny?: boolean;
  calorieTargetState?: CalorieTargetState;
  calorieTargetLabel?: string;
};
type DatedRecord = MealRecord | TrainingRecord | SleepRecord | WeightRecord;

export function trendRecordDate(record: DatedRecord): string | null {
  try {
    const date = recordLocalDate(record);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
  } catch { return null; }
}

export function groupTrendRecords<T extends DatedRecord>(records: readonly T[]): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const record of records) {
    const date = trendRecordDate(record);
    if (date) result.set(date, [...(result.get(date) ?? []), record]);
  }
  return result;
}

const validRange = (value: NutrientRange | null): value is NutrientRange => value !== null
  && Number.isFinite(value.min) && Number.isFinite(value.max) && value.min >= 0 && value.max >= value.min;

export function trendMean(points: readonly TrendDay[]): number | null {
  const known = points.filter((point) => point.value !== null);
  return known.length ? known.reduce((sum, point) => sum + point.value!, 0) / known.length : null;
}

/** Sum meals first; each recorded date contributes once to the daily mean. */
export function buildMealTrend(
  meals: readonly MealRecord[], dates: readonly string[], metric: "calories" | "protein", target: number | null = null,
  { excludeDate }: { excludeDate?: string } = {},
) {
  const grouped = groupTrendRecords(meals);
  const points: TrendDay[] = dates.map((date) => {
    const records = grouped.get(date) ?? [];
    const nutrition = records.map(mealNutritionStatus);
    const ranges = nutrition.map((status) => status[metric]).filter(validRange);
    const lower = ranges.reduce((sum, value) => sum + value.min, 0);
    const upper = ranges.reduce((sum, value) => sum + value.max, 0);
    const partial = ranges.length > 0 && (ranges.length < records.length || nutrition.some((status) => status.isIncomplete));
    const subtotal = ranges.length ? { min: lower, max: upper } : null;
    const knownCalories = nutrition.filter((status) => validRange(status.calories));
    const unconfirmedOnly = knownCalories.length > 0 && knownCalories.every((status) => status.allSuggestedOnly);
    const hasSuggestedOnly = nutrition.some((status) => status.hasUnconfirmedSuggestedQuantity);
    const calorieEvaluation = metric === "calories"
      ? evaluateCalorieTarget(subtotal, target, partial, {
        unconfirmedOnly, hasSuggestedOnly, confirmedMinCalories: sumConfirmedMealMinCalories(nutrition),
      }) : null;
    const value = calorieEvaluation ? calorieEvaluation.midpoint : subtotal && lower + (upper - lower) / 2;
    return {
      date, count: records.length,
      state: value !== null ? "value" : records.length ? "unknown" : "unlogged",
      value,
      knownAny: nutrition.some((status) => status.hasAnyNutrient),
      partial,
      calorieTargetState: calorieEvaluation?.state,
      calorieTargetLabel: hasSuggestedOnly ? "含按常规份量预填，待核对克数"
        : calorieEvaluation?.state === "crossing" ? calorieEvaluation.deltaLabel ?? undefined : undefined,
    };
  });
  const valid = points.filter((point) => point.value !== null);
  const completed = excludeDate === undefined ? [] : valid.filter((point) => point.date !== excludeDate);
  const excludesToday = completed.length > 0;
  const meanPoints = excludesToday ? completed : valid;
  return {
    points, mean: trendMean(meanPoints), meanDays: meanPoints.length, excludesToday, validDays: valid.length,
    unknownDays: points.filter((point) => point.state === "unknown").length,
    overTargetDays: points.filter((point) => point.calorieTargetState === "over").length,
    partialDays: points.filter((point) => point.partial).length,
  };
}

export type ActionPoint = { id: string; date: string; occurredAt: string; max: number; volume: number };
export type ActionTrend = {
  id: string;
  name: string;
  unit: "kg" | "lb" | "次";
  basis: TrainingRecord["weightBasis"];
  basisLabel: string;
  points: ActionPoint[];
};
const basisLabel = (basis: TrainingRecord["weightBasis"]) => basis === "total" ? "总重"
  : basis === "per-hand" ? "每只" : basis === "bodyweight" ? "自重" : "口径未填";
const validReps = (value: number) => Number.isInteger(value) && value > 0;
const validLoad = (value: number) => Number.isFinite(value) && value >= 0;

/** Unit and weight basis are part of identity: kg/lb and per-hand/total never share a series. */
export function buildActionTrends(records: readonly TrainingRecord[], dates: readonly string[]): ActionTrend[] {
  const inRange = new Set(dates);
  const groups = new Map<string, ActionTrend>();
  for (const record of records) {
    const date = trendRecordDate(record);
    if (record.mode === "cardio" || !date || !inRange.has(date) || !Number.isFinite(Date.parse(record.occurredAt))) continue;
    for (const exercise of trainingExercises(record)) {
      const name = exercise.name.trim();
      if (!name) continue;
      const basis = exercise.weightBasis ?? record.weightBasis;
      for (const set of exercise.sets) {
        if (set.isWarmup || !validReps(set.reps) || (basis !== "bodyweight" && !validLoad(set.weight))) continue;
        const unit = basis === "bodyweight" ? "次" : set.unit;
        if (unit !== "次" && unit !== "kg" && unit !== "lb") continue;
        const id = JSON.stringify([name.toLocaleLowerCase(), unit, basis ?? "unknown"]);
        const group = groups.get(id) ?? { id, name, unit, basis, basisLabel: basisLabel(basis), points: [] };
        const max = basis === "bodyweight" ? set.reps : set.weight;
        const volume = basis === "bodyweight" ? set.reps : set.weight * set.reps;
        const point = group.points.find((item) => item.id === record.id);
        if (point) { point.max = Math.max(point.max, max); point.volume += volume; }
        else group.points.push({ id: record.id, date, occurredAt: record.occurredAt, max, volume });
        groups.set(id, group);
      }
    }
  }
  return [...groups.values()].map((group) => ({
    ...group, points: group.points.sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.id.localeCompare(b.id)),
  })).sort((a, b) => a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id));
}

export function buildTrainingTrends(records: readonly TrainingRecord[], dates: readonly string[]) {
  const grouped = groupTrendRecords(records);
  let strengthSessions = 0;
  let cardioSessions = 0;
  let excludedVolumeSets = 0;
  const strengthVolume: TrendDay[] = [];
  const trainingCount: TrendDay[] = [];
  const cardioMinutes: TrendDay[] = [];
  for (const date of dates) {
    const day = grouped.get(date) ?? [];
    const strength = day.filter((record) => record.mode !== "cardio");
    const cardio = day.filter((record) => record.mode === "cardio");
    strengthSessions += strength.length;
    cardioSessions += cardio.length;
    const volume: number[] = [];
    let excluded = 0;
    for (const record of strength) for (const exercise of trainingExercises(record)) {
      const basis = exercise.weightBasis ?? record.weightBasis;
      for (const set of exercise.sets.filter((item) => !item.isWarmup)) {
        if (basis === "total" && set.unit === "kg" && validLoad(set.weight) && validReps(set.reps)) volume.push(set.weight * set.reps);
        else excluded++;
      }
    }
    excludedVolumeSets += excluded;
    strengthVolume.push({ date, count: strength.length, value: volume.length ? volume.reduce((sum, value) => sum + value, 0) : null,
      state: volume.length ? "value" : strength.length ? "unknown" : "unlogged", partial: volume.length > 0 && excluded > 0 });
    trainingCount.push({ date, count: day.length, value: day.length || null, state: day.length ? "value" : "unlogged" });
    const durations = cardio.map((record) => record.durationMinutes).filter((value): value is number => value !== undefined && Number.isFinite(value) && value > 0);
    cardioMinutes.push({ date, count: cardio.length, value: durations.length ? durations.reduce((sum, value) => sum + value, 0) : null,
      state: durations.length ? "value" : cardio.length ? "unknown" : "unlogged", partial: durations.length > 0 && durations.length < cardio.length });
  }
  return { strengthVolume, trainingCount, cardioMinutes, strengthSessions, cardioSessions, excludedVolumeSets, actions: buildActionTrends(records, dates) };
}

/** Clock time follows the record's time zone, as does its date bucket. */
export function trendClockMinutes(timestamp: string, timezone?: string): number | null {
  try {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return null;
    if (!timezone) return date.getHours() * 60 + date.getMinutes();
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
    const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)!.value);
    return value("hour") * 60 + value("minute");
  } catch { return null; }
}

export function trendClockLabel(minute: number): string {
  const rounded = ((Math.round(minute) % 1440) + 1440) % 1440;
  return `${String(Math.floor(rounded / 60)).padStart(2, "0")}:${String(rounded % 60).padStart(2, "0")}`;
}

export type TrendDot = { id: string; date: string; value: number; label: string };

function isValidTrendSleep(record: SleepRecord) {
  if (trendClockMinutes(record.fellAsleepAt, record.timezone) === null) return false;
  try { return Number.isFinite(sleepStats(record).asleepMinutes); } catch { return false; }
}

export function buildSleepTrend(sleeps: readonly SleepRecord[], dates: readonly string[]) {
  const inRange = new Set(dates);
  const valid = sleeps.filter((record) => {
    const date = trendRecordDate(record);
    return date !== null && inRange.has(date) && isValidTrendSleep(record);
  });
  const grouped = groupTrendRecords(valid);
  const hours: TrendDay[] = dates.map((date) => {
    const records = grouped.get(date) ?? [];
    return { date, count: records.length, state: records.length ? "value" : "unlogged",
      value: records.length ? records.reduce((sum, record) => sum + sleepStats(record).asleepMinutes / 60, 0) / records.length : null };
  });
  const bedtimes: TrendDot[] = valid.map((record) => {
    const minute = trendClockMinutes(record.fellAsleepAt, record.timezone)!;
    return { id: record.id, date: trendRecordDate(record)!, value: minute < 720 ? minute + 1440 : minute, label: trendClockLabel(minute) };
  });
  return { valid, hours, bedtimes, regularity: sleepRegularityStats(valid), mean: trendMean(hours) };
}

function isValidTrendWeight(record: WeightRecord) {
  return isValidWeightKg(record.weightKg) && Number.isFinite(Date.parse(record.occurredAt));
}

function compareTrendWeights(a: WeightRecord, b: WeightRecord) {
  return Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
    || Date.parse(a.createdAt) - Date.parse(b.createdAt)
    || a.id.localeCompare(b.id);
}

export function buildWeightTrend(weights: readonly WeightRecord[], dates: readonly string[]) {
  const inRangeDates = new Set(dates);
  const valid = weights.filter((record) => isValidTrendWeight(record) && trendRecordDate(record) !== null)
    .sort(compareTrendWeights);
  const inRange = valid.filter((record) => inRangeDates.has(trendRecordDate(record)!));
  const points: TrendDot[] = inRange.map((record) => ({ id: record.id, date: trendRecordDate(record)!, value: record.weightKg, label: `${record.weightKg.toFixed(1)} kg` }));
  // Use the last valid measurement on each saved calendar date, then give each date equal weight.
  // Anchor the two seven-day windows to the latest recorded date, regardless of the chart range.
  const daily = new Map(valid.map((record) => [trendRecordDate(record)!, record.weightKg]));
  const latestDay = [...daily.keys()].sort().at(-1) ?? null;
  const recentWeek: number[] = [];
  const previousWeek: number[] = [];
  if (latestDay) {
    const latestDayMs = Date.parse(latestDay);
    for (const [date, value] of daily) {
      const daysAgo = (latestDayMs - Date.parse(date)) / 86_400_000;
      if (daysAgo <= 6) recentWeek.push(value);
      else if (daysAgo <= 13) previousWeek.push(value);
    }
  }
  const rolling7Mean = recentWeek.length ? recentWeek.reduce((sum, value) => sum + value, 0) / recentWeek.length : null;
  const previousRolling7Mean = previousWeek.length ? previousWeek.reduce((sum, value) => sum + value, 0) / previousWeek.length : null;
  return {
    valid, inRange, points, latest: valid.at(-1), recent: valid.slice(-3).reverse(),
    mean: inRange.length ? inRange.reduce((sum, record) => sum + record.weightKg, 0) / inRange.length : null,
    delta: inRange.length >= 2 ? inRange.at(-1)!.weightKg - inRange[0].weightKg : null,
    inRangeDays: new Set(points.map((point) => point.date)).size,
    rolling7AnchorDate: latestDay, rolling7Mean, previousRolling7Mean,
    rolling7Delta: rolling7Mean !== null && previousRolling7Mean !== null ? rolling7Mean - previousRolling7Mean : null,
    rolling7Days: recentWeek.length, previousRolling7Days: previousWeek.length,
  };
}

export type MeasuredVsEstimatedWeightChange = {
  measuredChangeKg: number;
  estimatedChangeKg: number;
  completeMealDays: number;
  maintenanceKcalPerDay: number;
  ageBasis: "explicit-adult" | "assumed-adult";
};

function shiftedDate(date: string, offset: number): string | null {
  const value = new Date(`${date}T12:00:00`);
  if (!Number.isFinite(value.getTime())) return null;
  value.setDate(value.getDate() + offset);
  return value.toISOString().slice(0, 10);
}

/** Compares the last two complete week windows without consulting or mutating the saved target. */
export function buildMeasuredVsEstimatedWeightChange({ profile, meals, weights, today }: {
  profile: AppData["profile"];
  meals: readonly MealRecord[];
  weights: readonly WeightRecord[];
  today: string;
}): MeasuredVsEstimatedWeightChange | null {
  const recentDates = Array.from({ length: 7 }, (_, index) => shiftedDate(today, index - 7));
  const previousDates = Array.from({ length: 7 }, (_, index) => shiftedDate(today, index - 14));
  if (recentDates.some((date) => date === null) || previousDates.some((date) => date === null)) return null;
  const recent = recentDates as string[];
  const previous = previousDates as string[];
  const recentSet = new Set(recent);
  const allDates = new Set([...recent, ...previous]);
  const mealsByDate = groupTrendRecords(meals);
  const completeIntakes = recent.flatMap((date) => {
    const day = mealsByDate.get(date) ?? [];
    if (day.length === 0) return [];
    const nutrition = day.map(mealNutritionStatus);
    if (nutrition.some((status) => !validRange(status.calories) || status.isIncomplete || status.hasUnconfirmedSuggestedQuantity)) return [];
    return [nutrition.reduce((sum, status) => sum + (status.calories!.min + status.calories!.max) / 2, 0)];
  });
  if (completeIntakes.length < 5) return null;
  const maintenance = estimateMaintenance(profile);
  if (maintenance.state !== "available") return null;

  const dailyWeights = new Map<string, WeightRecord>();
  for (const record of weights) {
    const date = trendRecordDate(record);
    if (!date || !allDates.has(date) || !isValidTrendWeight(record)) continue;
    const current = dailyWeights.get(date);
    if (!current || compareTrendWeights(record, current) > 0) dailyWeights.set(date, record);
  }
  const recentWeights = [...dailyWeights].filter(([date]) => recentSet.has(date)).map(([, record]) => record.weightKg);
  const previousWeights = [...dailyWeights].filter(([date]) => !recentSet.has(date)).map(([, record]) => record.weightKg);
  if (recentWeights.length < 2 || previousWeights.length < 2) return null;
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    measuredChangeKg: mean(recentWeights) - mean(previousWeights),
    estimatedChangeKg: (mean(completeIntakes) - maintenance.kcalPerDay) * 7 / 7_700,
    completeMealDays: completeIntakes.length,
    maintenanceKcalPerDay: maintenance.kcalPerDay,
    ageBasis: maintenance.ageBasis === "assumed-adult" ? "assumed-adult" : "explicit-adult",
  };
}

export function rollingWeightAverageLabel(anchorDate: string | null, todayDate: string) {
  return anchorDate && (Date.parse(todayDate) - Date.parse(anchorDate)) / 86_400_000 > 6
    ? `截至 ${anchorDate.slice(5)} 的 7 日均值` : "近 7 日均值";
}

export function earliestTrendRecordDate({ meals, trainings, sleeps, weights }: Pick<AppData, "meals" | "trainings" | "sleeps" | "weights">): string | null {
  let earliest: string | null = null;
  for (const records of [meals, trainings, sleeps, weights ?? []]) {
    for (const record of records) {
      const date = trendRecordDate(record);
      if (date === null || (earliest !== null && date >= earliest)) continue;
      if (record.type === "sleep" && !isValidTrendSleep(record)) continue;
      if (record.type === "weight" && !isValidTrendWeight(record)) continue;
      earliest = date;
    }
  }
  return earliest;
}

const weekdayLabels = ["日", "一", "二", "三", "四", "五", "六"] as const;

function localWeekday(date: string) {
  return new Date(`${date}T12:00:00`).getDay();
}

export function weekdayShortLabel(date: string) {
  return weekdayLabels[localWeekday(date)];
}

export function buildCalendarWeeks(dates: readonly string[]): Array<Array<string | null>> {
  if (!dates.length) return [];
  const offset = (localWeekday(dates[0]) + 6) % 7;
  const weeks = Math.ceil((offset + dates.length) / 7);
  return Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, column) => dates[week * 7 + column - offset] ?? null));
}

function missingCoverageLabel(dates: readonly string[]) {
  return dates.length > 3 ? ` ${dates.length} 天` : dates.map((date) => `周${weekdayShortLabel(date)}`).join("、");
}

export function buildCoverageInsight({
  dates, today, mealDates, trainingDates, sleepDates, weightDates, calorieMeanDays = 0, earliestRecordDate = null,
}: {
  dates: readonly string[];
  today: string;
  mealDates: ReadonlySet<string>;
  trainingDates: ReadonlySet<string>;
  sleepDates: ReadonlySet<string>;
  weightDates?: ReadonlySet<string>;
  calorieMeanDays?: number;
  earliestRecordDate?: string | null;
}) {
  const mealTotal = dates.filter((date) => mealDates.has(date)).length;
  const sleepTotal = dates.filter((date) => sleepDates.has(date)).length;
  const trainingDays = dates.filter((date) => trainingDates.has(date)).length;
  if (!mealTotal && !sleepTotal && !trainingDays && !dates.some((date) => weightDates?.has(date))) {
    return "开始记录饮食、训练、睡眠或体重后，这里会汇总每日记录情况。";
  }

  const pastDates = dates.filter((date) => date < today);
  const activePastDates = pastDates.filter((date) => earliestRecordDate === null || date >= earliestRecordDate);
  const trainingNote = trainingDays > 0 ? `；训练练了 ${trainingDays} 天` : "";
  if (activePastDates.length === 0) {
    return `今天刚开启记录${trainingNote}，明天起这里会汇总每日记录情况。`;
  }
  const missingMeals = activePastDates.filter((date) => !mealDates.has(date));
  const missingSleeps = activePastDates.filter((date) => !sleepDates.has(date));
  if (dates.length <= 14) {
    if (missingMeals.length) {
      const calorieNote = calorieMeanDays > 0 ? `，下方热量日均按有热量数值的 ${calorieMeanDays} 天算` : "";
      return `饮食缺${missingCoverageLabel(missingMeals)}${calorieNote}${trainingNote}。`;
    }
    if (missingSleeps.length) {
      return `睡眠缺${missingCoverageLabel(missingSleeps)}，下方均值只按有记录的 ${sleepTotal} 天算${trainingNote}。`;
    }
  } else {
    const weekend = activePastDates.filter((date) => {
      const day = localWeekday(date);
      return day === 0 || day === 6;
    });
    const weekdays = activePastDates.length - weekend.length;
    const weekendMeals = weekend.filter((date) => mealDates.has(date)).length;
    const weekdayMeals = activePastDates.filter((date) => mealDates.has(date)).length - weekendMeals;
    const summary = `近 ${dates.length} 日饮食已记 ${mealTotal} 天、睡眠 ${sleepTotal} 天`;
    // Cross-multiply to keep the inclusive 25 percentage-point threshold exact.
    const weekendGap = weekdayMeals * weekend.length - weekendMeals * weekdays;
    if (weekdays >= 4 && weekend.length >= 4 && 4 * weekendGap >= weekdays * weekend.length) {
      return `${summary}；周末更容易漏记饮食。`;
    }
    if (pastDates.some((date) => !mealDates.has(date) || !sleepDates.has(date))) {
      return `${summary}${trainingDays > 0 ? `、训练 ${trainingDays} 天` : ""}，下方均值只按有记录的日期算。`;
    }
  }
  return `饮食和睡眠每天都有记录${trainingDays > 0 ? `，训练练了 ${trainingDays} 天` : ""}。`;
}
