import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { createBackupArchive } from '../src/backup';
import { calculateMealNutrition } from '../src/nutrition';
import { emptyData, type AppData, type MealRecord, type Profile } from '../src/types';
import { PROJECTION_WINDOW_KEY } from '../src/weight-projection';
import { editPortionNutrition, exportPortionBackup, importPortionBackup, savePortionMeal } from './helpers/meal-estimated-portion';

const adult = { ageYears: 30, heightCm: 180, weightKg: 70 };
const at = (day: number, time = '12:00:00') => `2026-12-${String(day).padStart(2, '0')}T${time}+08:00`;
const dayThree = at(3);

function recordedMeal(id: string, occurredAt: string, calories: number | [number, number] | null, foodName = id): MealRecord {
  const energy = typeof calories === 'number' ? { min: calories, max: calories }
    : calories ? { min: calories[0], max: calories[1] } : null;
  return {
    id, type: 'meal', createdAt: occurredAt, occurredAt, timezone: 'Asia/Shanghai',
    mealType: '午餐', foodName, portion: '', note: '', source: 'manual',
    estimateStatus: 'unknown', revision: 1,
    analyses: [{
      id: `${id}-analysis`, model: 'local/offline-fixture', createdAt: occurredAt, sourceVersion: 1,
      analysis: { status: energy ? 'estimated' : 'unknown', foodName, calories: energy,
        protein: null, carbs: null, fat: null, assumptions: [], advice: '保留已知的营养值。' },
    }],
  };
}

function suggestedMeal(id: string, occurredAt: string, foodName: string): MealRecord {
  const meal = recordedMeal(id, occurredAt, null, foodName);
  const version = meal.analyses![0];
  version.analysis = calculateMealNutrition({
    ...version.analysis,
    unresolved: [],
    components: [{
      label: foodName, foodId: null, grams: null, uncertainty: [],
      userQuantity: { amount: 250, unit: 'g', origin: 'estimated' },
      userNutritionPer100g: {
        calories: { min: 190, max: 190 }, protein: { min: 12, max: 12 },
        carbs: { min: 25, max: 25 }, fat: { min: 4, max: 4 },
      },
    }],
  }, 'reference-quantity-v1');
  return meal;
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const projection = (page: Page, name: string) => page.getByTestId(`today-projection-${name}`);
const windowLabel = (page: Page, text: string) => projection(page, 'window').getByText(text, { exact: true });

async function restore(page: Page, meals: MealRecord[], profile: Profile = adult, extra: Partial<AppData> = {}) {
  await importPortionBackup(page, await createBackupArchive({ ...emptyData(), ...extra, profile, meals }, [], dayThree));
  await tab(page, '今天').click();
}

async function openWindow(page: Page) {
  const control = projection(page, 'window');
  if (await control.getAttribute('aria-expanded') === 'false') await control.click();
  await expect(control).toHaveAttribute('aria-expanded', 'true');
  await expect(projection(page, 'options')).toBeVisible();
}

async function recordedRates(page: Page, month: string, week: string) {
  await expect(projection(page, 'month')).toHaveText(month);
  await expect(projection(page, 'week')).toHaveText(week);
  await expect(projection(page, 'status')).toHaveCount(0);
}

async function unavailable(page: Page, message: RegExp) {
  await expect(projection(page, 'status')).toHaveText(message);
  await expect(projection(page, 'month')).toHaveCount(0);
  await expect(projection(page, 'week')).toHaveCount(0);
  await expect(projection(page, 'weight')).toHaveCount(0);
}

async function saveNewMeal(page: Page, title: string, calories: string) {
  await page.getByRole('button', { name: '记饮食', exact: true }).click();
  await page.getByLabel('食物名称', { exact: true }).fill(title);
  await editPortionNutrition(page);
  await page.getByLabel('热量 kcal', { exact: true }).fill(calories);
  await savePortionMeal(page);
}

async function refocusAt(page: Page, time: string) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.setSystemTime(new Date(time));
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function healthJson(page: Page) {
  const { bytes } = await exportPortionBackup(page);
  const zip = await JSZip.loadAsync(bytes);
  return zip.file('data.json')!.async('string');
}

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || ['blob:', 'data:'].includes(url.protocol)
      ? route.continue() : route.abort();
  });
});

