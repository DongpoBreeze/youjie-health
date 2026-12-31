import React, { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Platform, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ProjectionProfile } from "../profile-health";
import type { MealRecord } from "../types";
import {
  calculateWeightProjection, formatProjectionRates, isProjectionWindowDays,
  type Band, type DayIssue, type ProjectionResult, type ProjectionWindow, type StopReason,
} from "../weight-projection";
import { formatWeightNumber, weightUnitLabel, type WeightDisplayUnit } from "../weight-unit";
import { Card } from "./components";
import { PressScale, Reveal } from "./motion";
import { usePreferences } from "./preferences-provider";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";

const quickChoices = ["auto", 1, 2, 3, 7, 30] as const;
const dayIssueLabels: Record<DayIssue | "before-first" | "blank", string> = {
  "before-first": "开始记录前",
  blank: "未记饮食",
  "invalid-intake": "热量或单位待核对",
  "missing-kcal": "餐食缺少热量",
  "partial-intake": "菜品或实际摄入不完整",
  unreviewed: "常规份量待核对",
  "zero-only": "只记了零热量项目",
};

const statusLabels: Record<Exclude<StopReason, "window-empty">, string> = {
  minor: "未成年阶段暂不提供体重变化推算。",
  "older-adult": "65 岁及以上暂不提供此项成人推算。",
  "invalid-age": "请在「我的」核对年龄后查看推算。",
  "missing-body": "补充身高和体重后，可估算维持消耗。",
  "invalid-body": "请核对身高和体重的数值与单位。",
  "body-out-of-range": "当前身体资料超出本模型适用范围。",
  "maintenance-out-of-range": "估算维持消耗超出本功能参考范围，暂不推算。",
  "no-meals": "记下第一餐后，这里会显示饮食趋势。",
  "no-valid-dates": "饮食日期需要核对，暂时无法选取样本。",
  "missing-kcal": "窗口内的餐食缺少热量，补全后再推算。",
  "partial-intake": "有餐食只算了部分菜品或照片整份，补全实际摄入后再推算。",
  unreviewed: "窗口内含待核对的常规份量，核对克数后再推算。",
  "zero-only": "只记了零热量项目，暂无法估算全天摄入。",
  "invalid-intake": "记录的热量或单位需要核对，暂不显示变化量。",
  "large-gap": "已记录摄入与估算维持消耗相差较大，请核对记录后再看。",
  "invalid-clock": "请核对设备日期后再看。",
  "invalid-window": "统计窗口应为 1–30 天的整数。",
};

function statusMessage(result: Extract<ProjectionResult, { state: "unavailable" }>): string {
  if (result.reason === "window-empty") {
    const days = result.coverage?.windowDays ?? 1;
    return `截至昨日，近 ${days} 天没有饮食记录。${days < 30 ? "可调整统计窗口。" : "今天的记录明天计入。"}`;
  }
  if (result.reason === "no-meals" && result.maintenance?.state === "unavailable" && result.maintenance.reason === "missing-body") {
    return "记下一餐并补充身高、体重后，即可查看。";
  }
  return statusLabels[result.reason];
}

function energyLabel(value: number, signed = false): string {
  const amount = Number(Math.abs(value).toFixed(1));
  const sign = amount === 0 ? "" : value < 0 ? "−" : signed ? "+" : "";
  return sign + amount;
}

function energyRange({ min, max }: Band, signed = false): string {
  return min === max ? energyLabel(min, signed) : `${energyLabel(min, signed)}～${energyLabel(max, signed)}`;
}

