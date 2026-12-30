import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseBackupArchive } from '../src/backup';
import { APPEARANCE_KEY, serializeAppearance } from '../src/appearance';
import { mealNutritionStatus } from '../src/domain';
import { nutritionInput } from './helpers/meal-nutrition';
import { adaptFrontendMealRecognition, calculateMealNutrition } from '../shared/nutrition.mjs';
import { buildMealReviewAnalysis, createMealReviewRows } from '../src/meal-review';
import { mealAnalysisSchema } from '../src/nutrition-schema';
import type { MealRecord } from '../src/types';
import {
  configureMockAi,
  fulfillProviderJson,
  fulfillProviderResponse,
  installMockAiProvider,
  MOCK_AI_MODEL,
  openAiSettings,
} from './helpers/mock-ai-provider';
import { capturePortionErrors, expectPortionTotals, pointRanges, portionDish, portionPng, restorePortionMeals } from './helpers/meal-estimated-portion';

test.use({ storageState: { cookies: [], origins: [] } });

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

async function exportBackup(page: Page) {
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByText('导出完整备份', { exact: true }).click();
  const download = await downloading;
  const bytes = new Uint8Array(await readFile((await download.path())!));
  return parseBackupArchive(bytes);
}

test('Wave 1: AI presets, folded advanced settings, per-host consent memory, auto-dismissing Toast, AI summary delete', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = capturePortionErrors(page);
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.accept();
  });

  let summaryCount = 0;
  await installMockAiProvider(page, {
    onResponse: async (route) => {
      summaryCount += 1;
      await fulfillProviderResponse(route, { text: `AI 综合总结版本 ${summaryCount}：今日饮食记录完整。` });
    },
  });

  await page.goto('/');

  // 1) AI Presets + folded advanced settings + no third-party default URL
  const dialog = await openAiSettings(page, { expandAdvanced: false });
  await expect(dialog.getByLabel('API 地址', { exact: true })).toHaveValue('');
  await expect(dialog.getByTestId('ai-advanced-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog.getByTestId('ai-advanced-settings')).toHaveCount(0);

  await dialog.getByTestId('ai-preset-openai').click();
  await expect(dialog.getByLabel('API 地址', { exact: true })).toHaveValue('https://api.openai.com/v1');
  await expect(dialog.getByTestId('ai-preset-hint')).toBeVisible();
  await expect(dialog.getByTestId('ai-advanced-toggle')).toHaveAttribute('aria-expanded', 'false');

  await dialog.getByTestId('ai-preset-siliconflow').click();
  await expect(dialog.getByLabel('API 地址', { exact: true })).toHaveValue('https://api.siliconflow.cn/v1');
  await expect(dialog.getByTestId('ai-advanced-toggle')).toContainText('Chat Completions');

  await dialog.getByTestId('ai-advanced-toggle').click();
  await expect(dialog.getByTestId('ai-advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByTestId('ai-advanced-settings')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('01-ai-presets-and-advanced.png'), fullPage: true });
  await dialog.getByLabel('关闭', { exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Configure mock AI for consent & summary verification
  await configureMockAi(page);

  // 2) Auto-dismissing Toast after routine save
  await page.getByText('记饮食', { exact: true }).click();
  await page.getByLabel('食物名称', { exact: true }).fill('水煮蛋');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('app-toast')).toBeVisible();
  await expect(page.getByTestId('app-toast')).toContainText('水煮蛋');
  // Wait for auto-dismiss without clicking anything
  await expect(page.getByTestId('app-toast')).toHaveCount(0, { timeout: 8000 });

  // 3) Per-host consent memory: 1st request prompts once, 2nd request to same host skips prompt
  const deleteButtons = page.locator('[data-testid^="delete-ai-summary-"]');
  const beforeFirstSummary = dialogs.length;
  await page.getByRole('button', { name: '请求 AI 综合分析', exact: true }).click();
  await expect(deleteButtons).toHaveCount(1, { timeout: 15_000 });
  expect(dialogs.length).toBe(beforeFirstSummary + 1);
  expect(dialogs[dialogs.length - 1]).toContain('provider.example');
  // Expand the first summary to verify AI text rendered
  await page.getByRole('button', { name: /^AI 总结 / }).first().click();
  await expect(page.getByText('AI 综合总结版本 1：今日饮食记录完整。')).toBeVisible();

  const afterFirstSummary = dialogs.length;
  await page.getByRole('button', { name: '请求 AI 综合分析', exact: true }).click();
  await expect(deleteButtons).toHaveCount(2, { timeout: 15_000 });
  expect(dialogs.length).toBe(afterFirstSummary);

  // 4) Settings consent controls: remembered host displayed + toggling ask-every-time works
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await expect(page.getByTestId('settings-clear-ai-consent')).toBeVisible();
  await expect(page.getByTestId('settings-clear-ai-consent')).toContainText('provider.example');
  await page.waitForTimeout(500);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('02-settings-consent-and-units.png'), fullPage: true });

  await page.getByTestId('settings-ai-ask-every-time').click();
  await expect(page.getByTestId('settings-ai-ask-every-time')).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('tab', { name: '今天', exact: true }).click();

  const beforeAskEveryTime = dialogs.length;
  await page.getByRole('button', { name: '请求 AI 综合分析', exact: true }).click();
  await expect(deleteButtons).toHaveCount(3, { timeout: 15_000 });
  expect(dialogs.length).toBe(beforeAskEveryTime + 1);

  // 5) AI Summary single delete: deletes one AI summary without touching local summary or records
  await deleteButtons.first().click();
  await expect(deleteButtons).toHaveCount(2);
  await expect(page.getByTestId('today-timeline').getByText('水煮蛋', { exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});

test('Wave 1: Weight unit 斤/lb display & input with canonical kg storage + Training quick 自重 toggle', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = capturePortionErrors(page);
  page.on('dialog', (dialog) => { void dialog.accept(); });

  await page.goto('/');

  // 1) Switch weight unit to 斤 in Settings
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  await page.getByTestId('settings-weight-unit-jin').click();
  await expect(page.getByTestId('settings-weight-unit-jin')).toHaveAttribute('aria-checked', 'true');

  // 2) Record weight in 斤 via Me -> WeightForm
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '记体重', exact: true }).click();
  const weightDialog = page.getByRole('dialog');
  await expect(weightDialog.getByTestId('weight-unit-jin')).toHaveAttribute('aria-checked', 'true');
  await weightDialog.getByLabel('体重（斤）', { exact: true }).fill('139.6');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('03-weight-form-jin.png'), fullPage: true });
  await weightDialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(weightDialog).toHaveCount(0);
  await expect(page.getByTestId('app-toast')).toContainText('139.6 斤');

  // Verify Me, Trends, and Today all show 139.6 斤
  await expect(page.getByText(/139\.6 斤/).first()).toBeVisible();
  await page.getByRole('tab', { name: '趋势', exact: true }).click();
  await expect(page.getByText(/139\.6 斤/).first()).toBeVisible();
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await expect(page.getByTestId('today-weight-value')).toContainText('139.6 斤');

  // 3) Training quick 自重 toggle: works for non-default exercises without typing fake 1kg
  await page.getByText('记训练', { exact: true }).click();
  const trainingDialog = page.getByRole('dialog');
  await trainingDialog.getByRole('button', { name: '选择动作1', exact: true }).click();
  await trainingDialog.getByRole('button', { name: '深蹲', exact: true }).click();
  const bwToggle = trainingDialog.getByTestId('training-bodyweight-toggle-1');
  await expect(bwToggle).toBeVisible();
  await expect(bwToggle.getByText('自重', { exact: true })).toBeVisible();
  await bwToggle.click();
  const setWeight = trainingDialog.getByLabel('动作1 每组重量', { exact: true });
  await expect(setWeight).toHaveValue('自重');
  await expect(bwToggle.getByText('改填重量', { exact: true })).toBeVisible();
  await expect(bwToggle).toHaveAccessibleName('动作1 自重模式');
  await bwToggle.click();
  await expect(bwToggle.getByText('自重', { exact: true })).toBeVisible();
  await expect(setWeight).toBeEditable();
  await bwToggle.click();
  await trainingDialog.getByLabel('动作1 每组次数', { exact: true }).fill('15');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('04-training-bodyweight.png'), fullPage: true });
  await trainingDialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(trainingDialog).toHaveCount(0);

  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath('05-today-weight-jin-and-timeline.png'), fullPage: true });

  // 4) Export backup and verify canonical kg weight & bodyweight training record
  const archive = await exportBackup(page);
  expect(archive.data.weights).toHaveLength(1);
  expect(archive.data.weights![0].weightKg).toBe(69.8);
  expect(archive.data.trainings).toHaveLength(1);
  expect(archive.data.trainings[0].sets[0].weight).toBe(0);
  expect(archive.data.trainings[0].exercises?.[0]?.weightBasis ?? archive.data.trainings[0].weightBasis).toBe('bodyweight');

  expect(errors).toEqual([]);
});

