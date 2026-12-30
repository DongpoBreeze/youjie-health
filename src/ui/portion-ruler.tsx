import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Platform, StyleSheet, Text, View, type ViewStyle } from "react-native";
import {
  clampRulerGrams, RULER_DEFAULT_EMPTY_GRAMS, RULER_MAX_GRAMS, RULER_MIN_GRAMS,
  RULER_PX_PER_GRAM, RULER_STEP_GRAMS, snapRulerGrams, stepRulerGrams, visibleRulerTicks,
} from "../portion-ruler-math";
import { type ThemeTokens } from "./theme";
import { useThemedStyles } from "./theme-provider";

const keyDeltas = new Map([
  ["ArrowLeft", -RULER_STEP_GRAMS], ["ArrowDown", -RULER_STEP_GRAMS],
  ["ArrowRight", RULER_STEP_GRAMS], ["ArrowUp", RULER_STEP_GRAMS],
  ["PageDown", -50], ["PageUp", 50],
]);

type Props = {
  valueGrams: number | null;
  baseGrams: number | null;
  disabled?: boolean;
  dishIndex: number;
  onChange: (grams: number) => void;
  onDragStateChange?: (dragging: boolean) => void;
};

export function PortionRuler({ valueGrams, baseGrams, disabled = false, dishIndex, onChange, onDragStateChange }: Props) {
  const st = useThemedStyles(createStyles);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const center = clampRulerGrams(valueGrams ?? RULER_DEFAULT_EMPTY_GRAMS);
  const outOfRange = valueGrams !== null && valueGrams > RULER_MAX_GRAMS;
  const dragDisabled = disabled || outOfRange;
  const latest = useRef({ center, valueGrams, dragDisabled, onChange, onDragStateChange });
  latest.current = { center, valueGrams, dragDisabled, onChange, onDragStateChange };
  const initialDx = useRef(0);
  const drag = useRef<{ center: number; lastGrams: number | null; initialDx: number } | null>(null);

  const finishDrag = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    latest.current.onDragStateChange?.(false);
  }, []);

  useEffect(() => {
    if (dragDisabled) finishDrag();
  }, [dragDisabled, finishDrag]);

  useEffect(() => () => {
    if (!drag.current) return;
    drag.current = null;
    latest.current.onDragStateChange?.(false);
  }, []);

  const handlers = useMemo(() => {
    const applyDelta = (dx: number) => {
      const active = drag.current;
      const current = latest.current;
      if (!active || current.dragDisabled) return;
      // Sliding the scale left brings higher values under the fixed pointer.
      const totalDx = active.initialDx + dx;
      const next = snapRulerGrams(active.center - totalDx / RULER_PX_PER_GRAM);
      if (next === active.lastGrams) return;
      if (totalDx > 0 && active.lastGrams !== null && next > active.lastGrams) return;
      active.lastGrams = next;
      current.onChange(next);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_event, gesture) => {
        if (latest.current.dragDisabled || Math.abs(gesture.dx) <= 6 || Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.2) return false;
        // PanResponder resets dx to zero on grant. Keep the movement that crossed the threshold.
        initialDx.current = gesture.dx;
        return true;
      },
      onPanResponderGrant: () => {
        const current = latest.current;
        if (current.dragDisabled) return;
        drag.current = { center: current.center, lastGrams: current.valueGrams, initialDx: initialDx.current };
        setDragging(true);
        current.onDragStateChange?.(true);
        applyDelta(0);
      },
      onPanResponderMove: (_event, gesture) => applyDelta(gesture.dx),
      onPanResponderRelease: finishDrag,
      onPanResponderTerminate: finishDrag,
      onPanResponderTerminationRequest: () => false,
    });
  }, [finishDrag]);

  const adjust = (delta: number) => {
    if (disabled) return;
    const next = stepRulerGrams(valueGrams, delta);
    if (next !== valueGrams) onChange(next);
  };
  const valueText = valueGrams === null ? `留空，刻度尺起点 ${center} 克` : `${valueGrams} 克`;
  const outOfRangeHint = `超出刻度上限（${RULER_MAX_GRAMS} g），请直接输入或点 − / + 调整`;
  const baseOffset = baseGrams !== null && baseGrams >= RULER_MIN_GRAMS && baseGrams <= RULER_MAX_GRAMS
    ? (baseGrams - center) * RULER_PX_PER_GRAM : null;
  const webProps = Platform.OS === "web" ? {
    onKeyDown: (event: React.KeyboardEvent) => {
      const delta = keyDeltas.get(event.key);
      if (delta === undefined || disabled) return;
      event.preventDefault();
      adjust(delta);
    },
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    "aria-disabled": disabled,
    "aria-valuemin": RULER_MIN_GRAMS,
    "aria-valuemax": RULER_MAX_GRAMS,
    "aria-valuenow": center,
    "aria-valuetext": valueText,
  } : {};

  return (
    <>
      <View
        {...handlers.panHandlers}
        {...webProps}
        testID={`review-dish-${dishIndex}-ruler`}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`菜品 ${dishIndex} 食用量刻度尺`}
        accessibilityHint={outOfRange ? outOfRangeHint : "横向拖动调整克数，也可用方向键按五克调整。"}
        accessibilityState={{ disabled }}
        accessibilityValue={{ min: RULER_MIN_GRAMS, max: RULER_MAX_GRAMS, now: center, text: valueText }}
        accessibilityActions={[{ name: "increment", label: "增加五克" }, { name: "decrement", label: "减少五克" }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "increment") adjust(RULER_STEP_GRAMS);
          if (event.nativeEvent.actionName === "decrement") adjust(-RULER_STEP_GRAMS);
        }}
        tabIndex={disabled ? -1 : 0}
        style={[st.ruler, focused && st.focused, Platform.OS === "web" && ({
          touchAction: "pan-y", userSelect: "none", cursor: dragDisabled ? "default" : dragging ? "grabbing" : "grab",
        } as unknown as ViewStyle)]}
      >
        <View style={StyleSheet.absoluteFill} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants">
          {width > 0 && visibleRulerTicks(center, width).map(({ grams, offsetPx, major, halfMajor }) => (
            <View key={grams} style={[st.tickPosition, { left: width / 2 + offsetPx }]}>
              <View style={[st.tick, halfMajor && st.tickHalf, major && st.tickMajor]} />
              {major && <Text style={st.tickLabel}>{grams}</Text>}
            </View>
          ))}
          {baseOffset !== null && Math.abs(baseOffset) <= width / 2 && <View style={[st.baseMarker, { left: width / 2 + baseOffset }]} />}
          <View style={st.pointer} />
        </View>
      </View>
      {outOfRange && <Text testID={`review-dish-${dishIndex}-ruler-hint`} style={st.rangeHint}>{outOfRangeHint}</Text>}
    </>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  ruler: { height: 60, borderRadius: 14, borderWidth: 1, borderColor: color.line, backgroundColor: color.surface, overflow: "hidden" },
  focused: { borderColor: color.primary, outlineColor: color.primary, outlineStyle: "solid", outlineWidth: 1 },
  rangeHint: { ...type.small, color: color.mealText },
  tickPosition: { position: "absolute", top: 0, bottom: 0 },
  tick: { position: "absolute", top: 28, width: 1, height: 8, backgroundColor: color.lineStrong },
  tickHalf: { top: 23, height: 13, backgroundColor: color.inputBorder },
  tickMajor: { top: 18, height: 18, backgroundColor: color.inputBorder },
  tickLabel: { ...type.axis, position: "absolute", top: 40, width: 36, marginLeft: -18, textAlign: "center" },
  baseMarker: { position: "absolute", top: 3, width: 6, height: 6, marginLeft: -3, borderRadius: 3, backgroundColor: color.primary },
  pointer: { position: "absolute", left: "50%", top: 9, width: 3, height: 32, marginLeft: -1.5, borderRadius: 2, backgroundColor: color.mealGraphic },
});
