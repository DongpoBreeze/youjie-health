import React, { useEffect, useState } from "react";
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AppData, NutrientRange } from "../types";
import { dailySleepHours, isAiSummaryCurrent, localDate, mealNutritionStatus, sumConfirmedMealMinCalories, summaryMarkdown, todayFocusMessage, trainingAdvice, type MealNutrient, type MealNutritionStatus } from "../domain";
import { hasOnlyEmptyData } from "../demo-data";
import { evaluateCalorieTarget } from "../calorie-status";
import { calculateProteinReference } from "../profile-health";
import { latestWeightRecord } from "../weight-records";
import { formatWeight } from "../weight-unit";
import { Card, InfoDisclosure, MarkdownText, RangeCalorieBar, SectionHeader, SegmentedControl, SummaryVersions, useBaseStyles } from "./components";
import { hourKinds, intersectsHour, RhythmMatrix, type RhythmMark } from "./rhythm";
import { minutesInto, recordDate, sleepHours, timeLabel } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { usePreferences } from "./preferences-provider";
import { animateLayout, PressScale, Reveal } from "./motion";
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

function MetricCard({ kind, value, unit, note, accessibilityLabel, onPress }: {
  kind: "training" | "sleep" | "weight";
  value: string;
  unit?: string;
  note?: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const tone = moduleTone[kind];
  const isWeight = kind === "weight";
  const valueId = isWeight ? "today-weight-value" : kind === "sleep" ? "today-sleep-value" : undefined;
  return (
    <Card padded={false} style={[st.metricSlot, { backgroundColor: tone.tint }]}>
      <PressScale testID={isWeight ? "today-weight-shortcut" : "today-kpi-" + kind}
        accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={st.metricButton}>
        <View style={st.metricLabelRow}>
          <Ionicons name={tone.icon} size={16} color={tone.text} />
          <Text style={[st.metricLabel, { color: tone.text }]}>{tone.name}</Text>
          <Ionicons name="chevron-forward" size={12} color={tone.text} style={st.metricArrow} />
        </View>
        <Text testID={valueId} style={isWeight ? st.weightValue : st.metricValue}>
          {value}{unit && <Text style={st.small}> {unit}</Text>}
        </Text>
        {note && <Text style={st.metricNote}>{note}</Text>}
      </PressScale>
    </Card>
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
  wideLayout = false,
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
  wideLayout?: boolean;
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
  const weights = data.weights ?? [];
  const todayWeights = weights.filter((record) => recordDate(record) === date);
  const todayWeight = latestWeightRecord(todayWeights);
  const displayedWeight = todayWeight ?? latestWeightRecord(weights);
  const weightValue = displayedWeight ? formatWeight(displayedWeight.weightKg, weightUnit) : "记一次体重";
  const weightDate = displayedWeight ? recordDate(displayedWeight) : undefined;
  const weightAction = todayWeight ? "编辑今日体重" : "记一次体重";
  const weightLabel = displayedWeight
    ? `${weightAction}，${todayWeight ? "今日体重" : "最近体重"} ${weightValue}，${weightDate}`
    : weightAction;
  const count = meals.length + trainings.length + sleeps.length;
  const recordCount = count + todayWeights.length;
  const hasSummaryRecords = recordCount > 0;
  const days = new Set([
    ...data.meals.map(recordDate),
    ...data.trainings.map(recordDate),
    ...data.sleeps.map(recordDate),
    ...weights.map(recordDate),
  ]).size;
  const nutrition = meals.map(mealNutritionStatus);
  const knownCalorieMeals = nutrition.filter((status) => status.hasCalories);
  const suggestedMeals = nutrition.filter((status) => status.hasUnconfirmedSuggestedQuantity);
  const unconfirmedOnly = knownCalorieMeals.length > 0 && knownCalorieMeals.every((status) => status.allSuggestedOnly);
  const hasSuggestedOnly = suggestedMeals.length > 0;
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
    .filter(({ record, status }) => status.hasUnconfirmedSuggestedQuantity || (!analyzingMealIds.has(record.id)
      && (status.isIncomplete || (["calories", "protein", "carbs", "fat"] as const).some((nutrient) => status[nutrient] === null))))
    .sort((a, b) => Date.parse(b.record.occurredAt) - Date.parse(a.record.occurredAt));
  const mealToConfirm = pendingMeals.find(({ status }) => status.hasUnconfirmedSuggestedQuantity)?.record;
  const insufficientMeals = pendingMeals.length;
  const calories = nutrients.calories.total;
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
  const trainingNote = !trainings.length ? "今日未记录"
    : trainings.some((record) => record.mode !== "cardio") ? workSets + " 个工作组"
    : cardio.every((record) => record.durationMinutes !== undefined)
      ? "有氧 " + cardio.reduce((sum, record) => sum + record.durationMinutes!, 0) + " 分钟"
      : "有氧 · 待补时长";
  const knownSleeps = sleeps.map(sleepHours).filter((value): value is number => value !== null);
  const sleepTotal = dailySleepHours(sleeps);
  const sleepValue = sleepTotal?.toFixed(1) ?? "—";
  const sleepNote = !sleeps.length ? "暂无睡眠"
    : knownSleeps.length < sleeps.length ? (sleeps.length - knownSleeps.length) + " 段时长未知"
    : "按记录时间估算 · 非设备测量";
  const recentSleeps = [...sleeps].sort((a, b) => Date.parse(b.wokeAt) - Date.parse(a.wokeAt));
  const quality = recentSleeps.find((record) => record.quality)?.quality;
  const latestTraining = [...trainings].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))[0];
  const latestTrainingAdvice = latestTraining
    ? latestTraining.mode === "cardio" && latestTraining.durationMinutes === undefined
      ? "本次活动时长未完整填写，可补充后再回顾。"
      : trainingAdvice(latestTraining, data.trainings, sleepTotal)
    : null;
  const calorieSubtotal = nutrients.calories.missingMeals > 0 || incompleteMeals > 0;
  const target = data.profile.calorieTarget ?? null;
  const calorieTarget = evaluateCalorieTarget(calories, target, calorieSubtotal, {
    unconfirmedOnly, hasSuggestedOnly, confirmedMinCalories: sumConfirmedMealMinCalories(nutrition),
  });
  const proteinReference = calculateProteinReference(data.profile);
  const { state: targetState, target: validTarget, midpoint, deltaLabel, percentLabel } = calorieTarget;
  const calorieLabel = midpoint === null ? null : String(Math.round(midpoint));
  const targetTone = targetState === "over" ? { text: color.overTarget, tint: color.overTargetTint }
    : targetState === "crossing" ? { text: color.mealText, tint: color.mealTint }
      : { text: color.inkSoft, tint: color.sunken };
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
  const actions = (
    <Reveal index={2} onceKey="today-actions" style={st.actions}>
      <PressScale accessibilityRole="button" accessibilityLabel="记饮食" onPress={() => onOpen("meal")} style={[st.action, st.primaryAction]}>
        <Ionicons name={moduleTone.meal.icon} size={17} color={color.onPrimary} />
        <Text style={[st.actionText, { color: color.onPrimary }]}>记饮食</Text>
      </PressScale>
      {(["training", "sleep"] as const).map((kind) => (
        <PressScale
          key={kind}
          accessibilityRole="button"
          accessibilityLabel={kind === "training" ? "记训练" : "记睡眠"}
          onPress={() => onOpen(kind)}
          style={[st.action, { backgroundColor: moduleTone[kind].tint }]}
        >
          <Ionicons name={moduleTone[kind].icon} size={16} color={moduleTone[kind].text} />
          <Text style={[st.actionText, { color: moduleTone[kind].text }]}>{kind === "training" ? "记训练" : "记睡眠"}</Text>
        </PressScale>
      ))}
    </Reveal>
  );

  const demo = hasDemo && onClearDemo ? (
    <Card testID="today-demo-active" padded={false} style={st.demoBar}>
      <Ionicons name="sparkles-outline" size={15} color={color.primary} />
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
    </Card>
  ) : Platform.OS === "web" && !hasDemo && hasOnlyEmptyData(data) && onLoadDemo ? (
    <Card testID="today-demo-banner" style={st.demoCard}>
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
    </Card>
  ) : null;

  const nutritionCard = (
    <Reveal index={1} onceKey="today-nutrition">
      <Card testID="today-nutrition">
        <SectionHeader title="今日热量" trailing={
          <PressScale
            testID="today-kpi-meal"
            accessibilityRole="button"
            accessibilityLabel={calorieLabel === null ? "查看饮食历史，今日暂无热量记录" : `查看饮食历史，今日约 ${calorieLabel} kcal${calorieSubtotal ? "，已知小计" : ""}`}
            onPress={() => onModuleHistory("meal")}
            style={st.historyButton}
          >
            <Text style={st.historyText}>饮食历史</Text>
            <Ionicons name="chevron-forward" size={14} color={color.primary} />
          </PressScale>
        } />
        <View style={st.kcalRow}>
          <Text style={[st.kcal, calorieLabel === null && { color: color.inkSoft }]}>{calorieLabel ?? "未知"}</Text>
          {calorieLabel !== null && <Text style={st.small}>kcal · {calorieSubtotal ? "已知小计" : "估算"}</Text>}
        </View>
        <RangeCalorieBar evaluation={calorieTarget} />
        <View style={st.targetRow}>
          <Text style={st.small}>{validTarget === null ? "未设置热量目标" : `目标 ${validTarget} kcal`}</Text>
          <View style={[st.targetChip, { backgroundColor: targetTone.tint }]}>
            {deltaLabel && <Text testID="today-target-delta" style={[st.targetText, { color: targetTone.text }]}>{deltaLabel}</Text>}
            {deltaLabel && <Text aria-hidden style={[st.small, { color: targetTone.text }]}>·</Text>}
            <Text testID="today-target-percent" style={[st.targetText, { color: targetTone.text }]}>{validTarget === null ? "可在「我的」中设置" : percentLabel}</Text>
          </View>
        </View>
        <View style={st.status}>
          <Text style={st.small}>有营养估算 {knownMeals} 餐</Text>
          <Text style={st.small}>·</Text>
          <Text style={st.small}>{hasSuggestedOnly ? "待核对或补充" : "信息不足"} {insufficientMeals} 餐</Text>
        </View>
        {mealToConfirm && (
          <PressScale accessibilityRole="button" accessibilityLabel={`核对${mealToConfirm.foodName}的食用量`} onPress={() => onCompleteMeal(mealToConfirm.id)}
            style={[st.suggestedNotice, { backgroundColor: color.mealTint }]}>
            <Text style={[st.small, st.flex, { color: color.mealText }]}>含按目标建议量预填 · 核对克数后判定达标</Text>
            <Ionicons name="chevron-forward" size={14} color={color.mealText} />
          </PressScale>
        )}
        {meals.length || proteinReference ? (
          <View style={st.macros}>
            {([["protein", "蛋白质"], ["carbs", "碳水"], ["fat", "脂肪"]] as const).map(([nutrient, label]) => {
              const { total: value, missingMeals } = nutrients[nutrient];
              return (
                <View key={nutrient} testID={"today-nutrient-" + nutrient} style={st.macro}>
                  <Text style={st.macroLabel}>{label}</Text>
                  <View style={st.macroValueRow}>
                    <Text style={[st.macroValue, !value && { color: color.inkSoft }]}>
                      {value ? nutrientMidpointLabel(value, nutrient) : "—"}
                    </Text>
                    {value && <Text style={st.small}>g</Text>}
                  </View>
                  {value && <Text style={st.small}>{missingMeals || incompleteMeals ? "已知小计" : "已有估算"}</Text>}
                  {missingMeals > 0 && <Text style={st.small}>{missingMeals} 餐未知</Text>}
                  {nutrient === "protein" && proteinReference && <Text style={st.proteinReference}>参考 {proteinReference.minG}–{proteinReference.maxG} g</Text>}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={st.macroEmpty}>
            <Ionicons name="restaurant-outline" size={16} color={color.mealText} />
            <Text style={[st.small, st.flex]}>完成饮食估算后，这里会显示蛋白质、碳水和脂肪。</Text>
          </View>
        )}
        <InfoDisclosure label="口径说明">
          <Text testID="today-target-note" style={st.small}>
            {calorieSubtotal || calorieLabel === null
              ? "仅比较已知热量；未计入的餐食和未知项不代表零摄入。"
              : "按已记录饮食的热量区间中点对比，并非精确摄入或全天总量。"}
          </Text>
          {incompleteMeals > 0 && <Text style={st.small}>缺少数量或有效营养参考的菜品未计入。</Text>}
          {knownMeals < meals.length && <Text style={st.small}>仅汇总已有估算，未估算的餐食保持未知。</Text>}
          {proteinReference && <Text style={st.small}>{proteinReference.note}</Text>}
        </InfoDisclosure>
      </Card>
    </Reveal>
  );

  const pending = (analyzingMeals.length > 0 || failedBgMeals.length > 0 || pendingMeals.length > 0) && (
    <Reveal index={3} onceKey="today-pending" style={st.column}>
      {(analyzingMeals.length > 0 || failedBgMeals.length > 0) && <Card testID="today-background-meals">
        <SectionHeader title={analyzingMeals.length > 0 ? "后台识别队列" : "后台识别待重试"} />
        {analyzingMeals.map((record) => (
          <View key={record.id} testID={"today-meal-analyzing-" + record.id} style={st.bgMealRow}>
            <View style={[st.bgDot, { backgroundColor: color.meal }]} />
            <View style={st.pendingCopy}>
              <Text style={st.pendingName} numberOfLines={1}>{record.foodName}</Text>
              <Text style={st.pendingNote}>{record.mealType} · {timeLabel(record.occurredAt)} · AI 识别中，完成后按建议量预填待核对</Text>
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
      </Card>}
      {pendingMeals.length > 0 && <Card testID="today-incomplete-meals">
        <SectionHeader title="待完善的餐食" />
        {pendingMeals.slice(0, 3).map(({ record, status }) => {
          const suggested = status.hasUnconfirmedSuggestedQuantity;
          return <PressScale key={record.id} testID={"today-incomplete-meal-" + record.id} accessibilityRole="button" accessibilityLabel={(suggested ? "核对" : "补录") + record.foodName + "食用量"} onPress={() => onCompleteMeal(record.id)} style={st.pendingMeal}>
            <View style={st.pendingCopy}>
              <Text style={st.pendingName} numberOfLines={1}>{record.foodName}</Text>
              <Text style={st.pendingNote} numberOfLines={2}>{record.mealType} · {timeLabel(record.occurredAt)}{suggested ? "" : ` · ${status.missingLabels.length ? status.missingLabels.join("、") + "未计入" : "营养信息待补充"}`}</Text>
              {suggested && <Text style={st.pendingNote}>按目标建议量预填 · 待核对克数</Text>}
            </View>
            <Text style={st.pendingAction}>{suggested ? "去核对克数 ›" : "去补录食用量 ›"}</Text>
          </PressScale>;
        })}
        {pendingMeals.length > 3 && <PressScale testID="today-incomplete-more" accessibilityRole="button" onPress={() => onModuleHistory("meal")} style={st.pendingMore}>
          <Text style={st.linkText}>还有 {pendingMeals.length - 3} 餐 · 查看饮食历史 ›</Text>
        </PressScale>}
      </Card>}
    </Reveal>
  );

  const metrics = (
    <Reveal index={4} onceKey="today-metrics" style={st.metrics}>
      <MetricCard kind="training" value={String(trainings.length)} unit="次" note={trainingNote}
        accessibilityLabel={`查看训练历史，今日训练 ${trainings.length} 次`} onPress={() => onModuleHistory("training")} />
      <MetricCard kind="sleep" value={sleepValue} unit={knownSleeps.length ? "h" : undefined}
        note={knownSleeps.length ? "按时段估算" : sleeps.length ? "待补时长" : "今日未记录"}
        accessibilityLabel={`查看睡眠历史，${knownSleeps.length ? `今日约 ${sleepValue} 小时` : sleepNote}`}
        onPress={() => onModuleHistory("sleep")} />
      <MetricCard kind="weight" value={weightValue} note={weightDate} accessibilityLabel={weightLabel}
        onPress={() => onOpenWeight(todayWeight?.id)} />
    </Reveal>
  );

  const details = (
    <Reveal index={5} onceKey="today-details">
      <Card testID="today-training-sleep-detail">
        <View testID="today-training-detail">
          <SectionHeader title="最近训练与建议" tone="training" />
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
          <SectionHeader title="睡眠质量" tone="sleep" />
          {quality !== undefined && <View style={st.qualityRow}>
            <Text testID="today-sleep-quality" style={st.detailNote}>主观质量 {quality} / 5</Text>
            <View style={st.qbar} accessible accessibilityLabel={"主观质量 " + quality + " / 5"}>
              {[1, 2, 3, 4, 5].map((step) => <View key={step} style={[st.qstep, step <= quality && { backgroundColor: color.sleep }]} />)}
            </View>
          </View>}
          <Text testID="today-sleep-note" style={st.detailNote}>{sleepNote}</Text>
        </View>
      </Card>
    </Reveal>
  );

  const summaryCard = (
    <Reveal index={7} onceKey="today-summary">
      <Card>
        <View style={st.summaryHead}>
          <View testID="today-summary-title" style={st.flex}>
            <SectionHeader title={hasCurrentAiSummary ? "AI 综合总结" : "今日摘要"} />
          </View>
          <Text testID="today-summary-cap" style={[st.pill, hasCurrentAiSummary && st.aiBadge]}>
            {!hasSummaryRecords ? "等待今日记录" : hasCurrentAiSummary ? "含 AI 版本" : aiSummaries.length ? "AI 版本待更新" : "已更新"}
          </Text>
        </View>
        <Text testID="today-focus-message" style={st.summaryText}>{preview}</Text>
        <Pressable style={({ pressed }) => [st.link, pressed && base.pressed]} accessibilityRole="button" onPress={() => { animateLayout(); setShowLocal(!showLocal); }}>
          <Ionicons name={showLocal ? "chevron-up" : "document-text-outline"} size={14} color={color.inkSoft} />
          <Text style={st.linkText}>{showLocal ? "收起摘要" : "查看完整摘要"}</Text>
        </Pressable>
        {showLocal && <MarkdownText value={summaryMarkdown(data, date, { includeFocus: false })} />}
        <SummaryVersions summaries={aiSummaries} onDelete={onDeleteSummary} />
        <PressScale accessibilityRole="button" accessibilityLabel="请求 AI 综合分析" style={st.ai} onPress={onAi}>
          <Ionicons name="sparkles" size={16} color={color.onPrimary} />
          <Text style={st.aiText}>请求 AI 综合分析</Text>
        </PressScale>
        <Text style={st.aiNote}>首次或更换服务商前会询问，记录只在你同意后离开本机。</Text>
      </Card>
    </Reveal>
  );

  const timeline = (
    <Reveal index={6} onceKey="today-timeline">
      <Card testID="today-timeline">
        <SectionHeader title="24 小时节律" trailing={
          <PressScale accessibilityRole="button" accessibilityLabel="查看全部记录" onPress={onAllRecords} style={st.historyButton}>
            <Text style={st.historyText}>查看全部</Text>
            <Ionicons name="chevron-forward" size={14} color={color.primary} />
          </PressScale>
        } />
        <Text style={st.rhythmActivity}>活跃 {activeHours} 小时</Text>
        <RhythmMatrix marks={filteredMarks} now={now} compact selectedHour={selectedHour} onSelectHour={selectHour} />
        <View style={st.filters}>
          <SegmentedControl<Filter> value={filter} onChange={selectFilter} role="radio"
            options={(["all", "sleep", "meal", "training"] as const).map((value) => {
              const label = value === "all" ? "全部" : moduleTone[value].name;
              return { value, label, accessibilityLabel: "筛选 " + label };
            })} />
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
              <View style={[st.swatch, { backgroundColor: moduleTone[row.kind].hue }]} />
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
              <Text style={st.historyText}>还有 {filtered.length - visible.length} 条 · 查看全部 ›</Text>
          </Pressable>
        )}
      </Card>
    </Reveal>
  );

  return (
    <ScrollView contentContainerStyle={[contentStyle, st.column]} showsVerticalScrollIndicator={false}>
      <Reveal index={0} onceKey="today-greeting" style={st.head}>
        <View style={st.flex}>
          <View style={st.greetingRow}>
            <Text style={st.greeting}>{greeting(nowDate.getHours())}</Text>
            <Text style={st.daysPill}>已记 {days} 天</Text>
          </View>
          <Text style={st.headSub}>今天已记 <Text testID="today-count">{recordCount}</Text> 条记录</Text>
        </View>
        <PressScale accessibilityRole="button" accessibilityLabel="打开我的资料" onPress={onProfile} style={st.avatar} scaleTo={0.9}>
          <Ionicons name="person-outline" size={20} color={color.onPrimaryContainer} />
        </PressScale>
      </Reveal>
      {wideLayout ? (
        <>
          {demo}
          <View style={st.columns}>
            <View style={[st.column, st.leftColumn]}>
              {nutritionCard}
              {actions}
              {pending}
              {timeline}
            </View>
            <View style={[st.column, st.flex]}>
              {metrics}
              {details}
              {summaryCard}
            </View>
          </View>
        </>
      ) : (
        <>
          {nutritionCard}
          {actions}
          {demo}
          {pending}
          {metrics}
          {details}
          {timeline}
          {summaryCard}
        </>
      )}
    </ScrollView>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  column: { gap: space.lg },
  columns: { flexDirection: "row", alignItems: "flex-start", gap: space.xl },
  leftColumn: { flex: 1.2, minWidth: 0 },
  flex: { flex: 1, minWidth: 0 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  greetingRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
  greeting: { ...type.display },
  headSub: { ...type.bodySoft, marginTop: space.xs },
  small: { ...type.small, ...type.numeric },
  pill: { ...type.small, ...type.numeric, fontWeight: "700", backgroundColor: color.sunken, paddingVertical: space.xs, paddingHorizontal: space.sm, borderRadius: radius.pill, overflow: "hidden" },
  daysPill: { ...type.small, ...type.numeric, fontWeight: "700", color: color.onPrimaryContainer, backgroundColor: color.primaryContainer, paddingVertical: space.xs, paddingHorizontal: space.md, borderRadius: radius.pill, overflow: "hidden" },
  avatar: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.primaryContainer, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1, minWidth: 0, minHeight: 48, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs, padding: space.xs },
  primaryAction: { flex: 1.18, backgroundColor: color.primary },
  actionText: { ...type.label, flexShrink: 1 },
  demoBar: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, paddingHorizontal: space.md, backgroundColor: color.primaryContainer },
  demoBarText: { ...type.small, color: color.onPrimaryContainer, flex: 1, minWidth: 0 },
  demoBtn: { paddingHorizontal: space.md, minHeight: 40, justifyContent: "center", borderRadius: radius.pill, backgroundColor: color.surface },
  demoBtnText: { ...type.label, color: color.primary },
  demoCard: { flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: color.softSurface },
  demoCopy: { flex: 1, minWidth: 0 },
  demoTitle: { ...type.label },
  demoSub: { ...type.small, marginTop: space.xs },
  demoPrimary: { paddingHorizontal: space.md, minHeight: 40, borderRadius: radius.pill, backgroundColor: color.primary, alignItems: "center", justifyContent: "center" },
  demoPrimaryText: { ...type.label, color: color.onPrimary },
  historyButton: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.primaryContainer },
  historyText: { ...type.label, color: color.onPrimaryContainer },
  kcalRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space.sm, marginTop: space.sm },
  kcal: { ...type.hero, flexShrink: 1 },
  targetRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", marginTop: space.xs, gap: space.xs },
  targetChip: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs, paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: radius.pill },
  targetText: { ...type.small, ...type.numeric, fontWeight: "700" },
  status: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.xs, marginTop: space.sm },
  suggestedNotice: { flexDirection: "row", alignItems: "center", gap: space.xs, marginTop: space.sm, paddingHorizontal: space.sm, minHeight: 44, borderRadius: radius.inner },
  macros: { flexDirection: "row", gap: space.sm, marginTop: space.md },
  macro: { flex: 1, minWidth: 0, alignItems: "center", backgroundColor: color.sunken, padding: space.sm, gap: 2, borderRadius: radius.inner },
  macroLabel: { ...type.small, fontWeight: "700" },
  macroValueRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "center", columnGap: 2, maxWidth: "100%" },
  macroValue: { ...type.heading, ...type.numeric, flexShrink: 1 },
  proteinReference: { ...type.small, textAlign: "center" },
  macroEmpty: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.md, padding: space.md, borderRadius: radius.inner, backgroundColor: color.sunken },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  metricSlot: { flexGrow: 1, flexBasis: "30%", minWidth: 88 },
  metricButton: { flex: 1, minHeight: 112, paddingVertical: space.md, paddingHorizontal: space.sm, gap: space.xs },
  metricLabelRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  metricLabel: { ...type.label, flexShrink: 1 },
  metricArrow: { marginLeft: "auto", flexShrink: 0 },
  metricValue: { ...type.title, ...type.numeric, marginTop: space.xs },
  weightValue: { ...type.heading, ...type.numeric, marginTop: space.xs },
  metricNote: { ...type.small, ...type.numeric, marginTop: "auto" },
  pendingMeal: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, minHeight: 54 },
  pendingCopy: { flex: 1, minWidth: 0 },
  pendingName: { ...type.label },
  pendingNote: { ...type.small, marginTop: 2 },
  pendingAction: { ...type.small, fontWeight: "700", color: color.mealText, flexShrink: 0 },
  pendingMore: { minHeight: 44, justifyContent: "center", alignItems: "flex-end" },
  bgMealRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, minHeight: 52 },
  bgDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  bgActionBtn: { paddingHorizontal: space.md, minHeight: 44, borderRadius: radius.pill, backgroundColor: color.sunken, justifyContent: "center" },
  bgActionText: { ...type.label, color: color.inkSoft },
  trainingDetail: { paddingTop: space.xs, minHeight: 44 },
  detailTitleRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  detailTitle: { ...type.label, flex: 1, minWidth: 0 },
  detailNote: { ...type.bodySoft, marginTop: space.xs },
  detailDivider: { height: 1, backgroundColor: color.line, marginVertical: space.md },
  qualityRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
  qbar: { flexDirection: "row", gap: 3, width: 85, marginTop: space.xs },
  qstep: { flex: 1, height: 5, borderRadius: 3, backgroundColor: color.sunken },
  summaryHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  aiBadge: { backgroundColor: color.successTint, color: color.success },
  summaryText: { ...type.bodySoft, marginTop: space.sm },
  link: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44 },
  linkText: { ...type.label, color: color.primary },
  ai: { minHeight: 48, borderRadius: radius.pill, backgroundColor: color.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, marginTop: space.xs },
  aiText: { ...type.label, color: color.onPrimary },
  aiNote: { ...type.small, textAlign: "center", marginTop: space.sm },
  rhythmActivity: { ...type.small, marginTop: space.xs },
  filters: { marginTop: space.md },
  swatch: { width: 8, height: 8, borderRadius: 3 },
  divider: { height: 1, backgroundColor: color.line, marginTop: space.md },
  selbar: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", marginTop: space.md, padding: space.sm, borderRadius: radius.input, backgroundColor: color.sunken },
  selText: { ...type.small },
  selStrong: { color: color.ink, fontWeight: "700", ...type.numeric },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, minHeight: 44 },
  rowLine: { borderTopWidth: 1, borderTopColor: color.line },
  rowHit: { backgroundColor: color.highlight, marginHorizontal: -space.sm, paddingHorizontal: space.sm, borderRadius: radius.input, borderTopColor: "transparent" },
  rowDim: { opacity: 0.3 },
  rowTime: { ...type.small, ...type.numeric, width: 38 },
  rowTitle: { ...type.label, flex: 1, minWidth: 0 },
  rowMeta: { ...type.small, ...type.numeric, flexShrink: 0, maxWidth: "40%" },
  rowArrow: { flexShrink: 0, marginLeft: -space.xs },
  empty: { ...type.bodySoft, paddingVertical: space.md },
  more: { alignItems: "center", paddingTop: space.sm, borderTopWidth: 1, borderTopColor: color.line },
});
