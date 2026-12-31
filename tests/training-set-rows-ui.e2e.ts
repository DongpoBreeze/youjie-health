import { expect, test, type Locator, type Page } from '@playwright/test';

async function expectTrainingFormFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const dialog = page.getByRole('dialog');
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
}

// Rows are keyed by a stable id, so removing a middle set keeps every other row's values in place.
test('removing a middle set keeps the remaining sets intact', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '记训练' }).click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expectTrainingFormFits(page);
  const height = async (locator: Locator) => locator.evaluate((element) => element.getBoundingClientRect().height);
  const expectAtLeast44 = async (locator: Locator) => expect(await height(locator)).toBeGreaterThanOrEqual(44);
  await expectAtLeast44(page.getByRole('button', { name: '选择训练模板', exact: true }));
  await expectAtLeast44(page.getByRole('button', { name: '选择动作1', exact: true }));
  await page.getByRole('button', { name: '选择动作1', exact: true }).click();
  await expectAtLeast44(page.getByRole('button', { name: '深蹲', exact: true }));
  await expectAtLeast44(page.getByLabel('动作1 名称', { exact: true }));
  await page.getByLabel('动作1 名称', { exact: true }).fill('深蹲');
  await expectAtLeast44(page.getByRole('button', { name: '动作1 减少一组', exact: true }));
  await expectAtLeast44(page.getByRole('button', { name: /动作1 重量单位/ }));
  await expectAtLeast44(page.getByTestId('training-bodyweight-toggle-1'));
  await page.getByRole('button', { name: '动作1 各组详情', exact: true }).click();
  await expectTrainingFormFits(page);
  await expectAtLeast44(page.getByLabel('动作1 第1组次数', { exact: true }));
  await expectAtLeast44(page.getByLabel('动作1 第1组重量', { exact: true }));
  await expectAtLeast44(page.getByRole('button', { name: '动作1 添加一组', exact: true }));
  for (const [index, reps] of ['5', '6', '7'].entries()) {
    await page.getByLabel(`动作1 第${index + 1}组次数`, { exact: true }).fill(reps);
    await page.getByLabel(`动作1 第${index + 1}组重量`, { exact: true }).fill(String(60 + index * 10));
  }
  await expectAtLeast44(page.getByRole('button', { name: '动作1 删除第2组', exact: true }));
  await page.getByRole('button', { name: '动作1 删除第2组', exact: true }).click();

  await expect(page.getByLabel('动作1 共 2 组', { exact: true })).toBeVisible();
  await expect(page.getByLabel('动作1 第1组次数', { exact: true })).toHaveValue('5');
  await expect(page.getByLabel('动作1 第1组重量', { exact: true })).toHaveValue('60');
  await expect(page.getByLabel('动作1 第2组次数', { exact: true })).toHaveValue('7');
  await expect(page.getByLabel('动作1 第2组重量', { exact: true })).toHaveValue('80');
  await page.getByLabel('动作1 第2组次数', { exact: true }).fill('8');
  await expect(page.getByLabel('动作1 第1组次数', { exact: true })).toHaveValue('5');
  expect(errors).toEqual([]);
});
