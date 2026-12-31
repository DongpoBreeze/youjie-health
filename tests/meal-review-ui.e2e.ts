import { expect, test, type Locator, type Page } from '@playwright/test';
import { nutritionInput } from './helpers/meal-nutrition';
import { ensureDishReferenceExpanded } from './helpers/meal-review-expand';
import { readFile } from 'node:fs/promises';
import { createBackupArchive, parseBackupArchive } from '../src/backup';
import { calculateMealNutrition } from '../src/nutrition';
import { emptyData, type MealRecord } from '../src/types';
import { pointRanges, portionDish, reopenPortionMeal, reopenPortionReview, restorePortionMeals, setPortionProfile } from './helpers/meal-estimated-portion';
import {
  configureMockAi, fulfillProviderJson, fulfillProviderResponse, installMockAiProvider,
  MOCK_AI_MODEL,
} from './helpers/mock-ai-provider';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a90sAAAAASUVORK5CYII=', 'base64');
const originalRanges = {
  calories: { min: 130, max: 150 }, protein: { min: 2, max: 3 },
  carbs: { min: 28, max: 33 }, fat: { min: 0.3, max: 1 },
};
const original = {
  components: [{ label: '熟米饭', cookingMethod: '蒸煮', confidence: 0.96, role: 'staple',
    nutritionEstimate: { method: 'typical_recipe', per100g: originalRanges,
      recipeBasis: '按蒸熟米饭的常见含水量估算。', assumptions: ['未额外加油。'], confidence: 0.9 },
    uncertainty: [] }],
  uncertainty: [],
};
type Ranges = typeof originalRanges;

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => { void dialog.accept(); });
});

function captureErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function openMeal(page: Page) {
  await page.goto('/');
  await configureMockAi(page);
  await page.getByText('记饮食', { exact: true }).click();
}

async function uploadPhoto(page: Page) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('选择照片', { exact: true }).click();
  await (await chooser).setFiles({ name: 'review.png', mimeType: 'image/png', buffer: png });
  await page.getByTestId('meal-analyze-now').click();
  await expect(page.getByTestId('ai-meal-review')).toBeVisible();
  await expect(page.getByText('照片识别完成，请核对。', { exact: true })).toBeVisible();
}

async function setRanges(page: Page, dish: number, ranges: Ranges) {
  await ensureDishReferenceExpanded(page, dish);
  const fields = [['calories', '热量'], ['protein', '蛋白质'], ['carbs', '碳水'], ['fat', '脂肪']] as const;
  for (const [key, label] of fields) {
    await page.getByLabel(`菜品 ${dish} 每100g${label}下限`, { exact: true }).fill(String(ranges[key].min));
    await page.getByLabel(`菜品 ${dish} 每100g${label}上限`, { exact: true }).fill(String(ranges[key].max));
  }
}

