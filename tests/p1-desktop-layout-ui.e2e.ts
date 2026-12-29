import { expect, test, type Locator } from '@playwright/test';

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

  if (desktop) {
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
