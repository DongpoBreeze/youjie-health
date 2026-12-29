import { exerciseProgressionAdvice, previousExercisePerformance, trainingExercises } from "../domain";
import type { ExerciseSet, TrainingExercise, TrainingRecord, WorkoutTemplate } from "../types";
import type { TrainingDraft } from "./app-types";
import { errorText, localDateTime, parseDateTime } from "./format";
import { compatibleDraft } from "./useFormDraft";

// `id` is a render key only; it is never copied into the saved record.
export type SetState = { id: string; reps: string; weight: string; unit: "kg" | "lb"; warmup: boolean };
type ProgressionFields = Pick<TrainingExercise, "weightBasis" | "targetSets" | "targetMin" | "targetMax" | "increment">;
export type BlockPlan = {
  name: string; unit: SetState["unit"]; weightBasis: NonNullable<TrainingExercise["weightBasis"]> | "";
  targetSets: string; targetMin: string; targetMax: string; increment: string;
};
export type BlockState = { id: string; name: string; sets: SetState[]; plan: BlockPlan };
export type TrainingState = {
  occurredAt: string;
  mode: "strength" | "cardio";
  // Cardio: the activity name. Strength: the optional session name (e.g. 推日).
  exercise: string;
  duration: string;
  blocks: BlockState[];
  note: string;
  pain: TrainingRecord["pain"];
  controlled: TrainingRecord["controlled"];
  rir: TrainingRecord["rir"];
  targetSets: string;
  targetMin: string;
  targetMax: string;
  increment: string;
  basis: "total" | "per-hand" | "bodyweight";
  // An empty string persists an explicit removal when a draft is serialized.
  videoUri: string;
};
export const MAX_SETS = 30;
export const MAX_EXERCISES = 20;
const DEFAULT_SETS = 3;
export const builtInExerciseNames = [
  "深蹲", "卧推", "硬拉", "肩推", "划船", "引体向上", "弓步蹲", "腿举",
  "俯卧撑", "卷腹", "双杠臂屈伸", "仰卧起坐", "波比跳", "深蹲跳", "平板支撑", "臀桥", "提踵", "登山跑",
];
const defaultBodyweightExercises = new Set([
  "引体向上", "俯卧撑", "卷腹", "双杠臂屈伸", "仰卧起坐", "波比跳", "深蹲跳",
]);
export function isDefaultBodyweightExercise(name: string): boolean {
  return defaultBodyweightExercises.has(exerciseKey(name));
}
const exerciseKey = (name: string) => name.trim().toLocaleLowerCase();
const emptySet = (id: string, unit: SetState["unit"] = "kg"): SetState => ({ id, reps: "", weight: "", unit, warmup: false });
export const blockPlan = (name = "", unit: SetState["unit"] = "kg", fields: ProgressionFields = {}): BlockPlan => ({
  name, unit, weightBasis: fields.weightBasis ?? "", targetSets: String(fields.targetSets ?? ""),
  targetMin: String(fields.targetMin ?? ""), targetMax: String(fields.targetMax ?? ""), increment: String(fields.increment ?? ""),
});
export const emptyBlock = (id: string, unit: SetState["unit"] = "kg", name = "", count = DEFAULT_SETS): BlockState =>
  ({ id, name, sets: Array.from({ length: count }, (_, index) => emptySet(`${id}-set-${index}`, unit)), plan: blockPlan() });
const toSetState = (set: ExerciseSet, id: string): SetState =>
  ({ id, reps: String(set.reps), weight: String(set.weight), unit: set.unit, warmup: Boolean(set.isWarmup) });
const sessionTitle = (initial: TrainingRecord, exercises: TrainingExercise[]) => {
  // Titles derived from exercise names are not shown as a separate session name.
  const derived = exercises.map((item) => item.name).join("、");
  return initial.exercise === derived || initial.exercise === exercises[0]?.name ? "" : initial.exercise;
};
export const trainingState = (initial: TrainingRecord | undefined, now: string): TrainingState => {
  const strength = initial && initial.mode !== "cardio";
  const exercises = strength ? trainingExercises(initial) : [];
  return {
    occurredAt:
      localDateTime(initial?.occurredAt) ||
      localDateTime(now),
    mode: initial?.mode ?? "strength",
    exercise: !initial ? "" : strength ? sessionTitle(initial, exercises) : initial.exercise,
    duration:
      initial?.durationMinutes === undefined
        ? ""
        : String(initial.durationMinutes),
    blocks: exercises.length
      ? exercises.map((item, index) => {
          const id = `initial-block-${index}`;
          return {
            id,
            name: item.name,
            sets: item.sets.length
              ? item.sets.map((set, position) => toSetState(set, `${id}-set-${position}`))
              : [emptySet(`${id}-set-0`)],
            plan: blockPlan(item.name, item.sets[0]?.unit, item),
          };
        })
      : [emptyBlock("initial-block-0")],
    note: initial?.note ?? "",
    pain: initial?.pain ?? "unknown",
    controlled: initial?.controlled ?? "unknown",
    rir: initial?.rir ?? "unknown",
    targetSets:
      initial?.targetSets === undefined ? "" : String(initial.targetSets),
    targetMin: initial?.targetMin === undefined ? "" : String(initial.targetMin),
    targetMax: initial?.targetMax === undefined ? "" : String(initial.targetMax),
    increment: initial?.increment === undefined ? "" : String(initial.increment),
    basis: initial?.weightBasis ?? "total",
    videoUri: initial?.videoUri ?? "",
  };
};

