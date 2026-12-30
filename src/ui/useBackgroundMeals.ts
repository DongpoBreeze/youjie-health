import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { analyzeMeal, getAiSettingsVersion, isAiConfigured, type AiSettings } from "../ai";
import { uid } from "../domain";
import { applyBackgroundMealAnalysis, revertOrphanedBackgroundMealPlaceholders } from "../meal-background";
import type { AppData, MealRecord } from "../types";
import type { BackgroundMealJob } from "./app-types";
import { errorText } from "./format";
import type { ToastProps } from "./toast";
import { aiServiceHost } from "./useAiSettings";
import type { useAppData } from "./useAppData";

type Options = Pick<ReturnType<typeof useAppData>, "dataRef" | "commit" | "ready" | "readFailure"> & {
  epoch: RefObject<number>;
  aiSettings: AiSettings | null;
  aiSettingsIssue: string;
  requestAiConsent: (title: string, detail: string, onConfirm: () => void) => void;
  openMealForCompletion: (mealId: string) => void;
  onOpenAiSettings?: () => void;
  onError: (message: string) => void;
  showToast: (message: string, options?: Pick<ToastProps, "tone" | "durationMs" | "actionLabel" | "onAction">) => void;
};

export function useBackgroundMeals({
  dataRef, commit, ready, readFailure, epoch, aiSettings, aiSettingsIssue,
  requestAiConsent, openMealForCompletion, onOpenAiSettings, onError, showToast,
}: Options) {
  const [bgMealJobs, setBgMealJobs] = useState<Record<string, BackgroundMealJob>>({});
  const controllers = useRef(new Map<string, AbortController>());
  const startupRestored = useRef(false);

  const restoreOrphanedPlaceholders = useCallback(async () => {
    const restore = (current: AppData) =>
      revertOrphanedBackgroundMealPlaceholders(current, new Set(controllers.current.keys()));
    if (!restore(dataRef.current).revertedCount) return true;
    try {
      // A queued write may run after a retry has started, so check active jobs again.
      await commit((current) => restore(current).data, false);
      return true;
    } catch (e) {
      onError(`餐食待识别状态恢复失败：${errorText(e)}`);
      return false;
    }
  }, [commit, dataRef, onError]);

  useEffect(() => {
    if (!ready || readFailure || startupRestored.current) return;
    startupRestored.current = true;
    void restoreOrphanedPlaceholders();
  }, [ready, readFailure, restoreOrphanedPlaceholders]);

  const removeJob = useCallback((mealId: string) => {
    setBgMealJobs((current) => {
      if (!(mealId in current)) return current;
      const next = { ...current };
      delete next[mealId];
      return next;
    });
  }, []);

  const abortBackgroundMeal = useCallback((mealId: string) => {
    controllers.current.get(mealId)?.abort();
    controllers.current.delete(mealId);
    removeJob(mealId);
    return restoreOrphanedPlaceholders();
  }, [removeJob, restoreOrphanedPlaceholders]);

  const abortAllBackgroundMeals = useCallback(() => {
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    setBgMealJobs({});
    void restoreOrphanedPlaceholders();
  }, [restoreOrphanedPlaceholders]);

  useEffect(() => () => abortAllBackgroundMeals(), [abortAllBackgroundMeals]);

  const startBackgroundMealAnalysis = useCallback(async (meal: MealRecord) => {
    const configured = isAiConfigured();
    if (aiSettingsIssue || !configured) {
      showToast(aiSettingsIssue || "AI 尚未配置。照片已保存，配置后可重新识别。", {
        tone: aiSettingsIssue ? "warning" : "info", durationMs: 4200,
        ...(!configured && onOpenAiSettings ? { actionLabel: "去设置", onAction: onOpenAiSettings } : {}),
      });
      await restoreOrphanedPlaceholders();
      return;
    }
    controllers.current.get(meal.id)?.abort();
    const controller = new AbortController();
    const startedAt = Date.now();
    const requestEpoch = epoch.current;
    const settingsVersion = getAiSettingsVersion();
    const expectedRevision = meal.revision ?? 1;
    const contextIsCurrent = () => requestEpoch === epoch.current && settingsVersion === getAiSettingsVersion();
    const requestIsCurrent = () => !controller.signal.aborted && contextIsCurrent()
      && controllers.current.get(meal.id) === controller;
    controllers.current.set(meal.id, controller);
    setBgMealJobs((current) => ({ ...current, [meal.id]: { status: "analyzing", startedAt } }));
    let failed = false;
    try {
      const result = await analyzeMeal(meal, dataRef.current.profile, controller.signal, uid());
      if (!requestIsCurrent()) return;
      let outcome: ReturnType<typeof applyBackgroundMealAnalysis> | undefined;
      await commit((current) => {
        if (!requestIsCurrent()) return current;
        const latest = current.meals.find((item) => item.id === meal.id);
        if (!latest) return current;
        const applied = applyBackgroundMealAnalysis(latest, result, current.profile, expectedRevision);
        if (applied.skippedReason) return current;
        outcome = applied;
        return {
          ...current,
          sourceVersion: current.sourceVersion + 1,
          meals: current.meals.map((item) => item.id === meal.id ? applied.updated : item),
        };
      }, false);
      if (!outcome || !requestIsCurrent()) return;
      const { updated, autoEstimated, estimatedCalories } = outcome;
      const onAction = () => openMealForCompletion(meal.id);
      if (outcome.preservedConfirmedNutrition) {
        showToast(`「${updated.foodName}」已完成 AI 菜品识别，已保留你填写的营养数据。`, {
          tone: "info", durationMs: 5500, actionLabel: "去查看", onAction,
        });
      } else if (autoEstimated && estimatedCalories !== null) {
        showToast(`「${updated.foodName}」已识别菜品并按目标建议量预填（约 ${Math.round(estimatedCalories)} kcal），核对实际克数后计入达标判断`, {
          tone: "success", durationMs: 5500, actionLabel: "去核对", onAction,
        });
      } else {
        showToast(`「${updated.foodName}」已识别菜品，补充食用量后计入今日营养。`, {
          tone: "info", durationMs: 5500, actionLabel: "去补录", onAction,
        });
      }
    } catch (e) {
      if (!requestIsCurrent()) return;
      failed = true;
      const reason = errorText(e);
      setBgMealJobs((current) => ({ ...current, [meal.id]: { status: "error", startedAt, error: reason } }));
      showToast(`后台识别未完成：${reason}`, {
        tone: "warning",
        durationMs: 5500,
        actionLabel: "重试",
        onAction: () => {
          if (!contextIsCurrent()) return;
          const latest = dataRef.current.meals.find((item) => item.id === meal.id);
          if (latest) void startBackgroundMealAnalysis(latest);
        },
      });
    } finally {
      if (controllers.current.get(meal.id) === controller) {
        controllers.current.delete(meal.id);
        if (!failed) removeJob(meal.id);
      }
      await restoreOrphanedPlaceholders();
    }
  }, [aiSettingsIssue, commit, dataRef, epoch, onOpenAiSettings, openMealForCompletion, removeJob, restoreOrphanedPlaceholders, showToast]);

  const cancelBackgroundMeal = useCallback((mealId: string) => {
    void abortBackgroundMeal(mealId).then((restored) => {
      if (restored) showToast("已取消后台识别，照片已保留。", { tone: "info", durationMs: 3200 });
    });
  }, [abortBackgroundMeal, showToast]);

  const retryBackgroundMeal = useCallback((mealId: string) => {
    if (!dataRef.current.meals.some((item) => item.id === mealId)) return;
    const configured = isAiConfigured();
    if (aiSettingsIssue || !configured) {
      showToast(aiSettingsIssue || "AI 尚未配置。请先在“设置 → AI 服务设置”中连接 AI。", {
        tone: aiSettingsIssue ? "warning" : "info", durationMs: 4200,
        ...(!configured && onOpenAiSettings ? { actionLabel: "去设置", onAction: onOpenAiSettings } : {}),
      });
      return;
    }
    const requestEpoch = epoch.current;
    const settingsVersion = getAiSettingsVersion();
    requestAiConsent(
      "重新识别这餐？",
      `本次将照片和补充说明直接发送至 ${aiServiceHost(aiSettings)}，由该服务按其政策处理和计费。`,
      () => {
        if (requestEpoch !== epoch.current || settingsVersion !== getAiSettingsVersion()) return;
        const latest = dataRef.current.meals.find((item) => item.id === mealId);
        if (latest) void startBackgroundMealAnalysis(latest);
      },
    );
  }, [aiSettings, aiSettingsIssue, dataRef, epoch, onOpenAiSettings, requestAiConsent, showToast, startBackgroundMealAnalysis]);

  return {
    bgMealJobs, startBackgroundMealAnalysis, abortBackgroundMeal, cancelBackgroundMeal,
    retryBackgroundMeal, abortAllBackgroundMeals, restoreOrphanedPlaceholders,
  };
}
