export const RULER_MIN_GRAMS = 5;
export const RULER_MAX_GRAMS = 1000;
export const RULER_STEP_GRAMS = 5;
export const RULER_TICK_GRAMS = 10;
export const RULER_MAJOR_GRAMS = 100;
export const RULER_PX_PER_GRAM = 1.6;
export const RULER_DEFAULT_EMPTY_GRAMS = 100;

export function clampRulerGrams(grams: number): number {
  return Math.min(RULER_MAX_GRAMS, Math.max(RULER_MIN_GRAMS, grams));
}

export function snapRulerGrams(grams: number): number {
  return clampRulerGrams(Math.round(grams / RULER_STEP_GRAMS) * RULER_STEP_GRAMS);
}

export function stepRulerGrams(currentGrams: number | null, delta: number): number {
  const current = currentGrams ?? RULER_DEFAULT_EMPTY_GRAMS;
  if (current <= RULER_MIN_GRAMS && delta < 0) return current;
  if (current > RULER_MAX_GRAMS) {
    return Math.min(100_000, Math.max(RULER_MIN_GRAMS, Math.round(current + delta)));
  }
  return snapRulerGrams(current + delta);
}

export function visibleRulerTicks(centerGrams: number, viewportWidth: number) {
  const halfWindowGrams = viewportWidth / (2 * RULER_PX_PER_GRAM) + 30;
  const firstTick = Math.max(0, Math.ceil((centerGrams - halfWindowGrams) / RULER_TICK_GRAMS) * RULER_TICK_GRAMS);
  const lastTick = Math.min(RULER_MAX_GRAMS, centerGrams + halfWindowGrams);
  const ticks: { grams: number; offsetPx: number; major: boolean; halfMajor: boolean }[] = [];
  for (let grams = firstTick; grams <= lastTick; grams += RULER_TICK_GRAMS) {
    ticks.push({
      grams,
      offsetPx: (grams - centerGrams) * RULER_PX_PER_GRAM,
      major: grams % RULER_MAJOR_GRAMS === 0,
      halfMajor: grams % RULER_MAJOR_GRAMS === RULER_MAJOR_GRAMS / 2,
    });
  }
  return ticks;
}
