import React from "react";
import { Platform, StyleSheet, Text, View, type ViewStyle } from "react-native";
import type { CalorieTargetEvaluation } from "../calorie-status";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";

const arcSteps = 60;
const arcRadius = 106;
const centerY = 116;
const glowCenterY = 98;
const webGlowDiameter = 160;
const glowLayers = [
  { diameter: 160, opacity: 0.07 },
  { diameter: 132, opacity: 0.09 },
  { diameter: 104, opacity: 0.10 },
  { diameter: 76, opacity: 0.11 },
];
const directions = Array.from({ length: arcSteps + 1 }, (_, index) => {
  const angle = -195 + index * 3.5;
  const radians = angle * Math.PI / 180;
  return { x: Math.cos(radians), y: Math.sin(radians), rotation: `${angle - 90}deg` };
});

function tickPosition(index: number, width: number, height: number, outerRadius = arcRadius): ViewStyle {
  const { x, y, rotation } = directions[index];
  const middleRadius = outerRadius - height / 2;
  return {
    left: "50%", marginLeft: x * middleRadius - width / 2,
    top: centerY + y * middleRadius - height / 2,
    width, height, transform: [{ rotate: rotation }],
  };
}

function warmTickColors(start: string, end: string) {
  const channels = [1, 3, 5].map((offset) => [
    parseInt(start.slice(offset, offset + 2), 16),
    parseInt(end.slice(offset, offset + 2), 16),
  ]);
  return directions.map((_, index) => `rgb(${channels.map(([from, to]) =>
    Math.round(from + (to - from) * index / arcSteps),
  ).join(", ")})`);
}

