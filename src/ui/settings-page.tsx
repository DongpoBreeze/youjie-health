import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AppData } from "../types";
import type { AiSettings } from "../ai-provider";
import type { AppearanceMode } from "../appearance";
import { WEIGHT_DISPLAY_UNITS, weightUnitTitle } from "../weight-unit";
import { Card, SectionHeader, SmallButton, useBaseStyles, type IconName } from "./components";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { Reveal } from "./motion";
import { usePreferences } from "./preferences-provider";

function Setting({ icon, title, detail, onPress, danger = false, last = false }: {
  icon: IconName;
  title: string;
  detail: string;
  onPress: () => void;
  danger?: boolean;
  last?: boolean;
}) {
  const { color, type } = useTheme();
  const st = useThemedStyles(createStyles);
  const base = useBaseStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [st.setting, !last && st.settingLine, pressed && base.pressed]}
    >
      <View style={[st.settingIcon, danger && { backgroundColor: color.dangerTint }]}>
        <Ionicons name={icon} size={17} color={danger ? color.danger : color.inkSoft} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[type.label, danger && { color: color.danger }]}>{title}</Text>
        <Text style={type.small}>{detail}</Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={color.inkFaint} />
    </Pressable>
  );
}

const appearanceOptions: Array<{ mode: AppearanceMode; label: string; detail: string; icon: IconName }> = [
  { mode: "system", label: "跟随系统", detail: "随设备设置自动切换", icon: "phone-portrait-outline" },
  { mode: "light", label: "浅色模式", detail: "始终使用浅色外观", icon: "sunny-outline" },
  { mode: "dark", label: "暗色模式", detail: "始终使用暗色外观", icon: "moon-outline" },
];

