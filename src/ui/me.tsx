import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AppData, Goal, WorkoutTemplate } from "../types";
import { recordLocalDate } from "../domain";
import { ModuleIconBadge, ModuleSurface } from "./atmosphere";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { Card, SectionHeader } from "./components";
import { PressScale, Reveal } from "./motion";
import { ProfileHealthPanel } from "./profile-health";
import { profileAgeReference } from "../profile-health";
import { latestWeightRecord } from "../weight-records";
import { timeLabel } from "./format";
import { formatWeight, formatWeightNumber, weightUnitLabel } from "../weight-unit";
import { usePreferences } from "./preferences-provider";
import type { Kind } from "./app-types";
import { confirmAction, errorText } from "./format";
import { useBaseStyles } from "./components";

const goalLabels: Record<Goal, string> = {
  health: "保持健康",
  "fat-loss": "减脂",
  "muscle-gain": "增肌",
};

function latestDate(records: Parameters<typeof recordLocalDate>[0][]) {
  let latest = "";
  for (const record of records) {
    const date = recordLocalDate(record);
    if (date > latest) latest = date;
  }
  return latest;
}

function WorkoutTemplateRow({ template, onRenameTemplate, onDeleteTemplate }: {
  template: WorkoutTemplate;
  onRenameTemplate?: (id: string, name: string) => Promise<void> | void;
  onDeleteTemplate?: (id: string) => Promise<void> | void;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const base = useBaseStyles();
  const [name, setName] = useState(template.name);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => setName(template.name), [template.name]);

  const save = async () => {
    if (!onRenameTemplate) return;
    const nextName = name.trim();
    setSaving(true);
    setError("");
    try {
      await onRenameTemplate(template.id, nextName);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (!onDeleteTemplate) return;
    confirmAction("删除训练模板？", `“${template.name}”将从本机模板列表移除。`, "删除", () => {
      void (async () => {
        try {
          await onDeleteTemplate(template.id);
        } catch (caught) {
          setError(errorText(caught));
        }
      })();
    }, true);
  };

  return <View style={st.templateRow}>
    <View style={st.templateEditor}>
      <TextInput accessibilityLabel="训练模板名称" value={name} onChangeText={setName} editable={Boolean(onRenameTemplate) && !saving}
        returnKeyType="done" onSubmitEditing={() => { void save(); }} style={st.templateInput} />
      <Text style={st.templateDetail}>{template.exercises.length} 个动作 · {template.exercises.map((exercise) => exercise.name).join("、")}</Text>
      {Boolean(error) && <Text style={st.templateError} accessibilityRole="alert">{error}</Text>}
    </View>
    <PressScale accessibilityRole="button" accessibilityLabel={`保存模板名称：${template.name}`} disabled={!onRenameTemplate || saving || !name.trim()}
      onPress={() => { void save(); }} style={[st.templateAction, (!onRenameTemplate || saving || !name.trim()) && base.dim]}>
      <Ionicons name="checkmark" size={19} color={color.primary} />
    </PressScale>
    <PressScale accessibilityRole="button" accessibilityLabel={`删除训练模板：${template.name}`} disabled={!onDeleteTemplate}
      onPress={remove} style={[st.templateAction, !onDeleteTemplate && base.dim]}>
      <Ionicons name="trash-outline" size={18} color={color.danger} />
    </PressScale>
  </View>;
}

export function Me({
  data,
  contentStyle,
  onProfile,
  onRecords,
  onModuleHistory,
  onOpenWeight,
  scrollRef,
  onOpenWeightHistory,
  onRenameTemplate,
  onDeleteTemplate,
}: {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  onProfile: () => void;
  onRecords: () => void;
  onModuleHistory: (kind: Kind) => void;
  onOpenWeight: (id?: string) => void;
  scrollRef?: React.RefObject<ScrollView | null>;
  onOpenWeightHistory?: () => void;
  onRenameTemplate?: (id: string, name: string) => Promise<void> | void;
  onDeleteTemplate?: (id: string) => Promise<void> | void;
}) {
  const { color, moduleTone } = useTheme();
  const weightTone = moduleTone.weight;
  const st = useThemedStyles(createStyles);
  const { weightUnit } = usePreferences();
  const p = data.profile;
  const weights = data.weights ?? [];
  const recentWeight = latestWeightRecord(weights);
  const total = data.meals.length + data.trainings.length + data.sleeps.length + weights.length;
  const latest = latestDate([...data.meals, ...data.trainings, ...data.sleeps, ...weights]);
  const modules: Array<[Kind, number]> = [
    ["meal", data.meals.length],
    ["training", data.trainings.length],
    ["sleep", data.sleeps.length],
  ];
  const templateCount = data.workoutTemplates?.length ?? 0;
  return (
    <ScrollView ref={scrollRef} contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0} onceKey="me-heading">
        <Text accessibilityRole="header" style={st.title}>我的</Text>
        <Text style={st.intro}>目标和资料只影响后续建议，不会改写已有记录。</Text>
      </Reveal>
      <Reveal index={1} onceKey="me-profile">
        <PressScale accessibilityRole="button" onPress={onProfile} scaleTo={0.98}>
          <Card style={st.profileCard}>
            <View style={st.profileTop}>
              <View style={st.profileAvatar}>
                <Ionicons name="person" size={22} color={color.onPrimary} />
              </View>
              <View style={st.flexText}>
                <Text style={st.statLabel}>当前目标</Text>
                <Text style={st.profileGoal}>{p.goal ? goalLabels[p.goal] : "尚未设置目标"}</Text>
              </View>
            </View>
            <Text testID="profile-demographics" style={st.demographics}>
              {`性别：${p.sex === "male" ? "男" : p.sex === "female" ? "女" : "未填写"} · 年龄：${p.ageYears === undefined ? "未填写" : `${p.ageYears} 岁`}`}
            </Text>
            <Text testID="profile-age-group" style={st.ageGroup}>
              {`年龄分组：${profileAgeReference(p.ageYears).label}`}
            </Text>
            <View style={st.stats}>
              {[
                ["身高", p.heightCm ? `${p.heightCm}` : "—", "cm"],
                ["体重", p.weightKg ? formatWeightNumber(p.weightKg, weightUnit) : "—", weightUnitLabel(weightUnit)],
                ["热量目标", p.calorieTarget ? `${p.calorieTarget}` : "—", "kcal/日"],
              ].map(([label, value, unit]) => (
                <View key={label} style={st.stat}>
                  <Text style={st.statLabel}>{label}</Text>
                  <Text style={st.statValue}>{value}</Text>
                  <Text style={st.statUnit}>{value === "—" ? "未填写" : unit}</Text>
                </View>
              ))}
            </View>
            <Text style={st.targetSource}>{p.calorieTargetSource === "recommended" ? "热量目标 · 自动起始建议" : p.calorieTarget ? "热量目标 · 手动填写" : p.calorieTargetSource === "manual" ? "热量目标 · 手动留空" : "热量目标 · 尚未填写"}</Text>
            <View style={[st.action, st.profileEdit]}>
              <Text style={st.actionText}>修改目标与资料</Text>
              <Ionicons name="chevron-forward" size={16} color={color.onPrimary} />
            </View>
          </Card>
        </PressScale>
      </Reveal>
      <Reveal index={2} onceKey="me-health">
        <ProfileHealthPanel profile={p} />
      </Reveal>
      <Reveal index={3} onceKey="me-weight">
        <ModuleSurface kind="weight" testID="me-weight" style={st.weightCard}>
          <Text style={[st.weightHeading, { color: weightTone.text }]}>体重</Text>
          {recentWeight ? <PressScale testID="me-weight-latest" accessibilityRole="button"
            accessibilityLabel={`编辑最近体重记录，${formatWeight(recentWeight.weightKg, weightUnit)}`}
            accessibilityHint={`测量于 ${recordLocalDate(recentWeight)} ${timeLabel(recentWeight.occurredAt)}`}
            onPress={() => onOpenWeight(recentWeight.id)} style={st.weightLatestLine}>
            <Text style={[st.weightValue, { color: weightTone.text }]}>{formatWeightNumber(recentWeight.weightKg, weightUnit)}<Text style={st.weightUnit}> {weightUnitLabel(weightUnit)}</Text></Text>
            <Text style={st.recordsDetail}>{recordLocalDate(recentWeight)}</Text>
          </PressScale> : <Text style={st.recordsDetail}>暂无测量</Text>}
          <PressScale testID="me-weight-history" accessibilityRole="button" accessibilityLabel="查看体重历史"
            accessibilityState={{ disabled: !onOpenWeightHistory }} disabled={!onOpenWeightHistory} onPress={() => onOpenWeightHistory?.()}
            style={[st.weightAction, st.weightActionSecondary, !onOpenWeightHistory && st.weightActionDisabled]}>
            <Ionicons name="time-outline" size={17} color={weightTone.text} /><Text style={[st.weightActionText, { color: weightTone.text }]}>历史</Text>
          </PressScale>
          <PressScale testID="me-weight-add" accessibilityRole="button" accessibilityLabel="记体重"
            accessibilityHint={weightUnit === "kg" ? "记录测量时间、公斤数和可选备注" : `记录测量时间、${weightUnitLabel(weightUnit)}数和可选备注`}
            onPress={() => onOpenWeight()} scaleTo={0.96} style={[st.weightAction, st.weightActionPrimary]}>
            <Ionicons name="add" size={18} color={color.onPrimary} /><Text style={st.actionText}>记体重</Text>
          </PressScale>
        </ModuleSurface>
      </Reveal>
      <Reveal index={4} onceKey="me-templates">
        <Card testID="me-templates" style={st.templates}>
          <SectionHeader title="训练模板管理" subtitle={`${templateCount} 套整套训练`} />
          {templateCount ? data.workoutTemplates!.map((template) => <WorkoutTemplateRow key={template.id} template={template}
            onRenameTemplate={onRenameTemplate} onDeleteTemplate={onDeleteTemplate} />)
            : <Text style={st.recordsDetail}>还没有整套训练模板。</Text>}
          <Text style={st.templateNote}>若恢复包含旧模板的备份文件，已删除模板可能随备份重新合并。</Text>
        </Card>
      </Reveal>
      <Reveal index={5} onceKey="me-records">
        <Card style={st.records}>
          <SectionHeader title="我的记录" />
          <View style={st.recordTiles}>
            {modules.map(([kind, count]) => {
              const tone = moduleTone[kind];
              return (
                <PressScale
                  key={kind}
                  testID={`module-history-${kind}`}
                  accessibilityRole="button"
                  accessibilityLabel={`查看${tone.name}历史`}
                  accessibilityHint={`共 ${count} 条${tone.name}记录`}
                  onPress={() => onModuleHistory(kind)}
                  scaleTo={0.96}
                  style={st.recordTile}
                >
                  <ModuleSurface kind={kind} style={st.recordSurface}>
                    <ModuleIconBadge kind={kind} size={30} iconSize={15} />
                    <Text style={[st.recordCount, { color: tone.text }]}>{count}</Text>
                    <Text style={st.recordLabel}>{tone.name}</Text>
                  </ModuleSurface>
                </PressScale>
              );
            })}
          </View>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="全部记录"
            accessibilityHint="按日期查看、编辑或删除所有记录"
            onPress={onRecords}
            scaleTo={0.98}
            style={st.recordsFoot}
          >
            <View style={st.flexText}>
              <Text style={st.recordsTitle}>全部记录</Text>
              <Text style={st.recordsDetail} numberOfLines={1}>
                {total ? `共 ${total} 条 · 最近 ${latest}${templateCount ? ` · ${templateCount} 个训练模板` : ""}` : "还没有记录，从今天页开始记一笔"}
              </Text>
            </View>
            <View style={st.recordsGo}>
              <Ionicons name="arrow-forward" size={16} color={color.onPrimary} />
            </View>
          </PressScale>
        </Card>
      </Reveal>
      <View style={st.privacy}>
        <Ionicons name="lock-closed" size={14} color={color.inkFaint} />
        <Text style={st.privacyText}>资料与记录只保存在本机。外观、AI 与备份在“设置”中管理。</Text>
      </View>
    </ScrollView>
  );
}

