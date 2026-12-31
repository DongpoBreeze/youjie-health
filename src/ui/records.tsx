import React, { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AppData } from "../types";
import { mealCalories, trainingExercises } from "../domain";
import { ModuleIconBadge } from "./atmosphere";
import { Card, SectionHeader, SegmentedControl, SummaryVersions, useBaseStyles } from "./components";
import { rangeLabel, recordDate, sleepHours, timeLabel } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { PressScale, Reveal } from "./motion";
import type { BackgroundMealJob, Kind, RecordsFilter } from "./app-types";
import { formatWeight } from "../weight-unit";
import { usePreferences } from "./preferences-provider";

type RecordKind = Kind | "weight";
type Entry = { kind: RecordKind; id: string; title: string; detail: string; at: string; date: string; imageUri?: string };
const PAGE_SIZE = 30;

function dayHeading(date: string) {
  const d = new Date(`${date}T00:00:00`);
  if (!Number.isFinite(d.getTime())) return date;
  const label = d.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });
  const todayKey = new Date();
  todayKey.setHours(0, 0, 0, 0);
  const diff = Math.round((todayKey.getTime() - d.getTime()) / 86400000);
  return diff === 0 ? `今天 · ${label}` : diff === 1 ? `昨天 · ${label}` : label;
}

function trainingDetail(record: AppData["trainings"][number]) {
  const exercises = trainingExercises(record);
  const work = record.sets.filter((x) => !x.isWarmup).length;
  return exercises.length > 1 ? `${exercises.length} 个动作 · ${work} 工作组` : `${work} 工作组`;
}

