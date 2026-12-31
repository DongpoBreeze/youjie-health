import React, { useMemo, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { dailySleepHours } from "../domain";
import type { SleepRecord } from "../types";
import { formatWeight } from "../weight-unit";
import { Card, SectionHeader } from "./components";
import { usePreferences } from "./preferences-provider";
import { radius, space, type ModuleKind, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { buildCalendarWeeks, buildCoverageInsight, groupTrendRecords, weekdayShortLabel, type TrendDay, type TrendDot } from "./trends-data";

const modules = ["meal", "training", "sleep", "weight"] as const;
const calendarWeekdays = ["一", "二", "三", "四", "五", "六", "日"] as const;
const dayNumber = (date: string) => String(Number(date.slice(8)));

type CoverageRow = ThemeTokens["moduleTone"][ModuleKind] & {
  id: ModuleKind;
  dates: ReadonlySet<string>;
  hit: number;
};

type CoverageGridProps = {
  dates: readonly string[];
  rows: readonly CoverageRow[];
  today: string;
  selectedDate: string | null;
  toggleDate: (date: string) => void;
};

export function TrendsCoverage({ dates, today, meals, calorieMeanDays, earliestRecordDate, training, sleeps, weights, hasWeightRecords }: {
  dates: readonly string[];
  today: string;
  meals: readonly TrendDay[];
  calorieMeanDays: number;
  earliestRecordDate: string | null;
  training: readonly TrendDay[];
  sleeps: readonly SleepRecord[];
  weights: readonly TrendDot[];
  hasWeightRecords: boolean;
}) {
  const { moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const { weightUnit } = usePreferences();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const toggleDate = (date: string) => setSelectedDate((current) => current === date ? null : date);

  const mealCounts = useMemo(() => loggedCounts(meals), [meals]);
  const trainingCounts = useMemo(() => loggedCounts(training), [training]);
  const sleepByDate = useMemo(() => groupTrendRecords(sleeps), [sleeps]);
  // Weight trend points are in measurement order; the last point on each date wins.
  const weightByDate = useMemo(() => new Map(weights.map((point) => [point.date, point.value])), [weights]);
  const coverageDates = useMemo(() => ({
    meal: new Set(mealCounts.keys()),
    training: new Set(trainingCounts.keys()),
    sleep: new Set(sleepByDate.keys()),
    weight: new Set(weightByDate.keys()),
  }), [mealCounts, trainingCounts, sleepByDate, weightByDate]);

  const calendar = dates.length > 14;
  const rows = modules.filter((id) => id !== "weight" || calendar || hasWeightRecords).map((id) => ({
    ...moduleTone[id], id, dates: coverageDates[id], hit: dates.filter((date) => coverageDates[id].has(date)).length,
  }));
  const insight = buildCoverageInsight({ dates, today, mealDates: coverageDates.meal, calorieMeanDays, earliestRecordDate,
    trainingDates: coverageDates.training, sleepDates: coverageDates.sleep, weightDates: coverageDates.weight });
  const gridProps = { dates, rows, today, selectedDate, toggleDate };

  let detail: string | null = null;
  if (selectedDate && dates.includes(selectedDate)) {
    const mealCount = mealCounts.get(selectedDate);
    const trainingCount = trainingCounts.get(selectedDate);
    const hours = dailySleepHours(sleepByDate.get(selectedDate) ?? []);
    const weight = weightByDate.get(selectedDate);
    detail = [
      `饮食${mealCount === undefined ? "未记录" : ` ${mealCount} 餐`}`,
      `训练${trainingCount === undefined ? "未记录" : ` ${trainingCount} 次`}`,
      `睡眠${hours === null ? "未记录" : ` ${hours.toFixed(1)} h`}`,
      `体重${weight === undefined ? "未记录" : ` ${formatWeight(weight, weightUnit, 1)}`}`,
    ].join(" · ");
  }

  return (
    <Card testID="trends-coverage" style={st.card}>
      <SectionHeader title="每天记了什么" trailing={<Text style={st.hint}>点日期看明细</Text>}
        info={{ label: "口径说明", testID: "trends-coverage-method", content: <Text style={st.insightText}>
          饮食、训练按保存记录计，睡眠、体重按有效记录计。明细显示当日估算睡眠合计和最后一次有效体重。漏记统计截至昨天。
        </Text> }} />
      <View testID="trends-coverage-insight" style={st.insight}>
        <Text style={st.insightText}>{insight}</Text>
      </View>
      {calendar ? <CoverageCalendar {...gridProps} /> : <CoverageMatrix {...gridProps} />}
      <View accessibilityLiveRegion="polite" aria-live="polite">
        {detail !== null && <View testID="trends-coverage-day-detail" style={st.insight}>
          <Text style={st.insightText}><Text style={st.detailDate}>{selectedDate}：</Text>{detail}</Text>
        </View>}
      </View>
    </Card>
  );
}

function loggedCounts(points: readonly TrendDay[]) {
  return new Map(points.filter((point) => point.count > 0).map((point) => [point.date, point.count]));
}

function CoverageMatrix({ dates, rows, today, selectedDate, toggleDate }: CoverageGridProps) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const size = useWindowDimensions().width < 370 ? 22 : 24;

  return <View style={st.grid}>
    <View style={st.matrixRow}>
      <View style={st.matrixLabel} />
      {dates.map((date) => {
        const isToday = date === today;
        const selected = date === selectedDate;
        return <Pressable key={date} testID={`trends-coverage-date-${date}`} accessibilityRole="button"
          accessibilityLabel={`${date}${isToday ? "，今天" : `，周${weekdayShortLabel(date)}`}`} accessibilityState={{ selected }}
          aria-pressed={selected} onPress={() => toggleDate(date)}
          style={[st.matrixColumn, st.matrixHeader, selected && st.selectedColumn, isToday && st.todayColumn]}>
          <Text style={[st.weekday, isToday && st.todayText]}>{isToday ? "今天" : weekdayShortLabel(date)}</Text>
          <Text style={[st.axis, isToday && st.todayText]}>{dayNumber(date)}</Text>
        </Pressable>;
      })}
      <View style={st.matrixCount} />
    </View>
    {rows.map((row, index) => <View key={row.id} style={st.matrixRow}>
      <View style={st.matrixLabel} testID={`trends-coverage-${row.id}`} accessible
        accessibilityLabel={`${row.name}：${row.hit}/${dates.length} 天有记录`}>
        <Ionicons name={row.icon} size={14} color={row.text} />
        <Text style={[st.rowName, { color: row.text }]} numberOfLines={1}>{row.name}</Text>
      </View>
      {dates.map((date) => {
        const checked = row.dates.has(date);
        const selected = date === selectedDate;
        const isToday = date === today;
        return <Pressable key={date} testID={`trends-coverage-cell-${row.id}-${date}`} accessibilityRole="button"
          accessibilityLabel={`${date} ${row.name}：${checked ? "有记录" : "未记录"}`} accessibilityState={{ selected }}
          aria-pressed={selected} onPress={() => toggleDate(date)}
          style={[st.matrixColumn, st.matrixCell, selected && st.selectedColumn, isToday && st.todayColumn,
            index === rows.length - 1 && st.matrixColumnEnd]}>
          <View style={[st.check, { width: size, height: size }, checked ? { backgroundColor: row.hue } : st.emptyCheck]}>
            {checked && <Ionicons name="checkmark" size={15} color={row.onHue} />}
          </View>
        </Pressable>;
      })}
      <Text aria-hidden importantForAccessibility="no" style={st.matrixCount}>{row.hit}/{dates.length}</Text>
    </View>)}
    <View style={st.legend}>
      <View style={st.legendItem}>
        <Ionicons name="checkmark" size={14} color={color.primary} />
        <Text style={st.weekday}>有记录</Text>
      </View>
      <View style={st.legendItem}>
        <View style={[st.emptyCheck, st.legendSquare]} />
        <Text style={st.weekday}>没记录（不拉低均值）</Text>
      </View>
    </View>
  </View>;
}

function CoverageCalendar({ dates, rows, today, selectedDate, toggleDate }: CoverageGridProps) {
  const st = useThemedStyles(createStyles);
  return <View style={st.grid}>
    <View style={st.calendarWeek}>
      {calendarWeekdays.map((day) => <Text key={day} style={[st.weekday, st.calendarHeading]}>{day}</Text>)}
    </View>
    {buildCalendarWeeks(dates).map((week, index) => <View key={index} style={st.calendarWeek}>
      {week.map((date, column) => {
        if (date === null) return <View key={column} style={st.calendarCell} />;
        const isToday = date === today;
        const selected = date === selectedDate;
        const recorded = rows.filter((row) => row.dates.has(date)).map((row) => row.name);
        return <Pressable key={date} testID={`trends-coverage-date-${date}`} accessibilityRole="button"
          accessibilityLabel={`${date}${isToday ? "，今天" : ""}，${recorded.length ? `${recorded.join("、")}有记录` : "未记录"}`}
          accessibilityState={{ selected }} aria-pressed={selected} onPress={() => toggleDate(date)}
          style={[st.calendarCell, st.calendarDay, isToday && st.calendarToday, selected && st.calendarSelected]}>
          <Text style={[st.calendarNumber, isToday && st.todayText]}>{isToday ? "今" : dayNumber(date)}</Text>
          <View style={st.calendarDots}>
            {rows.map((row) => <View key={row.id} style={st.dotSlot}>
              <View style={row.dates.has(date) ? [st.dot, { backgroundColor: row.badgeBg }] : st.emptyDot} />
            </View>)}
          </View>
        </Pressable>;
      })}
    </View>)}
    <View style={st.legend}>
      {rows.map((row) => <View key={row.id} style={st.legendItem} testID={`trends-coverage-${row.id}`} accessible
        accessibilityLabel={`${row.name}：${row.hit}/${dates.length} 天有记录`}>
        <View style={[st.dot, { backgroundColor: row.badgeBg }]} />
        <Text style={[st.weekday, st.legendCount]}>{row.name} {row.hit} 天</Text>
      </View>)}
    </View>
  </View>;
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  card: { gap: space.sm },
  hint: { ...type.small, color: color.inkFaint, flexShrink: 1, textAlign: "right" },
  insight: { borderRadius: radius.input, backgroundColor: color.sunken, paddingVertical: space.sm, paddingHorizontal: space.md },
  insightText: { ...type.small, color: color.inkSoft },
  detailDate: { ...type.numeric, color: color.ink, fontWeight: "600" },
  grid: { minWidth: 0 },
  weekday: { ...type.small, textAlign: "center" },
  axis: { ...type.axis, textAlign: "center" },
  todayText: { color: color.onPrimaryContainer, fontWeight: "600" },
  matrixRow: { flexDirection: "row", alignItems: "stretch" },
  matrixLabel: { width: 47, flexDirection: "row", alignItems: "center", gap: space.xs },
  rowName: { ...type.small, fontWeight: "600" },
  matrixColumn: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center" },
  matrixHeader: { minHeight: 40, borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  matrixCell: { minHeight: 40 },
  matrixColumnEnd: { borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  todayColumn: { backgroundColor: color.primaryContainer },
  selectedColumn: { backgroundColor: color.sunken, borderLeftWidth: 1, borderRightWidth: 1, borderColor: color.primary },
  matrixCount: { ...type.small, ...type.numeric, width: 32, alignSelf: "center", textAlign: "right" },
  check: { borderRadius: 8, alignItems: "center", justifyContent: "center" },
  emptyCheck: { borderWidth: 1.5, borderStyle: "dashed", borderColor: color.coverageEmptyBorder },
  calendarWeek: { flexDirection: "row", gap: space.xs, marginTop: space.xs },
  calendarHeading: { flex: 1, minWidth: 0 },
  calendarCell: { flex: 1, minWidth: 0, minHeight: 44, borderRadius: 10 },
  calendarDay: { alignItems: "center", justifyContent: "center", backgroundColor: color.softSurface, borderWidth: 1, borderColor: "transparent", gap: space.xs },
  calendarToday: { backgroundColor: color.primaryContainer, borderColor: color.primary },
  calendarSelected: { borderWidth: 2, borderColor: color.primary },
  calendarNumber: { ...type.small, ...type.numeric, color: color.ink },
  calendarDots: { flexDirection: "row", alignItems: "center", gap: 2 },
  dotSlot: { width: 6, height: 6, alignItems: "center", justifyContent: "center" },
  dot: { width: 6, height: 6, borderRadius: radius.pill },
  emptyDot: { width: 3, height: 3, borderRadius: radius.pill, backgroundColor: color.lineStrong },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: space.md, rowGap: space.xs, marginTop: space.sm },
  legendItem: { flexDirection: "row", alignItems: "center", gap: space.xs },
  legendCount: { ...type.numeric },
  legendSquare: { width: 13, height: 13, borderRadius: 4 },
});
