import { expect, test, type Page } from '@playwright/test';
import { adaptFrontendMealRecognition, calculateMealNutrition } from '../shared/nutrition.mjs';
import { APPEARANCE_KEY, serializeAppearance } from '../src/appearance';
import { createBackupArchive } from '../src/backup';
import { createMealAnalysisDraft } from '../src/meal-analysis-draft';
import { createMealReviewRows, updateMealReviewRow } from '../src/meal-review';
import { nutritionDataset } from '../src/nutrition';
import { mealAnalysisSchema } from '../src/nutrition-schema';
import { emptyData, type MealRecord } from '../src/types';
import { mealFormHarness } from './helpers/meal-form-harness';
import { ensureDishReferenceExpanded } from './helpers/meal-review-expand';
import {
  capturePortionErrors, expectPortionNoOverflow, importPortionBackup, openPortionMeal,
  pointRanges, portionDish, portionQuantity, portionReview, savePortionMeal, uploadPortionPhoto,
} from './helpers/meal-estimated-portion';
import { fulfillProviderResponse, installMockAiProvider } from './helpers/mock-ai-provider';

test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  page.on('dialog', (dialog) => { void dialog.accept(); });
});

async function stored(page: Page): Promise<any> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const opening = indexedDB.open('health-compass-local-v1', 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction('snapshots', 'readonly');
      const request = tx.objectStore('snapshots').get('@health-compass/data-v1');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(JSON.parse(request.result));
      tx.oncomplete = () => db.close();
    };
  }));
}

const source = () => mealAnalysisSchema.parse(calculateMealNutrition(
  adaptFrontendMealRecognition({ components: [portionDish('熟米饭')], uncertainty: [] }),
  nutritionDataset,
  { mode: 'ai-per100g-v3', provenance: { model: 'fixture/model', createdAt: '2026-11-30T04:00:00.000Z' } },
));

function savedMeal(withDishes = true): MealRecord {
  const at = '2026-11-30T04:00:00.000Z';
  const analysis = source();
  analysis.components = analysis.components?.map((component) => ({ ...component, userQuantityCleared: true }));
  return {
    id: withDishes ? 'phase2-rice' : 'phase2-manual', type: 'meal', createdAt: at, occurredAt: at,
    revision: 1, mealType: '午餐', foodName: withDishes ? '熟米饭' : '手动午餐', foodNameSource: 'user',
    portion: '', note: '保留本餐备注', source: 'manual', estimateStatus: 'unknown',
    ...(withDishes ? { analyses: [{ id: 'phase2-raw', sourceVersion: 1, createdAt: at, model: 'fixture/model', analysis }] } : {}),
  };
}

async function openCompletion(page: Page, meal: MealRecord, drafts?: Record<string, unknown>) {
  await page.clock.setFixedTime(new Date('2026-11-30T04:00:00.000Z'));
  await page.goto('/');
  const archive = await createBackupArchive({ ...emptyData(), meals: [meal] }, [], undefined, { drafts });
  await importPortionBackup(page, archive);
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByRole('button', { name: `补录${meal.foodName}食用量`, exact: true }).click();
}

test('确认并保存直接使用同一事件内最新数量和备注，不依赖 React 再渲染', async () => {
  const initial = savedMeal();
  const harness = mealFormHarness({ initial });
  try {
    await harness.flush();
    await harness.act(() => harness.get('Pressable', (props) => props.testID === 'meal-edit-portions').onPress());
    const editor = harness.review();
    editor.onChange(editor.rows[0].id, { quantity: '333' });
    editor.onNote('本次确认并保存的备注');
    editor.onConfirmAndSave();
    editor.onConfirmAndSave();
    await harness.flush();
    expect(harness.saved).toHaveLength(1);
    expect(harness.saved[0].meal.note).toBe('本次确认并保存的备注');
    expect(harness.saved[0].analysis?.analysis.calories).toEqual({ min: 666, max: 666 });
    expect(harness.saved[0].analysis?.analysis.components?.[0].userQuantity).toMatchObject({ amount: 333, unit: 'g', origin: 'user' });
    expect(initial.analyses?.[0].analysis.calories).toBeNull();
    expect(harness.closed()).toBe(true);
  } finally { harness.unmount(); }
});

