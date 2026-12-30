import { Platform, type TextStyle, type ViewStyle } from "react-native";

const lightBrand = {
  primary: "#2F4A3F",
  onPrimary: "#FFFFFF",
  primaryContainer: "#DCE7E0",
  onPrimaryContainer: "#1D352B",
};

const darkBrand = {
  primary: "#B4CDBF",
  onPrimary: "#11211A",
  primaryContainer: "#20362D",
  onPrimaryContainer: "#D6E9DE",
};

export const lightColor = {
  ...lightBrand,
  paper: "#F4F5F1",
  surface: "#FFFFFF",
  raised: "#FFFFFF",
  sunken: "#ECEEE8",
  pressed: "#E2E5DD",
  softSurface: "#F9FAF7",
  ink: "#1A1A1A",
  inkSoft: "#5F5E5A",
  inkFaint: "#6F6E69",
  selection: "#2F4A3F2E",
  empty: "#E3E6DF",
  placeholder: "#858480",
  line: "#E3E6DF",
  lineStrong: "#D6DAD1",
  inputBorder: "#7C8178",
  accent: lightBrand.primary,
  accentTint: lightBrand.primaryContainer,
  pine: lightBrand.primary,
  pineTint: lightBrand.primaryContainer,
  success: "#2E7646",
  successTint: "#E2F3E8",
  overTarget: "#A84817",
  overTargetTint: "#FCEAE1",
  meal: "#E8A547",
  mealGraphic: "#B8761A",
  mealText: "#956118",
  mealTint: "#FBEFD9",
  mealBorder: "#F2DDB5",
  training: "#1F6F62",
  trainingText: "#347567",
  trainingTint: "#E3F1EE",
  sleep: "#4854B8",
  sleepText: "#4854B8",
  sleepTint: "#E8EAF6",
  sleepBorder: "#D7DBF1",
  weight: "#5B7083",
  weightText: "#435666",
  weightTint: "#E8EEF3",
  danger: "#C8372C",
  dangerTint: "#FFF0EC",
  now: "#D9583C",
  navBg: "rgba(255,255,255,0.94)",
  slot: "rgba(232,165,71,0.08)",
  slotPast: "rgba(232,165,71,0.14)",
  highlight: "rgba(0,0,0,0.035)",
  onInk: lightBrand.onPrimary,
  onMeal: "#1A1408",
  onTraining: "#FFFFFF",
  onSleep: "#FFFFFF",
  onWeight: "#FFFFFF",
  video: "#000000",
};

export type ThemeColors = typeof lightColor;

export const darkColor: ThemeColors = {
  ...darkBrand,
  paper: "#101311",
  surface: "#1A1E1B",
  raised: "#2A302B",
  sunken: "#242925",
  pressed: "#2E342F",
  softSurface: "#1F2320",
  ink: "#F2EFE8",
  inkSoft: "#A9A69E",
  inkFaint: "#8A877F",
  selection: "#B4CDBF3D",
  empty: "#292E2A",
  placeholder: "#8A877F",
  line: "#292E2A",
  lineStrong: "#3A403A",
  inputBorder: "#858B81",
  accent: darkBrand.primary,
  accentTint: darkBrand.primaryContainer,
  pine: darkBrand.primary,
  pineTint: darkBrand.primaryContainer,
  success: "#7ED89E",
  successTint: "#193022",
  overTarget: "#F2A27C",
  overTargetTint: "#3B241A",
  meal: "#E8A547",
  mealGraphic: "#E8A547",
  mealText: "#F0BC6E",
  mealTint: "#2B251D",
  mealBorder: "#5A4528",
  training: "#5BBFA9",
  trainingText: "#7FD3C0",
  trainingTint: "#1A2829",
  sleep: "#8E98EC",
  sleepText: "#A9B1F2",
  sleepTint: "#202331",
  sleepBorder: "#434A7A",
  weight: "#9DB3C6",
  weightText: "#B7CADB",
  weightTint: "#1D252C",
  danger: "#FF9387",
  dangerTint: "#3B2324",
  now: "#F07A5E",
  navBg: "rgba(26,30,27,0.92)",
  slot: "rgba(255,255,255,0.04)",
  slotPast: "rgba(255,255,255,0.07)",
  highlight: "rgba(255,255,255,0.04)",
  onInk: darkBrand.onPrimary,
  onMeal: "#1A1408",
  onTraining: "#0B231E",
  onSleep: "#151833",
  onWeight: "#101920",
  video: "#000000",
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };
export const radius = { input: 12, inner: 16, block: 16, card: 24, pill: 999 };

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
  return {
    color,
    dark,
    type: createType(color),
    shadow: {
      card: (Platform.OS === "web"
        ? { boxShadow: dark ? "none" : "0 2px 8px rgba(0,0,0,0.04)" }
        : dark
          ? { elevation: 0 }
          : {
              elevation: 1,
              shadowColor: "#000000",
              shadowOpacity: 0.04,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
            }) as ViewStyle,
    },
    moduleTone: {
      meal: { name: "饮食", hue: color.meal, text: color.mealText, tint: color.mealTint, onHue: color.onMeal, icon: "restaurant-outline" as const },
      training: { name: "训练", hue: color.training, text: color.trainingText, tint: color.trainingTint, onHue: color.onTraining, icon: "barbell-outline" as const },
      sleep: { name: "睡眠", hue: color.sleep, text: color.sleepText, tint: color.sleepTint, onHue: color.onSleep, icon: "moon-outline" as const },
      weight: { name: "体重", hue: color.weight, text: color.weightText, tint: color.weightTint, onHue: color.onWeight, icon: "scale-outline" as const },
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