/** Upgrades drafts saved by the single-exercise form (exercise + sets) to the session shape. */
export function restoreTrainingDraft(value: unknown, reference: TrainingState): Partial<TrainingState> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("草稿字段不兼容，当前表单保留原始记录内容");
  const { sets, ...rest } = value as Record<string, unknown>;
  const draft: Record<string, unknown> = { ...rest };
  if (!("blocks" in draft) && Array.isArray(sets)) {
    const cardio = draft.mode === "cardio";
    if (!cardio) {
      // The old form stored the exercise name where the session name now lives.
      const name = typeof draft.exercise === "string" ? draft.exercise : reference.blocks[0]?.name ?? "";
      draft.blocks = [{ name, sets: sets.length ? sets : [emptySet("draft-block-0-set-0")] }];
      if ("exercise" in draft) draft.exercise = "";
    }
  }
  if (!compatibleDraft(reference, draft))
    throw new Error("草稿字段不兼容，当前表单保留原始记录内容");
  // Drafts saved before rows carried ids get fresh ones.
  if (Array.isArray(draft.blocks)) {
    draft.blocks = (draft.blocks as Array<Partial<BlockState>>).map((block, index) => {
      const id = `draft-block-${index}`;
      const previousPlan = reference.blocks.find((item) => exerciseKey(item.name) === exerciseKey(block.name ?? ""))?.plan;
      return {
        ...block, id, sets: (block.sets ?? []).map((set, position) => ({ ...set, id: `${id}-set-${position}` })),
        plan: { ...blockPlan(), ...previousPlan, ...block.plan },
      };
    });
  }
  return draft as Partial<TrainingState>;
}

function progressionTargets(values: string[]) {
  const nums = values.map((value) => value.trim() ? Number(value) : undefined);
  if (nums.some((value) => value !== undefined && (!Number.isFinite(value) || value <= 0)))
    throw new Error("训练目标必须是大于 0 的数字。");
  if (nums.slice(0, 3).some((value) => value !== undefined && !Number.isInteger(value)))
    throw new Error("目标组数和目标次数需要是整数。");
  if (nums[1] !== undefined && nums[2] !== undefined && nums[1] > nums[2])
    throw new Error("目标次数下限不能大于上限。");
  return nums;
}

// Keep legacy record-level targets until a block's plan is explicitly changed.
export function resolvedBlockPlan(form: TrainingState, block: BlockState): BlockPlan {
  const unit = block.sets[0]?.unit ?? "kg";
  const matches = exerciseKey(block.plan.name) === exerciseKey(block.name);
  const plan = matches ? block.plan : blockPlan(block.name, unit);
  return {
    ...plan, name: block.name, unit, weightBasis: plan.weightBasis || (matches ? form.basis : "total"),
    targetSets: plan.targetSets || (matches ? form.targetSets : ""),
    targetMin: plan.targetMin || (matches ? form.targetMin : ""),
    targetMax: plan.targetMax || (matches ? form.targetMax : ""),
    increment: plan.unit === unit ? plan.increment || (matches ? form.increment : "") : "",
  };
}

function blockProgression(block: BlockState): ProgressionFields {
  const plan = block.plan;
  if (!plan.name || exerciseKey(plan.name) !== exerciseKey(block.name)) return {};
  const [targetSets, targetMin, targetMax, increment] = progressionTargets([
    plan.targetSets, plan.targetMin, plan.targetMax, plan.unit === block.sets[0]?.unit ? plan.increment : "",
  ]);
  const weightBasis = plan.weightBasis;
  return {
    ...(weightBasis === "total" || weightBasis === "per-hand" || weightBasis === "bodyweight" ? { weightBasis } : {}),
    ...(targetSets !== undefined ? { targetSets } : {}), ...(targetMin !== undefined ? { targetMin } : {}),
    ...(targetMax !== undefined ? { targetMax } : {}), ...(increment !== undefined ? { increment } : {}),
  };
}

