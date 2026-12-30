import React, { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { MealAnalysis } from "../types";
import { buildMealReviewAnalysis, type MealReviewRow } from "../meal-review";
import type { MealPortionReference } from "../meal-portion-reference";
import { nutritionDataset } from "../nutrition";
import { parseCorrectionRange } from "../nutrition-correction";
import { checkMacroCalorieConsistency } from "../profile-health";
import { resolveAiHouseholdMeasure } from "../../shared/nutrition.mjs";
import { Banner, Card, Field, SmallButton, useBaseStyles } from "./components";
import { AnalysisWaitTime } from "./analysis-wait-time";
import { MealRecipeBasis } from "./meal-analysis";
import { MEAL_ANALYSIS_STAGE_TIMEOUT_MS } from "../ai-provider";
import { nutritionRangeLabel } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";

const nutrients = [
  ["calories", "热量", "kcal"], ["protein", "蛋白质", "g"],
  ["carbs", "碳水", "g"], ["fat", "脂肪", "g"],
] as const;

function parseReference(row: MealReviewRow) {
  try {
    const [calories, protein, carbs, fat] = nutrients.map(([key, label]) => {
      const { min, max } = row.nutrients[key];
      return parseCorrectionRange(min, max, key === "calories" ? 900 : 100, label);
    });
    return calories && protein && carbs && fat && protein.min + carbs.min + fat.min <= 100
      ? { calories, protein, carbs, fat } : null;
  } catch {
    return null;
  }
}

type Props = {
  rows: MealReviewRow[];
  note: string;
  status: string;
  error: string;
  busy: boolean;
  saving?: boolean;
  startedAt: number | null;
  preview: MealAnalysis | null;
  previewHint?: string;
  portionReference: MealPortionReference;
  preservePortions: boolean;
  onChange: (id: string, patch: Partial<Pick<MealReviewRow, "label" | "cookingMethod" | "quantity" | "quantityUnit" | "nutrients">>) => void;
  onNote: (value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  onBack: () => void;
  onReview: () => void;
  onConfirm: () => void;
  onConfirmAndSave?: () => void;
  onCancel: () => void;
  onClearError: () => void;
};

export function MealReviewPage(props: Props) {
  const { color, type } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const reference = props.portionReference;
  const unconfirmedCount = props.rows.filter((row) => row.quantity.trim() && row.quantityOrigin === "estimated").length;
  const hasEligibleBlankQuantity = props.rows.some((row) => !row.quantity.trim() && !row.quantityEdited && !row.component.userQuantityCleared);
  const hasNewEstimatedQuantity = props.rows.some((row) => row.quantity.trim() && row.quantityOrigin === 'estimated'
    && (!row.component.userQuantity || row.component.userQuantity.amount !== Number(row.quantity)
      || row.label.trim() !== row.component.label.trim()
      || row.cookingMethod.trim() !== (row.component.cookingMethod ?? row.component.preparation ?? '').trim()));
  const estimateBasis = reference.basis === 'daily-target' ? "按每日热量目标"
    : reference.basis === 'body-size' ? `按你的身高与体重 ${reference.weightKg} kg`
      : reference.basis === 'body-weight' ? `按你的体重 ${reference.weightKg} kg`
      : "按 60 kg 一般成人参考";
  const unavailableGuidance = `${reference.reason || "当前条件无法自动估量，请填写食用量。"}${reference.reviewMayHelp
    ? " 可手动填写，或用「AI 复核」补充参考。"
    : ""}`;
  const portionGuidance = props.preservePortions
    ? hasNewEstimatedQuantity
      ? "已保留本餐保存的食用量，并为新补估菜品填入建议量。"
      : hasEligibleBlankQuantity
        ? "已保留本餐保存的食用量。空白菜品尚未估量，可填写食用量。"
        : "已保留本餐保存的食用量和主动清空项，可按实际情况修改。"
    : reference.status === "ready" ? `${estimateBasis}建议食用量，可按实际情况修改。` : "";
  const missingQuantities = props.preview?.coverage?.missingQuantityLabels;
  const unknownNutrition = props.preview?.coverage?.unknownNutritionLabels;
  return <KeyboardAvoidingView testID="ai-meal-review" style={st.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <View style={st.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回饮食" disabled={props.saving} onPress={props.onBack} style={st.back}>
        <Ionicons name="arrow-back" size={24} color={color.ink} />
      </Pressable>
      <Text accessibilityRole="header" style={type.title}>核对识别结果</Text>
    </View>
    <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="alert" style={type.body}>{props.status || "照片识别完成，请核对。"}</Text>
      <Text testID="meal-portion-estimate" style={st.help}>
        {portionGuidance}{reference.status === "unavailable" && (!props.preservePortions || hasNewEstimatedQuantity || hasEligibleBlankQuantity) ? unavailableGuidance : ""}
      </Text>
      {props.busy && props.startedAt !== null ? <Text style={st.help}><AnalysisWaitTime startedAt={props.startedAt} timeoutMs={MEAL_ANALYSIS_STAGE_TIMEOUT_MS} limitLabel="单次请求上限" /></Text> : null}
      {props.busy && !props.saving ? <SmallButton icon="close-circle-outline" label="取消复核" onPress={props.onCancel} /> : null}
      {props.error ? <Banner text={props.error} danger onClose={props.onClearError} /> : null}
      {props.rows.map((row, index) => {
        const prefix = `菜品 ${index + 1}`;
        const unchanged = row.label.trim() === row.component.label.trim()
          && row.cookingMethod.trim() === (row.component.cookingMethod ?? row.component.preparation ?? "").trim();
        const measure = unchanged ? resolveAiHouseholdMeasure(nutritionDataset, row.component) : null;
        let dishPreview: MealAnalysis | null = null;
        let inputError = "";
        try {
          dishPreview = buildMealReviewAnalysis({
            status: "unknown", foodName: "", calories: null, protein: null, carbs: null, fat: null,
            assumptions: [], unresolved: [], advice: "按当前食用量计算。", confidence: row.component.confidence ?? 0,
          }, [row]);
        } catch (e) {
          inputError = e instanceof Error ? e.message : "请检查本菜的食用量和每 100 g 营养。";
        }
        const per100g = parseReference(row);
        const needsReference = !per100g;
        const macroHint = per100g ? checkMacroCalorieConsistency(per100g) : null;
        const referenceStale = needsReference && (!unchanged || row.component.nutritionReferenceStale === true);
        const estimatedQuantity = row.quantityOrigin === "estimated" ? row.quantity.trim() : "";
        const quantityHint = estimatedQuantity ? `估计食用量 ${estimatedQuantity} g，可修改。`
          : measure ? `参考份数：${measure.label} ≈ ${measure.grams} g` : "";
        const dishHint = inputError || (!row.quantity.trim() ? "填写食用量后预览。本餐合计仅计入已填食用量的菜品。"
          : !dishPreview?.calories ? "每 100 g 营养参考未知，请填写四项或用「AI 复核」。" : "");
        return <Card key={row.id} style={st.card} testID={`review-dish-${index + 1}`}>
          <View style={st.rowHeader}>
            <Text accessibilityRole="header" style={type.heading}>{prefix}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`删除菜品 ${index + 1}`} disabled={props.busy}
              onPress={() => props.onRemove(row.id)} style={({ pressed }) => [st.remove, pressed && base.pressed, props.busy && base.dim]}>
              <Ionicons name="trash-outline" size={18} color={color.danger} />
            </Pressable>
          </View>
          <View style={st.rangeRow}>
            <Field label={`${prefix} 名称`} value={row.label} disabled={props.busy} onChangeText={(label) => props.onChange(row.id, { label })} placeholder="待确认菜品" />
            <Field label={`${prefix} 做法`} value={row.cookingMethod} disabled={props.busy} onChangeText={(cookingMethod) => props.onChange(row.id, { cookingMethod })} placeholder="例如：蒸、煮、炒；未知可留空" />
          </View>
          <View testID={`review-dish-${index + 1}-quantity-control`}>
            <Text style={st.quantityBasis}>食用量按可食用熟重填写。</Text>
            <Field label={`${prefix} ${row.quantityUnit === "g" ? "食用量" : "食用份数"}`} value={row.quantity} disabled={props.busy} keyboardType="numeric"
              labelAccessory={measure ? <View testID={`review-dish-${index + 1}-quantity-unit`} style={st.unitControl}>
                {([["g", "克（g）"], ["household", "家用份数"]] as const).map(([unit, label]) => <Pressable key={unit}
                  accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: row.quantityUnit === unit, disabled: props.busy }}
                  disabled={props.busy} onPress={() => { if (row.quantityUnit !== unit) props.onChange(row.id, { quantityUnit: unit, quantity: "" }); }}
                  style={[st.unitButton, row.quantityUnit === unit && st.unitButtonSelected, props.busy && base.dim]}>
                  <Text style={[st.unitText, row.quantityUnit === unit && st.unitTextSelected]}>{label}</Text>
                </Pressable>)}
              </View> : <Text style={st.unitText}>克（g）</Text>}
              placeholder={row.quantityUnit === "g" ? "克（g），留空不计入" : "份数，例如 0.5"} onChangeText={(quantity) => props.onChange(row.id, { quantity })} />
            <View style={st.quickQuantities}>
              {estimatedQuantity ? <Pressable testID={`review-dish-${index + 1}-confirm-quantity`}
                accessibilityRole="button" accessibilityLabel={`确认菜品 ${index + 1} 克数无误`}
                accessibilityState={{ disabled: props.busy }} disabled={props.busy}
                onPress={() => props.onChange(row.id, { quantity: row.quantity })}
                style={({ pressed }) => [st.quickQuantity, st.quickQuantitySelected, pressed && base.pressed, props.busy && base.dim]}>
                <Text style={st.quickQuantityText}>克数无误</Text>
              </Pressable> : null}
              {[50, 100, 150, 200, 300].map((grams) => <Pressable key={grams}
                accessibilityRole="button" accessibilityLabel={`${grams} g`} disabled={props.busy}
                accessibilityState={{ selected: row.quantityUnit === "g" && Number(row.quantity) === grams, disabled: props.busy }}
                onPress={() => props.onChange(row.id, { quantityUnit: "g", quantity: String(grams) })}
                style={({ pressed }) => [st.quickQuantity, row.quantityUnit === "g" && Number(row.quantity) === grams && st.quickQuantitySelected, pressed && base.pressed, props.busy && base.dim]}>
                <Text style={st.quickQuantityText}>{grams} g</Text>
              </Pressable>)}
              {measure ? <Pressable accessibilityRole="button" accessibilityLabel="1 份" disabled={props.busy}
                accessibilityHint={`${measure.label}约 ${measure.grams} g，使用本地份数换算`}
                accessibilityState={{ selected: row.quantityUnit === "household" && Number(row.quantity) === 1, disabled: props.busy }}
                onPress={() => props.onChange(row.id, { quantityUnit: "household", quantity: "1" })}
                style={({ pressed }) => [st.quickQuantity, row.quantityUnit === "household" && Number(row.quantity) === 1 && st.quickQuantitySelected, pressed && base.pressed, props.busy && base.dim]}>
                <Text style={st.quickQuantityText}>1 份</Text>
              </Pressable> : null}
            </View>
          </View>
          {quantityHint ? <Text style={st.quantityHint}>{quantityHint}</Text> : null}
          <View testID={`review-dish-${index + 1}-preview`} style={st.dishPreview} accessibilityLiveRegion="polite">
            <Text style={st.previewTitle}>本菜营养预览</Text>
            <View style={st.previewGrid}>
              {nutrients.map(([key, label, unit]) => <View key={key} style={st.previewItem}>
                <Text style={type.small}>{label}</Text>
                <Text style={st.previewValue}>{dishPreview?.[key] ? nutritionRangeLabel(dishPreview[key], key, ` ${unit}`) : "—"}</Text>
              </View>)}
            </View>
            {dishHint ? <Text style={[st.previewHint, inputError && st.errorText]}>{dishHint}</Text> : null}
          </View>
          {macroHint && <Text testID={`review-dish-${index + 1}-macro-hint`} style={st.macroHint}>{macroHint}</Text>}
          <DishReference row={row} index={index + 1} busy={props.busy} needsAttention={needsReference}
            stale={referenceStale} outdatedBasis={!unchanged || row.nutritionEdited} onChange={props.onChange} />
        </Card>;
      })}
      <SmallButton icon="add-outline" label="添加菜品" onPress={props.onAdd} disabled={props.busy || props.rows.length >= 20} />
      {missingQuantities?.length ? <Text style={st.help}>未计入菜品：{missingQuantities.join("、")}</Text> : null}
      {unknownNutrition?.length ? <Text style={st.help}>营养值未知：{unknownNutrition.join("、")}</Text> : null}
      <Field label="补充说明（用于复核）" value={props.note} onChangeText={props.onNote} disabled={props.busy} multiline placeholder="例如：鸡肉改为鱼肉、少油烹调" />
    </ScrollView>
    <View style={st.footer}>
      <View testID="review-nutrition-preview" style={st.summary} accessibilityLiveRegion="polite">
        <View style={st.summaryHeader}>
          <Text style={st.summaryTitle}>{missingQuantities?.length || unknownNutrition?.length ? "已计入菜品小计" : unconfirmedCount > 0 ? "本餐营养估计" : "本餐营养"}</Text>
          <Text style={st.summaryLabel}>热量 <Text style={st.summaryCalories}>
            {props.preview?.calories ? `约 ${nutritionRangeLabel(props.preview.calories, "calories", "\u00A0kcal")}` : "—"}
          </Text></Text>
        </View>
        <View style={st.summaryRow}>
          {nutrients.slice(1).map(([key, label, unit]) => <Text key={key} style={[st.summaryValues, st.summaryMetric]}>
            <Text style={st.summaryLabel}>{label}{"\n"}</Text>
            <Text>{props.preview?.[key] ? `约 ${nutritionRangeLabel(props.preview[key], key, `\u00A0${unit}`)}` : "—"}</Text>
          </Text>)}
        </View>
        {!props.preview ? <Text numberOfLines={2} style={st.errorText}>{props.rows.length > 0 ? "暂无法计算本餐营养，请检查菜品预览。" : props.previewHint || "请添加菜品后预览。"}</Text>
          : !props.preview.calories ? <Text style={st.summaryValues}>补全食用量和营养参考后可计算合计。</Text> : null}
        {unconfirmedCount > 0 && <Text style={st.summaryLabel}>{`仍有 ${unconfirmedCount} 道建议量未核对，保存后继续待核对`}</Text>}
      </View>
      <View style={st.secondaryActions}>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: props.busy }} disabled={props.busy}
          style={[st.action, st.reviewAction, props.busy && base.dim]} onPress={props.onReview}>
          <Text style={st.reviewActionText}>AI 复核</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: props.busy }} disabled={props.busy}
          style={[st.action, props.onConfirmAndSave ? st.reviewAction : st.confirmAction, props.busy && base.dim]} onPress={props.onConfirm}>
          <Text style={props.onConfirmAndSave ? st.reviewActionText : st.confirmText}>确认填入</Text>
        </Pressable>
      </View>
      {props.onConfirmAndSave ? <Pressable accessibilityRole="button" accessibilityLabel={props.saving ? "保存中…" : "确认并保存"} accessibilityState={{ disabled: props.busy }} disabled={props.busy}
        style={[st.action, st.saveAction, props.busy && base.dim]} onPress={props.onConfirmAndSave}>
        <Ionicons name="checkmark-circle-outline" size={19} color={color.onPrimary} />
        <Text style={st.confirmText}>{props.saving ? "保存中…" : "确认并保存"}</Text>
      </Pressable> : null}
    </View>
  </KeyboardAvoidingView>;
}