test('从餐食草稿打开 AI 设置并关闭后，恢复同一份照片、菜名和备注', async ({ page }) => {
  await page.goto('/');
  await page.getByText('记饮食', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByText('选择照片', { exact: true }).click();
  await (await chooser).setFiles({ name: 'draft.png', mimeType: 'image/png', buffer: portionPng });
  const photo = dialog.getByTestId('meal-before-photos').getByLabel('餐前照片', { exact: true });
  await expect(photo).toBeVisible();
  const foodName = dialog.getByLabel('食物名称', { exact: true });
  const note = dialog.getByLabel('备注（可选）', { exact: true });
  await foodName.fill('回跳草稿鸡肉饭');
  await note.fill('少油，少盐');
  await dialog.getByTestId('meal-open-ai-settings').click();
  await expect(dialog.getByLabel('API 地址', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog.getByText('记录饮食', { exact: true })).toBeVisible();
  await expect(foodName).toHaveValue('回跳草稿鸡肉饭');
  await expect(note).toHaveValue('少油，少盐');
  await expect(photo).toBeVisible();
});

test('再吃一次按时间去重，只复用手填或克数已核对的营养', async ({ page }) => {
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.clock.setFixedTime(new Date('2026-12-30T04:20:00Z'));
  const records = ['午餐（AI 识别中…）', '晚餐（待识别）', ' Tofu Bowl ', '手填鸡肉', '未核对炒菜',
    '营养未知的汤', 'tofu bowl', '紫薯', '超过五条的燕麦'].map((foodName, index): MealRecord => {
    const at = `2026-12-${29 - index}T04:00:00.000Z`;
    return { id: `repeat-${index}`, type: 'meal', createdAt: at, occurredAt: at, mealType: '晚餐',
      foodName, source: 'manual', portion: `份量 ${index}`, note: `备注 ${index}`, estimateStatus: 'unknown' };
  });
  const manual = records[3];
  manual.estimateStatus = 'estimated';
  manual.estimate = { calories: 250, protein: 20, carbs: 25, fat: 8 };
  const per100g = pointRanges();
  for (const [meal, origin] of [[records[2], 'user'], [records[4], 'estimated'], [records[7], 'user']] as const) {
    const components = [portionDish(meal.foodName.trim(), per100g)];
    if (meal === records[7]) components.push(portionDish('配菜', per100g, '蒸煮', 'vegetable'));
    const base = mealAnalysisSchema.parse(calculateMealNutrition(
      adaptFrontendMealRecognition({ components, uncertainty: [] }),
      undefined, { mode: 'ai-per100g-v3', provenance: { model: MOCK_AI_MODEL, createdAt: meal.createdAt } },
    ));
    const rows = createMealReviewRows(base).map((row, index) => index === 0 ? { ...row, quantity: '150', quantityOrigin: origin } : row);
    const analysis = buildMealReviewAnalysis(base, rows);
    meal.analyses = [{ id: `${meal.id}-analysis`, sourceVersion: 1, createdAt: meal.createdAt, model: 'local/meal-review', analysis }];
  }
  await restorePortionMeals(page, [...records].reverse());
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByText('记饮食', { exact: true }).click();
  const strip = page.getByTestId('meal-repeat-strip');
  await expect(strip.getByRole('button')).toHaveText(['Tofu Bowl', '手填鸡肉', '未核对炒菜', '营养未知的汤', '紫薯']);

  const time = page.getByLabel('发生时间（YYYY-MM-DD HH:mm）', { exact: true });
  await expect(time).toHaveValue('2026-12-30 12:20');
  const note = page.getByLabel('备注（可选）', { exact: true });
  await strip.getByRole('button', { name: '再吃一次：手填鸡肉', exact: true }).click();
  await expectPortionTotals(page, pointRanges(250, 20, 25, 8));
  await expect(note).toHaveValue('备注 3');
  await note.fill('本次备注');
  await page.getByRole('dialog').getByRole('button', { name: '早餐', exact: true }).click();
  await strip.getByRole('button', { name: '再吃一次：未核对炒菜', exact: true }).click();
  await expectPortionTotals(page, null);
  await expect(strip).toContainText('原记录克数尚未核对');
  await expect(page.getByLabel('食物名称', { exact: true })).toHaveValue('未核对炒菜');
  await expect(note).toHaveValue('本次备注');
  await strip.getByRole('button', { name: '再吃一次：营养未知的汤', exact: true }).click();
  await expectPortionTotals(page, null);
  await expect(strip).toContainText('原记录没有营养值');
  await strip.getByRole('button', { name: '再吃一次：紫薯', exact: true }).click();
  await expectPortionTotals(page, null);
  await expect(strip).toContainText('原记录有菜品未计入');

  await strip.getByRole('button', { name: '再吃一次：Tofu Bowl', exact: true }).click();
  await expectPortionTotals(page, pointRanges(300, 15, 30, 7.5));
  await expect(strip).toContainText('已复用 2026-12-27 记录的营养值（参考来自 AI，克数已核对）');
  await expect(time).toHaveValue('2026-12-30 12:20');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const archive = await exportBackup(page);
  const repeated = archive.data.meals.find((item) => !records.some(({ id }) => item.id === id));
  expect(repeated).toMatchObject({ foodName: 'Tofu Bowl', mealType: '早餐', portion: '份量 2', note: '本次备注',
    occurredAt: '2026-12-30T04:20:00.000Z' });
  expect(repeated?.estimate).toBeUndefined();
  expect(repeated?.analyses?.at(-1)?.analysis).toMatchObject({ ...pointRanges(300, 15, 30, 7.5) });
  expect(repeated?.analyses?.at(-1)?.analysis.advice).toContain('复用自 2026-12-27 记录（营养参考来自 AI，原记录克数已核对）');
});

test('后台识别保留已填的营养区间，并将菜品识别保存为参考', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => { dialogs.push(dialog.message()); void dialog.accept(); });
  await installMockAiProvider(page, { onResponse: async (route) => fulfillProviderResponse(route, {
    components: [portionDish('熟米饭')], uncertainty: [],
  }) });
  await page.goto('/');
  await configureMockAi(page);
  await page.getByText('记饮食', { exact: true }).click();
  await page.getByLabel('食物名称', { exact: true }).fill('自填营养鸡肉饭');
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('选择照片', { exact: true }).click();
  await (await chooser).setFiles({ name: 'manual-nutrition.png', mimeType: 'image/png', buffer: portionPng });
  await (await nutritionInput(page, '热量 kcal')).fill('314～360');
  await (await nutritionInput(page, '蛋白质 g')).fill('20～25');
  await page.getByTestId('meal-save-and-analyze').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(dialogs.some((message) => message.includes('已填写的营养数据会保留，AI 识别结果将保存为参考。'))).toBe(true);
  const toast = page.getByTestId('app-toast');
  await expect(toast).toContainText('「自填营养鸡肉饭」已完成 AI 菜品识别，已保留你填写的营养数据。');
  await expect(toast.getByRole('button', { name: '去查看', exact: true })).toBeVisible();
  const archive = await exportBackup(page);
  const meal = archive.data.meals[0];
  expect(meal.analyses?.find((version) => version.model === MOCK_AI_MODEL)?.analysis.components?.[0].label).toBe('熟米饭');
  expect(meal.analyses?.at(-1)?.analysis).toMatchObject({ calories: { min: 314, max: 360 }, protein: { min: 20, max: 25 } });
});

