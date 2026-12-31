import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyData } from '../src/types';
import { buildCalendarWeeks, buildCoverageInsight, buildMeasuredVsEstimatedWeightChange, earliestTrendRecordDate, weekdayShortLabel } from '../src/ui/trends-data';

const week = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'];
const today = '2026-11-30';
const pastWeek = week.slice(0, -1);
const sevenDays = { dates: week, today, mealDates: new Set<string>(), trainingDates: new Set<string>(), sleepDates: new Set<string>() };
const emptyMessage = '开始记录饮食、训练、睡眠或体重后，这里会汇总每日记录情况。';

test('coverage insight only counts records in the requested window, including weight', () => {
  assert.equal(buildCoverageInsight(sevenDays), emptyMessage);
  const weightOnly = { ...sevenDays, mealDates: new Set(['2026-11-23']), weightDates: new Set([today]) };
  assert.equal(buildCoverageInsight(weightOnly), '饮食缺 6 天。');
  assert.equal(buildCoverageInsight({ ...sevenDays, mealDates: new Set([today]), earliestRecordDate: today }),
    '今天刚开启记录，明天起这里会汇总每日记录情况。');
  assert.equal(buildCoverageInsight({
    ...sevenDays, mealDates: new Set([today]), trainingDates: new Set([today]), earliestRecordDate: today,
  }), '今天刚开启记录；训练练了 1 天，明天起这里会汇总每日记录情况。');
  assert.equal(buildCoverageInsight({
    ...sevenDays, mealDates: new Set(['2026-11-28', today]), earliestRecordDate: '2026-11-28', calorieMeanDays: 1,
  }), '饮食缺周日，下方热量日均按有热量数值的 1 天算。');
});

test('the short-range insight prioritizes missing meals and lists up to three weekdays', () => {
  const input = { ...sevenDays, mealDates: new Set(week.slice(0, 4)), trainingDates: new Set([today]) };
  assert.equal(buildCoverageInsight({ ...input, calorieMeanDays: 3 }),
    '饮食缺周六、周日，下方热量日均按有热量数值的 3 天算；训练练了 1 天。');
  assert.equal(buildCoverageInsight({ ...input, mealDates: new Set([today, week[0]]), calorieMeanDays: 1 }),
    '饮食缺 5 天，下方热量日均按有热量数值的 1 天算；训练练了 1 天。');
});

test('logged meals without calorie values do not get a calorie mean sample count', () => {
  const input = { ...sevenDays, mealDates: new Set(week.slice(0, 4)), trainingDates: new Set([today]), calorieMeanDays: 0 };
  assert.equal(buildCoverageInsight(input), '饮食缺周六、周日；训练练了 1 天。');
});

test('the short-range insight reports sleep gaps once all past meal dates are covered', () => {
  const input = { ...sevenDays, mealDates: new Set(pastWeek), sleepDates: new Set(week.slice(0, 4)) };
  assert.equal(buildCoverageInsight(input), '睡眠缺周六、周日，下方均值只按有记录的 4 天算。');
});

test('today can be empty and rest days do not count as training gaps', () => {
  const input = { ...sevenDays, mealDates: new Set(pastWeek), sleepDates: new Set(pastWeek) };
  assert.equal(buildCoverageInsight(input), '饮食和睡眠每天都有记录。');
  assert.equal(buildCoverageInsight({ ...input, trainingDates: new Set([today]) }), '饮食和睡眠每天都有记录，训练练了 1 天。');
  const allDates = new Set(week);
  assert.equal(buildCoverageInsight({ ...input, mealDates: allDates, sleepDates: allDates, trainingDates: allDates }),
    '饮食和睡眠每天都有记录，训练练了 7 天。');
});

const month = Array.from({ length: 30 }, (_, offset) => new Date(Date.UTC(2026, 10, 2 + offset)).toISOString().slice(0, 10));
const monthToday = '2026-12-01';
const monthPast = month.slice(0, -1);
const pastWeekends = monthPast.filter((date) => ['六', '日'].includes(weekdayShortLabel(date)));
const longRange = { ...sevenDays, dates: month, today: monthToday, sleepDates: new Set(monthPast) };

