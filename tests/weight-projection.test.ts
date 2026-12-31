import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseBackupArchive, createBackupArchive } from '../src/backup';
import { calculateProfileHealth, estimateMaintenance } from '../src/profile-health';
import { emptyData, type MealAnalysis, type MealRecord, type NutrientRange, type Profile } from '../src/types';
import {
  calculateWeightProjection, formatProjectionRates, parseProjectionWindow, serializeProjectionWindow,
  type Coverage, type ProjectionResult, type ProjectionWindow, type StopReason,
} from '../src/weight-projection';

const adult = { ageYears: 30, heightCm: 180, weightKg: 70 };
const auto = { mode: 'auto' } as const;
const manual = (days: number) => ({ mode: 'manual', days }) as const;
const at = (date: string, time = '12:00:00') => new Date(`${date}T${time}`);
const range = (min: number, max = min) => ({ min, max });

function meal(id: string, date: string | Date, calories: NutrientRange | null, overrides: Partial<MealAnalysis> = {}): MealRecord {
  const occurredAt = typeof date === 'string' ? at(date).toISOString() : date.toISOString();
  return {
    id, type: 'meal', createdAt: occurredAt, occurredAt, mealType: '午餐', foodName: id,
    portion: '', note: '', source: 'manual', estimateStatus: 'unknown',
    analyses: [{
      id: id + '-analysis', model: 'local/test', createdAt: occurredAt, sourceVersion: 1,
      analysis: {
        status: calories === null ? 'unknown' : 'estimated', foodName: id, calories,
        protein: null, carbs: null, fat: null, assumptions: [], advice: '', ...overrides,
      },
    }],
  };
}

function projection(meals: readonly MealRecord[], asOf = at('2026-12-02'), window: ProjectionWindow = auto, profile: Profile = adult) {
  return calculateWeightProjection({ meals, asOf, window, profile });
}

function estimated(result: ProjectionResult) {
  assert.ok(result.state === 'estimate', result.state === 'unavailable' ? result.reason : undefined);
  return result;
}

function stopped(result: ProjectionResult, reason: StopReason) {
  assert.equal(result.state, 'unavailable');
  assert.equal(result.reason, reason);
  return result;
}

function covered(result: ProjectionResult): Coverage {
  assert.ok(result.coverage);
  assert.equal(result.coverage.includedDates.length + result.coverage.omitted.length, result.coverage.windowDays);
  return result.coverage;
}

const fixtures = JSON.parse(readFileSync('tests/fixtures/legacy-nutrition-snapshots.json', 'utf8')) as {
  generatedAt: string;
  meals: MealRecord[];
};

test('window preferences round-trip manual 1–30 independently of auto and recover invalid local values', () => {
  assert.equal(serializeProjectionWindow(auto), '{"version":1,"mode":"auto"}');
  assert.deepEqual(parseProjectionWindow(serializeProjectionWindow(auto)), auto);
  for (let days = 1; days <= 30; days += 1) {
    const raw = serializeProjectionWindow(manual(days));
    assert.equal(raw, `{"version":1,"mode":"manual","days":${days}}`);
    assert.deepEqual(parseProjectionWindow(raw), manual(days));
  }
  for (const raw of [null, '', '{', 'null', '"auto"', '[]', '{}', '{"version":1,"mode":"other"}',
    '{"version":2,"mode":"manual","days":3}', '{"version":"1","mode":"manual","days":3}', '{"version":1,"mode":"manual"}',
    ...['"3"', '0', '31', '1.5', 'null', 'true'].map((days) => `{"version":1,"mode":"manual","days":${days}}`)]) {
    assert.deepEqual(parseProjectionWindow(raw), auto, String(raw));
  }
  assert.throws(() => serializeProjectionWindow(manual(31)), /1–30/);
});