test('首日补记晚饭、跨午夜和回前台后按最新自然日计算自动窗口', async ({ page }) => {
  await page.clock.install({ time: new Date(at(1, '09:00:00')) });
  await page.goto('/');
  await restore(page, [recordedMeal('day-one-breakfast', at(1, '08:00:00'), 350)]);
  await expect(windowLabel(page, '自动 · 近 1 天')).toBeVisible();
  await expect(projection(page, 'sample')).toHaveText('今日暂估 · 计入 1/1 天');
  await expect(projection(page, 'note')).toHaveText('仅基于今日已记录，晚饭后更准');
  await unavailable(page, /相差较大/);
  await openWindow(page);
  const basis = projection(page, 'basis');
  await expect(basis).toContainText('日均摄入 350 kcal/日');
  await expect(basis).toContainText('估算维持消耗 2100 kcal/日');
  await expect(basis).toContainText('每日能量差 −1750 kcal/日');
  await expect(projection(page, 'month-range')).toHaveCount(0);
  await expect(projection(page, 'week-range')).toHaveCount(0);
  await projection(page, 'window').click();

  await refocusAt(page, at(1, '19:00:00'));
  await saveNewMeal(page, '首日补录晚饭', '1550');
  await recordedRates(page, '−0.8 kg', '每周约 −0.18 kg');
  await expect(projection(page, 'note')).toBeVisible();
  await refocusAt(page, at(1, '23:59:55'));
  await page.clock.runFor(10_000);
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 1/1 天');
  await expect(projection(page, 'note')).toHaveCount(0);

  await refocusAt(page, at(2, '09:00:00'));
  await saveNewMeal(page, '第二天早餐', '350');
  await recordedRates(page, '−0.8 kg', '每周约 −0.18 kg');
  await expect(projection(page, 'window')).toHaveAccessibleName('统计窗口，自动 · 近 1 天，截至昨日');
  await refocusAt(page, at(2, '19:00:00'));
  await saveNewMeal(page, '第二天晚饭', '1650');
  await recordedRates(page, '−0.8 kg', '每周约 −0.18 kg');

  await refocusAt(page, dayThree);
  await expect(windowLabel(page, '自动 · 近 3 天')).toBeVisible();
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 2/3 天');
  await recordedRates(page, '−0.6 kg', '每周约 −0.14 kg');
  await openWindow(page);
  await expect(basis).toContainText('取样日期 2026-11-30 至 2026-12-02');
  await expect(basis).toContainText('计入日期 2026-12-01、2026-12-02');
  await expect(basis).toContainText('未计入 2026-11-30 · 开始记录前');
  await expect(page.getByTestId(/^today-weight-point-/)).toHaveCount(0);
  await projection(page, 'choice-2').click();
  const live = projection(page, 'announcement');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toContainText('截至昨日 · 计入 2/2 天');
  await live.evaluate((node) => node.firstElementChild!.setAttribute('data-announced-selection', ''));
  await page.clock.runFor(61_000);
  await expect(live.locator('[data-announced-selection]')).toHaveCount(1);
});