for (const mode of ['light', 'dark'] as const) {
  test(`${mode} 逐菜先填数量，快捷克数和可靠一份实时预览并一次保存`, async ({ page }, info) => {
    const errors = capturePortionErrors(page);
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), { key: APPEARANCE_KEY, value: serializeAppearance(mode) });
    const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, {
      components: [portionDish('熟米饭'), portionDish('鸡肉西兰花', pointRanges(100, 20, 5, 3), '炒')], uncertainty: [],
    }) });
    await openPortionMeal(page);
    await uploadPortionPhoto(page);
    const rice = page.getByTestId('review-dish-1');
    const other = page.getByTestId('review-dish-2');
    const toggle = page.getByTestId('review-dish-1-toggle-reference');
    const reference = rice.getByLabel('菜品 1 每100g热量下限', { exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAccessibleName('展开菜品 1 每 100 g 营养参考');
    await expect(reference).toHaveCount(0);
    await ensureDishReferenceExpanded(page, 1);
    for (const name of ['热量', '蛋白质', '碳水', '脂肪']) {
      for (const bound of ['下限', '上限']) await expect(rice.getByLabel(`菜品 1 每100g${name}${bound}`, { exact: true })).toBeVisible();
    }
    const method = rice.getByLabel('菜品 1 做法', { exact: true });
    const quantity = portionQuantity(page);
    expect(await method.evaluate((node, target) => Boolean(node.compareDocumentPosition(target as Node) & Node.DOCUMENT_POSITION_FOLLOWING), await quantity.elementHandle())).toBe(true);
    expect(await quantity.evaluate((node, target) => Boolean(node.compareDocumentPosition(target as Node) & Node.DOCUMENT_POSITION_FOLLOWING), await reference.elementHandle())).toBe(true);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    for (const grams of [50, 100, 150, 200, 300]) {
      await rice.getByRole('button', { name: `${grams} g`, exact: true }).click();
      await expect(quantity).toHaveValue(String(grams));
      await expect(page.getByTestId('review-dish-1-preview')).toContainText(`${grams * 2} kcal`);
    }
    await rice.getByRole('button', { name: '1 份', exact: true }).click();
    await expect(rice.getByLabel('菜品 1 食用份数', { exact: true })).toHaveValue('1');
    await expect(page.getByTestId('review-dish-1-preview')).toContainText('200 kcal');
    await expect(other.getByRole('button', { name: '1 份', exact: true })).toHaveCount(0);
    await expect(other.getByRole('button', { name: '家用份数', exact: true })).toHaveCount(0);
    await rice.getByRole('button', { name: '150 g', exact: true }).click();
    await other.getByRole('button', { name: '50 g', exact: true }).click();
    const total = page.getByTestId('review-nutrition-preview');
    await expect(total).toContainText('热量 约 350 kcal');
    await expect(total).toContainText('碳水 约 32.5 g');
    const footerTop = (await total.boundingBox())!.y;
    await other.scrollIntoViewIfNeeded();
    expect((await total.boundingBox())!.y).toBe(footerTop);
    await expect(total).toBeInViewport();
    await expectPortionNoOverflow(page);
    await quantity.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`portion-first-${mode}.png`) });
    await portionReview(page).getByRole('button', { name: '确认并保存', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const meal = (await stored(page)).data.meals[0];
    const final = meal.analyses.at(-1);
    expect(meal.foodName).toBe('熟米饭、鸡肉西兰花');
    expect(final.model).toBe('local/meal-review');
    expect(final.analysis).toMatchObject({ calories: { min: 350, max: 350 }, protein: { min: 25, max: 25 }, carbs: { min: 32.5, max: 32.5 }, fat: { min: 9, max: 9 } });
    expect(final.analysis.components.map((component: any) => component.userQuantity.amount)).toEqual([150, 50]);
    expect(meal.analyses[0].analysis.components.every((component: any) => component.userQuantity === null)).toBe(true);
    expect(provider.responses()).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test('暂不能计算时说明缺项，返回主表单展示琥珀待确认预览且直接保存不自动确认', async ({ page }) => {
  const errors = capturePortionErrors(page);
  await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, { components: [portionDish('熟米饭')], uncertainty: [] }) });
  await openPortionMeal(page);
  await uploadPortionPhoto(page);
  const toggle = page.getByTestId('review-dish-1-toggle-reference');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await portionQuantity(page).fill('1.');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('review-dish-1-preview')).toContainText('实际食用数量请填写大于 0 且不超过 100000 的完整数字');
  await expect(page.getByTestId('review-nutrition-preview')).toContainText('暂无法计算本餐营养，请检查菜品预览。');
  await portionQuantity(page).fill('');
  await expect(page.getByTestId('review-dish-1-preview')).toContainText('填写食用量后预览');
  await page.getByTestId('review-dish-1').getByRole('button', { name: '150 g', exact: true }).click();
  await portionReview(page).getByRole('button', { name: '返回饮食', exact: true }).click();
  await expect(page.getByTestId('meal-pending-names')).toHaveText('熟米饭');
  await expect(page.getByTestId('meal-pending-nutrition')).toContainText('300 kcal');
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('热量 kcal', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: '直接填入本餐', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '去核对明细', exact: true })).toBeEnabled();
  await savePortionMeal(page);
  const meal = (await stored(page)).data.meals[0];
  expect(meal.analyses.at(-1).model).toBe('mock-model');
  expect(meal.analyses.at(-1).analysis.calories).toBeNull();
  expect(meal.analyses.at(-1).analysis.components[0].userQuantity).toBeNull();
  expect(meal.analyses.some((version: any) => version.model === 'local/meal-review' && version.analysis.calories?.min === 300)).toBe(true);
  expect(errors).toEqual([]);
});