function ProjectionBasis({ result, rates, weightUnit }: {
  result: ProjectionResult;
  rates: ReturnType<typeof formatProjectionRates> | null;
  weightUnit: WeightDisplayUnit;
}) {
  const st = useThemedStyles(createStyles);
  const { coverage, maintenance, meanIntakeKcal } = result;
  const gap = result.state === "estimate" || result.reason === "large-gap" ? result.dailyGapKcal : null;
  return (
    <View testID="today-projection-basis" style={st.basis}>
      <Text accessibilityRole="header" style={st.label}>推算依据</Text>
      {coverage && <>
        <Text style={st.detail}>取样日期 {coverage.from}{coverage.from !== coverage.through && ` 至 ${coverage.through}`}</Text>
        <Text style={st.detail}>计入日期 {coverage.includedDates.length ? coverage.includedDates.join("、") : "无"}</Text>
        {coverage.singleMealDays > 0 && <Text style={st.detail}>其中 {coverage.singleMealDays} 天仅记一餐</Text>}
        {coverage.omitted.map(({ date, primary, issues }) => (
          <Text key={date} style={st.detail}>
            {`未计入 ${date} · ${(issues.length ? issues : [primary]).map((issue) => dayIssueLabels[issue]).join("、")}`}
          </Text>
        ))}
        {coverage.invalidDateRecords > 0 && <Text style={st.detail}>无法归日 · 跳过 {coverage.invalidDateRecords} 条餐食记录</Text>}
      </>}
      {meanIntakeKcal && <Text style={st.detail}>日均摄入 {energyRange(meanIntakeKcal)} kcal/日</Text>}
      {maintenance?.state === "available" && <Text style={st.detail}>估算维持消耗 {energyLabel(maintenance.kcalPerDay)} kcal/日（资料体重 × 30）</Text>}
      {gap && <Text style={st.detail}>每日能量差 {energyRange(gap, true)} kcal/日</Text>}
      {result.state === "estimate" && <Text style={st.detail}>
        当前参考体重 {formatWeightNumber(result.baseWeightKg, weightUnit, 1)} {weightUnitLabel(weightUnit)}
      </Text>}
      {rates && <>
        <Text testID="today-projection-weight-range" style={st.detail}>30 天后按记录区间推算 {rates.projectedWeightRange}</Text>
        <Text testID="today-projection-month-range" style={st.detail}>30 天按记录区间推算 {rates.monthRange}</Text>
        <Text testID="today-projection-week-range" style={st.detail}>每周按记录区间推算 {rates.weekRange}</Text>
      </>}
      <Text style={st.basisNote}>按能量差推算的理论趋势，非精确体重预测。</Text>
    </View>
  );
}

