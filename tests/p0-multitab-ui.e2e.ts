import { expect, test, type Page } from '@playwright/test';

const date = '2026-11-30';
const mealNames = Array.from({ length: 8 }, (_, index) => `双标签页饮食 ${index + 1}`);
const weights = ['70.1', '70.2', '70.3', '70.4', '70.5', '70.6'];
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

async function openToday(page: Page) {
  await page.clock.setFixedTime(new Date(`${date}T04:00:00.000Z`));
  await page.goto('/');
  await expect(page.getByRole('button', { name: '记饮食', exact: true })).toBeVisible();
}

async function saveMeal(page: Page, name: string) {
  await page.getByRole('button', { name: '记饮食', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('食物名称', { exact: true }).fill(name);
  await form.getByRole('button', { name: '保存', exact: true }).click();
  await expect(form).toHaveCount(0);
}

async function saveWeight(page: Page, index: number) {
  await tab(page, '我的').click();
  await page.getByRole('button', { name: '记体重', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('体重（kg）', { exact: true }).fill(weights[index]);
  await form.getByLabel('测量时间（YYYY-MM-DD HH:mm）', { exact: true }).fill(`${date} 12:0${index}`);
  await form.getByRole('button', { name: '保存', exact: true }).click();
  await expect(form).toHaveCount(0);
}

async function expectCompleteHistory(page: Page) {
  await tab(page, '我的').click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  for (const name of mealNames) await expect(page.getByText(name, { exact: true })).toBeVisible();
  const weightRows = page.getByTestId(/^weight-record-/);
  await expect(weightRows).toHaveCount(weights.length);
  for (const weight of weights) await expect(weightRows.filter({ hasText: `${weight} kg` })).toBeVisible();
}

test('a stale tab can save its weight without replacing the other tab’s eight meals and five weights', async ({ page: pageA, context }) => {
  test.setTimeout(90_000);
  const pageB = await context.newPage();
  // Keep this tab stale so the save has to work without the broadcast refresh.
  await pageB.addInitScript(() => { Object.defineProperty(window, 'BroadcastChannel', { value: undefined, configurable: true }); });
  await openToday(pageA);
  await openToday(pageB);

  for (const name of mealNames) await saveMeal(pageA, name);
  for (let index = 0; index < 5; index++) await saveWeight(pageA, index);
  await expect(pageB.getByTestId('today-weight-value')).toHaveText('记一次体重');
  await saveWeight(pageB, 5);

  await Promise.all([pageA.reload(), pageB.reload()]);
  await Promise.all([expectCompleteHistory(pageA), expectCompleteHistory(pageB)]);
});

test('overlapping writes are preserved and both tabs refresh without reloading', async ({ page: pageA, context }) => {
  const pageB = await context.newPage();
  await openToday(pageA);
  await openToday(pageB);
  await Promise.all([saveMeal(pageA, mealNames[0]), saveWeight(pageB, 0)]);

  await expect(pageA.getByTestId('today-weight-value')).toContainText(`${weights[0]} kg`);
  await tab(pageB, '今天').click();
  await expect(pageB.getByText(mealNames[0], { exact: true }).first()).toBeVisible();
});
