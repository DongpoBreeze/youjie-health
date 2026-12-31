import React, { useCallback, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { MealAnalysis } from "../types";
import { buildMealReviewAnalysis, type MealReviewRow } from "../meal-review";
import { isHotpotOrBuffetDish, isWholeEggDish, PORTION_ROLE_LABELS, type MealPortionReference } from "../meal-portion-reference";
import { parseCorrectionRange } from "../nutrition-correction";
import { RULER_STEP_GRAMS, stepRulerGrams } from "../portion-ruler-math";
import { checkMacroCalorieConsistency } from "../profile-health";
import { PORTION_ROLES } from "../../shared/nutrition.mjs";
import { Banner, Card, Field, InfoDisclosure, SmallButton, useBaseStyles } from "./components";
import { AnalysisWaitTime } from "./analysis-wait-time";
import { MealRecipeBasis } from "./meal-analysis";
import { PortionRuler } from "./portion-ruler";
import { MEAL_ANALYSIS_STAGE_TIMEOUT_MS } from "../ai-provider";
import { nutritionRangeLabel } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";

const macroNutrients = [
  ["protein", "蛋白质", "g"],
  ["carbs", "碳水", "g"], ["fat", "脂肪", "g"],
] as const;
const nutrients = [["calories", "热量", "kcal"], ...macroNutrients] as const;

function roundPortionGrams(value: number): number {
  return value >= 50 ? Math.round(value / 10) * 10 : Math.max(5, Math.round(value / 5) * 5);
}

type QuickQuantity = { label: string; grams: string; testSuffix?: string; confirms?: boolean };

function quickQuantities(row: MealReviewRow, baseGrams: number | null, wholeEgg: boolean): QuickQuantity[] {
  const confirmation = row.quantityOrigin === "estimated" && row.quantity.trim()
    ? { label: "克数无误", grams: row.quantity, confirms: true } : null;
  if (wholeEgg) {
    const choices = [1, 2, 3].map((count) => ({ label: `${count} 个`, grams: String(50 * count), testSuffix: `egg-${count}` }));
    if (!confirmation) return choices;
    if (!choices.some(({ grams }) => Number(grams) === Number(row.quantity))) return [confirmation, ...choices];
    return choices.map((choice) => Number(choice.grams) === Number(row.quantity) ? confirmation : choice);
  }
  const confirmOne = confirmation && { ...confirmation, label: "1× 克数无误" };
  if (row.portionRole === "soup_drink") return [
    ...(confirmOne ? [confirmOne] : []),
    ...[250, 350, 500].map((grams) => ({ label: `${grams} g`, grams: String(grams) })),
  ];
  if (baseGrams !== null) return [
    { label: "0.5×", grams: String(roundPortionGrams(baseGrams * 0.5)), testSuffix: "mult-0.5" },
    confirmOne ?? { label: "1×", grams: String(baseGrams), testSuffix: "mult-1" },
    { label: "1.5×", grams: String(roundPortionGrams(baseGrams * 1.5)), testSuffix: "mult-1.5" },
    { label: "2×", grams: String(roundPortionGrams(baseGrams * 2)), testSuffix: "mult-2" },
  ];
  return [50, 100, 150, 200, 300].map((grams) => ({ label: `${grams} g`, grams: String(grams) }));
}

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
  onChange: (id: string, patch: Partial<Pick<MealReviewRow, "label" | "cookingMethod" | "quantity" | "nutrients" | "portionRole">>) => void;
  onConfirmAllQuantities?: () => void;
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
  const [openRoleId, setOpenRoleId] = useState<string | null>(null);
  const [draggingRulerIds, setDraggingRulerIds] = useState<ReadonlySet<string>>(() => new Set());
  const updateRulerDragging = useCallback((id: string, dragging: boolean) => {
    setDraggingRulerIds((current) => {
      if (current.has(id) === dragging) return current;
      const next = new Set(current);
      if (dragging) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const rulerDragging = draggingRulerIds.size > 0;
  const reference = props.portionReference;
  const unconfirmedCount = props.rows.filter((row) => row.quantity.trim() && row.quantityOrigin === "estimated").length;
  const unavailableGuidance = `${reference.reason || "当前条件无法自动估量，请填写食用量。"}${reference.reviewMayHelp
    ? " 可手动填写，或用「AI 复核」补充参考。"
    : ""}`;
  const hasSavedQuantity = props.rows.some((row) => row.component.userQuantity);
  const hasNewEstimatedQuantity = props.rows.some((row) => row.quantityOrigin === "estimated" && row.quantity.trim()
    && (!row.component.userQuantity || row.component.userQuantity.amount !== Number(row.quantity)
      || row.label.trim() !== row.component.label.trim()
      || row.cookingMethod.trim() !== (row.component.cookingMethod ?? row.component.preparation ?? "").trim()));
  let portionGuidance = reference.status === "ready" ? reference.summaryLine : unavailableGuidance;
  if (props.preservePortions) {
    if (hasNewEstimatedQuantity) portionGuidance = "已保留本餐保存的食用量，并为新增菜品按常规份量预填。";
    else if (hasSavedQuantity) portionGuidance = "已保留本餐保存的食用量，可按实际情况修改或使用倍率调整。";
    else portionGuidance = reference.reason || "请核对后填写实际食用量。";
  }
  const missingQuantities = props.preview?.coverage?.missingQuantityLabels;
  const unknownNutrition = props.preview?.coverage?.unknownNutritionLabels;
  const macroDots = { protein: color.macroProtein, carbs: color.macroCarbs, fat: color.macroFat };
  const nutrientColors = { calories: color.inkSoft, protein: color.macroProteinText, carbs: color.macroCarbsText, fat: color.macroFatText };
  return <KeyboardAvoidingView testID="ai-meal-review" style={st.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <View style={st.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回饮食" disabled={props.saving} onPress={props.onBack} style={st.back}>
        <Ionicons name="arrow-back" size={24} color={color.ink} />
      </Pressable>
      <Text accessibilityRole="header" style={type.title}>核对识别结果</Text>
    </View>
    <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled" scrollEnabled={!rulerDragging}>
      <View style={st.reviewGuidance}>
        <View style={st.guidanceHeader}>
          <View style={st.guidanceIcon} aria-hidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="sparkles-outline" size={18} color={color.primary} />
          </View>
          <View style={st.guidanceCopy}>
            <Text accessibilityRole="alert" style={st.guidanceStatus}>{props.status || "照片识别完成，请核对。"}</Text>
            <Text testID="meal-portion-estimate" style={type.small}>{portionGuidance}</Text>
          </View>
        </View>
        <InfoDisclosure label="估算规则说明" testID="meal-portion-rules">
          {reference.assumptions.map((assumption, index) => <Text key={index} style={st.quantityHint}>{assumption}</Text>)}
        </InfoDisclosure>
      </View>
      {props.busy && props.startedAt !== null ? <Text style={st.help}><AnalysisWaitTime startedAt={props.startedAt} timeoutMs={MEAL_ANALYSIS_STAGE_TIMEOUT_MS} limitLabel="单次请求上限" /></Text> : null}
      {props.busy && !props.saving ? <SmallButton icon="close-circle-outline" label="取消复核" onPress={props.onCancel} /> : null}
      {props.error ? <Banner text={props.error} danger onClose={props.onClearError} /> : null}
      {props.rows.map((row, index) => {
        const prefix = `菜品 ${index + 1}`;
        const dishId = `review-dish-${index + 1}`;
        const dishRef = reference.dishes.find((dish) => dish.index === index);
        const wholeEgg = isWholeEggDish(row.label);
        const roleOpen = openRoleId === row.id;
        const baseGrams = row.baseEstimatedGrams ?? (row.quantityOrigin === "estimated" && row.quantity.trim()
          ? Number(row.quantity) : dishRef?.grams ?? null);
        const unchanged = row.label.trim() === row.component.label.trim()
          && row.cookingMethod.trim() === (row.component.cookingMethod ?? row.component.preparation ?? "").trim();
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
        const dishHint = inputError || (!row.quantity.trim() ? "填写食用量后预览。本餐合计仅计入已填食用量的菜品。"
          : !dishPreview?.calories ? "每 100 g 营养参考未知，请填写四项或用「AI 复核」。" : "");
        return <Card key={row.id} style={st.card} testID={dishId}>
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
          <View style={st.rolePicker}>
            <Pressable testID={`${dishId}-role-toggle`} accessibilityRole="button"
              accessibilityState={{ expanded: roleOpen, disabled: props.busy }} aria-expanded={roleOpen} disabled={props.busy}
              onPress={() => setOpenRoleId(roleOpen ? null : row.id)}
              style={({ pressed }) => [st.roleToggle, pressed && base.pressed, props.busy && base.dim]}>
              <Text style={st.roleLabel}>{`份量类型：${wholeEgg ? "整颗蛋（固定 50 g）" : row.portionRole ? PORTION_ROLE_LABELS[row.portionRole] : "未识别"}`}</Text>
            </Pressable>
            <View style={[st.roleChevron, props.busy && base.dim]}>
              <Ionicons name={roleOpen ? "chevron-up" : "chevron-down"} size={16} color={color.mealText}
                aria-hidden importantForAccessibility="no" />
            </View>
          </View>
          {roleOpen ? <View style={st.roleChoices}>
            {PORTION_ROLES.map((role) => {
              const selected = row.portionRole === role;
              return <Pressable key={role} testID={`${dishId}-role-${role}`} accessibilityRole="button"
                accessibilityState={{ selected, disabled: props.busy }} disabled={props.busy}
                onPress={() => {
                  props.onChange(row.id, { portionRole: role });
                  setOpenRoleId(null);
                }}
                style={({ pressed }) => [st.quickQuantity, selected && st.quickQuantitySelected, pressed && base.pressed, props.busy && base.dim]}>
                <Text style={[st.roleLabel, selected && st.quickQuantityTextSelected]}>{PORTION_ROLE_LABELS[role]}</Text>
              </Pressable>;
            })}
          </View> : null}
          <DishQuantity row={row} index={index + 1} baseGrams={baseGrams} wholeEgg={wholeEgg}
            busy={props.busy} onChange={(quantity) => props.onChange(row.id, { quantity })}
            onDragStateChange={(dragging) => updateRulerDragging(row.id, dragging)} />
          {isHotpotOrBuffetDish(row.label) && <Text style={st.quantityHint}>火锅/自助通常食量偏大，可按实际点 1.5× 或 2×</Text>}
          {dishRef?.skipReason === "calorie-role-conflict" && <Text style={st.quantityHint}>该菜热量密度与默认份量类型不符，未自动预填，请手动填写克数。</Text>}
          <View testID={`review-dish-${index + 1}-preview`} style={st.dishPreview} accessibilityLiveRegion="polite">
            <Text style={st.previewTitle}>本菜营养预览</Text>
            <View style={st.previewGrid}>
              {nutrients.map(([key, label, unit]) => <View key={key} style={st.previewItem}>
                <Text style={[st.previewLabel, { color: nutrientColors[key] }]}>{label}</Text>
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
      {unconfirmedCount > 0 && props.onConfirmAllQuantities ? <Pressable
        testID="review-confirm-all-quantities" accessibilityRole="button" accessibilityLabel="整餐份量都对"
        accessibilityState={{ disabled: props.busy }} disabled={props.busy} onPress={props.onConfirmAllQuantities}
        style={({ pressed }) => [st.confirmAll, pressed && base.pressed, props.busy && base.dim]}
      >
        <Ionicons name="checkmark-done-outline" size={18} color={color.mealText} />
        <Text style={st.confirmAllText}>整餐份量都对</Text>
      </Pressable> : null}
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
          {macroNutrients.map(([key, label, unit]) => <View key={key} style={st.summaryMetric}>
            <View style={st.summaryMacroLabel}>
              <View aria-hidden style={[st.macroDot, { backgroundColor: macroDots[key] }]} />
              <Text style={[st.summaryLabel, { color: nutrientColors[key] }]}>{`${label} `}</Text>
            </View>
            <Text style={st.summaryValues}>{props.preview?.[key] ? `约 ${nutritionRangeLabel(props.preview[key], key, `\u00A0${unit}`)}` : "—"}</Text>
          </View>)}
        </View>
        {!props.preview ? <Text numberOfLines={2} style={st.errorText}>{props.rows.length > 0 ? "暂无法计算本餐营养，请检查菜品预览。" : props.previewHint || "请添加菜品后预览。"}</Text>
          : !props.preview.calories ? <Text style={st.summaryValues}>补全食用量和营养参考后可计算合计。</Text> : null}
        {unconfirmedCount > 0 && <Text style={st.summaryLabel}>{`仍有 ${unconfirmedCount} 道估计量未核对，保存后继续待核对`}</Text>}
      </View>
      <View style={st.secondaryActions}>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: props.busy }} disabled={props.busy}
          style={[st.action, st.reviewAction, props.busy && base.dim]} onPress={props.onReview}>
          <Text style={st.reviewActionText}>AI 复核</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: props.busy }} disabled={props.busy}
          style={[st.action, props.onConfirmAndSave ? st.fillAction : st.confirmAction, props.busy && base.dim]} onPress={props.onConfirm}>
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

function DishQuantity({ row, index, baseGrams, wholeEgg, busy, onChange, onDragStateChange }: {
  row: MealReviewRow;
  index: number;
  baseGrams: number | null;
  wholeEgg: boolean;
  busy: boolean;
  onChange: (quantity: string) => void;
  onDragStateChange: (dragging: boolean) => void;
}) {
  const { color, scheme } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const [focused, setFocused] = useState(false);
  const dishId = `review-dish-${index}`;
  const quantity = row.quantity.trim();
  const parsed = Number(quantity);
  const grams = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  const estimated = row.quantityOrigin === "estimated";
  const confirmed = row.quantityOrigin === "user";
  const status = !quantity ? "留空不计入" : estimated ? "待核对" : confirmed ? "已核对" : "";
  const quantityHint = estimated && quantity ? `估计食用量 ${quantity} g · 待核对`
    : confirmed && baseGrams !== null && grams !== baseGrams ? `已调整 · 常规参考 ${baseGrams} g` : "";
  const step = (delta: number) => {
    const next = stepRulerGrams(grams, delta);
    if (next !== grams) onChange(String(next));
  };

  return <View testID={`${dishId}-quantity-control`} style={st.quantityControl}>
    <View style={st.quantityHeader}>
      <View style={st.quantityTitleRow}>
        <Text style={st.quantityTitle}>食用量</Text>
        <Text style={st.quantityBasis}>克（g）</Text>
        <Text style={st.quantityBasis}>· 可食用熟重</Text>
      </View>
      {status ? <Text style={[st.quantityStatus, estimated && st.quantityStatusEstimated, confirmed && st.quantityStatusConfirmed]}>{status}</Text> : null}
    </View>
    <View style={st.quantityEditor}>
      <Pressable accessibilityRole="button" accessibilityLabel={`减少菜品 ${index} 食用量`}
        accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => step(-RULER_STEP_GRAMS)}
        style={({ pressed }) => [st.stepButton, pressed && st.stepPressed, busy && base.dim]}>
        <Text style={st.stepLabel}>−</Text>
      </Pressable>
      <View style={st.quantityInputGroup}>
        <TextInput testID={`${dishId}-quantity-input`} accessibilityLabel={`菜品 ${index} 食用量`}
          style={[st.quantityInput, focused && st.quantityInputFocused]}
          value={row.quantity} onChangeText={onChange} editable={!busy}
          placeholder="—" placeholderTextColor={color.inkFaint} keyboardType="numeric" keyboardAppearance={scheme}
          selectionColor={Platform.OS === "ios" ? color.ink : color.selection}
          cursorColor={Platform.OS === "android" ? color.ink : undefined}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants" style={st.quantityUnit}>
          <Text style={st.quantityUnitText}>g</Text>
        </View>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`增加菜品 ${index} 食用量`}
        accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => step(RULER_STEP_GRAMS)}
        style={({ pressed }) => [st.stepButton, pressed && st.stepPressed, busy && base.dim]}>
        <Text style={st.stepLabel}>+</Text>
      </Pressable>
    </View>
    {quantityHint ? <Text style={st.quantityEditorHint}>{quantityHint}</Text> : null}
    <PortionRuler dishIndex={index} valueGrams={grams} baseGrams={baseGrams} disabled={busy}
      onChange={(next) => onChange(String(next))} onDragStateChange={onDragStateChange} />
    <View style={st.quickQuantities}>
      {quickQuantities(row, baseGrams, wholeEgg).map(({ label, grams, testSuffix, confirms }) => {
        const suffix = confirms ? "confirm-quantity" : testSuffix;
        const selected = Number(row.quantity) === Number(grams);
        return <Pressable key={label} testID={suffix ? `${dishId}-${suffix}` : undefined}
          accessibilityRole="button" accessibilityLabel={confirms ? `确认菜品 ${index} 克数无误`
            : suffix === "mult-1" ? `恢复 1 倍（${grams} g）` : label}
          accessibilityState={{ selected, disabled: busy }} disabled={busy} onPress={() => onChange(grams)}
          style={({ pressed }) => [st.quickQuantity, selected && st.quickQuantitySelected, pressed && base.pressed, busy && base.dim]}>
          <Text style={[st.quickQuantityText, selected && st.quickQuantityTextSelected]}>{label}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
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
  reviewGuidance: { gap: space.sm, marginBottom: space.md, padding: space.md, borderRadius: radius.sheet, borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface },
  guidanceHeader: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  guidanceIcon: { width: 36, height: 36, borderRadius: radius.badge, alignItems: "center", justifyContent: "center", backgroundColor: color.primaryContainer },
  guidanceCopy: { flex: 1, minWidth: 0, gap: space.xs },
  guidanceStatus: { ...type.label },
  confirmAll: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.mealTint },
  confirmAllText: { ...type.label, color: color.mealText },
  card: { marginBottom: space.md },
  rowHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginTop: -space.sm },
  remove: { width: 44, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  rangeRow: { flexDirection: "row", gap: space.md },
  rolePicker: { alignSelf: "flex-start", marginBottom: space.xs },
  roleToggle: { justifyContent: "center", minHeight: 44, paddingRight: 16 + space.xs },
  roleChevron: { position: "absolute", right: 0, top: 0, bottom: 0, justifyContent: "center", pointerEvents: "none" },
  roleLabel: { ...type.label, color: color.mealText },
  roleChoices: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, marginBottom: space.sm },
  quickQuantities: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  quickQuantity: { minWidth: 44, minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: 1, borderColor: color.lineStrong, alignItems: "center", justifyContent: "center", backgroundColor: color.surface },
  quickQuantitySelected: { borderColor: color.primary, backgroundColor: color.primaryContainer },
  quickQuantityText: { ...type.small, ...type.numeric, fontWeight: "600", color: color.ink },
  quickQuantityTextSelected: { color: color.onPrimaryContainer },
  quantityControl: { gap: space.sm, padding: space.md, borderRadius: radius.sheet, borderWidth: 1, borderColor: color.mealBorder, backgroundColor: color.mealSurface },
  quantityHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: space.xs },
  quantityTitleRow: { flexDirection: "row", alignItems: "baseline", gap: space.xs },
  quantityTitle: { ...type.label, color: color.mealText },
  quantityBasis: { ...type.small, color: color.inkSoft },
  quantityStatus: { ...type.small, fontWeight: "600", color: color.inkSoft, backgroundColor: color.sunken, paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill },
  quantityStatusEstimated: { color: color.mealText, backgroundColor: color.mealTintEnd },
  quantityStatusConfirmed: { color: color.onPrimaryContainer, backgroundColor: color.primaryContainer },
  quantityEditor: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  stepButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: color.mealBorder, backgroundColor: color.surface },
  stepPressed: { backgroundColor: color.mealTintEnd },
  stepLabel: { ...type.numeric, color: color.mealText, fontWeight: "600", fontSize: 23, lineHeight: 28 },
  quantityInputGroup: { flex: 1, minWidth: 0, justifyContent: "center" },
  quantityInput: {
    ...type.numeric, minWidth: 0, minHeight: 56, paddingHorizontal: space.xl, paddingVertical: space.xs,
    borderWidth: 1, borderColor: color.inputBorder, borderRadius: radius.input, backgroundColor: color.surface, color: color.ink,
    fontSize: 32, lineHeight: 40, fontWeight: "600", textAlign: "center",
  },
  quantityInputFocused: { borderColor: color.primary, borderWidth: 2 },
  quantityUnit: { position: "absolute", right: space.sm },
  quantityUnitText: { ...type.small, fontWeight: "600", color: color.inkSoft },
  quantityEditorHint: { ...type.small, color: color.mealText },
  quantityHint: { ...type.small, marginTop: space.xs },
  dishPreview: { padding: space.md, marginVertical: space.sm, borderRadius: radius.inner, borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface },
  previewTitle: { ...type.small, fontWeight: "700", color: color.ink, marginBottom: space.sm },
  previewGrid: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space.md, rowGap: space.xs },
  previewItem: { flexDirection: "row", alignItems: "baseline", flexShrink: 1, minWidth: 0, gap: 2 },
  previewLabel: { ...type.small, fontWeight: "600" },
  previewValue: { ...type.small, ...type.numeric, flexShrink: 1 },
  previewHint: { ...type.small, color: color.mealText, marginTop: space.sm },
  macroHint: { ...type.small, color: color.mealText, backgroundColor: color.mealTint, borderRadius: radius.input, paddingHorizontal: space.sm, paddingVertical: space.xs },
  referenceToggle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.pill },
  referenceTogglePressed: { backgroundColor: color.pressed },
  referenceLabel: { ...type.label, color: color.primary },
  references: { paddingHorizontal: space.sm },
  summary: { backgroundColor: color.softSurface, borderRadius: radius.inner, borderWidth: 1, borderColor: color.line, paddingHorizontal: space.sm, paddingVertical: space.sm },
  summaryHeader: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: space.xs, marginBottom: space.xs },
  summaryTitle: { ...type.small, fontWeight: "700", color: color.ink },
  summaryRow: { flexDirection: "row", gap: space.xs },
  summaryValues: { ...type.small, ...type.numeric, color: color.ink },
  summaryMetric: { flex: 1, minWidth: 0 },
  summaryMacroLabel: { flexDirection: "row", alignItems: "center", gap: space.xs },
  macroDot: { width: 6, height: 6, borderRadius: 3 },
  summaryCalories: { ...type.label, ...type.numeric },
  summaryLabel: { ...type.small, color: color.mealText },
  errorText: { ...type.small, color: color.danger },
  footer: { width: "100%", maxWidth: 680, alignSelf: "center", gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: color.line, backgroundColor: color.surface },
  secondaryActions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: space.sm, alignItems: "center", justifyContent: "center", borderRadius: radius.pill },
  reviewAction: { backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.lineStrong },
  reviewActionText: { ...type.label, color: color.onPrimaryContainer },
  fillAction: { backgroundColor: color.primaryContainer },
  confirmAction: { backgroundColor: color.primary },
  saveAction: { flex: 0, flexDirection: "row", gap: space.sm, backgroundColor: color.primary },
  confirmText: { ...type.label, color: color.onPrimary },
});
