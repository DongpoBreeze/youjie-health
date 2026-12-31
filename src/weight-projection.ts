import { isQuantityBasedMealAnalysis, localDate, mealNutritionStatus, recordLocalDate } from './domain';
import { estimateMaintenance, type Maintenance, type MaintenanceIssue, type ProjectionProfile } from './profile-health';
import type { MealRecord, NutrientRange } from './types';
import { formatWeightNumber, weightUnitLabel, type WeightDisplayUnit } from './weight-unit';

export type ProjectionWindow = { mode: 'auto' } | { mode: 'manual'; days: number };
export const PROJECTION_WINDOW_KEY = '@health-compass/weight-projection-window-v1';
export const AUTO_PROJECTION_WINDOW: ProjectionWindow = Object.freeze({ mode: 'auto' });

export function isProjectionWindowDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= 30;
}

function isProjectionWindow(value: unknown): value is ProjectionWindow {
  return value !== null && typeof value === 'object' && 'mode' in value
    && (value.mode === 'auto' || (value.mode === 'manual' && 'days' in value && isProjectionWindowDays(value.days)));
}

export function parseProjectionWindow(raw: string | null): ProjectionWindow {
  if (raw !== null) {
    try {
      const saved: unknown = JSON.parse(raw);
      if (isProjectionWindow(saved) && 'version' in saved && saved.version === 1 && saved.mode === 'manual') {
        return { mode: 'manual', days: saved.days };
      }
    } catch {
      // Corrupted device preferences use the automatic window.
    }
  }
  return AUTO_PROJECTION_WINDOW;
}

export function serializeProjectionWindow(value: ProjectionWindow): string {
  if (!isProjectionWindow(value)) throw new Error('统计窗口应为 1–30 天的整数。');
  return value.mode === 'auto' ? JSON.stringify({ version: 1, mode: 'auto' })
    : JSON.stringify({ version: 1, mode: 'manual', days: value.days });
}

const dayIssueOrder = ['invalid-intake', 'missing-kcal', 'partial-intake', 'unreviewed', 'zero-only'] as const;
export type DayIssue = typeof dayIssueOrder[number];
type OmittedDay = { date: string; primary: 'before-first' | 'blank' | DayIssue; issues: readonly DayIssue[] };

export type Coverage = {
  windowDays: number;
  from: string;
  through: string;
  basis: 'today-preview' | 'through-yesterday';
  includedDates: readonly string[];
  omitted: readonly OmittedDay[];
  singleMealDays: number;
  invalidDateRecords: number;
};

export type Band = { min: number; midpoint: number; max: number };
export type StopReason = MaintenanceIssue | DayIssue
  | 'invalid-clock' | 'invalid-window' | 'no-meals' | 'no-valid-dates' | 'window-empty' | 'large-gap';

type UnavailableDetails =
  | { reason: 'unreviewed'; unreviewedMealId: string }
  | { reason: 'large-gap'; dailyGapKcal: Band }
  | { reason: Exclude<StopReason, 'unreviewed' | 'large-gap'> };

type Estimate = {
  state: 'estimate';
  unreviewedMealId?: string;
  coverage: Coverage;
  maintenance: Extract<Maintenance, { state: 'available' }>;
  meanIntakeKcal: Band;
  dailyGapKcal: Band;
  weekKg: Band;
  monthKg: Band;
  baseWeightKg: number;
  projectedMonthWeightKg: Band;
  direction: 'up' | 'down' | 'flat' | 'uncertain';
};

export type ProjectionResult = (Estimate | ({
  state: 'unavailable';
  coverage: Coverage | null;
  maintenance: Maintenance | null;
  meanIntakeKcal: Band | null;
} & UnavailableDetails)) & { unreviewedMealId?: string };

const DAY_MS = 86_400_000;
const MAX_DAILY_INTAKE_KCAL = 10_000;
const MAX_DAILY_GAP_KCAL = 1_200;
const KCAL_PER_KG = 7_700;
const FLAT_MONTH_KG = 0.05;
const isoTimestampPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

function parseStrictIsoTimestamp(value: string): number {
  const match = isoTimestampPattern.exec(value);
  if (!match) return NaN;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]
    || hour > 23 || minute > 59 || second > 59
    || (offsetHourText !== undefined && (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59))) return NaN;

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : NaN;
}