async function expectRangesEmpty(page: Page, dish = 1) {
  await ensureDishReferenceExpanded(page, dish);
  for (const nutrient of ['热量', '蛋白质', '碳水', '脂肪']) {
    for (const bound of ['下限', '上限'])
      await expect(page.getByLabel(`菜品 ${dish} 每100g${nutrient}${bound}`, { exact: true })).toHaveValue('');
  }
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const review = page.getByTestId('ai-meal-review');
  if (await review.count()) {
    expect(await review.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const viewport = page.viewportSize()!;
    for (const control of ['AI 复核', '确认填入']) {
      const bounds = await page.getByRole('button', { name: control, exact: true }).boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
    }
  }
}

async function expectBefore(first: Locator, second: Locator) {
  const firstTop = await first.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
  const secondTop = await second.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
  expect(firstTop).toBeLessThan(secondTop);
}

async function confirmReview(page: Page, options: { editNutrition?: boolean } = {}) {
  await page.getByRole('button', { name: '确认填入', exact: true }).click();
  await expect(page.getByTestId('ai-meal-review')).toHaveCount(0);
  await expect(page.getByTestId('meal-edit-portions')).toBeVisible();
  await expect(page.getByTestId('meal-confirmation-summary')).toHaveCount(0);
  if (options.editNutrition !== false) {
    const edit = page.getByRole('button', { name: '修改营养值', exact: true });
    if (await edit.count()) await edit.click();
  }
}

async function saveAndExport(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const downloadEvent = page.waitForEvent('download');
  await page.getByText('导出完整备份', { exact: true }).click();
  const download = await downloadEvent;
  return parseBackupArchive(new Uint8Array(await readFile((await download.path())!)));
}

test('完整响应进入独立确认页，确认后只回填可编辑营养值并移除重复展示和旧份量字段', async ({ page }, info) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await page.getByLabel('食物名称', { exact: true }).fill('原始午餐');
  await expect(page.getByLabel('份量或参考物（可选）', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('剩余量（可选）', { exact: true })).toHaveCount(0);
  await page.getByLabel('备注（可选）', { exact: true }).fill('需要保留的备注');
  await uploadPhoto(page);
  const review = page.getByTestId('ai-meal-review');
  await expect(review.getByRole('heading', { name: '核对识别结果', exact: true })).toBeVisible();
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('菜品 1 名称', { exact: true })).toHaveValue('熟米饭');
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('200');
  await expect(review.getByTestId('review-nutrition-preview')).toContainText('热量 约 260～300 kcal');
  await expectNoOverflow(page);
  await page.getByLabel('菜品 1 名称', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('ai-review-before-confirmation.png'), fullPage: true });
  await page.getByRole('button', { name: '返回饮食', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('原始午餐');
  await expect(page.getByLabel('备注（可选）', { exact: true })).toHaveValue('需要保留的备注');
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('');
  await expect(page.getByText('菜品与营养', { exact: true })).toHaveCount(0);
  await expect(page.getByText('照片识别完成，请核对。', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '查看识别结果', exact: true }).click();
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('200');
  await confirmReview(page, { editNutrition: false });
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('熟米饭');
  await expect(page.getByLabel('备注（可选）', { exact: true })).toHaveValue('需要保留的备注');
  await expect(page.getByTestId('meal-nutrition-summary')).toBeVisible();
  await expect(page.getByTestId('meal-nutrition-calories')).toContainText('约 280 kcal');
  await expect(page.getByTestId('meal-nutrition-calories')).toContainText('估算范围 260～300 kcal');
  await expect(page.getByLabel('热量 kcal', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '修改营养值', exact: true }).click();
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('260～300');
  for (const field of ['热量 kcal', '蛋白质 g', '碳水 g', '脂肪 g'])
    await expect((await nutritionInput(page, field))).toBeEditable();
  await expect(page.getByTestId('confirmed-meal-table')).toHaveCount(0);
  await expect(page.getByText('菜品与营养', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('实际食用量（g）', { exact: true })).toHaveCount(0);
  await expect(page.getByText('营养值（可选）', { exact: true })).toBeVisible();
  await expect(page.getByText('手动营养值（可选）', { exact: true })).toHaveCount(0);
  await expectBefore(page.getByText('餐次', { exact: true }), page.getByLabel('食物名称', { exact: true }));
  await expectBefore(page.getByText('营养值（可选）', { exact: true }), page.getByLabel('备注（可选）', { exact: true }));
  await expectNoOverflow(page);
  await page.getByText('营养值（可选）', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('confirmed-form-nutrition-before-note.png'), fullPage: true });
  const archive = await saveAndExport(page);
  const meal = archive.data.meals[0];
  expect(meal.estimate).toBeUndefined();
  expect(meal.analyses!.at(-1)!.analysis.calories).toEqual({ min: 260, max: 300 });
  expect(provider.responses()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('核对页标明熟重与用油依据，窄屏底栏保留完整单位，热量提醒仍可保存', async ({ page }, info) => {
  const ranges: Ranges = {
    calories: { min: 539, max: 606 }, protein: { min: 57.1, max: 62.2 },
    carbs: { min: 30, max: 42 }, fat: { min: 10, max: 12 },
  };
  const dish = original.components[0];
  await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, {
    components: [{ ...dish, label: '鸡肉炒饭', cookingMethod: '炒', nutritionEstimate: {
      ...dish.nutritionEstimate, per100g: ranges, recipeBasis: '按鸡肉炒饭的常见配方估算。', assumptions: ['每 100 g 成品估计吸收 8 g 烹调油。'],
    } }], uncertainty: [],
  }) });
  await openMeal(page);
  await uploadPhoto(page);
  const review = page.getByTestId('ai-meal-review');
  await review.getByLabel('菜品 1 食用量', { exact: true }).fill('100');
  await expect(review.getByTestId('review-dish-1-quantity-control')).toContainText('可食用熟重');
  await ensureDishReferenceExpanded(page, 1);
  await expect(review.getByText(/每 100 g 营养按可食用熟重估算/)).toBeVisible();
  await expect(review.getByText('配方依据：按鸡肉炒饭的常见配方估算。')).toBeVisible();
  await expect(review.getByText('营养假设：每 100 g 成品估计吸收 8 g 烹调油。')).toBeVisible();

  const total = review.getByTestId('review-nutrition-preview');
  const viewport = page.viewportSize()!;
  for (const width of info.project.name === 'mobile' ? [390, 360] : [viewport.width]) {
    await page.setViewportSize({ ...viewport, width });
    await expect(total).toContainText('热量 约 539～606 kcal');
    expect(await total.textContent()).toContain('539～606\u00a0kcal');
    const metrics = [];
    for (const amount of ['57.1～62.2', '30.0～42.0', '10.0～12.0']) {
      const value = total.getByText(`约 ${amount} g`, { exact: true });
      expect(await value.textContent()).toBe(`约 ${amount}\u00a0g`);
      metrics.push(await value.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const boxes = Array.from(range.getClientRects());
        const column = element.parentElement!.getBoundingClientRect();
        return { lines: new Set(boxes.map((box) => box.top)).size, top: boxes[0]?.top,
          width: column.width, fits: boxes.every((box) => box.right <= column.right + 1) };
      }));
    }
    for (const metric of metrics) {
      expect(metric.lines, `${width}px`).toBe(1);
      expect(metric.fits, `${width}px`).toBe(true);
      expect(metric.top).toBe(metrics[0].top);
      expect(Math.abs(metric.width - metrics[0].width)).toBeLessThan(1);
    }
    await expectNoOverflow(page);
  }

  const quantity = review.getByLabel('菜品 1 食用量', { exact: true });
  await quantity.fill('2000');
  const largeMacro = total.getByText('约 1142～1244 g', { exact: true });
  await expect(largeMacro).toBeVisible();
  expect(await largeMacro.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(Array.from(range.getClientRects(), (box) => box.top)).size;
  })).toBe(1);
  await quantity.fill('100');

  const hint = review.getByTestId('review-dish-1-macro-hint');
  await expect(hint).toHaveCount(0);
  await setRanges(page, 1, { ...ranges, calories: { min: 130, max: 150 } });
  await expect(hint).toContainText('三大营养素折算热量明显高于标称热量');
  const save = review.getByRole('button', { name: '确认并保存', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('today-timeline')).toContainText('鸡肉炒饭');
});

test('逐键填写 0.5 时营养参考保持折叠，改名并填齐有效参考后可收起', async ({ page }) => {
  await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await uploadPhoto(page);
  const toggle = page.getByTestId('review-dish-1-toggle-reference');
  const preview = page.getByTestId('review-dish-1-preview');
  const quantity = page.getByLabel('菜品 1 食用量', { exact: true });
  const reference = page.getByLabel('菜品 1 每100g热量下限', { exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await quantity.clear();
  for (const [key, value] of [['0', '0'], ['.', '0.'], ['5', '0.5']]) {
    await quantity.pressSequentially(key);
    await expect(quantity).toHaveValue(value);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(reference).toHaveCount(0);
    if (value !== '0.5') {
      await expect(preview).toContainText('实际食用数量请填写');
      await expect(page.getByTestId('review-nutrition-preview')).not.toContainText('实际食用数量请填写');
    }
  }
  await expect(preview).not.toContainText('实际食用数量请填写');

  await page.getByLabel('菜品 1 名称', { exact: true }).fill('红米饭');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeDisabled();
  await expect(reference).toHaveValue('');
  await setRanges(page, 1, originalRanges);
  await reference.fill('901');
  await expect(toggle).toBeDisabled();
  await reference.fill(String(originalRanges.calories.min));
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(reference).toHaveCount(0);
});

test('修正菜名和做法清空旧营养，AI复核发送修正并用新范围保留食用量', async ({ page }, info) => {
  const errors = captureErrors(page);
  const reviewedRanges: Ranges = {
    calories: { min: 200, max: 240 }, protein: { min: 6, max: 9 },
    carbs: { min: 25, max: 30 }, fat: { min: 8, max: 12 },
  };
  const reviewed = { components: [{ ...original.components[0], label: '少油蛋炒饭', cookingMethod: '少油炒',
    nutritionEstimate: { ...original.components[0].nutritionEstimate, per100g: reviewedRanges } }], uncertainty: [] };
  let calls = 0;
  const provider = await installMockAiProvider(page, {
    onResponse: async (route) => fulfillProviderResponse(route, ++calls === 1 ? original : reviewed),
  });
  await openMeal(page);
  await uploadPhoto(page);
  const toggle = page.getByTestId('review-dish-1-toggle-reference');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByLabel('菜品 1 名称', { exact: true }).fill('少油蛋炒饭');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toHaveAccessibleName('收起菜品 1 每 100 g 营养参考');
  await page.getByLabel('菜品 1 做法', { exact: true }).fill('少油炒');
  await expectRangesEmpty(page);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('150');
  await page.getByLabel('补充说明（用于复核）', { exact: true }).fill('鸡蛋已拌入米饭，少油炒制。');
  await page.getByRole('button', { name: 'AI 复核', exact: true }).click();
  await expect(page.getByText('AI 复核完成，请核对。', { exact: true })).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await ensureDishReferenceExpanded(page, 1);
  await expect(page.getByLabel('菜品 1 每100g热量下限', { exact: true })).toHaveValue('200');
  await expect(page.getByLabel('菜品 1 每100g热量上限', { exact: true })).toHaveValue('240');
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('150');
  await expect(page.getByTestId('review-nutrition-preview')).toContainText('热量 约 300～360 kcal');
  const requests = provider.responses();
  expect(requests).toHaveLength(2);
  expect(requests[1].record?.data.dishCorrections).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: '少油蛋炒饭', cookingMethod: '少油炒' }),
  ]));
  expect(JSON.stringify(requests[1].record?.data)).toContain('鸡蛋已拌入米饭，少油炒制。');
  for (const request of requests)
    expect(request.body).toMatchObject({ model: MOCK_AI_MODEL, reasoning: { effort: 'high' } });
  await expectNoOverflow(page);
  await page.getByLabel('菜品 1 名称', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('ai-review-refreshed-nutrition.png'), fullPage: true });
  await confirmReview(page);
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('少油蛋炒饭');
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('300～360');
  const archive = await saveAndExport(page);
  const history = archive.data.meals[0].analyses!;
  expect(history.length).toBeGreaterThanOrEqual(3);
  expect(history[0].analysis.components![0]).toMatchObject({ label: '熟米饭', source: { per100gRange: originalRanges } });
  expect(history.slice(1, -1).some((version) => version.analysis.components?.[0].label === '少油蛋炒饭'
    && version.analysis.components[0].source?.per100gRange?.calories.min === 200)).toBe(true);
  expect(history.at(-1)!.analysis).toMatchObject({ calories: { min: 300, max: 360 }, components: [
    { label: '少油蛋炒饭', cookingMethod: '少油炒', userQuantity: { amount: 150, unit: 'g' }, source: { per100gRange: reviewedRanges } },
  ] });
  expect(errors).toEqual([]);
});