test('补全、核对窗口内最新餐食、删除和恢复备份即时更新有效样本', async ({ page }) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.goto('/');
  await restore(page, [
    recordedMeal('needs-energy', at(2, '08:00:00'), null, '昨日缺热量的早餐'),
    suggestedMeal('yesterday-lunch', at(2, '12:00:00'), '窗口内待核对午餐'),
    suggestedMeal('yesterday-dinner', at(2, '19:00:00'), '窗口内最新待核对晚餐'),
    suggestedMeal('today-excluded', at(3, '08:00:00'), '当天待核对餐食'),
  ]);
  await unavailable(page, /窗口内的餐食缺少热量/);
  await expect(projection(page, 'review-action')).toHaveCount(0);
  await expect(page.getByTestId('today-suggested-notice')).toHaveAccessibleName(/当天待核对餐食/);
  await openWindow(page);
  await expect(projection(page, 'basis')).toContainText('餐食缺少热量、常规份量待核对');
  await page.getByTestId('today-kpi-meal').click();
  await page.getByTestId('history-meal-edit-needs-energy').click();
  await editPortionNutrition(page);
  await page.getByLabel('热量 kcal', { exact: true }).fill('1100');
  await savePortionMeal(page);
  await page.getByTestId('history-back').click();

  await unavailable(page, /窗口内含待核对的常规份量/);
  const action = projection(page, 'review-action');
  for (const title of ['窗口内最新待核对晚餐', '窗口内待核对午餐']) {
    await expect(action).toHaveAccessibleName('去核对克数');
    await action.click();
    const review = page.getByTestId('ai-meal-review');
    await expect(review.getByLabel('菜品 1 名称', { exact: true })).toHaveValue(title);
    await review.getByTestId('review-dish-1-confirm-quantity').click();
    await review.getByRole('button', { name: '确认并保存', exact: true }).click();
    await expect(review).toHaveCount(0);
    await page.getByRole('button', { name: '返回', exact: true }).click();
  }
  await recordedRates(page, '−0.2 kg', '每周约 −0.05 kg');
  await expect(action).toHaveCount(0);
  await expect(page.getByTestId('today-suggested-notice')).toHaveAccessibleName(/当天待核对餐食/);

  await page.getByTestId('today-kpi-meal').click();
  await page.getByTestId('history-meal-delete-needs-energy').click();
  await expect(page.getByTestId('history-meal-card-needs-energy')).toHaveCount(0);
  await page.getByTestId('history-back').click();
  await unavailable(page, /相差较大/);
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 1/1 天');
  await openWindow(page);
  await projection(page, 'choice-2').click();
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 1/2 天');
  await restore(page, [recordedMeal('earlier-restored', at(1), 1900, '通过备份补回的前天午餐')]);
  await expect(windowLabel(page, '近 2 天')).toBeVisible();
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 2/2 天');
  await recordedRates(page, '−2.6 kg', '每周约 −0.61 kg');
});

test('推算卡提供可达的资料入口并应用分龄保护', async ({ page }) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.goto('/');
  await unavailable(page, /记下一餐并补充身高、体重/);
  const emptyProfileAction = projection(page, 'profile-action');
  await expect(emptyProfileAction).toHaveAccessibleName('补充资料');
  await emptyProfileAction.click();
  const form = page.getByRole('dialog');
  await expect(form.getByLabel('身高（cm，可选）', { exact: true })).toBeVisible();
  await form.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(form).toHaveCount(0);

  const yesterday = [recordedMeal('yesterday', at(2), 1900)];
  await restore(page, yesterday, { calorieTarget: 2500 });
  await unavailable(page, /补充身高和体重/);
  const action = projection(page, 'profile-action');
  await expect(action).toHaveAccessibleName('补充资料');
  await action.click();
  await form.getByLabel('身高（cm，可选）', { exact: true }).fill('99');
  await form.getByLabel('体重（kg，可选）', { exact: true }).fill('70');
  await form.getByRole('button', { name: '保存', exact: true }).click();
  await expect(form).toHaveCount(0);
  await unavailable(page, /核对身高和体重/);
  await expect(action).toHaveAccessibleName('去核对资料');
  await action.click();
  await form.getByLabel('身高（cm，可选）', { exact: true }).fill('180');
  await form.getByRole('button', { name: '保存', exact: true }).click();
  await recordedRates(page, '−0.8 kg', '每周约 −0.18 kg');
  await expect(page.getByTestId('today-projection')).toContainText('年龄未填，按一般成人粗估');
  for (const ageYears of [17, 65]) {
    await page.getByRole('button', { name: '打开我的资料' }).click();
    const target = form.getByLabel('每日热量目标（kcal，可选）', { exact: true });
    await expect(target).toHaveValue('2500');
    await form.getByLabel('年龄（岁，可选）', { exact: true }).fill(String(ageYears));
    await form.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByTestId('today-projection')).toHaveCount(0);
    await expect(action).toHaveCount(0);
  }
});

