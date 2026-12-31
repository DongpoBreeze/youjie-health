import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { join } from 'node:path';
import { createBackupArchive } from '../src/backup';
import { emptyData, type AppData, type MealRecord, type SleepRecord, type TrainingRecord, type WeightRecord } from '../src/types';
import { capturePortionErrors, importPortionBackup } from './helpers/meal-estimated-portion';

const zone = 'Asia/Shanghai';
const at = (date: string, time = '08:00') => new Date(`${date}T${time}:00+08:00`).toISOString();
const testDate = '2026-11-30';
const fixedNow = at(testDate, '12:30');

function meal(id: string, date: string, foodName: string, calories?: number, note = ''): MealRecord {
  return {
    id, type: 'meal', mealType: '午餐', occurredAt: at(date, '12:00'), createdAt: at(date, '12:00'),
    foodName, portion: '', note, timezone: zone, source: 'manual',
    estimateStatus: calories === undefined ? 'unknown' : 'estimated',
    ...(calories === undefined ? {} : { estimate: { calories, protein: 92, carbs: 210, fat: 52 } }),
  };
}

function strength(id: string, date: string, weight: number, title: string): TrainingRecord {
  const sets = Array.from({ length: 3 }, () => ({ reps: 10, weight, unit: 'kg' as const }));
  return {
    id, type: 'training', createdAt: at(date), occurredAt: at(date), timezone: zone,
    exercise: title, mode: 'strength', sets, note: '室内力量练习', pain: 'no', controlled: 'yes', rir: '2',
    exercises: [{ name: '卧推', sets, weightBasis: 'total', targetMin: 8, targetMax: 10, increment: 2.5 }],
  };
}

function night(id: string, fellDate: string, fell: string, wakeDate: string, wake: string, note = ''): SleepRecord {
  return {
    id, type: 'sleep', createdAt: at(wakeDate, wake), occurredAt: at(wakeDate, wake), timezone: zone,
    fellAsleepAt: at(fellDate, fell), wokeAt: at(wakeDate, wake), awakeMinutes: null, quality: 4, note,
  };
}

function weight(id: string, date: string, weightKg: number): WeightRecord {
  return { id, type: 'weight', createdAt: at(date), occurredAt: at(date), timezone: zone, weightKg, note: '晨起测量' };
}

function fixture(extraMeals = false): AppData {
  return {
    ...emptyData(),
    profile: { goal: 'health', ageYears: 32, heightCm: 175, weightKg: 69.8, calorieTarget: 2000 },
    meals: [meal('large-meal', testDate, '周末聚餐', 2360), meal('known-meal', '2026-11-24', '杂粮鸡肉饭', 1280),
      meal('pending-meal', '2026-11-27', '青柠饮品', undefined, '忘了记录克数'),
      ...(extraMeals ? Array.from({ length: 26 }, (_, i) => meal(`archive-${i}`, '2026-10-18', `旧档餐食 ${i}`, 600)) : [])],
    trainings: [strength('bench-start', '2026-11-24', 57.5, '推日 A'), strength('bench-mid', '2026-11-26', 60, '推日 B'),
      strength('bench-last', '2026-11-29', 60, '推日 C'),
      { id: 'bicycle', type: 'training', createdAt: at(testDate), occurredAt: at(testDate), timezone: zone,
        mode: 'cardio', exercise: '骑车通勤', sets: [], durationMinutes: 20, note: '轻松骑行', pain: 'unknown', controlled: 'unknown', rir: 'unknown' }],
    sleeps: [night('night-first', '2026-11-25', '23:00', '2026-11-26', '06:00'),
      night('night-middle', '2026-11-27', '23:30', '2026-11-28', '06:30'),
      night('night-last', '2026-11-28', '23:40', '2026-11-29', '06:40', '夜班结束')],
    weights: [weight('weight-first', '2026-11-24', 70.2), weight('weight-last', '2026-11-29', 69.8)],
  };
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (target: Page | Locator, name: string | RegExp) => target.getByRole('button', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');

async function arrange(page: Page, data = fixture()) {
  const errors = capturePortionErrors(page);
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.clock.install({ time: new Date(fixedNow) });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await importPortionBackup(page, await createBackupArchive(data, []));
  await tab(page, '今天').click();
  return errors;
}

async function save(page: Page) {
  await button(sheet(page), '保存').click();
  await expect(sheet(page)).toHaveCount(0);
}

async function close(page: Page) {
  await button(sheet(page), '关闭').click();
  await expect(sheet(page)).toHaveCount(0);
}

async function noOverflow(page: Page, ...landmarks: Locator[]) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  for (const element of landmarks) {
    await expect(element).toBeVisible();
    await expect.poll(() => element.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      return bounds.left >= -1 && bounds.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1;
    })).toBe(true);
  }
}