test('人工修改每100g四项范围并增删菜品可直接确认，不追加AI请求且导出完整人工版本', async ({ page }, info) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await uploadPhoto(page);
  const manualRanges: Ranges = { calories: { min: 180, max: 220 }, protein: { min: 8, max: 12 },
    carbs: { min: 20, max: 30 }, fat: { min: 4, max: 6 } };
  const pumpkinRanges: Ranges = { calories: { min: 20, max: 40 }, protein: { min: 1, max: 2 },
    carbs: { min: 4, max: 8 }, fat: { min: 0, max: 1 } };
  await page.getByLabel('菜品 1 名称', { exact: true }).fill('手工校正菜');
  await page.getByLabel('菜品 1 做法', { exact: true }).fill('炖煮');
  await setRanges(page, 1, manualRanges);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('150');
  await page.getByRole('button', { name: '添加菜品', exact: true }).click();
  await page.getByLabel('菜品 2 名称', { exact: true }).fill('应删除菜');
  await page.getByRole('button', { name: '删除菜品 2', exact: true }).click();
  await expect(page.getByLabel('菜品 2 名称', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '添加菜品', exact: true }).click();
  await page.getByLabel('菜品 2 名称', { exact: true }).fill('清蒸南瓜');
  await page.getByLabel('菜品 2 做法', { exact: true }).fill('清蒸');
  await setRanges(page, 2, pumpkinRanges);
  await page.getByLabel('菜品 2 食用量', { exact: true }).fill('200');
  await expect(page.getByTestId('review-nutrition-preview')).toContainText('热量 约 310～410 kcal');
  await expectNoOverflow(page);
  await page.screenshot({ path: info.outputPath('manual-nutrition-added-dish.png'), fullPage: true });
  await confirmReview(page);
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('手工校正菜、清蒸南瓜');
  await expect(page.getByText('应删除菜', { exact: true })).toHaveCount(0);
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('310～410');
  const archive = await saveAndExport(page);
  const history = archive.data.meals[0].analyses!;
  expect(history.length).toBeGreaterThanOrEqual(2);
  expect(history[0].analysis.components![0].source?.per100gRange).toEqual(originalRanges);
  expect(history.at(-1)!.analysis).toMatchObject({
    calories: { min: 310, max: 410 }, protein: { min: 14, max: 22 }, carbs: { min: 38, max: 61 }, fat: { min: 6, max: 11 },
    components: [
      { label: '手工校正菜', cookingMethod: '炖煮', userNutritionPer100g: manualRanges, userQuantity: { amount: 150, unit: 'g' } },
      { label: '清蒸南瓜', cookingMethod: '清蒸', userNutritionPer100g: pumpkinRanges, userQuantity: { amount: 200, unit: 'g' } },
    ],
  });
  // Reopening an existing record must not apply this manual reference to a
  // different dish through the older quantity-correction entry point.
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByText(archive.data.meals[0].foodName, { exact: true }).click();
  await page.getByRole('button', { name: '填写菜品数量', exact: true }).click();
  await page.getByLabel('菜品 1 名称', { exact: true }).fill('已换成另一道菜');
  await page.getByRole('button', { name: '保存营养校正', exact: true }).click();
  await expect(page.getByTestId('current-meal-analysis').getByText(/热量 约 40～80 kcal/)).toBeVisible();
  await page.getByRole('dialog').getByLabel('关闭', { exact: true }).click();
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const exportEvent = page.waitForEvent('download');
  await page.getByText('导出完整备份', { exact: true }).click();
  const correctedArchive = await parseBackupArchive(new Uint8Array(await readFile((await (await exportEvent).path())!)));
  expect(correctedArchive.data.meals[0].analyses!.at(-1)!.analysis.components![0]).toMatchObject({
    label: '已换成另一道菜', userNutritionPer100g: null, nutritionReferenceStale: true,
    source: { per100gRange: originalRanges },
  });
  expect(provider.responses()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('未确认复核和编辑不覆盖已确认营养值，保存保留每次模型结果和最终确认版本', async ({ page }) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await uploadPhoto(page);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('200');
  await confirmReview(page);
  await page.getByRole('button', { name: '查看识别结果', exact: true }).click();
  await page.getByRole('button', { name: 'AI 复核', exact: true }).click();
  await expect(page.getByText('AI 复核完成，请核对。', { exact: true })).toBeVisible();
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('200');
  await page.getByLabel('菜品 1 名称', { exact: true }).fill('尚未确认的新菜品');
  await page.getByRole('button', { name: '返回饮食', exact: true }).click();
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('熟米饭');
  await expect(page.getByTestId('meal-pending-names')).toHaveText('尚未确认的新菜品');
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('260～300');
  const archive = await saveAndExport(page);
  const versions = archive.data.meals[0].analyses!;
  expect(versions.filter((version) => version.model === MOCK_AI_MODEL)).toHaveLength(2);
  expect(versions.at(-1)).toMatchObject({ model: 'local/meal-review', analysis: {
    calories: { min: 260, max: 300 }, components: [
      { label: '熟米饭', userQuantity: { amount: 200, unit: 'g' } },
    ],
  } });
  expect(provider.responses()).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('确认页保留手填克数，改做法清空旧参考后确认自动更新营养', async ({ page }) => {
  const errors = captureErrors(page);
  const updatedRanges: Ranges = { calories: { min: 180, max: 220 }, protein: { min: 8, max: 12 },
    carbs: { min: 20, max: 30 }, fat: { min: 4, max: 6 } };
  let calls = 0;
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route,
    ++calls === 1 ? original : { ...original, components: [{ ...original.components[0], cookingMethod: '油炒',
      nutritionEstimate: { ...original.components[0].nutritionEstimate, per100g: updatedRanges } }] }) });
  await openMeal(page);
  await uploadPhoto(page);
  const quantity = page.getByLabel('菜品 1 食用量', { exact: true });
  await quantity.fill('50');
  await expect(page.getByTestId('review-nutrition-preview')).toContainText('热量 约 65～75 kcal');
  const toggle = page.getByTestId('review-dish-1-toggle-reference');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByLabel('菜品 1 做法', { exact: true }).fill('油炒');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expectRangesEmpty(page);
  await expect(quantity).toHaveValue('50');
  await quantity.fill('100');
  await confirmReview(page);
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('180～220');
  await expect((await nutritionInput(page, '蛋白质 g'))).toHaveValue('8～12');
  await expect((await nutritionInput(page, '碳水 g'))).toHaveValue('20～30');
  await expect((await nutritionInput(page, '脂肪 g'))).toHaveValue('4～6');
  await expect(page.getByRole('button', { name: '家用份数', exact: true })).toHaveCount(0);
  const archive = await saveAndExport(page);
  const final = archive.data.meals[0].analyses!.at(-1)!.analysis;
  expect(final.calories).toEqual(updatedRanges.calories);
  expect(final.components![0]).toMatchObject({ label: '熟米饭', cookingMethod: '油炒',
    userQuantity: { amount: 100, unit: 'g', origin: 'user' }, source: { per100gRange: updatedRanges } });
  expect(archive.data.meals[0].analyses![0].analysis.components![0].source?.per100gRange).toEqual(originalRanges);
  expect(provider.responses()).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('快捷倍率始终基于预填克数，并在任何倍率确认后清除待核对', async ({ page }) => {
  const provider = await installMockAiProvider(page, { onResponse: (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await page.getByRole('button', { name: '午餐', exact: true }).click();
  await uploadPhoto(page);
  const review = page.getByTestId('ai-meal-review');
  const quantity = review.getByLabel('菜品 1 食用量', { exact: true });
  const baseline = Number(await quantity.inputValue());
  expect(baseline).toBe(180);
  const rules = review.getByTestId('meal-portion-rules');
  await expect(rules).toHaveAttribute('aria-expanded', 'false');
  await rules.click();
  await expect(rules).toHaveAttribute('aria-expanded', 'true');
  await expect(review.getByText(/体格系数/)).toBeVisible();
  const preview = review.getByTestId('review-nutrition-preview');
  await expect(preview).toContainText('待核对');
  for (const [suffix, label, grams] of [
    ['mult-1.5', '1.5×', 270],
    ['mult-2', '2×', 360],
    ['mult-0.5', '0.5×', 90],
    ['mult-1', '1×', baseline],
  ] as const) {
    const button = review.getByTestId(`review-dish-1-${suffix}`);
    await expect(button).toHaveText(label);
    if (suffix === 'mult-1') await expect(button).toHaveAccessibleName(`恢复 1 倍（${baseline} g）`);
    await button.click();
    await expect(quantity).toHaveValue(String(grams));
    await expect(preview).not.toContainText('待核对');
    await expect(review.getByTestId('review-confirm-all-quantities')).toHaveCount(0);
    await expect(review.getByTestId('review-dish-1-confirm-quantity')).toHaveCount(0);
  }
  await confirmReview(page);
  const archive = await saveAndExport(page);
  expect(archive.data.meals[0].analyses!.at(-1)!.analysis.components![0].userQuantity)
    .toEqual({ amount: baseline, unit: 'g', origin: 'user' });
  expect(provider.responses()).toHaveLength(1);
});

test('食用量刻度尺保留原值和来源，区分横拖与纵滑，并安全调整边界克数', async ({ page }) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page);
  const now = new Date().toISOString();
  const savedQuantities = [
    ['熟米饭', 178, 'estimated'], ['糙米饭', 229, 'user'], ['小米饭', 3, 'user'],
    ['燕麦饭', 5, 'estimated'], ['红米饭', 1200, 'user'], ['杂粮饭', null, null],
  ] as const;
  const meal: MealRecord = {
    id: 'ruler-saved-quantities', type: 'meal', mealType: '午餐', createdAt: now, occurredAt: now,
    revision: 1, foodName: '刻度尺测试餐', portion: '', note: '', source: 'ai', estimateStatus: 'estimated',
    analyses: [{ id: 'ruler-saved-analysis', sourceVersion: 1, createdAt: now, model: MOCK_AI_MODEL, analysis: calculateMealNutrition({
      status: 'unknown', foodName: '刻度尺测试餐', calories: null, protein: null, carbs: null, fat: null,
      assumptions: [], advice: '核对食用量。', unresolved: [],
      components: savedQuantities.map(([label, amount, origin]) => ({
        foodId: null, label, cookingMethod: '蒸煮', grams: null, uncertainty: [], category: 'staple',
        source: { provider: 'local-category', dataset: '刻度尺回归测试', per100gRange: originalRanges },
        userQuantity: amount === null ? null : { amount, unit: 'g', origin },
        userQuantityCleared: amount === null,
      })),
    }) }],
  };
  await restorePortionMeals(page, [meal]);
  await reopenPortionMeal(page, meal.foodName);
  await reopenPortionReview(page);
  const review = page.getByTestId('ai-meal-review');
  const control = (index: number) => review.getByTestId(`review-dish-${index}-quantity-control`);
  const input = (index: number) => control(index).getByRole('textbox', { name: `菜品 ${index} 食用量`, exact: true });
  const ruler = (index: number) => control(index).getByRole('slider', { name: `菜品 ${index} 食用量刻度尺`, exact: true });
  const step = (index: number, direction: '增加' | '减少') => control(index).getByRole('button', { name: `${direction}菜品 ${index} 食用量`, exact: true });

  await expect(input(1)).toHaveValue('178');
  await expect(control(1).getByText('待核对', { exact: true })).toBeVisible();
  await expect(ruler(1)).toHaveAttribute('aria-valuenow', '178');
  await expect(input(2)).toHaveValue('229');
  await expect(control(2).getByText('已核对', { exact: true })).toBeVisible();
  await expect(ruler(2)).toHaveAttribute('aria-valuenow', '229');

  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0) ? await page.context().newCDPSession(page) : null;
  const drag = async (target: Locator, dx: number, dy: number, useTouch = Boolean(touch)) => {
    await target.scrollIntoViewIfNeeded();
    const bounds = (await target.boundingBox())!;
    const x = Math.round(bounds.x + bounds.width / 2);
    const y = Math.round(bounds.y + bounds.height / 2);
    if (useTouch && touch) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let move = 1; move <= 6; move++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(x + dx * move / 6), y: Math.round(y + dy * move / 6) }] });
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 6 });
      await page.mouse.up();
    }
  };
  // Use the mouse for the 7 px move so Chromium's touch slop cannot mask the first step.
  await drag(ruler(1), -7, 0, false);
  await expect(input(1)).toHaveValue('180');
  await expect(control(1).getByText('已核对', { exact: true })).toBeVisible();
  if (touch) {
    await drag(ruler(1), -48, 0);
    await expect(input(1)).toHaveValue('210');
    await drag(ruler(1), 48, 0);
    await expect(input(1)).toHaveValue('180');
  }

  const scrollTop = () => ruler(1).evaluate((element) => {
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (['auto', 'scroll'].includes(getComputedStyle(ancestor).overflowY) && ancestor.scrollHeight > ancestor.clientHeight) return ancestor.scrollTop;
    }
    throw new Error('核对页应恢复纵向滚动');
  });
  await ruler(1).scrollIntoViewIfNeeded();
  const beforeSwipe = await scrollTop();
  await drag(ruler(1), -12, -100);
  if (touch) await expect.poll(scrollTop).toBeGreaterThan(beforeSwipe + 20);
  await expect(input(1)).toHaveValue('180');

  await expect(input(3)).toHaveValue('3');
  await step(3, '减少').click();
  await expect(input(3)).toHaveValue('3');
  await expect(input(4)).toHaveValue('5');
  await step(4, '减少').click();
  await expect(input(4)).toHaveValue('5');
  await expect(control(4).getByText('待核对', { exact: true })).toBeVisible();

  await expect(input(5)).toHaveValue('1200');
  await expect(control(5).getByTestId('review-dish-5-ruler-hint')).toContainText('超出刻度上限（1000 g）');
  await drag(ruler(5), 9, 0, false);
  await expect(input(5)).toHaveValue('1200');
  await step(5, '减少').click();
  await expect(input(5)).toHaveValue('1195');
  await ruler(5).press('ArrowUp');
  await expect(input(5)).toHaveValue('1200');
  await ruler(5).press('ArrowDown');
  await expect(input(5)).toHaveValue('1195');

  await expect(input(6)).toHaveValue('');
  await expect(ruler(6)).toHaveAttribute('aria-valuenow', '100');
  await expect(control(6).getByText('留空不计入', { exact: true })).toBeVisible();
  await step(6, '增加').click();
  await expect(input(6)).toHaveValue('105');
  await confirmReview(page, { editNutrition: false });
  const archive = await saveAndExport(page);
  expect(archive.data.meals[0].analyses!.at(-1)!.analysis.components!.map(({ userQuantity }) => userQuantity))
    .toEqual([180, 229, 3, 5, 1195, 105].map((amount) => ({ amount, unit: 'g', origin: amount === 5 ? 'estimated' : 'user' })));
  expect(provider.responses()).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('切换食物形态只重估所选菜，整餐确认一次核对所有预填克数', async ({ page }) => {
  const provider = await installMockAiProvider(page, { onResponse: (route) => fulfillProviderResponse(route, {
    components: [
      original.components[0],
      portionDish('清蒸鸡肉', undefined, '清蒸', 'main_dish'),
      portionDish('水煮蛋', undefined, '煮', 'main_dish'),
      portionDish('清汤', pointRanges(40, 3, 3, 2), '煮', 'soup_drink'),
    ], uncertainty: [],
  }) });
  await openMeal(page);
  await page.getByRole('button', { name: '午餐', exact: true }).click();
  await uploadPhoto(page);
  const review = page.getByTestId('ai-meal-review');
  const quantity = (index: number) => review.getByLabel(`菜品 ${index} 食用量`, { exact: true });
  await expect(quantity(1)).toHaveValue('180');
  await expect(quantity(2)).toHaveValue('130');
  const toggle = review.getByTestId('review-dish-1-role-toggle');
  await expect(toggle).toHaveText('份量类型：主食');
  await toggle.click();
  await expect(review.getByTestId(/^review-dish-1-role-(?!toggle$)/)).toHaveCount(9);
  await review.getByTestId('review-dish-1-role-bowl_meal').click();
  await expect(toggle).toHaveText('份量类型：一碗成餐');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(quantity(1)).toHaveValue('450');
  await expect(quantity(2)).toHaveValue('130');
  await expect(review.getByTestId('review-dish-3-role-toggle')).toHaveText('份量类型：整颗蛋（固定 50 g）');
  const egg = review.getByTestId('review-dish-3-quantity-control');
  await expect(egg.getByTestId('review-dish-3-confirm-quantity')).toHaveText('克数无误');
  await egg.getByRole('button', { name: '2 个', exact: true }).click();
  await expect(quantity(3)).toHaveValue('100');
  const soup = review.getByTestId('review-dish-4-quantity-control');
  await expect(soup.getByTestId('review-dish-4-confirm-quantity')).toHaveText('1× 克数无误');
  await expect(soup.getByRole('button', { name: '350 g', exact: true })).toBeVisible();
  await expect(quantity(4)).toHaveValue('250');
  await expect(review.getByTestId('review-nutrition-preview')).toContainText('仍有 3 道估计量未核对');
  expect(provider.responses()).toHaveLength(1);
  const confirmAll = review.getByTestId('review-confirm-all-quantities');
  await expect(confirmAll).toHaveAccessibleName('整餐份量都对');
  const confirmOrder = await review.locator('[data-testid="review-dish-4"], [data-testid="review-confirm-all-quantities"]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')));
  expect(confirmOrder).toEqual(['review-dish-4', 'review-confirm-all-quantities']);
  await confirmAll.click();
  await expect(confirmAll).toHaveCount(0);
  await expect(review.getByTestId('review-nutrition-preview')).not.toContainText('待核对');
  await confirmReview(page);
  const archive = await saveAndExport(page);
  const final = archive.data.meals[0].analyses!.at(-1)!.analysis.components!;
  expect(final.map((component) => component.userQuantity)).toEqual([450, 130, 100, 250]
    .map((amount) => ({ amount, unit: 'g', origin: 'user' })));
  expect(final[0].category).toBe('bowl_meal');
  expect(provider.responses()).toHaveLength(1);
});