test('maintenance uses the exact body baseline regardless of saved calorie target and goal', () => {
  const meals = [meal('known', '2026-12-01', range(1900))];
  const expected = estimated(projection(meals));
  assert.equal(expected.maintenance.kcalPerDay, 2100);
  const profiles: Profile[] = [
    { ...adult, goal: 'fat-loss', calorieTarget: 1900, calorieTargetSource: 'recommended' },
    { ...adult, goal: 'muscle-gain', calorieTarget: 2200, calorieTargetSource: 'recommended' },
    { ...adult, calorieTarget: 12345, calorieTargetSource: 'manual' },
    { ...adult, calorieTargetSource: 'manual' },
  ];
  for (const profile of profiles) assert.deepEqual(projection(meals, undefined, auto, profile), expected);
  assert.deepEqual(estimateMaintenance({ ...adult, weightKg: 70.15 }), { state: 'available', kcalPerDay: 2104.5, ageBasis: 'adult' });

  const light = { ageYears: 30, heightCm: 140, weightKg: 40, goal: 'fat-loss' } as const;
  assert.equal(calculateProfileHealth(light).calories.target, null);
  assert.equal(estimated(projection([meal('known', '2026-12-01', range(1200))], undefined, auto, light)).maintenance.kcalPerDay, 1200);
  const heavy = { ...adult, weightKg: 105, goal: 'fat-loss' } as const;
  assert.equal(calculateProfileHealth(heavy).calories.target, 2850);
  stopped(projection(meals, undefined, auto, heavy), 'maintenance-out-of-range');
  assert.deepEqual(estimateMaintenance({ ...adult, weightKg: 100 }), { state: 'available', kcalPerDay: 3000, ageBasis: 'adult' });
});

test('body validity and raw BMI apply independent limits before projection', () => {
  for (const [profile, reason] of [
    [{}, 'missing-body'],
    [{ ...adult, weightKg: -1 }, 'invalid-body'],
    [{ ...adult, heightCm: NaN }, 'invalid-body'],
    [{ ...adult, heightCm: 139 }, 'body-out-of-range'],
    [{ ...adult, heightCm: 211 }, 'body-out-of-range'],
    [{ ...adult, weightKg: 120.01 }, 'body-out-of-range'],
    [{ ...adult, heightCm: 200, weightKg: 63.999 }, 'body-out-of-range'],
    [{ ...adult, heightCm: 150, weightKg: 78.75 }, 'body-out-of-range'],
    [{ ...adult, weightKg: 100.001 }, 'maintenance-out-of-range'],
  ] as const) {
    assert.deepEqual(estimateMaintenance(profile), { state: 'unavailable', reason });
    stopped(projection([meal('known', '2026-12-01', range(1900))], undefined, auto, profile), reason);
  }
  for (const profile of [{ ...adult, heightCm: 200, weightKg: 64 }, { ...adult, heightCm: 150, weightKg: 78.749 },
    { ...adult, heightCm: 210, weightKg: 80 }]) {
    assert.equal(estimateMaintenance(profile).state, 'available');
  }
});

test('age protections precede intake and body availability while clock and window errors take priority', () => {
  const meals = [meal('known', '2026-12-01', range(1900))];
  for (const ageYears of [18, 64]) {
    assert.equal(estimated(projection(meals, undefined, auto, { ...adult, ageYears })).maintenance.ageBasis, 'adult');
  }
  assert.equal(estimated(projection(meals, undefined, auto, { ...adult, ageYears: undefined })).maintenance.ageBasis, 'assumed-adult');
  for (const [ageYears, reason] of [[17, 'minor'], [65, 'older-adult'], [120, 'older-adult'],
    [0, 'invalid-age'], [121, 'invalid-age'], [30.5, 'invalid-age'], [Infinity, 'invalid-age']] as const) {
    const profile = { ageYears, calorieTarget: 2100, calorieTargetSource: 'manual' } as const;
    stopped(projection([], undefined, auto, profile), reason);
    stopped(projection(meals, undefined, auto, { ...adult, ...profile }), reason);
  }
  stopped(projection([], new Date(NaN), manual(0), { ageYears: 17 }), 'invalid-clock');
  for (const days of [0, 31, 2.5, NaN, '3' as unknown as number]) {
    stopped(projection([], undefined, manual(days), { ageYears: 17 }), 'invalid-window');
  }
  stopped(projection([], undefined, auto, {}), 'no-meals');
  stopped(projection([{ ...meals[0], occurredAt: 'bad' }], undefined, auto, {}), 'no-valid-dates');
});

