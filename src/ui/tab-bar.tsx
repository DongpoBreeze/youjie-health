import React from "react";
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Tab } from "./app-types";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";

export const TABS: Tab[] = ["today", "trends", "me", "settings"];
const TAB_ITEMS = {
  today: ["today", "today-outline", "今天"],
  trends: ["stats-chart", "stats-chart-outline", "趋势"],
  me: ["person", "person-outline", "我的"],
  settings: ["settings", "settings-outline", "设置"],
} as const;
export const tabLabel = (tab: Tab) => TAB_ITEMS[tab][2];

type NavigationProps = { tab: Tab; onChange: (tab: Tab) => void };

export function TabBar({ tab, bottom, onChange }: NavigationProps & { bottom: number }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.navWrap, { bottom }]} pointerEvents="box-none">
      <NavigationItems tab={tab} onChange={onChange} />
    </View>
  );
}

export function NavigationRail({ tab, onChange }: NavigationProps) {
  return <NavigationItems tab={tab} onChange={onChange} rail />;
}

function NavigationItems({ tab, onChange, rail = false }: NavigationProps & { rail?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={rail ? styles.rail : styles.nav} accessibilityRole="tablist" aria-orientation={rail ? "vertical" : "horizontal"}>
      {TABS.map((item) => (
        <NavItem key={item} tab={item} active={tab === item} rail={rail} onPress={() => onChange(item)} />
      ))}
    </View>
  );
}

function NavItem({ tab, active, rail, onPress }: { tab: Tab; active: boolean; rail: boolean; onPress: () => void }) {
  const { color } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [activeIcon, icon, label] = TAB_ITEMS[tab];
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.navItem, !rail && styles.barItem, pressed && styles.itemPressed]}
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
    nav: {
      width: "100%", maxWidth: 440, height: 64, flexDirection: "row", alignItems: "center",
      paddingHorizontal: space.xs, borderRadius: radius.card, ...shadow.card,
      ...(Platform.OS === "web"
        ? { backgroundColor: color.navBg, backdropFilter: "blur(12px)" }
        : { backgroundColor: color.surface, borderWidth: 1, borderColor: color.lineStrong }),
    } as ViewStyle,
    rail: {
      width: 96, alignSelf: "stretch", flexShrink: 0, paddingVertical: space.xl,
      paddingHorizontal: space.sm, gap: space.sm, backgroundColor: color.surface,
    },
    navItem: {
      minHeight: 64, minWidth: 0, alignItems: "center", justifyContent: "center", gap: 2,
      borderRadius: radius.card,
    },
    barItem: { flex: 1 },
    itemPressed: { backgroundColor: color.highlight },
    iconPill: {
      width: 56, maxWidth: "100%", height: 32, alignItems: "center", justifyContent: "center", borderRadius: radius.pill,
    },
    iconPillActive: { backgroundColor: color.primaryContainer },
    navLabel: { ...type.small },
    navActive: { color: color.primary, fontWeight: "700" },
  });
}
