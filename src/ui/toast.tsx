import React, { useEffect, useRef, useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { useReducedMotion } from "./motion";

export type ToastTone = "info" | "success" | "warning" | "danger";

export type ToastProps = {
  message: string;
  tone?: ToastTone;
  /** Auto-dismiss delay in ms; 0 or undefined disables auto-dismiss. */
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
  testID?: string;
};

const TONE_ICON = {
  info: "information-circle-outline",
  success: "checkmark-circle-outline",
  warning: "warning-outline",
  danger: "alert-circle-outline",
} as const;

export function Toast({
  message,
  tone = "info",
  durationMs,
  actionLabel,
  onAction,
  onDismiss,
  testID,
}: ToastProps) {
  const { color } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [entrance] = useState(() => new Animated.Value(0));
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (reduceMotion || !message.trim()) return;
    entrance.setValue(0);
    const animation = Animated.spring(entrance, {
      toValue: 1,
      speed: 20,
      bounciness: 3,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [entrance, message, reduceMotion]);

  useEffect(() => {
    if (!message.trim() || durationMs === undefined || !Number.isFinite(durationMs) || durationMs <= 0) return;
    const timer = setTimeout(() => dismissRef.current(), durationMs);
    return () => clearTimeout(timer);
  }, [durationMs, message]);

  if (!message.trim()) return null;

  const toneColor = tone === "success" ? color.success
    : tone === "warning" ? color.mealText
      : tone === "danger" ? color.danger : color.pine;
  const toneTint = tone === "success" ? color.successTint
    : tone === "warning" ? color.mealTint
      : tone === "danger" ? color.dangerTint : color.pineTint;

  return (
    <View pointerEvents="box-none" style={[styles.overlay, { paddingTop: Math.max(insets.top, 8) + space.sm }]}>
      <Animated.View
        testID={testID}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.card,
          !reduceMotion && { opacity: entrance, transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }] },
        ]}
      >
        <View style={[styles.toneIcon, { backgroundColor: toneTint }]}>
          <Ionicons name={TONE_ICON[tone]} size={21} color={toneColor} />
        </View>
        <Text style={styles.message}>{message}</Text>
        {actionLabel && onAction ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            hitSlop={8}
            onPress={onAction}
            style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          >
            <Text style={[styles.actionText, { color: toneColor }]}>{actionLabel}</Text>
          </Pressable>
        ) : null}
        <Pressable
          testID={testID ? `${testID}-dismiss` : undefined}
          accessibilityRole="button"
          accessibilityLabel="关闭提示"
          hitSlop={8}
          onPress={onDismiss}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={18} color={color.inkFaint} />
        </Pressable>
        <View aria-hidden pointerEvents="none" style={styles.cardOutline} />
      </Animated.View>
    </View>
  );
}

function createStyles({ color, shadow }: ThemeTokens) {
  return StyleSheet.create({
    overlay: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 1000,
      elevation: 12,
      alignItems: "center",
      paddingHorizontal: space.lg,
    },
    card: {
      width: "100%",
      maxWidth: 680,
      minHeight: 54,
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingVertical: 10,
      paddingHorizontal: space.md,
      backgroundColor: color.raised,
      borderRadius: radius.card,
      ...shadow.floating,
    },
    cardOutline: {
      ...StyleSheet.absoluteFill,
      borderRadius: radius.card,
      borderWidth: 1,
      borderColor: color.cardBorder,
    },
    toneIcon: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.inner,
    },
    message: {
      flex: 1,
      minWidth: 0,
      color: color.ink,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: "600",
    },
    action: {
      minHeight: 36,
      justifyContent: "center",
      paddingHorizontal: space.xs,
    },
    actionText: { fontSize: 13, lineHeight: 18, fontWeight: "700" },
    close: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.pill,
    },
    pressed: { opacity: 0.68 },
  });
}