function validPreviewSets(block: BlockState, basis: BlockPlan["weightBasis"]): ExerciseSet[] {
  return block.sets.flatMap((set) => {
    const reps = Number(set.reps);
    const weight = basis === "bodyweight" ? 0 : Number(set.weight);
    return set.reps.trim() && (basis === "bodyweight" || set.weight.trim())
      && Number.isInteger(reps) && reps > 0 && Number.isFinite(weight) && weight >= 0
      ? [{ reps, weight, unit: set.unit, isWarmup: set.warmup }] : [];
  });
}

const round = (value: number) => Math.round(value * 10) / 10;
export function sessionTotals(form: TrainingState) {
  const work = form.blocks.flatMap((block) => {
    const bodyweight = resolvedBlockPlan(form, block).weightBasis === "bodyweight";
    return block.sets.filter((set) => !set.warmup).map((set) => bodyweight ? { ...set, weight: "0" } : set);
  });
  const reps = work.reduce((sum, set) => sum + (Number(set.reps) || 0), 0);
  const volume = { kg: 0, lb: 0 };
  for (const set of work) volume[set.unit] += (Number(set.reps) || 0) * (Number(set.weight) || 0);
  const volumeText = (["kg", "lb"] as const).filter((unit) => volume[unit]).map((unit) => `${round(volume[unit])} ${unit}`).join(" + ");
  return { sets: work.length, reps, volumeText };
}

export function changeBlockPlan(form: TrainingState, index: number, patch: Partial<BlockPlan>): TrainingState {
  return {
    ...form,
    // Materialize inherited targets first so clearing one action cannot restore legacy values.
    basis: "total", targetSets: "", targetMin: "", targetMax: "", increment: "",
    blocks: form.blocks.map((block, item) => {
      const previousPlan = resolvedBlockPlan(form, block);
      const plan = { ...previousPlan, ...(item === index ? patch : {}) };
      if (item !== index || patch.weightBasis === undefined) return { ...block, plan };
      if (patch.weightBasis === "bodyweight") {
        return { ...block, plan, sets: block.sets.map((set) => ({ ...set, weight: "0" })) };
      }
      const wasBodyweight = previousPlan.weightBasis === "bodyweight";
      const allZero = block.sets.every((set) => set.weight.trim() === "0");
      return wasBodyweight && allZero
        ? { ...block, plan, sets: block.sets.map((set) => ({ ...set, weight: "" })) }
        : { ...block, plan };
    }),
  };
}

export function selectExercise(form: TrainingState, current: BlockState, name: string): BlockState {
  const unit = current.sets[0]?.unit ?? "kg";
  const sameExercise = exerciseKey(current.name) === exerciseKey(name);
  const useBodyweight = isDefaultBodyweightExercise(name)
    && current.sets.every((set) => !set.weight.trim());
  const plan = sameExercise
    ? { ...resolvedBlockPlan(form, current), name, ...(useBodyweight ? { weightBasis: "bodyweight" as const } : {}) }
    : blockPlan(name, unit, useBodyweight ? { weightBasis: "bodyweight" } : {});
  return {
    ...current,
    name,
    plan,
    sets: useBodyweight ? current.sets.map((set) => ({ ...set, weight: "0" })) : current.sets,
  };
}

function previousPerformance(name: string, before: string, recordId: string | undefined, history: TrainingRecord[]) {
  const previous = before ? previousExercisePerformance(name, before, recordId, history) : undefined;
  const sets = previous?.sets;
  if (!sets?.length) return "";
  const first = sets[0];
  const same = sets.every((set) => set.reps === first.reps && set.weight === first.weight && set.unit === first.unit);
  const load = (set: ExerciseSet) => previous?.weightBasis === "bodyweight" ? "自重"
    : `${set.weight} ${set.unit}${previous?.weightBasis === "per-hand" ? "（单手）" : ""}`;
  return same
    ? `上次 ${sets.length}×${first.reps} · ${load(first)}`
    : `上次 ${sets.length} 组 · ${sets.map((set) => `${load(set)} × ${set.reps}`).join(" / ")}`;
}

export function buildWorkoutTemplate(form: TrainingState, title: string): Omit<WorkoutTemplate, "id"> {
  return {
    name: title,
    exercises: form.blocks.map((block) => {
      const { weightBasis, targetMin, targetMax, increment } = blockProgression({ ...block, plan: resolvedBlockPlan(form, block) });
      return {
        name: block.name.trim(), setCount: Math.max(1, block.sets.length), weightUnit: block.sets[0]?.unit ?? "kg",
        weightBasis: weightBasis ?? "total",
        ...(targetMin !== undefined ? { targetMin } : {}), ...(targetMax !== undefined ? { targetMax } : {}),
        ...(increment !== undefined ? { increment } : {}),
      };
    }),
  };
}