function dayOrdinal(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) / DAY_MS : NaN;
}

const dateForDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

function mealDay(meal: MealRecord) {
  if (meal.timezone !== undefined && (typeof meal.timezone !== 'string' || !meal.timezone)) return NaN;
  try {
    return dayOrdinal(recordLocalDate(meal));
  } catch {
    return NaN;
  }
}

function isValidIntake(range: NutrientRange) {
  return Number.isFinite(range.min) && Number.isFinite(range.max) && range.min >= 0 && range.min <= range.max;
}

type DatedMeal = { meal: MealRecord; time: number };

function inspectDay(meals: readonly DatedMeal[]) {
  const issues = new Set<DayIssue>();
  const intake = { min: 0, max: 0 };
  let latestUnreviewed: DatedMeal | undefined;

  for (const entry of meals) {
    const { meal } = entry;
    const nutrition = mealNutritionStatus(meal);
    const savedEstimate = meal.estimateStatus === 'estimated' ? meal.estimate : undefined;
    const version = meal.analyses?.at(-1);
    const analysis = !savedEstimate && version?.sourceVersion === (meal.revision ?? 1) ? version.analysis : undefined;
    const rawIntake = savedEstimate ? { min: savedEstimate.calories, max: savedEstimate.calories } : analysis?.calories;
    if (rawIntake && !isValidIntake(rawIntake)) {
      issues.add('invalid-intake');
    } else if (nutrition.calories === null) {
      issues.add('missing-kcal');
    } else {
      intake.min += nutrition.calories.min;
      intake.max += nutrition.calories.max;
    }

    const source = analysis?.nutritionSource;
    const manualTotal = source?.provider === 'manual' && source.method === 'manual-total-v1';
    const coverage = analysis?.coverage;
    if (!manualTotal && !savedEstimate && (
      nutrition.isIncomplete || source?.coverage === 'incomplete'
      || (coverage && (coverage.unknownLabels.length > 0 || coverage.unknownNutritionLabels?.length
        || coverage.missingQuantityLabels?.length || (coverage.counted ?? coverage.matched) < coverage.total))
      || (analysis?.estimateScope === 'photo_serving' && !isQuantityBasedMealAnalysis(analysis))
    )) issues.add('partial-intake');

    if (nutrition.hasUnconfirmedSuggestedQuantity) {
      issues.add('unreviewed');
      if (!latestUnreviewed || entry.time > latestUnreviewed.time) latestUnreviewed = entry;
    }
  }

  if (intake.max > MAX_DAILY_INTAKE_KCAL) issues.add('invalid-intake');
  if (intake.max === 0 && !issues.has('missing-kcal') && !issues.has('invalid-intake')) issues.add('zero-only');
  return { intake, issues: dayIssueOrder.filter((issue) => issues.has(issue)), latestUnreviewed };
}

const band = (min: number, max: number): Band => ({ min, midpoint: min + (max - min) / 2, max });
const projectBand = ({ min, midpoint, max }: Band, days: number): Band => ({
  min: min * days / KCAL_PER_KG,
  midpoint: midpoint * days / KCAL_PER_KG,
  max: max * days / KCAL_PER_KG,
});

function projectionDirection({ min, max }: Band): Estimate['direction'] {
  if (max < -FLAT_MONTH_KG) return 'down';
  if (min > FLAT_MONTH_KG) return 'up';
  return min >= -FLAT_MONTH_KG && max <= FLAT_MONTH_KG ? 'flat' : 'uncertain';
}

