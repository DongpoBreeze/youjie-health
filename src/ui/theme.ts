import { Platform, type TextStyle, type ViewStyle } from "react-native";

const lightBrand = {
  primary: "#1F6B58",
  onPrimary: "#FFFFFF",
  primaryContainer: "#CFEADF",
  onPrimaryContainer: "#0F4336",
  navSelection: "#C1E5D7",
  navSelectionBorder: "rgba(31, 107, 88, 0.24)",
  navSurface: "#FFFFFF",
  navBorder: "#C6D8D0",
};

const darkBrand = {
  primary: "#8FDCC5",
  onPrimary: "#08251C",
  primaryContainer: "#1D4236",
  onPrimaryContainer: "#CFF3E6",
  navSelection: "#214D3F",
  navSelectionBorder: "rgba(143, 220, 197, 0.28)",
  navSurface: "#18231F",
  navBorder: "#344840",
};

export const lightColor = {
  ...lightBrand,
  paper: "#F1F7F4",
  surface: "#FFFFFF",
  raised: "#FFFFFF",
  sunken: "#E8F1EC",
  pressed: "#DCE9E3",
  softSurface: "#F7FBF9",
  cardBorder: "#DDEAE4",
  glassSurface: Platform.OS === "web" ? "rgba(255, 255, 255, 0.80)" : "#FAFDFB",
  glassBorder: "rgba(255,255,255,0.92)",
  ink: "#14231D",
  inkSoft: "#4A5A53",
  inkFaint: "#596861",
  selection: "#1F6B582E",
  empty: "#DCE8E2",
  placeholder: "#73837C",
  line: "#DCE8E2",
  lineStrong: "#C6D8D0",
  inputBorder: "#6C7E76",
  accent: lightBrand.primary,
  accentTint: lightBrand.primaryContainer,
  pine: lightBrand.primary,
  pineTint: lightBrand.primaryContainer,
  success: "#1D7A52",
  successTint: "#DFF4EA",
  overTarget: "#A03F10",
  overTargetGraphic: "#C9541C",
  overTargetTint: "#FDE7DC",
  danger: "#C8372C",
  dangerTint: "#FFF0EC",
  now: "#D9583C",
  meal: "#E8A547",
  mealGraphic: "#B96A08",
  mealText: "#8A4F08",
  mealTint: "#FFF3E0",
  mealTintEnd: "#FFE4BF",
  mealSurface: "#FFF9F0",
  mealBorder: "#F2D8B0",
  onMeal: "#1A1408",
  training: "#177566",
  trainingText: "#12665A",
  trainingTint: "#E6F8F2",
  trainingTintEnd: "#C6ECE1",
  onTraining: "#FFFFFF",
  sleep: "#5561C8",
  sleepText: "#4650B4",
  sleepTint: "#EFF0FE",
  sleepTintEnd: "#D9DDFB",
  sleepBorder: "#CFD5F7",
  onSleep: "#FFFFFF",
  weight: "#3B709E",
  weightText: "#34597C",
  weightTint: "#EBF4FC",
  weightTintEnd: "#CFE4F6",
  onWeight: "#FFFFFF",
  macroProtein: "#D9596B",
  macroProteinText: "#A63A4B",
  macroCarbs: "#AE8210",
  macroCarbsText: "#765500",
  macroFat: "#4785B5",
  macroFatText: "#2F6690",
  auraCool: "rgba(166,227,210,0.52)",
  auraWarm: "rgba(255,210,166,0.50)",
  arcTrack: "#D5E3DC",
  arcWarmStart: "#D07A12",
  arcWarmEnd: "#B4570C",
  arcGlow: "rgba(255,196,120,0.22)",
  coverageEmptyBorder: "#7E9188",
  navBg: "rgba(255,255,255,0.88)",
  slot: "rgba(232,165,71,0.08)",
  slotPast: "rgba(232,165,71,0.14)",
  highlight: "rgba(15,67,54,0.045)",
  onInk: lightBrand.onPrimary,
  video: "#000000",
};

export type ThemeColors = typeof lightColor;

export const darkColor: ThemeColors = {
  ...darkBrand,
  paper: "#0D1614",
  surface: "#18231F",
  raised: "#22302B",
  sunken: "#22302B",
  pressed: "#2B3C36",
  softSurface: "#141E1B",
  cardBorder: "#263630",
  glassSurface: Platform.OS === "web" ? "rgba(24, 37, 34, 0.80)" : "#182522",
  glassBorder: "rgba(143,220,197,0.14)",
  ink: "#EEF5F2",
  inkSoft: "#AEBDB6",
  inkFaint: "#93A39C",
  selection: "#8FDCC53D",
  empty: "#263630",
  placeholder: "#899A93",
  line: "#263630",
  lineStrong: "#344840",
  inputBorder: "#7B9088",
  accent: darkBrand.primary,
  accentTint: darkBrand.primaryContainer,
  pine: darkBrand.primary,
  pineTint: darkBrand.primaryContainer,
  success: "#7ED89E",
  successTint: "#163326",
  overTarget: "#F7AB86",
  overTargetGraphic: "#F08A5A",
  overTargetTint: "#40261A",
  danger: "#FF9387",
  dangerTint: "#3B2324",
  now: "#F07A5E",
  meal: "#F0A63F",
  mealGraphic: "#F0A63F",
  mealText: "#F6C27A",
  mealTint: "#362A17",
  mealTintEnd: "#45351B",
  mealSurface: "#211F17",
  mealBorder: "#5A4528",
  onMeal: "#1A1408",
  training: "#4FC7AF",
  trainingText: "#86DDCA",
  trainingTint: "#15332C",
  trainingTintEnd: "#1B443A",
  onTraining: "#08251C",
  sleep: "#929DF2",
  sleepText: "#BAC1FA",
  sleepTint: "#252A47",
  sleepTintEnd: "#30375E",
  sleepBorder: "#444C7E",
  onSleep: "#0D1614",
  weight: "#7FB2DE",
  weightText: "#AED0EE",
  weightTint: "#1B2F40",
  weightTintEnd: "#234056",
  onWeight: "#0D1614",
  macroProtein: "#E87C8B",
  macroProteinText: "#F5A3AE",
  macroCarbs: "#D9B03A",
  macroCarbsText: "#EBCB6B",
  macroFat: "#6FB0DF",
  macroFatText: "#9CCBEE",
  auraCool: "rgba(47,140,120,0.34)",
  auraWarm: "rgba(168,101,46,0.28)",
  arcTrack: "#2F3F39",
  arcWarmStart: "#F7D08A",
  arcWarmEnd: "#EE9A3A",
  arcGlow: "rgba(240,166,63,0.16)",
  coverageEmptyBorder: "#6F8078",
  navBg: "rgba(24,35,31,0.90)",
  slot: "rgba(255,255,255,0.04)",
  slotPast: "rgba(255,255,255,0.07)",
  highlight: "rgba(238,245,242,0.05)",
  onInk: darkBrand.onPrimary,
  video: "#000000",
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };
export const radius = { input: 12, badge: 12, inner: 16, block: 16, sheet: 20, card: 24, pill: 999 };