function AppearanceSettings() {
  const { color, type, mode, scheme, ready, saving, error, setMode } = useTheme();
  const st = useThemedStyles(createStyles);
  const base = useBaseStyles();
  const disabled = saving || !ready;
  return (
    <View>
      <Card padded={false} style={st.panel}>
        <View accessibilityRole="radiogroup" accessibilityLabel="外观模式">
          {appearanceOptions.map((option, index) => {
            const selected = mode === option.mode;
            return (
              <Pressable
                key={option.mode}
                accessibilityRole="radio"
                accessibilityLabel={option.label}
                aria-checked={selected}
                aria-disabled={disabled}
                accessibilityHint={option.detail}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => { void setMode(option.mode).catch(() => undefined); }}
                style={({ pressed }) => [st.option, index < appearanceOptions.length - 1 && st.optionLine,
                  selected && st.optionSelected, pressed && base.pressed]}
              >
                <View style={[st.settingIcon, selected && st.settingIconSelected]}>
                  <Ionicons name={option.icon} size={17} color={selected ? color.onPrimary : color.inkSoft} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[type.label, selected && st.optionLabelSelected]}>{option.label}</Text>
                  <Text style={type.small}>{option.detail}</Text>
                </View>
                <View style={[st.radio, selected && st.radioSelected]}>
                  {selected && <View style={st.radioDot} />}
                </View>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Text style={st.appearanceStatus} accessibilityLiveRegion="polite">
        {saving ? "正在保存外观设置…" : `当前外观：${scheme === "dark" ? "暗色模式" : "浅色模式"}${mode === "system" ? " · 跟随系统" : ""}。`}
      </Text>
      {error ? <Text style={st.appearanceError} accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>
        : <Text style={st.appearanceHint}>切换立即生效，自动保存在本机。</Text>}
    </View>
  );
}

export function Settings({
  data,
  contentStyle,
  onAiSettings,
  onAiReconfigure,
  aiSettings,
  aiSettingsReady,
  aiSettingsError,
  onImport,
  onExport,
  onMarkdown,
  onDelete,
}: {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  onAiSettings: () => void;
  onAiReconfigure?: () => void;
  aiSettings: AiSettings | null;
  aiSettingsReady: boolean;
  aiSettingsError?: string;
  onImport: () => void;
  onExport: () => void;
  onMarkdown: () => void;
  onDelete: () => void;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const base = useBaseStyles();
  const { weightUnit, setWeightUnit, aiConsent, clearConsentHosts, setAskConsentEveryTime } = usePreferences();
  const total = data.meals.length + data.trainings.length + data.sleeps.length + (data.weights?.length ?? 0);
  return (
    <ScrollView contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0} onceKey="settings-heading">
        <Text accessibilityRole="header" style={st.title}>设置</Text>
        <Text style={st.intro}>外观、AI 服务与数据管理。所有设置只保存在这台设备上。</Text>
      </Reveal>
      <Reveal index={1} onceKey="settings-appearance" style={st.section}>
        <SectionHeader title="外观" />
        <AppearanceSettings />
      </Reveal>
      <Reveal index={2} onceKey="settings-ai" style={st.section}>
        <SectionHeader title="AI 服务" />
        <Card padded={false} style={st.panel}>
          <Setting
            icon="sparkles-outline"
            title="AI 服务设置"
            detail={!aiSettingsReady ? "读取中" : aiSettingsError ? "读取失败，点此重试" : aiSettings ? `${aiSettings.model} · ${aiSettings.reasoningEffort || "默认强度"}` : "尚未配置"}
            onPress={onAiSettings}
          />
          <View style={[st.consentRow, aiConsent.consentedHosts.length > 0 && st.settingLine]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.consentTitle}>发送给 AI 前每次询问</Text>
              <Text style={st.consentDetail}>{aiConsent.askEveryTime
                ? "每次拍照或生成总结前都弹出确认"
                : "首次或更换服务商域名时询问一次（推荐）"}</Text>
            </View>
            <Pressable testID="settings-ai-ask-every-time" accessibilityRole="switch"
              accessibilityLabel="发送给 AI 前每次询问" aria-checked={aiConsent.askEveryTime}
              accessibilityState={{ checked: aiConsent.askEveryTime }}
              onPress={() => { void setAskConsentEveryTime(!aiConsent.askEveryTime); }}
              hitSlop={{ top: 8, bottom: 8 }}
              style={({ pressed }) => [st.switchTrack, aiConsent.askEveryTime && st.switchTrackOn, pressed && base.pressed]}>
              <View style={[st.switchThumb, aiConsent.askEveryTime && st.switchThumbOn]} />
            </Pressable>
          </View>
          {aiConsent.consentedHosts.length > 0 && <Pressable testID="settings-clear-ai-consent" accessibilityRole="button"
            accessibilityLabel="清除已记住的 AI 授权" onPress={() => { void clearConsentHosts(); }}
            style={({ pressed }) => [st.consentClear, pressed && base.pressed]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.consentTitle}>清除已记住的 AI 授权</Text>
              <Text style={st.consentDetail}>{`已记住 ${aiConsent.consentedHosts.length} 个域名：${aiConsent.consentedHosts.join("、")}`}</Text>
            </View>
            <Ionicons name="trash-outline" size={17} color={color.inkSoft} />
          </Pressable>}
        </Card>
        {Boolean(aiSettingsError) && onAiReconfigure && (
          <View>
            <SmallButton icon="create-outline" label="重新配置 AI 服务" disabled={!aiSettingsReady} onPress={onAiReconfigure} />
          </View>
        )}
      </Reveal>
      <Reveal index={3} onceKey="settings-units" style={st.section}>
        <SectionHeader title="单位偏好" />
        <Card padded={false} style={st.panel}>
          <View accessibilityRole="radiogroup" accessibilityLabel="体重单位">
            {WEIGHT_DISPLAY_UNITS.map((unit, index) => {
              const selected = weightUnit === unit;
              return <Pressable key={unit} testID={`settings-weight-unit-${unit}`} accessibilityRole="radio"
                accessibilityLabel={weightUnitTitle(unit)} aria-checked={selected}
                accessibilityState={{ checked: selected }}
                onPress={() => { void setWeightUnit(unit); }}
                style={({ pressed }) => [st.option, index < WEIGHT_DISPLAY_UNITS.length - 1 && st.optionLine,
                  selected && st.optionSelected, pressed && base.pressed]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[st.consentTitle, selected && st.optionLabelSelected]}>{weightUnitTitle(unit)}</Text>
                  <Text style={st.consentDetail}>{unit === "kg" ? "按公斤显示" : unit === "jin" ? "1 斤 = 0.5 kg" : "1 lb ≈ 0.4536 kg"}</Text>
                </View>
                <View style={[st.radio, selected && st.radioSelected]}>{selected && <View style={st.radioDot} />}</View>
              </Pressable>;
            })}
          </View>
        </Card>
        <Text style={st.appearanceHint}>切换立即生效并保存在本机；已有记录不变。</Text>
      </Reveal>
      <Reveal index={4} onceKey="settings-data" style={st.section}>
        <SectionHeader title="数据管理" subtitle={`本机共 ${total} 条记录`} />
        <Card padded={false} style={st.panel}>
          <Setting icon="download-outline" title="导出完整备份" detail="记录、媒体和每日摘要" onPress={onExport} />
          <Setting icon="document-text-outline" title="导出今日 Markdown" detail="本地摘要的可读文件" onPress={onMarkdown} />
          <Setting icon="cloud-upload-outline" title="恢复备份" detail="取消选择不会改变当前数据" onPress={onImport} last />
        </Card>
        <Card padded={false} style={st.panel}>
          <Setting icon="trash-outline" title="删除本机数据" detail="App 外的备份不会被撤回" onPress={onDelete} danger last />
        </Card>
      </Reveal>
      <View style={st.privacy}>
        <Ionicons name="lock-closed" size={14} color={color.inkFaint} />
        <Text style={st.privacyText}>核心记录在本机保存。首次使用或更换 AI 服务商时会询问同意，也可在上方开启每次询问。</Text>
      </View>
    </ScrollView>
  );
}

function createStyles({ color, type }: ThemeTokens) {
  return StyleSheet.create({
    screen: { gap: space.xl },
    section: { gap: space.sm },
    title: { ...type.display },
    intro: { ...type.bodySoft, marginTop: space.xs },
    panel: { paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: color.glassSurface },
    setting: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 60, paddingVertical: space.sm },
    settingLine: { borderBottomWidth: 1, borderColor: color.line },
    consentRow: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
    consentTitle: { ...type.label },
    consentDetail: { ...type.small, marginTop: 2 },
    switchTrack: { width: 48, height: 28, padding: 3, borderRadius: radius.pill, backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.inputBorder, justifyContent: "center", flexShrink: 0 },
    switchTrackOn: { backgroundColor: color.primary, borderColor: color.primary },
    switchThumb: { width: 20, height: 20, borderRadius: radius.pill, backgroundColor: color.inkSoft },
    switchThumbOn: { alignSelf: "flex-end", backgroundColor: color.onPrimary },
    consentClear: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
    option: {
      flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 68, padding: space.sm,
      marginHorizontal: -space.sm, borderWidth: 1, borderColor: "transparent",
    },
    optionLine: { borderBottomColor: color.line },
    optionSelected: { backgroundColor: color.primaryContainer, borderRadius: radius.inner, borderColor: color.lineStrong },
    optionLabelSelected: { color: color.onPrimaryContainer },
    settingIcon: { width: 36, height: 36, borderRadius: radius.badge, backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line, alignItems: "center", justifyContent: "center" },
    settingIconSelected: { backgroundColor: color.primary, borderColor: color.primary },
    radio: { width: 22, height: 22, borderRadius: radius.pill, backgroundColor: color.surface, borderWidth: 2, borderColor: color.inputBorder, alignItems: "center", justifyContent: "center", marginLeft: space.xs },
    radioSelected: { backgroundColor: color.primary, borderColor: color.primary },
    radioDot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: color.onPrimary },
    appearanceStatus: { ...type.small, marginTop: space.sm, paddingHorizontal: space.xs },
    appearanceHint: { ...type.small, marginTop: space.xs, paddingHorizontal: space.xs },
    appearanceError: { ...type.small, color: color.danger, marginTop: space.xs, paddingHorizontal: space.xs },
    privacy: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, paddingHorizontal: space.xs },
    privacyText: { ...type.small, textAlign: "center", flexShrink: 1 },
  });
}