test('待确认结果可直接填入本餐，也可回核对明细；分析期间顶部保存禁用', async ({ page }) => {
  let release: (() => void) | undefined;
  let hold = false;
  const provider = await installMockAiProvider(page, { onResponse: async (route) => {
    if (hold) await new Promise<void>((resolve) => { release = resolve; });
    await fulfillProviderResponse(route, { components: [portionDish('熟米饭')], uncertainty: [] }).catch(() => undefined);
  } });
  await openPortionMeal(page);
  await uploadPortionPhoto(page);
  await portionQuantity(page).fill('150');
  await portionReview(page).getByRole('button', { name: '返回饮食', exact: true }).click();
  await page.getByRole('button', { name: '去核对明细', exact: true }).click();
  await expect(portionQuantity(page)).toHaveValue('150');
  await portionReview(page).getByRole('button', { name: '返回饮食', exact: true }).click();
  await page.getByRole('button', { name: '直接填入本餐', exact: true }).click();
  await expect(portionReview(page)).toHaveCount(0);
  await expect(page.getByTestId('meal-pending-analysis')).toHaveCount(0);
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('熟米饭');
  await expect(page.getByTestId('meal-nutrition-calories')).toContainText('300');
  hold = true;
  await page.getByRole('button', { name: '重新识别照片', exact: true }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await expect(page.getByRole('dialog').getByRole('button', { name: '保存', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '取消照片分析', exact: true }).click();
  release!();
  await expect(page.getByRole('dialog').getByRole('button', { name: '保存', exact: true })).toBeEnabled();
  await savePortionMeal(page);
  expect((await stored(page)).data.meals[0].analyses.at(-1).analysis.calories).toEqual({ min: 300, max: 300 });
  expect(provider.responses()).toHaveLength(2);
});

test('确认并保存可等待修改后菜品的 AI 复核，再保存当前数量和全部历史', async ({ page }) => {
  let count = 0;
  const provider = await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, {
    components: [++count === 1 ? portionDish('熟米饭') : portionDish('豆香炖饭', pointRanges(300, 15, 30, 7))], uncertainty: [],
  }) });
  await openPortionMeal(page);
  await uploadPortionPhoto(page);
  await portionQuantity(page).fill('123');
  await page.getByLabel('菜品 1 名称', { exact: true }).fill('豆香炖饭');
  await portionReview(page).getByRole('button', { name: '确认并保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const meal = (await stored(page)).data.meals[0];
  expect(meal.foodName).toBe('豆香炖饭');
  expect(meal.analyses.at(-1).analysis.calories).toEqual({ min: 369, max: 369 });
  expect(meal.analyses.at(-1).analysis.components[0].userQuantity.amount).toBe(123);
  expect(meal.analyses.filter((version: any) => version.model === 'mock-model')).toHaveLength(2);
  expect(provider.responses()).toHaveLength(2);
});

test('今天补录入口直接打开本地食用量，确认并保存保留旧记录的原始历史且不请求 AI', async ({ page }) => {
  const provider = await installMockAiProvider(page);
  const initial = savedMeal();
  await openCompletion(page, initial);
  await expect(portionReview(page)).toBeVisible();
  await expect(portionQuantity(page)).toHaveValue('');
  expect((await stored(page)).data.meals[0]).toMatchObject(initial);
  await page.getByTestId('review-dish-1').getByRole('button', { name: '150 g', exact: true }).click();
  await portionReview(page).getByRole('button', { name: '确认并保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const final = (await stored(page)).data.meals[0];
  expect(final.revision).toBe(2);
  expect(final.analyses[0]).toMatchObject(initial.analyses![0]);
  expect(final.analyses.at(-1).analysis.calories).toEqual({ min: 300, max: 300 });
  expect(provider.responses()).toHaveLength(0);
});

test('今天补录入口没有菜品时直接展示四项营养而不改原草稿', async ({ page }) => {
  const provider = await installMockAiProvider(page);
  const initial = savedMeal(false);
  const draft = {
    occurredAt: '2026-11-30 12:00', mealType: '午餐', foodName: initial.foodName, foodNameSource: 'user',
    portion: '', note: '未保存的原备注', beforeImageUris: [], remaining: '',
    calories: '', protein: '', carbs: '', fat: '', analysisDraft: createMealAnalysisDraft(initial),
  };
  await openCompletion(page, initial, { [`meal-${initial.id}`]: draft });
  await expect(portionReview(page)).toHaveCount(0);
  await expect(page.getByTestId('meal-completion-nutrition')).toBeVisible();
  for (const label of ['热量 kcal', '蛋白质 g', '碳水 g', '脂肪 g']) {
    const field = page.getByLabel(label, { exact: true });
    await expect(field).toBeEditable();
    const bounds = await field.boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThan(page.viewportSize()!.height);
  }
  await expect(page.getByLabel('备注（可选）', { exact: true })).toHaveValue(draft.note);
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  expect((await stored(page)).drafts[`meal-${initial.id}`]).toEqual(draft);
  expect((await stored(page)).data.meals[0]).toMatchObject(initial);
  expect(provider.responses()).toHaveLength(0);
});

test('今天补录入口优先恢复待确认的编辑草稿，打开不请求 AI', async ({ page }) => {
  const provider = await installMockAiProvider(page);
  const initial = savedMeal(false);
  const draft = {
    occurredAt: '2026-11-30 12:00', mealType: '午餐', foodName: initial.foodName, foodNameSource: 'user',
    portion: '', note: '未保存的原备注', beforeImageUris: [], remaining: '',
    calories: '', protein: '', carbs: '', fat: '', analysisDraft: createMealAnalysisDraft(initial),
  };
  const result = { model: 'fixture/model', createdAt: initial.createdAt, analysis: source() };
  const rows = createMealReviewRows(result.analysis).map((row) => updateMealReviewRow(row, { quantity: '187' }));
  const pending = { ...draft, analysisDraft: { ...createMealAnalysisDraft(initial), review: {
    result, rows, note: '待确认的复核备注', mainNote: draft.note, status: '待核对草稿', pending: true,
  } } };
  await openCompletion(page, initial, { [`meal-${initial.id}`]: pending });
  await expect(portionReview(page)).toBeVisible();
  await expect(portionQuantity(page)).toHaveValue('187');
  await expect(page.getByLabel('补充说明（用于复核）', { exact: true })).toHaveValue('待确认的复核备注');
  expect((await stored(page)).data.meals[0]).toMatchObject(initial);
  expect(provider.responses()).toHaveLength(0);
});