for (const edit of ['clear', 'reclassify'] as const) {
  test(`番茄炒蛋${edit === 'clear' ? '清空数量' : '改为蔬菜'}后，确认保存保留宫保鸡丁显示的 100 g`, async ({ page }) => {
    const provider = await installMockAiProvider(page, { onResponse: (route) => fulfillProviderResponse(route, {
      components: [portionDish('宫保鸡丁', undefined, '炒', 'main_dish'), portionDish('番茄炒蛋', undefined, '炒', 'main_dish')],
      uncertainty: [],
    }) });
    await page.goto('/');
    await configureMockAi(page);
    await setPortionProfile(page, { weightKg: 65 });
    await page.getByText('记饮食', { exact: true }).click();
    await page.getByRole('button', { name: '午餐', exact: true }).click();
    await uploadPhoto(page);
    const review = page.getByTestId('ai-meal-review');
    const first = review.getByLabel('菜品 1 食用量', { exact: true });
    const second = review.getByLabel('菜品 2 食用量', { exact: true });
    await expect(first).toHaveValue('100');
    await expect(second).toHaveValue('100');
    if (edit === 'clear') await second.fill('');
    else {
      await review.getByTestId('review-dish-2-role-toggle').click();
      await review.getByTestId('review-dish-2-role-vegetable').click();
      await expect(second).toHaveValue('190');
    }
    await expect(first).toHaveValue('100');
    await confirmReview(page);
    const archive = await saveAndExport(page);
    const [chicken, eggs] = archive.data.meals[0].analyses!.at(-1)!.analysis.components!;
    expect(chicken).toMatchObject({ label: '宫保鸡丁', userQuantity: { amount: 100, unit: 'g', origin: 'estimated' } });
    if (edit === 'clear') expect(eggs).toMatchObject({ userQuantity: null, userQuantityCleared: true });
    else expect(eggs).toMatchObject({ category: 'vegetable', userQuantity: { amount: 190, unit: 'g', origin: 'estimated' } });
    expect(provider.responses()).toHaveLength(1);
  });
}