test('auto uses today on the first day only and switches to a three-day window on day three', () => {
  const meals = [
    meal('早餐', at('2026-12-01', '08:00:00'), range(350)),
    meal('晚餐', at('2026-12-01', '18:00:00'), range(1550)),
    meal('第二日', '2026-12-02', range(2000)),
    meal('第三日', '2026-12-03', range(2200)),
  ];
  const first = stopped(projection(meals, at('2026-12-01')), 'large-gap');
  assert.equal(covered(first).basis, 'today-preview');
  assert.equal(covered(first).windowDays, 1);
  assert.deepEqual(first.meanIntakeKcal, { min: 350, midpoint: 350, max: 350 });
  assert.deepEqual(covered(first).includedDates, ['2026-12-01']);
  const evening = estimated(projection(meals, at('2026-12-01', '19:00:00'), manual(30)));
  assert.equal(evening.meanIntakeKcal.midpoint, 1900);
  assert.equal(covered(evening).windowDays, 30);
  assert.equal(covered(evening).omitted.length, 29);
  assert.ok(covered(evening).omitted.every(({ primary }) => primary === 'before-first'));

  const second = estimated(projection(meals));
  assert.equal(covered(second).windowDays, 1);
  assert.equal(second.coverage.basis, 'through-yesterday');
  assert.deepEqual(second.meanIntakeKcal, evening.meanIntakeKcal);
  const third = estimated(projection(meals, at('2026-12-03')));
  assert.equal(covered(third).windowDays, 3);
  assert.deepEqual(third.coverage.includedDates, ['2026-12-01', '2026-12-02']);
  assert.deepEqual(third.coverage.omitted, [{ date: '2026-11-30', primary: 'before-first', issues: [] }]);
  assert.equal(third.coverage.singleMealDays, 1);
  const fourth = estimated(projection(meals, at('2026-12-04')));
  assert.equal(covered(fourth).windowDays, 3);
  assert.deepEqual(fourth.coverage.includedDates, ['2026-12-01', '2026-12-02', '2026-12-03']);
});

test('manual 1, 2, 3 and 30 honor blank dates and cross month/year without substituting today', () => {
  const meals = [meal('旧餐', '2026-12-10', range(1900)), meal('今天午餐', '2027-01-02', range(2100))];
  const asOf = at('2027-01-02', '13:00:00');
  for (const [window, from] of [[auto, '2026-12-30'], [manual(1), '2027-01-01'], [manual(2), '2026-12-31'],
    [manual(3), '2026-12-30']] as const) {
    const coverage = covered(stopped(projection(meals, asOf, window), 'window-empty'));
    assert.equal(coverage.from, from);
    assert.equal(coverage.through, '2027-01-01');
    assert.ok(coverage.omitted.every(({ primary }) => primary === 'blank'));
  }
  const extended = estimated(projection(meals, asOf, manual(30)));
  assert.equal(covered(extended).from, '2026-12-03');
  assert.deepEqual(extended.coverage.includedDates, ['2026-12-10']);
  assert.equal(extended.meanIntakeKcal.midpoint, 1900);
  const dayBeforeYesterday = meal('前天有餐', '2026-12-31', range(2000));
  assert.deepEqual(covered(estimated(projection([...meals, dayBeforeYesterday], asOf, manual(2)))).includedDates, ['2026-12-31']);
  assert.equal(covered(stopped(projection([meals[0]], at('2026-12-18')), 'window-empty')).windowDays, 3);
  assert.equal(covered(stopped(projection([], asOf), 'no-meals')).windowDays, 1);
});