export function WeightProjectionCard({ profile, meals, asOf, onProfile, onCompleteMeal, primaryReviewMealId }: {
  profile: ProjectionProfile;
  meals: readonly MealRecord[];
  asOf: Date;
  onProfile: () => void;
  onCompleteMeal: (id: string) => void;
  primaryReviewMealId?: string;
}) {
  const {
    projectionWindow, setProjectionWindow, projectionWindowSaveFailed, preferencesReady, weightUnit,
  } = usePreferences();
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const largeText = useWindowDimensions().fontScale > 1.25;
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [customDays, setCustomDays] = useState("");
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null);
  const announceSelection = useRef(false);

  const result = useMemo(() => preferencesReady ? calculateWeightProjection({ profile, meals, asOf, window: projectionWindow }) : null,
    [preferencesReady, profile, meals, asOf, projectionWindow]);
  const coverage = result?.coverage;
  const days = coverage?.windowDays ?? (projectionWindow.mode === "manual" ? projectionWindow.days : 1);
  const windowLabel = `${projectionWindow.mode === "auto" ? "自动 · " : ""}近 ${days} 天`;
  const sample = coverage
    ? `${coverage.basis === "today-preview" ? "今日暂估" : "截至昨日"} · 计入 ${coverage.includedDates.length}/${days} 天`
    : "";
  const rates = result?.state === "estimate" ? formatProjectionRates(result, weightUnit) : null;
  const status = result?.state === "unavailable" ? statusMessage(result) : "";
  const spoken = [rates?.spoken ?? status, sample].filter(Boolean).join("。");

  useEffect(() => {
    if (!announceSelection.current || !spoken) return;
    announceSelection.current = false;
    if (Platform.OS === "web") {
      setAnnouncement((previous) => ({ id: (previous?.id ?? 0) + 1, text: spoken }));
    } else {
      AccessibilityInfo.announceForAccessibility(spoken);
    }
  }, [projectionWindow, spoken]);

  function closeCustom() {
    setEditing(false);
    setCustomDays("");
  }

  function selectWindow(next: ProjectionWindow) {
    announceSelection.current = true;
    void setProjectionWindow(next);
    closeCustom();
  }

  const customInput = customDays.trim();
  const parsedDays = /^\d+$/.test(customInput) ? Number(customInput) : NaN;
  const validDays = isProjectionWindowDays(parsedDays);
  const definite = result?.state === "estimate" && (result.direction === "down" || result.direction === "up");
  const uncertain = result?.state === "estimate" && result.direction === "uncertain";
  const todayPreview = coverage?.basis === "today-preview"
    && result?.maintenance?.state === "available"
    && (coverage.includedDates.length > 0 || coverage.omitted.some(({ issues }) => issues.length > 0));
  const estimateNotes = result?.state === "estimate" ? [
    result.coverage.includedDates.length === 1 ? "仅按 1 天记录推算" : null,
    result.maintenance.ageBasis === "assumed-adult" ? "年龄未填，按一般成人粗估" : null,
  ].filter(Boolean).join(" · ") : "";
  const profileActionReason = result?.state !== "unavailable" ? null
    : result.reason === "missing-body" || result.reason === "invalid-body" || result.reason === "invalid-age" ? result.reason
      : result.reason === "no-meals" && result.maintenance?.state === "unavailable"
        && (result.maintenance.reason === "missing-body" || result.maintenance.reason === "invalid-body" || result.maintenance.reason === "invalid-age")
        ? result.maintenance.reason : null;
  const reviewMealId = result?.unreviewedMealId
    && (result.state === "estimate" || result.reason === "unreviewed")
    ? result.unreviewedMealId : undefined;

  if (result?.state === "unavailable" && (result.reason === "minor" || result.reason === "older-adult")) return null;

  return (
    <Reveal index={2} onceKey="today-projection">
      <Card testID="today-projection" style={st.card}>
        <View style={[st.header, largeText && st.stackedHeader]}>
          <Text accessibilityRole="header" style={st.title}>体重变化推算</Text>
          {preferencesReady && <PressScale
            testID="today-projection-window"
            accessibilityRole="button"
            accessibilityLabel={`统计窗口，${projectionWindow.mode === "manual" ? "手动 · " : ""}${windowLabel}${coverage?.basis === "through-yesterday" ? "，截至昨日" : ""}`}
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            onPress={() => { if (expanded) closeCustom(); setExpanded(!expanded); }}
            style={[st.pill, expanded && st.pillExpanded]}
          >
            <Text style={st.windowText}>{windowLabel}</Text>
            <Ionicons aria-hidden name={expanded ? "chevron-up" : "chevron-down"} size={14} color={color.weightText} />
          </PressScale>}
        </View>
        {!result && <Text style={st.detail}>正在读取本机偏好…</Text>}
        {rates && <View testID="today-projection-rates" accessible role={Platform.OS === "web" ? "group" : undefined}
          accessibilityLabel={rates.spoken} style={st.rates}>
          <View style={[st.ratesChange, largeText && st.stackedRates]}>
            <View aria-hidden style={st.rateColumn}>
              <Text style={st.columnLabel}>未来 30 天</Text>
              <Text testID="today-projection-month" style={definite ? st.definiteReading : st.summaryReading}>{rates.month}</Text>
              {uncertain && <Text style={st.monthRange}>{rates.monthRange}</Text>}
            </View>
            <View aria-hidden style={[st.separator, largeText && st.stackedSeparator]} />
            <View style={st.rateColumn}>
              <Text style={st.columnLabel}>30 天后估算</Text>
              <Text testID="today-projection-weight" style={[st.projectedWeightValue, uncertain && st.projectedWeightRange]}>
                {rates.projectedWeight}
              </Text>
            </View>
          </View>
        </View>}
        {status !== "" && <Text testID="today-projection-status" style={st.status}>{status}</Text>}
        {reviewMealId && reviewMealId !== primaryReviewMealId && (
          <PressScale testID="today-projection-review-action" accessibilityRole="button"
            onPress={() => onCompleteMeal(reviewMealId)} style={st.action}>
            <Text style={st.pillLabel}>去核对克数</Text>
            <Ionicons aria-hidden name="chevron-forward" size={14} color={color.weightText} />
          </PressScale>
        )}
        {profileActionReason && <PressScale testID="today-projection-profile-action" accessibilityRole="button" onPress={onProfile} style={st.action}>
          <Text style={st.pillLabel}>{profileActionReason === "missing-body" ? "补充资料" : "去核对资料"}</Text>
          <Ionicons aria-hidden name="chevron-forward" size={14} color={color.weightText} />
        </PressScale>}
        {(rates || coverage || todayPreview || estimateNotes) && <View style={st.meta}>
          {(rates || coverage) && <View style={st.metaRow}>
            {rates && <Text testID="today-projection-week" style={st.metaText}>
              {definite ? `每周约 ${rates.week}` : rates.week}
            </Text>}
            {rates && coverage && <Text aria-hidden style={st.metaSeparator}>·</Text>}
            {coverage && <Text testID="today-projection-sample" style={st.metaText}>{sample}</Text>}
          </View>}
          {todayPreview && <Text testID="today-projection-note" style={st.metaNote}>仅基于今日已记录，晚饭后更准</Text>}
          {estimateNotes !== "" && <Text style={st.metaNote}>{estimateNotes}</Text>}
        </View>}
        {projectionWindowSaveFailed && <Text testID="today-projection-save-warning" accessibilityLiveRegion="polite" style={st.warning}>
          窗口仅本次生效，未能保存到本机
        </Text>}
        {expanded && result && (
          <View testID="today-projection-options" style={st.options}>
            <View accessibilityRole="radiogroup" accessibilityLabel="统计窗口快捷选项" style={st.choices}>
              {quickChoices.map((choice) => {
                const checked = choice === "auto" ? projectionWindow.mode === "auto"
                  : projectionWindow.mode === "manual" && projectionWindow.days === choice;
                return (
                  <PressScale key={choice} testID={`today-projection-choice-${choice}`}
                    accessibilityRole="radio" accessibilityState={{ checked }} aria-checked={checked}
                    onPress={() => selectWindow(choice === "auto" ? { mode: "auto" } : { mode: "manual", days: choice })}
                    style={[st.choice, largeText && st.wideChoice, checked && st.checked]}>
                    <Text style={[st.pillLabel, checked && st.checkedLabel]}>{choice === "auto" ? "自动" : `${choice} 天`}</Text>
                  </PressScale>
                );
              })}
            </View>
            <PressScale testID="today-projection-custom" accessibilityRole="button" accessibilityState={{ expanded: editing }} aria-expanded={editing}
              onPress={() => {
                if (editing) closeCustom();
                else {
                  const manualDays = projectionWindow.mode === "manual" ? projectionWindow.days : null;
                  setCustomDays(manualDays !== null && !quickChoices.some((choice) => choice === manualDays) ? String(manualDays) : "");
                  setEditing(true);
                }
              }} style={st.custom}>
              <Text style={st.pillLabel}>自定义天数</Text>
              <Ionicons aria-hidden name={editing ? "chevron-up" : "chevron-down"} size={14} color={color.weightText} />
            </PressScale>
            {editing && <View style={st.editor}>
              <TextInput
                autoFocus
                testID="today-projection-custom-input"
                accessibilityLabel="自定义统计天数"
                placeholder="1–30 天"
                placeholderTextColor={color.inkSoft}
                keyboardType="number-pad"
                returnKeyType="done"
                value={customDays}
                onChangeText={setCustomDays}
                onSubmitEditing={() => { if (validDays) selectWindow({ mode: "manual", days: parsedDays }); }}
                style={st.input}
              />
              {customInput && !validDays ? <Text style={st.warning}>请输入 1–30 的整数。</Text> : null}
              <View style={st.editorActions}>
                <PressScale testID="today-projection-apply" accessibilityRole="button" accessibilityState={{ disabled: !validDays }}
                  disabled={!validDays} onPress={() => selectWindow({ mode: "manual", days: parsedDays })}
                  style={[st.editorButton, st.checked, !validDays && st.disabled]}>
                  <Text style={st.checkedLabel}>应用</Text>
                </PressScale>
                <PressScale testID="today-projection-cancel" accessibilityRole="button" onPress={closeCustom} style={st.editorButton}>
                  <Text style={st.pillLabel}>取消</Text>
                </PressScale>
              </View>
            </View>}
            <ProjectionBasis result={result} rates={rates} weightUnit={weightUnit} />
          </View>
        )}
        {Platform.OS === "web" && <View testID="today-projection-announcement" accessibilityLiveRegion="polite" style={st.announcement}>
          {announcement && <Text key={announcement.id}>{announcement.text}</Text>}
        </View>}
      </Card>
    </Reveal>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  card: { gap: space.sm },
  header: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: space.sm },
  stackedHeader: { flexDirection: "column", alignItems: "flex-start" },
  title: { ...type.heading, maxWidth: "100%", flexShrink: 1 },
  pill: {
    minHeight: 44, minWidth: 44, maxWidth: "100%", flexShrink: 1, flexDirection: "row", alignItems: "center",
    gap: space.xs, paddingHorizontal: space.xs, paddingVertical: space.xs, backgroundColor: "transparent",
  },
  pillExpanded: { paddingHorizontal: space.sm, backgroundColor: color.weightTint, borderRadius: radius.pill },
  pillLabel: { ...type.label, ...type.numeric, color: color.weightText, fontWeight: "600", flexShrink: 1 },
  windowText: { ...type.numeric, color: color.weightText, fontSize: 13, lineHeight: 18, fontWeight: "600", flexShrink: 1 },
  rates: { gap: space.xs },
  ratesChange: {
    flexDirection: "row", alignItems: "stretch", gap: space.md,
  },
  stackedRates: { flexDirection: "column", alignItems: "stretch" },
  rateColumn: { flex: 1, minWidth: 0, gap: space.xs, alignItems: "flex-start" },
  separator: { width: 1, marginVertical: 2, backgroundColor: color.line },
  stackedSeparator: { height: 1, width: "100%", marginVertical: 0 },
  columnLabel: { ...type.numeric, fontSize: 12, lineHeight: 16, color: color.inkSoft, flexShrink: 1 },
  definiteReading: {
    ...type.numeric, fontSize: 24, lineHeight: 30, fontWeight: "700", letterSpacing: 0,
    color: color.weightText, flexShrink: 1, maxWidth: "100%",
    ...(Platform.OS === "web" && { whiteSpace: "normal" }),
  },
  summaryReading: {
    ...type.numeric, fontSize: 15, lineHeight: 21, fontWeight: "600", color: color.weightText,
    flexShrink: 1, maxWidth: "100%", ...(Platform.OS === "web" && { whiteSpace: "normal" }),
  },
  monthRange: {
    ...type.numeric, fontSize: 15, lineHeight: 21, fontWeight: "700", color: color.weightText,
    flexShrink: 1, maxWidth: "100%", ...(Platform.OS === "web" && { whiteSpace: "normal" }),
  },
  projectedWeightValue: {
    ...type.numeric, fontWeight: "700", color: color.ink, fontSize: 24, lineHeight: 30, letterSpacing: 0,
    flexShrink: 1, maxWidth: "100%", ...(Platform.OS === "web" && { whiteSpace: "normal" }),
  },
  projectedWeightRange: {
    fontSize: 15, lineHeight: 21, letterSpacing: 0,
  },
  meta: { gap: space.xs, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: color.line },
  metaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.xs, rowGap: 2 },
  metaText: {
    ...type.numeric, fontSize: 12, lineHeight: 18, color: color.inkSoft, flexShrink: 1,
    ...(Platform.OS === "web" && { whiteSpace: "normal" }),
  },
  metaSeparator: { ...type.numeric, fontSize: 12, lineHeight: 18, color: color.inkSoft },
  metaNote: {
    ...type.numeric, fontSize: 12, lineHeight: 18, color: color.inkFaint, flexShrink: 1,
    ...(Platform.OS === "web" && { whiteSpace: "normal" }),
  },
  detail: { ...type.small, ...type.numeric, ...(Platform.OS === "web" && { whiteSpace: "normal" }) },
  status: { ...type.bodySoft },
  warning: { ...type.small, color: color.danger },
  action: {
    minHeight: 44, minWidth: 44, maxWidth: "100%", alignSelf: "flex-start", flexDirection: "row", alignItems: "center",
    gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.inner, backgroundColor: color.softSurface,
  },
  options: { gap: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: color.line },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    flexBasis: "30%", flexGrow: 1, minWidth: 72, minHeight: 44, padding: space.xs, alignItems: "center", justifyContent: "center",
    borderRadius: radius.input, borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface,
  },
  wideChoice: { flexBasis: "45%" },
  checked: { backgroundColor: color.primaryContainer, borderColor: color.primary },
  checkedLabel: { ...type.label, ...type.numeric, color: color.onPrimaryContainer, textAlign: "center", flexShrink: 1 },
  custom: {
    minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: space.sm,
    gap: space.sm, borderRadius: radius.input, backgroundColor: color.softSurface,
  },
  editor: { gap: space.sm },
  input: {
    ...type.body, ...type.numeric, minHeight: 44, paddingVertical: space.sm, paddingHorizontal: space.md,
    borderRadius: radius.input, borderWidth: 1, borderColor: color.line, backgroundColor: color.surface,
  },
  editorActions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  editorButton: {
    flex: 1, minHeight: 44, minWidth: 64, padding: space.sm, alignItems: "center", justifyContent: "center",
    borderRadius: radius.input, borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface,
  },
  disabled: { opacity: 0.5 },
  basis: { gap: space.xs, padding: space.md, borderRadius: radius.inner, backgroundColor: color.softSurface },
  basisNote: { ...type.small, color: color.inkSoft, paddingTop: space.xs },
  label: { ...type.label, fontWeight: "600" },
  announcement: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
});
