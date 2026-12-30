import type { NutrientRange } from "./types";

export type CalorieTargetState = "no-target" | "unknown" | "within" | "crossing" | "over";

export type CalorieTargetEvaluation = {
  state: CalorieTargetState;
  incomplete: boolean;
  unconfirmedOnly: boolean;
  hasSuggestedOnly: boolean;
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
  {
    unconfirmedOnly = false, hasSuggestedOnly = false, confirmedMinCalories,
  }: { unconfirmedOnly?: boolean; hasSuggestedOnly?: boolean; confirmedMinCalories?: number | null } = {},
): CalorieTargetEvaluation {
  const validRange = range && Number.isFinite(range.min) && Number.isFinite(range.max)
    && range.min >= 0 && range.max >= range.min ? range : null;
  const validTarget = target !== null && Number.isFinite(target) && target > 0 ? target : null;
  const midpoint = validRange ? validRange.min + (validRange.max - validRange.min) / 2 : null;
  const result = {
    incomplete: incomplete || hasSuggestedOnly, unconfirmedOnly, hasSuggestedOnly,
    range: validRange, target: validTarget, midpoint, barTargetPosition,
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

  const overThreshold = validTarget * 1.05;
  const confirmedOver = typeof confirmedMinCalories === "number" && Number.isFinite(confirmedMinCalories)
    && confirmedMinCalories > overThreshold ? confirmedMinCalories : null;
  if (unconfirmedOnly && confirmedOver === null) {
    return { ...comparison, state: "crossing", deltaLabel: "按常规份量估算 · 核对克数后判定达标" };
  }

  if (confirmedOver !== null || min > overThreshold) {
    if (hasSuggestedOnly && confirmedOver === null) {
      return { ...comparison, state: "crossing", deltaLabel: "含未核对常规份量 · 请核对克数" };
    }
    const overBy = Math.round((confirmedOver ?? min) - validTarget);
    const deltaLabel = hasSuggestedOnly
      ? (overBy === 0 ? "已核对部分已略超目标" : `已核对部分已至少超出 ${overBy} kcal`)
      : (overBy === 0 ? "至少超出不足 1 kcal" : `至少超出 ${overBy} kcal`);
    return { ...comparison, state: "over", overBy, deltaLabel };
  }
  if (min > validTarget) {
    const overBy = Math.round(min - validTarget);
    const deltaLabel = hasSuggestedOnly ? "含未核对常规份量 · 请核对克数"
      : overBy === 0 ? "略高于目标（5% 容差内）" : `略高 ${overBy} kcal（5% 容差内）`;
    return { ...comparison, state: "crossing", overBy, deltaLabel };
  }
  if (max > validTarget) return { ...comparison, state: "crossing", deltaLabel: "可能超出目标" };

  const remaining = Math.round(validTarget - midpoint);
  const deltaLabel = hasSuggestedOnly ? "含未核对常规份量 · 暂未超标"
    : incomplete ? "已知小计未超"
      : midpoint === validTarget ? "已达目标" : remaining === 0 ? "接近目标" : `还剩 ${remaining} kcal`;
  return { ...comparison, state: "within", remaining, deltaLabel };
}