test('窗口内仍有有效日期时，推算卡保留旧日待核对入口', async ({ page }) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.goto('/');
  await restore(page, [
    suggestedMeal('older-unreviewed', at(1, '19:00:00'), '旧日待核对餐'),
    recordedMeal('checked-day', at(2, '12:00:00'), 1900),
  ]);
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 1/3 天');
  await expect(projection(page, 'review-action')).toBeVisible();
  await expect(projection(page, 'review-action')).toHaveAccessibleName('去核对克数');
  await expect(page.getByTestId('today-suggested-notice')).toHaveCount(0);
});

test('快捷档、自定义校验、取消、重载与恢复自动保持健康 JSON 一致', async ({ page }) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.goto('/');
  await restore(page, [recordedMeal('one', at(1), 1900), recordedMeal('two', at(2), 1900)]);
  const before = await healthJson(page);
  await tab(page, '今天').click();

  const toggle = projection(page, 'window');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('radiogroup', { name: '统计窗口快捷选项' })).toHaveCount(0);
  await openWindow(page);
  const radios = page.getByRole('radiogroup', { name: '统计窗口快捷选项' });
  await expect(radios.getByRole('radio')).toHaveCount(6);
  await expect(projection(page, 'choice-auto')).toBeChecked();
  await expect(page.getByRole('tablist')).toHaveCount(1);
  for (const days of [1, 2, 3, 7, 30]) {
    const choice = radios.getByRole('radio', { name: `${days} 天`, exact: true });
    await choice.click();
    await expect(choice).toBeChecked();
    await expect(projection(page, 'choice-auto')).not.toBeChecked();
    await expect(toggle).toHaveAccessibleName(`统计窗口，手动 · 近 ${days} 天，截至昨日`);
    await expect(projection(page, 'sample')).toHaveText(`截至昨日 · 计入 ${Math.min(2, days)}/${days} 天`);
    await recordedRates(page, '−0.8 kg', '每周约 −0.18 kg');
  }
  await expect(projection(page, 'announcement')).toHaveText(/未来 30 天约减少 0.8 kg.*2\/30 天/);

  const custom = projection(page, 'custom');
  const input = projection(page, 'custom-input');
  const apply = projection(page, 'apply');
  await custom.click();
  for (const invalid of ['', '0', '31', '2.5', '1e1']) {
    await input.fill(invalid);
    await expect(apply).toBeDisabled();
  }
  await input.fill('12');
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(input).toHaveCount(0);
  await expect(windowLabel(page, '近 12 天')).toBeVisible();
  await expect(projection(page, 'sample')).toHaveText('截至昨日 · 计入 2/12 天');
  await expect(radios.getByRole('radio', { checked: true })).toHaveCount(0);

  await custom.click();
  await input.fill('20');
  await projection(page, 'cancel').click();
  await expect(windowLabel(page, '近 12 天')).toBeVisible();
  await custom.click();
  await expect(input).toHaveValue('12');
  await input.fill('7');
  await toggle.click();
  await expect(radios).toHaveCount(0);
  await expect(input).toHaveCount(0);
  await expect(windowLabel(page, '近 12 天')).toBeVisible();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROJECTION_WINDOW_KEY))
    .toEqual({ version: 1, mode: 'manual', days: 12 });

  await page.reload();
  await expect(windowLabel(page, '近 12 天')).toBeVisible();
  await openWindow(page);
  await custom.click();
  await input.fill('7');
  await apply.click();
  await expect(projection(page, 'choice-7')).toBeChecked();
  await projection(page, 'choice-auto').click();
  await expect(projection(page, 'choice-auto')).toBeChecked();
  await expect(windowLabel(page, '自动 · 近 3 天')).toBeVisible();
  expect(await healthJson(page)).toBe(before);
  await page.reload();
  await expect(windowLabel(page, '自动 · 近 3 天')).toBeVisible();
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PROJECTION_WINDOW_KEY))
    .toEqual({ version: 1, mode: 'auto' });
});