for (const mode of ['light', 'dark'] as const) {
  test(`Wave 2 (${mode}): Snap-and-go background meal analysis, suggested portions, audit preservation, and failure retry`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const errors = capturePortionErrors(page);
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
      key: APPEARANCE_KEY,
      value: serializeAppearance(mode),
    });

    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.accept();
    });

    let releaseFirst: () => void = () => undefined;
    const firstReached = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let allowFirstResolve: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => {
      allowFirstResolve = resolve;
    });
    let callIndex = 0;

    const provider = await installMockAiProvider(page, {
      onResponse: async (route) => {
        callIndex += 1;
        if (callIndex === 1) {
          releaseFirst?.();
          await firstGate;
          await fulfillProviderResponse(route, {
            components: [
              portionDish('熟米饭', pointRanges(130, 2.7, 28.2, 0.3), '蒸煮', 'staple'),
              portionDish('香煎鸡胸肉', pointRanges(165, 31, 0, 3.6), '少油煎', 'main_dish'),
            ],
            uncertainty: [],
          });
          return;
        }
        if (callIndex === 2) {
          await fulfillProviderJson(route, { error: { message: 'Upstream busy' } }, 500);
          return;
        }
        await fulfillProviderResponse(route, {
          components: [portionDish('清炒西兰花', pointRanges(55, 4, 6, 2), '少油炒', 'vegetable')],
          uncertainty: [],
        });
      },
    });

    await page.goto('/');
    await configureMockAi(page);

    // 1) Open meal form and pick photo -> stays on form with NO consent dialog!
    const dialogsBeforePick = dialogs.length;
    await page.getByText('记饮食', { exact: true }).click();
    const chooser1 = page.waitForEvent('filechooser');
    await page.getByText('选择照片', { exact: true }).click();
    await (await chooser1).setFiles({ name: 'lunch-snap.png', mimeType: 'image/png', buffer: portionPng });
    expect(dialogs.length).toBe(dialogsBeforePick);
    await expect(page.getByTestId('meal-quick-ai-panel')).toBeVisible();
    await expect(page.getByTestId('meal-save-and-analyze')).toBeVisible();
    await expect(page.getByTestId('meal-analyze-now')).toBeVisible();

    // Add 1-sentence description
    await page.getByLabel('备注（可选）', { exact: true }).fill('蒸米饭，少油煎鸡胸');
    await expectNoHorizontalOverflow(page);
    if (mode === 'light') {
      await page.screenshot({ path: info.outputPath('06-meal-quick-snap-and-go.png'), fullPage: true });
    }

    // 2) Tap 保存并后台识别 -> 1st consent prompt -> form closes immediately!
    await page.getByTestId('meal-save-and-analyze').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(dialogs.length).toBe(dialogsBeforePick + 1);
    await firstReached;

    // 3) Today shows background analyzing queue and does NOT complain in incomplete meals
    await expect(page.getByTestId('today-background-meals')).toBeVisible();
    await expect(page.locator('[data-testid^="today-meal-analyzing-"]')).toHaveCount(1);
    await expect(page.getByTestId('today-incomplete-meals')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    if (mode === 'light') {
      await page.screenshot({ path: info.outputPath('07-today-bg-analyzing.png'), fullPage: true });
    }

    // 4) Show estimated nutrition and prompt the user to verify their actual portions.
    allowFirstResolve?.();
    await expect(page.getByTestId('today-background-meals')).toHaveCount(0, { timeout: 15_000 });
    const completionToast = page.getByTestId('app-toast');
    await expect(completionToast).toContainText('按常规份量预填');
    await expect(completionToast).toContainText('核对实际克数后计入达标判断');
    await expect(completionToast.getByRole('button', { name: '去核对', exact: true })).toBeVisible();
    const kcal = page.getByTestId('today-nutrition').getByRole('progressbar').getByText(/^[1-9]\d*$/);
    const suggested = page.getByTestId('today-suggested-notice');
    await expect(kcal).toBeVisible();
    await expect(suggested).toHaveAccessibleName(/核对.*熟米饭.*食用量/);
    await expect(page.getByTestId('today-timeline')).toContainText('熟米饭');
    await page.waitForTimeout(450);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: info.outputPath(`08-today-bg-completed-${mode}.png`), fullPage: true });

    // Confirm sent note reached AI
    expect(provider.responses()[0]?.record?.data?.note).toContain('蒸米饭，少油煎鸡胸');

    const pending = page.getByTestId('today-incomplete-meals');
    await pending.getByRole('button', { name: /核对.*熟米饭/ }).click();
    const review = page.getByTestId('ai-meal-review');
    const preview = review.getByTestId('review-nutrition-preview');
    for (const index of [1, 2]) {
      await expect(preview).toContainText(`仍有 ${3 - index} 道估计量未核对，保存后继续待核对`);
      const quantity = review.getByLabel(`菜品 ${index} 食用量`, { exact: true });
      const originalGrams = await quantity.inputValue();
      expect(Number(originalGrams)).toBeGreaterThan(0);
      const confirm = review.getByTestId(`review-dish-${index}-confirm-quantity`);
      await expect(confirm).toHaveAccessibleName(`确认菜品 ${index} 克数无误`);
      await confirm.click();
      await expect(quantity).toHaveValue(originalGrams);
      await expect(confirm).toHaveCount(0);
      await expect(review.getByTestId(`review-dish-${index}-mult-1`)).toHaveAccessibleName(`恢复 1 倍（${originalGrams} g）`);
    }
    await expect(preview).not.toContainText('估计量未核对');
    await review.getByRole('button', { name: '确认并保存', exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(pending).toHaveCount(0);
    await expect(suggested).toHaveCount(0);

    // 5) Failure & Retry without re-prompting consent (same host remembered!)
    const dialogsBeforeSecond = dialogs.length;
    await page.getByText('记饮食', { exact: true }).click();
    const chooser2 = page.waitForEvent('filechooser');
    await page.getByText('选择照片', { exact: true }).click();
    await (await chooser2).setFiles({ name: 'dinner-snap.png', mimeType: 'image/png', buffer: portionPng });
    await page.getByTestId('meal-save-and-analyze').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(dialogs.length).toBe(dialogsBeforeSecond);

    // 2nd call fails -> Today displays retry action
    const retryBtn = page.locator('[data-testid^="today-meal-retry-"]');
    await expect(retryBtn).toHaveCount(1, { timeout: 15_000 });
    await retryBtn.first().click();

    // 3rd call succeeds -> queue clears and 2 meals have nutrition estimates
    await expect(page.getByTestId('today-background-meals')).toHaveCount(0, { timeout: 15_000 });
    await expect(suggested).toHaveAccessibleName(/核对.*清炒西兰花.*食用量/);
    const displayedKcal = Number(await kcal.textContent());

    // 6) Export backup & verify both raw AI snapshot and local auto-estimated snapshot are preserved
    const archive = await exportBackup(page);
    expect(archive.data.meals).toHaveLength(2);
    expect(new Set(archive.data.meals.map(({ id }) => id)).size).toBe(2);
    let minimum = 0;
    let maximum = 0;
    for (const meal of archive.data.meals) {
      expect(meal.analyses?.at(-1)?.sourceVersion).toBe(meal.revision ?? 1);
      const calories = mealNutritionStatus(meal).calories;
      expect(calories).not.toBeNull();
      expect(Number.isFinite(calories?.min) && Number.isFinite(calories?.max)).toBe(true);
      expect(calories!.min).toBeGreaterThan(0);
      expect(calories!.max).toBeGreaterThanOrEqual(calories!.min);
      minimum += calories!.min;
      maximum += calories!.max;
    }
    expect(displayedKcal).toBe(Math.round(minimum + (maximum - minimum) / 2));
    const firstMeal = archive.data.meals.find((m) => m.foodName.includes('熟米饭'));
    expect(firstMeal).toBeDefined();
    expect(firstMeal!.analyses?.some((a) => a.model === MOCK_AI_MODEL)).toBe(true);
    const localEstimate = firstMeal!.analyses?.find((a) => a.model === 'local/meal-review');
    expect(localEstimate).toBeDefined();
    expect(localEstimate!.analysis.calories?.min).toBeGreaterThan(0);
    expect(firstMeal!.analyses?.at(-1)?.analysis.components?.map((dish) => dish.userQuantity?.origin)).toEqual(['user', 'user']);

    // Filter only the intentional mock HTTP 500 injected above for retry testing.
    expect(errors.filter((e) => !e.includes('status of 500'))).toEqual([]);
  });
}