test('复核失败、取消和返回均保留编辑，迟到结果不能覆盖编辑或回填原表单', async ({ page }, info) => {
  const errors = captureErrors(page);
  const manualRanges: Ranges = { calories: { min: 160, max: 180 }, protein: { min: 3, max: 5 },
    carbs: { min: 20, max: 25 }, fat: { min: 5, max: 8 } };
  const late = { ...original, components: [{ ...original.components[0], label: '迟到结果不得填入' }] };
  const finishes: Array<() => Promise<void>> = [];
  let calls = 0;
  const provider = await installMockAiProvider(page, {
    onResponse: async (route) => {
      calls += 1;
      if (calls === 1) await fulfillProviderResponse(route, original);
      else if (calls === 2) await fulfillProviderJson(route, { error: { message: '模拟复核失败' } }, 503);
      else finishes.push(() => fulfillProviderResponse(route, late));
    },
  });
  await openMeal(page);
  await page.getByLabel('食物名称', { exact: true }).fill('原表单保留');
  await page.getByLabel('备注（可选）', { exact: true }).fill('原始备注');
  await uploadPhoto(page);
  await page.getByLabel('菜品 1 名称', { exact: true }).fill('保留编辑');
  await page.getByLabel('菜品 1 做法', { exact: true }).fill('少油炒');
  await setRanges(page, 1, manualRanges);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('125');
  await page.getByLabel('补充说明（用于复核）', { exact: true }).fill('复核失败也保留本说明');
  const reviewButton = page.getByRole('button', { name: 'AI 复核', exact: true });
  await reviewButton.click();
  await expect(page.getByText(/复核失败/).first()).toBeVisible();
  await expect(reviewButton).toBeEnabled();
  await expect(page.getByLabel('菜品 1 名称', { exact: true })).toHaveValue('保留编辑');
  await ensureDishReferenceExpanded(page, 1);
  await expect(page.getByLabel('菜品 1 每100g热量下限', { exact: true })).toHaveValue('160');
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('125');
  await reviewButton.click();
  await expect.poll(() => finishes.length).toBe(1);
  await expect(page.getByRole('button', { name: '确认填入', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '取消复核', exact: true }).click();
  await expect(reviewButton).toBeEnabled();
  await finishes[0]();
  await expect(page.getByLabel('菜品 1 名称', { exact: true })).toHaveValue('保留编辑');
  await ensureDishReferenceExpanded(page, 1);
  await expect(page.getByLabel('菜品 1 每100g热量下限', { exact: true })).toHaveValue('160');
  await expect(page.getByLabel('补充说明（用于复核）', { exact: true })).toHaveValue('复核失败也保留本说明');
  await reviewButton.click();
  await expect.poll(() => finishes.length).toBe(2);
  await page.getByRole('button', { name: '返回饮食', exact: true }).click();
  await finishes[1]();
  await expect(page.getByTestId('ai-meal-review')).toHaveCount(0);
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('原表单保留');
  await expect(page.getByLabel('备注（可选）', { exact: true })).toHaveValue('原始备注');
  await expect(page.getByText('菜品与营养', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '查看识别结果', exact: true }).click();
  await expect(page.getByLabel('菜品 1 名称', { exact: true })).toHaveValue('保留编辑');
  await ensureDishReferenceExpanded(page, 1);
  await expect(page.getByLabel('菜品 1 每100g热量下限', { exact: true })).toHaveValue('160');
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('125');
  await expectNoOverflow(page);
  await page.getByLabel('菜品 1 名称', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('review-edits-after-failure-cancel-return.png'), fullPage: true });
  await confirmReview(page);
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('保留编辑');
  await expect(page.getByText('迟到结果不得填入', { exact: true })).toHaveCount(0);
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('200～225');
  expect(provider.responses()).toHaveLength(4);
  expect(errors).toEqual([]);
});