test('窗口存储失败保留本次选择并提示，重载读取上次保存的窗口', async ({ page }) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.addInitScript((key) => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key && JSON.parse(value).days === 7) throw new DOMException('Quota reached', 'QuotaExceededError');
      write.call(this, name, value);
    };
  }, PROJECTION_WINDOW_KEY);
  await page.goto('/');
  await restore(page, [recordedMeal('one', at(1), 1900), recordedMeal('two', at(2), 1900)]);
  const warning = projection(page, 'save-warning');
  await openWindow(page);
  await projection(page, 'choice-2').click();
  await projection(page, 'choice-7').click();
  await expect(windowLabel(page, '近 7 天')).toBeVisible();
  await expect(warning).toHaveText('窗口仅本次生效，未能保存到本机');
  await recordedRates(page, '−0.8 kg', '每周约 −0.18 kg');
  await tab(page, '设置').click();
  await tab(page, '今天').click();
  await expect(windowLabel(page, '近 7 天')).toBeVisible();
  await expect(warning).toBeVisible();
  await page.reload();
  await expect(windowLabel(page, '近 2 天')).toBeVisible();
  await expect(warning).toHaveCount(0);
  await tab(page, '设置').click();
  await page.getByRole('button', { name: /删除本机数据/ }).click();
  await expect(page.getByText('本机共 0 条记录', { exact: true })).toBeVisible();
  await tab(page, '今天').click();
  await expect(windowLabel(page, '近 2 天')).toBeVisible();
  await unavailable(page, /记下一餐并补充身高、体重/);
});

test('设置的 kg、斤、lb 同步更新结果、依据区间和读屏文字', async ({ page }) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.goto('/');
  await restore(page, [recordedMeal('ranged', at(2), [1880, 1920])]);
  for (const [unit, month, week, monthRange, weekRange, projectedWeight, projectedWeightRange, spoken] of [
    ['kg', '−0.8 kg', '−0.18 kg', '−0.9～−0.7 kg', '−0.20～−0.16 kg', '约 69.2 kg', '69.1～69.3 kg', '未来 30 天约减少 0.8 kg，每周约减少 0.18 kg，估算 30 天后体重约 69.2 kg'],
    ['jin', '−1.6 斤', '−0.36 斤', '−1.7～−1.4 斤', '−0.40～−0.33 斤', '约 138.4 斤', '138.3～138.6 斤', '未来 30 天约减少 1.6 斤，每周约减少 0.36 斤，估算 30 天后体重约 138.4 斤'],
    ['lb', '−1.7 lb', '−0.40 lb', '−1.9～−1.5 lb', '−0.44～−0.36 lb', '约 152.6 lb', '152.4～152.8 lb', '未来 30 天约减少 1.7 lb，每周约减少 0.40 lb，估算 30 天后体重约 152.6 lb'],
  ] as const) {
    await tab(page, '设置').click();
    const choice = page.getByTestId(`settings-weight-unit-${unit}`);
    await choice.click();
    await expect(choice).toBeChecked();
    await tab(page, '今天').click();
    await recordedRates(page, month, `每周约 ${week}`);
    await expect(projection(page, 'weight')).toHaveText(projectedWeight);
    await expect(projection(page, 'rates')).toHaveAccessibleName(spoken);
    await openWindow(page);
    await expect(projection(page, 'weight-range')).toHaveText(`30 天后按记录区间推算 ${projectedWeightRange}`);
    await expect(projection(page, 'month-range')).toHaveText(`30 天按记录区间推算 ${monthRange}`);
    await expect(projection(page, 'week-range')).toHaveText(`每周按记录区间推算 ${weekRange}`);
    await expect(projection(page, 'basis')).toContainText(`当前参考体重 ${unit === 'kg' ? '70.0 kg' : unit === 'jin' ? '140.0 斤' : '154.3 lb'}`);
  }
});