export function CalorieArcGauge({ evaluation, calorieLabel, calorieSubtotal }: {
  evaluation: CalorieTargetEvaluation;
  calorieLabel: string | null;
  calorieSubtotal: boolean;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const { state, incomplete, range, target, percent, percentLabel, deltaLabel, barMinRatio, barMaxRatio, barTargetPosition } = evaluation;
  const targetTick = target === null ? null : Math.round(barTargetPosition * arcSteps);
  const lowerCount = barMinRatio === null ? 0 : Math.round(barMinRatio * arcSteps);
  const upperCount = barMaxRatio === null ? lowerCount : Math.round(barMaxRatio * arcSteps);
  const warmColors = warmTickColors(color.arcWarmStart, color.arcWarmEnd);
  const maxPercent = 100 / barTargetPosition;
  const now = percent === null ? undefined : Math.min(percent, maxPercent);
  const valueText = state === "no-target" ? "未设置热量目标" : state === "unknown" || !range
    ? "暂无可对比的热量数据"
    : `${range.min === range.max ? Math.round(range.min) : `${Math.floor(range.min)}～${Math.ceil(range.max)}`} kcal，目标 ${target} kcal，占目标 ${percentLabel}，${deltaLabel}`;
  const tone = state === "over" ? { text: color.overTarget, tint: color.overTargetTint }
    : state === "crossing" ? { text: color.mealText, tint: color.mealTint }
      : state === "within" ? { text: color.primary, tint: color.primaryContainer }
        : { text: color.inkSoft, tint: color.sunken };

  return (
    <View
      testID="today-target-progress"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={incomplete ? "已知热量小计中点占目标" : "热量估算中点占目标"}
      accessibilityValue={now === undefined ? { text: valueText } : { min: 0, max: maxPercent, now, text: valueText }}
      aria-valuemin={now === undefined ? undefined : 0}
      aria-valuemax={now === undefined ? undefined : maxPercent}
      aria-valuenow={now}
      aria-valuetext={valueText}
      style={st.gauge}
    >
      <View style={st.dial}>
        <View aria-hidden pointerEvents="none" style={StyleSheet.absoluteFill}>
          {Platform.OS === "web" ? <View style={[st.glow, st.webGlow]} /> : glowLayers.map(({ diameter, opacity }) => (
            <View key={diameter} style={[st.glow, {
              width: diameter, height: diameter, marginLeft: -diameter / 2, top: glowCenterY - diameter / 2,
              opacity, backgroundColor: color.arcGlow,
            }]} />
          ))}
          <View testID="today-target-progress-fill" style={[st.fillSummary, {
            backgroundColor: state === "over" ? color.overTargetGraphic : color.mealGraphic,
          }]} />
          {directions.map((_, index) => {
            const arcState = index < lowerCount ? "lower" : index < upperCount ? "upper" : "empty";
            return (
              <View key={index} testID={`today-target-arc-tick-${index}`} {...(Platform.OS === "web" && { dataSet: { arcState } })} style={[
                st.tick,
                tickPosition(index, 3, arcState === "upper" ? 12 : 16),
                { backgroundColor: arcState === "empty" ? color.arcTrack : state === "over" ? color.overTargetGraphic : warmColors[index] },
                arcState === "upper" && st.uncertainTick,
              ]} />
            );
          })}
          {targetTick !== null && (
            <View testID="today-target-marker" {...(Platform.OS === "web" && { dataSet: { arcIndex: targetTick } })} style={[
              st.tick, tickPosition(targetTick, 5, 26, arcRadius + 3),
              { backgroundColor: state === "over" ? color.surface : color.ink },
              state === "over" && st.overMarker,
            ]} />
          )}
        </View>
        <View style={st.readout}>
          <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.25} style={[st.calories, calorieLabel === null && st.unknown]}>
            {calorieLabel ?? "未知"}
          </Text>
          {calorieLabel !== null && <Text style={st.small}>kcal · {calorieSubtotal ? "已知小计" : "估算"}</Text>}
        </View>
      </View>
      <View style={st.targetRow}>
        <Text style={st.targetCaption} maxFontSizeMultiplier={1.25}>
          {target === null ? "未设置热量目标" : `目标 ${target} kcal`}
        </Text>
        <View style={[st.status, { backgroundColor: tone.tint }]}>
          {deltaLabel && <Text testID="today-target-delta" style={[st.statusText, { color: tone.text }]}>{deltaLabel}</Text>}
          {deltaLabel && <Text aria-hidden style={[st.small, { color: tone.text }]}>·</Text>}
          <Text testID="today-target-percent" style={[st.statusText, { color: tone.text }]}>
            {target === null ? "可在「我的」中设置" : percentLabel}
          </Text>
        </View>
      </View>
    </View>
  );
}

function createStyles({ color, type }: ThemeTokens) {
  return StyleSheet.create({
    gauge: { alignItems: "center" },
    dial: { width: "100%", maxWidth: 284, height: 150 },
    tick: { position: "absolute", borderRadius: radius.pill },
    uncertainTick: { opacity: 0.38 },
    overMarker: { borderWidth: 1, borderColor: color.overTargetGraphic },
    fillSummary: { position: "absolute", width: 0, height: 0 },
    glow: { position: "absolute", left: "50%", borderRadius: radius.pill },
    webGlow: {
      width: webGlowDiameter, height: webGlowDiameter, marginLeft: -webGlowDiameter / 2, top: glowCenterY - webGlowDiameter / 2,
      backgroundImage: `radial-gradient(circle, ${color.arcGlow} 0%, transparent 72%)`,
    } as ViewStyle,
    readout: { position: "absolute", top: 62, left: "50%", marginLeft: -76, width: 152, alignItems: "center", gap: 1 },
    calories: { ...type.hero, fontSize: 48, lineHeight: 56, textAlign: "center", maxWidth: "100%" },
    unknown: { color: color.inkSoft },
    small: { ...type.small },
    targetRow: { width: "100%", flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: space.sm },
    targetCaption: { ...type.small, ...type.numeric, maxWidth: "100%", flexShrink: 1, textAlign: "center" },
    status: {
      flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center",
      gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.pill,
    },
    statusText: { ...type.small, ...type.numeric, fontWeight: "600", flexShrink: 1, textAlign: "center" },
  });
}
