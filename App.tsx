import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Modal,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  type DailySummary,
  type MealAnalysis,
  type MealRecord,
  type Profile,
  type WorkoutTemplate,
} from "./src/types";
import { exportBackup, exportDailyMarkdown } from "./src/storage";
import { isAiSummaryCurrent, mealNutritionStatus, recordLocalDate, removeAiSummary, removeRecord, sessionProgressionSummary, uid } from "./src/domain";
import { applyBackgroundMealAnalysis, revertBackgroundMealPlaceholderName } from "./src/meal-background";
import { latestWeightRecord } from "./src/weight-records";
import { formatWeight, formatWeightDelta } from "./src/weight-unit";
import { buildDemoAppData, hasDemoData, hasOnlyEmptyData } from "./src/demo-data";
import { hasDemoQueryFlag, initWebPwa } from "./src/pwa-web";
import { useAppData } from "./src/ui/useAppData";
import { aiServiceHost, useAiSettings } from "./src/ui/useAiSettings";
import { upsertMeal, upsertProfileWithWeight, upsertSleep, upsertTraining, upsertWeight, upsertWorkoutTemplate } from "./src/record-updates";
import { analyzeMeal, analyzeSummary, getAiSettingsVersion, isAiConfigured } from "./src/ai";
import { type AiSettings } from "./src/ai-provider";
import { appendNutritionCorrection } from "./src/nutrition-correction";
import type { FormSession } from "./src/ui/useFormDraft";
import type { BackgroundMealJob, Kind, MealDraft, ModalKind, PhotoAnalysisResult, SleepDraft, Tab, TrainingDraft, WeightDraft } from "./src/ui/app-types";
import { confirmAction, errorText, notify, sleepHours, today } from "./src/ui/format";
import { space, type ThemeTokens } from "./src/ui/theme";
import { ThemeProvider, useTheme, useThemedStyles } from "./src/ui/theme-provider";
import { PreferencesProvider, usePreferences } from "./src/ui/preferences-provider";
import { Banner, SmallButton } from "./src/ui/components";
import { Toast, type ToastTone } from "./src/ui/toast";
import { TABS, TabBar, tabLabel } from "./src/ui/tab-bar";
import { AnalysisWaitTime } from "./src/ui/analysis-wait-time";
import { Today } from "./src/ui/today";
import { Records } from "./src/ui/records";
import { ModuleHistory } from "./src/ui/module-history";
import { Trends } from "./src/ui/trends";
import { Me } from "./src/ui/me";
import { Settings } from "./src/ui/settings-page";
import { MealForm } from "./src/ui/meal-form";
import { TrainingForm } from "./src/ui/training-form";
import { SleepForm } from "./src/ui/sleep-form";
import { WeightForm } from "./src/ui/weight-form";
import { AiSettingsForm, ProfileForm } from "./src/ui/settings-forms";

export default function App() {
  return (
    <ThemeProvider>
      <PreferencesProvider>
        <SafeAreaProvider>
          <AppShell />
        </SafeAreaProvider>
      </PreferencesProvider>
    </ThemeProvider>
  );
}

type ToastState = {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
  actionLabel?: string;
  onAction?: () => void;
};