export function Records({
  data,
  contentStyle,
  onEdit,
  onDelete,
  onDeleteSummary,
  onAi,
  backgroundMeals,
  onBack,
  backLabel = "我的",
  initialFilter,
}: {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  onEdit: (kind: RecordKind, id: string) => void;
  onDelete: (kind: RecordKind, id: string) => void;
  onDeleteSummary?: (summaryId: string) => void;
  onAi: (id: string) => void;
  backgroundMeals?: Record<string, BackgroundMealJob>;
  onBack: () => void;
  backLabel?: string;
  initialFilter?: RecordsFilter;
}) {
  const { color, type, moduleTone } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const { weightUnit } = usePreferences();
  const [filter, setFilter] = useState<RecordsFilter>(initialFilter ?? "all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const weights = data.weights ?? [];
  useEffect(() => {
    setFilter(initialFilter ?? "all");
    setVisibleCount(PAGE_SIZE);
  }, [initialFilter]);
  useEffect(() => {
    if (filter === "weight" && weights.length === 0) setFilter("all");
  }, [filter, weights.length]);
  const entries: Entry[] = [
    ...data.meals.map((r) => {
      const job = backgroundMeals?.[r.id];
      const suffix = job?.status === "analyzing"
        ? " · AI 识别中…"
        : job?.status === "error"
          ? " · 识别失败"
          : mealCalories(r) ? ` · 约 ${rangeLabel(mealCalories(r), " kcal")}` : "";
      return {
        kind: "meal" as Kind, id: r.id, title: r.foodName, at: r.occurredAt, date: recordDate(r), imageUri: r.imageUri,
        detail: `${r.mealType} · ${timeLabel(r.occurredAt)}${suffix}`,
      };
    }),
    ...data.trainings.map((r) => ({
      kind: "training" as Kind, id: r.id, title: r.exercise, at: r.occurredAt, date: recordDate(r),
      detail: `${timeLabel(r.occurredAt)} · ${r.mode === "cardio" ? r.durationMinutes === undefined ? "时长未知" : `${r.durationMinutes} 分钟` : trainingDetail(r)}`,
    })),
    ...data.sleeps.map((r) => ({
      kind: "sleep" as Kind, id: r.id, at: r.wokeAt, date: recordDate(r),
      title: sleepHours(r) === null ? "时长未知" : `${sleepHours(r)!.toFixed(1)} 小时估算睡眠`,
      detail: [`${timeLabel(r.fellAsleepAt)}～${timeLabel(r.wokeAt)}`,
        ...(r.quality === undefined ? [] : [`质量 ${r.quality}/5`]),
        ...(r.awakeMinutes === null ? [] : [`清醒 ${r.awakeMinutes} 分钟`])].join(" · "),
    })),
    ...weights.map((r) => ({
      kind: "weight" as const, id: r.id, title: formatWeight(r.weightKg, weightUnit), at: r.occurredAt, date: recordDate(r),
      detail: `${timeLabel(r.occurredAt)}${r.note.trim() ? ` · ${r.note.trim()}` : ""}`,
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const counts = { all: entries.length, meal: data.meals.length, training: data.trainings.length, sleep: data.sleeps.length, weight: weights.length };
  const visible = entries.filter((e) => filter === "all" || e.kind === filter);
  const visiblePage = visible.slice(0, visibleCount);
  const groups: Array<[string, Entry[]]> = [];
  visiblePage.forEach((e) => {
    const last = groups.at(-1);
    if (last && last[0] === e.date) last[1].push(e);
    else groups.push([e.date, [e]]);
  });
  const chooseFilter = (next: RecordsFilter) => {
    setFilter(next);
    setVisibleCount(PAGE_SIZE);
  };
  const filters: Array<[RecordsFilter, string]> = [["all", "全部"], ["meal", "饮食"], ["training", "训练"], ["sleep", "睡眠"]];
  if (weights.length) filters.push(["weight", "体重"]);
  return (
    <ScrollView contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回"
          accessibilityHint={`回到“${backLabel}”`}
          onPress={onBack}
          hitSlop={8}
          style={({ pressed }) => [st.back, pressed && base.pressed]}
        >
          <Ionicons name="chevron-back" size={18} color={color.ink} />
          <Text style={st.backText}>{backLabel}</Text>
        </Pressable>
        <Text accessibilityRole="header" style={st.title}>全部记录</Text>
      </Reveal>
      <Reveal index={1}>
        <SegmentedControl value={filter} onChange={chooseFilter} options={filters.map(([value, label]) => ({
          value, label, detail: String(counts[value]), accessibilityLabel: `筛选${label}`,
          accessibilityHint: `共 ${counts[value]} 条记录`,
        }))} />
      </Reveal>
      {groups.length ? groups.map(([date, items], groupIndex) => (
        <Reveal key={filter + "-" + date} index={groupIndex + 2}>
          <View style={st.groupHead}>
            <View style={st.groupDot} />
            <Text style={st.groupTitle}>{dayHeading(date)}</Text>
            <View style={st.groupRule} />
            <Text style={st.groupCount}>{items.length} 条</Text>
          </View>
        <Card padded={false} style={st.entriesCard}>
          {items.map((r, index) => {
            const tone = moduleTone[r.kind];
            return (
              <View key={`${r.kind}-${r.id}`} style={[st.row, index > 0 && st.rowLine]}>
                <PressScale
                  testID={r.kind === "weight" ? `weight-record-${r.id}` : undefined}
                  accessibilityRole="button"
                  accessibilityLabel={r.kind === "weight" ? `编辑体重记录 ${r.title}，${r.date} ${r.detail}` : undefined}
                  style={st.rowMain}
                  scaleTo={0.98}
                  onPress={() => onEdit(r.kind, r.id)}
                >
                  {r.imageUri ? (
                    <Image source={{ uri: r.imageUri }} style={st.thumb} />
                  ) : (
                    <ModuleIconBadge kind={r.kind} size={44} iconSize={20} />
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={st.rowTitleLine}>
                      <View style={[st.swatch, { backgroundColor: tone.hue }]} />
                      <Text style={[st.rowTitle, r.kind === "weight" && { color: tone.text }]} numberOfLines={1}>{r.title}</Text>
                    </View>
                    <Text style={st.rowDetail} numberOfLines={1}>{r.detail}</Text>
                  </View>
                </PressScale>
                {r.kind === "meal" && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onAi(r.id)}
                    style={({ pressed }) => [st.action, st.mealAction, pressed && base.pressed]}
                    accessibilityLabel="请求饮食分析"
                  >
                    <Ionicons name="sparkles-outline" size={17} color={color.mealText} />
                  </Pressable>
                )}
                <Pressable
                  testID={r.kind === "weight" ? `weight-delete-${r.id}` : undefined}
                  accessibilityRole="button"
                  onPress={() => onDelete(r.kind, r.id)}
                  style={({ pressed }) => [st.action, pressed && base.pressed]}
                  accessibilityLabel="删除记录"
                  accessibilityHint={`删除${tone.name}记录：${r.title}`}
                >
                  <Ionicons name="trash-outline" size={17} color={color.inkSoft} />
                </Pressable>
              </View>
            );
          })}
        </Card>
        </Reveal>
      )) : (
        <Reveal key={"empty-" + filter} index={2}>
        <Card style={st.empty}>
          {filter === "all" ? <View style={st.emptyIcon}>
            <Ionicons name="albums-outline" size={22} color={color.inkSoft} />
          </View> : <ModuleIconBadge kind={filter} size={48} iconSize={24} />}
          <Text style={type.heading}>暂无记录</Text>
          <Text style={[type.bodySoft, { textAlign: "center" }]}>
            {filter === "all" ? "在“今天”页记下第一餐、一次训练或一晚睡眠。" : `还没有${moduleTone[filter].name}记录。`}
          </Text>
        </Card>
        </Reveal>
      )}
      {visible.length > visibleCount && <PressScale testID="records-load-more" accessibilityRole="button"
        accessibilityLabel={`加载更多记录，剩余 ${visible.length - visibleCount} 条`}
        onPress={() => setVisibleCount((count) => count + PAGE_SIZE)} style={st.loadMore}>
        <Text style={st.loadMoreText}>加载更多</Text>
        <Ionicons name="chevron-down" size={16} color={color.ink} />
      </PressScale>}
      <Reveal index={Math.min(groups.length + 2, 8)}>
      <Card style={st.summaryCard}>
        <SectionHeader title="每日摘要" />
        <SummaryVersions summaries={data.summaries} onDelete={onDeleteSummary} />
      </Card>
      </Reveal>

    </ScrollView>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  screen: { gap: 14 },
  back: {
    alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44,
    paddingLeft: space.sm, paddingRight: space.md, marginBottom: space.sm, borderRadius: radius.pill,
    backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line,
  },
  backText: { ...type.label },
  title: { ...type.display, marginTop: space.xs },
  entriesCard: { paddingVertical: space.sm, paddingHorizontal: space.lg, backgroundColor: color.glassSurface },
  groupHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8, paddingHorizontal: 4 },
  groupDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.primary },
  groupRule: { flex: 1, height: 1, backgroundColor: color.line },
  groupTitle: { ...type.label },
  groupCount: { ...type.small, ...type.numeric },
  row: { flexDirection: "row", alignItems: "center", marginHorizontal: -6 },
  rowLine: { borderTopWidth: 1, borderTopColor: color.line },
  rowMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 64, paddingHorizontal: 6 },
  rowTitleLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 7, height: 7, borderRadius: 2 },
  rowTitle: { ...type.label, ...type.numeric, flex: 1, minWidth: 0 },
  rowDetail: { ...type.small, ...type.numeric, marginTop: 2 },
  thumb: { width: 44, height: 44, borderRadius: radius.badge, backgroundColor: color.mealSurface, borderWidth: 1, borderColor: color.mealBorder },
  action: {
    width: 44, height: 44, borderRadius: radius.input, alignItems: "center", justifyContent: "center",
    backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line, marginLeft: 6,
  },
  mealAction: { borderRadius: radius.pill, backgroundColor: color.mealSurface, borderColor: color.mealBorder },
  empty: { alignItems: "center", gap: space.sm, paddingVertical: space.xxl, paddingHorizontal: space.xl, backgroundColor: color.glassSurface },
  emptyIcon: { width: 48, height: 48, borderRadius: radius.badge, backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line, alignItems: "center", justifyContent: "center" },
  summaryCard: { gap: space.sm, backgroundColor: color.glassSurface },
  loadMore: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, borderWidth: 1, borderColor: color.lineStrong, borderRadius: radius.input, backgroundColor: color.softSurface },
  loadMoreText: { ...type.label, color: color.ink },

});