test('the long-range insight flags an exact 25-point weekend meal gap, excluding today', () => {
  const mealDates = new Set(monthPast.filter((date) => !pastWeekends.slice(0, 2).includes(date)));
  const input = { ...longRange, mealDates };
  assert.equal(buildCoverageInsight(input), '近 30 日饮食已记 27 天、睡眠 29 天；周末更容易漏记饮食。');
  mealDates.add(pastWeekends[0]);
  assert.equal(buildCoverageInsight({ ...input, trainingDates: new Set([monthToday]) }),
    '近 30 日饮食已记 28 天、睡眠 29 天、训练 1 天，下方均值只按有记录的日期算。');
});

test('one active weekend is insufficient for a weekend meal gap insight', () => {
  const earliestRecordDate = '2026-11-23';
  const menuDays = monthPast.filter((date) => date >= earliestRecordDate && !pastWeekends.includes(date));
  const input = { ...longRange, earliestRecordDate, mealDates: new Set(menuDays), sleepDates: new Set<string>() };
  assert.equal(buildCoverageInsight(input), '近 30 日饮食已记 6 天、睡眠 0 天，下方均值只按有记录的日期算。');
});

test('the weekend meal comparison ignores pre-use dates and includes an exact 25-point gap over two weekends', () => {
  const earliestRecordDate = '2026-11-20';
  const active = monthPast.filter((date) => date >= earliestRecordDate);
  const input = { ...longRange, earliestRecordDate, mealDates: new Set(active.filter((date) => date !== '2026-11-28')),
    sleepDates: new Set(active) };
  assert.equal(buildCoverageInsight(input), '近 30 日饮食已记 10 天、睡眠 11 天；周末更容易漏记饮食。');
});

test('the long-range insight reports full coverage when past dates have no skips', () => {
  assert.equal(buildCoverageInsight({ ...longRange, mealDates: new Set(monthPast) }), '饮食和睡眠每天都有记录。');
});

test('the active date comes from the earliest valid record across modules and saved time zones', () => {
  const data = emptyData();
  const fields = { createdAt: '2026-11-25T08:00:00Z', timezone: 'UTC', note: '' };
  assert.equal(earliestTrendRecordDate(data), null);
  data.meals.push({ ...fields, id: 'meal', type: 'meal', occurredAt: fields.createdAt, mealType: '早餐', foodName: '鸡蛋',
    portion: '', source: 'manual', estimateStatus: 'unknown' });
  assert.equal(earliestTrendRecordDate(data), '2026-11-25');
  data.trainings.push({ ...fields, id: 'training', type: 'training', occurredAt: '2026-11-24T08:00:00Z', exercise: '散步', sets: [],
    pain: 'unknown', controlled: 'unknown', rir: 'unknown' });
  assert.equal(earliestTrendRecordDate(data), '2026-11-24');
  data.sleeps.push({ ...fields, id: 'sleep', type: 'sleep', occurredAt: '2026-11-12T10:00:00Z', timezone: 'America/New_York',
    fellAsleepAt: '2026-11-11T23:30:00Z', wokeAt: '2026-11-12T01:30:00Z', awakeMinutes: null });
  assert.equal(earliestTrendRecordDate(data), '2026-11-11');
  data.sleeps.push({ ...data.sleeps[0], id: 'invalid-sleep', wokeAt: '2026-10-01T08:00:00Z' });
  data.weights = [
    { ...fields, id: 'invalid-weight', type: 'weight', occurredAt: '2026-10-01T08:00:00Z', weightKg: 0 },
    { ...fields, id: 'weight', type: 'weight', occurredAt: '2026-11-09T08:00:00Z', weightKg: 70 },
  ];
  assert.equal(earliestTrendRecordDate(data), '2026-11-09');
});

