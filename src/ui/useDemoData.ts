import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";
import { buildDemoAppData, DEMO_ID_PREFIX, hasDemoData, hasOnlyEmptyData } from "../demo-data";
import { recordLocalDate } from "../domain";
import { hasDemoQueryFlag } from "../pwa-web";
import type { AppData, DailySummary, Profile } from "../types";
import { syncProfileWeight } from "../weight-records";
import { confirmAction, errorText } from "./format";
import type { ToastProps } from "./toast";
import type { useAppData } from "./useAppData";

const isDemoId = (id: string) => id.startsWith(DEMO_ID_PREFIX);
const realRecords = <T extends { id: string }>(records: T[]) => records.filter((record) => !isDemoId(record.id));
const recordCount = (data: AppData) => data.meals.length + data.trainings.length + data.sleeps.length
  + (data.weights?.length ?? 0) + (data.workoutTemplates?.length ?? 0);
let demoProfileDefaults: Profile | undefined;

export function stripDemoRecords(data: AppData): AppData {
  if (!hasDemoData(data)) return data;
  const cleaned = {
    ...data,
    meals: realRecords(data.meals),
    trainings: realRecords(data.trainings),
    sleeps: realRecords(data.sleeps),
    weights: data.weights && realRecords(data.weights),
    workoutTemplates: data.workoutTemplates && realRecords(data.workoutTemplates),
  };
  const demoDates = new Set<string>();
  const realDates = new Set<string>();
  for (const record of [...data.meals, ...data.trainings, ...data.sleeps, ...(data.weights ?? [])]) {
    (isDemoId(record.id) ? demoDates : realDates).add(recordLocalDate(record));
  }
  const summaries: DailySummary[] = [];
  for (const summary of data.summaries) {
    const dependencies = [
      ...(summary.sourceRecordIds ?? []),
      ...(summary.inputSnapshot?.recordVersions.map((record) => record.id) ?? []),
    ];
    if (dependencies.some(isDemoId)) {
      if (dependencies.every(isDemoId)) continue;
      // Keep mixed AI summaries readable while removing references to deleted records.
      summaries.push({
        ...summary,
        status: "stale",
        ...(summary.sourceRecordIds && { sourceRecordIds: summary.sourceRecordIds.filter((id) => !isDemoId(id)) }),
        ...(summary.inputSnapshot && {
          inputSnapshot: {
            ...summary.inputSnapshot,
            recordVersions: realRecords(summary.inputSnapshot.recordVersions),
          },
        }),
      });
    } else if (summary.source === "ai" || dependencies.length || !demoDates.has(summary.date) || realDates.has(summary.date)) {
      summaries.push(summary);
    }
  }
  const defaults = demoProfileDefaults ??= buildDemoAppData().profile;
  const profile = { ...data.profile };
  if (profile.calorieTargetSource === "recommended") {
    delete profile.calorieTargetSource;
    delete profile.calorieTarget;
  }
  for (const field of Object.keys(defaults) as (keyof Profile)[]) {
    if (profile[field] === defaults[field]) delete profile[field];
  }
  return { ...cleaned, profile: syncProfileWeight(profile, cleaned.weights ?? []), summaries };
}

type Options = Pick<ReturnType<typeof useAppData>, "data" | "dataRef" | "commit" | "ready" | "readFailure"> & {
  beforeLoad: () => void;
  beforeClear: () => void;
  onError: (message: string) => void;
  showToast: (message: string, options?: Pick<ToastProps, "tone" | "durationMs">) => void;
};

export function useDemoData({ data, dataRef, commit, ready, readFailure, beforeLoad, beforeClear, onError, showToast }: Options) {
  const autoLoaded = useRef(false);
  const hasDemo = hasDemoData(data);

  const applyDemoData = useCallback(async (onlyIfEmpty = false) => {
    if (onlyIfEmpty && !hasOnlyEmptyData(dataRef.current)) return;
    try {
      beforeLoad();
      let applied = false;
      await commit((current) => {
        if (onlyIfEmpty && !hasOnlyEmptyData(current)) return current;
        applied = true;
        return buildDemoAppData(new Date());
      });
      if (applied) showToast("已加载 7 天示例数据，可随意体验编辑、趋势和 ZIP 导出；随时可清空开始自用。", { tone: "info", durationMs: 5200 });
    } catch (e) {
      onError(`加载示例数据失败：${errorText(e)}`);
    }
  }, [beforeLoad, commit, dataRef, onError, showToast]);

  const loadDemoData = useCallback(() => {
    if (hasOnlyEmptyData(dataRef.current)) {
      void applyDemoData(true);
      return;
    }
    confirmAction(
      "加载 7 天示例数据？",
      "这会用一套包含饮食、训练、睡眠与体重的 7 天示例替换当前本机记录（不影响已保存的 AI Key）。建议先导出备份。",
      "替换并体验",
      () => { void applyDemoData(); },
      true,
    );
  }, [applyDemoData, dataRef]);

  const clearDemoData = useCallback(() => {
    confirmAction(
      "清空示例数据，开始真实记录？",
      "示例记录和未修改的示例资料会清除。你添加的记录、修改过的资料、AI 配置、外观和单位偏好会保留。",
      "清空并开始",
      () => {
        void (async () => {
          try {
            beforeClear();
            const next = await commit(stripDemoRecords);
            const retainedCount = recordCount(next);
            showToast(retainedCount
              ? `已清空示例数据，保留了你的 ${retainedCount} 条真实记录`
              : "示例数据已清空，现在可以开始你自己的记录。", { tone: "success", durationMs: 4000 });
          } catch (e) {
            onError(`清空示例失败：${errorText(e)}`);
          }
        })();
      },
      true,
    );
  }, [beforeClear, commit, onError, showToast]);

  useEffect(() => {
    if (Platform.OS !== "web" || !ready || readFailure || autoLoaded.current || !hasDemoQueryFlag()) return;
    autoLoaded.current = true;
    void applyDemoData(true);
  }, [applyDemoData, ready, readFailure]);

  return { hasDemo, applyDemoData, loadDemoData, clearDemoData };
}
