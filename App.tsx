import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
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
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import * as Sharing from "expo-sharing";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  type DailySummary,
  type MealAnalysis,
  type MealRecord,
  type Profile,
  type WorkoutTemplate,
} from "./src/types";
import { exportBackup, exportDailyMarkdown, exportRawRecoverySnapshot, readRawSnapshotForRecovery } from "./src/storage";
import { dailySleepHours, isAiSummaryCurrent, mealNutritionStatus, recordLocalDate, removeAiSummary, removeRecord, sessionProgressionSummary, uid } from "./src/domain";
import { revertBackgroundMealPlaceholderName } from "./src/meal-background";
import { latestWeightRecord } from "./src/weight-records";
import { formatWeight } from "./src/weight-unit";
import { useAppData } from "./src/ui/useAppData";
import { aiServiceHost, useAiSettings } from "./src/ui/useAiSettings";
import { useBackgroundMeals } from "./src/ui/useBackgroundMeals";
import { deleteWorkoutTemplate, renameWorkoutTemplate, upsertMeal, upsertProfileWithWeight, upsertSleep, upsertTraining, upsertWeight, upsertWorkoutTemplate } from "./src/record-updates";
import { analyzeMeal, analyzeSummary, getAiSettingsVersion, isAiConfigured } from "./src/ai";
import { type AiSettings } from "./src/ai-provider";
import { appendNutritionCorrection } from "./src/nutrition-correction";
import type { FormSession } from "./src/ui/useFormDraft";
import type { Kind, MealDraft, ModalKind, PhotoAnalysisResult, RecordsFilter, SleepDraft, Tab, TrainingDraft, WeightDraft } from "./src/ui/app-types";
import { confirmAction, errorText, notify, sleepHours, today } from "./src/ui/format";
import { space, type ThemeTokens } from "./src/ui/theme";
import { ThemeProvider, useTheme, useThemedStyles } from "./src/ui/theme-provider";
import { PreferencesProvider, usePreferences } from "./src/ui/preferences-provider";
import { Banner, SmallButton, useBaseStyles } from "./src/ui/components";
import { AtmosphereBackdrop } from "./src/ui/atmosphere";
import { Toast, type ToastTone } from "./src/ui/toast";
import { TABS, TabBar, tabLabel } from "./src/ui/tab-bar";
import { useReducedMotion } from "./src/ui/motion";
import { AnalysisWaitTime } from "./src/ui/analysis-wait-time";
import { Today } from "./src/ui/today";
import { Records } from "./src/ui/records";
import { ModuleHistory } from "./src/ui/module-history";
import { Trends } from "./src/ui/trends";
import { buildWeightTrend, rollingWeightAverageLabel } from "./src/ui/trends-data";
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
  const { type, color, scheme, error: appearanceError } = useTheme();
  const { weightUnit, aiConsent, needsConsentForHost, rememberConsentHost, clearConsentHosts, setLastExportedAt } = usePreferences();
  const styles = useThemedStyles(createStyles);
  const base = useBaseStyles();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [error, setError] = useState("");
  const [recoveryExporting, setRecoveryExporting] = useState(false);
  const [recoveryExportMessage, setRecoveryExportMessage] = useState("");
  const {
    data, dataRef, ready, readFailure, storageWarning, setStorageWarning, takeWarning,
    commit, importFromBackup, clearAll, reload,
  } = useAppData(setError);
  const [tab, setTabState] = useState<Tab>("today");
  const [trendsDays, setTrendsDays] = useState<7 | 30>(7);
  const [recordsFilter, setRecordsFilter] = useState<RecordsFilter>("all");
  const todayScrollRef = useRef<ScrollView>(null);
  const trendsScrollRef = useRef<ScrollView>(null);
  const meScrollRef = useRef<ScrollView>(null);
  const settingsScrollRef = useRef<ScrollView>(null);
  // Archive and module history occupy the same stack slot, keeping the originating tab selected.
  const [subPage, setSubPage] = useState<"records" | Kind | null>(null);
  const setTab = useCallback((next: Tab) => {
    setSubPage(null);
    setTabState(next);
  }, []);
  const openRecords = useCallback((filter: RecordsFilter = "all") => {
    setRecordsFilter(filter);
    setSubPage("records");
  }, []);
  const reselectTab = useCallback((selected: Tab) => {
    if (subPage) {
      setSubPage(null);
      return;
    }
    const scrollRef = selected === "today" ? todayScrollRef
      : selected === "trends" ? trendsScrollRef
        : selected === "me" ? meScrollRef : settingsScrollRef;
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [subPage]);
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
  const reducedMotionRef = useRef(reducedMotion);
  const tabIndex = TABS.indexOf(tab);
  const lastTabIndex = useRef(tabIndex);
  const lastSubPage = useRef(subPage);
  const [tabDirection, setTabDirection] = useState(1);
  useLayoutEffect(() => {
    reducedMotionRef.current = reducedMotion;
    if (reducedMotion) enter.setValue(1);
  }, [reducedMotion, enter]);
  useLayoutEffect(() => {
    if (lastTabIndex.current === tabIndex && lastSubPage.current === subPage) return;
    // Every page remounts at its scroll top. Tabs slide in from the side the user moved towards;
    // sub-pages push in from the right and pop back to the left.
    const direction = lastSubPage.current !== subPage
      ? (subPage ? 1 : -1)
      : (tabIndex >= lastTabIndex.current ? 1 : -1);
    lastTabIndex.current = tabIndex;
    lastSubPage.current = subPage;
    if (reducedMotionRef.current) {
      enter.setValue(1);
      return;
    }
    setTabDirection(direction);
    enter.setValue(0);
    const animation = Animated.timing(enter, {
      toValue: 1,
      duration: 280,
      easing: Easing.bezier(0.2, 0.8, 0.2, 1),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [tabIndex, subPage, enter]);
  const [modal, setModal] = useState<ModalKind>(null);
  const aiSettingsReturnRef = useRef<{ draftKey: string; editId?: string } | null>(null);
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
  const isTodayHome = tab === "today" && !subPage;
  const contentStyle = useMemo(() => [
    styles.content,
    { maxWidth: Math.min(width, isTodayHome ? 430 : 760), paddingBottom: 110 + insets.bottom },
  ], [width, insets.bottom, isTodayHome, styles.content]);
  useEffect(
    () => () => {
      aiController.current?.abort();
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
  const dismissForm = useCallback(() => {
    sessionRef.current = null;
    setFormSession(null);
    takeWarning();
    setModal(null);
    setEditId(undefined);
    setMealEntry(undefined);
    setError("");
  }, [takeWarning]);
  const open = useCallback((kind: Exclude<ModalKind, null>, id?: string, entry?: "analyze" | "complete", preservedDraftKey?: string) => {
    if (kind !== "ai-settings") aiSettingsReturnRef.current = null;
    const session: FormSession = {
      id: ++sessionId.current,
      epoch: epoch.current,
      mealDraftKey: kind === "meal" && !id ? preservedDraftKey ?? `meal-new-${uid()}` : undefined,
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
  }, []);
  const close = (session: FormSession) => {
    if (sessionRef.current !== session) return;
    if (modal === "ai-settings" && aiSettingsReturnRef.current) {
      const target = aiSettingsReturnRef.current;
      aiSettingsReturnRef.current = null;
      open("meal", target.editId, undefined, target.draftKey);
    } else dismissForm();
  };
  const openAiSettings = useCallback(() => {
    aiSettingsReturnRef.current = null;
    open("ai-settings");
  }, [open]);
  const openAiSettingsFromMeal = useCallback((target: { draftKey: string; editId?: string }) => {
    aiSettingsReturnRef.current = target;
    open("ai-settings");
  }, [open]);
  const showUnconfiguredAiToast = (message: string) => showToast(message, {
    tone: "info", durationMs: 4200, actionLabel: "去设置", onAction: openAiSettings,
  });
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

  const openMealForCompletion = useCallback((id: string) => open("meal", id, "complete"), [open]);
  const {
    bgMealJobs, startBackgroundMealAnalysis, abortBackgroundMeal,
    cancelBackgroundMeal, retryBackgroundMeal, abortAllBackgroundMeals, restoreOrphanedPlaceholders,
  } = useBackgroundMeals({
    dataRef, commit, ready, readFailure, epoch, aiSettings, aiSettingsIssue,
    requestAiConsent, openMealForCompletion, onOpenAiSettings: openAiSettings, onError: setError, showToast,
  });
  const resetDataContext = useCallback(() => {
    epoch.current += 1;
    aiSettingsReturnRef.current = null;
    abortAllBackgroundMeals();
    dismissForm();
  }, [abortAllBackgroundMeals, dismissForm]);

  const saveMeal = async (
    draft: MealDraft,
    session: FormSession,
    id?: string,
    photoAnalysis?: PhotoAnalysisResult,
  ) => {
    if (id) void abortBackgroundMeal(id);
    const next = await commit((current) => {
      requireSession(session);
      return upsertMeal(current, revertBackgroundMealPlaceholderName(draft), id, photoAnalysis);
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
    photoAnalysis: PhotoAnalysisResult | undefined,
    session: FormSession,
    id?: string,
  ) => {
    const next = await commit((current) => {
      requireSession(session);
      return upsertMeal(current, draft, id, photoAnalysis);
    });
    const saved = id ? next.meals.find((item) => item.id === id) : next.meals[0];
    if (!saved) return;
    if (!session.isActive()) {
      void restoreOrphanedPlaceholders();
      return;
    }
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
    const sameDaySleeps = next.sleeps.filter((record) => Number.isFinite(Date.parse(record.wokeAt)) && recordLocalDate(record) === date);
    const sleepTotal = dailySleepHours(sameDaySleeps);
    const { headline, items } = sessionProgressionSummary(saved, next.trainings, sleepTotal);
    const hasRecoveryAdvice = sleepTotal !== null && sleepTotal < 6
      && items.some(({ status }) => status === "increase-weight" || status === "increase-reps");
    const prioritized = [...items].sort((a, b) => progressionPriority(a.status) - progressionPriority(b.status));
    const guidance = prioritized.length && !hasRecoveryAdvice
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
  const renameTemplate = async (id: string, name: string) => {
    await commit((current) => renameWorkoutTemplate(current, id, name));
    showToast("训练模板名称已更新", { tone: "success" });
  };
  const deleteTemplate = async (id: string) => {
    await commit((current) => deleteWorkoutTemplate(current, id));
    showToast("训练模板已删除", { tone: "success" });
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
    const weightTrend = buildWeightTrend(weights, []);
    const todayDate = today();
    const averageLabel = weightTrend.rolling7Days >= 2 && weightTrend.rolling7Mean !== null
      ? `（${rollingWeightAverageLabel(weightTrend.rolling7AnchorDate, todayDate)} ${formatWeight(Number(weightTrend.rolling7Mean.toFixed(2)), weightUnit)}）`
      : "";
    const date = recordLocalDate(saved);
    const dateLabel = date === todayDate ? "" : `（${date}）`;
    const reference = latestWeightRecord(weights)?.id === saved.id
      ? "已同步更新身体参考体重" : "身体参考体重以最新记录为准";
    showToast(`已保存体重 ${formatWeight(saved.weightKg, weightUnit)}${averageLabel}${dateLabel}，${reference}。每日热量目标保持不变。`, { tone: "success", durationMs: 4200 });
  };
  const deleteOne = (kind: Kind | "weight", id: string) =>
    confirmAction(
      "删除这条记录？",
      "关联分析和含此记录的 AI 总结也会删除。",
      "删除",
      () => {
        if (kind === "meal") void abortBackgroundMeal(id);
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
      showUnconfiguredAiToast("AI 尚未配置。你仍可使用本地摘要、记录、编辑、导出和恢复。");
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
      showUnconfiguredAiToast("AI 尚未连接，已保存记录和本地摘要仍可使用。");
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
      showUnconfiguredAiToast("AI 尚未配置。饮食记录已保留，可以继续手动补充营养。");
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
      resetDataContext();
      notify("恢复完成", "备份中的记录已载入本机。");
    } catch (e) {
      setError(`恢复失败：${errorText(e)}`);
    }
  };
  const performExport = async () => {
    try {
      await exportBackup(dataRef.current);
      await setLastExportedAt(new Date().toISOString());
      notify("导出完成", "已生成导出文件，请确认保存位置。");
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
  const exportRecoveryData = async () => {
    setRecoveryExporting(true);
    setRecoveryExportMessage("");
    try {
      const { raw, note } = await readRawSnapshotForRecovery();
      if (!raw) {
        setRecoveryExportMessage("本机没有可导出的原始数据。");
        return;
      }
      if (Platform.OS !== "web" && !(await Sharing.isAvailableAsync())) {
        setRecoveryExportMessage("当前设备无法打开系统分享，暂时无法导出原始数据。");
        return;
      }
      await exportRawRecoverySnapshot(raw);
      const successMessage = "原始数据已准备好，请妥善保管导出的文件。";
      setRecoveryExportMessage(note ? `${successMessage}\n${note}` : successMessage);
    } catch (e) {
      setRecoveryExportMessage(`导出原始数据失败：${errorText(e)}`);
    } finally {
      setRecoveryExporting(false);
    }
  };
  const deleteAll = () =>
    confirmAction(
      "删除本机数据？",
      "记录、媒体、总结、草稿和 AI 连接设置都会删除。App 外的备份不会被撤回。",
      "确认删除",
      () => {
        aiController.current?.abort();
        resetDataContext();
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
        <View style={styles.recoveryActions}>
          <SmallButton
            icon="refresh-outline"
            label="重新读取"
            disabled={recoveryExporting}
            onPress={() => {
              setError("");
              setRecoveryExportMessage("");
              reload();
            }}
          />
          <Pressable
            testID="recovery-export-raw"
            accessibilityRole="button"
            accessibilityLabel="导出原始损坏数据"
            disabled={recoveryExporting}
            style={({ pressed }) => [base.smallButton, pressed && base.pressed, recoveryExporting && base.dim]}
            onPress={() => { void exportRecoveryData(); }}
          >
            <Text style={[base.smallButtonText, { color: color.primary }]}>
              {recoveryExporting ? "正在导出…" : "导出原始损坏数据"}
            </Text>
          </Pressable>
        </View>
        {Boolean(recoveryExportMessage) && (
          <Text accessibilityLiveRegion="polite" style={[type.bodySoft, styles.recoveryMessage]}>{recoveryExportMessage}</Text>
        )}
      </SafeAreaView>
    );
  return (
    <SafeAreaView style={styles.root} edges={["top"]}>
      <AtmosphereBackdrop />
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
      <View style={styles.main}>
      <Animated.View
        testID="app-page"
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
          initialFilter={recordsFilter}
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
          scrollRef={todayScrollRef}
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
        />
      )}
      {tab === "trends" && <Trends data={data} contentStyle={contentStyle} onOpenWeight={openWeight}
        days={trendsDays} onDaysChange={setTrendsDays} scrollRef={trendsScrollRef} />}
      {tab === "me" && (
        <Me
          data={data}
          contentStyle={contentStyle}
          scrollRef={meScrollRef}
          onProfile={() => open("profile")}
          onRecords={() => openRecords("all")}
          onModuleHistory={openModuleHistory}
          onOpenWeight={openWeight}
          onOpenWeightHistory={() => openRecords("weight")}
          onRenameTemplate={renameTemplate}
          onDeleteTemplate={deleteTemplate}
        />
      )}
      {tab === "settings" && (
        <Settings
          data={data}
          contentStyle={contentStyle}
          scrollRef={settingsScrollRef}
          onAiSettings={() => {
            if (!ai.ready) return;
            if (ai.error) ai.retry();
            else openAiSettings();
          }}
          onAiReconfigure={() => { if (ai.ready) openAiSettings(); }}
          aiSettings={aiSettings}
          aiSettingsReady={ai.ready}
          aiSettingsError={ai.error}
          onImport={importData}
          onExport={exportData}
          onMarkdown={exportMarkdown}
          onDelete={deleteAll}
        />
      )}
      </>}
      </Animated.View>
      </View>
      {Platform.OS === "web"
        ? <View testID="app-bottom-fade" style={[styles.fade, { height: 48 + insets.bottom }]} pointerEvents="none" />
        : <View testID="app-bottom-fade" style={[styles.fade, { height: 52 + insets.bottom }]} pointerEvents="none">
          <View style={{ height: 12, backgroundColor: color.paper, opacity: 0.35 }} />
          <View style={{ height: 12, backgroundColor: color.paper, opacity: 0.78 }} />
          <View style={{ flex: 1, backgroundColor: color.paper, opacity: 1 }} />
        </View>}
      <TabBar tab={tab} bottom={16 + insets.bottom} onChange={setTab} onReselect={reselectTab} />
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
            recentMeals={data.meals}
            onOpenAiSettings={openAiSettingsFromMeal}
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
            onSaveAndAnalyze={(draft, photoAnalysis) =>
              saveAndAnalyzeMeal(draft, photoAnalysis, formSession, editId)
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
            history={data.sleeps}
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
  main: { flex: 1 },
  page: { flex: 1, minWidth: 0 },
  loading: {
    flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: color.paper, padding: space.xl,
  },
  loadingText: { ...type.bodySoft },
  recoveryActions: { flexDirection: "row", justifyContent: "center", flexWrap: "wrap", gap: space.sm },
  recoveryMessage: { marginTop: space.md, textAlign: "center" },
  content: {
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: 18,
    paddingTop: space.xl,
  },
  fade: {
    position: "absolute", left: 0, right: 0, bottom: 0,
    ...(Platform.OS === "web"
      ? { backgroundImage: `linear-gradient(to bottom, transparent, ${color.paper} 82%)` }
      : { backgroundColor: "transparent" }),
  } as ViewStyle,
  });
}
