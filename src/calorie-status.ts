import type { NutrientRange } from "./types";

export type CalorieTargetState = "no-target" | "unknown" | "within" | "crossing" | "over";

export type CalorieTargetEvaluation = {
  state: CalorieTargetState;
  incomplete: boolean;
  range: NutrientRange | null;
  target: number | null;
  midpoint: number | null;
  percent: number | null;
  percentLabel: string;
  remaining: number | null;
  overBy: number | null;
  deltaLabel: string | null;
  barTargetPosition: number;
  barMinRatio: number | null;
  barMaxRatio: number | null;
};

const barTargetPosition = 0.8;

export function evaluateCalorieTarget(
  range: NutrientRange | null,
  target: number | null,
  incomplete = false,
): CalorieTargetEvaluation {
  const validRange = range && Number.isFinite(range.min) && Number.isFinite(range.max)
    && range.min >= 0 && range.max >= range.min ? range : null;
  const validTarget = target !== null && Number.isFinite(target) && target > 0 ? target : null;
  const midpoint = validRange ? validRange.min + (validRange.max - validRange.min) / 2 : null;
  const result = {
    incomplete, range: validRange, target: validTarget, midpoint, barTargetPosition,
    percent: null, percentLabel: "—", remaining: null, overBy: null, deltaLabel: null,
    barMinRatio: null, barMaxRatio: null,
  };

  if (validTarget === null) return { ...result, state: "no-target" };
  if (!validRange || midpoint === null) return { ...result, state: "unknown" };

  const { min, max } = validRange;
  const percent = (midpoint / validTarget) * 100;
  const comparison = {
    ...result,
    percent: Number.isFinite(percent) ? percent : null,
    percentLabel: Number.isFinite(percent) ? `${Number(percent.toFixed(1))}%` : ">100%",
    barMinRatio: Math.min(1, (min / validTarget) * barTargetPosition),
    barMaxRatio: Math.min(1, (max / validTarget) * barTargetPosition),
  };

  if (min > validTarget) {
    const overBy = Math.round(min - validTarget);
    return { ...comparison, state: "over", overBy, deltaLabel: overBy === 0 ? "至少超出不足 1 kcal" : `至少超出 ${overBy} kcal` };
  }
  if (max > validTarget) return { ...comparison, state: "crossing", deltaLabel: "可能超出目标" };

  const remaining = Math.round(validTarget - midpoint);
  const deltaLabel = incomplete ? "已知小计未超"
    : midpoint === validTarget ? "已达目标" : remaining === 0 ? "接近目标" : `还剩 ${remaining} kcal`;
  return { ...comparison, state: "within", remaining, deltaLabel };
}
