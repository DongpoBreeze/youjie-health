import { expect, test, type Page } from '@playwright/test';
import type { AppData } from '../src/types';
import { configureMockAi, fulfillProviderResponse, installMockAiProvider } from './helpers/mock-ai-provider';

const today = '2026-11-30';
const savedLabel = `AI 总结 · ${today} · 已保存`;

// Every case owns a fresh browser context; no desktop profile or real provider is used.
test.use({ storageState: { cookies: [], origins: [] } });

async function prepare(page: Page, baseURL: string | undefined, markdown: string) {
  expect(baseURL).toBeTruthy();
  const origin = new URL(baseURL!).origin;
  expect(new URL(origin).hostname).toMatch(/^(localhost|127\.0\.0\.1|\[::1\])$/);
  const externalRequests: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => { void dialog.accept(); });
  // Registered first so the standard mock-provider route takes precedence.
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin === origin) await route.continue();
    else {
      externalRequests.push(route.request().url());
      await route.abort();
    }
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const provider = await installMockAiProvider(page, {
    onResponse: async (route, request) => {
      expect(request.record?.kind).toBe('summary');
      await held;
      await fulfillProviderResponse(route, { text: markdown });
    },
  });
  await page.clock.setFixedTime(new Date(`${today}T04:00:00.000Z`));
  await page.goto('/');
  await configureMockAi(page);
  return { provider, release, errors, externalRequests };
}

async function openRecords(page: Page) {
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
}

