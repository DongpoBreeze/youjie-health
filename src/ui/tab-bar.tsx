import React, { useLayoutEffect, useRef, useState } from "react";
import { Animated, Platform, StyleSheet, Text, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Tab } from "./app-types";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { PressScale, useReducedMotion } from "./motion";

export const TABS: Tab[] = ["today", "trends", "me", "settings"];
const TAB_ITEMS = {
  today: ["today", "today-outline", "今天"],
  trends: ["stats-chart", "stats-chart-outline", "趋势"],
  me: ["person", "person-outline", "我的"],
  settings: ["settings", "settings-outline", "设置"],
} as const;
export const tabLabel = (tab: Tab) => TAB_ITEMS[tab][2];

export function TabBar({ tab, bottom, onChange, onReselect }: {
  tab: Tab;
  bottom: number;
  onChange: (tab: Tab) => void;
  onReselect?: (tab: Tab) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const reduceMotion = useReducedMotion();
  const selected = TABS.indexOf(tab);
  const [trackWidth, setTrackWidth] = useState(0);
  const slide = useRef(new Animated.Value(selected)).current;
  const measured = useRef(false);

  useLayoutEffect(() => {
    if (!measured.current || reduceMotion) {
      slide.setValue(selected);
      return;
    }
    const animation = Animated.timing(slide, {
      toValue: selected,
      duration: 220,
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [reduceMotion, selected, slide]);

  const measureTrack = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (!measured.current) {
      slide.setValue(selected);
      measured.current = true;
    }
    setTrackWidth(nextWidth);
  };
  const itemWidth = trackWidth / TABS.length;
  return (
    <View style={[styles.navWrap, { bottom }]} pointerEvents="box-none">
      <View style={styles.nav} accessibilityRole="tablist" aria-orientation="horizontal">
        <View style={styles.track} onLayout={measureTrack}>
          {itemWidth > 0 && <Animated.View pointerEvents="none" style={[styles.selection, {
            width: itemWidth,
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, itemWidth] }) }],
          }]} />}
          {TABS.map((item) => (
            <NavItem key={item} tab={item} active={tab === item} reduceMotion={reduceMotion}
              onPress={() => tab === item ? onReselect?.(item) : onChange(item)} />
          ))}
        </View>
      </View>
    </View>
  );
}

function NavItem({ tab, active, reduceMotion, onPress }: { tab: Tab; active: boolean; reduceMotion: boolean; onPress: () => void }) {
  const { color } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [activeIcon, icon, label] = TAB_ITEMS[tab];
  const itemId = `tab-${tab}`;
  return (
    <PressScale
      testID={itemId}
      onPress={onPress}
      style={styles.navItem}
      scaleTo={reduceMotion ? 1 : 0.93}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      aria-selected={active}
    >
      <View style={styles.itemContent}>
        <Ionicons name={active ? activeIcon : icon} size={21} color={active ? color.onPrimaryContainer : color.inkFaint} />
        <Text style={[styles.navLabel, { color: active ? color.onPrimaryContainer : color.inkFaint }, active && styles.navActive]}
          maxFontSizeMultiplier={1.2}>{label}</Text>
      </View>
    </PressScale>
  );
}

function createStyles({ color, shadow, type }: ThemeTokens) {
  return StyleSheet.create({
    navWrap: {
      position: "absolute", left: 14, right: 14, alignItems: "center",
    },
    nav: {
      width: "100%", maxWidth: 420, height: 62, padding: 5, borderRadius: radius.pill, borderWidth: 1,
      backgroundColor: color.navSurface, borderColor: color.navBorder, ...shadow.floating,
    } as ViewStyle,
    track: { flex: 1, flexDirection: "row", position: "relative" },
    selection: {
      position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: radius.pill, borderWidth: 1,
      backgroundColor: color.navSelection, borderColor: color.navSelectionBorder,
    },
    navItem: {
      flex: 1, height: "100%", minWidth: 0, alignItems: "center", justifyContent: "center", zIndex: 1,
    },
    itemContent: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center", gap: 1 },
    navLabel: { ...type.small, lineHeight: 16 },
    navActive: { fontWeight: "700" },
  });
}