function createStyles({ color, type }: ThemeTokens) {
  return StyleSheet.create({
    screen: { gap: space.lg },
    title: { ...type.display },
    intro: { ...type.bodySoft, marginTop: space.xs },
    flexText: { flex: 1, minWidth: 0 },
    profileCard: { backgroundColor: color.glassSurface },
    profileTop: { flexDirection: "row", alignItems: "center", gap: space.md },
    profileAvatar: { width: 48, height: 48, borderRadius: radius.badge, backgroundColor: color.primary, alignItems: "center", justifyContent: "center" },
    profileGoal: { ...type.title },
    demographics: { ...type.bodySoft, marginTop: space.md },
    ageGroup: { ...type.small },
    stats: { flexDirection: "row", gap: space.sm, marginTop: space.md },
    stat: { flex: 1, minWidth: 0, backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line, borderRadius: radius.inner, paddingVertical: space.md, paddingHorizontal: space.sm },
    statLabel: { ...type.small },
    statValue: { ...type.heading, ...type.numeric, marginTop: space.xs },
    statUnit: { ...type.small },
    targetSource: { ...type.small, marginTop: space.sm },
    profileEdit: { alignSelf: "flex-start", marginTop: space.md },
    weightCard: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm },
    weightHeading: { ...type.label },
    weightLatestLine: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center" },
    weightAction: { minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, flexShrink: 0 },
    weightActionText: { ...type.small, color: color.ink },
    weightActionPrimary: { backgroundColor: color.primary },
    weightActionSecondary: { backgroundColor: color.glassSurface, borderWidth: 1, borderColor: color.glassBorder },
    weightActionDisabled: { opacity: 0.55 },
    action: { minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs, backgroundColor: color.primary },
    actionText: { ...type.label, color: color.onPrimary },
    weightInset: { padding: space.md, borderRadius: radius.inner, backgroundColor: color.glassSurface, borderWidth: 1, borderColor: color.glassBorder },
    weightRecent: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 76 },
    weightValue: { ...type.reading },
    weightUnit: { ...type.label, color: color.inkSoft },
    weightHint: { ...type.small, marginTop: space.xs },
    records: { gap: space.md, backgroundColor: color.glassSurface },
    templates: { gap: space.sm, backgroundColor: color.glassSurface },
    templateRow: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: color.line },
    templateEditor: { flex: 1, minWidth: 0 },
    templateInput: { ...type.label, minHeight: 44, borderWidth: 1, borderColor: color.inputBorder, borderRadius: radius.input, backgroundColor: color.surface, paddingHorizontal: space.sm },
    templateDetail: { ...type.small, marginTop: space.xs },
    templateError: { ...type.small, color: color.danger, marginTop: space.xs },
    templateAction: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: color.line, borderRadius: radius.input, backgroundColor: color.surface },
    templateNote: { ...type.small, marginTop: space.xs },
    recordTiles: { flexDirection: "row", gap: space.sm },
    recordTile: { flex: 1, minWidth: 0 },
    recordSurface: { flex: 1, borderRadius: radius.inner, padding: space.md, gap: space.xs },
    recordCount: { ...type.title, ...type.numeric },
    recordLabel: { ...type.small },
    recordsFoot: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 52, padding: space.sm, borderWidth: 1, borderColor: color.line, borderRadius: radius.inner, backgroundColor: color.softSurface },
    recordsTitle: { ...type.label },
    recordsDetail: { ...type.small, ...type.numeric },
    recordsGo: { width: 34, height: 34, borderRadius: radius.pill, backgroundColor: color.primary, alignItems: "center", justifyContent: "center" },
    privacy: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, marginTop: space.sm, paddingHorizontal: space.xs },
    privacyText: { ...type.small, textAlign: "center", flexShrink: 1 },
  });
}
