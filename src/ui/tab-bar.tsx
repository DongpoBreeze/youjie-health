import React from "react";
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Tab } from "./app-types";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { PressScale } from "./motion";

export const TABS: Tab[] = ["today", "trends", "me", "settings"];
const TAB_ITEMS = {
  today: ["today", "today-outline", "今天"],
  trends: ["stats-chart", "stats-chart-outline", "趋势"],
  me: ["person", "person-outline", "我的"],
  settings: ["settings", "settings-outline", "设置"],
} as const;
export const tabLabel = (tab: Tab) => TAB_ITEMS[tab][2];

export function TabBar({ tab, bottom, onChange, onAddMeal }: {
  tab: Tab;
  bottom: number;
  onChange: (tab: Tab) => void;
  onAddMeal?: () => void;
}) {
  const { color } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.navWrap, { bottom }]} pointerEvents="box-none">
      <View style={styles.navRow} pointerEvents="box-none">
        <View style={styles.nav} accessibilityRole="tablist" aria-orientation="horizontal">
          {TABS.map((item) => (
            <NavItem key={item} tab={item} active={tab === item} onPress={() => onChange(item)} />
          ))}
        </View>
        {onAddMeal && (
          <PressScale accessibilityRole="button" accessibilityLabel="记饮食" onPress={onAddMeal} style={styles.addMeal}>
            <Ionicons name="add" size={20} color={color.onPrimary} />
            <Text style={styles.addMealLabel}>记饮食</Text>
          </PressScale>
        )}
      </View>
    </View>
  );
}

function NavItem({ tab, active, onPress }: { tab: Tab; active: boolean; onPress: () => void }) {
  const { color } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [activeIcon, icon, label] = TAB_ITEMS[tab];
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.navItem, pressed && styles.itemPressed]}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      aria-selected={active}
    >
      <View style={[styles.iconPill, active && styles.iconPillActive]}>
        <Ionicons name={active ? activeIcon : icon} size={22} color={active ? color.onPrimaryContainer : color.inkSoft} />
      </View>
      <Text style={[styles.navLabel, active && styles.navActive]}>{label}</Text>
    </Pressable>
  );
}

function createStyles({ color, shadow, type }: ThemeTokens) {
  return StyleSheet.create({
    navWrap: {
      position: "absolute", left: 14, right: 14, alignItems: "center",
    },
    navRow: { width: "100%", maxWidth: 420, flexDirection: "row", alignItems: "center", gap: 10 },
    nav: {
      flex: 1, minWidth: 0, height: 60, flexDirection: "row", alignItems: "center",
      paddingHorizontal: space.xs, borderRadius: radius.pill, borderWidth: 1, ...shadow.floating,
      ...(Platform.OS === "web"
        ? { backgroundColor: color.navBg, borderColor: color.glassBorder, backdropFilter: "blur(14px)" }
        : { backgroundColor: color.surface, borderColor: color.lineStrong }),
    } as ViewStyle,
    navItem: {
      flex: 1, height: "100%", minWidth: 0, alignItems: "center", justifyContent: "center", gap: 2,
      borderRadius: radius.card,
    },
    itemPressed: { backgroundColor: color.highlight },
    iconPill: {
      width: 56, maxWidth: "100%", height: 32, alignItems: "center", justifyContent: "center", borderRadius: radius.pill,
    },
    iconPillActive: { backgroundColor: color.primaryContainer },
    navLabel: { ...type.small },
    navActive: { color: color.primary, fontWeight: "600" },
    addMeal: {
      width: 60, height: 60, borderRadius: 30, flexShrink: 0, backgroundColor: color.primary,
      alignItems: "center", justifyContent: "center", ...shadow.floating,
    },
    addMealLabel: { fontSize: 11, lineHeight: 15, fontWeight: "600", color: color.onPrimary },
  });
}
