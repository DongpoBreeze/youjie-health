import React, { useEffect, useState } from "react";
import { Animated, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AppData, NutrientRange } from "../types";
import { isAiSummaryCurrent, localDate, mealNutritionStatus, summaryMarkdown, todayFocusMessage, trainingAdvice, type MealNutrient, type MealNutritionStatus } from "../domain";
import { hasOnlyEmptyData } from "../demo-data";
import { latestWeightRecord } from "../weight-records";
import { formatWeight } from "../weight-unit";
import { MarkdownText, SummaryVersions, useBaseStyles } from "./components";
import { hourKinds, intersectsHour, RhythmMatrix, type RhythmMark } from "./rhythm";
import { minutesInto, recordDate, sleepHours, timeLabel } from "./format";
import type { ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { usePreferences } from "./preferences-provider";
import { animateLayout, PressScale, Reveal, useTween } from "./motion";
import type { BackgroundMealJob, Kind } from "./app-types";

function nutrientMidpointLabel(value: NutrientRange, nutrient: MealNutrient) {
  const digits = nutrient === "calories" ? 0 : 1;
  const factor = 10 ** digits;
  const midpoint = (value.min + value.max) / 2;
  return (Math.round(midpoint * factor) / factor).toFixed(digits);
}

function nutrientSummary(nutrition: MealNutritionStatus[], nutrient: MealNutrient) {
  const values = nutrition.map((status) => status[nutrient]).filter((value): value is NutrientRange => value !== null);
  return {
    total: values.length ? values.reduce((sum, value) => ({ min: sum.min + value.min, max: sum.max + value.max }), { min: 0, max: 0 }) : null,
    missingMeals: nutrition.length - values.length,
  };
}

type Filter = "all" | Kind;
type Row = { kind: Kind; id: string; title: string; time: string; meta: string; at: string; mark: RhythmMark };

const pad = (value: number) => String(value).padStart(2, "0");

function greeting(hour: number) {
  if (hour < 5) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function Kpi({ kind, value, unit, sub, index, onPress }: { kind: Kind; value: string; unit: string; sub: string; index: number; onPress: () => void }) {
  const { moduleTone, color } = useTheme();
  const st = useThemedStyles(createStyles);
  const tone = moduleTone[kind];
  const empty = value === "—";
  const compact = !empty && value.length + unit.length >= 7;
  const veryCompact = !empty && value.length + unit.length >= 10;
  return (
    <Reveal index={index} style={st.kpiSlot}>
    <PressScale testID={"today-kpi-" + kind} accessibilityRole="button" accessibilityLabel={"查看" + tone.name + "历史"} onPress={onPress} style={[st.kpi, { backgroundColor: tone.tint }]}>
      <View style={st.kpiLabelRow}>
        <View style={[st.kpiIcon, { backgroundColor: tone.hue }]}>
          <Ionicons name={tone.icon} size={13} color={tone.onHue} />
        </View>
        <Text style={st.kpiLabel}>{tone.name}</Text>
        <Ionicons name="chevron-forward" size={13} color={tone.text} style={st.kpiArrow} />
      </View>
      <Text testID={kind === "sleep" ? "today-sleep-value" : undefined} style={[st.kpiValue, compact && st.kpiValueCompact, veryCompact && st.kpiValueTight, empty && { color: color.inkFaint }]} numberOfLines={veryCompact ? 2 : 1} adjustsFontSizeToFit>
        {value}{!empty && <Text style={[st.kpiUnit, compact && st.kpiUnitCompact]}> {unit}</Text>}
      </Text>
      <Text style={st.kpiSub}>{sub}</Text>
    </PressScale>
    </Reveal>
  );
}

export function Today({
  data,
  contentStyle,
  onOpen,
  onEdit,
  onAi,
  onDeleteSummary,
  onProfile,
  onAllRecords,
  onModuleHistory,
  onOpenWeight,
  onCompleteMeal,
  backgroundMeals = {},
  onRetryBackgroundMeal,
  onCancelBackgroundMeal,
  hasDemo = false,
  onLoadDemo,
  onClearDemo,
}: {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  onOpen: (kind: Kind) => void;
  onEdit: (kind: Kind, id: string) => void;
  onAi: () => void;
  onDeleteSummary?: (summaryId: string) => void;
  onProfile: () => void;
  onAllRecords: () => void;
  onModuleHistory: (kind: Kind) => void;
  onOpenWeight: (id?: string) => void;
  onCompleteMeal: (id: string) => void;
  backgroundMeals?: Record<string, BackgroundMealJob>;
  onRetryBackgroundMeal?: (id: string) => void;
  onCancelBackgroundMeal?: (id: string) => void;
  hasDemo?: boolean;
  onLoadDemo?: () => void;
  onClearDemo?: () => void;
}) {
  const { color, moduleTone } = useTheme();
  const { weightUnit } = usePreferences();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const [showLocal, setShowLocal] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [nowDate, setNowDate] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      setNowDate(new Date());
      timer = setTimeout(refresh, 60000 - (Date.now() % 60000) + 20);
    };
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, []);
  const date = localDate(nowDate);
  const meals = data.meals.filter((record) => recordDate(record) === date);
  const trainings = data.trainings.filter((record) => recordDate(record) === date);
  const sleeps = data.sleeps.filter((record) => recordDate(record) === date);
  const todayWeight = latestWeightRecord((data.weights ?? []).filter((record) => recordDate(record) === date));
  const count = meals.length + trainings.length + sleeps.length;
  const hasSummaryRecords = count > 0 || data.weights?.some((record) => recordDate(record) === date);
  const days = new Set([
    ...data.meals.map(recordDate),
    ...data.trainings.map(recordDate),
    ...data.sleeps.map(recordDate),
    ...(data.weights ?? []).map(recordDate),
  ]).size;
  const nutrition = meals.map(mealNutritionStatus);
  const nutrients = {
    calories: nutrientSummary(nutrition, "calories"),
    protein: nutrientSummary(nutrition, "protein"),
    carbs: nutrientSummary(nutrition, "carbs"),
    fat: nutrientSummary(nutrition, "fat"),
  };
  const knownMeals = nutrition.filter((status) => status.hasAnyNutrient).length;
  const incompleteMeals = nutrition.filter((status) => status.isIncomplete).length;
  const analyzingMeals = meals.filter((record) => backgroundMeals[record.id]?.status === "analyzing");
  const failedBgMeals = meals.filter((record) => backgroundMeals[record.id]?.status === "error");
  const analyzingMealIds = new Set(analyzingMeals.map((record) => record.id));
  const pendingMeals = meals.map((record, index) => ({ record, status: nutrition[index] }))
    .filter(({ record, status }) => !analyzingMealIds.has(record.id)
      && (status.isIncomplete || (["calories", "protein", "carbs", "fat"] as const).some((nutrient) => status[nutrient] === null)))
    .sort((a, b) => Date.parse(b.record.occurredAt) - Date.parse(a.record.occurredAt));
  const insufficientMeals = pendingMeals.length;
  const knownCalorieMeals = meals.length - nutrients.calories.missingMeals;
  const mealKpiNote = !meals.length ? "点此看历史"
    : analyzingMeals.length > 0 ? `${meals.length} 餐 · 识别中`
    : `${meals.length} 餐 · ${knownCalorieMeals === 0 ? "待补量" : insufficientMeals ? "部分估算" : "估算"}`;
  const calories = nutrients.calories.total;
  const summary = data.summaries.find((record) => record.date === date && record.source !== "ai")?.markdown
    ?? summaryMarkdown(data, date);
  const aiSummaries = data.summaries.filter((record) => record.date === date && record.source === "ai");
  const hasCurrentAiSummary = aiSummaries.some((record) => record.status !== "stale" && isAiSummaryCurrent(record, data));
  const preview = todayFocusMessage(data, date);
  // Include every interval intersecting this local day, including overnight sleep.
  const marks: RhythmMark[] = [
    ...data.sleeps.map((record) => ({ kind: "sleep" as const, start: minutesInto(date, record.fellAsleepAt), end: minutesInto(date, record.wokeAt) })),
    ...data.meals.map((record) => ({ kind: "meal" as const, start: minutesInto(date, record.occurredAt) })),
    ...data.trainings.map((record) => {
      const start = minutesInto(date, record.occurredAt);
      return { kind: "training" as const, start, end: record.mode === "cardio" && record.durationMinutes ? start + record.durationMinutes : undefined };
    }),
  ];
  const now = nowDate.getHours() * 60 + nowDate.getMinutes();
  const workSets = trainings.reduce((sum, record) => sum + record.sets.filter((set) => !set.isWarmup).length, 0);
  const cardio = trainings.filter((record) => record.mode === "cardio");
  const trainingNote = !trainings.length ? "点此看历史"
    : trainings.some((record) => record.mode !== "cardio") ? workSets + " 个工作组"
    : cardio.every((record) => record.durationMinutes !== undefined)
      ? "有氧 " + cardio.reduce((sum, record) => sum + record.durationMinutes!, 0) + " 分钟"
      : "有氧 · 待补时长";
  const knownSleeps = sleeps.map(sleepHours).filter((value): value is number => value !== null);
  const sleepValue = knownSleeps.length ? knownSleeps.reduce((sum, value) => sum + value, 0).toFixed(1) : "—";
  const sleepNote = !sleeps.length ? "暂无睡眠"
    : knownSleeps.length < sleeps.length ? (sleeps.length - knownSleeps.length) + " 段时长未知"
    : "按记录时间估算 · 非设备测量";
  const quality = [...sleeps].sort((a, b) => Date.parse(b.wokeAt) - Date.parse(a.wokeAt)).find((record) => record.quality)?.quality;
  const latestTraining = [...trainings].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))[0];
  const latestTrainingAdvice = latestTraining
    ? latestTraining.mode === "cardio" && latestTraining.durationMinutes === undefined
      ? "本次活动时长未完整填写，可补充后再回顾。"
      : trainingAdvice(latestTraining, data.trainings)
    : null;
  const calorieLabel = calories ? nutrientMidpointLabel(calories, "calories") : null;
  const calorieMidpoint = calories ? (calories.min + calories.max) / 2 : null;
  const calorieSubtotal = nutrients.calories.missingMeals > 0 || incompleteMeals > 0;
  const target = Number.isFinite(data.profile.calorieTarget) && data.profile.calorieTarget! > 0 ? data.profile.calorieTarget! : null;
  const progress = target !== null && calorieMidpoint !== null ? calorieMidpoint / target : null;
  const overTarget = progress !== null && progress > 1;
  const percentLabel = progress === null ? "—" : Number((progress * 100).toFixed(1)) + "%";
  const delta = target !== null && calorieMidpoint !== null ? calorieMidpoint - target : null;
  const progressBasis = calorieSubtotal ? "已知小计中点" : "估算中点";
  const deltaLabel = delta === null ? null : delta > 0
    ? "超出 " + Math.round(delta) + " kcal"
    : delta < 0 ? "还剩 " + Math.round(-delta) + " kcal" : "已达目标";
  const rows: Row[] = [
    ...meals.map((record, index) => {
      const value = nutrition[index].calories;
      const bgJob = backgroundMeals[record.id];
      const meta = bgJob?.status === "analyzing"
        ? record.mealType + " · AI 识别中…"
        : bgJob?.status === "error"
          ? record.mealType + " · 识别失败"
          : record.mealType + (value ? " · " + nutrientMidpointLabel(value, "calories") + " kcal" : "");
      return {
        kind: "meal" as Kind, id: record.id, title: record.foodName, time: timeLabel(record.occurredAt), at: record.occurredAt,
        meta,
        mark: { kind: "meal" as const, start: minutesInto(date, record.occurredAt) },
      };
    }),
    ...trainings.map((record) => {
      const start = minutesInto(date, record.occurredAt);
      return {
        kind: "training" as Kind, id: record.id, title: record.exercise, time: timeLabel(record.occurredAt), at: record.occurredAt,
        meta: record.mode === "cardio"
          ? record.durationMinutes === undefined ? "时长未知" : record.durationMinutes + " 分钟"
          : record.sets.filter((set) => !set.isWarmup).length + " 工作组",
        mark: { kind: "training" as const, start, end: record.mode === "cardio" && record.durationMinutes ? start + record.durationMinutes : undefined },
      };
    }),
    ...sleeps.map((record) => {
      const hours = sleepHours(record);
      return {
        kind: "sleep" as Kind, id: record.id, title: "睡眠记录", time: timeLabel(record.wokeAt), at: record.wokeAt,
        meta: hours === null ? "时长未知" : hours.toFixed(1) + " 小时估算睡眠",
        mark: { kind: "sleep" as const, start: minutesInto(date, record.fellAsleepAt), end: minutesInto(date, record.wokeAt) },
      };
    }),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const filteredMarks = filter === "all" ? marks : marks.filter((mark) => mark.kind === filter);
  const activeHours = hourKinds(marks).filter((kinds) => kinds.length).length;
  const filtered = filter === "all" ? rows : rows.filter((row) => row.kind === filter);
  const inHour = (row: Row) => selectedHour !== null && intersectsHour(row.mark, selectedHour);
  const visible = selectedHour === null ? filtered.slice(0, 5) : filtered;
  const hourCount = filtered.filter(inHour).length;
  const selectFilter = (next: Filter) => { animateLayout(); setFilter(next); setSelectedHour(null); };
  const selectHour = (hour: number | null) => { animateLayout(); setSelectedHour(hour); };
  const fill = useTween(Math.min(1, Math.max(0, progress ?? 0)));

  return (
    <ScrollView contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0} style={st.head}>
        <View style={st.headText}>
          <View style={st.capRow}>
            <Text style={st.cap}>DAILY PROTOCOL</Text>
            <Text style={st.pill}>已记 {days} 天</Text>
          </View>
          <Text style={st.greeting}>{greeting(nowDate.getHours())}</Text>
          <Text style={st.headSub}>{count ? "今天已留下 " + count + " 条记录，保持这个节奏。" : "从一餐、一次训练或一段睡眠开始。"}</Text>
        </View>
        <PressScale accessibilityRole="button" accessibilityLabel="打开我的资料" onPress={onProfile} style={st.avatar} scaleTo={0.9}>
          <Ionicons name="person-outline" size={18} color={color.ink} />
        </PressScale>
      </Reveal>

      <View style={st.kpis}>
        <Kpi index={1} kind="meal" value={calorieLabel ?? "—"} unit="kcal" sub={mealKpiNote} onPress={() => onModuleHistory("meal")} />
        <Kpi index={2} kind="training" value={trainings.length ? String(trainings.length) : "—"} unit="次" sub={trainingNote} onPress={() => onModuleHistory("training")} />
        <Kpi index={3} kind="sleep" value={sleepValue} unit="h" sub={sleeps.length ? knownSleeps.length ? "按时段估算" : "待补时长" : "点此看历史"} onPress={() => onModuleHistory("sleep")} />
      </View>

      <Reveal index={4} style={st.actions}>
        <PressScale accessibilityRole="button" accessibilityLabel="记饮食" onPress={() => onOpen("meal")} style={[st.action, st.capture]}>
          <Ionicons name="camera" size={17} color={color.onMeal} />
          <Text style={[st.actionText, { color: color.onMeal }]}>记饮食</Text>
        </PressScale>
        {(["training", "sleep"] as const).map((kind) => (
          <PressScale
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={kind === "training" ? "记训练" : "记睡眠"}
            onPress={() => onOpen(kind)}
            style={[st.action, st.outline, { borderColor: moduleTone[kind].hue, backgroundColor: moduleTone[kind].tint }]}
          >
            <Ionicons name={moduleTone[kind].icon} size={15} color={moduleTone[kind].hue} />
            <Text style={st.actionText}>{kind === "training" ? "记训练" : "记睡眠"}</Text>
          </PressScale>
        ))}
      </Reveal>

      {hasDemo && onClearDemo && (
        <View testID="today-demo-active" style={st.demoBar}>
          <Ionicons name="sparkles-outline" size={15} color={color.pine} />
          <Text style={st.demoBarText}>当前为 7 天示例体验数据，可自由编辑或导出</Text>
          <Pressable
            testID="today-clear-demo"
            accessibilityRole="button"
            accessibilityLabel="清空示例数据"
            onPress={onClearDemo}
            style={({ pressed }) => [st.demoBtn, pressed && base.pressed]}
          >
            <Text style={st.demoBtnText}>清空示例</Text>
          </Pressable>
        </View>
      )}

      {Platform.OS === "web" && !hasDemo && hasOnlyEmptyData(data) && onLoadDemo && (
        <View testID="today-demo-banner" style={st.demoCard}>
          <View style={st.demoCopy}>
            <Text style={st.demoTitle}>首次打开，想先体验完整效果？</Text>
            <Text style={st.demoSub}>一键加载 7 天饮食、训练、睡眠与体重示例，随时可清空开始自用。</Text>
          </View>
          <Pressable
            testID="today-load-demo"
            accessibilityRole="button"
            accessibilityLabel="加载 7 天示例数据"
            onPress={onLoadDemo}
            style={({ pressed }) => [st.demoPrimary, pressed && base.pressed]}
          >
            <Text style={st.demoPrimaryText}>加载示例</Text>
          </Pressable>
        </View>
      )}

      <Reveal index={5}>
      <View testID="today-nutrition" style={st.card}>
        <View style={st.ctop}>
          <View style={st.capRow}>
            <View style={[st.chip, { backgroundColor: color.meal }]} />
            <Text style={st.cap}>01 / NUTRITION · 今日饮食</Text>
          </View>
          <Text style={st.pill}>已记 {meals.length} 餐</Text>
        </View>
        <View style={st.kcalRow}>
          <Text style={[st.kcal, !calories && { color: color.inkFaint }]} numberOfLines={1} adjustsFontSizeToFit>
            {calorieLabel ?? "未知"}
          </Text>
          {calories && <Text style={st.kcalUnit}>kcal{calorieSubtotal ? " · 已知小计" : " · 估算"}</Text>}
        </View>
        <View testID="today-target-progress" accessibilityRole="progressbar" accessibilityLabel={progressBasis + "占热量目标"} aria-valuetext={progress === null ? "暂无可对比的热量或目标" : percentLabel + (deltaLabel ? "，" + deltaLabel : "")} accessibilityValue={progress === null ? { text: "暂无可对比的热量或目标" } : { min: 0, max: 100, now: Math.min(progress * 100, 100), text: percentLabel + (deltaLabel ? "，" + deltaLabel : "") }} style={[st.bar, target !== null && st.barWithGoal]}>
          <View style={[st.barTrack, overTarget && { backgroundColor: color.dangerTint }]}>
            <Animated.View testID="today-target-progress-fill" style={[st.barFill, overTarget && { backgroundColor: color.danger }, { width: fill.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]} />
          </View>
          {target !== null && <View testID="today-target-marker" pointerEvents="none" style={st.goalMarker}>
            <Text style={st.goalMarkerLabel}>目标 100%</Text>
          </View>}
        </View>
        <View style={st.barText}>
          <Text style={st.barLabel}>{target === null ? "未设置热量目标" : calorieLabel === null ? "— / " + target + " kcal"
            : `${calorieSubtotal ? "已知小计" : "已摄入"} ${calorieLabel} / ${target} kcal`}</Text>
          <View style={[st.barResult, overTarget && st.dangerBadge]}>
            {deltaLabel && <Text testID="today-target-delta" style={[st.targetDelta, overTarget && st.dangerText]}>{deltaLabel}</Text>}
            {deltaLabel && <Text style={[st.targetDelta, overTarget && st.dangerText]} accessible={false} accessibilityElementsHidden>·</Text>}
            <Text testID="today-target-percent" style={[st.barLabel, overTarget && st.dangerText]}>{target ? percentLabel : "可在「我的」中设置"}</Text>
          </View>
        </View>
        {target !== null && <Text testID="today-target-note" style={st.nutritionHint}>{calorieSubtotal || !calories ? "仅比较已知热量；未计入的餐食和未知项不代表零摄入。" : "按已记录饮食的热量区间中点对比，并非精确摄入或全天总量。"}</Text>}
        <View style={st.status}>
          <Text style={st.statusText}>有营养估算 {knownMeals} 餐</Text>
          <Text style={st.statusText}>信息不足 {insufficientMeals} 餐</Text>
        </View>
        {incompleteMeals > 0 && <Text style={st.nutritionHint}>{incompleteMeals} 餐数据不完整，缺少数量或有效营养参考的菜品未计入。</Text>}
        {meals.length > 0 && knownMeals < meals.length && <Text style={st.nutritionHint}>仅汇总已有估算，未估算的餐食保持未知。</Text>}
        {meals.length ? (
          <View style={st.macros}>
            {([["protein", "蛋白质 P"], ["carbs", "碳水 C"], ["fat", "脂肪 F"]] as const).map(([nutrient, label]) => {
              const { total: value, missingMeals } = nutrients[nutrient];
              return (
                <View key={nutrient} testID={"today-nutrient-" + nutrient} style={st.macro}>
                  <Text style={st.macroLabel}>{label}</Text>
                  <View style={st.macroValueRow}>
                    <Text style={[st.macroValue, !value && { color: color.inkFaint }]} numberOfLines={1} adjustsFontSizeToFit>
                      {value ? nutrientMidpointLabel(value, nutrient) : "—"}
                    </Text>
                    {value && <Text style={st.macroUnit}>g</Text>}
                  </View>
                  {value && <Text style={st.macroNote}>{missingMeals || incompleteMeals ? "已知小计" : "已有估算"}</Text>}
                  {missingMeals > 0 && <Text style={st.macroNote}>{missingMeals} 餐未知</Text>}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={st.macroEmpty}>
            <View style={st.macroEmptyIcon}><Text style={st.macroEmptyGlyph}>✦</Text></View>
            <Text style={st.macroEmptyText}>拍照记录后会自动估算蛋白质 / 碳水 / 脂肪</Text>
          </View>
        )}
        {(analyzingMeals.length > 0 || failedBgMeals.length > 0) && <View testID="today-background-meals" style={st.pendingMeals}>
          <Text style={st.pendingHeading}>{analyzingMeals.length > 0 ? "后台识别队列" : "后台识别待重试"}</Text>
          {analyzingMeals.map((record) => (
            <View key={record.id} testID={"today-meal-analyzing-" + record.id} style={st.bgMealRow}>
              <View style={[st.bgDot, { backgroundColor: color.meal }]} />
              <View style={st.pendingCopy}>
                <Text style={st.pendingName} numberOfLines={1}>{record.foodName}</Text>
                <Text style={st.pendingNote}>{record.mealType} · {timeLabel(record.occurredAt)} · AI 识别中，完成后自动估算入账</Text>
              </View>
              {onCancelBackgroundMeal && <Pressable
                testID={"today-meal-cancel-" + record.id}
                accessibilityRole="button"
                accessibilityLabel={"取消后台识别 " + record.foodName}
                onPress={() => onCancelBackgroundMeal(record.id)}
                style={({ pressed }) => [st.bgActionBtn, pressed && base.pressed]}
              >
                <Text style={st.bgActionText}>取消</Text>
              </Pressable>}
            </View>
          ))}
          {failedBgMeals.map((record) => {
            const job = backgroundMeals[record.id];
            return (
              <View key={record.id} testID={"today-meal-failed-" + record.id} style={st.bgMealRow}>
                <Ionicons name="alert-circle-outline" size={16} color={color.danger} />
                <View style={st.pendingCopy}>
                  <Text style={st.pendingName} numberOfLines={1}>{record.foodName}</Text>
                  <Text style={[st.pendingNote, { color: color.danger }]} numberOfLines={2}>识别失败：{job?.error || "请检查网络或 AI 配置"}</Text>
                </View>
                {onRetryBackgroundMeal && <Pressable
                  testID={"today-meal-retry-" + record.id}
                  accessibilityRole="button"
                  accessibilityLabel={"重试后台识别 " + record.foodName}
                  onPress={() => onRetryBackgroundMeal(record.id)}
                  style={({ pressed }) => [st.bgActionBtn, pressed && base.pressed]}
                >
                  <Text style={[st.bgActionText, { color: color.mealText }]}>重试 ›</Text>
                </Pressable>}
              </View>
            );
          })}
        </View>}
        {pendingMeals.length > 0 && <View testID="today-incomplete-meals" style={st.pendingMeals}>
          <Text style={st.pendingHeading}>待完善的餐食</Text>
          {pendingMeals.slice(0, 3).map(({ record, status }) => (
            <PressScale key={record.id} testID={"today-incomplete-meal-" + record.id} accessibilityRole="button" accessibilityLabel={"补录" + record.foodName + "食用量"} onPress={() => onCompleteMeal(record.id)} style={st.pendingMeal}>
              <View style={st.pendingCopy}>
                <Text style={st.pendingName} numberOfLines={1}>{record.foodName}</Text>
                <Text style={st.pendingNote} numberOfLines={2}>{record.mealType} · {timeLabel(record.occurredAt)} · {status.missingLabels.length ? status.missingLabels.join("、") + "未计入" : "营养信息待补充"}</Text>
              </View>
              <Text style={st.pendingAction}>去补录食用量 ›</Text>
            </PressScale>
          ))}
          {pendingMeals.length > 3 && <PressScale testID="today-incomplete-more" accessibilityRole="button" onPress={() => onModuleHistory("meal")} style={st.pendingMore}>
            <Text style={st.linkText}>还有 {pendingMeals.length - 3} 餐 · 查看饮食历史 ›</Text>
          </PressScale>}
        </View>}
      </View>
      </Reveal>

      <Reveal index={6}>
        <View testID="today-training-sleep-detail" style={st.card}>
          <View testID="today-training-detail">
            <View style={st.capRow}>
              <View style={[st.chip, { backgroundColor: color.training }]} />
              <Text style={st.cap}>02 / 最近训练与建议</Text>
            </View>
            {latestTraining ? <PressScale accessibilityRole="button" accessibilityLabel={"查看最近训练：" + latestTraining.exercise} onPress={() => onEdit("training", latestTraining.id)} style={st.trainingDetail}>
              <View style={st.detailTitleRow}>
                <Text testID="today-latest-training" style={st.detailTitle}>{timeLabel(latestTraining.occurredAt)} · {latestTraining.exercise}</Text>
                <Ionicons name="chevron-forward" size={14} color={color.inkSoft} />
              </View>
              <Text testID="today-training-advice" style={st.detailNote}>{latestTrainingAdvice}</Text>
            </PressScale> : <Text style={st.detailNote}>记录训练后可查看本地建议。</Text>}
          </View>
          <View style={st.detailDivider} />
          <View testID="today-sleep-detail">
            <View style={st.capRow}>
              <View style={[st.chip, { backgroundColor: color.sleep }]} />
              <Text style={st.cap}>03 / 睡眠质量</Text>
            </View>
            {quality !== undefined && <View style={st.qualityRow}>
              <Text testID="today-sleep-quality" style={st.detailNote}>主观质量 {quality} / 5</Text>
              <View style={st.qbar} accessible accessibilityLabel={"主观质量 " + quality + " / 5"}>
                {[1, 2, 3, 4, 5].map((step) => <View key={step} style={[st.qstep, step <= quality && { backgroundColor: color.sleep }]} />)}
              </View>
            </View>}
            <Text testID="today-sleep-note" style={st.detailNote}>{sleepNote}</Text>
          </View>
          {todayWeight && <PressScale testID="today-weight-shortcut" accessibilityRole="button" accessibilityLabel="编辑今日体重"
            onPress={() => onOpenWeight(todayWeight.id)} style={st.weightShortcut}>
            <Ionicons name="scale-outline" size={16} color={color.inkSoft} />
            <Text style={st.weightLabel}>今日体重</Text>
            <Text testID="today-weight-value" style={st.weightValue}>{formatWeight(todayWeight.weightKg, weightUnit) + " · " + timeLabel(todayWeight.occurredAt)}</Text>
            <Ionicons name="chevron-forward" size={14} color={color.inkSoft} />
          </PressScale>}
        </View>
      </Reveal>

      <Reveal index={7}>
      <View style={st.card}>
        <View style={st.ctop}>
          <Text testID="today-summary-cap" style={st.cap}>{aiSummaries.length ? "AI SYNTHESIS · 今日总结" : "DAILY SUMMARY · 今日摘要"}</Text>
          <View style={st.badges}>
            <Text style={st.pill}>本地摘要</Text>
            <Text style={[st.pill, { backgroundColor: color.trainingTint, color: color.trainingText }]}>{!hasSummaryRecords ? "等待今日记录" : hasCurrentAiSummary ? "含 AI 版本" : aiSummaries.length ? "AI 版本待更新" : "已更新"}</Text>
          </View>
        </View>
        <Text testID="today-summary-title" style={st.summaryTitle}>{hasCurrentAiSummary ? "AI 综合总结" : "本地每日摘要"}</Text>
        <Text testID="today-focus-message" style={st.summaryText}>{preview}</Text>
        <Pressable style={({ pressed }) => [st.link, pressed && base.pressed]} accessibilityRole="button" onPress={() => { animateLayout(); setShowLocal(!showLocal); }}>
          <Ionicons name={showLocal ? "chevron-up" : "document-text-outline"} size={14} color={color.inkSoft} />
          <Text style={st.linkText}>{showLocal ? "收起摘要" : "查看完整摘要"}</Text>
        </Pressable>
        {showLocal && <MarkdownText value={summary} />}
        <SummaryVersions summaries={aiSummaries} onDelete={onDeleteSummary} />
        <PressScale accessibilityRole="button" accessibilityLabel="请求 AI 综合分析" style={st.ai} onPress={onAi}>
          <Ionicons name="sparkles" size={15} color={color.paper} />
          <Text style={st.aiText}>请求 AI 综合分析</Text>
        </PressScale>
        <Text style={st.aiNote}>首次或更换服务商前会询问，记录只在你同意后离开本机。</Text>
      </View>
      </Reveal>

      <Reveal index={8}>
      <View testID="today-timeline" style={st.card}>
        <View style={st.thead}>
          <View>
            <Text style={st.cap}>TIMELINE · 今日记录</Text>
            <View style={st.countRow} accessible accessibilityLabel={"今日已记 " + count + " 条记录，饮食 " + meals.length + " 餐，训练 " + trainings.length + " 次，睡眠 " + sleeps.length + " 段"}>
              <Text testID="today-count" style={st.countNumber}>{count}</Text>
              <Text style={st.countSmall}>条 · 活跃 {activeHours}/24H</Text>
            </View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="查看全部记录" hitSlop={8} onPress={onAllRecords} style={({ pressed }) => pressed && base.pressed}>
            <Text style={st.allLink}>查看全部 ›</Text>
          </Pressable>
        </View>
        <RhythmMatrix marks={filteredMarks} now={now} compact selectedHour={selectedHour} onSelectHour={selectHour} />
        <View style={st.filters} accessibilityRole="radiogroup" accessibilityLabel="筛选今日记录">
          {(["all", "sleep", "meal", "training"] as const).map((key) => {
            const on = filter === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                accessibilityLabel={"筛选 " + (key === "all" ? "全部" : moduleTone[key].name)}
                onPress={() => selectFilter(key)}
                style={({ pressed }) => [st.filter, on && st.filterOn, pressed && base.pressed]}
              >
                {key !== "all" && <View style={[st.swatch, { backgroundColor: moduleTone[key].hue }]} />}
                <Text style={[st.filterText, on && st.filterTextOn]}>{key === "all" ? "全部" : moduleTone[key].name}</Text>
              </Pressable>
            );
          })}
        </View>
        {selectedHour === null ? <View style={st.divider} /> : (
          <View style={st.selbar}>
            <Text style={st.selText}>
              <Text style={st.selStrong}>{pad(selectedHour)}:00 – {pad(selectedHour + 1)}:00</Text> · {hourCount} 条记录
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="清除时段选择" hitSlop={8} onPress={() => selectHour(null)}>
              <Text style={st.selText}>清除 ✕</Text>
            </Pressable>
          </View>
        )}
        {visible.length ? visible.map((row, index) => {
          const hit = inHour(row);
          return (
            <Pressable
              accessibilityRole="button"
              key={row.kind + "-" + row.id}
              onPress={() => onEdit(row.kind, row.id)}
              style={({ pressed }) => [st.row, index > 0 && st.rowLine, selectedHour !== null && (hit ? st.rowHit : st.rowDim), pressed && base.pressed]}
            >
              <Text style={st.rowTime}>{row.time}</Text>
              <View style={[st.swatch, st.rowSwatch, { backgroundColor: moduleTone[row.kind].hue }]} />
              <Text style={st.rowTitle} numberOfLines={1}>{row.title}</Text>
              <Text style={st.rowMeta} numberOfLines={1}>{row.meta}</Text>
              <Ionicons name="chevron-forward" size={14} color={color.inkFaint} style={st.rowArrow} />
            </Pressable>
          );
        }) : (
          <Text style={st.empty}>{count ? "这个分类今天还没有记录。" : "保存后可在这里查看今天的记录，或在“我的 → 全部记录”回顾其他日期。"}</Text>
        )}
        {selectedHour === null && filtered.length > visible.length && (
          <Pressable accessibilityRole="button" onPress={onAllRecords} style={({ pressed }) => [st.more, pressed && base.pressed]}>
            <Text style={st.allLink}>还有 {filtered.length - visible.length} 条 · 查看全部 ›</Text>
          </Pressable>
        )}
      </View>
      </Reveal>
    </ScrollView>

  );
}

const createStyles = ({ color, type, shadow }: ThemeTokens) => StyleSheet.create({
  screen: { gap: 14 },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 2 },
  greeting: { fontSize: 28, lineHeight: 34, fontWeight: "800", color: color.ink, letterSpacing: -0.5, marginTop: 6 },
  headSub: { fontSize: 12.5, lineHeight: 18, color: color.inkSoft, marginTop: 2 },
  headText: { flex: 1, minWidth: 0 },
  capRow: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  cap: { ...type.cap, flexShrink: 1 },
  pill: { fontSize: 10, lineHeight: 14, fontWeight: "700", color: color.inkSoft, backgroundColor: color.sunken, paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999, overflow: "hidden" },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, alignItems: "center", justifyContent: "center", ...shadow.card },
  kpis: { flexDirection: "row", gap: 10 },
  kpiSlot: { flex: 1, minWidth: 0 },
  kpi: { flex: 1, minWidth: 0, minHeight: 148, borderRadius: 20, paddingTop: 14, paddingHorizontal: 10, paddingBottom: 14, justifyContent: "space-between" },
  kpiLabelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  kpiIcon: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  kpiLabel: { fontSize: 13, lineHeight: 17, fontWeight: "800", color: color.inkSoft },
  kpiArrow: { marginLeft: "auto", flexShrink: 0 },
  kpiValue: { fontSize: 32, lineHeight: 38, fontWeight: "800", color: color.ink, marginTop: 10, ...type.mono },
  kpiValueCompact: { fontSize: 21, lineHeight: 28, letterSpacing: -0.4 },
  kpiValueTight: { fontSize: 16, lineHeight: 22, letterSpacing: -0.3 },
  kpiUnit: { fontSize: 13, fontWeight: "700", color: color.inkSoft },
  kpiUnitCompact: { fontSize: 11 },
  kpiSub: { fontSize: 11, lineHeight: 17, color: color.inkSoft, marginTop: 6 },
  actions: { flexDirection: "row", gap: 8 },
  demoBar: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 14, backgroundColor: color.pineTint, borderWidth: 1, borderColor: color.line },
  demoBarText: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17, color: color.pine, fontWeight: "600" },
  demoBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: color.surface, borderWidth: 1, borderColor: color.lineStrong },
  demoBtnText: { fontSize: 11, lineHeight: 15, fontWeight: "700", color: color.ink },
  demoCard: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 16, backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line },
  demoCopy: { flex: 1, minWidth: 0 },
  demoTitle: { fontSize: 12.5, lineHeight: 18, fontWeight: "700", color: color.ink },
  demoSub: { fontSize: 11, lineHeight: 16, color: color.inkSoft, marginTop: 2 },
  demoPrimary: { paddingHorizontal: 12, minHeight: 36, borderRadius: 999, backgroundColor: color.ink, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  demoPrimaryText: { fontSize: 11.5, fontWeight: "800", color: color.paper },
  action: { flex: 1, minWidth: 0, height: 50, borderRadius: 999, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  capture: { flex: 1.4, backgroundColor: color.meal, ...shadow.card },
  outline: { borderWidth: 1 },
  actionText: { fontSize: 14, fontWeight: "800", color: color.ink, flexShrink: 1 },
  weightShortcut: { minHeight: 44, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingVertical: 9, paddingHorizontal: 12, marginTop: 12, borderRadius: 14, backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line },
  weightLabel: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: color.ink },
  weightValue: { flex: 1, minWidth: 0, fontSize: 11, lineHeight: 17, color: color.inkSoft, textAlign: "right", ...type.mono },
  card: { backgroundColor: color.surface, borderRadius: 20, padding: 18, borderWidth: 1, borderColor: color.line, ...shadow.card },
  ctop: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  chip: { width: 8, height: 8, borderRadius: 2 },
  kcalRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 4, marginTop: 10 },
  kcal: { fontSize: 30, lineHeight: 36, fontWeight: "800", color: color.ink, flexShrink: 1, ...type.mono },
  kcalUnit: { fontSize: 12, fontWeight: "700", color: color.inkSoft },
  bar: { height: 8, marginTop: 10 },
  barWithGoal: { marginTop: 30 },
  barTrack: { height: "100%", borderRadius: 4, backgroundColor: color.sunken, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 4, backgroundColor: color.meal },
  goalMarker: { position: "absolute", top: -3, bottom: -3, right: 0, width: 2, backgroundColor: color.inkSoft },
  goalMarkerLabel: { position: "absolute", bottom: 18, width: 72, right: 0, fontSize: 10, lineHeight: 14, color: color.inkSoft, textAlign: "right", fontWeight: "700" },
  barText: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", marginTop: 7, gap: 6 },
  barResult: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 4, alignSelf: "flex-start", minWidth: 0 },
  dangerBadge: { backgroundColor: color.dangerTint, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  barLabel: { fontSize: 11, lineHeight: 16, color: color.inkSoft, flexShrink: 1, ...type.mono },
  targetDelta: { fontSize: 11.5, lineHeight: 18, fontWeight: "700", color: color.inkSoft },
  dangerText: { color: color.danger, fontWeight: "800" },
  status: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, marginTop: 10 },
  statusText: { fontSize: 11, lineHeight: 16, color: color.inkSoft },
  nutritionHint: { fontSize: 11, lineHeight: 17, color: color.inkSoft, marginTop: 6 },
  macros: { flexDirection: "row", gap: 8, marginTop: 12 },
  macro: { flex: 1, minWidth: 0, alignItems: "center", backgroundColor: color.sunken, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 14 },
  macroLabel: { fontSize: 10.5, lineHeight: 14, fontWeight: "700", color: color.inkSoft, marginBottom: 4 },
  macroValueRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "center", columnGap: 2, maxWidth: "100%" },
  macroValue: { fontSize: 16, lineHeight: 21, fontWeight: "800", color: color.ink, flexShrink: 1, ...type.mono },
  macroUnit: { fontSize: 10, lineHeight: 15, fontWeight: "700", color: color.inkSoft },
  macroNote: { fontSize: 10, lineHeight: 14, color: color.inkFaint, marginTop: 2 },
  macroEmpty: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, backgroundColor: color.sunken },
  macroEmptyIcon: { width: 22, height: 22, borderRadius: 11, backgroundColor: color.mealTint, alignItems: "center", justifyContent: "center" },
  macroEmptyGlyph: { fontSize: 12, lineHeight: 14, color: color.meal },
  macroEmptyText: { flex: 1, fontSize: 11.5, lineHeight: 16, color: color.inkSoft },
  pendingMeals: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: 12, marginTop: 14 },
  pendingHeading: { fontSize: 12, lineHeight: 18, color: color.ink, fontWeight: "700" },
  pendingMeal: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, minHeight: 54 },
  pendingCopy: { flex: 1, minWidth: 0 },
  pendingName: { fontSize: 12, lineHeight: 18, fontWeight: "600", color: color.ink },
  pendingNote: { fontSize: 10.5, lineHeight: 16, color: color.inkSoft, marginTop: 2 },
  pendingAction: { fontSize: 11, lineHeight: 17, fontWeight: "700", color: color.mealText, flexShrink: 0 },
  pendingMore: { minHeight: 40, justifyContent: "center", alignItems: "flex-end" },
  bgMealRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, minHeight: 52 },
  bgDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  bgActionBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: color.sunken, minHeight: 32, justifyContent: "center" },
  bgActionText: { fontSize: 11, lineHeight: 15, fontWeight: "700", color: color.inkSoft },
  trainingDetail: { paddingTop: 6, minHeight: 44 },
  detailTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  detailTitle: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 19, fontWeight: "700", color: color.ink },
  detailNote: { fontSize: 11.5, lineHeight: 18, color: color.inkSoft, marginTop: 4 },
  detailDivider: { height: 1, backgroundColor: color.line, marginVertical: 12 },
  qualityRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 },
  qbar: { flexDirection: "row", gap: 3, width: 85, marginTop: 4 },
  qstep: { flex: 1, height: 5, borderRadius: 2, backgroundColor: color.sunken },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  summaryTitle: { fontSize: 16, lineHeight: 22, fontWeight: "800", color: color.ink, marginTop: 10 },
  summaryText: { fontSize: 12.5, lineHeight: 21, color: color.inkSoft, marginTop: 6 },
  link: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, marginTop: 2 },
  linkText: { color: color.inkSoft, fontWeight: "700", fontSize: 12 },
  ai: { minHeight: 46, borderRadius: 999, backgroundColor: color.ink, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 6 },
  aiText: { color: color.paper, fontSize: 13.5, fontWeight: "800" },
  aiNote: { fontSize: 10.5, lineHeight: 15, color: color.inkFaint, textAlign: "center", marginTop: 8 },
  thead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", gap: 8 },
  countRow: { flexDirection: "row", alignItems: "baseline", gap: 4, marginTop: 6 },
  countNumber: { fontSize: 22, lineHeight: 24, fontWeight: "800", color: color.ink, ...type.mono },
  countSmall: { fontSize: 12, fontWeight: "700", color: color.inkSoft },
  allLink: { fontSize: 10.5, lineHeight: 14, color: color.inkFaint, fontWeight: "600" },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 },
  filter: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: color.sunken },

  filterOn: { backgroundColor: color.ink },
  filterText: { fontSize: 11, lineHeight: 15, fontWeight: "700", color: color.inkSoft },
  filterTextOn: { color: color.paper },
  swatch: { width: 7, height: 7, borderRadius: 2 },
  divider: { height: 1, backgroundColor: color.line, marginTop: 14, marginBottom: 2 },
  selbar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 12, paddingVertical: 7, paddingHorizontal: 10, borderRadius: 8, backgroundColor: color.sunken },
  selText: { fontSize: 11, lineHeight: 15, color: color.inkSoft },
  selStrong: { color: color.ink, fontWeight: "800", ...type.mono },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, minHeight: 40 },
  rowLine: { borderTopWidth: 1, borderTopColor: color.line },
  rowHit: { backgroundColor: color.highlight, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 8, borderTopColor: "transparent" },
  rowDim: { opacity: 0.3 },
  rowTime: { width: 38, fontSize: 11, color: color.inkFaint, ...type.mono },
  rowSwatch: { width: 8, height: 8 },
  rowTitle: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, color: color.ink, fontWeight: "600" },
  rowMeta: { flexShrink: 0, maxWidth: "40%", fontSize: 11, color: color.inkSoft, ...type.mono },
  rowArrow: { flexShrink: 0, marginLeft: -4 },
  empty: { fontSize: 12, lineHeight: 19, color: color.inkSoft, paddingVertical: 12 },
  more: { alignItems: "center", paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line },
});