export function buildTrainingDraft(form: TrainingState, initial: TrainingRecord | undefined, timezone: string): TrainingDraft {
  const occurredAt = parseDateTime(form.occurredAt);
  if (form.mode === "cardio") {
    if (!form.exercise.trim()) throw new Error("请填写运动类型或动作名称。");
    const duration = Number(form.duration);
    if (!Number.isFinite(duration) || duration <= 0)
      throw new Error("有氧或其他运动需要填写大于 0 的时长。");
    return {
      occurredAt,
      mode: "cardio",
      exercise: form.exercise.trim(),
      durationMinutes: duration,
      sets: [],
      note: form.note.trim(),
      pain: "unknown",
      controlled: "unknown",
      rir: "unknown",
      videoUri: form.videoUri || undefined,
      timezone,
    };
  }
  if (!form.blocks.length) throw new Error("请至少添加一个动作。");
  const exercises: TrainingExercise[] = form.blocks.map((block, blockIndex) => {
    const name = block.name.trim();
    if (!name) throw new Error(`请填写第 ${blockIndex + 1} 个动作的名称。`);
    const inherited = form.blocks.length > 1 && (form.basis !== "total"
      || [form.targetSets, form.targetMin, form.targetMax, form.increment].some((value) => value.trim()));
    const settings = blockProgression(inherited ? { ...block, plan: resolvedBlockPlan(form, block) } : block);
    const basis = settings.weightBasis ?? resolvedBlockPlan(form, block).weightBasis;
    const sets = block.sets.map((set, index) => {
      if (!set.reps.trim() || (basis !== "bodyweight" && !set.weight.trim()))
        throw new Error(`请填写${name}第 ${index + 1} 组的实际次数和重量。`);
      const reps = Number(set.reps);
      const weight = basis === "bodyweight" ? 0 : Number(set.weight);
      if (!Number.isFinite(reps) || reps < 1 || !Number.isInteger(reps) || !Number.isFinite(weight) || weight < 0)
        throw new Error(`${name}第 ${index + 1} 组的次数和重量需要填写有效数字。`);
      return { reps, weight, unit: set.unit, isWarmup: set.warmup };
    });
    return { name, sets, ...settings };
  });
  const sets = exercises.flatMap((item) => item.sets);
  if (!sets.some((set) => !set.isWarmup))
    throw new Error("请至少填写一组工作组。");
  const single = exercises.length === 1;
  // Preserve legacy targets while reflecting edits and explicit clears in the block plan.
  const singlePlan = single ? blockProgression({ ...form.blocks[0], plan: resolvedBlockPlan(form, form.blocks[0]) }) : {};
  const exercise = form.exercise.trim() || exercises.map((item) => item.name).join("、");
  return {
    occurredAt,
    mode: "strength",
    exercise,
    sets,
    // Keep an explicit plan/one-exercise session, but don't migrate ordinary legacy saves.
    exercises: single && exercise === exercises[0].name && Object.keys(exercises[0]).length === 2 && !initial?.exercises?.length ? undefined : exercises,
    note: form.note.trim(),
    pain: form.pain,
    controlled: form.controlled,
    rir: form.rir,
    targetSets: singlePlan.targetSets,
    targetMin: singlePlan.targetMin,
    targetMax: singlePlan.targetMax,
    increment: singlePlan.increment,
    weightBasis: singlePlan.weightBasis ?? "total",
    videoUri: form.videoUri || undefined,
    timezone,
  };
}

export function previewTrainingExercise(
  form: TrainingState,
  block: BlockState,
  before: string,
  recordId: string | undefined,
  history: TrainingRecord[],
) {
  const plan = resolvedBlockPlan(form, block);
  let fields: ProgressionFields = { weightBasis: plan.weightBasis || "total" };
  let planError = "";
  try { fields = blockProgression({ ...block, plan }); }
  catch (e) { planError = errorText(e); }
  const exercise: TrainingExercise = {
    name: block.name.trim(), sets: validPreviewSets(block, plan.weightBasis), ...fields,
    targetSets: fields.targetSets ?? block.sets.filter((set) => !set.warmup).length,
  };
  const ready = Boolean(before && exercise.name && exercise.sets.some((set) => !set.isWarmup));
  const advice = ready ? exerciseProgressionAdvice(exercise, {
    occurredAt: before, recordId: recordId, pain: form.pain, controlled: form.controlled, rir: form.rir,
  }, history) : undefined;
  const showAdvice = Boolean(before && exercise.name);
  const hint = showAdvice ? previousPerformance(exercise.name, before, recordId, history) : "";
  return { plan, planError, exercise, advice, ready, showAdvice, hint };
}
