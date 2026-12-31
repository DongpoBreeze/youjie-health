import React, { useEffect, useMemo, useState } from "react";
import { Animated, AppState, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { AppData } from "../types";
import { localDate } from "../domain";
import { calculateProfileHealth, calculateProteinReference } from "../profile-health";
import { Card, SectionHeader, SegmentedControl } from "./components";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { formatWeight, formatWeightDelta, formatWeightNumber, weightUnitLabel, type WeightDisplayUnit } from "../weight-unit";
import { usePreferences } from "./preferences-provider";
import { PressScale, Reveal, useTween } from "./motion";
import { TrendsCoverage } from "./trends-coverage";
import {
  buildMeasuredVsEstimatedWeightChange, buildMealTrend, buildSleepTrend, buildTrainingTrends, buildWeightTrend, earliestTrendRecordDate, rollingWeightAverageLabel,
  trendClockLabel, trendClockMinutes, trendRecordDate, type ActionTrend, type MeasuredVsEstimatedWeightChange, type TrendDay, type TrendDot,
} from "./trends-data";

const sleepTitle = "估算睡眠（每日平均）";
const formatNumber = (value: number, digits = 1) => value.toFixed(digits);
const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)}`;
const knownCount = (points: readonly TrendDay[]) => points.filter((point) => point.value !== null).length;
const knownTotal = (points: readonly TrendDay[]) => knownCount(points) ? points.reduce((sum, point) => sum + (point.value ?? 0), 0) : null;
const rangeOptions = [{ value: 7, label: "近 7 日" }, { value: 30, label: "近 30 日" }] as const;

function WeightTrendSection({ weight, health, today, dates, comparison, onOpenWeight }: {
  weight: ReturnType<typeof buildWeightTrend>;
  health: ReturnType<typeof calculateProfileHealth>;
  today: string;
  dates: readonly string[];
  comparison: MeasuredVsEstimatedWeightChange | null;
  onOpenWeight: (id?: string) => void;
}) {
  const { color, moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const { weightUnit } = usePreferences();
  const weightTone = moduleTone.weight;
  const hasRollingWeightMean = weight.rolling7Days >= 2;
  const weeklyWeightDelta = hasRollingWeightMean && weight.previousRolling7Days >= 2 ? weight.rolling7Delta : null;
  const weightMean = hasRollingWeightMean ? weight.rolling7Mean : weight.inRangeDays >= 2 ? weight.mean : null;
  return <Reveal index={3} onceKey="trends-weight">
    <View testID="trends-weight" style={st.stack}>
      <Card style={st.card}>
        <SectionHeader title="体重趋势" tone="weight" trailing={
          <PressScale testID="trends-add-weight" accessibilityRole="button" accessibilityLabel="记体重" onPress={() => onOpenWeight()} style={st.addButton}>
            <Text style={st.addText}>+ 记体重</Text>
          </PressScale>
        } info={{ label: "口径说明", testID: "trends-weight-method", content: <Text style={st.method}>
          每点为一次实际测量。周均值以最近测量日期为截止，每天取最后一次测量。每周至少有 2 天样本才显示周均变化。区间均值按区间内测量次数计算。
        </Text> }} />
        {weightMean !== null && <View>
          <Text style={st.small}>{hasRollingWeightMean ? rollingWeightAverageLabel(weight.rolling7AnchorDate, today) : "区间均值"}</Text>
          <Text testID="trends-weight-average" style={[st.reading, { color: weightTone.text }]}>
            {formatWeightNumber(weightMean, weightUnit, 1)}<Text style={st.readingUnit}> {weightUnitLabel(weightUnit)}</Text>
          </Text>
          {weeklyWeightDelta !== null && <Text style={st.small}>较前 7 日均值变化 <Text testID="trends-weight-delta">{formatWeightDelta(weeklyWeightDelta, weightUnit)}</Text></Text>}
        </View>}
        <View>
          <Text style={st.small}>{weight.latest ? "最近一次测量 · 单点参考" : "还没有体重记录"}</Text>
          <Text testID="trends-weight-latest" style={[weightMean === null ? st.reading : st.small, { color: weightTone.text }]}>
            {weight.latest ? formatWeight(weight.latest.weightKg, weightUnit, 1) : "—"}
          </Text>
          {weight.latest && <Text style={st.small}>{weightTimestamp(weight.latest)}</Text>}
        </View>
        {weight.latest && <View style={st.samples}>
          {weeklyWeightDelta === null && <Text style={st.small}>区间 {weight.inRangeDays} 天有测量</Text>}
          <Text style={st.small}>近 7 日 {weight.rolling7Days} 天 · 前 7 日 {weight.previousRolling7Days} 天</Text>
        </View>}
        {comparison && <View testID="trends-weight-measured-vs-estimated" style={st.comparison}>
          <Text style={st.comparisonTitle}>实测与能量差推算</Text>
          <Text style={st.small}>近 7 日体重均值较前 7 日 {formatWeightDelta(comparison.measuredChangeKg, weightUnit)}</Text>
          <Text style={st.small}>按 {comparison.completeMealDays} 个完整饮食日均外推 7 日，理论变化 {formatWeightDelta(comparison.estimatedChangeKg, weightUnit)}</Text>
          <Text style={st.method}>维持消耗按资料粗估为 {Math.round(comparison.maintenanceKcalPerDay)} kcal/日。该估算不会修改热量目标，也不替代实测。</Text>
          {comparison.ageBasis === "assumed-adult" && <Text style={st.method}>年龄未填，按一般成人粗估</Text>}
        </View>}
        <DotChart testID="trends-weight-chart" dates={dates} points={weight.points} title="体重测量" hue={weightTone.hue} weightUnit={weightUnit} />
      </Card>
      <View testID="trends-weight-goal" style={st.goalContext}>
        <Text style={st.small}>{health.age.label}</Text>
        {health.age.adultApplicable && health.weight.targetKg !== null
          ? <><Text style={st.goalTitle}>阶段建议 {formatWeight(health.weight.targetKg, weightUnit, 1)}{health.weight.targetStatus ? ` · ${health.weight.targetStatus}` : ""}</Text>
            <Text style={st.caption}>基于已保存资料与健康目标。{health.weight.detail}</Text></>
          : <Text style={st.caption}>{health.age.adultApplicable ? health.weight.detail : health.age.reason}</Text>}
      </View>
      {weight.recent.length > 0 && <View testID="trends-weight-recent" style={st.subsection}>
        <Text style={st.subTitle}>最近 3 次测量</Text>
        {weight.recent.map((record) => <PressScale key={record.id} testID={`trends-weight-record-${record.id}`} accessibilityRole="button"
          accessibilityLabel={`编辑体重 ${weightTimestamp(record)} ${formatWeight(record.weightKg, weightUnit, 1)}`} onPress={() => onOpenWeight(record.id)} style={st.weightRow}>
          <View style={st.weightRowMain}><Text style={st.weightRowDate}>{weightTimestamp(record)}</Text>{record.note ? <Text style={st.caption} numberOfLines={1}>{record.note}</Text> : null}</View>
          <Text style={[st.weightRowValue, { color: weightTone.text }]}>{formatWeightNumber(record.weightKg, weightUnit, 1)} <Text style={st.small}>{weightUnitLabel(weightUnit)}</Text></Text><Text style={st.chevron}>›</Text>
        </PressScale>)}
      </View>}
    </View>
  </Reveal>;
}

export function Trends({ data, contentStyle, onOpenWeight, days: controlledDays, onDaysChange, scrollRef }: {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  onOpenWeight: (id?: string) => void;
  days?: 7 | 30;
  onDaysChange?: (days: 7 | 30) => void;
  scrollRef?: React.RefObject<ScrollView | null>;
}) {
  const { color, moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const { weightUnit } = usePreferences();
  const [localDays, setLocalDays] = useState<7 | 30>(7);
  const days = controlledDays ?? localDays;
  const changeDays = (next: 7 | 30) => {
    if (controlledDays === undefined) setLocalDays(next);
    onDaysChange?.(next);
  };
  const [today, setToday] = useState(() => localDate());
  const [foodMetric, setFoodMetric] = useState<"calories" | "protein">("calories");
  const [strengthMetric, setStrengthMetric] = useState<"volume" | "count">("volume");
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionMetric, setActionMetric] = useState<"max" | "volume">("max");
  useEffect(() => {
    const refresh = () => setToday(localDate());
    const timer = setInterval(refresh, 60000);
    const subscription = AppState.addEventListener("change", (state) => { if (state === "active") refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  const dates = useMemo(() => Array.from({ length: days }, (_, index) => {
    const date = new Date(`${today}T12:00:00`);
    date.setDate(date.getDate() - (days - 1 - index));
    return localDate(date);
  }), [days, today]);
  const target = typeof data.profile.calorieTarget === "number" && Number.isFinite(data.profile.calorieTarget) && data.profile.calorieTarget > 0
    ? data.profile.calorieTarget : null;
  const calorieSeries = useMemo(() => buildMealTrend(data.meals, dates, "calories", target, { excludeDate: today }), [data.meals, dates, target, today]);
  const food = useMemo(() => foodMetric === "calories" ? calorieSeries : buildMealTrend(data.meals, dates, "protein", null, { excludeDate: today }),
    [foodMetric, calorieSeries, data.meals, dates, today]);
  const training = useMemo(() => buildTrainingTrends(data.trainings, dates), [data.trainings, dates]);
  const sleep = useMemo(() => buildSleepTrend(data.sleeps, dates), [data.sleeps, dates]);
  const weight = useMemo(() => buildWeightTrend(data.weights ?? [], dates), [data.weights, dates]);
  const weightComparison = useMemo(() => buildMeasuredVsEstimatedWeightChange({ profile: data.profile, meals: data.meals,
    weights: data.weights ?? [], today }), [data.profile, data.meals, data.weights, today]);
  const earliestRecordDate = useMemo(() => earliestTrendRecordDate({ meals: data.meals, trainings: data.trainings, sleeps: data.sleeps, weights: data.weights }),
    [data.meals, data.trainings, data.sleeps, data.weights]);
  const health = useMemo(() => calculateProfileHealth(data.profile), [data.profile]);
  const proteinReference = foodMetric === "protein" ? calculateProteinReference(data.profile) : null;
  const activeAction = training.actions.find((action) => action.id === actionId) ?? training.actions[0];
  const strength = strengthMetric === "volume" ? training.strengthVolume : training.trainingCount;
  const strengthTotal = knownTotal(strength);
  const cardioTotal = knownTotal(training.cardioMinutes);
  const foodName = foodMetric === "calories" ? "热量" : "蛋白质";
  const foodUnit = foodMetric === "calories" ? "kcal" : "g";
  const sleepInRange = sleep.valid.length;
  const strengthUnit = strengthMetric === "volume" ? "kg · 次" : "次";
  return (
    <ScrollView ref={scrollRef} testID="trends-screen" contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0} onceKey="trends-0" style={st.pageHeader}>
        <View style={st.titleRow}>
          <Text accessibilityRole="header" style={st.title}>趋势</Text>
          <Text style={st.rangeCaption}>{dates[0]} — {dates.at(-1)}</Text>
        </View>
        <View style={st.rangeControl}>
          <SegmentedControl value={days} options={rangeOptions} onChange={changeDays} testID="trends-range" />
        </View>
      </Reveal>
      <Reveal index={1} onceKey="trends-coverage">
        <TrendsCoverage dates={dates} today={today} meals={calorieSeries.points} calorieMeanDays={calorieSeries.meanDays} earliestRecordDate={earliestRecordDate}
          training={training.trainingCount} sleeps={sleep.valid} weights={weight.points} hasWeightRecords={Boolean(data.weights?.length)} />
      </Reveal>

      <Reveal index={2} onceKey="trends-food">
        <Card testID="trends-food" style={st.card}>
          <SectionHeader title="饮食摄入" tone="meal" info={{ label: "口径说明", testID: "trends-food-method", content: <>
            <Text style={st.method}>数值取每日已知营养区间的中点。日均优先汇总已完结日期，仅今日有值时计入今日。有缺项的日期显示已知小计。虚线槽表示该项未知，空白表示未记录。</Text>
            {foodMetric === "calories" && <Text style={st.method}>{target === null
              ? "设置每日热量目标后显示目标线。"
              : "横虚线为当前每日目标。区间下界高于目标 5% 以上才计入超出天数，含未核对常规份量的日期暂缓判定。"}</Text>}
            {proteinReference && <Text testID="trends-protein-reference-note" style={st.method}>{proteinReference.note}</Text>}
          </> }} />
          <SegmentedControl testID="trends-food-metric" value={foodMetric} onChange={setFoodMetric}
            options={[{ value: "calories", label: "热量" }, { value: "protein", label: "蛋白质" }]} />
          <View>
            <Text style={st.small}>{food.excludesToday ? "已完结日均（不含今日）" : `日均${foodName}`}</Text>
            <Text testID="trends-food-mean" style={st.reading}>{food.mean === null ? "—" : formatNumber(food.mean, foodMetric === "calories" ? 0 : 1)}
              {food.mean !== null && <Text style={st.readingUnit}> {foodUnit}</Text>}
            </Text>
            {proteinReference && <Text style={st.small}>参考 {proteinReference.minG}–{proteinReference.maxG} g/日</Text>}
            <View style={st.samples}>
              <Text testID="trends-food-samples" style={st.small}>有值 {food.validDays}/{days} 天{food.excludesToday ? ` · 日均按 ${food.meanDays} 天计算` : ""}{food.partialDays > 0 ? ` · ${food.partialDays} 天为已知小计` : ""}</Text>
              {foodMetric === "calories" && target !== null && <Text style={[st.small, food.overTargetDays > 0 && { color: color.overTarget }]}>
                超出目标 <Text testID="trends-food-over-target-count">{food.overTargetDays} 天</Text>
              </Text>}
            </View>
          </View>
          <BarChart key={foodMetric} testID="trends-food-chart" points={food.points} title={`饮食${foodName}`} unit={foodUnit} hue={color.mealGraphic}
            digits={foodMetric === "calories" ? 0 : 1} target={foodMetric === "calories" ? target : null}
            unknownLabel={(point) => `已记录 ${point.count} 餐，${foodName}未知${point.knownAny ? "，已有其他营养数值" : ""}`} />
        </Card>
      </Reveal>

      <WeightTrendSection weight={weight} health={health} today={today} dates={dates}
        comparison={weightComparison} onOpenWeight={onOpenWeight} />

      <Reveal index={4} onceKey="trends-4">
        <View testID="trends-training" style={st.stack}>
          <Card style={st.card}>
            <SectionHeader title="训练负荷" tone="training" info={{ label: "口径说明", testID: "trends-strength-method", content: <Text style={st.method}>
              {strengthMetric === "volume"
                ? "合计总重口径的 kg 工作组（重量 × 次数），排除热身组。每只、lb、自重和口径未填的记录可在动作趋势回看。"
                : "每条保存的训练计 1 次，包含力量与有氧。同一天多条相加，空白日期无记录。"}
            </Text> }} />
            <SegmentedControl testID="trends-strength-metric" value={strengthMetric} onChange={setStrengthMetric}
              options={[{ value: "volume", label: "力量容量" }, { value: "count", label: "训练次数" }]} />
            <View>
              <Text style={st.small}>{strengthMetric === "volume" ? "已知总容量 · 总重 kg" : "全部训练 · 区间合计"}</Text>
              <Text testID="trends-strength-total" style={st.reading}>{strengthTotal === null ? "—" : formatNumber(strengthTotal, 0)}
                {strengthTotal !== null && <Text style={st.readingUnit}> {strengthUnit}</Text>}
              </Text>
              <Text style={st.small}>有值 {knownCount(strength)}/{days} 天 · {strengthMetric === "volume" ? `${training.strengthSessions} 次力量记录` : `${training.strengthSessions + training.cardioSessions} 次训练记录（含有氧）`}</Text>
              {strengthMetric === "volume" && training.excludedVolumeSets > 0 && <Text testID="trends-strength-excluded" style={st.small}>{training.excludedVolumeSets} 个工作组未计入总重 kg 容量</Text>}
            </View>
            <BarChart key={strengthMetric} testID="trends-strength-chart" points={strength} title={strengthMetric === "volume" ? "力量容量（总重 kg）" : "训练次数"}
              unit={strengthUnit} hue={moduleTone.training.hue} digits={0}
              unknownLabel={() => "已有力量记录，无可汇总的总重 kg 工作组"} />
          </Card>
          {data.trainings.some((record) => record.mode === "cardio") && <Card style={st.card}>
            <SectionHeader title="有氧时长" tone="training" info={{ label: "口径说明", testID: "trends-cardio-method", content: <Text style={st.method}>
              按日合计已填写的有氧时长。虚线槽表示时长未知，空白表示无有氧记录。
            </Text> }} />
            {training.cardioSessions === 0 ? <Text style={st.small}>这个区间暂无有氧记录。</Text> : <>
            <Text testID="trends-cardio-total" style={st.reading}>{cardioTotal === null ? "—" : formatNumber(cardioTotal, 0)}
              {cardioTotal !== null && <Text style={st.readingUnit}> 分钟</Text>}
            </Text>
            <Text style={st.small}>有值 {knownCount(training.cardioMinutes)}/{days} 天 · {training.cardioSessions} 次有氧记录</Text>
            <BarChart testID="trends-cardio-chart" points={training.cardioMinutes} title="有氧时长" unit="分钟" hue={moduleTone.training.hue} digits={0}
              unknownLabel={() => "已有有氧记录，时长未知"} compact />
            </>}
          </Card>}
          {activeAction && <Card testID="trends-action" style={st.card}>
            <SectionHeader title="动作趋势" tone="training" info={{ label: "口径说明", testID: "trends-action-method", content: <Text style={st.method}>
              {actionMetric === "max" ? "每次训练取工作组最大值" : "每次训练合计工作组"}，排除热身组。区间内至少有两次训练后对比首末变化。按相同单位与重量口径比较{activeAction.basis === "per-hand" ? "，每只重量单独计算" : ""}。
            </Text> }} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="trends-action-selector" contentContainerStyle={st.actionOptions}>
              {training.actions.map((action, index) => <PressScale key={action.id} testID={`trends-action-option-${index}`} accessibilityRole="button"
                accessibilityLabel={`${action.name}，${action.unit}，${action.basisLabel}`} accessibilityState={{ selected: action.id === activeAction.id }}
                onPress={() => setActionId(action.id)} style={[st.actionOption, action.id === activeAction.id && st.actionOptionOn]}>
                <Text style={[st.actionText, action.id === activeAction.id && st.actionTextOn]}>{action.name}</Text>
                <Text style={[st.actionMeta, action.id === activeAction.id && st.actionTextOn]}>{action.unit} · {action.basisLabel}</Text>
              </PressScale>)}
            </ScrollView>
            <SegmentedControl testID="trends-action-metric" value={actionMetric} onChange={setActionMetric} options={activeAction.basis === "bodyweight"
              ? [{ value: "max", label: "单组最多次数" }, { value: "volume", label: "单次总次数" }]
              : [{ value: "max", label: "单次最大重量" }, { value: "volume", label: "单次容量" }]} />
            <ActionChart action={activeAction} metric={actionMetric} />
          </Card>}
        </View>
      </Reveal>

      <Reveal index={5} onceKey="trends-5">
        {sleepInRange < 3 ? <Card testID="trends-sleep-minimum" style={st.card}>
          <SectionHeader title={sleepTitle} tone="sleep" info={{ label: "口径说明", testID: "trends-sleep-method", content: <Text style={st.method}>
            按记录的入睡、起床时间与已填清醒时长估算。同一天多条记录先取平均。
          </Text> }} />
          <Text style={st.small}>睡眠基础趋势至少需要 3 条有效记录；当前区间已有 {sleepInRange} 条。</Text>
        </Card> : <View testID="trends-sleep" style={st.stack}>
          <Card style={st.card}>
            <SectionHeader title={sleepTitle} tone="sleep" info={{ label: "口径说明", testID: "trends-sleep-method", content: <Text style={st.method}>
              按记录的入睡、起床时间与已填清醒时长估算。同一天多条记录先取平均。
            </Text> }} />
            <Text testID="trends-sleep-mean" style={st.reading}>{formatNumber(sleep.mean!)}<Text style={st.readingUnit}> 小时</Text></Text>
            <Text style={st.small}>有值 {knownCount(sleep.hours)}/{days} 天 · {sleepInRange} 条样本</Text>
            <BarChart testID="trends-sleep-chart" points={sleep.hours} title={sleepTitle} unit="小时" hue={moduleTone.sleep.hue} />
          </Card>
          <Card style={st.card}>
            <SectionHeader title="入睡时间分布" tone="sleep" info={{ label: "口径说明", testID: "trends-bedtime-method", content: <Text style={st.method}>
              每点对应一条记录，归属起床日期。时间均值按 24 小时时钟计算；波动为入睡时刻的标准差。午夜前后连续排列。
            </Text> }} />
            <View testID="trends-sleep-regularity" style={st.stack}>
              <View>
                <Text style={st.small}>入睡时间波动</Text>
                <Text testID="trends-sleep-variability" style={st.reading}>{sleep.regularity.bedtimeVariabilityMinutes === null ? "—"
                  : <>±{Math.round(sleep.regularity.bedtimeVariabilityMinutes)}<Text style={st.readingUnit}> 分钟</Text></>}</Text>
              </View>
              <View style={st.samples}>
                <Text style={st.small}>平均入睡 <Text testID="trends-sleep-bedtime">{sleep.regularity.averageBedtime ?? "—"}</Text></Text>
                <Text style={st.small}>平均起床 <Text testID="trends-sleep-wake">{sleep.regularity.averageWakeTime ?? "—"}</Text></Text>
                <Text style={st.small}>{sleep.regularity.sampleCount} 条有效样本</Text>
              </View>
            </View>
            <DotChart testID="trends-bedtime-chart" dates={dates} points={sleep.bedtimes} title="入睡时间" hue={moduleTone.sleep.hue} clock />
          </Card>
        </View>}
      </Reveal>
    </ScrollView>
  );
}

function weightTimestamp(record: NonNullable<AppData["weights"]>[number]) {
  const minute = trendClockMinutes(record.occurredAt, record.timezone);
  return `${trendRecordDate(record)}${minute === null ? "" : ` ${trendClockLabel(minute)}`}`;
}

function Bar({ ratio, hue, delay }: { ratio: number; hue: string; delay: number }) {
  const st = useThemedStyles(createStyles);
  const grow = useTween(ratio, { delay });
  return <Animated.View style={[st.barFill, { backgroundColor: hue, height: grow.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]} />;
}

function BarChart({ points, title, unit, hue, testID, digits = 1, target = null, unknownLabel, compact = false }: {
  points: TrendDay[]; title: string; unit: string; hue: string; testID: string; digits?: number; target?: number | null;
  unknownLabel?: (point: TrendDay) => string; compact?: boolean;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const selectedPoint = points.find((point) => point.date === selectedDate);
  useEffect(() => {
    if (!selectedPoint) setSelectedDate(null);
  }, [selectedPoint]);
  const max = Math.max(...points.map((point) => point.value ?? 0), target ?? 0, 1) * 1.12;
  const height = compact ? 72 : 104;
  const dense = points.length > 14;
  const statusLabel = (point: TrendDay) => point.calorieTargetState === "over" ? "，超出目标"
    : point.calorieTargetLabel ? `，${point.calorieTargetLabel}` : "";
  const dayLabel = (point: TrendDay, precision: "axis" | "detail") => {
    if (point.value === null) return point.state === "unknown" ? unknownLabel?.(point) ?? "有记录，数值未知" : "未记录";
    const value = precision === "detail" ? point.value.toLocaleString("zh-CN", { maximumFractionDigits: 3, useGrouping: false })
      : formatNumber(point.value, digits);
    return `${value} ${unit}${point.partial ? "，已知小计，数据不完整" : ""}${statusLabel(point)}`;
  };
  return <View testID={testID} style={st.chart}>
    {target !== null && <Text style={st.targetCaption}>目标 {formatNumber(target, 0)} {unit} / 日</Text>}
    <View accessibilityLiveRegion="polite" aria-live="polite">
      {selectedPoint && <View testID={`${testID}-readout`} style={st.dayReadout}>
        <Text style={st.dayReadoutDate}>{selectedPoint.date}</Text>
        <Text style={st.dayReadoutValue}>{dayLabel(selectedPoint, "detail")}</Text>
      </View>}
    </View>
    <View style={[st.bars, { height: height + (dense ? 0 : 18) + 22 }]}>
      {[0.5, 1].map((guide) => <View key={guide} pointerEvents="none" style={[st.plotGuide, { bottom: 22 + height * guide }]} />)}
      {target !== null && <View testID={`${testID}-target-line`} pointerEvents="none" style={[st.targetLine, { bottom: 22 + height * target / max }]} />}
      {points.map((point, index) => {
        const selected = point.date === selectedDate;
        return <Pressable key={point.date} testID={`${testID}-day-${point.date}`} style={[st.barColumn, selected && st.barSelected]}
          accessibilityRole="button" accessibilityLabel={`${point.date} ${title}：${dayLabel(point, "axis")}`}
          accessibilityState={{ selected }} aria-pressed={selected}
          onPress={() => setSelectedDate((date) => date === point.date ? null : point.date)}>
          {!dense && <Text style={st.barValue}>{point.value === null ? "" : formatNumber(point.value, digits)}</Text>}
          <View style={[st.barSlot, { height }]}>
            {point.state === "unknown" ? <View testID={`${testID}-unknown-${point.date}`} style={[st.barUnknown, { borderColor: hue }]} />
              : point.value !== null && <Bar ratio={point.value / max} hue={point.calorieTargetState === "over" ? color.overTargetGraphic : hue} delay={index * (dense ? 8 : 25)} />}
          </View>
          <ChartDate date={point.date} index={index} count={points.length} />
        </Pressable>;
      })}
    </View>
  </View>;
}

function ActionChart({ action, metric }: { action: ActionTrend; metric: "max" | "volume" }) {
  const { moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const values = action.points.map((point) => point[metric]);
  const max = Math.max(...values, 1) * 1.12;
  const unit = action.basis === "bodyweight" ? "次" : `${action.unit}${metric === "volume" ? " · 次" : ""}（${action.basisLabel}）`;
  const difference = values.length >= 2 ? values.at(-1)! - values[0] : null;
  return <View testID="trends-action-chart">
    <Text style={st.small}>区间变化</Text>
    <Text testID="trends-action-delta" style={st.reading}>{difference === null ? "—" : signed(difference)}
      {difference !== null && <Text style={st.readingUnit}> {unit}</Text>}
    </Text>
    <Text style={st.small}>{action.points.length} 次训练</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.sessionPlot}>
      {action.points.map((point, index) => <View key={point.id} testID={`trends-action-session-${point.id}`} style={st.sessionColumn} accessible
        accessibilityLabel={`${point.date} ${action.name} ${metric === "max" ? action.basis === "bodyweight" ? "单组最多次数" : "单次最大重量" : action.basis === "bodyweight" ? "单次总次数" : "单次容量"}：${formatNumber(point[metric])} ${unit}`}>
        <Text style={st.barValue}>{formatNumber(point[metric], Number.isInteger(point[metric]) ? 0 : 1)}</Text>
        <View style={st.sessionSlot}><Bar ratio={point[metric] / max} hue={moduleTone.training.hue} delay={index * 25} /></View>
        <Text style={[st.axisLabel, st.chartDate]}>{point.date.slice(5)}</Text>
      </View>)}
    </ScrollView>
  </View>;
}

/** Real samples only: multiple records retain their dots and missing dates retain their columns. */
function DotChart({ dates, points, title, hue, clock = false, testID, weightUnit }: {
  dates: readonly string[]; points: TrendDot[]; title: string; hue: string; clock?: boolean; testID: string; weightUnit?: WeightDisplayUnit;
}) {
  const st = useThemedStyles(createStyles);
  const values = points.map((point) => point.value);
  const lowValue = values.length ? Math.min(...values) : 0;
  const highValue = values.length ? Math.max(...values) : 0;
  const pad = clock ? 60 : Math.max(0.5, (highValue - lowValue) * 0.15);
  const low = clock ? Math.floor((lowValue - pad) / 60) * 60 : lowValue - pad;
  const high = clock ? Math.ceil((highValue + pad) / 60) * 60 : highValue + pad;
  const ticks = [high, (low + high) / 2, low];
  const tickLabel = (value: number) => clock ? trendClockLabel(value)
    : weightUnit ? formatWeightNumber(value, weightUnit, 1) : value.toFixed(1);
  return <View testID={testID} style={st.dotChart}>
    <View style={st.plotRow}>
      <View style={st.yAxis}>{points.length ? ticks.map((value, index) => <Text key={index} style={st.axisLabel}>{tickLabel(value)}</Text>) : <Text style={st.axisLabel}>—</Text>}</View>
      <View style={st.dotPlot}>
        {points.length > 0 && ticks.map((_, index) => <View key={index} pointerEvents="none" style={[st.plotGuide, { top: `${index * 50}%` }]} />)}
        <View style={st.dotColumns}>{dates.map((date) => {
          const day = points.filter((point) => point.date === date);
          return <View key={date} testID={`${testID}-day-${date}`} style={st.dotColumn} accessibilityLabel={!day.length ? `${date} ${title}：未记录` : undefined}>
            {day.map((point, index) => <View key={point.id} testID={`${testID}-point-${point.id}`} accessible accessibilityLabel={`${date} ${title}：${weightUnit ? formatWeight(point.value, weightUnit, 1) : point.label}`}
              style={[st.plotDot, { backgroundColor: hue, bottom: `${(point.value - low) / (high - low) * 100}%`,
                left: `${day.length === 1 ? 50 : 20 + (index + 0.5) / day.length * 60}%` }]} />)}
          </View>;
        })}</View>
        {!points.length && <Text style={st.noSamples}>区间内暂无实际测量</Text>}
      </View>
    </View>
    <View style={st.plotDates}><View style={st.axisSpacer} />{dates.map((date, index) => <View key={date} style={st.plotDateCell}>
      <ChartDate date={date} index={index} count={dates.length} />
    </View>)}</View>
  </View>;
}

function ChartDate({ date, index, count }: { date: string; index: number; count: number }) {
  const st = useThemedStyles(createStyles);
  const dense = count > 14;
  const last = index === count - 1;
  const label = !dense || index % 5 === 0 || last ? date.slice(dense ? 8 : 5) : "";
  return <Text pointerEvents="none" style={[st.axisLabel, st.chartDate,
    dense && st.denseChartDate, dense && index === 0 && st.firstChartDate, dense && last && st.lastChartDate,
  ]}>{label}</Text>;
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  screen: { gap: space.lg },
  stack: { gap: space.lg },
  pageHeader: { gap: space.sm },
  titleRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: space.md },
  title: { ...type.display },
  rangeControl: { alignSelf: "flex-start", width: 240, maxWidth: "100%" },
  rangeCaption: { ...type.small, ...type.numeric, color: color.inkFaint },
  card: { gap: space.md },
  reading: { ...type.reading },
  readingUnit: { ...type.small },
  small: { ...type.small, ...type.numeric },
  caption: { ...type.small, marginTop: space.xs },
  method: { ...type.bodySoft, marginBottom: space.xs },
  samples: { flexDirection: "row", flexWrap: "wrap", columnGap: space.md, rowGap: space.xs },
  chart: { gap: space.xs },
  targetCaption: { ...type.small, ...type.numeric },
  dayReadout: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, padding: space.sm, borderRadius: radius.input, backgroundColor: color.primaryContainer },
  dayReadoutDate: { ...type.small, ...type.numeric, color: color.onPrimaryContainer },
  dayReadoutValue: { ...type.small, ...type.numeric, fontWeight: "700", color: color.onPrimaryContainer, flexShrink: 1 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 2, position: "relative" },
  targetLine: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, borderStyle: "dashed", borderColor: color.inkFaint, zIndex: 2 },
  barColumn: { flex: 1, alignItems: "center", minWidth: 0, borderRadius: space.sm },
  barSelected: { backgroundColor: color.primaryContainer },
  barValue: { ...type.small, ...type.mono, color: color.ink, minHeight: 18, maxWidth: "100%", textAlign: "center" },
  barSlot: { width: "66%", maxWidth: 24, justifyContent: "flex-end", borderBottomWidth: 1, borderBottomColor: color.line },
  barUnknown: { width: "100%", height: "45%", borderWidth: 1, borderStyle: "dashed", borderRadius: 4 },
  barFill: { width: "100%", borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  chartDate: { height: 22, paddingTop: 6, textAlign: "center" },
  denseChartDate: { width: 24 },
  firstChartDate: { alignSelf: "flex-start", textAlign: "left" },
  lastChartDate: { alignSelf: "flex-end", textAlign: "right" },
  subsection: { borderTopWidth: 1, borderTopColor: color.line, marginTop: 18, paddingTop: 16 },
  subTitle: { ...type.heading },
  actionOptions: { gap: space.sm },
  actionOption: { borderRadius: radius.pill, backgroundColor: color.sunken, paddingVertical: space.sm, paddingHorizontal: space.lg, minHeight: 52, justifyContent: "center" },
  actionOptionOn: { backgroundColor: color.primaryContainer },
  actionText: { ...type.label },
  actionTextOn: { color: color.onPrimaryContainer },
  actionMeta: { ...type.small },
  sessionPlot: { minWidth: "100%", gap: 8, paddingTop: 12 },
  sessionColumn: { flex: 1, minWidth: 42, alignItems: "center" },
  sessionSlot: { width: 22, height: 78, justifyContent: "flex-end", borderBottomWidth: 1, borderBottomColor: color.line },
  comparison: { gap: space.xs, borderTopWidth: 1, borderColor: color.line, paddingTop: space.md },
  comparisonTitle: { ...type.label },
  dotChart: { marginTop: space.xs },
  plotRow: { flexDirection: "row", height: 112 },
  yAxis: { width: 40, justifyContent: "space-between", paddingRight: 4 },
  axisLabel: { ...type.axis },
  dotPlot: { flex: 1, minWidth: 0, position: "relative", marginVertical: 5 },
  plotGuide: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, borderColor: color.line },
  dotColumns: { flexDirection: "row", flex: 1 },
  dotColumn: { flex: 1, minWidth: 0, position: "relative" },
  plotDot: { position: "absolute", width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderColor: color.surface, marginLeft: -4, marginBottom: -4 },
  noSamples: { ...type.small, color: color.inkFaint, position: "absolute", left: 0, right: 0, top: 42, textAlign: "center" },
  plotDates: { flexDirection: "row", marginTop: 3 },
  axisSpacer: { width: 40 },
  plotDateCell: { flex: 1, minWidth: 0, alignItems: "center" },
  addButton: { minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.primary, alignItems: "center", justifyContent: "center" },
  addText: { ...type.label, color: color.onPrimary },
  goalContext: { paddingHorizontal: space.lg },
  goalTitle: { ...type.label, marginTop: space.xs },
  weightRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56, borderBottomWidth: 1, borderBottomColor: color.line, paddingVertical: 9 },
  weightRowMain: { flex: 1, minWidth: 0 },
  weightRowDate: { ...type.small, ...type.mono },
  weightRowValue: { ...type.mono, fontSize: 16, lineHeight: 24, fontWeight: "700", color: color.ink },
  chevron: { fontSize: 21, lineHeight: 26, color: color.inkFaint },
});
