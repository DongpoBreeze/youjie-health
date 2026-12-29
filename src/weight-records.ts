import { calculateProfileHealth, PROFILE_BODY_BOUNDS } from './profile-health';
import type { Profile, WeightRecord } from './types';

export function isValidWeightKg(value: unknown): value is number {
  const { min, max } = PROFILE_BODY_BOUNDS.weightKg;
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function latestWeightRecord(weights: readonly WeightRecord[]): WeightRecord | undefined {
  let latest: WeightRecord | undefined;
  let latestTime = -Infinity;
  for (const record of weights) {
    const time = Date.parse(record.occurredAt);
    if (!Number.isFinite(time) || !isValidWeightKg(record.weightKg)) continue;
    if (!latest || time > latestTime || (time === latestTime && Date.parse(record.createdAt) > Date.parse(latest.createdAt))) {
      latest = record;
      latestTime = time;
    }
  }
  return latest;
}

export function refreshRecommendedCalorieTarget(profile: Profile): Profile {
  if (profile.calorieTargetSource !== 'recommended') return profile;
  const recommended = calculateProfileHealth(profile).calories.target;
  if (recommended === null) {
    const { calorieTarget: _previousTarget, ...rest } = profile;
    return rest;
  }
  return { ...profile, calorieTarget: recommended };
}

export function syncProfileWeight(profile: Profile, weights: WeightRecord[]): Profile {
  const latest = latestWeightRecord(weights);
  return latest ? refreshRecommendedCalorieTarget({ ...profile, weightKg: latest.weightKg }) : profile;
}