function AppShell() {
  const { type, scheme, error: appearanceError } = useTheme();
  const { weightUnit, aiConsent, needsConsentForHost, rememberConsentHost, clearConsentHosts } = usePreferences();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [error, setError] = useState("");
  const {
    data, dataRef, ready, readFailure, storageWarning, setStorageWarning, takeWarning,
    commit, importFromBackup, clearAll, reload,
  } = useAppData(setError);
  const [tab, setTabState] = useState<Tab>("today");
  // Archive and module history occupy the same stack slot, keeping the originating tab selected.
  const [subPage, setSubPage] = useState<"records" | Kind | null>(null);
  const demoAutoLoadedRef = useRef(false);
  useEffect(() => {
    if (Platform.OS === "web") initWebPwa();
  }, []);
  const setTab = useCallback((next: Tab) => {
    setSubPage(null);
    setTabState(next);
  }, []);
  const openRecords = useCallback(() => setSubPage("records"), []);
  const openModuleHistory = useCallback((kind: Kind) => setSubPage(kind), []);
  const closeSubPage = useCallback(() => setSubPage(null), []);
  useEffect(() => {
    if (!subPage || Platform.OS !== "android") return;
    // Open sheets have their own onRequestClose; otherwise pop the sub-page first.
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeSubPage();
      return true;
    });
    return () => sub.remove();
  }, [subPage, closeSubPage]);
  const enter = useRef(new Animated.Value(1)).current;
  const firstTab = useRef(true);
  const tabIndex = TABS.indexOf(tab);
  const lastTabIndex = useRef(tabIndex);
  const lastSubPage = useRef(subPage);
  const [tabDirection, setTabDirection] = useState(1);
  useEffect(() => {
    if (firstTab.current) { firstTab.current = false; return; }
    // Every page remounts at its scroll top. Tabs slide in from the side the user moved towards;
    // sub-pages push in from the right and pop back to the left.
    if (lastSubPage.current !== subPage) setTabDirection(subPage ? 1 : -1);
    else setTabDirection(tabIndex >= lastTabIndex.current ? 1 : -1);
    lastTabIndex.current = tabIndex;
    lastSubPage.current = subPage;
    enter.setValue(0);
    const animation = Animated.timing(enter, {
      toValue: 1,
      duration: 280,
      easing: Easing.bezier(0.2, 0.8, 0.2, 1),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [tab, tabIndex, subPage, enter]);
  const [modal, setModal] = useState<ModalKind>(null);
  const [formSession, setFormSession] = useState<FormSession | null>(null);
  const sessionRef = useRef<FormSession | null>(null);
  const sessionId = useRef(0);
  const [editId, setEditId] = useState<string>();
  const [mealEntry, setMealEntry] = useState<"analyze" | "complete">();
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastSeq = useRef(0);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStartedAt, setAiStartedAt] = useState<number | null>(null);
  const [bgMealJobs, setBgMealJobs] = useState<Record<string, BackgroundMealJob>>({});
  const bgMealControllers = useRef<Map<string, AbortController>>(new Map());
  const ai = useAiSettings();
  const aiSettings = ai.settings;
  const aiSettingsIssue = ai.issue;
  const aiController = useRef<AbortController | undefined>(undefined);
  const summaryController = useRef<AbortController | undefined>(undefined);
  const epoch = useRef(0);
  const showToast = useCallback((
    text: string,
    options?: { tone?: ToastTone; durationMs?: number; actionLabel?: string; onAction?: () => void },
  ) => {
    if (!text.trim()) { setToast(null); return; }
    setToast({
      id: ++toastSeq.current,
      message: text,
      tone: options?.tone ?? "info",
      durationMs: options?.durationMs ?? 3200,
      actionLabel: options?.actionLabel,
      onAction: options?.onAction,
    });
  }, []);
  const abortAllBackgroundMeals = useCallback(() => {
    for (const controller of bgMealControllers.current.values()) controller.abort();
    bgMealControllers.current.clear();
    setBgMealJobs({});
  }, []);
  const contentStyle = useMemo(
    () => [
      styles.content,
      { maxWidth: Math.min(width, tab === "today" && !subPage ? 430 : 760), paddingBottom: 110 + insets.bottom },
    ],
    [width, insets.bottom, tab, subPage, styles.content],
  );
  useEffect(
    () => () => {
      aiController.current?.abort();
      for (const controller of bgMealControllers.current.values()) controller.abort();
      bgMealControllers.current.clear();
      sessionRef.current = null;
    },
    [],
  );
  const saveNutritionCorrection = async (
    session: FormSession,
    mealId: string,
    revision: number,
    baseAnalysisId: string,
    analysis: MealAnalysis,
  ) => {
    await commit((current) => {
      requireSession(session);
      const meal = current.meals.find((item) => item.id === mealId);
      const corrected = appendNutritionCorrection(meal, revision, baseAnalysisId, {
        id: uid(), model: analysis.nutritionSource?.method === "ai-per100g-v3"
          ? "local/ai-per100g-v3" : analysis.nutritionSource?.method === "reference-quantity-v1"
            ? "local/reference-quantity-v1" : "local/usda-user-quantity-v2",
        createdAt: new Date().toISOString(), sourceVersion: revision, analysis,
      });
      return {
        ...current,
        meals: current.meals.map((item) => item.id === mealId ? corrected : item),
      };
    });
  };
  const dismissForm = () => {
    sessionRef.current = null;
    setFormSession(null);
    takeWarning();
    setModal(null);
    setEditId(undefined);
    setMealEntry(undefined);
    setError("");
  };
  const close = (session: FormSession) => {
    if (sessionRef.current === session) dismissForm();
  };
  const open = (kind: Exclude<ModalKind, null>, id?: string, entry?: "analyze" | "complete") => {
    const session: FormSession = {
      id: ++sessionId.current,
      epoch: epoch.current,
      mealDraftKey: kind === "meal" && !id ? `meal-new-${uid()}` : undefined,
      trainingDraftKey: kind === "training" && !id ? `training-new-${uid()}` : undefined,
      isActive: () =>
        sessionRef.current === session && session.epoch === epoch.current,
    };
    sessionRef.current = session;
    setFormSession(session);
    setError("");
    setEditId(id);
    setMealEntry(kind === "meal" ? entry : undefined);
    setModal(kind);
  };
  const openWeight = (id?: string) => open("weight", id);
  const requireSession = (session: FormSession) => {
    if (!session.isActive() || session.epoch !== epoch.current)
      throw new Error("这个表单已关闭或本机数据已变更，请重新打开后保存。");
  };

  const requestAiConsent = useCallback((title: string, detail: string, onConfirm: () => void) => {
    const host = aiServiceHost(aiSettings);
    if (!needsConsentForHost(host)) {
      onConfirm();
      return;
    }
    const body = aiConsent.askEveryTime
      ? detail
      : `${detail}\n\n确认后将记住 ${host}，后续发送到同一服务商不再重复弹窗（可在“设置 → AI 服务”重新开启每次询问）。`;
    confirmAction(
      title,
      body,
      "同意并分析",
      () => {
        if (!aiConsent.askEveryTime) void rememberConsentHost(host);
        onConfirm();
      },
    );
  }, [aiConsent.askEveryTime, aiSettings, needsConsentForHost, rememberConsentHost]);

  const startBackgroundMealAnalysis = useCallback(async (meal: MealRecord) => {
    if (aiSettingsIssue) {
      showToast(aiSettingsIssue, { tone: "warning", durationMs: 4200 });
      return;
    }
    if (!isAiConfigured()) {
      showToast("AI 尚未配置。照片已保存，配置后可重新识别。", { tone: "info", durationMs: 4200 });
      return;
    }
    bgMealControllers.current.get(meal.id)?.abort();
    const controller = new AbortController();
    const startedAt = Date.now();
    const requestEpoch = epoch.current;
    const settingsVersion = getAiSettingsVersion();
    const expectedRevision = meal.revision ?? 1;
    bgMealControllers.current.set(meal.id, controller);
    setBgMealJobs((current) => ({ ...current, [meal.id]: { status: "analyzing", startedAt } }));
    try {
      const result = await analyzeMeal(meal, dataRef.current.profile, controller.signal, uid());
      if (
        controller.signal.aborted
        || requestEpoch !== epoch.current
        || settingsVersion !== getAiSettingsVersion()
      ) return;
      let outcome: ReturnType<typeof applyBackgroundMealAnalysis> | null = null;
      await commit((current) => {
        const latest = current.meals.find((item) => item.id === meal.id);
        if (!latest) return current;
        const applied = applyBackgroundMealAnalysis(latest, result, current.profile, expectedRevision);
        if (applied.skippedReason) return current;
        outcome = applied;
        return {
          ...current,
          meals: current.meals.map((item) => item.id === meal.id ? applied.updated : item),
        };
      });
      if (bgMealControllers.current.get(meal.id) === controller) {
        bgMealControllers.current.delete(meal.id);
        setBgMealJobs((current) => {
          const next = { ...current };
          delete next[meal.id];
          return next;
        });
      }
      if (!outcome || requestEpoch !== epoch.current) return;
      const resolved = outcome as ReturnType<typeof applyBackgroundMealAnalysis>;
      if (resolved.autoEstimated && resolved.estimatedCalories !== null) {
        showToast(
          `「${resolved.updated.foodName}」识别完成：约 ${Math.round(resolved.estimatedCalories)} kcal（AI 估算，可随时微调）`,
          { tone: "success", durationMs: 5500, actionLabel: "去微调", onAction: () => open("meal", meal.id, "complete") },
        );
      } else {
        showToast(
          `「${resolved.updated.foodName}」已识别菜品，补充食用量后计入今日营养。`,
          { tone: "info", durationMs: 5500, actionLabel: "去补录", onAction: () => open("meal", meal.id, "complete") },
        );
      }
    } catch (e) {
      if (bgMealControllers.current.get(meal.id) === controller) {
        bgMealControllers.current.delete(meal.id);
      }
      if (controller.signal.aborted || requestEpoch !== epoch.current) {
        setBgMealJobs((current) => {
          const next = { ...current };
          delete next[meal.id];
          return next;
        });
        return;
      }
      const reason = errorText(e);
      await commit((current) => {
        const latest = current.meals.find((item) => item.id === meal.id);
        if (!latest || (latest.revision ?? 1) !== expectedRevision) return current;
        const reverted = revertBackgroundMealPlaceholderName(latest);
        if (reverted === latest) return current;
        return { ...current, meals: current.meals.map((item) => item.id === meal.id ? reverted : item) };
      }).catch(() => undefined);
      setBgMealJobs((current) => ({ ...current, [meal.id]: { status: "error", startedAt, error: reason } }));
      showToast(`后台识别未完成：${reason}`, {
        tone: "warning",
        durationMs: 5500,
        actionLabel: "重试",
        onAction: () => {
          const latest = dataRef.current.meals.find((item) => item.id === meal.id);
          if (latest) void startBackgroundMealAnalysis(latest);
        },
      });
    }
  }, [aiSettingsIssue, commit, dataRef, showToast]);

  const cancelBackgroundMeal = useCallback((mealId: string) => {
    const controller = bgMealControllers.current.get(mealId);
    if (controller) {
      controller.abort();
      bgMealControllers.current.delete(mealId);
    }
    setBgMealJobs((current) => {
      if (!(mealId in current)) return current;
      const next = { ...current };
      delete next[mealId];
      return next;
    });
    void commit((current) => {
      const latest = current.meals.find((item) => item.id === mealId);
      if (!latest) return current;
      const reverted = revertBackgroundMealPlaceholderName(latest);
      if (reverted === latest) return current;
      return { ...current, meals: current.meals.map((item) => item.id === mealId ? reverted : item) };
    }).catch(() => undefined);
    showToast("已取消后台识别，照片已保留。", { tone: "info", durationMs: 3200 });
  }, [commit, showToast]);

  const retryBackgroundMeal = useCallback((mealId: string) => {
    const meal = dataRef.current.meals.find((item) => item.id === mealId);
    if (!meal) return;
    if (aiSettingsIssue) {
      showToast(aiSettingsIssue, { tone: "warning", durationMs: 4200 });
      return;
    }
    if (!isAiConfigured()) {
      showToast("AI 尚未配置。请先在“设置 → AI 服务设置”中连接 AI。", { tone: "info", durationMs: 4200 });
      return;
    }
    requestAiConsent(
      "重新识别这餐？",
      `本次将照片和补充说明直接发送至 ${aiServiceHost(aiSettings)}，由该服务按其政策处理和计费。`,
      () => {
        const latest = dataRef.current.meals.find((item) => item.id === mealId);
        if (latest) void startBackgroundMealAnalysis(latest);
      },
    );
  }, [aiSettings, aiSettingsIssue, dataRef, requestAiConsent, showToast, startBackgroundMealAnalysis]);

  const saveMeal = async (
    draft: MealDraft,
    session: FormSession,
    id?: string,
    photoAnalysis?: PhotoAnalysisResult,
  ) => {
    if (id) {
      bgMealControllers.current.get(id)?.abort();
      bgMealControllers.current.delete(id);
      setBgMealJobs((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
    const next = await commit((current) => {
      requireSession(session);
      return upsertMeal(current, draft, id, photoAnalysis);
    });
    const saved = id ? next.meals.find((item) => item.id === id) : next.meals[0];
    if (!saved || !session.isActive()) return;
    const date = recordLocalDate(saved);
    const nutrition = mealNutritionStatus(saved);
    const kcal = nutrition.calories ? Math.round((nutrition.calories.min + nutrition.calories.max) / 2) : null;
    const amount = kcal === null ? "" : `（${nutrition.isIncomplete ? "已计入约" : "约"} ${kcal} kcal）`;
    if (date !== today()) {
      if (tab === "today" && subPage === null) openRecords();
      showToast(`已保存 ${date} 的饮食：${saved.foodName}${amount}。${nutrition.hasCalories ? "" : "食用量或营养值待补。"}`, { tone: "success", durationMs: 4500 });
    } else {
      showToast(kcal === null
        ? `已保存：${saved.foodName}；食用量或营养值待补，可在首页饮食卡中补充。`
        : `已保存：${saved.foodName}${amount}；今日饮食汇总已更新。`, { tone: "success", durationMs: 4500 });
    }
  };
  const saveAndAnalyzeMeal = async (
    draft: MealDraft,
    session: FormSession,
    id?: string,
  ) => {
    const next = await commit((current) => {
      requireSession(session);
      return upsertMeal(current, draft, id);
    });
    const saved = id ? next.meals.find((item) => item.id === id) : next.meals[0];
    if (!saved || !session.isActive()) return;
    const date = recordLocalDate(saved);
    if (date !== today() && tab === "today" && subPage === null) openRecords();
    showToast("已保存本餐，正在后台识别营养…", { tone: "info", durationMs: 3200 });
    void startBackgroundMealAnalysis(saved);
  };
  const saveTraining = async (
    draft: TrainingDraft,
    session: FormSession,
    id?: string,
  ) => {
    const next = await commit((current) => {
      requireSession(session);
      return upsertTraining(current, draft, id);
    });
    const saved = id ? next.trainings.find((item) => item.id === id) : next.trainings[0];
    if (!saved || !session.isActive()) return;
    const date = recordLocalDate(saved);
    const { headline, items } = sessionProgressionSummary(saved, next.trainings);
    const prioritized = [...items].sort((a, b) => progressionPriority(a.status) - progressionPriority(b.status));
    const guidance = prioritized.length
      ? prioritized.slice(0, 2).map((item) => {
        const text = (item.nextHint || item.message).replace(/[。！？]$/, "");
        return prioritized.length === 1 && item.exerciseName === saved.exercise ? text : `${item.exerciseName}：${text}`;
      }).join("；") + (prioritized.length > 2 ? "。其余动作可在训练记录中查看。" : "。")
      : headline;
    showToast(`已保存「${saved.exercise}」${date === today() ? "" : `（${date}）`}：${guidance}`, { tone: "success", durationMs: 5500 });
  };
  const saveWorkoutTemplate = async (
    template: Omit<WorkoutTemplate, "id">,
    session: FormSession,
  ) => {
    await commit((current) => {
      requireSession(session);
      return upsertWorkoutTemplate(current, template);
    }, false);
  };
  const saveSleep = async (
    draft: SleepDraft,
    session: FormSession,
    id?: string,
  ) => {
    const next = await commit((current) => {
      requireSession(session);
      return upsertSleep(current, draft, id);
    });
    const saved = id ? next.sleeps.find((item) => item.id === id) : next.sleeps[0];
    if (!saved || !session.isActive()) return;
    const hours = sleepHours(saved);
    const date = recordLocalDate(saved);
    const at = Date.parse(saved.wokeAt);
    const samples = next.sleeps.flatMap((other) => {
      const elapsed = at - Date.parse(other.wokeAt);
      if (other.id === saved.id || !(elapsed >= 0 && elapsed <= 7 * 24 * 60 * 60 * 1000)) return [];
      const value = sleepHours(other);
      return value === null ? [] : [value];
    });
    const average = samples.length ? samples.reduce((total, value) => total + value, 0) / samples.length : null;
    const label = `已保存睡眠${date === today() ? "" : `（${date}）`}`;
    showToast(hours === null ? `${label}。`
      : `${label}：估算 ${hours.toFixed(1)} 小时${average === null ? "" : `（近 7 日均值 ${average.toFixed(1)} 小时）`}。`, { tone: "success", durationMs: 4200 });
  };
  const saveWeight = async (draft: WeightDraft, session: FormSession, id?: string) => {
    const next = await commit((current) => {
      requireSession(session);
      return upsertWeight(current, draft, id);
    });
    const weights = next.weights ?? [];
    const saved = id ? weights.find((item) => item.id === id) : weights[0];
    if (!saved || !session.isActive()) return;
    const previous = latestWeightRecord(weights.filter((item) =>
      item.id !== saved.id && Date.parse(item.occurredAt) <= Date.parse(saved.occurredAt),
    ));
    const delta = previous ? Number((saved.weightKg - previous.weightKg).toFixed(2)) : null;
    const comparison = delta === null ? "" : delta === 0 ? "（与上次持平）" : `（较上次 ${formatWeightDelta(delta, weightUnit)}）`;
    const date = recordLocalDate(saved);
    const dateLabel = date === today() ? "" : `（${date}）`;
    showToast(`已保存体重 ${formatWeight(saved.weightKg, weightUnit)}${comparison}${dateLabel}，${latestWeightRecord(weights)?.id === saved.id
      ? "已同步更新身体参考" : "身体参考仍以最新记录为准"}。`, { tone: "success", durationMs: 4200 });
  };
  const deleteOne = (kind: Kind | "weight", id: string) =>
    confirmAction(
      "删除这条记录？",
      "关联分析和含此记录的 AI 总结也会删除。",
      "删除",
      () => {
        if (kind === "meal") {
          bgMealControllers.current.get(id)?.abort();
          bgMealControllers.current.delete(id);
          setBgMealJobs((current) => {
            if (!(id in current)) return current;
            const next = { ...current };
            delete next[id];
            return next;
          });
        }
        // A summary in flight is checked against its dependencies inside commit.
        // Deleting an unrelated record should not cancel it.
        if (aiController.current !== summaryController.current) aiController.current?.abort();
        void commit((current) => removeRecord(current, kind, id)).catch((e) =>
          setError(`删除失败：${errorText(e)}`),
        );
      },
      true,
    );
  const deleteSummary = (summaryId: string) =>
    confirmAction(
      "删除这条 AI 总结？",
      "仅删除此版本 AI 总结，本地摘要和原始记录都会保留。",
      "删除",
      () => {
        void commit((current) => removeAiSummary(current, summaryId), false)
          .then(() => showToast("已删除该条 AI 总结。", { tone: "info", durationMs: 3200 }))
          .catch((e) => setError(`删除失败：${errorText(e)}`));
      },
      true,
    );
  const saveProfile = async (profile: Profile, session: FormSession) => {
    setToast(null);
    await commit((current) => {
      requireSession(session);
      return upsertProfileWithWeight(current, profile);
    });
    if (sessionRef.current === session) showToast("目标与身高体重已保存到本机。", { tone: "success", durationMs: 3200 });
  };
  const saveProviderSettings = async (settings: AiSettings, session: FormSession) => {
    requireSession(session);
    setToast(null);
    aiController.current?.abort();
    abortAllBackgroundMeals();
    await ai.save(settings);
    if (sessionRef.current === session) {
      showToast("AI 配置已保存到本机。", { tone: "success", durationMs: 3200 });
    }
  };

  const analyzePhotoForMeal = async (
    meal: MealRecord,
    signal: AbortSignal,
  ): Promise<PhotoAnalysisResult> => {
    if (signal.aborted) throw new Error("分析已取消，照片已保留。");
    if (aiController.current) throw new Error("已有分析正在进行，请等待或取消当前请求。");
    if (aiSettingsIssue) throw new Error(aiSettingsIssue);
    if (!isAiConfigured()) throw new Error("请先在“设置 → AI 服务设置”中连接 AI。");
    const controller = new AbortController();
    const requestEpoch = epoch.current;
    const settingsVersion = getAiSettingsVersion();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    aiController.current = controller;
    setAiBusy(true);
    try {
      const result = await analyzeMeal(
        meal,
        dataRef.current.profile,
        controller.signal,
        uid(),
      );
      if (signal.aborted || controller.signal.aborted || requestEpoch !== epoch.current
        || settingsVersion !== getAiSettingsVersion())
        throw new Error("餐食或 AI 设置已变更，请重新发起识别。");
      return result;
    } finally {
      signal.removeEventListener("abort", abort);
      if (aiController.current === controller) {
        aiController.current = undefined;
        setAiBusy(false);
      }
    }
  };
  const deleteProviderSettings = async (session: FormSession) => {
    requireSession(session);
    setToast(null);
    aiController.current?.abort();
    abortAllBackgroundMeals();
    await ai.clear();
    await clearConsentHosts();
    if (sessionRef.current === session) {
      showToast("AI 配置已从本机删除。", { tone: "info", durationMs: 3200 });
    }
  };

  const runSummary = async () => {
    if (aiController.current) return;
    if (aiSettingsIssue) { showToast(aiSettingsIssue, { tone: "warning", durationMs: 4200 }); return; }
    if (!isAiConfigured()) {
      showToast("AI 尚未配置。你仍可使用本地摘要、记录、编辑、导出和恢复。", { tone: "info", durationMs: 4200 });
      return;
    }
    const snapshot = dataRef.current;
    const requestEpoch = epoch.current;
    const settingsVersion = getAiSettingsVersion();
    const date = today();
    const controller = new AbortController();
    aiController.current = controller;
    summaryController.current = controller;
    setAiBusy(true);
    setMessage("正在请求分析；本地记录仍已保存。");
    setAiStartedAt(Date.now());
    try {
      const result = await analyzeSummary(
        snapshot,
        date,
        controller.signal,
        uid(),
      );
      const ids = result.inputSnapshot.recordVersions.map(
        (record) => record.id,
      );
      const summary: DailySummary = {
        id: uid(),
        date,
        markdown: result.markdown,
        sourceVersion: snapshot.sourceVersion,
        status: "current",
        createdAt: result.createdAt,
        source: "ai",
        model: result.model,
        sourceRecordIds: ids,
        inputSnapshot: result.inputSnapshot,
      };
      await commit((current) => {
        if (
          controller.signal.aborted ||
          requestEpoch !== epoch.current ||
          settingsVersion !== getAiSettingsVersion() ||
          !isAiSummaryCurrent(summary, current)
        )
          throw new Error("记录在分析期间发生变化，请重新发起分析。");
        return { ...current, summaries: [...current.summaries, summary] };
      }, false);
      setMessage("");
      showToast("AI 总结已保存为独立版本。", { tone: "success", durationMs: 4500 });
    } catch (e) {
      setMessage("");
      if (requestEpoch === epoch.current) showToast(errorText(e), { tone: "warning", durationMs: 5000 });
    } finally {
      summaryController.current = undefined;
      aiController.current = undefined;
      setAiBusy(false);
      setAiStartedAt(null);
    }
  };
  const askSummary = () => {
    if (aiBusy) {
      aiController.current?.abort();
      return;
    }
    if (aiSettingsIssue) { showToast(aiSettingsIssue, { tone: "warning", durationMs: 4200 }); return; }
    if (!isAiConfigured()) {
      showToast("AI 尚未连接，已保存记录和本地摘要仍可使用。", { tone: "info", durationMs: 4200 });
      return;
    }
    requestAiConsent(
      "发送记录进行分析？",
      `本次将今日记录、目标和必要资料直接发送至 ${aiServiceHost(aiSettings)}，由该服务按其政策处理和计费。`,
      () => {
        void runSummary();
      },
    );
  };
  const runMeal = async (id: string) => {
    if (aiBusy) {
      showToast("已有分析正在进行，请等待或取消当前请求。", { tone: "warning", durationMs: 4000 });
      return;
    }
    const meal = dataRef.current.meals.find((item) => item.id === id);
    if (!meal) return;
    if (aiSettingsIssue) { showToast(aiSettingsIssue, { tone: "warning", durationMs: 4200 }); return; }
    if (!isAiConfigured()) {
      showToast("AI 尚未配置。饮食记录已保留，可以继续手动补充营养。", { tone: "info", durationMs: 4200 });
      return;
    }
    const requestEpoch = epoch.current;
    const settingsVersion = getAiSettingsVersion();
    requestAiConsent(
      "发送这餐进行分析？",
      `本次将餐前/餐后照片、食物名称、份量、备注和必要资料直接发送至 ${aiServiceHost(aiSettings)}，由该服务按其政策处理和计费。`,
      () => {
        const current = dataRef.current.meals.find((item) => item.id === id);
        if (requestEpoch !== epoch.current || settingsVersion !== getAiSettingsVersion()
          || !current || (current.revision ?? 1) !== (meal.revision ?? 1)) return;
        open("meal", id, "analyze");
      },
    );
  };
  const importData = async () => {
    try {
      if (!(await importFromBackup())) return;
      // Open forms and in-flight requests refer to the replaced data.
      epoch.current += 1;
      abortAllBackgroundMeals();
      dismissForm();
      notify("恢复完成", "备份中的记录已载入本机。");
    } catch (e) {
      setError(`恢复失败：${errorText(e)}`);
    }
  };
  const performExport = async () => {
    try {
      await exportBackup(dataRef.current);
      notify("导出完成", "备份文件已准备好，请妥善保管。");
    } catch (e) {
      setError(`导出失败：${errorText(e)}`);
    }
  };
  const exportData = () =>
    confirmAction(
      "导出包含健康数据",
      "备份包含原始记录、照片、视频、分析、摘要和草稿。文件将下载或通过系统分享保存，请选择可信的保存位置。",
      "导出",
      () => {
        void performExport();
      },
    );
  const exportMarkdown = async () => {
    try {
      await exportDailyMarkdown(dataRef.current, today());
      notify("导出完成", "今日 Markdown 摘要已准备好。");
    } catch (e) {
      setError(`摘要导出失败：${errorText(e)}`);
    }
  };
  const applyDemoData = useCallback(async () => {
    try {
      epoch.current += 1;
      abortAllBackgroundMeals();
      dismissForm();
      await commit(() => buildDemoAppData(new Date()));
      showToast("已加载 7 天示例数据，可随意体验编辑、趋势和 ZIP 导出；随时可清空开始自用。", { tone: "info", durationMs: 5200 });
    } catch (e) {
      setError(`加载示例数据失败：${errorText(e)}`);
    }
  }, [abortAllBackgroundMeals, commit, showToast]);
  const loadDemoData = useCallback(() => {
    if (hasOnlyEmptyData(dataRef.current)) {
      void applyDemoData();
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
      "清空后即可记录你自己的饮食、训练、睡眠和体重；已保存的 AI 配置和外观偏好会保留。",
      "清空并开始",
      () => {
        void (async () => {
          try {
            await clearAll(async () => {
              epoch.current += 1;
              aiController.current?.abort();
              abortAllBackgroundMeals();
              dismissForm();
              setMessage("");
            });
            showToast("示例数据已清空，现在可以开始你自己的记录。", { tone: "success", durationMs: 4000 });
          } catch (e) {
            setError(`清空示例失败：${errorText(e)}`);
          }
        })();
      },
      true,
    );
  }, [abortAllBackgroundMeals, clearAll, showToast]);
  useEffect(() => {
    if (Platform.OS !== "web" || !ready || readFailure || demoAutoLoadedRef.current) return;
    if (!hasDemoQueryFlag()) return;
    demoAutoLoadedRef.current = true;
    if (!hasOnlyEmptyData(dataRef.current)) return;
    void applyDemoData();
  }, [applyDemoData, dataRef, readFailure, ready]);
  const deleteAll = () =>
    confirmAction(
      "删除本机数据？",
      "记录、媒体、总结、草稿和 AI 连接设置都会删除。App 外的备份不会被撤回。",
      "确认删除",
      () => {
        aiController.current?.abort();
        abortAllBackgroundMeals();
        epoch.current += 1;
        dismissForm();
        void clearAll(async () => {
          await ai.clear();
          await clearConsentHosts();
        })
          .then(() => { setMessage(""); setToast(null); })
          .catch((e) => setError(`删除失败：${errorText(e)}`));
      },
      true,
    );
  if (!ready)
    return (
      <View style={styles.loading}>
        <Text style={styles.loadingText}>正在读取本机记录…</Text>
      </View>
    );
  if (readFailure)
    return (
      <SafeAreaView style={styles.loading}>
        <Text style={type.title}>无法读取本机数据</Text>
        <Text style={[type.bodySoft, { marginVertical: space.md, textAlign: "center" }]}>{error}</Text>
        <SmallButton
          icon="refresh-outline"
          label="重新读取"
          onPress={() => {
            setError("");
            reload();
          }}
        />
      </SafeAreaView>
    );
  return (
    <SafeAreaView style={styles.root} edges={["top"]}>
      {Boolean(appearanceError) && (tab !== "settings" || subPage) && (
        <Banner text={appearanceError} danger action="外观设置"
          onAction={() => setTab("settings")} onClose={() => setTab("settings")} />
      )}
      {Boolean(error) && (
        <Banner text={error} danger onClose={() => setError("")} />
      )}
      {ai.errorVisible && (
        <Banner text={ai.error} danger action="重试读取 AI 设置" onAction={ai.retry} onClose={ai.dismissError} />
      )}
      {Boolean(message) && (
        <Banner
          text={<>{message}{aiBusy && aiStartedAt !== null && <>{"\n"}<AnalysisWaitTime startedAt={aiStartedAt} /></>}</>}
          onClose={() => setMessage("")}
          action={aiBusy ? "取消" : "关闭"}
          onAction={
            aiBusy ? () => aiController.current?.abort() : () => setMessage("")
          }
        />
      )}
      {Boolean(storageWarning) && (
        <Banner text={storageWarning} onClose={() => setStorageWarning("")} />
      )}
      <Animated.View
        // This fade contains overlapping elevated cards and their own Reveal fades.
        needsOffscreenAlphaCompositing={Platform.OS === "android"}
        style={[styles.page, {
          opacity: enter,
          transform: [{ translateX: enter.interpolate({ inputRange: [0, 1], outputRange: [tabDirection * 24, 0] }) }],
        }]}
      >
      {subPage === "records" ? (
        <Records
          data={data}
          contentStyle={contentStyle}
          onEdit={open}
          onDelete={deleteOne}
          onDeleteSummary={deleteSummary}
          onAi={runMeal}
          backgroundMeals={bgMealJobs}
          onBack={closeSubPage}
          backLabel={tabLabel(tab)}
        />
      ) : subPage ? (
        <ModuleHistory
          key={subPage}
          initialKind={subPage}
          data={data}
          contentStyle={contentStyle}
          onOpen={open}
          onEdit={open}
          onDelete={deleteOne}
          onAi={runMeal}
          backgroundMeals={bgMealJobs}
          onRetryBackgroundMeal={retryBackgroundMeal}
          onCancelBackgroundMeal={cancelBackgroundMeal}
          onBack={closeSubPage}
          backLabel={tabLabel(tab)}
        />
      ) : <>
      {tab === "today" && (
        <Today
          data={data}
          contentStyle={contentStyle}
          onOpen={open}
          onEdit={open}
          onAi={askSummary}
          onDeleteSummary={deleteSummary}
          onProfile={() => open("profile")}
          onAllRecords={openRecords}
          onModuleHistory={openModuleHistory}
          onCompleteMeal={(id) => open("meal", id, "complete")}
          onOpenWeight={openWeight}
          backgroundMeals={bgMealJobs}
          onRetryBackgroundMeal={retryBackgroundMeal}
          onCancelBackgroundMeal={cancelBackgroundMeal}
          hasDemo={hasDemoData(data)}
          onLoadDemo={loadDemoData}
          onClearDemo={clearDemoData}
        />
      )}
      {tab === "trends" && <Trends data={data} contentStyle={contentStyle} onOpenWeight={openWeight} />}
      {tab === "me" && (
        <Me
          data={data}
          contentStyle={contentStyle}
          onProfile={() => open("profile")}
          onRecords={openRecords}
          onModuleHistory={openModuleHistory}
          onOpenWeight={openWeight}
        />
      )}
      {tab === "settings" && (
        <Settings
          data={data}
          contentStyle={contentStyle}
          onAiSettings={() => {
            if (!ai.ready) return;
            if (ai.error) ai.retry();
            else open("ai-settings");
          }}
          onAiReconfigure={() => { if (ai.ready) open("ai-settings"); }}
          aiSettings={aiSettings}
          aiSettingsReady={ai.ready}
          aiSettingsError={ai.error}
          onImport={importData}
          onExport={exportData}
          onMarkdown={exportMarkdown}
          onDelete={deleteAll}
          hasDemo={hasDemoData(data)}
          onLoadDemo={loadDemoData}
          onClearDemo={clearDemoData}
        />
      )}
      </>}
      </Animated.View>
      <View style={[styles.fade, { height: 110 + insets.bottom }]} pointerEvents="none" />
      <TabBar tab={tab} bottom={18 + insets.bottom} onChange={setTab} />
      {toast && (
        <Toast
          key={toast.id}
          testID="app-toast"
          message={toast.message}
          tone={toast.tone}
          durationMs={toast.durationMs}
          actionLabel={toast.actionLabel}
          onAction={toast.onAction ? () => {
            const action = toast.onAction;
            setToast(null);
            action?.();
          } : undefined}
          onDismiss={() => setToast(null)}
        />
      )}
      <Modal
        visible={modal !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => sessionRef.current?.requestClose?.()}
      >
        {/* A modal owns a native window, so measure its insets separately from the page. */}
        <SafeAreaProvider style={styles.root}>
          <SafeAreaView style={styles.root}>
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        {modal === "meal" && formSession && (
          <MealForm
            key={formSession.id}
            profile={data.profile}
            aiSettingsIssue={aiSettingsIssue}
            session={formSession}
            initial={
              editId ? data.meals.find((item) => item.id === editId) : undefined
            }
            // New meal drafts use a unique key so they stay fresh across app restarts.
            draftKey={editId ? `meal-${editId}` : formSession.mealDraftKey!}
            onClose={() => close(formSession)}
            onSave={(draft, photoAnalysis) =>
              saveMeal(draft, formSession, editId, photoAnalysis)
            }
            onSaveAndAnalyze={(draft) =>
              saveAndAnalyzeMeal(draft, formSession, editId)
            }
            requestAiConsent={requestAiConsent}
            onAnalyzePhoto={analyzePhotoForMeal}
            onSaveCorrection={(mealId, revision, baseId, analysis) =>
              saveNutritionCorrection(formSession, mealId, revision, baseId, analysis)}
            analyzeOnOpen={mealEntry === "analyze"}
            completeOnOpen={mealEntry === "complete"}
          />
        )}
        {modal === "training" && formSession && (
          <TrainingForm
            key={formSession.id}
            session={formSession}
            initial={
              editId
                ? data.trainings.find((item) => item.id === editId)
                : undefined
            }
            draftKey={editId ? `training-${editId}` : formSession.trainingDraftKey!}
            history={data.trainings}
            workoutTemplates={data.workoutTemplates ?? []}
            exerciseTemplates={data.exerciseTemplates ?? []}
            onClose={() => close(formSession)}
            onSave={(draft) => saveTraining(draft, formSession, editId)}
            onSaveTemplate={(template) => saveWorkoutTemplate(template, formSession)}
          />
        )}
        {modal === "sleep" && formSession && (
          <SleepForm
            key={formSession.id}
            session={formSession}
            initial={
              editId
                ? data.sleeps.find((item) => item.id === editId)
                : undefined
            }
            draftKey={editId ? `sleep-${editId}` : "sleep-new"}
            onClose={() => close(formSession)}
            onSave={(draft) => saveSleep(draft, formSession, editId)}
          />
        )}
        {modal === "weight" && formSession && (
          <WeightForm
            key={formSession.id}
            session={formSession}
            initial={data.weights?.find((item) => item.id === editId)}
            history={data.weights ?? []}
            profile={data.profile}
            onClose={() => close(formSession)}
            onSave={(draft) => saveWeight(draft, formSession, editId)}
          />
        )}
        {modal === "profile" && formSession && (
          <ProfileForm
            key={formSession.id}
            session={formSession}
            initial={data.profile}
            onClose={() => close(formSession)}
            onSave={(profile) => saveProfile(profile, formSession)}
          />
        )}
        {modal === "ai-settings" && formSession && (
          <AiSettingsForm
            key={formSession.id}
            session={formSession}
            initial={aiSettings}
            loadError={ai.error}
            onClose={() => close(formSession)}
            onSave={(settings) => saveProviderSettings(settings, formSession)}
            onDelete={() => deleteProviderSettings(formSession)}
          />
        )}
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </SafeAreaView>
  );
}


function progressionPriority(status: ReturnType<typeof sessionProgressionSummary>["items"][number]["status"]) {
  if (status === "caution") return 0;
  if (status === "increase-weight" || status === "increase-reps") return 1;
  return 2;
}

function createStyles({ color, type }: ThemeTokens) {
  return StyleSheet.create({
  // Clip the tab slide-in offset so the page never scrolls sideways mid-transition.
  root: { flex: 1, backgroundColor: color.paper, overflow: "hidden" },
  page: { flex: 1 },
  loading: {
    flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: color.paper, padding: space.xl,
  },
  loadingText: { ...type.bodySoft },
  content: {
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: 18,
    paddingTop: space.xl,
  },
  fade: {
    position: "absolute", left: 0, right: 0, bottom: 0,
    ...(Platform.OS === "web"
      ? { backgroundImage: `linear-gradient(to bottom, transparent, ${color.paper} 55%)` }
      : { backgroundColor: "transparent" }),
  } as ViewStyle,
  });
}