async function capture(page: Page, info: TestInfo, name: string, anchor: Locator, center = false) {
  await expect(anchor).toBeVisible();
  if (center) await anchor.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
  else await anchor.scrollIntoViewIfNeeded();
  await expect.poll(() => anchor.evaluate((node) => {
    let opacity = 1;
    for (let current: Element | null = node; current; current = current.parentElement)
      opacity *= Number(getComputedStyle(current).opacity);
    return opacity;
  })).toBeGreaterThan(0.99);
  const directory = process.env.PHASE2_SCREENSHOT_DIR ?? 'artifacts/phase2-acceptance/screenshots';
  await page.screenshot({ path: join(directory, `${info.project.name}-${name}.png`), animations: 'disabled' });
}

function luminance(value: string) {
  const rgb = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (rgb?.length !== 3) throw new Error(`Missing CSS color: ${value}`);
  const linear = rgb.map((channel) => {
    const part = channel / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(first: string, second: string) {
  const values = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (values[1] + 0.05) / (values[0] + 0.05);
}

async function readable(text: Locator) {
  const { foreground, background } = await text.evaluate((node) => {
    const foreground = getComputedStyle(node).color;
    for (let current: Element | null = node; current; current = current.parentElement) {
      const background = getComputedStyle(current).backgroundColor;
      if (background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)') return { foreground, background };
    }
    return { foreground, background: getComputedStyle(document.body).backgroundColor };
  });
  expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);
}

async function readableTargetMarker(page: Page) {
  const marker = page.getByTestId('today-target-marker');
  await expect(marker).toBeVisible();
  await expect(marker).toHaveAttribute('data-arc-index', /^\d+$/);
  const tick = page.getByTestId(`today-target-arc-tick-${await marker.getAttribute('data-arc-index')}`);
  const background = (element: Locator) => element.evaluate((node) => getComputedStyle(node).backgroundColor);
  const [markerColor, tickColor] = await Promise.all([background(marker), background(tick)]);
  expect(contrast(markerColor, tickColor)).toBeGreaterThanOrEqual(3);
}

async function uncutLabel(text: Locator, fontSize: string) {
  await expect(text).toHaveCSS('font-size', fontSize);
  expect(await text.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const bounds = node.getBoundingClientRect();
    const content = range.getBoundingClientRect();
    return range.getClientRects().length === 1 && content.left >= bounds.left - 1 && content.right <= bounds.right + 1
      && content.top >= bounds.top - 1 && content.bottom <= bounds.bottom + 1;
  })).toBe(true);
}