test('the calendar aligns Monday to Sunday and preserves every date across months', () => {
  const dates = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];
  const weeks = buildCalendarWeeks(dates);
  assert.deepEqual(weeks, [
    [null, null, null, null, '2026-11-27', '2026-11-28', '2026-11-29'],
    ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', null, null, null],
  ]);
  assert.deepEqual(weeks.flat().filter((date) => date !== null), dates);
  const monthWeeks = buildCalendarWeeks(month);
  assert.ok(monthWeeks.every((row) => row.length === 7));
  assert.deepEqual(monthWeeks.flat().filter((date) => date !== null), month);
  assert.deepEqual(month.slice(0, 7).map(weekdayShortLabel), ['一', '二', '三', '四', '五', '六', '日']);
  assert.deepEqual(buildCalendarWeeks([]), []);
});

test('measured versus estimated weight change needs complete recent intake and weight coverage in both weeks', () => {
  const today = '2026-12-31';
  const profile = { heightCm: 170, weightKg: 70 };
  const day = (offset: number) => {
    const date = new Date(`${today}T12:00:00`);
    date.setDate(date.getDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const meals = Array.from({ length: 5 }, (_, index) => {
    const occurredAt = `${day(-7 + index)}T12:00:00.000Z`;
    return { id: `meal-${index}`, type: 'meal', createdAt: occurredAt, occurredAt, timezone: 'UTC', mealType: '午餐',
      foodName: '记录餐', portion: '', note: '', source: 'manual', estimate: { calories: 1400, protein: 80, carbs: 150, fat: 40 }, estimateStatus: 'estimated' };
  }) as import('../src/types').MealRecord[];
  const weights = [
    [-11, 70], [-9, 70], [-4, 69], [-2, 69],
  ].map(([offset, weightKg], index) => {
    const occurredAt = `${day(offset)}T12:00:00.000Z`;
    return { id: `weight-${index}`, type: 'weight' as const, createdAt: occurredAt, occurredAt, timezone: 'UTC', weightKg, note: '' };
  });
  const result = buildMeasuredVsEstimatedWeightChange({ profile, meals, weights, today });
  assert.ok(result);
  assert.equal(result.completeMealDays, 5);
  assert.equal(result.maintenanceKcalPerDay, 2100);
  assert.equal(result.ageBasis, 'assumed-adult');
  assert.equal(result.measuredChangeKg, -1);
  assert.equal(result.estimatedChangeKg, -4900 / 7700);
  assert.equal(buildMeasuredVsEstimatedWeightChange({ profile: {}, meals, weights, today }), null);
  assert.equal(buildMeasuredVsEstimatedWeightChange({ profile, meals: meals.slice(0, 4), weights, today }), null);
  assert.equal(buildMeasuredVsEstimatedWeightChange({ profile, meals, weights: weights.slice(0, 2), today }), null);
});

test('same-time weight measurements use createdAt before id for daily comparison', () => {
  const today = '2026-12-31';
  const day = (offset: number) => {
    const date = new Date(`${today}T12:00:00`);
    date.setDate(date.getDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const meals = Array.from({ length: 5 }, (_, index) => {
    const occurredAt = `${day(-7 + index)}T12:00:00.000Z`;
    return { id: `meal-${index}`, type: 'meal' as const, createdAt: occurredAt, occurredAt, timezone: 'UTC', mealType: '午餐' as const,
      foodName: '记录餐', portion: '', note: '', source: 'manual' as const,
      estimate: { calories: 1400, protein: 80, carbs: 150, fat: 40 }, estimateStatus: 'estimated' as const };
  });
  const weight = (offset: number, id: string, createdTime: string, weightKg: number) => ({
    id, type: 'weight' as const, occurredAt: `${day(offset)}T12:00:00.000Z`, createdAt: `${day(offset)}T${createdTime}.000Z`,
    timezone: 'UTC', weightKg, note: '',
  });
  const weights = [
    weight(-11, 'previous-1', '12:00:00', 70),
    weight(-9, 'previous-2', '12:00:00', 70),
    weight(-4, 'z-earlier', '13:00:00', 69),
    weight(-4, 'a-later', '14:00:00', 72),
    weight(-2, 'recent-2', '12:00:00', 69),
  ];
  const result = buildMeasuredVsEstimatedWeightChange({ profile: { heightCm: 170, weightKg: 70 }, meals, weights, today });
  assert.ok(result);
  assert.equal(result.measuredChangeKg, 0.5);
});