export function calculateWeightProjection({ profile, meals, asOf, window }: {
  profile: ProjectionProfile;
  meals: readonly MealRecord[];
  asOf: Date;
  window: ProjectionWindow;
}): ProjectionResult {
  const today = dayOrdinal(localDate(asOf));
  if (!Number.isFinite(today) || !isProjectionWindow(window)) {
    return {
      state: 'unavailable', reason: !Number.isFinite(today) ? 'invalid-clock' : 'invalid-window',
      coverage: null, maintenance: null, meanIntakeKcal: null,
    };
  }

  const now = asOf.getTime();
  const byDay = new Map<number, DatedMeal[]>();
  let firstDay = Infinity;
  let invalidDateRecords = 0;
  for (const meal of meals) {
    const time = parseStrictIsoTimestamp(meal.occurredAt);
    const day = Number.isFinite(time) ? mealDay(meal) : NaN;
    if (!Number.isFinite(day)) {
      invalidDateRecords += 1;
      continue;
    }
    if (time > now || day > today) continue;
    firstDay = Math.min(firstDay, day);
    // Earlier meals determine the automatic window without contributing any nutrients.
    if (day < today - 30) continue;
    const entry = { meal, time };
    const entries = byDay.get(day);
    if (entries) entries.push(entry);
    else byDay.set(day, [entry]);
  }

  const windowDays = window.mode === 'manual' ? window.days : today - firstDay >= 2 ? 3 : 1;
  const hasHistory = firstDay < today;
  const through = hasHistory ? today - 1 : today;
  const from = through - windowDays + 1;
  const includedDates: string[] = [];
  const omitted: OmittedDay[] = [];
  let singleMealDays = 0;
  let latestUnreviewed: DatedMeal | undefined;
  let min = 0;
  let max = 0;

  for (let day = from; day <= through; day += 1) {
    const date = dateForDay(day);
    const entries = byDay.get(day);
    if (!entries) {
      omitted.push({ date, primary: firstDay !== Infinity && day < firstDay ? 'before-first' : 'blank', issues: [] });
      continue;
    }

    const checked = inspectDay(entries);
    if (checked.latestUnreviewed && (!latestUnreviewed || checked.latestUnreviewed.time > latestUnreviewed.time)) {
      latestUnreviewed = checked.latestUnreviewed;
    }
    if (checked.issues.length) {
      omitted.push({ date, primary: checked.issues[0], issues: checked.issues });
    } else {
      includedDates.push(date);
      if (entries.length === 1) singleMealDays += 1;
      min += checked.intake.min;
      max += checked.intake.max;
    }
  }

  const coverage: Coverage = {
    windowDays, from: dateForDay(from), through: dateForDay(through),
    basis: hasHistory ? 'through-yesterday' : 'today-preview',
    includedDates, omitted, singleMealDays, invalidDateRecords,
  };
  const maintenance = estimateMaintenance(profile);
  const unavailable = (details: UnavailableDetails, meanIntakeKcal: Band | null = null): ProjectionResult => ({
    state: 'unavailable', coverage, maintenance, meanIntakeKcal, unreviewedMealId: latestUnreviewed?.meal.id, ...details,
  });

  if (maintenance.state === 'unavailable' &&
    (maintenance.reason === 'minor' || maintenance.reason === 'older-adult' || maintenance.reason === 'invalid-age')) {
    return unavailable({ reason: maintenance.reason });
  }
  if (!meals.length) return unavailable({ reason: 'no-meals' });
  if (firstDay === Infinity) return unavailable({ reason: 'no-valid-dates' });
  if (maintenance.state === 'unavailable') return unavailable({ reason: maintenance.reason });
  if (!includedDates.length) {
    const issue = dayIssueOrder.find((candidate) => omitted.some((day) => day.issues.includes(candidate)));
    if (issue === 'unreviewed') return unavailable({ reason: issue, unreviewedMealId: latestUnreviewed!.meal.id });
    return unavailable({ reason: issue ?? 'window-empty' });
  }

  const meanIntakeKcal = band(min / includedDates.length, max / includedDates.length);
  const baseline = maintenance.kcalPerDay;
  const dailyGapKcal = {
    min: meanIntakeKcal.min - baseline, midpoint: meanIntakeKcal.midpoint - baseline, max: meanIntakeKcal.max - baseline,
  };
  const gapLimit = Math.min(MAX_DAILY_GAP_KCAL, 0.5 * baseline);
  if (Math.max(Math.abs(dailyGapKcal.min), Math.abs(dailyGapKcal.max)) > gapLimit) {
    return unavailable({ reason: 'large-gap', dailyGapKcal }, meanIntakeKcal);
  }

  const monthKg = projectBand(dailyGapKcal, 30);
  const baseWeightKg = profile.weightKg!;
  const projectedMonthWeightKg = {
    min: Math.max(0, baseWeightKg + monthKg.min),
    midpoint: Math.max(0, baseWeightKg + monthKg.midpoint),
    max: Math.max(0, baseWeightKg + monthKg.max),
  };
  return {
    state: 'estimate', coverage, maintenance, meanIntakeKcal, dailyGapKcal, monthKg, weekKg: projectBand(dailyGapKcal, 7),
    unreviewedMealId: latestUnreviewed?.meal.id,
    baseWeightKg, projectedMonthWeightKg,
    direction: projectionDirection(monthKg),
  };
}