test('today target and all three module histories: navigation, range, search, pagination and action PR', async ({ page }, info) => {
  test.setTimeout(120_000);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 844 });
  const errors = await arrange(page, fixture(true));
  const mealKpi = page.getByTestId('today-kpi-meal');
  await expect(page.getByTestId('today-nutrient-protein').getByText('92.0', { exact: true })).toBeVisible();
  await expect(page.getByTestId('today-nutrient-protein').getByText('g', { exact: true })).toBeVisible();
  await expect(page.getByTestId('today-suggested-notice')).toHaveCount(0);
  await expect(page.getByTestId('today-nutrition')).toContainText('kcal · 估算');
  await expect(mealKpi).toHaveAccessibleName('查看饮食历史，今日约 2360 kcal');
  await expect(page.getByTestId('today-target-percent')).toHaveText('118%');
  await expect(page.getByTestId('today-target-delta')).toContainText(/超出.*360 kcal/);
  await expect(page.getByTestId('today-target-progress')).toHaveAttribute('aria-valuetext', /118%/);
  await expect(page.getByTestId('today-target-progress-fill')).toHaveCSS('background-color', 'rgb(201, 84, 28)');
  await readableTargetMarker(page);
  await expect(page.getByTestId('today-summary-title')).toHaveText('今日摘要');
  await noOverflow(page, mealKpi, page.getByTestId('today-nutrition'));
  await capture(page, info, 'today-light-target', mealKpi);

  await mealKpi.click();
  const mealHero = page.getByTestId('history-meal-hero');
  await expect(mealHero).toBeVisible();
  await expect(page.getByTestId('history-meal-average-calories')).toContainText(/1[,.]?280/);
  await expect(page.getByTestId('history-meal-valid-days')).toContainText('1');
  await expect(page.getByTestId('history-meal-target-comparison')).toHaveText('约 64%');
  await expect(page.getByTestId('history-meal-target-bar')).toHaveAttribute('aria-valuetext', /占目标 64%，已知小计未超/);
  await expect(page.getByTestId('history-meal-target-bar-fill')).toHaveCSS('background-color', 'rgb(185, 106, 8)');
  const mealMethod = page.getByTestId('history-meal-method');
  await expect(mealMethod).toHaveAttribute('aria-expanded', 'false');
  await mealMethod.click();
  await expect(mealMethod).toHaveAttribute('aria-expanded', 'true');
  await expect(mealHero.getByText(/区间下界高于目标 5% 以上/)).toBeInViewport();
  await mealMethod.click();
  await expect(mealMethod).toHaveAttribute('aria-expanded', 'false');
  await noOverflow(page, mealHero, page.getByTestId('history-meal-card-large-meal'));
  await uncutLabel(mealHero.getByText('已完结日均（不含今日）', { exact: true }), '12px');
  await capture(page, info, 'history-meal-light', mealHero);
  const incomplete = page.getByTestId('history-meal-only-incomplete');
  await expect(incomplete).toContainText(/待补量/);
  await incomplete.click();
  await expect(page.getByTestId('history-meal-card-pending-meal')).toBeVisible();
  await expect(page.getByTestId('history-meal-card-large-meal')).toHaveCount(0);
  await incomplete.click();
  const searchToggle = page.getByTestId('history-search-toggle');
  await searchToggle.click();
  await expect(searchToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(searchToggle).toHaveAccessibleName('收起搜索');
  const search = page.getByTestId('history-search');
  await search.fill('忘了记录');
  await expect(page.getByTestId('history-meal-card-pending-meal')).toBeVisible();
  await expect(page.getByTestId('history-meal-card-known-meal')).toHaveCount(0);
  await searchToggle.click();
  await expect(searchToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(searchToggle).toHaveAccessibleName('搜索');
  await expect(search).toHaveCount(0);
  await expect(page.getByTestId('history-meal-card-known-meal')).toBeVisible();
  await tab(page, '近 30 天').click();
  await expect(page.getByTestId('history-meal-card-archive-0')).toHaveCount(0);
  await tab(page, '全部').click();
  await expect(page.getByTestId(/^history-meal-card-/)).toHaveCount(25);
  await button(page, /加载更多/).click();
  await expect(page.getByTestId(/^history-meal-card-/)).toHaveCount(29);
  const historyBack = page.getByTestId('history-back');
  await historyBack.click();
  await expect(mealKpi).toBeVisible();

  await page.getByTestId('today-kpi-training').click();
  await expect(page.getByTestId('history-training-work-sets')).toContainText('9');
  await expect(page.getByTestId('history-training-cardio-minutes')).toContainText('20');
  await button(page, /^查看动作：卧推/).click();
  await expect(page.getByTestId('history-exercise-pr')).toContainText('60 kg');
  await expect(page.getByTestId('history-exercise-progression')).toContainText('62.5 kg');
  await expect(page.getByTestId('history-training-card-bicycle')).toHaveCount(0);
  await expect(page.getByTestId('history-training-action-bench-last-0')).toBeVisible();
  await noOverflow(page, page.getByTestId('history-training-insight'), page.getByTestId('history-training-card-bench-last'));
  await capture(page, info, 'history-training-light-pr', page.getByTestId('history-training-insight'), true);
  await historyBack.click();

  await page.getByTestId('today-kpi-sleep').click();
  await expect(page.getByTestId('history-sleep-average-hours')).toContainText('7.0');
  await page.getByTestId('history-search-toggle').click();
  await search.fill('夜班');
  const sleep = page.getByTestId('history-sleep-card-night-last');
  await expect(sleep).toBeVisible();
  await expect(sleep).toContainText('23:40');
  await expect(sleep).toContainText('06:40');
  await expect(page.getByTestId('history-sleep-timeline-night-last')).toHaveAccessibleName(/21:00.*09:00/);
  await expect(page.getByTestId('history-sleep-range-night-last')).toBeVisible();
  await expect(page.getByTestId('history-sleep-card-night-first')).toHaveCount(0);
  await noOverflow(page, page.getByTestId('history-sleep-hero'), sleep);
  await capture(page, info, 'history-sleep-light', sleep, true);
  const mealTab = page.getByTestId('history-module-meal');
  await mealTab.scrollIntoViewIfNeeded();
  await mealTab.click();
  await expect(mealTab).toHaveAttribute('aria-selected', 'true');
  await expect(mealHero).toBeVisible();
  await expect(search).toHaveValue('');
  await page.getByTestId('history-quick-record').click();
  await expect(sheet(page).getByText('记录饮食', { exact: true })).toBeVisible();
  await close(page);

  await tab(page, '我的').click();
  await page.getByTestId('module-history-meal').click();
  await expect(mealHero).toBeVisible();
  await historyBack.click();
  await expect(button(page, '全部记录')).toBeVisible();
  await button(page, '全部记录').click();
  await expect(button(page, '筛选饮食')).toBeVisible();
  const archivedRows = page.getByText(/^旧档餐食 \d+$/);
  await expect(archivedRows).toHaveCount(18);
  await page.getByTestId('records-load-more').click();
  await expect(archivedRows).toHaveCount(26);
  expect(errors).toEqual([]);
});

