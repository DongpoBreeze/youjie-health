import { test, expect, type Page } from '@playwright/test';
import { createBackupArchive } from '../src/backup';
import { calculateMealNutrition } from '../src/nutrition';
import { emptyData, type AppData, type MealAnalysis, type MealRecord } from '../src/types';

function legacyMeal(id: string, nutrition: Pick<MealAnalysis, 'calories' | 'protein' | 'carbs' | 'fat'>, now = new Date().toISOString()): MealRecord {
  return {
    id, type: 'meal', createdAt: now, occurredAt: now, timezone: 'Asia/Shanghai',
    mealType: '午餐', foodName: id, portion: '', note: '', source: 'manual',
    revision: 1, estimateStatus: 'unknown',
    analyses: [{
      id: id + '-analysis', model: 'legacy/offline-fixture', createdAt: now, sourceVersion: 1,
      analysis: {
        status: nutrition.calories ? 'estimated' : 'unknown', foodName: id,
        ...nutrition, assumptions: [], advice: '保留旧分析中各项已知与未知数据。',
      },
    }],
  };
}

async function restoreData(page: Page, data: Partial<AppData>) {
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || ['blob:', 'data:'].includes(url.protocol) ? route.continue() : route.abort();
  });
  await page.goto('/');
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const bytes = await createBackupArchive({ ...emptyData(), ...data }, []);
  const restored = page.waitForEvent('dialog', { predicate: (dialog) => dialog.message().includes('恢复完成') });
  const picker = page.waitForEvent('filechooser');
  await page.getByText('恢复备份', { exact: true }).click();
  await (await picker).setFiles({ name: 'health-backup.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await restored;
  await page.getByRole('tab', { name: '今天', exact: true }).click();
}

test('A 今日营养显示区间中点并为部分数据标注已知小计与未知餐数', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await restoreData(page, { meals: [
    legacyMeal('有蛋白质与碳水的餐食', {
      calories: { min: 100, max: 120 }, protein: { min: 10, max: 12 },
      carbs: { min: 20, max: 24 }, fat: null,
    }),
    legacyMeal('有脂肪但其余宏量未知的餐食', {
      calories: { min: 200, max: 220 }, protein: null, carbs: null, fat: { min: 5, max: 7 },
    }),
  ] });
  const card = page.getByTestId('today-nutrition');
  await expect(card.getByText('320', { exact: true })).toBeVisible();
  await expect(card.getByTestId('today-kpi-meal')).toHaveAccessibleName(/查看饮食历史.*320 kcal/);
  await expect(page.getByText('记饮食', { exact: true })).toHaveCount(1);
  const pending = page.getByTestId('today-incomplete-meals');
  await expect(pending.getByRole('button', { name: '补录有蛋白质与碳水的餐食食用量' })).toBeVisible();
  await expect(pending.getByRole('button', { name: '补录有脂肪但其余宏量未知的餐食食用量' })).toBeVisible();
  await expect(card.getByText(/有营养估算|信息不足/)).toHaveCount(0);
  await expect(card.getByTestId('today-macro-energy')).toHaveCount(0);
  for (const [nutrient, value] of [['protein', '11.0'], ['carbs', '22.0'], ['fat', '6.0']]) {
    const macro = page.getByTestId('today-nutrient-' + nutrient);
    const number = macro.getByText(value, { exact: true });
    const unit = macro.getByText('g', { exact: true });
    await expect(number).toBeVisible();
    await expect(unit).toBeVisible();
    const numberBox = await number.boundingBox();
    const unitBox = await unit.boundingBox();
    expect(numberBox).not.toBeNull();
    expect(unitBox).not.toBeNull();
    expect(unitBox!.x).toBeGreaterThanOrEqual(numberBox!.x + numberBox!.width);
    expect(unitBox!.y).toBeLessThan(numberBox!.y + numberBox!.height);
    expect(unitBox!.y + unitBox!.height).toBeGreaterThan(numberBox!.y);
    await expect(macro).not.toContainText('%');
    await expect(macro.getByTestId(`today-nutrient-${nutrient}-coverage`)).toHaveText('已知小计 · 1 餐未知');
  }
  await expect(card).not.toContainText('～');
  await page.screenshot({ path: testInfo.outputPath('mixed-known-and-missing-macros.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(errors).toEqual([]);
});

test('A 所有餐次营养完整时显示准确的供能比例', async ({ page }) => {
  const now = '2026-11-30T04:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  await restoreData(page, {
    profile: { goal: 'health', ageYears: 32, heightCm: 175, weightKg: 70, calorieTarget: 12345 },
    meals: [
      legacyMeal('完整午餐', {
        calories: { min: 159, max: 177 }, protein: { min: 7, max: 9 },
        carbs: { min: 13, max: 15 }, fat: { min: 8, max: 10 },
      }, now),
      legacyMeal('完整晚餐', {
        calories: { min: 182, max: 200 }, protein: { min: 11, max: 13 },
        carbs: { min: 18, max: 22 }, fat: { min: 6, max: 8 },
      }, now),
    ],
  });
  const card = page.getByTestId('today-nutrition');
  const energy = card.getByTestId('today-macro-energy');
  await expect(energy).toBeVisible();
  await expect(energy).toHaveCSS('height', '8px');
  for (const [nutrient, share] of [['protein', 22], ['carbs', 38], ['fat', 40]]) {
    const macro = card.getByTestId('today-nutrient-' + nutrient);
    await expect(macro.getByText(`供能 ${share}%`, { exact: true })).toBeVisible();
    await expect(macro.getByText('已有估算', { exact: true })).toHaveCount(0);
    await expect(macro.getByTestId(`today-nutrient-${nutrient}-coverage`)).toHaveCount(0);
  }
  await expect(card.getByTestId('today-suggested-notice')).toHaveCount(0);

  if (page.viewportSize()?.width === 390) {
    await page.setViewportSize({ width: 360, height: 844 });
    const reference = card.getByTestId('today-nutrient-protein').getByText('参考 84–112 g', { exact: true });
    await expect(reference).toBeInViewport({ ratio: 1 });
    expect(await reference.textContent()).toBe('参考 84–112\u00A0g');
    const { scrollWidth, clientWidth } = await reference.evaluate((element) => ({
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

    const gauge = card.getByRole('progressbar');
    const caption = gauge.getByText('目标 12345 kcal', { exact: true });
    await caption.evaluate((element) => {
      const { fontSize, lineHeight } = getComputedStyle(element);
      element.style.fontSize = `${parseFloat(fontSize) * 1.35}px`;
      element.style.lineHeight = `${parseFloat(lineHeight) * 1.35}px`;
    });
    await expect(caption).toBeInViewport({ ratio: 1 });
    const captionBox = (await caption.boundingBox())!;
    const arcEnd = (await gauge.getByTestId('today-target-arc-tick-60').boundingBox())!;
    const status = (await gauge.getByTestId('today-target-percent').boundingBox())!;
    expect(captionBox.y).toBeGreaterThan(arcEnd.y + arcEnd.height);
    const overlapsHorizontally = captionBox.x < status.x + status.width && status.x < captionBox.x + captionBox.width;
    const overlapsVertically = captionBox.y < status.y + status.height && status.y < captionBox.y + captionBox.height;
    expect(overlapsHorizontally && overlapsVertically).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  }
});

test('A 今日所有营养未知时不补写为零', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await restoreData(page, { meals: [legacyMeal('营养仍未知的餐食', { calories: null, protein: null, carbs: null, fat: null })] });
  const card = page.getByTestId('today-nutrition');
  await expect(card.getByText('未知', { exact: true })).toBeVisible();
  await expect(card.getByTestId('today-kpi-meal')).toHaveAccessibleName('查看饮食历史，今日暂无热量记录');
  await expect(page.getByTestId('today-incomplete-meals')
    .getByRole('button', { name: '补录营养仍未知的餐食食用量' })).toBeVisible();
  await expect(card.getByText(/有营养估算|信息不足/)).toHaveCount(0);
  await expect(card.getByTestId('today-macro-energy')).toHaveCount(0);
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '未设置热量目标');
  await expect(card.getByTestId('today-target-marker')).toHaveCount(0);
  await expect(card.getByTestId('today-target-percent')).toHaveText('可在「我的」中设置');
  for (const nutrient of ['protein', 'carbs', 'fat']) {
    const macro = page.getByTestId('today-nutrient-' + nutrient);
    await expect(macro.getByText('—', { exact: true })).toBeVisible();
    await expect(macro.getByText('1 餐未知', { exact: true })).toBeVisible();
    await expect(macro.getByText('g', { exact: true })).toHaveCount(0);
    await expect(macro.getByText(/^0(?:\.0)?$/)).toHaveCount(0);
  }
  await page.screenshot({ path: testInfo.outputPath('all-nutrients-unknown.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(errors).toEqual([]);
});

for (const { name, range, missingCalories, status, percent, lower, upper } of [
  { name: '已知小计', range: { min: 700, max: 900 }, missingCalories: true, status: '已知小计未超', percent: '80%', lower: 34, upper: 43 },
  { name: '跨过目标', range: { min: 900, max: 1100 }, missingCalories: false, status: '可能超出目标', percent: '100%', lower: 43, upper: 53 },
  { name: '下界处于 5% 容差内', range: { min: 1050, max: 1200 }, missingCalories: false, status: '略高 50 kcal（5% 容差内）', percent: '112.5%', lower: 50, upper: 58 },
  { name: '下界超出 5% 容差', range: { min: 1060, max: 1200 }, missingCalories: false, status: '至少超出 60 kcal', percent: '113%', lower: 51, upper: 58 },
]) {
  test(`A 热量区间与目标比较显示${name}`, async ({ page }) => {
    const now = '2026-11-30T04:00:00.000Z';
    await page.clock.setFixedTime(new Date(now));
    const meals = [legacyMeal('有热量区间的餐食', {
      calories: range, protein: null, carbs: null, fat: null,
    }, now)];
    if (missingCalories) {
      meals.push(legacyMeal('尚未估算的餐食', { calories: null, protein: null, carbs: null, fat: null }, now));
    }
    await restoreData(page, { profile: { calorieTarget: 1000 }, meals });

    const card = page.getByTestId('today-nutrition');
    await expect(card.getByTestId('today-target-delta')).toHaveText(status);
    await expect(card.getByTestId('today-target-percent')).toHaveText(percent);
    const gauge = card.getByRole('progressbar');
    await expect(gauge).toHaveAccessibleName(missingCalories ? '已知热量小计中点占目标' : '热量估算中点占目标');
    await expect(gauge).toHaveAttribute('aria-valuemin', '0');
    await expect(gauge).toHaveAttribute('aria-valuemax', '125');
    expect(Number(await gauge.getAttribute('aria-valuenow'))).toBeCloseTo(parseFloat(percent), 6);
    await expect(gauge).toHaveAttribute('aria-valuetext', `${range.min}～${range.max} kcal，目标 1000 kcal，占目标 ${percent}，${status}`);
    const ticks = gauge.getByTestId(/^today-target-arc-tick-\d+$/);
    await expect(ticks).toHaveCount(61);
    await expect(gauge.locator('[data-arc-state="lower"]')).toHaveCount(lower);
    await expect(gauge.locator('[data-arc-state="upper"]')).toHaveCount(upper - lower);
    await expect(gauge.locator('[data-arc-state="empty"]')).toHaveCount(61 - upper);
    const styles = await ticks.evaluateAll((elements) => elements.map((element) => {
      const { opacity, height } = getComputedStyle(element);
      return { state: element.getAttribute('data-arc-state'), opacity: Number(opacity), height: parseFloat(height) };
    }));
    expect(styles.map(({ state }) => state)).toEqual(Array.from({ length: 61 }, (_, index) =>
      index < lower ? 'lower' : index < upper ? 'upper' : 'empty',
    ));
    expect(styles.slice(0, lower).every(({ opacity }) => opacity === 1)).toBe(true);
    expect(styles.slice(lower, upper).every(({ opacity, height }) => opacity < 1 && height < styles[0].height)).toBe(true);
    const marker = gauge.getByTestId('today-target-marker');
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute('data-arc-index', '48');
    const markerLabel = gauge.getByText('目标 1000 kcal', { exact: true });
    await expect(markerLabel).toBeVisible();
    await expect(card.getByTestId('today-macro-energy')).toHaveCount(0);
    if (page.viewportSize()?.width === 390) {
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(gauge).toBeInViewport({ ratio: 1 });
        await expect(marker).toBeInViewport({ ratio: 1 });
        await expect(markerLabel).toBeInViewport({ ratio: 1 });
        const labelBox = (await markerLabel.boundingBox())!;
        const markerBox = (await marker.boundingBox())!;
        expect(labelBox.y).toBeGreaterThan(markerBox.y + markerBox.height);
        await expect(page.getByRole('button', { name: '记饮食', exact: true })).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
    await expect(card.getByRole('button', { name: '口径说明' })).toHaveCount(0);
    await expect(card.getByTestId('today-target-note')).toHaveCount(0);
    await expect(gauge.getByText(missingCalories ? 'kcal · 已知小计' : 'kcal · 估算', { exact: true })).toBeVisible();
  });
}

test('A 今日节律可按类型与小时筛选，饮食入口打开历史', async ({ page }) => {
  const now = '2026-11-30T04:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  await restoreData(page, { meals: [legacyMeal('中午记录', {
    calories: { min: 300, max: 500 }, protein: null, carbs: null, fat: null,
  }, now)] });
  const timeline = page.getByTestId('today-timeline');
  const rhythmToggle = timeline.getByTestId('today-rhythm-toggle');
  await expect(rhythmToggle).toHaveAttribute('aria-expanded', 'false');
  await rhythmToggle.click();
  await expect(rhythmToggle).toHaveAttribute('aria-expanded', 'true');
  const matrix = timeline.getByTestId('rhythm-matrix');
  await expect(matrix.getByRole('button')).toHaveCount(24);
  const noon = matrix.getByTestId('rhythm-hour-12');
  await expect(noon).toHaveAccessibleName(/12:00～13:00：饮食，当前小时/);
  await expect(matrix.getByTestId('rhythm-now')).toHaveText('现在 12:00');
  await expect(page.getByTestId('today-count')).toHaveText('1');
  await expect(page.getByText('今天已记 1 条记录', { exact: true })).toHaveCount(1);
  await expect(timeline.getByTestId('today-count')).toHaveCount(0);
  await noon.click();
  await expect(timeline.getByText(/12:00 – 13:00 · 1 条记录/)).toBeVisible();
  await timeline.getByRole('radio', { name: '筛选 睡眠' }).click();
  await expect(timeline.getByRole('radio', { name: '筛选 睡眠' })).toBeChecked();
  await expect(noon).toHaveAccessibleName(/未记录/);
  await expect(timeline.getByText('中午记录', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: /查看饮食历史.*400 kcal/ }).click();
  await expect(page.getByTestId('history-meal-hero')).toBeVisible();
  await expect(page.getByRole('button', { name: '记饮食', exact: true })).toHaveCount(0);
});

test('A 建议克数待核对，可从首页抵达，并在日均和摘要中保留估算口径', async ({ page }) => {
  const now = '2026-11-30T04:00:00.000Z';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(now));
  const meal = legacyMeal('suggested-chicken-rice', { calories: null, protein: null, carbs: null, fat: null }, now);
  meal.foodName = '建议量鸡肉饭';
  const version = meal.analyses![0];
  version.analysis = calculateMealNutrition({
    ...version.analysis,
    foodName: meal.foodName,
    components: [{
      label: meal.foodName, foodId: null, grams: null, uncertainty: [],
      userQuantity: { amount: 500, unit: 'g', origin: 'estimated' },
      userNutritionPer100g: { calories: { min: 440, max: 440 }, protein: { min: 21, max: 21 }, carbs: { min: 50, max: 50 }, fat: { min: 17.2, max: 17.2 } },
    }],
  }, 'reference-quantity-v1');
  await restoreData(page, { profile: { goal: 'health', ageYears: 32, heightCm: 175, weightKg: 70, calorieTarget: 2000 }, meals: [meal] });
  const card = page.getByTestId('today-nutrition');
  const notice = card.getByTestId('today-suggested-notice');
  await expect(notice).toHaveAccessibleName('核对建议量鸡肉饭的食用量');
  await expect(notice.getByText('按常规份量预填 · 去核对克数', { exact: true })).toBeVisible();
  await expect(card.getByTestId('today-target-delta')).toContainText('核对克数后判定达标');
  await expect(card.getByTestId('today-nutrient-protein')).toContainText('参考 84–112 g');
  await expect(card.getByText('参考 84–112 g', { exact: true })).toHaveAccessibleName(/肾功能异常请遵医嘱/);
  await expect(page.getByTestId('today-incomplete-meals')).toHaveCount(0);
  await expect(page.getByTestId('today-projection-review-action')).toHaveCount(0);
  await page.getByRole('button', { name: '查看完整摘要' }).click();
  await expect(page.getByText('今日关注', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('today-focus-message')).toContainText('按常规份量预填');
  await expect(page.getByText('记饮食', { exact: true })).toHaveCount(1);

  await page.getByTestId('today-kpi-meal').click();
  const history = page.getByTestId('history-meal-hero');
  await expect(history.getByText('日均已记录热量', { exact: true })).toBeVisible();
  await expect(history.getByText('含按常规份量预填 · 待核对克数')).toBeVisible();
  await expect(page.getByTestId(`history-meal-card-${meal.id}`)).toContainText('按常规份量 · 待核对');
  await page.getByTestId('history-back').click();
  await page.getByRole('tab', { name: '趋势', exact: true }).click();
  await expect(page.getByTestId('trends-food-chart-day-2026-11-30')).toHaveAccessibleName(/待核对克数/);
  await expect(page.getByTestId('trends-food-mean')).toHaveText('2200 kcal');
  await expect(page.getByTestId('trends-food-over-target-count')).toHaveText('0 天');
  await page.getByTestId('trends-food-metric').getByText('蛋白质', { exact: true }).click();
  const method = page.getByTestId('trends-food-method');
  await method.click();
  await expect(method).toHaveAttribute('aria-expanded', 'true');
  const reference = page.getByTestId('trends-protein-reference-note');
  await reference.scrollIntoViewIfNeeded();
  await expect(reference).toBeInViewport();
  await expect(reference).toHaveText('一般成人参考（肾功能异常请遵医嘱）');

  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await notice.click();
  await expect(page.getByTestId('ai-meal-review')).toBeVisible();
});

test('A 体重卡显示历史体重，记录今日体重时显示减弱动效的成功提示', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const now = '2026-11-30T04:00:00.000Z';
  const previous = '2026-11-29T04:00:00.000Z';
  const earlier = '2026-11-27T04:00:00.000Z';
  const sameDayEarlier = '2026-11-29T02:00:00.000Z';
  const outside = '2026-11-23T04:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  await restoreData(page, {
    profile: { weightKg: 68.4 },
    weights: [
      { type: 'weight', id: 'previous-weight', occurredAt: previous, createdAt: previous, timezone: 'Asia/Shanghai', weightKg: 68.4, note: '' },
      { type: 'weight', id: 'earlier-weight', occurredAt: earlier, createdAt: earlier, timezone: 'Asia/Shanghai', weightKg: 68.5, note: '' },
      { type: 'weight', id: 'same-day-weight', occurredAt: sameDayEarlier, createdAt: sameDayEarlier, timezone: 'Asia/Shanghai', weightKg: 70, note: '' },
      { type: 'weight', id: 'outside-weight', occurredAt: outside, createdAt: outside, timezone: 'Asia/Shanghai', weightKg: 71, note: '' },
    ],
  });
  const weight = page.getByTestId('today-weight-shortcut');
  await expect(weight.getByTestId('today-weight-value')).toHaveText('68.4 kg');
  await expect(weight).toHaveAccessibleName('记一次体重，最近体重 68.4 kg，2026-11-29');
  await expect(weight.getByText('2026-11-29', { exact: true })).toBeVisible();
  const sparkline = weight.getByTestId('today-weight-sparkline');
  await expect(sparkline).toContainText('近 7 日实测点');
  await expect(sparkline.getByTestId(/^today-weight-point-/)).toHaveCount(2);
  const earlierPoint = (await sparkline.getByTestId('today-weight-point-2026-11-27').boundingBox())!;
  const previousPoint = (await sparkline.getByTestId('today-weight-point-2026-11-29').boundingBox())!;
  expect(earlierPoint.x).toBeLessThan(previousPoint.x);
  expect(previousPoint.y - earlierPoint.y).toBeCloseTo(3.25, 1);
  await weight.click();
  const form = page.getByRole('dialog');
  await expect(form.getByText('记录体重', { exact: true })).toBeVisible();
  await form.getByLabel('体重（kg）', { exact: true }).fill('68.1');
  await form.getByRole('button', { name: '保存', exact: true }).click();

  const toast = page.getByTestId('app-toast');
  await expect(toast).toContainText('已保存体重 68.1 kg');
  await expect(toast).toHaveCSS('opacity', '1');
  await expect(toast).toHaveCSS('transform', 'none');
  await toast.getByTestId('app-toast-dismiss').click();
  await expect(toast).toHaveCount(0);
  await expect(weight.getByTestId('today-weight-value')).toHaveText('68.1 kg');
  await expect(sparkline.getByTestId('today-weight-point-2026-11-30')).toBeVisible();
  await weight.click();
  await expect(form.getByText('编辑体重', { exact: true })).toBeVisible();
});

test('restoring a weight-only day immediately rebuilds the local summary', async ({ page }) => {
  const now = '2026-11-30T04:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  await restoreData(page, {
    profile: { weightKg: 68.4 },
    weights: [{ type: 'weight', id: 'imported-weight', occurredAt: now, createdAt: now, timezone: 'Asia/Shanghai', weightKg: 68.4, note: '' }],
  });
  await expect(page.getByTestId('today-focus-message')).toHaveText('今天暂无饮食、训练或睡眠记录，可从一餐、一次训练或一段睡眠开始。');
  await expect(page.getByText('等待今日记录', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '查看完整摘要' }).click();
  await expect(page.getByText('体重：68.4 kg', { exact: true })).toBeVisible();
});
