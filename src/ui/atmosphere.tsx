import React from "react";
import { Ionicons } from "@expo/vector-icons";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { radius, type ModuleKind } from "./theme";
import { useTheme } from "./theme-provider";

const haloLayers = [
  { diameter: 440, opacity: 0.18 },
  { diameter: 320, opacity: 0.27 },
];

function NativeHalo({ color, side }: { color: string; side: "left" | "right" }) {
  return haloLayers.map(({ diameter, opacity }) => (
    <View
      key={diameter}
      style={[styles.halo, {
        width: diameter,
        height: diameter,
        top: 42 - diameter / 2,
        [side]: 44 - diameter / 2,
        backgroundColor: color,
        opacity,
      }]}
    />
  ));
}

export function AtmosphereBackdrop() {
  const { color } = useTheme();
  const web = Platform.OS === "web";
  const gradient = web ? {
    backgroundImage: [
      `radial-gradient(ellipse 63% 82% at 5% 0%, ${color.auraCool}, transparent)`,
      `radial-gradient(ellipse 58% 78% at 98% 8%, ${color.auraWarm}, transparent)`,
    ].join(", "),
  } as ViewStyle : undefined;

  return (
    <View aria-hidden pointerEvents="none" style={[styles.backdrop, gradient]}>
      {!web && (
        <>
          <NativeHalo side="left" color={color.auraCool} />
          <NativeHalo side="right" color={color.auraWarm} />
        </>
      )}
    </View>
  );
}

export function ModuleSurface({ kind, style, children, testID }: {
  kind: ModuleKind;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  testID?: string;
}) {
  const { color, moduleTone, shadow } = useTheme();
  const tone = moduleTone[kind];
  const web = Platform.OS === "web";
  const background = {
    backgroundColor: tone.tint,
    borderColor: color.cardBorder,
    ...(web && { backgroundImage: `linear-gradient(160deg, ${tone.tint} 0%, ${tone.tintEnd} 100%)` }),
  };

  return (
    <View testID={testID} style={[styles.surface, background, shadow.card, style]}>
      {!web && (
        <View
          aria-hidden
          pointerEvents="none"
          style={[styles.surfaceClip, { borderRadius: StyleSheet.flatten(style)?.borderRadius ?? radius.card }]}
        >
          <View style={[styles.surfaceHighlight, { backgroundColor: tone.tintEnd }]} />
        </View>
      )}
      {children}
    </View>
  );
}

export function ModuleIconBadge({ kind, size = 36, iconSize = 18 }: {
  kind: ModuleKind;
  size?: number;
  iconSize?: number;
}) {
  const { moduleTone } = useTheme();
  const tone = moduleTone[kind];

  return (
    <View aria-hidden style={[styles.badge, { width: size, height: size, backgroundColor: tone.badgeBg }]}>
      <Ionicons name={tone.icon} size={iconSize} color={tone.badgeIconColor} />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 340,
    overflow: "hidden",
  },
  halo: { position: "absolute", borderRadius: radius.pill },
  surface: { borderRadius: radius.card, borderWidth: 1 },
  // Clip only the decoration so the outer surface can cast a native shadow.
  surfaceClip: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  surfaceHighlight: {
    position: "absolute",
    width: "82%",
    height: "165%",
    right: "-27%",
    bottom: "-80%",
    borderRadius: radius.pill,
    opacity: 0.45,
  },
  badge: { borderRadius: radius.badge, alignItems: "center", justifyContent: "center" },
});