function DishReference({ row, index, busy, needsAttention, stale, outdatedBasis, onChange }: {
  row: MealReviewRow;
  index: number;
  busy: boolean;
  needsAttention: boolean;
  stale: boolean;
  outdatedBasis: boolean;
  onChange: Props["onChange"];
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const [open, setOpen] = useState(needsAttention);
  const expanded = open || needsAttention;
  useEffect(() => {
    // Leave the fields open when validation clears so the input keeps focus.
    if (needsAttention) setOpen(true);
  }, [needsAttention]);
  return <View>
    <Pressable testID={`review-dish-${index}-toggle-reference`} accessibilityRole="button"
      accessibilityLabel={`${expanded ? "收起" : "展开"}菜品 ${index} 每 100 g 营养参考`}
      accessibilityState={{ expanded, disabled: needsAttention }} aria-expanded={expanded} disabled={needsAttention}
      onPress={() => setOpen((current) => !current)} style={({ pressed }) => [st.referenceToggle, pressed && st.referenceTogglePressed]}>
      <Text style={st.referenceLabel}>每 100 g 营养参考</Text>
      {needsAttention
        ? <Ionicons name="information-circle-outline" size={17} color={color.mealText} />
        : <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={17} color={color.primary} />}
    </Pressable>
    {expanded && <View style={st.references}>
      {stale && <Text style={st.previewHint}>菜名或做法已修改，请填写新参考或用「AI 复核」。</Text>}
      <Text style={st.help}>每 100 g 营养按可食用熟重估算。确定值的上下限可填相同数字。未知时全部留空。</Text>
      <MealRecipeBasis component={row.component} outdated={outdatedBasis} />
      {nutrients.map(([key, label, unit]) => <View key={key} style={st.rangeRow}>
        <Field label={`菜品 ${index} 每100g${label}下限`} value={row.nutrients[key].min} disabled={busy} keyboardType="numeric" placeholder={`${label}下限 ${unit}`}
          onChangeText={(min) => onChange(row.id, { nutrients: { ...row.nutrients, [key]: { ...row.nutrients[key], min } } })} />
        <Field label={`菜品 ${index} 每100g${label}上限`} value={row.nutrients[key].max} disabled={busy} keyboardType="numeric" placeholder={`${label}上限 ${unit}`}
          onChangeText={(max) => onChange(row.id, { nutrients: { ...row.nutrients, [key]: { ...row.nutrients[key], max } } })} />
      </View>)}
    </View>}
  </View>;
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  page: { flex: 1, backgroundColor: color.paper },
  header: { width: "100%", maxWidth: 680, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 60, paddingHorizontal: space.sm },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  content: { width: "100%", maxWidth: 680, alignSelf: "center", paddingHorizontal: space.lg, paddingBottom: space.xl },
  help: { ...type.small, marginTop: space.xs, marginBottom: space.md },
  card: { marginBottom: space.md },
  rowHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginTop: -space.sm },
  remove: { width: 44, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  rangeRow: { flexDirection: "row", gap: space.md },
  unitControl: { flexDirection: "row", flexShrink: 0, padding: 2, borderRadius: radius.pill, backgroundColor: color.sunken },
  unitButton: { minHeight: 40, minWidth: 48, paddingHorizontal: space.sm, justifyContent: "center", alignItems: "center", borderRadius: radius.pill },
  unitButtonSelected: { backgroundColor: color.raised },
  unitText: { ...type.small },
  unitTextSelected: { color: color.mealText, fontWeight: "700" },
  quickQuantities: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, marginTop: -space.xs },
  quickQuantity: { minWidth: 46, minHeight: 40, paddingHorizontal: space.sm, borderRadius: radius.input, borderWidth: 1, borderColor: color.lineStrong, alignItems: "center", justifyContent: "center", backgroundColor: color.surface },
  quickQuantitySelected: { borderColor: color.meal, backgroundColor: color.mealTint },
  quickQuantityText: { ...type.small, ...type.numeric, fontWeight: "700", color: color.ink },
  quantityHint: { ...type.small, marginTop: space.xs },
  quantityBasis: { ...type.small, marginBottom: space.xs },
  dishPreview: { padding: space.md, marginVertical: space.sm, borderRadius: radius.inner, backgroundColor: color.mealTint },
  previewTitle: { ...type.small, color: color.mealText, fontWeight: "700", marginBottom: space.sm },
  previewGrid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  previewItem: { flexGrow: 1, flexBasis: "45%", minWidth: 0 },
  previewValue: { ...type.label, ...type.numeric },
  previewHint: { ...type.small, color: color.mealText, marginTop: space.sm },
  macroHint: { ...type.small, color: color.mealText, backgroundColor: color.mealTint, borderRadius: radius.input, paddingHorizontal: space.sm, paddingVertical: space.xs },
  referenceToggle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.pill },
  referenceTogglePressed: { backgroundColor: color.pressed },
  referenceLabel: { ...type.label, color: color.primary },
  references: { paddingHorizontal: space.sm },
  summary: { backgroundColor: color.mealTint, borderRadius: radius.inner, paddingHorizontal: space.md, paddingVertical: space.sm },
  summaryHeader: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.sm, marginBottom: space.xs },
  summaryTitle: { ...type.small, fontWeight: "700", color: color.mealText },
  summaryRow: { flexDirection: "row", gap: space.xs },
  summaryValues: { ...type.small, ...type.numeric, color: color.ink },
  summaryMetric: { flex: 1, minWidth: 0 },
  summaryCalories: { ...type.label, ...type.numeric },
  summaryLabel: { ...type.small, color: color.mealText },
  errorText: { ...type.small, color: color.danger },
  footer: { width: "100%", maxWidth: 680, alignSelf: "center", gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: color.line, backgroundColor: color.paper },
  secondaryActions: { flexDirection: "row", gap: space.md },
  action: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.pill },
  reviewAction: { backgroundColor: color.primaryContainer },
  reviewActionText: { ...type.label, color: color.onPrimaryContainer },
  confirmAction: { backgroundColor: color.primary },
  saveAction: { flex: 0, flexDirection: "row", gap: space.sm, backgroundColor: color.primary },
  confirmText: { ...type.label, color: color.onPrimary },
});
