import React, { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { AnalysisVersion, MealComponent, MealRecord, NutritionSource, NutrientRange } from "../types";
import { resolveStoredHouseholdMeasure } from "../../shared/nutrition.mjs";
import { createCorrectionSaveGate, fractionToPercent } from "../nutrition-correction";
import { buildMealReviewAnalysis, createEmptyMealReviewRow, createMealReviewRows, updateMealReviewRow, type MealReviewRow } from "../meal-review";
import { nutritionEstimateText, nutritionRows } from "../meal-review-refresh";
import type { MealNutritionRanges } from "../meal-nutrition-fields";
import { Banner, Card, Field, SectionHeader, SmallButton, useBaseStyles } from "./components";
import { errorText, localDateTime, nutritionRangeLabel } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import type { SaveNutritionCorrection } from "./app-types";

function Macro({ label, value, unit, nutrient }: { label: string; value: NutrientRange | null | undefined; unit: string; nutrient: "protein" | "carbs" | "fat" }) {
  const st = useThemedStyles(createStyles);
  const known = Boolean(value);
  return (
    <View style={st.macro}>
      <Text style={st.macroLabel}>{label}</Text>
      <Text style={[st.macroValue, !known && st.macroUnknown]}>{known ? `约 ${nutritionRangeLabel(value, nutrient)}` : "未知"}</Text>
      <Text style={st.macroUnit}>{known ? unit : "未估算"}</Text>
    </View>
  );
}

export function MealNutritionEstimateTiles({ ranges }: { ranges: MealNutritionRanges | null }) {
  const st = useThemedStyles(createStyles);
  return <View style={st.estimateTiles}>
    {nutritionRows.map(([key, label, unit]) => {
      const display = nutritionEstimateText(ranges?.[key] ?? null, key);
      return <View key={key} testID={`meal-nutrition-${key}`} style={st.estimateTile}>
        <Text style={st.estimateLabel}>{label}</Text>
        <Text style={st.estimateValue}>{display.estimate}<Text style={st.macroUnit}> {unit}</Text></Text>
        <Text style={st.estimateRange}>{display.range ? `估算范围 ${display.range} ${unit}` : display.estimate === "未知" ? "未填写" : "范围未展开"}</Text>
      </View>;
    })}
  </View>;
}

function referenceRange(value: number | NutrientRange | null | undefined): NutrientRange | null {
  if (typeof value === "number") return { min: value, max: value };
  return value ?? null;
}

function confidenceLabel(confidence: number | undefined) {
  if (confidence === undefined) return "未知";
  const level = confidence >= 0.8 ? "高" : confidence >= 0.55 ? "中" : "低";
  return `${level}（${Math.round(confidence * 100)}%）`;
}

function basisLabel(value: MealComponent["estimationBasis"] | MealComponent["estimateBasis"]) {
  const labels: Record<string, string> = {
    user_weight: "用户称重", visual_portion: "视觉份量估算", photo_serving: "照片整份",
    consumed_intake: "实际摄入", usda_exact: "USDA 食材数据", category_range: "通用类别区间", unknown: "估算依据未知",
  };
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return values.map((item) => labels[item] ?? item).join("、");
}

function cookingLabel(component: MealComponent) {
  return component.cookingMethod ?? component.preparation
    ?? (component.source?.provider !== "model" ? component.source?.preparation : undefined);
}

function nutritionSourceLabel(provider: NutritionSource["provider"]) {
  if (provider === "usda-fdc") return "USDA 食品数据库";
  if (provider === "local-category") return "本地通用类别区间";
  if (provider === "mixed") return "多来源营养参考";
  if (provider === "manual") return "手动记录";
  return "AI 每 100 g 估值";
}

function componentSourceLabel(component: MealComponent) {
  if (component.userNutritionPer100g !== undefined)
    return component.userNutritionPer100g === null ? "营养参考未知" : "用户填写的每 100 g 营养参考";
  const source = component.source;
  if (source?.provider === "model") return source.method === "category" ? "AI按类别近似估算" : "AI按典型配方估算";
  if (source?.provider === "usda-fdc") return "USDA 食品数据库";
  if (source?.provider === "local-category") return "本地通用类别区间";
  return "营养参考未知";
}

export function MealRecipeBasis({ component, outdated = false }: { component: MealComponent; outdated?: boolean }) {
  const base = useBaseStyles();
  const source = component.source;
  if (source?.provider !== "model" || (!source.recipeBasis && !source.assumptions?.length)) return null;
  const original = outdated || component.nutritionReferenceStale || component.userNutritionPer100g !== undefined;
  return <View>
    {original && <Text style={base.helper}>原 AI 营养参考的依据</Text>}
    {source.recipeBasis ? <Text style={base.helper}>配方依据：{source.recipeBasis}</Text> : null}
    {source.assumptions?.map((assumption, index) => <Text key={index} style={base.helper}>营养假设：{assumption}</Text>)}
  </View>;
}

/** Production compact rows show only dish, nutrition and quantity fields. */
export function MealNutritionReference({ component, compact = false, showRecipeBasis = false }: {
  component: MealComponent;
  compact?: boolean;
  showRecipeBasis?: boolean;
}) {
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const source = component.source;
  const per100 = component.userNutritionPer100g !== undefined ? component.userNutritionPer100g
    : component.nutritionReferenceStale ? null
      : source?.per100gRange ?? (source?.provider !== "model" ? source?.per100g : undefined);
  const measure = component.nutritionReferenceStale ? null : resolveStoredHouseholdMeasure(component);
  if (compact) {
    const label = source || component.userNutritionPer100g ? component.label : "待确认菜品";
    const cooking = cookingLabel(component);
    return <View style={st.referenceRow}>
      <Text style={st.referenceTitle}>{label}</Text>
      {cooking ? <Text style={base.helper}>做法：{cooking}</Text> : null}
      {per100 ? <Text style={base.helper}>
        每 100 g：热量 {nutritionRangeLabel(referenceRange(per100.calories), "calories", " kcal")} · 蛋白质 {nutritionRangeLabel(referenceRange(per100.protein), "protein", " g")} · 碳水 {nutritionRangeLabel(referenceRange(per100.carbs), "carbs", " g")} · 脂肪 {nutritionRangeLabel(referenceRange(per100.fat), "fat", " g")}
      </Text> : <Text style={base.helper}>每 100 g：—</Text>}
      {(source?.provider === "usda-fdc" || source?.provider === "local-category")
        && <Text style={base.helper}>来源：{componentSourceLabel(component)}</Text>}
      {measure ? <Text style={base.helper}>参考份数：{measure.label} ≈ {measure.grams} g</Text> : null}
      {component.userQuantity ? <Text style={base.helper}>{component.userQuantity.origin === 'estimated' ? '估计食用量' : '已填数量'}：{component.userQuantity.amount} {component.userQuantity.unit === "g" ? "g" : `× ${measure?.label ?? "家用单位"}`}</Text> : null}
      {showRecipeBasis && <MealRecipeBasis component={component} />}
    </View>;
  }
  return <View style={st.referenceRow}>
    <Text style={st.referenceTitle}>{component.label}</Text>
    <Text style={base.helper}>来源：{componentSourceLabel(component)}</Text>
    {source?.provider === "model" && component.userNutritionPer100g === undefined && <Text style={base.helper}>营养置信度：{confidenceLabel(source.confidence)}</Text>}
    {per100 ? <Text style={base.helper}>
      {source?.provider === "model" ? "每 100 g 可食用成品" : "每 100 g"}：热量 {nutritionRangeLabel(referenceRange(per100.calories), "calories", " kcal")} · 蛋白质 {nutritionRangeLabel(referenceRange(per100.protein), "protein", " g")} · 碳水 {nutritionRangeLabel(referenceRange(per100.carbs), "carbs", " g")} · 脂肪 {nutritionRangeLabel(referenceRange(per100.fat), "fat", " g")}
    </Text> : <Text style={base.helper}>营养参考未知，当前不计入小计。</Text>}
    {measure && <Text style={base.helper}>原记录换算：{measure.label} ≈ {measure.grams} g</Text>}
    {component.userQuantity && <Text style={base.helper}>{component.userQuantity.origin === 'estimated' ? '估计食用量' : '用户食用量'}：{component.userQuantity.amount} {component.userQuantity.unit === "g" ? "g" : `× ${measure?.label ?? "家用单位"}`}</Text>}
    {component.nutritionReferenceStale && component.userNutritionPer100g == null && <Text style={st.warn}>旧参考已失效：菜名或做法已修改，请补充新的每 100 g 参考。</Text>}
  </View>;
}

export function MealNutritionBasis({ component }: { component: MealComponent }) {
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const source = component.source;
  return <View style={st.component}>
    <Text style={st.componentText}>
      菜品：{component.label}{component.userQuantity ? ` · ${component.userQuantity.origin === 'estimated' ? '参考估计' : '用户填写'} ${component.userQuantity.amount} ${component.userQuantity.unit === "g" ? "g" : `× ${resolveStoredHouseholdMeasure(component)?.label ?? "家用单位"}`}` : " · 尚未填写数量"}
      {cookingLabel(component) ? ` · 烹调：${cookingLabel(component)}` : ""}
      {` · 识别置信度：${confidenceLabel(component.confidence)}`}
    </Text>
    <Text style={base.helper}>来源：{componentSourceLabel(component)}</Text>
    {source?.provider === "model" ? <>
      <Text style={base.helper}>营养置信度：{confidenceLabel(source.confidence)}</Text>
      <MealRecipeBasis component={component} />
      <Text style={base.helper}>生成模型：{source.model}{source.reasoningEffort ? ` · 推理强度 ${source.reasoningEffort}` : ""} · {localDateTime(source.generatedAt)}</Text>
    </> : <>
      <Text style={base.helper}>食用比例：{fractionToPercent(component.consumedFraction ?? component.eatenFraction ?? component.edibleFraction)}</Text>
      {basisLabel(component.estimationBasis ?? component.estimateBasis) ? <Text style={base.helper}>估算方式：{basisLabel(component.estimationBasis ?? component.estimateBasis)}</Text> : null}
      {source?.provider === "usda-fdc" && <Text style={base.helper}>USDA {source.fdcId ?? ""}{source.preparation ? ` · ${source.preparation}` : ""}</Text>}
    </>}
    {component.nutritionReferenceStale && <Text style={st.warn}>上述配方是修改前的旧依据，待重新分析。</Text>}
    {component.candidates?.length ? <Text style={base.helper}>识别候选：{component.candidates.map((candidate) => `${candidate.label}${candidate.confidence === undefined ? "" : ` ${Math.round(candidate.confidence * 100)}%`}`).join("、")}</Text> : null}
    {component.evidence?.map((evidence, index) => <Text key={index} style={base.helper}>识别依据：{typeof evidence === "string" ? evidence : evidence.text}</Text>)}
    {component.region && <Text style={base.helper}>照片区域：{[component.region.x, component.region.y, component.region.width, component.region.height].map((value) => Math.round(value * 100)).join("% / ")}%</Text>}
    {(component.uncertainty ?? []).map((warning, index) => <Text key={index} style={st.warn}>待确认：{warning}</Text>)}
  </View>;
}

export function MealAnalysisList({ meal, onSaveCorrection }: {
  meal: MealRecord;
  onSaveCorrection: SaveNutritionCorrection;
}) {
  const { type } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const [showHistory, setShowHistory] = useState(false);
  const [showRevisions, setShowRevisions] = useState(false);
  const [correctionBase, setCorrectionBase] = useState<AnalysisVersion | null>(null);
  const analyses = meal.analyses ?? [];
  const latest = analyses.filter((item) => item.sourceVersion === (meal.revision ?? 1)).at(-1);
  const previous = analyses.filter((item) => item.id !== latest?.id);
  return (
    <View style={st.wrap}>
      <View style={st.sectionHeader}><SectionHeader title="饮食分析" /></View>
      {!latest && (
        <Text style={base.helper}>
          {analyses.length
            ? "已修改原始记录，旧分析仅保留为历史版本。"
            : meal.estimate
              ? "手动营养值已保存，尚未请求 AI 分析。"
              : "还没有 AI 分析，摄入保持未知。"}
        </Text>
      )}
      {[...(latest ? [latest] : []), ...(showHistory ? previous : [])].map((item) => {
        const current = item.id === latest?.id;
        const a = item.analysis;
        const manualTotal = a.nutritionSource?.method === "manual-total-v1";
        const components = a.components ?? [];
        return (
          <Card key={item.id} testID={current ? "current-meal-analysis" : `meal-analysis-history-${item.id}`} style={[st.card, !current && st.cardOld]}>
            <Text style={st.cardTag}>{current ? manualTotal ? "营养值（手动修改）" : "饮食营养" : `历史营养 · 输入版本 ${item.sourceVersion}`}</Text>
            <Text style={st.kcalLine}>
              <Text style={st.kcalLabel}>{manualTotal ? "热量 " : "已填写菜品小计 · 热量 "}</Text>
              <Text style={[st.kcalValue, !a.calories && st.macroUnknown]}>{a.calories ? `约 ${nutritionRangeLabel(a.calories, "calories", " kcal")}` : manualTotal ? "未知" : "待填写菜品数量"}</Text>
            </Text>
            <View style={st.macros}>
              <Macro label={manualTotal ? "蛋白质" : "蛋白质小计"} value={a.protein} nutrient="protein" unit="g" />
              <Macro label={manualTotal ? "碳水" : "碳水小计"} value={a.carbs} nutrient="carbs" unit="g" />
              <Macro label={manualTotal ? "脂肪" : "脂肪小计"} value={a.fat} nutrient="fat" unit="g" />
            </View>
            {components.map((component, index) => <MealNutritionReference key={`reference-${item.id}-${index}`} component={component} compact showRecipeBasis />)}
            {!manualTotal && a.coverage?.missingQuantityLabels?.length ? <Text style={st.partial}>未计入菜品：{a.coverage.missingQuantityLabels.map((label) => label || "待确认菜品").join("、")}</Text> : null}
            {!manualTotal && a.coverage?.unknownNutritionLabels?.length ? <Text style={st.partial}>营养值未知：{a.coverage.unknownNutritionLabels.map((label) => label || "待确认菜品").join("、")}</Text> : null}
          </Card>
        );
      })}
      <View style={st.actions}>
        {latest?.analysis.components?.length ? <SmallButton icon="create-outline" label="填写菜品数量" onPress={() => setCorrectionBase(latest)} /> : null}
        {previous.length > 0 && (
          <SmallButton
            icon={showHistory ? "chevron-up" : "time-outline"}
            label={showHistory ? "收起历史分析" : `查看 ${previous.length} 个历史分析`}
            onPress={() => setShowHistory(!showHistory)}
          />
        )}
        {meal.revisions && meal.revisions.length > 0 && (
          <SmallButton
            icon="git-branch-outline"
            label={showRevisions ? "收起输入修改历史" : `查看 ${meal.revisions.length} 次输入修改历史`}
            onPress={() => setShowRevisions(!showRevisions)}
          />
        )}
      </View>
      {correctionBase && <NutritionCorrection meal={meal} base={correctionBase} onSave={onSaveCorrection} onClose={() => setCorrectionBase(null)} />}
      {showRevisions && meal.revisions?.map((item, index) => (
        <Card key={index} style={[st.card, st.cardOld]}>
          <Text style={type.label}>输入版本 {item.revision ?? 1} · {item.foodName}</Text>
          <Text style={st.cardMeta}>
            {localDateTime(item.updatedAt ?? item.createdAt)} · {item.portion || "份量未填写"} · {item.remaining || "剩余量未填写"}
          </Text>
          {Boolean(item.note) && <Text style={st.advice}>{item.note}</Text>}
        </Card>
      ))}
    </View>
  );
}
function applyCorrectionIdentity(row: MealReviewRow): MealReviewRow {
  const original = { ...row, label: row.component.label, cookingMethod: row.component.cookingMethod ?? row.component.preparation ?? "" };
  return updateMealReviewRow(original, { label: row.label, cookingMethod: row.cookingMethod });
}

function NutritionCorrection({ meal, base: baseVersion, onSave, onClose }: {
  meal: MealRecord;
  base: AnalysisVersion;
  onSave: SaveNutritionCorrection;
  onClose: () => void;
}) {
  const { color } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const [rows, setRows] = useState(() => createMealReviewRows(baseVersion.analysis).map((row) =>
    row.quantityUnit === "household" ? { ...row, quantity: "", quantityUnit: "g" as const } : row,
  ));
  const rowsRef = useRef(rows);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const saveGate = useRef(createCorrectionSaveGate()).current;
  useEffect(() => () => {
    mountedRef.current = false;
    saveGate.invalidate();
  }, [saveGate]);
  const replaceRows = (next: MealReviewRow[]) => {
    rowsRef.current = next;
    setRows(next);
  };
  const update = (id: string, patch: Partial<Pick<MealReviewRow, "label" | "cookingMethod" | "quantity">>) => {
    if (savingRef.current) return;
    replaceRows(rowsRef.current.map((row) => {
      if (row.id !== id) return row;
      return patch.quantity === undefined ? { ...row, ...patch } : updateMealReviewRow(row, patch);
    }));
  };
  const save = async () => {
    const token = saveGate.begin();
    if (token === null) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const analysis = buildMealReviewAnalysis(baseVersion.analysis, rowsRef.current.map(applyCorrectionIdentity));
      if (!saveGate.isCurrent(token)) throw new Error("校正表单已过期，请重新打开。");
      await onSave(meal.id, meal.revision ?? 1, baseVersion.id, analysis);
      // A successful onSave has already committed the new version. Do not
      // turn a later invalidation/unmount into a false save failure.
      if (mountedRef.current && saveGate.isCurrent(token)) onClose();
    } catch (e) {
      if (mountedRef.current && saveGate.isCurrent(token)) setError(errorText(e));
    } finally {
      saveGate.finish(token);
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };
  const close = () => {
    if (savingRef.current) return;
    saveGate.invalidate();
    onClose();
  };
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={base.sheet}>
        <View style={base.sheetHeader}>
          <Pressable accessibilityLabel="关闭校正" disabled={saving} onPress={close} style={base.sheetIcon}>
            <Ionicons name="close" size={24} color={color.ink} />
          </Pressable>
          <Text accessibilityRole="header" style={st.correctionTitle} numberOfLines={1}>填写数量与修正菜品</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="保存营养校正"
            disabled={saving} onPress={() => void save()} style={[base.saveButton, saving && base.saveButtonOff]}>
            <Text style={[st.correctionSaveText, saving && base.saveTextOff]}>{saving ? "保存中" : "保存"}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={base.form} keyboardShouldPersistTaps="handled">
          {error ? <Banner text={error} danger onClose={() => setError("")} /> : null}
          <Text style={st.intro}>按克数填写实际食用量。留空的菜品不计入小计。</Text>
          <Text style={st.intro}>修正菜名或做法会使旧参考失效。保存后可点击“重新分析已修正菜品”，生成新的营养参考。</Text>
          {rows.map((row, index) => {
            const reviewed = applyCorrectionIdentity(row);
            const component = reviewed.nutritionEdited
              ? { ...row.component, label: row.label, cookingMethod: row.cookingMethod, nutritionReferenceStale: true, userNutritionPer100g: null }
              : row.component;
            return <Card key={row.id} style={st.card}>
              <Text accessibilityRole="header" style={st.dishHeading}>菜品 {index + 1}</Text>
              <Field label={`菜品 ${index + 1} 名称`} value={row.label}
                onChangeText={(label) => update(row.id, { label })} disabled={saving} />
              <Field label={`菜品 ${index + 1} 做法`} value={row.cookingMethod}
                onChangeText={(cookingMethod) => update(row.id, { cookingMethod })}
                placeholder="例如：水煮、清炒、油炸" disabled={saving} />
              <MealNutritionReference component={component} compact />
              <Field label={`菜品 ${index + 1} 食用量`} value={reviewed.quantity}
                onChangeText={(quantity) => update(row.id, { quantity })} keyboardType="numeric" placeholder="填写克数（g）" disabled={saving} />
              <SmallButton icon="trash-outline" label={`移除菜品 ${index + 1}`} danger disabled={saving}
                onPress={() => {
                  if (!savingRef.current) replaceRows(rowsRef.current.filter((item) => item.id !== row.id));
                }} />
            </Card>;
          })}
          {rows.length < 20 && <SmallButton icon="add-outline" label="添加菜品" disabled={saving}
            onPress={() => {
              if (!savingRef.current) replaceRows([...rowsRef.current, createEmptyMealReviewRow()]);
            }} />}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  wrap: { marginTop: space.lg },
  sectionHeader: { marginBottom: space.md },
  intro: { ...type.bodySoft, marginBottom: space.lg },
  card: { marginBottom: space.md },
  cardOld: { backgroundColor: color.sunken },
  cardTag: { ...type.heading, color: color.mealText },
  cardMeta: { ...type.small },
  dishHeading: { ...type.heading, marginBottom: space.md },
  correctionTitle: { ...type.heading, flex: 1 },
  correctionSaveText: { ...type.label, color: color.onPrimary },
  referenceRow: { marginTop: space.sm, padding: space.md, backgroundColor: color.softSurface, borderRadius: radius.inner },
  referenceTitle: { ...type.label, marginBottom: 2 },
  partial: { ...type.small, color: color.mealText, marginTop: space.sm },
  kcalLine: { marginTop: space.sm },
  kcalLabel: { ...type.small },
  kcalValue: { ...type.title, ...type.numeric },
  macros: { flexDirection: "row", gap: space.sm, marginTop: space.md },
  macro: { flex: 1, minWidth: 0, backgroundColor: color.mealTint, borderRadius: radius.inner, padding: space.sm },
  macroLabel: { ...type.small },
  macroValue: { ...type.heading, ...type.numeric },
  macroUnknown: { color: color.inkFaint },
  macroUnit: { ...type.small },
  estimateTiles: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  estimateTile: { width: "48%", minWidth: 120, flexGrow: 1, borderRadius: radius.inner, padding: space.md, backgroundColor: color.sunken },
  estimateLabel: { ...type.small, fontWeight: "700" },
  estimateValue: { ...type.title, ...type.numeric, marginTop: space.xs },
  estimateRange: { ...type.small, color: color.inkFaint },
  advice: { ...type.body, marginTop: space.md, marginBottom: space.sm },
  component: { marginTop: space.sm, paddingLeft: space.md, borderLeftWidth: 2, borderColor: color.meal },
  componentText: { ...type.small, color: color.ink },
  warn: { ...type.small, color: color.mealText, marginTop: 2, marginBottom: 4 },
  actions: { flexDirection: "row", flexWrap: "wrap", columnGap: space.sm },
});