async function saveMeal(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function addMeal(page: Page, name: string, date: string) {
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByText('记饮食', { exact: true }).click();
  await page.getByLabel('食物名称', { exact: true }).fill(name);
  await page.getByLabel('发生时间（YYYY-MM-DD HH:mm）', { exact: true }).fill(`${date} 12:00`);
  await saveMeal(page);
}

async function editMeal(page: Page, name: string, replacement: string) {
  await openRecords(page);
  await page.getByText(name, { exact: true }).click();
  await page.getByLabel('食物名称', { exact: true }).fill(replacement);
  await saveMeal(page);
  await expect(page.getByText(replacement, { exact: true })).toBeVisible();
}

async function requestSummary(page: Page, provider: Awaited<ReturnType<typeof installMockAiProvider>>) {
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByText('请求 AI 综合分析', { exact: true }).click();
  await expect.poll(() => provider.responses().length).toBe(1);
  await expect(page.getByTestId('analysis-wait-time')).toBeVisible();
}

// Read only this test context's committed snapshot, including collapsed history.
async function storedData(page: Page): Promise<AppData> {
  return page.evaluate(() => new Promise<AppData>((resolve, reject) => {
    const opening = indexedDB.open('health-compass-local-v1', 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction('snapshots', 'readonly');
      const request = tx.objectStore('snapshots').get('@health-compass/data-v1');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(JSON.parse(request.result).data);
      tx.oncomplete = () => db.close();
    };
  }));
}

test('其他日期饮食增删改和新增次日体重后，历史 AI 总结保持已保存', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const markdown = '仅依赖今日午餐的有效总结';
  const { provider, release, errors, externalRequests } = await prepare(page, baseURL, markdown);
  await addMeal(page, '今日依赖午餐', today);
  await addMeal(page, '前日待编辑餐食', '2026-11-28');
  await addMeal(page, '旧日待删除餐食', '2026-11-27');
  const before = await storedData(page);
  const source = before.meals.find((meal) => meal.foodName === '今日依赖午餐')!;
  await requestSummary(page, provider);

  // All three mutations happen before releasing this one provider response.
  await addMeal(page, '昨日新增餐食', '2026-11-29');
  await editMeal(page, '前日待编辑餐食', '前日已编辑餐食');
  await openRecords(page);
  const row = page.getByRole('button').filter({ has: page.getByText('旧日待删除餐食', { exact: true }) }).locator('..');
  await row.getByRole('button', { name: '删除记录', exact: true }).click();
  await expect(page.getByText('旧日待删除餐食', { exact: true })).toHaveCount(0);
  const pending = await storedData(page);
  expect(pending.meals.map((meal) => meal.foodName).sort()).toEqual(['今日依赖午餐', '前日已编辑餐食', '昨日新增餐食'].sort());
  expect(pending.meals.find((meal) => meal.foodName === '前日已编辑餐食')?.revision).toBe(2);
  expect(pending.summaries.filter((summary) => summary.source === 'ai')).toEqual([]);

  release();
  await expect(page.getByText('AI 总结已保存为独立版本。', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByText(savedLabel, { exact: true }).click();
  await expect(page.getByText(markdown, { exact: true })).toBeVisible();
  const saved = await storedData(page);
  const ai = saved.summaries.filter((summary) => summary.source === 'ai');
  expect(ai).toHaveLength(1);
  expect(ai[0]).toMatchObject({ date: today, status: 'current', markdown, sourceRecordIds: [source.id] });
  expect(ai[0].inputSnapshot?.recordVersions.map((record) => record.id)).toEqual([source.id]);
  expect(ai[0].sourceVersion).toBe(before.sourceVersion);
  expect(saved.sourceVersion).toBeGreaterThan(ai[0].sourceVersion);

  await editMeal(page, '昨日新增餐食', '昨日保存后再编辑餐食');
  await page.clock.setFixedTime(new Date('2026-12-01T04:00:00.000Z'));
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByTestId('today-weight-shortcut').click();
  const weightForm = page.getByRole('dialog');
  await weightForm.getByLabel('测量时间（YYYY-MM-DD HH:mm）', { exact: true }).fill('2026-12-01 11:00');
  await weightForm.getByLabel('体重（kg）', { exact: true }).fill('69.5');
  await weightForm.getByRole('button', { name: '保存', exact: true }).click();
  await expect(weightForm).toHaveCount(0);
  const afterWeight = await storedData(page);
  expect(afterWeight.weights).toEqual([expect.objectContaining({ weightKg: 69.5, occurredAt: '2026-12-01T03:00:00.000Z' })]);
  expect(afterWeight.profile.weightKg).toBe(69.5);
  expect(afterWeight.summaries.filter((summary) => summary.source === 'ai')).toEqual(ai);
  await page.reload();
  await openRecords(page);
  await expect(page.getByText('昨日保存后再编辑餐食', { exact: true })).toBeVisible();
  await page.getByText(savedLabel, { exact: true }).click();
  await expect(page.getByText(markdown, { exact: true })).toBeVisible();
  await expect(page.getByText(`AI 总结 · ${today} · 待更新`, { exact: true })).toHaveCount(0);
  expect((await storedData(page)).summaries.filter((summary) => summary.source === 'ai')).toEqual(ai);
  expect(provider.responses()).toHaveLength(1);
  expect(provider.legacyRequests).toEqual([]);
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('总结回复前修改当日源记录，迟到结果不进入持久历史', async ({ page, baseURL }) => {
  const markdown = '不得保存的旧午餐总结';
  const { provider, release, errors, externalRequests } = await prepare(page, baseURL, markdown);
  await addMeal(page, '修改前的今日午餐', today);
  const source = (await storedData(page)).meals[0];
  await requestSummary(page, provider);
  await editMeal(page, '修改前的今日午餐', '修改后的今日午餐');
  release();
  await expect(page.getByText('记录在分析期间发生变化，请重新发起分析。', { exact: true })).toBeVisible();
  await expect(page.getByTestId('analysis-wait-time')).toHaveCount(0);
  await page.reload();
  await openRecords(page);
  await expect(page.getByText('修改后的今日午餐', { exact: true })).toBeVisible();
  await expect(page.getByText(savedLabel, { exact: true })).toHaveCount(0);
  await expect(page.getByText(markdown, { exact: true })).toHaveCount(0);
  const saved = await storedData(page);
  expect(saved.meals).toHaveLength(1);
  expect(saved.meals[0]).toMatchObject({ id: source.id, foodName: '修改后的今日午餐', revision: 2 });
  expect(saved.summaries.filter((summary) => summary.source === 'ai')).toEqual([]);
  expect(provider.responses()).toHaveLength(1);
  expect(provider.legacyRequests).toEqual([]);
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});