test('确认后可手改整餐数值和区间，保存重开及摘要采用修改值并保留原AI版本', async ({ page }, info) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await uploadPhoto(page);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('200');
  await confirmReview(page);
  const calories = (await nutritionInput(page, '热量 kcal'));
  await expect(calories).toHaveValue('260～300');
  await calories.fill('300～200');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText(/热量请填写完整的非负数字或从小到大的区间/)).toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  await calories.fill('280');
  await (await nutritionInput(page, '蛋白质 g')).fill('4.5～5.5');
  await (await nutritionInput(page, '碳水 g')).fill('60');
  await (await nutritionInput(page, '脂肪 g')).fill('0.8~1.5');
  await expectNoOverflow(page);
  await page.getByText('营养值（可选）', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('editable-whole-meal-nutrition.png'), fullPage: true });
  const archive = await saveAndExport(page);
  const meal = archive.data.meals[0];
  expect(meal.estimate).toBeUndefined();
  expect(meal.analyses!.at(-1)).toMatchObject({ model: 'local/manual-nutrition', analysis: {
    calories: { min: 280, max: 280 }, protein: { min: 4.5, max: 5.5 },
    carbs: { min: 60, max: 60 }, fat: { min: 0.8, max: 1.5 },
    nutritionSource: { provider: 'manual', method: 'manual-total-v1' },
    components: [{ label: '熟米饭', userQuantity: { amount: 200, unit: 'g' }, source: { per100gRange: originalRanges } }],
  } });
  expect(meal.analyses!.some((version) => version.analysis.calories?.min === 260 && version.analysis.calories.max === 300)).toBe(true);
  await page.reload();
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await expect(page.getByTestId('today-nutrition').getByText('280', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByText(meal.foodName, { exact: true }).click();
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('280');
  await expect((await nutritionInput(page, '蛋白质 g'))).toHaveValue('4.5～5.5');
  await expect((await nutritionInput(page, '脂肪 g'))).toHaveValue('0.8～1.5');
  await expect(page.getByTestId('meal-nutrition-header').getByText('营养值（可选）', { exact: true })).toBeVisible();
  await page.getByLabel('备注（可选）', { exact: true }).fill('重开后仅修改备注');
  const savedAgain = await saveAndExport(page);
  const revised = savedAgain.data.meals[0];
  expect(revised).toMatchObject({ revision: 2, note: '重开后仅修改备注' });
  expect(revised.estimate).toBeUndefined();
  expect(revised.analyses!.at(-1)!.analysis).toMatchObject({ calories: { min: 280, max: 280 },
    protein: { min: 4.5, max: 5.5 }, carbs: { min: 60, max: 60 }, fat: { min: 0.8, max: 1.5 },
    nutritionSource: { provider: 'manual', method: 'manual-total-v1' } });
  expect(provider.responses()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('手动清空全部营养后保存为未知，重新打开不恢复旧AI总量', async ({ page }) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await uploadPhoto(page);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('200');
  await confirmReview(page);
  for (const field of ['热量 kcal', '蛋白质 g', '碳水 g', '脂肪 g'])
    await (await nutritionInput(page, field)).fill('');
  const archive = await saveAndExport(page);
  const meal = archive.data.meals[0];
  expect(meal.estimate).toBeUndefined();
  expect(meal.analyses!.at(-1)!.analysis).toMatchObject({ status: 'unknown',
    calories: null, protein: null, carbs: null, fat: null,
    nutritionSource: { provider: 'manual', method: 'manual-total-v1' },
  });
  expect(meal.analyses!.some((version) => version.analysis.calories?.min === 260 && version.analysis.calories.max === 300)).toBe(true);
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByText(meal.foodName, { exact: true }).click();
  for (const field of ['热量 kcal', '蛋白质 g', '碳水 g', '脂肪 g'])
    await expect((await nutritionInput(page, field))).toHaveValue('');
  expect(provider.responses()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('旧记录隐藏份量和剩余量后仍保留原数据，无需AI也可手动修改营养', async ({ page }) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page);
  const now = new Date().toISOString();
  const originalMeal: MealRecord = {
    id: 'legacy-manual-meal', type: 'meal', createdAt: now, occurredAt: now,
    mealType: '午餐', foodName: '旧餐食记录', portion: '原记录半碗', remaining: '原记录剩余四分之一',
    note: '旧备注', revision: 1, source: 'manual', estimateStatus: 'estimated',
    estimate: { calories: 400, protein: 18, carbs: 50, fat: 10 },
  };
  const bytes = await createBackupArchive({ ...emptyData(), meals: [originalMeal] }, []);
  await page.goto('/');
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const restored = page.waitForEvent('dialog', { predicate: (dialog) => dialog.message().includes('恢复完成') });
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('恢复备份', { exact: true }).click();
  await (await chooser).setFiles({ name: 'old-meal.zip', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await restored;
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByText(originalMeal.foodName, { exact: true }).click();
  await expect(page.getByLabel('份量或参考物（可选）', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('剩余量（可选）', { exact: true })).toHaveCount(0);
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('400');
  await (await nutritionInput(page, '热量 kcal')).fill('450');
  await (await nutritionInput(page, '蛋白质 g')).fill('20');
  await (await nutritionInput(page, '碳水 g')).fill('60');
  await (await nutritionInput(page, '脂肪 g')).fill('15');
  const archive = await saveAndExport(page);
  expect(archive.data.meals[0]).toMatchObject({
    foodName: originalMeal.foodName, portion: originalMeal.portion, remaining: originalMeal.remaining,
    note: originalMeal.note, revision: 2, estimate: { calories: 450, protein: 20, carbs: 60, fat: 15 },
  });
  expect(provider.responses()).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('手动整餐营养之后可按原AI参考重新填写数量，新计算可保存且旧手动版本保留', async ({ page }) => {
  const errors = captureErrors(page);
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
  await openMeal(page);
  await uploadPhoto(page);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('200');
  await confirmReview(page);
  await (await nutritionInput(page, '热量 kcal')).fill('280');
  await (await nutritionInput(page, '蛋白质 g')).fill('5');
  await (await nutritionInput(page, '碳水 g')).fill('60');
  await (await nutritionInput(page, '脂肪 g')).fill('1');
  const first = await saveAndExport(page);
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByText(first.data.meals[0].foodName, { exact: true }).click();
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('280');
  await page.getByRole('button', { name: '填写菜品数量', exact: true }).click();
  await expect(page.getByRole('button', { name: '选择 USDA 食材', exact: true })).toHaveCount(0);
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('150');
  await page.getByRole('button', { name: '保存营养校正', exact: true }).click();
  await expect(page.getByTestId('current-meal-analysis').getByText(/热量 约 195～225 kcal/)).toBeVisible();
  await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('195～225');
  const final = await saveAndExport(page);
  const meal = final.data.meals[0];
  expect(meal.estimate).toBeUndefined();
  expect(meal.analyses!.at(-1)!.analysis).toMatchObject({
    calories: { min: 195, max: 225 }, nutritionSource: { method: 'ai-per100g-v3' },
    components: [{ userQuantity: { amount: 150, unit: 'g' }, source: { per100gRange: originalRanges } }],
  });
  expect(meal.analyses!.some((version) => version.analysis.nutritionSource?.method === 'manual-total-v1'
    && version.analysis.calories?.min === 280)).toBe(true);
  expect(provider.responses()).toHaveLength(1);
  expect(errors).toEqual([]);
});

for (const keepPhoto of [true, false]) {
  test(`${keepPhoto ? '有照片' : '移除照片后'}确认新识别数量时隔离旧数量入口，保存重开后再校正不会回退`, async ({ page }) => {
    const errors = captureErrors(page);
    const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, original) });
    await openMeal(page);
    await uploadPhoto(page);
    await page.getByLabel('菜品 1 食用量', { exact: true }).fill('100');
    await confirmReview(page);
    const first = await saveAndExport(page);
    const foodName = first.data.meals[0].foodName;
    await page.getByRole('tab', { name: '我的', exact: true }).click();
    await page.getByRole('button', { name: '全部记录', exact: true }).click();
    await page.getByText(foodName, { exact: true }).click();
    if (!keepPhoto) await page.getByLabel('移除餐前照片', { exact: true }).click();
    await page.getByRole('button', { name: '修改识别结果', exact: true }).click();
    await page.getByLabel('菜品 1 食用量', { exact: true }).fill('200');
    await confirmReview(page);
    await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('260～300');
    await expect(page.getByRole('button', { name: '填写菜品数量', exact: true })).toHaveCount(0);
    await expect(page.getByTestId('current-meal-analysis')).toHaveCount(0);
    await page.getByRole('button', { name: '查看识别结果', exact: true }).click();
    await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('200');
    await page.getByRole('button', { name: '返回饮食', exact: true }).click();
    const second = await saveAndExport(page);
    expect(second.data.meals[0].analyses!.at(-1)!.analysis.components![0].userQuantity).toEqual({ amount: 200, unit: 'g', origin: 'user' });
    await page.getByRole('tab', { name: '我的', exact: true }).click();
    await page.getByRole('button', { name: '全部记录', exact: true }).click();
    await page.getByText(foodName, { exact: true }).click();
    await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('260～300');
    await page.getByRole('button', { name: '填写菜品数量', exact: true }).click();
    await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('200');
    await page.getByLabel('菜品 1 食用量', { exact: true }).fill('300');
    await page.getByRole('button', { name: '保存营养校正', exact: true }).click();
    await expect(page.getByTestId('current-meal-analysis').getByText(/热量 约 390～450 kcal/)).toBeVisible();
    await expect((await nutritionInput(page, '热量 kcal'))).toHaveValue('390～450');
    const final = await saveAndExport(page);
    const meal = final.data.meals[0];
    expect(meal.analyses!.at(-1)!.analysis).toMatchObject({ calories: { min: 390, max: 450 },
      components: [{ userQuantity: { amount: 300, unit: 'g' } }], nutritionSource: { method: 'ai-per100g-v3' } });
    expect(meal.analyses!.some((version) => version.analysis.components?.[0].userQuantity?.amount === 200)).toBe(true);
    expect(Boolean(meal.imageUri)).toBe(keepPhoto);
    expect(provider.responses()).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test('后台AI完整响应不会覆盖打开表单中的手动营养，保存保留手填值与AI版本', async ({ page }) => {
  const errors = captureErrors(page);
  let release: (() => Promise<void>) | undefined;
  const provider = await installMockAiProvider(page, { onResponse: async (route) => {
    release = () => fulfillProviderResponse(route, original);
  } });
  await openMeal(page);
  await page.getByLabel('食物名称', { exact: true }).fill('后台响应测试餐食');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByLabel('请求饮食分析', { exact: true }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  // The analysis entry now opens the meal form itself while the request runs.
  await expect(page.getByRole('dialog').getByLabel('食物名称', { exact: true })).toHaveValue('后台响应测试餐食');
  const values = [['热量 kcal', '650'], ['蛋白质 g', '40'], ['碳水 g', '80'], ['脂肪 g', '18']] as const;
  for (const [field, value] of values) await (await nutritionInput(page, field)).fill(value);
  await release!();
  // The result opens the review page; leaving it without confirming must keep the hand-entered values.
  await expect(page.getByTestId('ai-meal-review')).toBeVisible();
  await page.getByRole('button', { name: '返回饮食', exact: true }).click();
  await expect(page.getByTestId('ai-meal-review')).toHaveCount(0);
  for (const [field, value] of values) await expect((await nutritionInput(page, field))).toHaveValue(value);
  const archive = await saveAndExport(page);
  const meal = archive.data.meals[0];
  expect(meal.analyses!.at(-1)).toMatchObject({ model: 'local/manual-nutrition', analysis: {
    calories: { min: 650, max: 650 }, protein: { min: 40, max: 40 },
    carbs: { min: 80, max: 80 }, fat: { min: 18, max: 18 },
    nutritionSource: { provider: 'manual', method: 'manual-total-v1' },
  } });
  expect(meal.analyses!.some((version) => version.model === MOCK_AI_MODEL)).toBe(true);
  expect(provider.responses()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('首次识别未确认时切餐次会重算未核对预填克数且保留已改克数，确认后再切餐次不再覆盖', async ({ page }) => {
  const errors = captureErrors(page);
  const threeDishes = {
    components: [
      portionDish('米饭', pointRanges(130), '蒸煮', 'staple'),
      portionDish('清蒸鸡胸', pointRanges(145), '蒸', 'main_dish'),
      portionDish('西兰花', pointRanges(40), '水煮', 'vegetable'),
    ],
    uncertainty: [],
  };
  await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, threeDishes) });
  await page.goto('/');
  await setPortionProfile(page, { heightCm: 170, weightKg: 65, goal: 'fat-loss' });
  await configureMockAi(page);
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByText('记饮食', { exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '午餐', exact: true }).click();
  await uploadPhoto(page);
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('150');
  await expect(page.getByLabel('菜品 2 食用量', { exact: true })).toHaveValue('140');
  await expect(page.getByLabel('菜品 3 食用量', { exact: true })).toHaveValue('210');
  await page.getByLabel('菜品 1 食用量', { exact: true }).fill('160');
  await page.getByRole('button', { name: '返回饮食', exact: true }).click();
  await expect(page.getByTestId('ai-meal-review')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: '早餐', exact: true }).click();
  await page.getByRole('button', { name: '查看识别结果', exact: true }).click();
  await expect(page.getByTestId('ai-meal-review')).toBeVisible();
  await expect(page.getByTestId('ai-meal-review')).toContainText('早餐常规份量预填（非照片称重）');
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('160');
  await expect(page.getByLabel('菜品 2 食用量', { exact: true })).toHaveValue('100');
  await expect(page.getByLabel('菜品 3 食用量', { exact: true })).toHaveValue('150');
  await confirmReview(page, { editNutrition: false });
  await page.getByRole('dialog').getByRole('button', { name: '晚餐', exact: true }).click();
  await page.getByRole('button', { name: '查看识别结果', exact: true }).click();
  await expect(page.getByLabel('菜品 1 食用量', { exact: true })).toHaveValue('160');
  await expect(page.getByLabel('菜品 2 食用量', { exact: true })).toHaveValue('100');
  await expect(page.getByLabel('菜品 3 食用量', { exact: true })).toHaveValue('150');
  expect(errors).toEqual([]);
});
