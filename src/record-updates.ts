import type { AppData, MealRecord, Profile, SleepRecord, TrainingRecord, WeightRecord, WorkoutTemplate } from './types';
import type { MealDraft, PhotoAnalysisResult, SleepDraft, TrainingDraft, WeightDraft } from './ui/app-types';
import { localDate, recordLocalDate, uid } from './domain';
import { isValidWeightKg, refreshRecommendedCalorieTarget, syncProfileWeight } from './weight-records';

export { syncProfileWeight };

type Collection = 'meals' | 'trainings' | 'sleeps' | 'weights';
type RecordOf<C extends Collection> = NonNullable<AppData[C]>[number];

/** Edits must advance the version even for multiple commits in one millisecond. */
function nextUpdatedAt(record: { createdAt: string; updatedAt?: string }): string {
  const previous = Date.parse(record.updatedAt ?? record.createdAt);
  return new Date(Number.isFinite(previous) ? Math.max(Date.now(), previous + 1) : Date.now()).toISOString();
}

/** Insert a new record at the front, or replace an existing one keeping its id and createdAt. */
function upsert<C extends Collection>(
  current: AppData,
  collection: C,
  missing: string,
  id: string | undefined,
  create: () => RecordOf<C>,
  update: (old: RecordOf<C>) => RecordOf<C>,
): AppData {
  const list = (current[collection] ?? []) as RecordOf<C>[];
  if (!id) return { ...current, [collection]: [create(), ...list] };
  const old = list.find((item) => item.id === id);
  if (!old) throw new Error(missing);
  const item = update(old);
  return { ...current, [collection]: list.map((value) => (value.id === id ? item : value)) };
}

/** Meals keep every previous revision and the analyses produced for each one. */
export function upsertMeal(current: AppData, draft: MealDraft, id?: string, photoAnalysis?: PhotoAnalysisResult): AppData {
  const photoVersions = (sourceVersion: number) => {
    if (!photoAnalysis) return [];
    const { history, ...latest } = photoAnalysis;
    return [...(history ?? []), latest].map((version) => ({ id: uid(), ...version, sourceVersion }));
  };
  return upsert(current, 'meals', '这条饮食记录已不存在', id,
    (): MealRecord => ({
      ...draft, id: uid(), type: 'meal', createdAt: new Date().toISOString(), revision: 1,
      analyses: photoAnalysis ? photoVersions(1) : undefined,
    }),
    (old) => {
      const { revisions: previousRevisions, ...snapshot } = old;
      const revision = (old.revision ?? 1) + 1;
      return {
        ...old, ...draft, id: old.id, type: 'meal', createdAt: old.createdAt, revision,
        updatedAt: new Date().toISOString(),
        revisions: [...(previousRevisions ?? []), snapshot],
        analyses: photoAnalysis ? [...(old.analyses ?? []), ...photoVersions(revision)] : old.analyses,
      };
    });
}

export function upsertTraining(current: AppData, draft: TrainingDraft, id?: string): AppData {
  return upsert(current, 'trainings', '这条训练记录已不存在', id,
    (): TrainingRecord => ({ ...draft, id: uid(), type: 'training', createdAt: new Date().toISOString() }),
    (old) => ({ ...old, ...draft, id: old.id, type: 'training', createdAt: old.createdAt, updatedAt: nextUpdatedAt(old) }));
}

export function upsertSleep(current: AppData, draft: SleepDraft, id?: string): AppData {
  if (current.sleeps.some((record) => record.id !== id && record.fellAsleepAt === draft.fellAsleepAt && record.wokeAt === draft.wokeAt))
    throw new Error('已经有相同入睡和起床时间的睡眠记录。请打开原记录修改。');
  return upsert(current, 'sleeps', '这条睡眠记录已不存在', id,
    (): SleepRecord => ({ ...draft, id: uid(), type: 'sleep', createdAt: new Date().toISOString() }),
    (old) => ({ ...old, ...draft, id: old.id, type: 'sleep', createdAt: old.createdAt, updatedAt: nextUpdatedAt(old) }));
}

export function upsertWeight(current: AppData, draft: WeightDraft, id?: string): AppData {
  if (!isValidWeightKg(draft.weightKg)) throw new Error('体重应为 20–300 kg 之间的有效数字。');
  if (!Number.isFinite(Date.parse(draft.occurredAt))) throw new Error('体重记录时间无效。');
  const next = upsert(current, 'weights', '这条体重记录已不存在', id,
    (): WeightRecord => ({ ...draft, id: uid(), type: 'weight', createdAt: new Date().toISOString() }),
    (old) => ({ ...old, ...draft, id: old.id, type: 'weight', createdAt: old.createdAt, updatedAt: nextUpdatedAt(old) }));
  return { ...next, profile: syncProfileWeight(next.profile, next.weights ?? []) };
}

/** The profile form and its optional weight entry commit together. */
export function upsertProfileWithWeight(current: AppData, profile: Profile, nowIso = new Date().toISOString()): AppData {
  const saved = { ...current, profile: refreshRecommendedCalorieTarget(profile) };
  const weightKg = profile.weightKg;
  if (!isValidWeightKg(weightKg) || weightKg === current.profile.weightKg) return saved;
  if (!Number.isFinite(Date.parse(nowIso))) throw new Error('体重记录时间无效。');
  const weights = current.weights ?? [];
  const date = localDate(nowIso);
  if (weights.some((record) => record.weightKg === weightKg && recordLocalDate(record) === date)) return saved;
  return {
    ...saved,
    weights: [{
      id: uid(), type: 'weight', occurredAt: nowIso, createdAt: nowIso, weightKg, note: '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }, ...weights],
  };
}

/** Templates are matched by case-insensitive name; saving an existing name replaces it in place. */
export function upsertWorkoutTemplate(current: AppData, template: Omit<WorkoutTemplate, 'id'>): AppData {
  const templates = current.workoutTemplates ?? [];
  const key = template.name.trim().toLocaleLowerCase();
  const index = templates.findIndex((item) => item.name.trim().toLocaleLowerCase() === key);
  const saved: WorkoutTemplate = {
    ...template,
    name: template.name.trim(),
    exercises: template.exercises.map((item) => ({ ...item, name: item.name.trim() })),
    id: index < 0 ? uid() : templates[index].id,
  };
  const workoutTemplates = index < 0 ? [...templates, saved] : templates.map((item, itemIndex) => itemIndex === index ? saved : item);
  return { ...current, workoutTemplates };
}

export function renameWorkoutTemplate(current: AppData, id: string, nextName: string): AppData {
  const templates = current.workoutTemplates ?? [];
  const index = templates.findIndex((template) => template.id === id);
  if (index < 0) throw new Error('找不到要重命名的训练模板。');
  const name = nextName.trim();
  if (!name) throw new Error('训练模板名称不能为空。');
  const normalizedName = name.toLocaleLowerCase();
  if (templates.some((template) => template.id !== id && template.name.trim().toLocaleLowerCase() === normalizedName)) {
    throw new Error('已有同名训练模板，请换一个名称。');
  }
  return { ...current, workoutTemplates: templates.map((template) => template.id === id ? { ...template, name } : template) };
}

export function deleteWorkoutTemplate(current: AppData, id: string): AppData {
  const templates = current.workoutTemplates ?? [];
  const workoutTemplates = templates.filter((template) => template.id !== id);
  return workoutTemplates.length === templates.length ? current : { ...current, workoutTemplates };
}
