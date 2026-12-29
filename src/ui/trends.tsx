import React, { useEffect, useMemo, useState } from "react";
import { Animated, AppState, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { AppData } from "../types";
import { localDate } from "../domain";
import { calculateProfileHealth } from "../profile-health";
import { Note } from "./components";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { formatWeight, formatWeightDelta, formatWeightNumber, weightUnitLabel, type WeightDisplayUnit } from "../weight-unit";
import { usePreferences } from "./preferences-provider";
import { PressScale, Reveal, useSpring, useTween } from "./motion";
import {
  buildMealTrend, buildSleepTrend, buildTrainingTrends, buildWeightTrend, groupTrendRecords,
  trendClockLabel, trendClockMinutes, trendRecordDate, type ActionTrend, type TrendDay, type TrendDot,
} from "./trends-data";

const sleepTitle = "估算睡眠（每日平均）";
const formatNumber = (value: number, digits = 1) => value.toFixed(digits);
const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)}`;
const knownCount = (points: readonly TrendDay[]) => points.filter((point) => point.value !== null).length;
const knownTotal = (points: readonly TrendDay[]) => knownCount(points) ? points.reduce((sum, point) => sum + (point.value ?? 0), 0) : null;

export function Trends({ data, contentStyle, onOpenWeight }: {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  onOpenWeight: (id?: string) => void;
}) {
  const { color, moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const { weightUnit } = usePreferences();
  const [days, setDays] = useState<7 | 30>(7);
  const [today, setToday] = useState(() => localDate());
  const [foodMetric, setFoodMetric] = useState<"calories" | "protein">("calories");
  const [strengthMetric, setStrengthMetric] = useState<"volume" | "count">("volume");
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionMetric, setActionMetric] = useState<"max" | "volume">("max");
  const [segWidth, setSegWidth] = useState(0);
  const slide = useSpring(days === 7 ? 0 : 1);
  const segItem = segWidth > 0 ? (segWidth - 6) / 2 : 0;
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
  const food = useMemo(() => buildMealTrend(data.meals, dates, foodMetric, target), [data.meals, dates, foodMetric, target]);
  const training = useMemo(() => buildTrainingTrends(data.trainings, dates), [data.trainings, dates]);
  const sleep = useMemo(() => buildSleepTrend(data.sleeps, dates), [data.sleeps, dates]);
  const weight = useMemo(() => buildWeightTrend(data.weights ?? [], dates), [data.weights, dates]);
  const health = useMemo(() => calculateProfileHealth(data.profile), [data.profile]);
  const activeAction = training.actions.find((action) => action.id === actionId) ?? training.actions[0];
  const strength = strengthMetric === "volume" ? training.strengthVolume : training.trainingCount;
  const strengthTotal = knownTotal(strength);
  const cardioTotal = knownTotal(training.cardioMinutes);
  const foodName = foodMetric === "calories" ? "热量" : "蛋白质";
  const foodUnit = foodMetric === "calories" ? "kcal" : "g";
  const sleepInRange = sleep.valid.length;
  return (
    <ScrollView testID="trends-screen" contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0}>
        <View style={st.capRow}>
          <Text style={st.cap}>PATTERNS · 近期节律</Text>
          <Text style={st.pill}>近 {days} 日</Text>
        </View>
        <Text style={st.title}>趋势</Text>
        <Text style={st.intro}>按实际日期回看。每项单独计算，未记录的日期保留为空。</Text>
      </Reveal>
      <Reveal index={1}>
        <View testID="trends-range" style={st.segment} onLayout={(event) => setSegWidth(event.nativeEvent.layout.width)}>
          {segItem > 0 && <Animated.View pointerEvents="none" style={[st.segIndicator, { width: segItem,
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, segItem] }) }],
          }]} />}
          {([7, 30] as const).map((n) => (
            <PressScale key={n} accessibilityRole="button" accessibilityState={{ selected: days === n }}
              onPress={() => setDays(n)} style={st.segmentItem}>
              <Text style={[st.segmentText, days === n && st.segmentTextOn]}>近 {n} 日</Text>
            </PressScale>
          ))}
        </View>
        <Text style={st.rangeCaption}>{dates[0]} — {dates.at(-1)}</Text>
      </Reveal>
      <Reveal index={2}>
        <Coverage dates={dates} data={data} sleepDates={new Set(sleep.hours.filter((point) => point.value !== null).map((point) => point.date))}
          weightDates={new Set(weight.valid.map((record) => trendRecordDate(record)!))} />
      </Reveal>

      <Reveal index={3}>
        <View testID="trends-food" style={st.card}>
          <CardHead no="01" name="饮食" title="饮食摄入" hue={moduleTone.meal.hue} sample={`有值 ${food.validDays}/${days} 天`} />
          <MetricSwitch testID="trends-food-metric" value={foodMetric} onChange={setFoodMetric}
            options={[{ value: "calories", label: "热量" }, { value: "protein", label: "蛋白质" }]} />
          <View style={st.readingRow}>
            <View style={st.readingMain}>
              <Text style={st.readingLabel}>日均{foodName} · 有值日期</Text>
              <Text testID="trends-food-mean" style={st.reading}>{food.mean === null ? "—" : formatNumber(food.mean, foodMetric === "calories" ? 0 : 1)}
                {food.mean !== null && <Text style={st.readingUnit}> {foodUnit}</Text>}
              </Text>
            </View>
            {foodMetric === "calories" && target !== null && <View style={st.sideStat}>
              <Text style={st.small}>超出目标</Text>
              <Text testID="trends-food-over-target-count" style={[st.sideValue, food.overTargetDays > 0 && { color: color.danger }]}>{food.overTargetDays}<Text style={st.small}> 天</Text></Text>
            </View>}
          </View>
          <Text testID="trends-food-samples" style={st.small}>有值 {food.validDays}/{days} 天 · 每日已知小计之和 ÷ {food.validDays || "—"} 个有值日期</Text>
          <BarChart testID="trends-food-chart" points={food.points} title={`饮食${foodName}`} unit={foodUnit} hue={moduleTone.meal.hue}
            digits={foodMetric === "calories" ? 0 : 1} target={foodMetric === "calories" ? target : null}
            unknownLabel={(point) => `已记录 ${point.count} 餐，${foodName}未知${point.knownAny ? "，已有其他营养数值" : ""}`} />
          <Text style={st.caption}>数值取已知营养区间中点；有缺项的日期显示已知小计。虚线槽表示有饮食记录、该项数值未知；空白表示未记录。</Text>
          {food.partialDays > 0 && <Text style={st.caption}>{food.partialDays} 天含未计入的餐食或菜品，均值可能不完整。</Text>}
          {foodMetric === "calories" && <Text style={[st.caption, food.overTargetDays > 0 && { color: color.danger }]}>
            {target === null ? "尚未设置热量目标，暂不展示目标线。" : "虚线为当前每日目标；红柱及超目标天数按已知热量区间下界超过目标判断。"}
          </Text>}
        </View>
      </Reveal>

      <Reveal index={4}>
        <View testID="trends-training" style={st.card}>
          <CardHead no="02" name="训练" title="训练负荷" hue={moduleTone.training.hue} sample={`${training.strengthSessions + training.cardioSessions} 次记录`} />
          <MetricSwitch testID="trends-strength-metric" value={strengthMetric} onChange={setStrengthMetric}
            options={[{ value: "volume", label: "力量容量" }, { value: "count", label: "训练次数" }]} />
          <Text style={st.readingLabel}>{strengthMetric === "volume" ? "已知总容量 · 总重 kg" : "全部训练 · 区间合计"}</Text>
          <Text testID="trends-strength-total" style={st.reading}>{strengthTotal === null ? "—" : formatNumber(strengthTotal, 0)}
            {strengthTotal !== null && <Text style={st.readingUnit}> {strengthMetric === "volume" ? "kg · 次" : "次"}</Text>}
          </Text>
          <Text style={st.small}>有值 {knownCount(strength)}/{days} 天 · {strengthMetric === "volume" ? `${training.strengthSessions} 次力量记录` : `${training.strengthSessions + training.cardioSessions} 次训练记录（含有氧）`}</Text>
          <BarChart testID="trends-strength-chart" points={strength} title={strengthMetric === "volume" ? "力量容量（总重 kg）" : "训练次数"}
            unit={strengthMetric === "volume" ? "kg · 次" : "次"} hue={moduleTone.training.hue} digits={0}
            unknownLabel={() => "已有力量记录，无可汇总的总重 kg 工作组"} />
          <Text style={st.caption}>{strengthMetric === "volume"
            ? "仅合计总重口径的 kg 工作组（重量 × 次数），不含热身。每只、lb、自重及口径未填的记录可在动作趋势单独回看。"
            : "每条保存的训练计 1 次，包含力量与有氧；同一天多条相加，没有训练记录的日期留空。"}</Text>
          {strengthMetric === "volume" && training.excludedVolumeSets > 0 && <Text testID="trends-strength-excluded" style={st.caption}>{training.excludedVolumeSets} 个工作组未计入总重 kg 容量，未折算为零。</Text>}
          <View style={st.subsection}>
            <View style={st.subHead}><Text style={st.subTitle}>有氧时长</Text><Text testID="trends-cardio-total" style={st.subValue}>{cardioTotal === null ? "—" : formatNumber(cardioTotal, 0)}{cardioTotal !== null ? " 分钟" : ""}</Text></View>
            <Text style={st.small}>有值 {knownCount(training.cardioMinutes)}/{days} 天 · {training.cardioSessions} 次有氧记录</Text>
            <BarChart testID="trends-cardio-chart" points={training.cardioMinutes} title="有氧时长" unit="分钟" hue={moduleTone.training.hue} digits={0}
              unknownLabel={() => "已有有氧记录，时长未知"} compact />
          </View>
          {activeAction && <View testID="trends-action" style={st.subsection}>
            <Text style={st.subTitle}>单个动作 · 每次训练</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="trends-action-selector" contentContainerStyle={st.actionOptions}>
              {training.actions.map((action, index) => <PressScale key={action.id} testID={`trends-action-option-${index}`} accessibilityRole="button"
                accessibilityLabel={`${action.name}，${action.unit}，${action.basisLabel}`} accessibilityState={{ selected: action.id === activeAction.id }}
                onPress={() => setActionId(action.id)} style={[st.actionOption, action.id === activeAction.id && st.actionOptionOn]}>
                <Text style={[st.actionText, action.id === activeAction.id && st.actionTextOn]}>{action.name}</Text>
                <Text style={[st.actionMeta, action.id === activeAction.id && st.actionTextOn]}>{action.unit} · {action.basisLabel}</Text>
              </PressScale>)}
            </ScrollView>
            <MetricSwitch testID="trends-action-metric" value={actionMetric} onChange={setActionMetric} options={activeAction.basis === "bodyweight"
              ? [{ value: "max", label: "单组最多次数" }, { value: "volume", label: "单次总次数" }]
              : [{ value: "max", label: "单次最大重量" }, { value: "volume", label: "单次容量" }]} />
            <ActionChart action={activeAction} metric={actionMetric} />
          </View>}
        </View>
      </Reveal>

      {sleepInRange < 3 ? <Reveal index={5}><View testID="trends-sleep-minimum"><Note text={`睡眠基础趋势至少需要 3 条有效记录；当前区间已有 ${sleepInRange} 条。`}
        tone={color.sleepText} tint={color.sleepTint} /></View></Reveal> : <Reveal index={5}>
        <View testID="trends-sleep" style={st.card}>
          <CardHead no="03" name="睡眠" title={sleepTitle} hue={moduleTone.sleep.hue} sample={`${sleepInRange} 条有效记录`} />
          <Text style={st.readingLabel}>有值日期的每日平均</Text>
          <Text testID="trends-sleep-mean" style={st.reading}>{formatNumber(sleep.mean!)}<Text style={st.readingUnit}> 小时</Text></Text>
          <Text style={st.small}>有值 {knownCount(sleep.hours)}/{days} 天 · {sleepInRange} 条样本</Text>
          <BarChart testID="trends-sleep-chart" points={sleep.hours} title={sleepTitle} unit="小时" hue={moduleTone.sleep.hue} />
          <Text style={st.caption}>按记录时间估算，非设备测量；同一天多条记录先取平均。缺少清醒时长时按两端时间差估算。</Text>
          <View testID="trends-sleep-regularity" style={[st.subsection, st.regularity]}>
            <SmallStat testID="trends-sleep-bedtime" label="平均入睡" value={sleep.regularity.averageBedtime ?? "—"} />
            <SmallStat testID="trends-sleep-wake" label="平均起床" value={sleep.regularity.averageWakeTime ?? "—"} />
            <SmallStat testID="trends-sleep-variability" label="入睡时间波动" value={sleep.regularity.bedtimeVariabilityMinutes === null ? "—" : `±${Math.round(sleep.regularity.bedtimeVariabilityMinutes)} 分钟`} />
          </View>
          <Text style={st.caption}>{sleep.regularity.sampleCount} 条有效样本 · 时间均值按 24 小时时钟计算；波动为入睡时刻的标准差。</Text>
          <View style={st.subsection}>
            <Text style={st.subTitle}>入睡时间分布</Text>
            <DotChart testID="trends-bedtime-chart" dates={dates} points={sleep.bedtimes} title="入睡时间" hue={moduleTone.sleep.hue} clock />
            <Text style={st.caption}>每点对应一条记录，归属起床日期；午夜前后连续排列，未记录日期不补点。</Text>
          </View>
        </View>
      </Reveal>}

      <Reveal index={6}>
        <View testID="trends-weight" style={st.card}>
          <CardHead no="04" name="体重" title="体重趋势" hue={color.inkSoft} sample={`${weight.inRange.length} 次区间测量`} />
          <View style={st.readingRow}>
            <View style={st.readingMain}>
              <Text style={st.readingLabel}>最近一次测量</Text>
              <Text testID="trends-weight-latest" style={st.reading}>{weight.latest
                ? formatWeightNumber(weight.latest.weightKg, weightUnit, 1) : "—"}
                {weight.latest && <Text style={st.readingUnit}> {weightUnitLabel(weightUnit)}</Text>}
              </Text>
              <Text style={st.small}>{weight.latest ? weightTimestamp(weight.latest) : "还没有体重记录"}</Text>
            </View>
            <PressScale testID="trends-add-weight" accessibilityRole="button" accessibilityLabel="记体重" onPress={() => onOpenWeight()} style={st.addButton}>
              <Text style={st.addText}>+ 记体重</Text>
            </PressScale>
          </View>
          <View style={st.weightStats}>
            <SmallStat testID="trends-weight-delta" label="区间首末变化" value={weight.delta === null ? "—"
              : weightUnit === "kg" ? `${signed(weight.delta)} kg` : formatWeightDelta(weight.delta, weightUnit)} />
            <SmallStat testID="trends-weight-average" label="区间平均体重" value={weight.mean === null ? "—"
              : formatWeight(weight.mean, weightUnit, 1)} />
          </View>
          <Text style={st.caption}>{weight.inRange.length >= 2 ? `${weight.inRange.length} 次实际测量，均值按测量次数计算。` : "至少 2 次区间测量后显示首末变化；资料体重不回填为测量记录。"}</Text>
          <DotChart testID="trends-weight-chart" dates={dates} points={weight.points} title="体重测量" hue={color.inkSoft} weightUnit={weightUnit} />
          <Text style={st.caption}>{weightUnitLabel(weightUnit)} · 每点为一次实际测量，纵轴按已有测量范围展示；空白日期不补值。</Text>
          <View testID="trends-weight-goal" style={st.goalContext}>
            <Text style={st.readingLabel}>{health.age.label}</Text>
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
              <Text style={st.weightRowValue}>{formatWeightNumber(record.weightKg, weightUnit, 1)} <Text style={st.small}>{weightUnitLabel(weightUnit)}</Text></Text><Text style={st.chevron}>›</Text>
            </PressScale>)}
          </View>}
        </View>
      </Reveal>
    </ScrollView>
  );
}

function weightTimestamp(record: NonNullable<AppData["weights"]>[number]) {
  const minute = trendClockMinutes(record.occurredAt, record.timezone);
  return `${trendRecordDate(record)}${minute === null ? "" : ` ${trendClockLabel(minute)}`}`;
}

function CardHead({ no, name, title, hue, sample }: { no: string; name: string; title: string; hue: string; sample: string }) {
  const st = useThemedStyles(createStyles);
  return <View style={st.cardHead}>
    <View style={st.headingMain}><View style={st.capRow}><View style={[st.dot, { backgroundColor: hue }]} /><Text style={st.cap}>{no} / {name}</Text></View>
      <Text style={st.cardTitle}>{title}</Text></View><Text style={st.pill}>{sample}</Text>
  </View>;
}

function SmallStat({ label, value, testID }: { label: string; value: string; testID: string }) {
  const st = useThemedStyles(createStyles);
  return <View style={st.smallStat}><Text style={st.small}>{label}</Text><Text testID={testID} style={st.statValue}>{value}</Text></View>;
}

function MetricSwitch<T extends string>({ testID, value, options, onChange }: {
  testID: string; value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void;
}) {
  const st = useThemedStyles(createStyles);
  return <View testID={testID} style={st.metricSwitch}>{options.map((option) => <PressScale key={option.value}
    testID={`${testID}-${option.value}`} accessibilityRole="button" accessibilityLabel={option.label} accessibilityState={{ selected: value === option.value }}
    onPress={() => onChange(option.value)} style={[st.metricOption, value === option.value && st.metricOptionOn]}>
    <Text style={[st.metricText, value === option.value && st.metricTextOn]}>{option.label}</Text>
  </PressScale>)}</View>;
}

function Coverage({ dates, data, sleepDates, weightDates }: { dates: string[]; data: AppData; sleepDates: Set<string>; weightDates: Set<string> }) {
  const { color, moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const meals = groupTrendRecords(data.meals);
  const training = groupTrendRecords(data.trainings);
  const rows = [
    { id: "meal", name: "饮食", hue: moduleTone.meal.hue, has: (date: string) => meals.has(date) },
    { id: "training", name: "训练", hue: moduleTone.training.hue, has: (date: string) => training.has(date) },
    { id: "sleep", name: "睡眠", hue: moduleTone.sleep.hue, has: (date: string) => sleepDates.has(date) },
    ...(data.weights?.length ? [{ id: "weight", name: "体重", hue: color.inkSoft, has: (date: string) => weightDates.has(date) }] : []),
  ];
  return <View testID="trends-coverage" style={st.card}>
    <Text style={st.cap}>COVERAGE · 覆盖</Text><Text style={st.blockTitle}>记录覆盖</Text>
    {rows.map((row) => {
      const hit = dates.filter(row.has).length;
      return <View key={row.id} testID={`trends-coverage-${row.id}`} style={st.covRow} accessible accessibilityLabel={`${row.name}：${hit}/${dates.length} 天有记录`}>
        <Text style={st.covLabel}>{row.name}</Text><View style={st.covCells}>{dates.map((date) => <View key={date} style={[st.cell, row.has(date) && { backgroundColor: row.hue }]} />)}</View>
        <Text style={st.covCount}>{hit}/{dates.length}</Text>
      </View>;
    })}
    <Text style={st.caption}>由左至右按日期排列 · 有记录的日期着色</Text>
  </View>;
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
  const max = Math.max(...points.map((point) => point.value ?? 0), target ?? 0, 1) * 1.12;
  const height = compact ? 72 : 104;
  const dense = points.length > 14;
  return <View testID={testID} style={st.chart}>
    {target !== null && <Text style={st.targetCaption}>目标 {formatNumber(target, 0)} {unit} / 日</Text>}
    <View style={[st.bars, { height: height + (dense ? 0 : 18) + 22 }]}>
      {target !== null && <View testID={`${testID}-target-line`} pointerEvents="none" style={[st.targetLine, { bottom: 22 + height * target / max }]} />}
      {points.map((point, index) => {
        const label = point.value === null ? point.state === "unknown" ? unknownLabel?.(point) ?? "有记录，数值未知" : "未记录"
          : `${formatNumber(point.value, digits)} ${unit}${point.partial ? "，已知小计，数据不完整" : ""}${point.overTarget ? "，超出目标" : ""}`;
        return <View key={point.date} testID={`${testID}-day-${point.date}`} style={st.barColumn} accessible accessibilityLabel={`${point.date} ${title}：${label}`}>
          {!dense && <Text style={st.barValue} numberOfLines={1} adjustsFontSizeToFit>{point.value === null ? "" : formatNumber(point.value, digits)}</Text>}
          <View style={[st.barSlot, { height }]}>
            {point.state === "unknown" ? <View testID={`${testID}-unknown-${point.date}`} style={[st.barUnknown, { borderColor: hue }]} />
              : point.value !== null && <Bar ratio={point.value / max} hue={point.overTarget ? color.danger : hue} delay={index * (dense ? 8 : 25)} />}
          </View>
          <Text style={st.barDate}>{!dense || index % 5 === 0 || index === points.length - 1 ? point.date.slice(dense ? 8 : 5) : " "}</Text>
        </View>;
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
    <View style={st.subHead}><Text style={st.small}>{action.points.length} 次训练 · {unit}</Text>
      <Text testID="trends-action-delta" style={st.actionDelta}>{difference === null ? "至少 2 次后比较" : `区间变化 ${signed(difference)} ${unit}`}</Text></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.sessionPlot}>
      {action.points.map((point, index) => <View key={point.id} testID={`trends-action-session-${point.id}`} style={st.sessionColumn} accessible
        accessibilityLabel={`${point.date} ${action.name} ${metric === "max" ? action.basis === "bodyweight" ? "单组最多次数" : "单次最大重量" : action.basis === "bodyweight" ? "单次总次数" : "单次容量"}：${formatNumber(point[metric])} ${unit}`}>
        <Text style={st.barValue}>{formatNumber(point[metric], Number.isInteger(point[metric]) ? 0 : 1)}</Text>
        <View style={st.sessionSlot}><Bar ratio={point[metric] / max} hue={moduleTone.training.hue} delay={index * 25} /></View>
        <Text style={st.barDate}>{point.date.slice(5)}</Text>
      </View>)}
    </ScrollView>
    <Text style={st.caption}>{metric === "max" ? "每次训练的工作组最大值" : "每次训练的工作组合计"}，不含热身；按相同单位与重量口径比较{action.basis === "per-hand" ? "，每只重量不翻倍" : ""}。</Text>
  </View>;
}

/** Real samples only: multiple records retain their dots and missing dates retain their columns. */
function DotChart({ dates, points, title, hue, clock = false, testID, weightUnit }: {
  dates: string[]; points: TrendDot[]; title: string; hue: string; clock?: boolean; testID: string; weightUnit?: WeightDisplayUnit;
}) {
  const st = useThemedStyles(createStyles);
  const dense = dates.length > 14;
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
    <View style={st.plotDates}><View style={st.axisSpacer} />{dates.map((date, index) => <Text key={date} style={st.plotDate}>
      {!dense || index % 5 === 0 || index === dates.length - 1 ? date.slice(dense ? 8 : 5) : " "}
    </Text>)}</View>
  </View>;
}

const createStyles = ({ color, type, shadow }: ThemeTokens) => StyleSheet.create({
  screen: { gap: 14 },
  capRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  cap: { ...type.cap },
  pill: { fontSize: 10, lineHeight: 14, fontWeight: "700", color: color.inkSoft, backgroundColor: color.sunken, paddingVertical: 3, paddingHorizontal: 8, borderRadius: 999, overflow: "hidden", flexShrink: 0 },
  title: { ...type.display, fontSize: 28, lineHeight: 34, marginTop: 6 },
  intro: { ...type.small, marginTop: space.xs },
  segment: { flexDirection: "row", alignSelf: "flex-start", width: 200, backgroundColor: color.sunken, borderRadius: radius.pill, padding: 3 },
  segIndicator: { position: "absolute", left: 3, top: 3, bottom: 3, borderRadius: radius.pill, backgroundColor: color.ink },
  segmentItem: { flex: 1, minHeight: 38, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  segmentText: { color: color.inkSoft, fontSize: 12.5, fontWeight: "700" },
  segmentTextOn: { color: color.paper },
  rangeCaption: { ...type.mono, fontSize: 10, lineHeight: 15, color: color.inkFaint, marginTop: 7 },
  card: { backgroundColor: color.surface, borderRadius: 20, padding: 18, borderWidth: 1, borderColor: color.line, ...shadow.card },
  blockTitle: { ...type.heading, marginTop: 4, marginBottom: space.md },
  covRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.sm },
  covLabel: { width: 30, fontSize: 11.5, lineHeight: 16, color: color.ink, fontWeight: "700" },
  covCells: { flex: 1, minWidth: 0, flexDirection: "row", gap: 2 },
  cell: { flex: 1, minWidth: 0, height: 18, borderRadius: 3, backgroundColor: color.sunken },
  covCount: { width: 38, textAlign: "right", fontSize: 11, color: color.inkSoft, ...type.mono },
  cardHead: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: space.sm, marginBottom: space.md },
  headingMain: { flexGrow: 1, flexShrink: 1, minWidth: 150 },
  cardTitle: { ...type.heading, marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: 2 },
  metricSwitch: { flexDirection: "row", alignSelf: "flex-start", borderRadius: radius.pill, backgroundColor: color.sunken, padding: 3, gap: 2, marginBottom: 14 },
  metricOption: { minHeight: 36, paddingVertical: 7, paddingHorizontal: 12, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  metricOptionOn: { backgroundColor: color.ink },
  metricText: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: color.inkSoft },
  metricTextOn: { color: color.paper },
  readingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  readingMain: { flex: 1, minWidth: 0 },
  readingLabel: { ...type.small, fontSize: 11, lineHeight: 17 },
  reading: { ...type.reading, marginTop: 3, marginBottom: 5 },
  readingUnit: { fontSize: 12, lineHeight: 18, fontWeight: "600", color: color.inkSoft },
  small: { fontSize: 11, lineHeight: 17, color: color.inkSoft },
  caption: { fontSize: 10.5, lineHeight: 16, color: color.inkFaint, marginTop: 5 },
  sideStat: { alignItems: "flex-end" },
  sideValue: { ...type.mono, fontSize: 23, lineHeight: 30, fontWeight: "700", color: color.ink, marginTop: 2 },
  chart: { marginTop: 14 },
  targetCaption: { ...type.mono, fontSize: 10, lineHeight: 15, color: color.inkSoft, marginBottom: 7 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: 2, position: "relative" },
  targetLine: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, borderStyle: "dashed", borderColor: color.inkSoft, zIndex: 2 },
  barColumn: { flex: 1, alignItems: "center", minWidth: 0 },
  barValue: { fontSize: 9.5, lineHeight: 14, color: color.ink, height: 18, ...type.mono },
  barSlot: { width: "66%", maxWidth: 24, justifyContent: "flex-end", borderBottomWidth: 1, borderBottomColor: color.line },
  barUnknown: { width: "100%", height: "45%", borderWidth: 1, borderStyle: "dashed", borderRadius: 4 },
  barFill: { width: "100%", borderTopLeftRadius: 5, borderTopRightRadius: 5, opacity: 0.92 },
  barDate: { height: 22, paddingTop: 6, fontSize: 9, lineHeight: 12, color: color.inkFaint, ...type.mono },
  subsection: { borderTopWidth: 1, borderTopColor: color.line, marginTop: 18, paddingTop: 16 },
  subHead: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", columnGap: 8, rowGap: 4 },
  subTitle: { ...type.label, fontSize: 13, lineHeight: 19 },
  subValue: { ...type.mono, fontSize: 14, lineHeight: 21, fontWeight: "700", color: color.ink },
  actionOptions: { gap: 7, paddingVertical: 12, paddingRight: 2 },
  actionOption: { borderRadius: 12, borderWidth: 1, borderColor: color.lineStrong, paddingVertical: 8, paddingHorizontal: 12, minHeight: 52, justifyContent: "center" },
  actionOptionOn: { backgroundColor: color.trainingTint, borderColor: color.training },
  actionText: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: color.inkSoft },
  actionTextOn: { color: color.trainingText },
  actionMeta: { fontSize: 10, lineHeight: 15, color: color.inkFaint },
  actionDelta: { ...type.mono, fontSize: 10, lineHeight: 16, color: color.trainingText, flexShrink: 1 },
  sessionPlot: { minWidth: "100%", gap: 8, paddingTop: 12 },
  sessionColumn: { flex: 1, minWidth: 42, alignItems: "center" },
  sessionSlot: { width: 22, height: 78, justifyContent: "flex-end", borderBottomWidth: 1, borderBottomColor: color.line },
  regularity: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  smallStat: { flexGrow: 1, flexBasis: 80, minWidth: 0 },
  statValue: { ...type.mono, fontSize: 16, lineHeight: 23, fontWeight: "700", color: color.ink, marginTop: 3 },
  dotChart: { marginTop: 16 },
  plotRow: { flexDirection: "row", height: 112 },
  yAxis: { width: 40, justifyContent: "space-between", paddingRight: 4 },
  axisLabel: { ...type.mono, fontSize: 9, lineHeight: 12, color: color.inkFaint },
  dotPlot: { flex: 1, minWidth: 0, position: "relative", marginVertical: 5 },
  plotGuide: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, borderColor: color.line },
  dotColumns: { flexDirection: "row", flex: 1 },
  dotColumn: { flex: 1, minWidth: 0, position: "relative" },
  plotDot: { position: "absolute", width: 6, height: 6, borderRadius: 3, marginLeft: -3, marginBottom: -3 },
  noSamples: { ...type.small, fontSize: 11, color: color.inkFaint, position: "absolute", left: 0, right: 0, top: 42, textAlign: "center" },
  plotDates: { flexDirection: "row", marginTop: 3 },
  axisSpacer: { width: 40 },
  plotDate: { ...type.mono, flex: 1, minWidth: 0, textAlign: "center", fontSize: 9, lineHeight: 14, color: color.inkFaint },
  weightStats: { flexDirection: "row", gap: 12, marginTop: 16 },
  addButton: { minHeight: 42, paddingVertical: 11, paddingHorizontal: 13, borderRadius: radius.pill, backgroundColor: color.ink, alignItems: "center", justifyContent: "center" },
  addText: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: color.paper },
  goalContext: { backgroundColor: color.sunken, borderRadius: 12, padding: 12, marginTop: 14 },
  goalTitle: { ...type.label, fontSize: 13, lineHeight: 20, marginTop: 4 },
  weightRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 56, borderBottomWidth: 1, borderBottomColor: color.line, paddingVertical: 9 },
  weightRowMain: { flex: 1, minWidth: 0 },
  weightRowDate: { ...type.mono, color: color.inkSoft, fontSize: 10.5, lineHeight: 17 },
  weightRowValue: { ...type.mono, fontSize: 16, lineHeight: 24, fontWeight: "700", color: color.ink },
  chevron: { fontSize: 21, lineHeight: 26, color: color.inkFaint },
});
