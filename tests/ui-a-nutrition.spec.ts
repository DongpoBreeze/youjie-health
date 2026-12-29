import { test, expect, type Page } from '@playwright/test';
import { createBackupArchive } from '../src/backup';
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
  await expect(card.getByText('有营养估算 2 餐', { exact: true })).toBeVisible();
  await expect(card.getByText('信息不足 2 餐', { exact: true })).toBeVisible();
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
    await expect(macro.getByText('已知小计', { exact: true })).toBeVisible();
    await expect(macro.getByText('1 餐未知', { exact: true })).toBeVisible();
  }
  await expect(card).not.toContainText('～');
  await page.screenshot({ path: testInfo.outputPath('mixed-known-and-missing-macros.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  expect(errors).toEqual([]);
});

test('A 今日所有营养未知时不补写为零', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await restoreData(page, { meals: [legacyMeal('营养仍未知的餐食', { calories: null, protein: null, carbs: null, fat: null })] });
  const card = page.getByTestId('today-nutrition');
  await expect(card.getByText('未知', { exact: true })).toBeVisible();
  await expect(card.getByTestId('today-kpi-meal')).toHaveAccessibleName('查看饮食历史，今日暂无热量记录');
  await expect(card.getByText('有营养估算 0 餐', { exact: true })).toBeVisible();
  await expect(card.getByText('信息不足 1 餐', { exact: true })).toBeVisible();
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
  { name: '已知小计', range: { min: 700, max: 900 }, missingCalories: true, status: '已知小计未超', percent: '80%', lower: 0.56, upper: 0.72 },
  { name: '跨过目标', range: { min: 900, max: 1100 }, missingCalories: false, status: '可能超出目标', percent: '100%', lower: 0.72, upper: 0.88 },
  { name: '下界超出', range: { min: 1050, max: 1200 }, missingCalories: false, status: '至少超出 50 kcal', percent: '112.5%', lower: 0.84, upper: 0.96 },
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
    await expect(card.getByTestId('today-target-progress')).toHaveAttribute('aria-valuetext', new RegExp(status));
    const fills = await card.getByTestId('today-target-progress-fill').evaluate((element) => {
      const track = element.parentElement!;
      const trackWidth = track.getBoundingClientRect().width;
      const upperFill = track.firstElementChild!;
      return {
        lower: element.getBoundingClientRect().width / trackWidth,
        upper: upperFill.getBoundingClientRect().width / trackWidth,
        upperOpacity: Number(getComputedStyle(upperFill).opacity),
      };
    });
    expect(fills.lower).toBeCloseTo(lower, 2);
    expect(fills.upper).toBeCloseTo(upper, 2);
    expect(fills.upperOpacity).toBeLessThan(1);
    await expect(card.getByTestId('today-target-marker')).toHaveAttribute('style', /left: 80%/);
    const disclosure = card.getByRole('button', { name: '口径说明' });
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await disclosure.click();
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByTestId('today-target-note')).toHaveText(missingCalories
      ? /未知项不代表零摄入/
      : /热量区间中点对比/);
  });
}

test('A 今日节律可按类型与小时筛选，饮食入口打开历史', async ({ page }) => {
  const now = '2026-11-30T04:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  await restoreData(page, { meals: [legacyMeal('中午记录', {
    calories: { min: 300, max: 500 }, protein: null, carbs: null, fat: null,
  }, now)] });
  const timeline = page.getByTestId('today-timeline');
  const matrix = timeline.getByTestId('rhythm-matrix');
  await expect(matrix.getByRole('button')).toHaveCount(24);
  const noon = matrix.getByTestId('rhythm-hour-12');
  await expect(noon).toHaveAccessibleName(/12:00～13:00：饮食，当前小时/);
  await expect(matrix.getByTestId('rhythm-now')).toHaveText('现在 12:00');
  await expect(timeline.getByTestId('today-count')).toHaveText('1');
  await noon.click();
  await expect(timeline.getByText(/12:00 – 13:00 · 1 条记录/)).toBeVisible();
  await timeline.getByRole('radio', { name: '筛选 睡眠' }).click();
  await expect(timeline.getByRole('radio', { name: '筛选 睡眠' })).toBeChecked();
  await expect(noon).toHaveAccessibleName(/未记录/);
  await expect(timeline.getByText('中午记录', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: /查看饮食历史.*400 kcal/ }).click();
  await expect(page.getByTestId('history-meal-hero')).toBeVisible();
});

test('A 体重卡显示历史体重，记录今日体重时显示减弱动效的成功提示', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const now = '2026-11-30T04:00:00.000Z';
  const previous = '2026-11-29T04:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  await restoreData(page, {
    profile: { weightKg: 68.4 },
    weights: [{ type: 'weight', id: 'previous-weight', occurredAt: previous, createdAt: previous, timezone: 'Asia/Shanghai', weightKg: 68.4, note: '' }],
  });
  const weight = page.getByTestId('today-weight-shortcut');
  await expect(weight.getByTestId('today-weight-value')).toHaveText('68.4 kg');
  await expect(weight).toHaveAccessibleName('记一次体重，最近体重 68.4 kg，2026-11-29');
  await expect(weight.getByText('2026-11-29', { exact: true })).toBeVisible();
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
