import { expect, test, type Locator } from '@playwright/test';
import { createBackupArchive } from '../src/backup';
import { emptyData, type AppData } from '../src/types';
import { importPortionBackup, portionPng } from './helpers/meal-estimated-portion';

const tabNames = ['今天', '趋势', '我的', '设置'];

test('Today and its four navigation tabs follow the viewport layout', async ({ page }, info) => {
  const desktop = info.project.name === 'desktop';
  const viewport = desktop ? { width: 1440, height: 1000 } : { width: 390, height: 844 };
  expect(page.viewportSize()).toEqual(viewport);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  const navigation = page.getByRole('tablist');
  await expect(navigation).toHaveCount(1);
  await expect(navigation).toHaveAttribute('aria-orientation', desktop ? 'vertical' : 'horizontal');
  await expect(navigation.getByRole('tab')).toHaveCount(tabNames.length);
  await expect(navigation.getByRole('tab', { name: '今天' })).toHaveAttribute('aria-selected', 'true');

  const mealText = page.getByText('记饮食', { exact: true });
  await expect(mealText).toHaveCount(1);
  await expect(mealText).toBeInViewport();
  const navBox = (await navigation.boundingBox())!;
  const tabBoxes = await Promise.all(tabNames.map((name) => navigation.getByRole('tab', { name, exact: true }).boundingBox()));
  const nutrition = (await page.getByTestId('today-nutrition').boundingBox())!;
  const training = (await page.getByTestId('today-kpi-training').boundingBox())!;
  const fade = page.getByTestId('app-bottom-fade');

  if (desktop) {
    await expect(fade).toHaveCount(0);
    expect(navBox).toMatchObject({ x: 0, width: 96 });
    expect(navBox.height).toBeGreaterThan(viewport.height / 2);
    expect(nutrition.x).toBeGreaterThan(navBox.x + navBox.width);
    expect(training.x).toBeGreaterThan(nutrition.x + nutrition.width);
    expect(training.y).toBeCloseTo(nutrition.y, 0);
    for (let index = 1; index < tabBoxes.length; index++) {
      expect(tabBoxes[index]!.x).toBe(tabBoxes[0]!.x);
      expect(tabBoxes[index]!.y).toBeGreaterThan(tabBoxes[index - 1]!.y);
    }

    await page.setViewportSize({ width: 839, height: viewport.height });
    await expect(navigation).toHaveAttribute('aria-orientation', 'horizontal');
    await page.setViewportSize({ width: 840, height: viewport.height });
    await expect(navigation).toHaveAttribute('aria-orientation', 'vertical');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 32 } });
    await expect.poll(async () => (await navigation.boundingBox())?.x).toBe(32);
    const pageBox = (await page.getByTestId('app-page').boundingBox())!;
    const insetTraining = (await page.getByTestId('today-kpi-training').boundingBox())!;
    expect(pageBox).toMatchObject({ x: 128, width: 712 });
    expect(insetTraining.x + insetTraining.width).toBeLessThanOrEqual(840);
  } else {
    expect(navBox.y + navBox.height).toBeGreaterThan(viewport.height - 40);
    expect(training.x).toBeCloseTo(nutrition.x, 0);
    expect(training.y).toBeGreaterThan(nutrition.y + nutrition.height);
    for (let index = 1; index < tabBoxes.length; index++) {
      expect(tabBoxes[index]!.y).toBe(tabBoxes[0]!.y);
      expect(tabBoxes[index]!.x).toBeGreaterThan(tabBoxes[index - 1]!.x);
    }
  }
});

test('The mobile bottom fade starts inside the navigation and leaves trend charts clear', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'The mobile navigation owns the bottom fade');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?demo=1');
  const navigation = page.getByRole('tablist');
  await navigation.getByRole('tab', { name: '趋势', exact: true }).click();

  const fade = page.getByTestId('app-bottom-fade');
  await expect(fade).toHaveCSS('background-image', /^linear-gradient\((?:to bottom, )?rgba\(0, 0, 0, 0\), .* 82%\)$/);
  await expect(fade).toHaveCSS('pointer-events', 'none');
  const fadeBox = (await fade.boundingBox())!;
  const navBox = (await navigation.boundingBox())!;
  expect(fadeBox.height).toBeLessThanOrEqual(64);
  expect(fadeBox.y).toBeGreaterThanOrEqual(navBox.y + navBox.height / 2 - 2);

  const chart = page.getByTestId('trends-strength-chart');
  await expect(chart.getByRole('button', { name: /力量容量.*：[\d,]+ kg/ }).first()).toBeVisible();
  await chart.evaluate((element, bottom) => {
    const scroller = element.closest<HTMLElement>('[data-testid="trends-screen"]')!;
    scroller.scrollTop += element.getBoundingClientRect().bottom - bottom;
  }, navBox.y - 4);
  await expect.poll(async () => {
    const box = (await chart.boundingBox())!;
    return Math.abs(box.y + box.height - (navBox.y - 4));
  }).toBeLessThanOrEqual(1);
  await expect(chart).toBeInViewport({ ratio: 1 });
  const chartBox = (await chart.boundingBox())!;
  expect(chartBox.y + chartBox.height).toBeLessThan(fadeBox.y);
});