test('meal history describes the daily average against target in both recent windows', async ({ page }) => {
  const data = fixture();
  data.meals = [meal('near-target', testDate, '接近目标餐', 1999.7), meal('older-meal', '2026-11-07', '较早的餐', 1600.3)];
  await arrange(page, data);
  await expect(page.getByTestId('today-target-delta')).toHaveText('接近目标');
  await page.getByTestId('today-kpi-meal').click();
  const hero = page.getByTestId('history-meal-hero');
  const bar = page.getByTestId('history-meal-target-bar');
  await expect(hero.getByText('日均接近目标', { exact: true })).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuetext', /日均接近目标/);
  await tab(page, '近 30 天').click();
  await expect(hero.getByText('已完结日均（不含今日）', { exact: true })).toBeVisible();
  await expect(hero.getByText('日均低于目标 400 kcal', { exact: true })).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuetext', /日均低于目标 400 kcal/);
  await tab(page, '全部').click();
  await expect(hero.getByText('日均低于目标 200 kcal', { exact: true })).toBeVisible();
});

test('saving sleep and adding, editing, deleting weight refreshes today, trends and archive', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = await arrange(page);
  await button(page, '记睡眠').click();
  await sheet(page).getByLabel('入睡（YYYY-MM-DD HH:mm）', { exact: true }).fill('2026-11-29 23:30');
  await sheet(page).getByLabel('起床（YYYY-MM-DD HH:mm）', { exact: true }).fill('2026-11-30 07:00');
  await save(page);
  await expect(page.getByText('已保存睡眠：估算 7.5 小时（近 7 日均值 7.0 小时）。', { exact: true })).toBeVisible();
  await expect(page.getByTestId('today-sleep-value')).toHaveText('7.5 h');
  await expect(page.getByTestId('today-sleep-note')).toHaveText('按记录时间估算 · 非设备测量');

  await tab(page, '我的').click();
  await page.getByTestId('me-weight-add').click();
  const amount = sheet(page).getByLabel('体重（kg）', { exact: true });
  await expect(sheet(page).getByLabel('测量时间（YYYY-MM-DD HH:mm）', { exact: true })).toHaveValue('2026-11-30 12:30');
  await amount.fill('19.9');
  await button(sheet(page), '保存').click();
  await expect(page.getByTestId('weight-form-error')).toContainText('20–300');
  await amount.fill('69.5');
  await sheet(page).getByLabel('备注（可选）', { exact: true }).fill('Phase 2 测量');
  await expect(page.getByTestId('weight-change-preview')).toHaveText('-0.3 kg');
  await expect(page.getByTestId('weight-bmi-preview')).toHaveText('22.7');
  await noOverflow(page, page.getByTestId('weight-form-preview'), amount);
  await capture(page, info, 'weight-form-light', page.getByTestId('weight-form-preview'));
  await save(page);
  await expect(page.getByText('已保存体重 69.5 kg（近 7 日均值 69.83 kg），已同步更新身体参考体重。每日热量目标保持不变。', { exact: true })).toBeVisible();
  await page.getByTestId('me-weight-latest').click();
  await expect(amount).toHaveValue('69.5');
  await close(page);

  await tab(page, '今天').click();
  await expect(page.getByTestId('today-weight-value')).toContainText('69.5 kg');
  await page.getByTestId('today-weight-shortcut').click();
  await expect(amount).toHaveValue('69.5');
  await close(page);
  await tab(page, '趋势').click();
  await expect(page.getByTestId('trends-weight')).toBeVisible();
  await page.getByTestId('trends-add-weight').click();
  await expect(sheet(page).getByText('记录体重', { exact: true })).toBeVisible();
  await close(page);
  const recent = page.getByRole('button', { name: /69\.5\s*kg/ });
  await recent.click();
  await amount.fill('69.4');
  await save(page);
  await expect(page.getByText('已保存体重 69.4 kg（近 7 日均值 69.8 kg），已同步更新身体参考体重。每日热量目标保持不变。', { exact: true })).toBeVisible();

  await tab(page, '我的').click();
  await button(page, '全部记录').click();
  await button(page, '筛选体重').click();
  const record = page.getByTestId(/^weight-record-/).filter({ hasText: '69.4' });
  await expect(record).toBeVisible();
  await record.click();
  await expect(amount).toHaveValue('69.4');
  await close(page);
  const id = (await record.getAttribute('data-testid'))!.slice('weight-record-'.length);
  await page.getByTestId(`weight-delete-${id}`).click();
  await expect(record).toHaveCount(0);
  await expect(page.getByTestId('weight-record-weight-last')).toBeVisible();
  await button(page, '返回').click();
  await expect(page.getByTestId('me-weight-latest')).toContainText('69.8 kg');
  expect(errors).toEqual([]);
});

