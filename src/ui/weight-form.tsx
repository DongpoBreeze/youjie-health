import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Profile, WeightRecord } from "../types";
import { calculateProfileHealth, formatBmiDisplay, profileInputNumber, PROFILE_BODY_BOUNDS } from "../profile-health";
import { isValidWeightKg, latestWeightRecord } from "../weight-records";
import type { WeightDraft } from "./app-types";
import { Banner, Card, Field, Sheet } from "./components";
import { DateTimeField } from "./date-time-field";
import { errorText, localDateTime, parseDateTime, recordDate, timeLabel } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useThemedStyles } from "./theme-provider";
import { usePreferences } from "./preferences-provider";
import { formatWeight, formatWeightDelta, formatWeightNumber, roundWeightInput, weightUnitBounds, weightUnitLabel, weightUnitToKg, type WeightDisplayUnit } from "../weight-unit";
import { type FormSession, useFormSession } from "./useFormDraft";

type WeightState = { at: string; weight: string; note: string };

function measurementTime(value: string, initial?: WeightRecord) {
  const parsed = parseDateTime(value);
  // A note-only edit must retain seconds that the minute-precision field cannot display.
  return initial && value === localDateTime(initial.occurredAt) ? initial.occurredAt : parsed;
}

function changeLabel(delta: number) {
  if (delta !== 0 && Math.abs(delta) < 0.005) return delta > 0 ? "增加不足 0.01 kg" : "减少不足 0.01 kg";
  const amount = Math.abs(delta).toLocaleString("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  return `${delta > 0 ? "+" : delta < 0 ? "-" : ""}${amount} kg`;
}

export function WeightForm({
  initial,
  history,
  profile,
  session,
  onClose,
  onSave,
}: {
  initial?: WeightRecord;
  history: WeightRecord[];
  profile: Profile;
  session: FormSession;
  onClose: () => void;
  onSave: (draft: WeightDraft) => Promise<void>;
}) {
  const st = useThemedStyles(createStyles);
  const { weightUnit, setWeightUnit } = usePreferences();
  const weightUnitRef = useRef(weightUnit);
  const [form, setForm] = useState<WeightState>(() => ({
    at: localDateTime(initial?.occurredAt ?? new Date().toISOString()),
    weight: initial ? formatWeightNumber(initial.weightKg, weightUnit, weightUnit === "kg" ? undefined : 1) : "",
    note: initial?.note ?? "",
  }));
  const [error, setError] = useState("");
  const lifecycle = useFormSession(session, {
    onClose,
    onError: (e) => setError(errorText(e)),
  });
  const update = (patch: Partial<WeightState>) => {
    if (lifecycle.isIdle()) setForm((current) => ({ ...current, ...patch }));
  };
  useEffect(() => {
    const previousUnit = weightUnitRef.current;
    if (previousUnit === weightUnit) return;
    const value = profileInputNumber(form.weight);
    const kg = value === undefined ? undefined : weightUnitToKg(value, previousUnit);
    if (isValidWeightKg(kg)) {
      setForm((current) => ({ ...current, weight: formatWeightNumber(kg, weightUnit, 1) }));
    }
    weightUnitRef.current = weightUnit;
  }, [form.weight, weightUnit]);
  const inputValue = profileInputNumber(form.weight);
  const kg = inputValue === undefined ? undefined : roundWeightInput(weightUnitToKg(inputValue, weightUnit), 2);
  const validWeight = isValidWeightKg(kg);
  const switchWeightUnit = (next: WeightDisplayUnit) => {
    if (next === weightUnit || !lifecycle.isIdle()) return;
    const value = profileInputNumber(form.weight);
    const currentKg = value === undefined ? undefined : weightUnitToKg(value, weightUnit);
    weightUnitRef.current = next;
    if (isValidWeightKg(currentKg)) {
      setForm((current) => ({ ...current, weight: formatWeightNumber(currentKg, next, 1) }));
    }
    void setWeightUnit(next);
  };
  let occurredAt: string | null = null;
  try {
    occurredAt = measurementTime(form.at, initial);
  } catch {
    // Incomplete typing is allowed; saving reports the existing date/time validator's error.
  }
  const timestamp = occurredAt === null ? NaN : Date.parse(occurredAt);
  const previous = latestWeightRecord(history.filter((record) =>
    record.id !== initial?.id && Date.parse(record.occurredAt) <= timestamp));
  const health = calculateProfileHealth({ ...profile, weightKg: validWeight ? kg : undefined });
  const height = profile.heightCm;
  const validHeight = typeof height === "number" && Number.isFinite(height)
    && height >= PROFILE_BODY_BOUNDS.heightCm.min && height <= PROFILE_BODY_BOUNDS.heightCm.max;
  const disabled = lifecycle.saving || lifecycle.closing;
  const submit = async () => {
    if (!lifecycle.beginSave()) return;
    setError("");
    try {
      const at = measurementTime(form.at, initial);
      const value = profileInputNumber(form.weight);
      const weightKg = value === undefined ? undefined : roundWeightInput(weightUnitToKg(value, weightUnit), 2);
      if (!isValidWeightKg(weightKg)) {
        const bounds = weightUnitBounds(weightUnit);
        throw new Error(`体重应为 ${bounds.min}–${bounds.max} ${weightUnitLabel(weightUnit)} 之间的有效数字。`);
      }
      await onSave({
        occurredAt: at,
        weightKg,
        note: form.note.trim(),
        timezone: initial && form.at === localDateTime(initial.occurredAt) && initial.timezone
          ? initial.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (lifecycle.isActive()) onClose();
    } catch (e) {
      if (lifecycle.isActive()) setError(errorText(e));
    } finally {
      lifecycle.endOperation();
    }
  };
  return (
    <Sheet
      title={initial ? "编辑体重" : "记录体重"}
      tone="weight"
      onClose={lifecycle.requestClose}
      onSave={() => { void submit(); }}
      saving={lifecycle.saving}
      closing={lifecycle.closing}
    >
      {Boolean(error) && (
        <View testID="weight-form-error" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Banner text={error} danger onClose={() => setError("")} />
        </View>
      )}
      <Field
        label={`体重（${weightUnitLabel(weightUnit)}）`}
        labelAccessory={<View style={st.unitChoices}>
          {(["kg", "jin", "lb"] as const).map((unit) => <Pressable key={unit}
            testID={`weight-unit-${unit}`} accessibilityRole="radio" accessibilityLabel={`体重单位 ${weightUnitLabel(unit)}`}
            aria-checked={weightUnit === unit} accessibilityState={{ checked: weightUnit === unit, disabled }}
            disabled={disabled} onPress={() => switchWeightUnit(unit)}
            style={[st.unitChoice, weightUnit === unit && st.unitChoiceOn]}>
            <Text style={[st.unitChoiceText, weightUnit === unit && st.unitChoiceTextOn]}>{weightUnitLabel(unit)}</Text>
          </Pressable>)}
        </View>}
        value={form.weight}
        onChangeText={(weight) => update({ weight })}
        placeholder={weightUnit === "kg" ? "20–300，可填写小数" : `${weightUnitBounds(weightUnit).min}–${weightUnitBounds(weightUnit).max} ${weightUnitLabel(weightUnit)}，可填写小数`}
        keyboardType="numeric"
        disabled={disabled}
      />
      <DateTimeField
        label="测量时间（YYYY-MM-DD HH:mm）"
        pickerLabel="选择测量时间"
        tone="weight"
        value={form.at}
        onChangeText={(at) => update({ at })}
        disabled={disabled}
      />
      <Card testID="weight-form-preview" style={st.preview}>
        <View accessibilityLiveRegion="polite">
          <Text accessibilityRole="header" style={st.heading}>本次测量</Text>
          <View style={st.readings}>
            <View style={st.reading}>
              <Text style={st.label}>BMI</Text>
              <Text testID="weight-bmi-preview" style={st.value}>{health.bmi === null ? "—" : formatBmiDisplay(health.bmi)}</Text>
            </View>
            <View style={st.reading}>
              <Text style={st.detail}>与上次测量相比</Text>
              <Text testID="weight-change-preview" style={st.detail}>
                {!validWeight || !Number.isFinite(timestamp) ? "待填写" : previous
                  ? weightUnit === "kg" ? changeLabel(kg! - previous.weightKg) : formatWeightDelta(kg! - previous.weightKg, weightUnit)
                  : "暂无上次测量"}
              </Text>
            </View>
          </View>
          <Text testID="weight-previous-measurement" style={st.detail}>
            {!Number.isFinite(timestamp) ? "填写有效测量时间后比较。" : previous
              ? `上次：${recordDate(previous)} ${timeLabel(previous.occurredAt)} · ${formatWeight(previous.weightKg, weightUnit)}`
              : "此测量时间之前还没有体重记录。"}
          </Text>
          <Text style={st.detail}>
            {validHeight ? `按资料身高 ${height} cm 计算 BMI${health.age.adultApplicable ? "。" : "，需分龄解读。"}` : "在资料中填写有效身高后显示 BMI。"}
          </Text>
        </View>
      </Card>
      <Field
        label="备注（可选）"
        value={form.note}
        onChangeText={(note) => update({ note })}
        placeholder="例如：晨起测量"
        multiline
        disabled={disabled}
      />
      <Text style={st.detail}>保存后按最新测量同步身体参考体重。热量目标可在「我的 → 修改目标与资料」按需调整。</Text>
    </Sheet>
  );
}

const createStyles = ({ moduleTone, type }: ThemeTokens) => StyleSheet.create({
  preview: { backgroundColor: moduleTone.weight.tint, marginBottom: space.xl },
  heading: { ...type.heading, color: moduleTone.weight.text },
  readings: { flexDirection: "row", flexWrap: "wrap", gap: space.lg, marginTop: space.md },
  reading: { flexGrow: 1, flexBasis: 120, minWidth: 0 },
  label: { ...type.small, fontWeight: "700" },
  value: { ...type.title, ...type.numeric, marginTop: space.xs },
  detail: { ...type.small, ...type.numeric, marginTop: space.sm },
  unitChoices: { flexDirection: "row", gap: space.xs, padding: 3, borderRadius: radius.pill, backgroundColor: moduleTone.weight.tint },
  unitChoice: { minWidth: 44, minHeight: 44, paddingHorizontal: space.sm, alignItems: "center", justifyContent: "center", borderRadius: radius.pill },
  unitChoiceOn: { backgroundColor: moduleTone.weight.hue },
  unitChoiceText: { ...type.small, color: moduleTone.weight.text, fontWeight: "700" },
  unitChoiceTextOn: { color: moduleTone.weight.onHue },
});