function rateEndpoint(kg: number, unit: WeightDisplayUnit, digits: number, spoken = false): string {
  const amount = formatWeightNumber(Math.abs(kg), unit, digits);
  if (kg === 0) return amount;
  const direction = kg < 0 ? '减少' : '增加';
  if (Number(amount) === 0) return `${direction}不足 ${(10 ** -digits).toFixed(digits)}`;
  return spoken ? `${direction} ${amount}` : `${kg < 0 ? '−' : '+'}${amount}`;
}

function rateRange({ min, max }: Band, unit: WeightDisplayUnit, digits: number, spoken = false): string {
  const lower = rateEndpoint(min, unit, digits, spoken);
  if (min === max) return `${lower} ${weightUnitLabel(unit)}`;
  return `${lower}${spoken ? '至' : '～'}${rateEndpoint(max, unit, digits, spoken)} ${weightUnitLabel(unit)}`;
}

function formattedWeightRange({ min, max }: Band, unit: WeightDisplayUnit): string {
  const lower = formatWeightNumber(min, unit, 1);
  const upper = formatWeightNumber(max, unit, 1);
  return `${lower === upper ? lower : `${lower}～${upper}`} ${weightUnitLabel(unit)}`;
}

export function formatProjectionRates(result: Estimate, unit: WeightDisplayUnit): {
  month: string; week: string; monthRange: string; weekRange: string;
  projectedWeight: string; projectedWeightRange: string; spoken: string;
} {
  const { monthKg, weekKg, direction, projectedMonthWeightKg } = result;
  const unitLabel = weightUnitLabel(unit);
  const monthRange = rateRange(monthKg, unit, 1);
  const weekRange = rateRange(weekKg, unit, 2);
  const projectedWeightRange = formattedWeightRange(projectedMonthWeightKg, unit);
  let month: string;
  let week: string;
  let spoken: string;
  let projectedWeight: string;
  if (direction === 'flat') {
    month = '30 天理论变化基本持平';
    week = `每周变化接近 0 ${unitLabel}`;
    spoken = `${month}，${week}`;
    projectedWeight = `约 ${formatWeightNumber(result.baseWeightKg, unit, 1)} ${unitLabel}`;
  } else if (direction === 'uncertain') {
    month = monthKg.max <= FLAT_MONTH_KG ? '可能下降，也可能接近持平'
      : monthKg.min >= -FLAT_MONTH_KG ? '可能上升，也可能接近持平' : '30 天变化方向未定';
    week = `每周 ${weekRange}`;
    spoken = `${month}，未来 30 天约${rateRange(monthKg, unit, 1, true)}，每周约${rateRange(weekKg, unit, 2, true)}`;
    projectedWeight = `约 ${projectedWeightRange}`;
  } else {
    month = `${rateEndpoint(monthKg.midpoint, unit, 1)} ${unitLabel}`;
    week = `${rateEndpoint(weekKg.midpoint, unit, 2)} ${unitLabel}`;
    spoken = `未来 30 天约${rateEndpoint(monthKg.midpoint, unit, 1, true)} ${unitLabel}，每周约${rateEndpoint(weekKg.midpoint, unit, 2, true)} ${unitLabel}`;
    projectedWeight = `约 ${formatWeightNumber(projectedMonthWeightKg.midpoint, unit, 1)} ${unitLabel}`;
  }
  return {
    month, week, monthRange, weekRange, projectedWeight, projectedWeightRange,
    spoken: `${spoken}，估算 30 天后体重${projectedWeight}`,
  };
}