async function assertLayout(page: Page, width: number) {
  const failures = await page.getByTestId('today-projection').evaluate((card, width) => {
    const errors: string[] = [];
    const bounds = card.getBoundingClientRect();
    const within = (rect: DOMRect, outer: DOMRect) => rect.left >= outer.left - 1 && rect.right <= outer.right + 1;
    const intersects = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    if (window.innerWidth !== width || document.documentElement.scrollWidth > width || card.scrollWidth > card.clientWidth + 1) {
      errors.push('横向溢出或视口尺寸错误');
    }
    const month = card.querySelector<HTMLElement>('[data-testid="today-projection-month"]');
    const projectedWeight = card.querySelector<HTMLElement>('[data-testid="today-projection-weight"]');
    if (month && projectedWeight) {
      const monthBox = month.getBoundingClientRect();
      const weightBox = projectedWeight.getBoundingClientRect();
      if (weightBox.left < monthBox.right - 1) errors.push('估算体重未位于 30 天变化读数右侧');
      if (intersects(monthBox, weightBox)) errors.push('两项体重读数重叠');
    }
    const controls = Array.from(card.querySelectorAll<HTMLElement>('[role="button"], [role="radio"], input'));
    for (const control of controls) {
      const box = control.getBoundingClientRect();
      if (!within(box, bounds) || box.width < 44 || box.height < 44) errors.push(control.dataset.testid + ' 热区');
    }
    const texts: { box: DOMRect; text: string; node: Node }[] = [];
    const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest('[data-testid="today-projection-announcement"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (!within(box, bounds)) {
          errors.push(`${parent.dataset.testid ?? text} 文字越过卡片边界 (${box.left}–${box.right})`);
        }
        for (const other of texts) if (other.node !== node && intersects(other.box, box)) errors.push(other.text + ' 与 ' + text + ' 重叠');
        texts.push({ box, text, node });
      }
    }
    return errors;
  }, width);
  expect(failures).toEqual([]);
  const addMeal = page.getByRole('button', { name: '记饮食', exact: true });
  await expect(addMeal).toBeInViewport({ ratio: 1 });
}

test('360/390 浅暗色的展开、收起与放大文字无溢出，保持 44 px 控件和底部导航', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date(dayThree));
  await page.goto('/');
  await restore(page, [recordedMeal('wide-band', at(2), [2000, 2200])]);
  const card = page.getByTestId('today-projection');
  await expect(card.getByRole('heading', { name: '体重变化推算' })).toBeVisible();
  await expect(projection(page, 'month')).toHaveText('30 天变化方向未定');
  await expect(card.getByText('−0.4～+0.4 kg', { exact: true })).toBeVisible();
  await expect(projection(page, 'weight')).toHaveText('约 69.6～70.4 kg');
  for (const scheme of ['light', 'dark'] as const) {
    await tab(page, '设置').click();
    await page.getByRole('radio', { name: scheme === 'light' ? '浅色模式' : '暗色模式', exact: true }).click();
    await tab(page, '今天').click();
    await expect(card).toHaveCSS('background-color', scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(24, 35, 31)');
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(projection(page, 'options')).toHaveCount(0);
      await assertLayout(page, width);
      await openWindow(page);
      const options = projection(page, 'options');
      const rowPositions = await options.getByRole('radio').evaluateAll((radios) => radios.map((radio) => Math.round(radio.getBoundingClientRect().top)));
      expect(rowPositions[0]).toBe(rowPositions[2]);
      expect(rowPositions[3]).toBe(rowPositions[5]);
      expect(rowPositions[3]).toBeGreaterThan(rowPositions[0]);
      await options.getByTestId('today-projection-custom').click();
      await projection(page, 'custom-input').fill('12');
      await assertLayout(page, width);
      await card.evaluate((root) => {
        for (const element of root.querySelectorAll<HTMLElement>('div, span, input')) {
          if (!element.matches('input') && !Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) continue;
          if (element.closest('[data-testid="today-projection-announcement"]') || element.getAttribute('aria-hidden') === 'true') continue;
          const { fontSize, lineHeight } = getComputedStyle(element);
          element.style.fontSize = `${parseFloat(fontSize) * 1.6}px`;
          element.style.lineHeight = `${parseFloat(lineHeight) * 1.6}px`;
          element.dataset.projectionLargeText = '';
        }
      });
      await assertLayout(page, width);
      await projection(page, 'basis').scrollIntoViewIfNeeded();
      await expect(projection(page, 'week-range')).toBeInViewport({ ratio: 1 });
      if (info.project.name === 'mobile') await page.screenshot({ path: info.outputPath(`projection-${scheme}-${width}.png`) });
      await card.evaluate((root) => {
        for (const element of root.querySelectorAll<HTMLElement>('[data-projection-large-text]')) {
          element.style.removeProperty('font-size');
          element.style.removeProperty('line-height');
          delete element.dataset.projectionLargeText;
        }
      });
      await projection(page, 'window').click();
      await assertLayout(page, width);
    }
  }
});