test('record zones and local calendar ordinals handle DST and exclude future and invalid dates', () => {
  const previousZone = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const first = meal('旧记录用设备日期', at('2026-03-07'), range(1900));
    const next = { ...meal('按餐食时区归日', new Date('2026-03-09T02:30:00Z'), range(2100)), timezone: 'America/Los_Angeles' };
    const later = meal('今日未发生', at('2026-03-09'), range(500));
    const futureDate = { ...next, id: '按记录时区是未来日', timezone: 'Pacific/Kiritimati' };
    const invalidTime = { ...first, id: '坏时间', occurredAt: 'invalid' };
    const invalidZone = { ...first, id: '坏时区', timezone: 'Invalid/Timezone' };
    const view = at('2026-03-09', '00:05:00');
    const result = estimated(projection([next, later, invalidZone, first, invalidTime], view));
    assert.equal(covered(result).windowDays, 3);
    assert.deepEqual(result.coverage.includedDates, ['2026-03-07', '2026-03-08']);
    assert.equal(result.coverage.invalidDateRecords, 2);
    const bookedLater = stopped(projection([later], view), 'no-valid-dates');
    assert.equal(covered(bookedLater).invalidDateRecords, 0);
    const beforeDeviceDate = stopped(projection([futureDate], at('2026-03-08', '23:30:00')), 'no-valid-dates');
    assert.equal(covered(beforeDeviceDate).invalidDateRecords, 0);
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test('meal timestamps reject impossible calendar and clock fields while accepting leap days and ISO offsets', () => {
  const timestampMeal = (id: string, occurredAt: string, timezone?: string): MealRecord => ({
    ...meal(id, '2026-04-30', range(1900)), occurredAt, timezone,
  });
  const malformed = [
    '2026-02-30T12:00:00.000Z',
    '2025-02-29T12:00:00.000Z',
    '2026-04-31T12:00:00.000Z',
    '2026-13-01T12:00:00.000Z',
    '2026-02-28T25:00:00.000Z',
  ].map((timestamp, index) => timestampMeal(`非法时间 ${index + 1}`, timestamp));
  const valid = timestampMeal('合法昨日餐食', '2026-04-30T12:00:00.000Z');
  const result = estimated(projection([...malformed, valid], new Date('2026-05-01T12:00:00.000Z')));
  assert.equal(result.coverage.windowDays, 1);
  assert.deepEqual(result.coverage.includedDates, ['2026-04-30']);
  assert.equal(result.coverage.invalidDateRecords, malformed.length);
});

test('strict meal timestamps accept a leap day and Z, positive and negative ISO offsets', () => {
  const timestampMeal = (id: string, occurredAt: string, timezone: string): MealRecord => ({
    ...meal(id, '2024-02-29', range(1900)), occurredAt, timezone,
  });
  const records = [
    timestampMeal('Z 时区闰日', '2024-02-29T12:00:00.000Z', 'UTC'),
    timestampMeal('正偏移时区', '2024-03-01T12:00:00+08:00', 'Asia/Shanghai'),
    timestampMeal('负偏移时区', '2024-03-02T07:00:00-05:00', 'America/New_York'),
  ];
  const result = estimated(projection(records, new Date('2024-03-03T12:00:00.000Z'), manual(3)));
  assert.deepEqual(result.coverage.includedDates, ['2024-02-29', '2024-03-01', '2024-03-02']);
  assert.equal(result.coverage.invalidDateRecords, 0);
  assert.equal(result.meanIntakeKcal.midpoint, 1900);
});

test('qualifying days average each day once and preserve the unrounded intake interval', () => {
  const meals = [
    meal('只记一餐', '2026-12-01', range(1750, 1850)),
    meal('两餐一', '2026-12-02', range(800, 900)),
    meal('两餐二', '2026-12-02', range(1200, 1300)),
  ];
  const result = estimated(projection(meals, at('2026-12-03')));
  assert.deepEqual(result.meanIntakeKcal, { min: 1875, midpoint: 1950, max: 2025 });
  assert.deepEqual(result.dailyGapKcal, { min: -225, midpoint: -150, max: -75 });
  assert.deepEqual(result.weekKg, { min: -1575 / 7700, midpoint: -1050 / 7700, max: -525 / 7700 });
  assert.deepEqual(result.monthKg, { min: -6750 / 7700, midpoint: -4500 / 7700, max: -2250 / 7700 });
  assert.equal(result.coverage.singleMealDays, 1);
});

test('the direction, spoken labels and converted weight rates use the monthly band', () => {
  const resultFor = (calories: NutrientRange) => estimated(projection([meal('已知', '2026-12-01', calories)]));
  const cases = [
    {
      direction: 'down', calories: range(1900),
      projected: { min: 70 - 6000 / 7700, midpoint: 70 - 6000 / 7700, max: 70 - 6000 / 7700 },
      output: {
        kg: ['−0.8 kg', '−0.18 kg', '−0.8 kg', '−0.18 kg', '约 69.2 kg', '69.2 kg', '未来 30 天约减少 0.8 kg，每周约减少 0.18 kg，估算 30 天后体重约 69.2 kg'],
        jin: ['−1.6 斤', '−0.36 斤', '−1.6 斤', '−0.36 斤', '约 138.4 斤', '138.4 斤', '未来 30 天约减少 1.6 斤，每周约减少 0.36 斤，估算 30 天后体重约 138.4 斤'],
        lb: ['−1.7 lb', '−0.40 lb', '−1.7 lb', '−0.40 lb', '约 152.6 lb', '152.6 lb', '未来 30 天约减少 1.7 lb，每周约减少 0.40 lb，估算 30 天后体重约 152.6 lb'],
      },
    },
    {
      direction: 'up', calories: range(2300),
      projected: { min: 70 + 6000 / 7700, midpoint: 70 + 6000 / 7700, max: 70 + 6000 / 7700 },
      output: {
        kg: ['+0.8 kg', '+0.18 kg', '+0.8 kg', '+0.18 kg', '约 70.8 kg', '70.8 kg', '未来 30 天约增加 0.8 kg，每周约增加 0.18 kg，估算 30 天后体重约 70.8 kg'],
        jin: ['+1.6 斤', '+0.36 斤', '+1.6 斤', '+0.36 斤', '约 141.6 斤', '141.6 斤', '未来 30 天约增加 1.6 斤，每周约增加 0.36 斤，估算 30 天后体重约 141.6 斤'],
        lb: ['+1.7 lb', '+0.40 lb', '+1.7 lb', '+0.40 lb', '约 156.0 lb', '156.0 lb', '未来 30 天约增加 1.7 lb，每周约增加 0.40 lb，估算 30 天后体重约 156.0 lb'],
      },
    },
    {
      direction: 'flat', calories: range(2100),
      projected: { min: 70, midpoint: 70, max: 70 },
      output: {
        kg: ['30 天理论变化基本持平', '每周变化接近 0 kg', '0.0 kg', '0.00 kg', '约 70.0 kg', '70.0 kg', '30 天理论变化基本持平，每周变化接近 0 kg，估算 30 天后体重约 70.0 kg'],
        jin: ['30 天理论变化基本持平', '每周变化接近 0 斤', '0.0 斤', '0.00 斤', '约 140.0 斤', '140.0 斤', '30 天理论变化基本持平，每周变化接近 0 斤，估算 30 天后体重约 140.0 斤'],
        lb: ['30 天理论变化基本持平', '每周变化接近 0 lb', '0.0 lb', '0.00 lb', '约 154.3 lb', '154.3 lb', '30 天理论变化基本持平，每周变化接近 0 lb，估算 30 天后体重约 154.3 lb'],
      },
    },
    {
      direction: 'uncertain', calories: range(2000, 2200),
      projected: { min: 70 - 3000 / 7700, midpoint: 70, max: 70 + 3000 / 7700 },
      output: {
        kg: ['30 天变化方向未定', '每周 −0.09～+0.09 kg', '−0.4～+0.4 kg', '−0.09～+0.09 kg', '约 69.6～70.4 kg', '69.6～70.4 kg', '30 天变化方向未定，未来 30 天约减少 0.4至增加 0.4 kg，每周约减少 0.09至增加 0.09 kg，估算 30 天后体重约 69.6～70.4 kg'],
        jin: ['30 天变化方向未定', '每周 −0.18～+0.18 斤', '−0.8～+0.8 斤', '−0.18～+0.18 斤', '约 139.2～140.8 斤', '139.2～140.8 斤', '30 天变化方向未定，未来 30 天约减少 0.8至增加 0.8 斤，每周约减少 0.18至增加 0.18 斤，估算 30 天后体重约 139.2～140.8 斤'],
        lb: ['30 天变化方向未定', '每周 −0.20～+0.20 lb', '−0.9～+0.9 lb', '−0.20～+0.20 lb', '约 153.5～155.2 lb', '153.5～155.2 lb', '30 天变化方向未定，未来 30 天约减少 0.9至增加 0.9 lb，每周约减少 0.20至增加 0.20 lb，估算 30 天后体重约 153.5～155.2 lb'],
      },
    },
  ] as const;

  for (const scenario of cases) {
    const result = resultFor(scenario.calories);
    assert.equal(result.direction, scenario.direction);
    assert.equal(result.baseWeightKg, 70);
    assert.deepEqual(result.projectedMonthWeightKg, scenario.projected);
    for (const unit of ['kg', 'jin', 'lb'] as const) {
      const [month, week, monthRange, weekRange, projectedWeight, projectedWeightRange, spoken] = scenario.output[unit];
      assert.deepEqual(formatProjectionRates(result, unit), {
        month, week, monthRange, weekRange, projectedWeight, projectedWeightRange, spoken,
      });
    }
  }

  const lossBand = resultFor(range(1880, 1920));
  assert.equal(formatProjectionRates(lossBand, 'kg').monthRange, '−0.9～−0.7 kg');
  const gain = resultFor(range(2300, 2320));
  assert.equal(gain.direction, 'up');
  assert.equal(formatProjectionRates(gain, 'kg').monthRange, '+0.8～+0.9 kg');
  assert.equal(formatProjectionRates(resultFor(range(2100, 2101)), 'kg').projectedWeight, '约 70.0 kg');
  const flat = resultFor(range(2090, 2110));
  assert.equal(flat.direction, 'flat');
  assert.equal(formatProjectionRates(flat, 'lb').month, '30 天理论变化基本持平');
  assert.equal(formatProjectionRates(flat, 'jin').week, '每周变化接近 0 斤');
  assert.equal(resultFor(range(2100)).direction, 'flat');
  const mixed = resultFor(range(2000, 2200));
  assert.equal(mixed.direction, 'uncertain');
  assert.equal(mixed.monthKg.midpoint, 0);
  assert.equal(formatProjectionRates(mixed, 'kg').month, '30 天变化方向未定');
  assert.equal(formatProjectionRates(mixed, 'kg').monthRange, '−0.4～+0.4 kg');
  assert.equal(formatProjectionRates(mixed, 'kg').weekRange, '−0.09～+0.09 kg');
  assert.equal(formatProjectionRates(resultFor(range(2000, 2101)), 'kg').month, '可能下降，也可能接近持平');
  assert.equal(formatProjectionRates(resultFor(range(2099, 2200)), 'kg').month, '可能上升，也可能接近持平');
  assert.equal(formatProjectionRates(resultFor(range(2099, 2200)), 'kg').monthRange, '减少不足 0.1～+0.4 kg');
});

test('uncertain projected weights de-duplicate endpoints that round to the same display value', () => {
  const profile = { ...adult, weightKg: 70.03 };
  const result = estimated(projection([meal('接近持平的区间', '2026-12-01', range(2111.2, 2116.3))], undefined, auto, profile));
  assert.equal(result.direction, 'uncertain');
  assert.equal(formatProjectionRates(result, 'kg').projectedWeight, '约 70.1 kg');
  assert.equal(formatProjectionRates(result, 'kg').projectedWeightRange, '70.1 kg');
});

test('flat projected weight follows the base weight across display rounding boundaries', () => {
  const profile = { ...adult, weightKg: 70.04 };
  const result = estimated(projection([meal('持平带内微增', '2026-12-01', range(2113.776666666667))], undefined, auto, profile));
  assert.equal(result.direction, 'flat');
  assert.ok(Math.abs(result.monthKg.midpoint - 0.049) < 1e-12);
  assert.equal(result.baseWeightKg, 70.04);
  for (const [unit, projectedWeight, projectedWeightRange, spoken] of [
    ['kg', '约 70.0 kg', '70.1 kg', '30 天理论变化基本持平，每周变化接近 0 kg，估算 30 天后体重约 70.0 kg'],
    ['jin', '约 140.1 斤', '140.2 斤', '30 天理论变化基本持平，每周变化接近 0 斤，估算 30 天后体重约 140.1 斤'],
    ['lb', '约 154.4 lb', '154.5 lb', '30 天理论变化基本持平，每周变化接近 0 lb，估算 30 天后体重约 154.4 lb'],
  ] as const) {
    const rates = formatProjectionRates(result, unit);
    assert.equal(rates.projectedWeight, projectedWeight);
    assert.equal(rates.projectedWeightRange, projectedWeightRange);
    assert.equal(rates.spoken, spoken);
  }
});

test('large gaps check both ends at the inclusive half-baseline or 1,200 kcal boundary', () => {
  const calculate = (calories: NutrientRange, profile: Profile = adult) =>
    projection([meal('待验证热量', '2026-12-01', calories)], undefined, auto, profile);
  estimated(calculate(range(1050, 3150)));
  for (const calories of [range(1049.99, 2100), range(2100, 3150.01)]) {
    const blocked = stopped(calculate(calories), 'large-gap');
    assert.deepEqual(blocked.meanIntakeKcal, { ...calories, midpoint: (calories.min + calories.max) / 2 });
    assert.equal('monthKg' in blocked || 'weekKg' in blocked, false);
  }
  const heavy = { ...adult, weightKg: 90 };
  assert.equal(estimated(calculate(range(1650), heavy)).dailyGapKcal.midpoint, -1050);
  for (const calories of [1500, 3900]) estimated(calculate(range(calories), heavy));
  for (const calories of [1499.99, 3900.01]) stopped(calculate(range(calories), heavy), 'large-gap');
});

test('missing macros and recorded zero meals may contribute but missing energy excludes the entire day', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03'];
  const meals = [
    meal('无宏量', dates[0], range(1900)),
    meal('零热量饮品', dates[0], range(0)),
    meal('整天只记零热量', dates[1], range(0)),
    meal('只知道部分日热量', dates[2], range(2100)),
    meal('当天另一餐缺热量', dates[2], null, { status: 'estimated', protein: range(0) }),
  ];
  const result = estimated(projection(meals, at('2026-12-04')));
  assert.deepEqual(covered(result).includedDates, [dates[0]]);
  assert.equal(result.meanIntakeKcal.midpoint, 1900);
  assert.equal(result.coverage.singleMealDays, 0);
  assert.deepEqual(result.coverage.omitted.map(({ primary }) => primary), ['zero-only', 'missing-kcal']);
  stopped(projection([meals[2]], at('2026-12-03')), 'zero-only');
});

test('current approximate intake is allowed when confirmed and complete, with explicit omissions and photos excluded', () => {
  const date = '2026-12-01';
  const full = meal('数量已核对', date, range(1880, 1920), {
    status: 'approximate', nutritionSource: { provider: 'manual', method: 'reference-quantity-v1', coverage: 'complete' },
    coverage: { counted: 1, matched: 1, total: 1, unknownLabels: [] },
    components: [{ foodId: null, grams: null, label: '熟食', uncertainty: [], userQuantity: { unit: 'g', amount: 500, origin: 'user' } }],
  });
  const base = full.analyses![0].analysis;
  const completePhoto = meal('已计算实际食用量的旧照片', date, base.calories, { ...base, estimateScope: 'photo_serving' });
  assert.equal(estimated(projection([completePhoto])).meanIntakeKcal.midpoint, 1900);
  assert.equal(estimated(projection([full])).meanIntakeKcal.midpoint, 1900);
  const photo = meal('照片整盘', date, range(1900), { estimateScope: 'photo_serving', coverage: base.coverage });
  const incomplete = meal('只计算一道菜', date, base.calories, {
    ...base, coverage: { counted: 1, matched: 1, total: 2, unknownLabels: ['配菜'] },
  });
  const explicit = meal('有未计入菜品标记', date, base.calories, {
    ...base, coverage: { counted: 1, matched: 1, total: 1, unknownLabels: ['遗漏菜品'] },
  });
  for (const invalid of [photo, incomplete, explicit]) {
    const energyKnown = meal('当天另有热量', date, range(350));
    const blocked = stopped(projection([invalid, energyKnown]), 'partial-intake');
    assert.deepEqual(covered(blocked).includedDates, []);
    assert.equal(blocked.meanIntakeKcal, null);
  }
  const overridden = meal('手填整餐', date, range(1900), {
    estimateScope: 'photo_serving',
    nutritionSource: { provider: 'manual', method: 'manual-total-v1', coverage: 'incomplete' },
    coverage: incomplete.analyses![0].analysis.coverage,
  });
  assert.equal(estimated(projection([overridden])).meanIntakeKcal.midpoint, 1900);
});

test('old valid totals have precedence and a non-current last analysis never supplies intake', () => {
  const date = '2026-12-01';
  const record = meal('编辑后旧分析', date, range(1900));
  const version = record.analyses![0];
  const stale: MealRecord = { ...record, revision: 2, analyses: [{ ...version, sourceVersion: 2 }, version] };
  stopped(projection([stale]), 'missing-kcal');
  const background = { ...meal('待识别照片', date, null), source: 'photo' as const, analyses: [] };
  stopped(projection([background]), 'missing-kcal');
  const withLegacy: MealRecord = { ...stale, estimateStatus: 'estimated', estimate: { calories: 1925, protein: 0, carbs: 0, fat: 0 } };
  assert.equal(estimated(projection([withLegacy])).meanIntakeKcal.midpoint, 1925);
  assert.equal(estimated(projection([{ ...record, analyses: [version, { ...version, analysis: { ...version.analysis, estimateScope: 'photo_serving' } }],
    estimateStatus: withLegacy.estimateStatus, estimate: withLegacy.estimate }])).meanIntakeKcal.midpoint, 1925);
});

test('the latest unreviewed action considers only meals inside the selected window', () => {
  const { analysis } = fixtures.meals[2].analyses![0];
  const unreviewed = (id: string, date: string, time: string) => meal(id, at(date, time), analysis.calories, analysis);
  const meals = [unreviewed('今天不计入', '2026-12-03', '08:00:00'), unreviewed('昨天晚餐', '2026-12-02', '18:00:00'),
    unreviewed('昨天午餐', '2026-12-02', '12:00:00'), unreviewed('前天晚餐', '2026-12-01', '20:00:00')];
  const result = stopped(projection(meals, at('2026-12-03'), manual(1)), 'unreviewed');
  assert.ok(result.reason === 'unreviewed');
  assert.equal(result.unreviewedMealId, '昨天晚餐');
  const retained = estimated(projection([
    unreviewed('有效日之外待核对晚餐', '2026-12-01', '20:00:00'),
    meal('窗口内有效日', at('2026-12-02', '12:00:00'), range(1900)),
  ], at('2026-12-03'), manual(2)));
  assert.deepEqual(retained.coverage.includedDates, ['2026-12-02']);
  assert.equal(retained.unreviewedMealId, '有效日之外待核对晚餐');
  assert.equal(JSON.parse(JSON.stringify(retained)).unreviewedMealId, '有效日之外待核对晚餐');
  const manualUnreviewed = fixtures.meals[3].analyses![0].analysis;
  stopped(projection([meal('只补了宏量', '2026-12-01', manualUnreviewed.calories, manualUnreviewed)]), 'unreviewed');
});

test('all day issues are retained once and invalid sums, ranges and legacy points are isolated', () => {
  const date = '2026-12-01';
  const mixed = fixtures.meals[2].analyses![0].analysis;
  const meals = [
    meal('需要核对的常规份量', date, mixed.calories, mixed),
    meal('没有热量', date, null),
    meal('照片非摄入', date, range(500), { estimateScope: 'photo_serving' }),
    meal('反向', date, range(900, 800)),
  ];
  const result = stopped(projection(meals, at('2026-12-02'), manual(1)), 'invalid-intake');
  assert.deepEqual(covered(result).omitted, [{ date, primary: 'invalid-intake',
    issues: ['invalid-intake', 'missing-kcal', 'partial-intake', 'unreviewed'] }]);
  const before = meal('另一日热量缺失', '2026-11-30', null);
  const bad = meal('后一日热量倒置', date, range(3, 2));
  stopped(projection([bad, before], undefined, manual(2)), 'invalid-intake');
  for (const calories of [range(-1, 1), range(1700, Infinity), range(NaN, 2000), range(10_000.01)]) {
    stopped(projection([meal('坏区间', date, calories)]), 'invalid-intake');
  }
  stopped(projection([meal('展示上界可达', date, range(10_000))]), 'large-gap');
  stopped(projection([meal('超大餐食一', date, range(Number.MAX_VALUE)), meal('超大餐食二', date, range(Number.MAX_VALUE))]), 'invalid-intake');
  stopped(projection([meal('有效但合计超上限一', date, range(5050)), meal('有效但合计超上限二', date, range(5050))]), 'invalid-intake');
  const legacy: MealRecord = { ...meal('旧版非有限值', date, range(2100)), estimateStatus: 'estimated',
    estimate: { calories: NaN, protein: 0, carbs: 0, fat: 0 } };
  stopped(projection([legacy]), 'invalid-intake');
});

test('all four frozen meals pass strict ZIP restoration and retain the expected projection eligibility', async () => {
  const { data } = await parseBackupArchive(await createBackupArchive({ ...emptyData(), meals: fixtures.meals }, [], fixtures.generatedAt));
  const asOf = at('2026-11-16');
  const dinner = meal('同一天其他已知餐食', '2026-11-15', range(1600));
  const [ingredient, partial, approximate, legacyManual] = data.meals;
  const eligible = estimated(projection([ingredient, dinner], asOf));
  assert.deepEqual(eligible.meanIntakeKcal, { min: 1872.5, midpoint: 1892, max: 1911.5 });
  stopped(projection([partial, dinner], asOf), 'partial-intake');
  for (const unreviewed of [approximate, legacyManual]) {
    const result = stopped(projection([unreviewed, dinner], asOf), 'unreviewed');
    assert.ok(result.reason === 'unreviewed');
    assert.equal(result.unreviewedMealId, unreviewed.id);
  }
});