const numeric: TextStyle = { fontVariant: ["tabular-nums"] };
function createType(color: ThemeColors) {
  const display: TextStyle = { fontSize: 28, lineHeight: 34, fontWeight: "600", color: color.ink, letterSpacing: -0.4 };
  const body: TextStyle = { fontSize: 14, lineHeight: 21, color: color.ink };
  const small: TextStyle = { fontSize: 12, lineHeight: 18, color: color.inkSoft };
  return {
    hero: { fontSize: 40, lineHeight: 46, fontWeight: "600", color: color.ink, ...numeric } as TextStyle,
    display,
    title: { fontSize: 22, lineHeight: 28, fontWeight: "600", color: color.ink } as TextStyle,
    heading: { fontSize: 16, lineHeight: 22, fontWeight: "600", color: color.ink } as TextStyle,
    body,
    label: { fontSize: 14, lineHeight: 20, fontWeight: "700", color: color.ink } as TextStyle,
    small,
    axis: { fontSize: 11, lineHeight: 14, color: color.inkFaint, ...numeric } as TextStyle,
    bodySoft: { ...body, color: color.inkSoft },
    reading: { ...display, ...numeric },
    cap: { ...small, fontWeight: "600", letterSpacing: 1.2, color: color.inkFaint } as TextStyle,
    mono: numeric,
    numeric,
  };
}

function createTheme(color: ThemeColors, dark: boolean) {
  const badgeIconColor = dark ? color.paper : lightBrand.onPrimary;
  const shadow: { card: ViewStyle; floating: ViewStyle } = Platform.OS === "web"
    ? {
        card: { boxShadow: dark ? "none" : "0 8px 24px -12px rgba(15,67,54,0.10), 0 1px 3px rgba(15,67,54,0.05)" },
        floating: { boxShadow: dark ? "0 8px 24px -6px rgba(0,0,0,0.40)" : "0 8px 28px -8px rgba(15,67,54,0.20), 0 2px 6px rgba(15,67,54,0.08)" },
      }
    : {
        card: dark ? { elevation: 0 } : {
          elevation: 1,
          shadowColor: lightBrand.onPrimaryContainer,
          shadowOpacity: 0.10,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        },
        floating: {
          elevation: 6,
          shadowColor: dark ? color.video : lightBrand.onPrimaryContainer,
          shadowOpacity: dark ? 0.30 : 0.16,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
        },
      };
  return {
    color,
    dark,
    type: createType(color),
    shadow,
    moduleTone: {
      meal: {
        name: "饮食", hue: color.meal, text: color.mealText, onHue: color.onMeal,
        tint: color.mealTint, tintEnd: color.mealTintEnd, icon: "restaurant-outline" as const,
        badgeBg: color.mealGraphic, badgeIconColor,
      },
      training: {
        name: "训练", hue: color.training, text: color.trainingText, onHue: color.onTraining,
        tint: color.trainingTint, tintEnd: color.trainingTintEnd, icon: "barbell-outline" as const,
        badgeBg: color.training, badgeIconColor,
      },
      sleep: {
        name: "睡眠", hue: color.sleep, text: color.sleepText, onHue: color.onSleep,
        tint: color.sleepTint, tintEnd: color.sleepTintEnd, icon: "moon-outline" as const,
        badgeBg: color.sleep, badgeIconColor,
      },
      weight: {
        name: "体重", hue: color.weight, text: color.weightText, onHue: color.onWeight,
        tint: color.weightTint, tintEnd: color.weightTintEnd, icon: "scale-outline" as const,
        badgeBg: color.weight, badgeIconColor,
      },
    },
  };
}

export type ThemeTokens = ReturnType<typeof createTheme>;
export type ModuleKind = keyof ThemeTokens["moduleTone"];
export type PrimaryModuleKind = Exclude<ModuleKind, "weight">;
export const lightTheme: ThemeTokens = createTheme(lightColor, false);
export const darkTheme: ThemeTokens = createTheme(darkColor, true);
export const themes = { light: lightTheme, dark: darkTheme };

// Compatibility for static consumers; rendered UI uses the provider hooks.
export const { color, type, shadow, moduleTone } = lightTheme;
