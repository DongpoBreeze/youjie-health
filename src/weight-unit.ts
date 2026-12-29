/** Device-local weight display preference; stored records and profile stay in kg. */
export const WEIGHT_UNIT_KEY = '@health-compass/weight-unit-v1';

export type WeightDisplayUnit = 'kg' | 'jin' | 'lb';

export const WEIGHT_DISPLAY_UNITS: readonly WeightDisplayUnit[] = ['kg', 'jin', 'lb'] as const;

const JIN_PER_KG = 2;
const LB_PER_KG = 2.20462262185;

export function isWeightDisplayUnit(value: unknown): value is WeightDisplayUnit {
  return value === 'kg' || value === 'jin' || value === 'lb';
}

export function parseWeightUnit(raw: string | null): WeightDisplayUnit {
  if (raw === null) return 'kg';
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed
      && typeof parsed === 'object'
      && !Array.isArray(parsed)
      && 'version' in parsed
      && (parsed as { version: unknown }).version === 1
      && 'unit' in parsed
      && isWeightDisplayUnit((parsed as { unit: unknown }).unit)
    ) {
      return (parsed as { unit: WeightDisplayUnit }).unit;
    }
  } catch {
    // Corrupted device preference falls back safely to kg without affecting health records.
  }
  return 'kg';
}

export function serializeWeightUnit(unit: WeightDisplayUnit): string {
  if (!isWeightDisplayUnit(unit)) throw new Error('请选择有效的体重单位。');
  return JSON.stringify({ version: 1, unit });
}

export function weightUnitLabel(unit: WeightDisplayUnit): string {
  return unit === 'jin' ? '斤' : unit;
}

export function weightUnitTitle(unit: WeightDisplayUnit): string {
  return unit === 'kg' ? '公斤 (kg)' : unit === 'jin' ? '斤 (0.5 kg)' : '磅 (lb)';
}

export function kgToWeightUnit(kg: number, unit: WeightDisplayUnit): number {
  if (unit === 'jin') return kg * JIN_PER_KG;
  if (unit === 'lb') return kg * LB_PER_KG;
  return kg;
}

export function weightUnitToKg(value: number, unit: WeightDisplayUnit): number {
  if (unit === 'jin') return value / JIN_PER_KG;
  if (unit === 'lb') return value / LB_PER_KG;
  return value;
}

/** Rounds converted user input cleanly when converting to kg or switching units. */
export function roundWeightInput(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function weightUnitBounds(unit: WeightDisplayUnit): { min: number; max: number } {
  if (unit === 'jin') return { min: 40, max: 600 };
  if (unit === 'lb') return { min: 44.1, max: 661.4 };
  return { min: 20, max: 300 };
}

/** Formats a weight number in the chosen unit. When unit is kg and digits is omitted, preserves raw kg representation. */
export function formatWeightNumber(kg: number, unit: WeightDisplayUnit, digits?: number): string {
  const converted = kgToWeightUnit(kg, unit);
  if (digits !== undefined) return converted.toFixed(digits);
  if (unit === 'kg') return String(kg);
  const rounded = roundWeightInput(converted, 1);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatWeight(kg: number, unit: WeightDisplayUnit, digits?: number): string {
  return `${formatWeightNumber(kg, unit, digits)} ${weightUnitLabel(unit)}`;
}

export function formatWeightDelta(deltaKg: number, unit: WeightDisplayUnit): string {
  const unitText = weightUnitLabel(unit);
  const converted = kgToWeightUnit(deltaKg, unit);
  if (converted !== 0 && Math.abs(converted) < 0.005) {
    return converted > 0 ? `增加不足 0.01 ${unitText}` : `减少不足 0.01 ${unitText}`;
  }
  const amount = Math.abs(converted).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  return `${converted > 0 ? '+' : converted < 0 ? '-' : ''}${amount} ${unitText}`;
}

export function formatWeightRange(minKg: number, maxKg: number, unit: WeightDisplayUnit): string {
  const unitText = weightUnitLabel(unit);
  return `${kgToWeightUnit(minKg, unit).toFixed(1)}–${kgToWeightUnit(maxKg, unit).toFixed(1)} ${unitText}`;
}