test('trends switch real metrics and distinguish unknown from missing, in light and dark', async ({ page }, info) => {
  test.setTimeout(120_000);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 844 });
  const data = fixture();
  data.meals.push(meal('partial-meal', '2026-11-24', '未估算加餐'));
  const pendingMeal = data.meals.find((record) => record.id === 'pending-meal')!;
  pendingMeal.analyses = [{ id: 'protein-only', model: 'fixture', createdAt: pendingMeal.createdAt, sourceVersion: 1,
    analysis: { status: 'estimated', foodName: pendingMeal.foodName, calories: null, protein: { min: 92, max: 92 }, carbs: null, fat: null,
      assumptions: [], advice: '请核对热量。' } }];
  const errors = await arrange(page, data);
  await tab(page, '趋势').click();
  const food = page.getByTestId('trends-food');
  const coverage = page.getByTestId('trends-coverage');
  const coverageInsight = page.getByTestId('trends-coverage-insight');
  const coverageDetail = page.getByTestId('trends-coverage-day-detail');
  const training = page.getByTestId('trends-training');
  const sleep = page.getByTestId('trends-sleep');
  const weightCard = page.getByTestId('trends-weight');
  const readout = page.getByTestId('trends-food-mean');
  const goalLine = page.getByTestId('trends-food-chart-target-line');
  await expect(readout).toHaveText(/1,?280\s*kcal/);
  await expect(food.getByText('已完结日均（不含今日）', { exact: true })).toBeVisible();
  await expect(goalLine).toHaveCSS('border-top-style', 'dashed');
  await expect(page.getByTestId('trends-food-over-target-count')).toHaveText('1 天');
  for (const id of ['trends-food-method', 'trends-strength-method', 'trends-cardio-method', 'trends-sleep-method',
    'trends-bedtime-method', 'trends-weight-method', 'trends-action-method', 'trends-coverage-method']) {
    await expect(page.getByTestId(id)).toHaveAttribute('aria-expanded', 'false');
  }
  const foodMethod = page.getByTestId('trends-food-method');
  await foodMethod.click();
  await expect(foodMethod).toHaveAttribute('aria-expanded', 'true');
  await expect(food.getByText(/数值取每日已知营养区间的中点/)).toBeVisible();
  await foodMethod.click();
  await expect(page.getByTestId('trends-food-chart-day-2026-11-30')).toHaveAccessibleName(/超出目标/);
  await expect(page.getByTestId('trends-food-chart-day-2026-11-27')).toHaveAccessibleName(/热量未知/);
  await expect(page.getByTestId('trends-food-chart-unknown-2026-11-27')).toBeVisible();
  await expect(page.getByTestId('trends-food-chart-day-2026-11-25')).toHaveAccessibleName(/未记录$/);
  await expect(page.getByTestId('trends-food-chart-unknown-2026-11-25')).toHaveCount(0);
  await expect(coverageInsight).toBeVisible();
  const weeklyInsight = '饮食缺 4 天，下方热量日均按有热量数值的 1 天算；训练练了 4 天。';
  await expect(coverageInsight).toHaveText(weeklyInsight);
  const mealSummary = page.getByTestId('trends-coverage-meal');
  await expect(mealSummary).toHaveAccessibleName('饮食：3/7 天有记录');
  await expect(mealSummary.getByTestId(/^trends-coverage-cell-/)).toHaveCount(0);
  await expect(page.getByTestId('trends-coverage-weight')).toHaveAccessibleName('体重：2/7 天有记录');
  const matrixDate = page.getByTestId('trends-coverage-date-2026-11-29');
  await expect(matrixDate).toHaveCSS('min-height', '40px');
  await matrixDate.click();
  await expect(matrixDate).toHaveAttribute('aria-pressed', 'true');
  await expect(coverageDetail).toHaveText('2026-11-29：饮食未记录 · 训练 1 次 · 睡眠 7.0 h · 体重 69.8 kg');
  await noOverflow(page, coverage, coverageDetail);
  const matrixCell = page.getByTestId('trends-coverage-cell-weight-2026-11-29');
  await expect(matrixCell).toHaveRole('button');
  await expect(matrixCell).toHaveAccessibleName('2026-11-29 体重：有记录');
  await expect(matrixCell).toHaveCSS('min-height', '40px');
  await matrixCell.click();
  await expect(coverageDetail).toHaveCount(0);
  const overDay = page.getByTestId('trends-food-chart-day-2026-11-30');
  const partialDay = page.getByTestId('trends-food-chart-day-2026-11-24');
  const daily = page.getByTestId('trends-food-chart-readout');
  await uncutLabel(overDay.getByText('2360', { exact: true }), '12px');
  await uncutLabel(overDay.getByText('11-30', { exact: true }), '11px');
  await overDay.click();
  await expect(overDay).toHaveAttribute('aria-pressed', 'true');
  await expect(daily).toHaveText('2026-11-302360 kcal，超出目标');
  await partialDay.click();
  await expect(overDay).toHaveAttribute('aria-pressed', 'false');
  await expect(daily).toHaveText('2026-11-241280 kcal，已知小计，数据不完整');
  await partialDay.click();
  await expect(partialDay).toHaveAttribute('aria-pressed', 'false');
  await expect(daily).toHaveCount(0);
  await capture(page, info, 'trends-energy-light', food, true);
  await page.getByTestId('trends-food-metric-protein').click();
  await expect(readout).toHaveText(/92\.0\s*g/);
  await expect(food.getByText('参考 84–112 g/日', { exact: true })).toBeVisible();
  await expect(goalLine).toHaveCount(0);
  await expect(page.getByTestId('trends-food-samples')).toContainText('有值 3/7 天 · 日均按 2 天计算');
  await expect(coverageInsight).toHaveText(weeklyInsight);
  const volume = page.getByTestId('trends-strength-total');
  await expect(volume).toContainText(/5,?325/);
  await page.getByTestId('trends-strength-metric-count').click();
  await expect(volume).toContainText('4 次');
  await expect(page.getByTestId('trends-cardio-total')).toHaveText('20 分钟');
  await button(page, /^卧推，/).click();
  await expect(page.getByTestId('trends-action-delta')).toContainText('+2.5 kg');
  await page.getByTestId('trends-action-metric-volume').click();
  await expect(page.getByTestId('trends-action-delta')).toContainText('+75.0 kg');
  await expect(page.getByTestId('trends-action-session-bench-last')).toHaveAccessibleName(/1800\.0/);
  await capture(page, info, 'trends-action-light', page.getByTestId('trends-action'), true);

  await expect(sleep.getByText('估算睡眠（每日平均）', { exact: true })).toBeVisible();
  await expect(page.getByTestId('trends-sleep-chart-day-2026-11-25')).toHaveAccessibleName('2026-11-25 估算睡眠（每日平均）：未记录');
  await expect(page.getByTestId('trends-sleep-regularity')).toContainText('平均入睡');
  await expect(page.getByTestId('trends-sleep-variability')).toContainText(/\d+ 分钟/);
  await expect(page.getByTestId('trends-bedtime-chart-point-night-last')).toHaveAccessibleName(/23:40/);
  await expect(page.getByTestId('trends-bedtime-chart-day-2026-11-25')).toHaveAccessibleName(/未记录/);
  await expect(page.getByTestId('trends-weight-latest')).toHaveText('69.8 kg');
  await expect(page.getByTestId('trends-weight-average')).toHaveText('70.0 kg');
  await expect(weightCard.getByText('区间 2 天有测量', { exact: true })).toBeVisible();
  await expect(page.getByTestId('trends-weight-delta')).toHaveCount(0);
  await expect(page.getByTestId('trends-weight-chart-point-weight-last')).toHaveAccessibleName(/69\.8/);
  await expect(page.getByTestId('trends-weight-chart-day-2026-11-25')).toHaveAccessibleName(/未记录/);
  await noOverflow(page, coverage, food, training, sleep, weightCard);
  const longerRange = page.getByTestId('trends-range-30');
  await expect(longerRange).toHaveAccessibleName('近 30 日');
  await longerRange.click();
  await expect(longerRange).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('trends-food-samples')).toContainText('有值 3/30 天 · 日均按 2 天计算');
  await expect(coverageInsight).toBeVisible();
  await expect(coverageInsight).toHaveText('近 30 日饮食已记 3 天、睡眠 3 天、训练 4 天，下方均值只按有记录的日期算。');
  await expect(page.getByTestId('trends-coverage-weight')).toHaveAccessibleName('体重：2/30 天有记录');
  const calendarDate = page.getByTestId('trends-coverage-date-2026-11-25');
  await calendarDate.click();
  await expect(calendarDate).toHaveAttribute('aria-pressed', 'true');
  await expect(coverageDetail).toHaveText('2026-11-25：饮食未记录 · 训练未记录 · 睡眠未记录 · 体重未记录');
  await noOverflow(page, coverage, coverageDetail, food, training, sleep, weightCard);
  await calendarDate.click();
  await expect(coverageDetail).toHaveCount(0);
  await uncutLabel(overDay.getByText('30', { exact: true }), '11px');
  await uncutLabel(page.getByTestId('trends-weight-chart').getByText('30', { exact: true }), '11px');

  await tab(page, '设置').click();
  await page.getByRole('radio', { name: '暗色模式', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await tab(page, '趋势').click();
  await readable(readout);
  await readable(page.getByTestId('trends-sleep-bedtime'));
  await readable(page.getByTestId('trends-weight-latest'));
  await noOverflow(page, coverage, food, training, sleep, weightCard);
  await capture(page, info, 'trends-energy-dark', food, true);
  await capture(page, info, 'trends-sleep-dark', page.getByTestId('trends-bedtime-chart'), true);
  await capture(page, info, 'trends-weight-dark', weightCard, true);

  await tab(page, '今天').click();
  await expect(page.getByTestId('today-target-progress-fill')).toHaveCSS('background-color', 'rgb(240, 138, 90)');
  await readableTargetMarker(page);
  await page.getByTestId('today-kpi-training').click();
  await button(page, /^查看动作：卧推/).click();
  const hero = page.getByTestId('history-training-insight');
  await readable(hero.getByText('60 kg', { exact: true }));
  await noOverflow(page, hero);
  await capture(page, info, 'history-training-dark-pr', hero, true);
  await tab(page, '设置').click();
  await page.getByRole('radio', { name: '浅色模式', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await tab(page, '趋势').click();
  await readable(readout);
  expect(errors).toEqual([]);
});

test('today uses total daily sleep and trends show weekly comparisons with sufficient sample days', async ({ page }) => {
  const data = fixture();
  data.trainings.push({ ...strength('today-strength', testDate, 60, '今日推日'), occurredAt: at(testDate, '11:00'), createdAt: at(testDate, '11:00') });
  data.sleeps.push(night('early-sleep', '2026-11-29', '21:00', testDate, '04:00'),
    night('recent-sleep', testDate, '05:00', testDate, '10:30'));
  data.weights!.push(weight('weight-previous-first', '2026-11-16', 71.5), weight('weight-previous-last', '2026-11-22', 70.5));
  await arrange(page, data);

  await expect(page.getByTestId('today-sleep-value')).toHaveText('12.5 h');
  const advice = page.getByTestId('today-training-advice');
  await expect(advice).toContainText('62.5 kg');
  await expect(advice).not.toContainText('本次睡眠不足 6 小时');
  await tab(page, '趋势').click();
  const weightCard = page.getByTestId('trends-weight');
  await expect(weightCard.getByText('近 7 日均值', { exact: true })).toBeVisible();
  await expect(weightCard.getByText('较前 7 日均值变化', { exact: false })).toContainText('-1.0 kg');
  await expect(page.getByTestId('trends-weight-average')).toHaveText('70.0 kg');
  await expect(weightCard.getByText('近 7 日 2 天 · 前 7 日 2 天', { exact: true })).toBeVisible();
  await expect(page.getByTestId('trends-weight-chart-point-weight-previous-first')).toHaveCount(0);
});

test('strength feedback and saved message reflect the same per-action progression', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = await arrange(page);
  await button(page, '记训练').click();
  const dialog = sheet(page);
  await dialog.getByLabel('训练名称', { exact: true }).fill('进阶推日');
  const feedback = page.getByTestId('training-feedback-toggle');
  await expect(feedback).toHaveAttribute('aria-expanded', 'false');
  await button(dialog, '选择动作1').click();
  await dialog.getByLabel('动作1 名称', { exact: true }).fill('卧推');
  await dialog.getByLabel('动作1 每组次数', { exact: true }).fill('10');
  await dialog.getByLabel('动作1 每组重量', { exact: true }).fill('60');
  await expect(page.getByTestId('training-previous-performance-1')).toContainText('60 kg');
  await button(dialog, '动作1 各组详情').click();
  await dialog.getByLabel('动作1 目标次数下限', { exact: true }).fill('8');
  await dialog.getByLabel('动作1 目标次数上限', { exact: true }).fill('10');
  await dialog.getByLabel('动作1 最小加重', { exact: true }).fill('2.5');
  await feedback.click();
  await button(dialog, '有不适').click();
  await expect(page.getByTestId('training-exercise-advice-1')).toContainText('暂停增加负荷');
  await button(dialog, '无不适').click();
  await button(dialog, '稳定可控').click();
  await button(dialog, '2').click();
  const guidance = page.getByTestId('training-session-progression-summary');
  await expect(guidance).toContainText('下次可尝试 62.5 kg');
  await noOverflow(page, guidance);
  await capture(page, info, 'training-form-light-feedback', guidance, true);
  await save(page);
  await expect(page.getByText(/已保存「进阶推日」.*下次可尝试 62\.5 kg/)).toBeVisible();
  expect(errors).toEqual([]);
});
