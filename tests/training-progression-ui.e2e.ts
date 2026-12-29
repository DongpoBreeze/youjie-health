import { expect, test, type Page } from '@playwright/test';
import { createBackupArchive } from '../src/backup';
import { emptyData, type AppData, type TrainingRecord } from '../src/types';
import { importPortionBackup } from './helpers/meal-estimated-portion';

const at = '2026-12-01T04:00:00.000Z';
const priorAt = '2026-11-30T04:00:00.000Z';
const futureAt = '2026-12-02T04:00:00.000Z';

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.clock.setFixedTime(new Date(at));
});

async function storedData(page: Page): Promise<AppData> {
  return page.evaluate(() => new Promise<AppData>((resolve, reject) => {
    const request = indexedDB.open('health-compass-local-v1', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('snapshots', 'readonly');
      const value = transaction.objectStore('snapshots').get('@health-compass/data-v1');
      value.onerror = () => reject(value.error);
      value.onsuccess = () => resolve(JSON.parse(value.result).data);
      transaction.oncomplete = () => db.close();
    };
  }));
}

async function openNew(page: Page) {
  await page.getByRole('tab', { name: '今天', exact: true }).click();
  await page.getByRole('button', { name: '记训练' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: '保存', exact: true })).toBeEnabled();
}

async function saveForm(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function editSaved(page: Page, name: string) {
  await page.getByRole('tab', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '全部记录', exact: true }).click();
  await page.getByText(name, { exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: '保存', exact: true })).toBeEnabled();
}

async function chooseAction(page: Page, index: number, name: string) {
  const input = page.getByLabel(`动作${index} 名称`, { exact: true });
  if (!await input.count()) await page.getByRole('button', { name: `选择动作${index}`, exact: true }).click();
  await input.fill(name);
  await input.press('Enter');
}

async function expectTrainingNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const dialog = page.getByRole('dialog');
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  for (const id of ['training-feedback-toggle', 'training-session-progression-summary', 'training-exercise-advice-1']) {
    expect(await page.getByTestId(id).evaluate((element) => element.scrollWidth <= element.clientWidth + 1), id).toBe(true);
  }
}

async function targets(page: Page, index: number, min: string, max: string, increment: string) {
  await page.getByRole('button', { name: `动作${index} 各组详情`, exact: true }).click();
  await page.getByLabel(`动作${index} 目标次数下限`, { exact: true }).fill(min);
  await page.getByLabel(`动作${index} 目标次数上限`, { exact: true }).fill(max);
  await page.getByLabel(`动作${index} 最小加重`, { exact: true }).fill(increment);
}

function priorSession(): TrainingRecord {
  const exercises: NonNullable<TrainingRecord['exercises']> = [
    { name: '哑铃卧推', weightBasis: 'per-hand', targetSets: 3, targetMin: 8, targetMax: 12, increment: 2.5,
      sets: Array.from({ length: 3 }, () => ({ reps: 10, weight: 20, unit: 'kg' as const })) },
    { name: '引体向上', weightBasis: 'bodyweight', targetSets: 2, targetMin: 6, targetMax: 10,
      sets: [{ reps: 6, weight: 0, unit: 'kg' }, { reps: 6, weight: 0, unit: 'kg' }] },
  ];
  return { id: 'prior-strength', type: 'training', createdAt: priorAt, occurredAt: priorAt,
    exercise: '上次混合训练', mode: 'strength', exercises, sets: exercises.flatMap((item) => item.sets),
    pain: 'no', controlled: 'yes', rir: '3', note: '' };
}

test('fresh and old unknown feedback stays folded; strength work has a live summary without optional targets', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await openNew(page);
  const toggle = page.getByTestId('training-feedback-toggle');
  await expect(toggle).toHaveText(/训练反馈与加重评估（选填）/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('身体与关节状态', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('training-session-progression-summary')).toHaveCount(0);
  await chooseAction(page, 1, '无目标深蹲');
  await page.getByLabel('动作1 每组次数', { exact: true }).fill('8');
  await page.getByLabel('动作1 每组重量', { exact: true }).fill('40');
  await expect(page.getByTestId('training-session-progression-summary')).toContainText('补充目标');
  await expect(page.getByTestId('training-exercise-advice-1')).toContainText('补充目标');
  await expectTrainingNoOverflow(page);
  await saveForm(page);
  let saved = (await storedData(page)).trainings[0];
  expect(saved).toMatchObject({ pain: 'unknown', controlled: 'unknown', rir: 'unknown' });
  expect(saved.exercises).toBeUndefined();
  await editSaved(page, '无目标深蹲');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByLabel('动作1 每组次数', { exact: true }).fill('10');
  await expect(page.getByTestId('training-session-progression-summary')).toBeVisible();
  await page.screenshot({ path: info.outputPath('single-strength-live-summary.png'), fullPage: true });
  await saveForm(page);
  saved = (await storedData(page)).trainings[0];
  expect(saved.sets.every((set) => set.reps === 10)).toBe(true);
  expect(saved).toMatchObject({ pain: 'unknown', controlled: 'unknown', rir: 'unknown' });
  expect(errors).toEqual([]);
});

