import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseBackupArchive } from '../src/backup';
import { APPEARANCE_KEY, serializeAppearance } from '../src/appearance';
import {
  configureMockAi,
  fulfillProviderJson,
  fulfillProviderResponse,
  installMockAiProvider,
  MOCK_AI_MODEL,
  openAiSettings,
} from './helpers/mock-ai-provider';
import { capturePortionErrors, pointRanges, portionDish, portionPng } from './helpers/meal-estimated-portion';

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
  await bwToggle.click();
  await expect(trainingDialog.getByLabel('动作1 每组重量', { exact: true })).toHaveValue('自重');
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

for (const mode of ['light', 'dark'] as const) {
  test(`Wave 2 (${mode}): Snap-and-go async background meal analysis, auto-estimate credit, audit preservation, and failure retry`, async ({ page }, info) => {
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
              portionDish('熟米饭', pointRanges(130, 2.7, 28.2, 0.3), '蒸煮', 0.5),
              portionDish('香煎鸡胸肉', pointRanges(165, 31, 0, 3.6), '少油煎', 0.5),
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
          components: [portionDish('清炒西兰花', pointRanges(55, 4, 6, 2), '少油炒', 1)],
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
    await page.getByLabel('备注（可选）', { exact: true }).fill('米饭吃了一半，少油煎鸡胸');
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

    // 4) Resolve mock AI -> Today auto-credits estimated calories/macros & shows toast with 去微调
    allowFirstResolve?.();
    await expect(page.getByTestId('today-background-meals')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('app-toast')).toContainText('识别完成');
    await expect(page.getByTestId('app-toast')).toContainText('去微调');
    // Today nutrition card is no longer 未知
    await expect(page.getByTestId('today-nutrition')).not.toContainText('未知\nkcal');
    await expect(page.getByTestId('today-nutrition')).toContainText('有营养估算 1 餐');
    await expect(page.getByTestId('today-timeline')).toContainText('熟米饭');
    await page.waitForTimeout(450);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: info.outputPath(`08-today-bg-completed-${mode}.png`), fullPage: true });

    // Confirm sent note reached AI
    expect(provider.responses()[0]?.record?.data?.note).toContain('米饭吃了一半');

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
    await expect(page.getByTestId('today-nutrition')).toContainText('有营养估算 2 餐');

    // 6) Export backup & verify both raw AI snapshot and local auto-estimated snapshot are preserved
    const archive = await exportBackup(page);
    const firstMeal = archive.data.meals.find((m) => m.foodName.includes('熟米饭'));
    expect(firstMeal).toBeDefined();
    expect(firstMeal!.analyses?.some((a) => a.model === MOCK_AI_MODEL)).toBe(true);
    const localEstimate = firstMeal!.analyses?.find((a) => a.model === 'local/meal-review');
    expect(localEstimate).toBeDefined();
    expect(localEstimate!.analysis.calories?.min).toBeGreaterThan(0);

    // Filter only the intentional mock HTTP 500 injected above for retry testing.
    expect(errors.filter((e) => !e.includes('status of 500'))).toEqual([]);
  });
}