test('Unconfigured summary and meal AI prompts open AI settings directly', async ({ page }) => {
  await page.goto('/');
  const toast = page.getByTestId('app-toast');
  const settings = page.getByRole('dialog');
  await page.getByRole('button', { name: '请求 AI 综合分析', exact: true }).click();
  await expect(toast).toContainText('AI 尚未连接');
  await toast.getByRole('button', { name: '去设置', exact: true }).click();
  await expect(settings.getByText('AI 服务设置', { exact: true })).toBeVisible();
  await expect(settings.getByLabel('API 地址', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(settings).toHaveCount(0);

  await page.getByText('记饮食', { exact: true }).click();
  await settings.getByLabel('食物名称', { exact: true }).fill('手动记录的午餐');
  await settings.getByRole('button', { name: '保存', exact: true }).click();
  await expect(settings).toHaveCount(0);
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByRole('button', { name: '请求饮食分析', exact: true }).click();
  await expect(toast).toContainText('AI 尚未配置');
  await toast.getByRole('button', { name: '去设置', exact: true }).click();
  await expect(settings.getByText('AI 服务设置', { exact: true })).toBeVisible();
  await expect(settings.getByLabel('API 地址', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(settings).toHaveCount(0);

  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByText('记饮食', { exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await settings.getByText('选择照片', { exact: true }).click();
  await (await chooser).setFiles({ name: 'meal.png', mimeType: 'image/png', buffer: portionPng });
  await settings.getByRole('button', { name: '去配置 AI', exact: true }).click();
  await expect(settings).toHaveCount(1);
  await expect(settings.getByLabel('API 地址', { exact: true })).toBeVisible();
  await expect(settings.getByText('记录饮食', { exact: true })).toHaveCount(0);
});

test('Weight save uses the last seven days and keeps the recommended calorie target', async ({ page }) => {
  const now = '2026-12-30T12:30:00+08:00';
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.clock.setFixedTime(new Date(now));
  await page.goto('/');
  const old = '2026-12-23T12:29:00+08:00';
  await importPortionBackup(page, await createBackupArchive({
    ...emptyData(),
    profile: { weightKg: 65, ageYears: 32, heightCm: 175, calorieTarget: 2000, calorieTargetSource: 'recommended' },
    weights: [{ id: 'old-weight', type: 'weight', weightKg: 65, createdAt: old, occurredAt: old, note: '' }],
  }, []));

  await page.getByRole('tab', { name: '我的', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const toast = page.getByTestId('app-toast');
  for (const [time, weight, context] of [
    ['2026-12-29 08:00', '70', '（近 7 日均值 67.5 kg）（2026-12-29）'],
    ['2026-12-30 08:00', '71', '（近 7 日均值 70.5 kg）'],
  ]) {
    await page.getByTestId('me-weight-add').click();
    await dialog.getByLabel('测量时间（YYYY-MM-DD HH:mm）', { exact: true }).fill(time);
    await dialog.getByLabel('体重（kg）', { exact: true }).fill(weight);
    await expect(dialog.getByText(/保存后按最新测量同步身体参考体重/)).toBeVisible();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(toast).toContainText(`已保存体重 ${weight} kg${context}，已同步更新身体参考体重。每日热量目标保持不变。`);
  }

  const profile = page.getByRole('button').filter({ has: page.getByText('修改目标与资料', { exact: true }) });
  await expect(profile.getByText('2000', { exact: true })).toBeVisible();
  await expect(profile.getByText('热量目标 · 自动起始建议', { exact: true })).toBeVisible();
  await profile.click();
  await expect(dialog.getByLabel('体重（kg，可选）', { exact: true })).toHaveValue('71');
});

test('Training save shows recovery advice when total sleep on the training date is under six hours', async ({ page }) => {
  const day = '2026-12-30';
  const zone = 'Asia/Shanghai';
  const at = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`).toISOString();
  const previousTraining = at('2026-12-29', '18:00');
  const sets = Array.from({ length: 3 }, () => ({ reps: 10, weight: 60, unit: 'kg' as const }));
  const sleep = (id: string, start: string, wake: string): AppData['sleeps'][number] => ({
    id, type: 'sleep', timezone: zone, fellAsleepAt: start, wokeAt: wake,
    createdAt: wake, occurredAt: wake, awakeMinutes: null, quality: 4, note: '',
  });
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.clock.setFixedTime(new Date(at('2026-12-31', '12:30')));
  await page.goto('/');
  await importPortionBackup(page, await createBackupArchive({
    ...emptyData(),
    trainings: [{
      id: 'previous-training', type: 'training', timezone: zone, occurredAt: previousTraining, createdAt: previousTraining,
      exercise: '推日', mode: 'strength', sets, note: '', pain: 'no', controlled: 'yes', rir: '2',
      exercises: [{ name: '卧推', sets, weightBasis: 'total', targetMin: 8, targetMax: 10, increment: 2.5 }],
    }],
    sleeps: [
      sleep('first-segment', at(day, '04:30'), at(day, '05:00')),
      sleep('following-day', at(day, '23:00'), at('2026-12-31', '07:00')),
      sleep('second-segment', at(day, '06:00'), at(day, '11:00')),
    ],
  }, []));

  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByRole('button', { name: '记训练', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('训练时间', { exact: true }).fill(`${day} 18:00`);
  await dialog.getByLabel('训练名称', { exact: true }).fill('进阶推日');
  await dialog.getByRole('button', { name: '选择动作1', exact: true }).click();
  await dialog.getByLabel('动作1 名称', { exact: true }).fill('卧推');
  await dialog.getByLabel('动作1 每组次数', { exact: true }).fill('10');
  await dialog.getByLabel('动作1 每组重量', { exact: true }).fill('60');
  await dialog.getByRole('button', { name: '动作1 各组详情', exact: true }).click();
  await dialog.getByLabel('动作1 目标次数下限', { exact: true }).fill('8');
  await dialog.getByLabel('动作1 目标次数上限', { exact: true }).fill('10');
  await dialog.getByLabel('动作1 最小加重', { exact: true }).fill('2.5');
  await page.getByTestId('training-feedback-toggle').click();
  for (const name of ['无不适', '稳定可控', '2']) await dialog.getByRole('button', { name, exact: true }).click();
  await expect(page.getByTestId('training-session-progression-summary')).toContainText('下次可尝试 62.5 kg');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('app-toast')).toContainText('本次睡眠不足 6 小时，下次训练可先维持当前重量并观察恢复状态。');
});

test('Trends keeps the 30-day range when returning from Today', async ({ page }) => {
  await page.goto('/');
  const navigation = page.getByRole('tablist');
  const trends = navigation.getByRole('tab', { name: '趋势' });
  const range7 = page.getByRole('button', { name: '近 7 日', exact: true });
  const range30 = page.getByRole('button', { name: '近 30 日', exact: true });
  await trends.click();
  await expect(range7).toHaveAttribute('aria-pressed', 'true');
  await range30.click();
  await expect(range30).toHaveAttribute('aria-pressed', 'true');

  await navigation.getByRole('tab', { name: '今天' }).click();
  await expect(page.getByTestId('today-nutrition')).toBeVisible();
  await expect(page.getByTestId('trends-screen')).toHaveCount(0);

  await trends.click();
  await expect(range30).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('trends-food-samples')).toContainText('/30 天');
});

async function expectNoPageTransition(shell: Locator, action: () => Promise<unknown>) {
  const [moved] = await Promise.all([
    shell.evaluate((element) => new Promise<boolean>((resolve) => {
      const start = performance.now();
      function sample() {
        const { opacity, transform } = getComputedStyle(element);
        if (opacity !== '1' || (transform !== 'none' && !new DOMMatrixReadOnly(transform).isIdentity)) {
          resolve(true);
        } else if (performance.now() - start >= 400) {
          resolve(false);
        } else {
          requestAnimationFrame(sample);
        }
      }
      sample();
    })),
    action(),
  ]);
  expect(moved).toBe(false);
}

test('Reduced motion skips tab and history transitions, and a preference change leaves the page in place', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  const shell = page.getByTestId('app-page');
  const navigation = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: '设置' }) });
  await expect(page.getByTestId('today-nutrition')).toBeVisible();
  await expectNoPageTransition(shell, () => navigation.getByRole('tab', { name: '趋势' }).click());
  await expect(page.getByTestId('trends-screen')).toBeInViewport();

  await expectNoPageTransition(shell, () => navigation.getByRole('tab', { name: '今天' }).click());
  await expectNoPageTransition(shell, () => page.getByTestId('today-kpi-training').click());
  await expect(page.getByText('训练记录', { exact: true })).toBeInViewport();
  await expectNoPageTransition(shell, () => page.getByRole('button', { name: '返回今天' }).click());
  await expect(page.getByTestId('today-nutrition')).toBeInViewport();

  await expectNoPageTransition(shell, () => page.emulateMedia({ reducedMotion: 'no-preference' }));
  await expectNoPageTransition(shell, () => page.emulateMedia({ reducedMotion: 'reduce' }));
  await expect(page.getByTestId('today-nutrition')).toBeInViewport();
  expect(errors).toEqual([]);
});