test('each action compares earlier work, restores template goals, and updates advice as feedback is selected or canceled', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const previous = priorSession();
  const future: TrainingRecord = { ...previous, id: 'future-strength', occurredAt: futureAt,
    exercise: '未来训练', exercises: previous.exercises!.map((item) => ({ ...item,
      sets: item.sets.map((set) => ({ ...set, weight: 99 })) })),
    sets: previous.sets.map((set) => ({ ...set, weight: 99 })) };
  await importPortionBackup(page, await createBackupArchive({ ...emptyData(), trainings: [previous, future] }, []));
  await openNew(page);
  await page.getByLabel('训练名称', { exact: true }).fill('进阶混合训练');
  await chooseAction(page, 1, '哑铃卧推');
  await page.getByLabel('动作1 每组次数', { exact: true }).fill('12');
  await page.getByLabel('动作1 每组重量', { exact: true }).fill('20');
  await targets(page, 1, '8', '12', '2.5');
  await page.getByRole('button', { name: '单手', exact: true }).click();
  await expect(page.getByTestId('training-previous-performance-1')).toContainText('20 kg（单手）');
  await expect(page.getByTestId('training-previous-performance-1')).not.toContainText('99');
  await expect(page.getByTestId('training-exercise-advice-1')).toContainText('本次已达目标上限');

  await page.getByRole('button', { name: '添加动作', exact: true }).click();
  await page.getByRole('button', { name: '引体向上', exact: true }).click();
  await page.getByRole('button', { name: '动作2 减少一组', exact: true }).click();
  await page.getByLabel('动作2 每组次数', { exact: true }).fill('8');
  await targets(page, 2, '6', '10', '');
  await expect(page.getByTestId('training-bodyweight-toggle-2')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('动作2 每组重量', { exact: true })).toHaveValue('自重');
  await expect(page.getByTestId('training-previous-performance-2')).toContainText('上次 2×6 · 自重');
  const summary = page.getByTestId('training-session-progression-summary');
  await expect(summary).toContainText('本次完成 2 个动作、5 个工作组');

  await page.getByTestId('training-feedback-toggle').click();
  await page.getByRole('button', { name: '无不适', exact: true }).click();
  await page.getByRole('button', { name: '稳定可控', exact: true }).click();
  await page.getByRole('button', { name: '3', exact: true }).click();
  await expect(summary).toContainText('下次可尝试 22.5 kg（每只）');
  await page.getByRole('button', { name: '有不适', exact: true }).click();
  await expect(page.getByTestId('training-exercise-advice-1')).toContainText('暂停增加负荷');
  await expect(summary).toContainText('暂停增加负荷');
  await page.getByRole('button', { name: '无不适', exact: true }).click();
  await page.getByRole('button', { name: '控制不足', exact: true }).click();
  await expect(summary).toContainText('暂不增加重量和次数');
  await page.getByRole('button', { name: '稳定可控', exact: true }).click();
  await page.getByRole('button', { name: '1', exact: true }).click();
  await expect(summary).toContainText('暂不增加重量和次数');
  await page.getByRole('button', { name: '1', exact: true }).click();
  await page.getByRole('button', { name: '稳定可控', exact: true }).click();
  await page.getByRole('button', { name: '无不适', exact: true }).click();
  await expect(summary).toContainText('勾选无疼痛、动作可控且余力≥2');
  await expectTrainingNoOverflow(page);
  await page.screenshot({ path: info.outputPath('multi-action-goals-feedback.png'), fullPage: true });

  await page.getByRole('button', { name: '保存为模板', exact: true }).click();
  await expect(page.getByText('已保存“进阶混合训练”模板 · 2 个动作', { exact: true })).toBeVisible();
  const template = (await storedData(page)).workoutTemplates![0];
  expect(template.exercises).toEqual([
    { name: '哑铃卧推', setCount: 3, weightUnit: 'kg', weightBasis: 'per-hand', targetMin: 8, targetMax: 12, increment: 2.5 },
    { name: '引体向上', setCount: 2, weightUnit: 'kg', weightBasis: 'bodyweight', targetMin: 6, targetMax: 10 },
  ]);
  await page.getByLabel('训练名称', { exact: true }).fill('反馈取消训练');
  await saveForm(page);
  const canceled = (await storedData(page)).trainings.find((item) => item.exercise === '反馈取消训练')!;
  expect(canceled).toMatchObject({ pain: 'unknown', controlled: 'unknown', rir: 'unknown' });
  await openNew(page);
  await page.getByRole('button', { name: '选择训练模板', exact: true }).click();
  await page.getByRole('button', { name: '使用模板 进阶混合训练', exact: true }).click();
  await page.getByRole('button', { name: '动作1 各组详情', exact: true }).click();
  await expect(page.getByLabel('动作1 目标次数下限', { exact: true })).toHaveValue('8');
  await expect(page.getByLabel('动作1 目标次数上限', { exact: true })).toHaveValue('12');
  await expect(page.getByLabel('动作1 最小加重', { exact: true })).toHaveValue('2.5');
  await expect(page.getByLabel('动作1 每组次数', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('动作1 每组重量', { exact: true })).toHaveValue('');
  await page.getByLabel('动作1 每组次数', { exact: true }).fill('12');
  await page.getByLabel('动作1 每组重量', { exact: true }).fill('20');
  await page.getByLabel('动作2 每组次数', { exact: true }).fill('8');
  await saveForm(page);
  const saved = (await storedData(page)).trainings.find((item) => item.exercise === '进阶混合训练')!;
  expect(saved).toMatchObject({ pain: 'unknown', controlled: 'unknown', rir: 'unknown' });
  expect(saved.exercises?.[0]).toMatchObject({ weightBasis: 'per-hand', targetMin: 8, targetMax: 12, increment: 2.5 });
  expect(saved.exercises?.[1]).toMatchObject({ weightBasis: 'bodyweight', targetMin: 6, targetMax: 10 });
  expect(saved.exercises?.[1].sets.every((set) => set.weight === 0)).toBe(true);
  await editSaved(page, saved.exercise);
  await expect(page.getByTestId('training-feedback-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('training-previous-performance-1')).toContainText('3×10');
  await page.getByLabel('动作1 每组次数', { exact: true }).fill('11');
  await page.getByTestId('training-feedback-toggle').click();
  await page.getByRole('button', { name: '无不适', exact: true }).click();
  await page.getByRole('button', { name: '稳定可控', exact: true }).click();
  await page.getByRole('button', { name: '4+', exact: true }).click();
  await expect(summary).toContainText('下次可尝试 12/12/12 次');
  await saveForm(page);
  const edited = (await storedData(page)).trainings.find((item) => item.id === saved.id)!;
  expect(edited).toMatchObject({ pain: 'no', controlled: 'yes', rir: '4+' });
  expect(edited.exercises?.[0].sets.every((set) => set.reps === 11)).toBe(true);
  await editSaved(page, saved.exercise);
  await page.getByTestId('training-feedback-toggle').click();
  for (const name of ['无不适', '稳定可控', '4+'])
    await page.getByRole('button', { name, exact: true }).click();
  await saveForm(page);
  const cleared = (await storedData(page)).trainings.find((item) => item.id === saved.id)!;
  expect(cleared).toMatchObject({ pain: 'unknown', controlled: 'unknown', rir: 'unknown' });
  expect(errors).toEqual([]);
});

test('legacy single-action targets can be edited, rejected when invalid, and explicitly cleared', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const old: TrainingRecord = { id: 'legacy-goals', type: 'training', createdAt: at, occurredAt: at,
    exercise: '旧版目标训练', sets: [{ reps: 10, weight: 20, unit: 'kg' }], note: '',
    targetSets: 1, targetMin: 8, targetMax: 12, increment: 2.5, weightBasis: 'per-hand',
    pain: 'unknown', controlled: 'unknown', rir: 'unknown' };
  await importPortionBackup(page, await createBackupArchive({ ...emptyData(), trainings: [old] }, []));
  await editSaved(page, old.exercise);
  await page.getByRole('button', { name: '动作1 各组详情', exact: true }).click();
  await expect(page.getByLabel('动作1 目标次数下限', { exact: true })).toHaveValue('8');
  await expect(page.getByLabel('动作1 目标次数上限', { exact: true })).toHaveValue('12');
  await expect(page.getByLabel('动作1 最小加重', { exact: true })).toHaveValue('2.5');
  await page.getByLabel('动作1 目标次数下限', { exact: true }).fill('13');
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('目标次数下限不能大于上限。', { exact: true }).first()).toBeVisible();
  expect((await storedData(page)).trainings[0].targetMin).toBe(8);
  await page.getByLabel('动作1 目标次数下限', { exact: true }).fill('');
  await page.getByLabel('动作1 目标次数上限', { exact: true }).fill('');
  await page.getByLabel('动作1 最小加重', { exact: true }).fill('');
  await saveForm(page);
  const saved = (await storedData(page)).trainings[0];
  expect(saved.targetMin).toBeUndefined(); expect(saved.targetMax).toBeUndefined(); expect(saved.increment).toBeUndefined();
  expect(saved.exercises?.[0].targetMin).toBeUndefined();
  expect(saved.exercises?.[0].targetMax).toBeUndefined();
  expect(saved.exercises?.[0].increment).toBeUndefined();
  expect(saved.targetSets).toBe(1);
  expect(saved.weightBasis).toBe('per-hand');
  expect(saved.sets).toEqual([{ reps: 10, weight: 20, unit: 'kg', isWarmup: false }]);
  expect(errors).toEqual([]);
});
