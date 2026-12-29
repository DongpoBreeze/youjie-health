import React, { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { AppData } from "../types";
import type { AiSettings } from "../ai-provider";
import type { AppearanceMode } from "../appearance";
import { WEIGHT_DISPLAY_UNITS, weightUnitTitle } from "../weight-unit";
import { applyWebPwaUpdate, getWebPwaState, promptWebPwaInstall, subscribeWebPwa, type WebPwaState } from "../pwa-web";
import { formatStorageBytes, getWebStorageStatus, requestWebPersistentStorage, type WebStorageStatus } from "../storage-web";
import { SmallButton, useBaseStyles, type IconName } from "./components";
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
        <Ionicons name={icon} size={17} color={danger ? color.danger : color.ink} />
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
      <View style={st.panel} accessibilityRole="radiogroup" accessibilityLabel="外观模式">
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
              style={({ pressed }) => [st.appearanceOption, index < appearanceOptions.length - 1 && st.settingLine,
                selected && st.appearanceSelected, pressed && base.pressed]}
            >
              <View style={st.settingIcon}>
                <Ionicons name={option.icon} size={17} color={color.ink} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={type.label}>{option.label}</Text>
                <Text style={type.small}>{option.detail}</Text>
              </View>
              <View style={[st.radio, selected && st.radioSelected]}>
                {selected && <View style={st.radioDot} />}
              </View>
            </Pressable>
          );
        })}
      </View>
      <Text style={st.appearanceStatus} accessibilityLiveRegion="polite">
        {saving ? "正在保存外观设置…" : `当前外观：${scheme === "dark" ? "暗色模式" : "浅色模式"}${mode === "system" ? " · 跟随系统" : ""}。`}
      </Text>
      {error ? <Text style={st.appearanceError} accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>
        : <Text style={st.appearanceHint}>切换立即生效，自动保存在本机。</Text>}
    </View>
  );
}

function WebPwaSection() {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const base = useBaseStyles();
  const [pwa, setPwa] = useState<WebPwaState>(() => getWebPwaState());
  const [storage, setStorage] = useState<WebStorageStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => subscribeWebPwa(setPwa), []);
  useEffect(() => {
    let active = true;
    void getWebStorageStatus().then((status) => { if (active) setStorage(status); });
    return () => { active = false; };
  }, []);

  const installLabel = pwa.standalone
    ? "已安装为独立应用，可离线打开"
    : pwa.canInstall
      ? "可一键添加到主屏幕 / 桌面，像原生 App 一样离线使用"
      : pwa.iosInstallHint
        ? "在 Safari 点底部分享按钮 →「添加到主屏幕」，即可离线使用"
        : pwa.swState === "ready"
          ? "离线缓存已就绪，也可通过浏览器地址栏或菜单添加到主屏幕"
          : pwa.swState === "update-available"
            ? "已缓存离线版本，检测到新版本可立即刷新"
            : "当前为在线预览；部署后的 PWA 支持添加到主屏幕与离线打开";

  const storageSummary = !storage
    ? "正在检查浏览器 IndexedDB 状态…"
    : !storage.indexedDbAvailable
      ? "当前浏览器不支持 IndexedDB，记录可能无法持久保留。"
      : storage.persisted === true
        ? "已开启持久化存储保护（不易被浏览器自动清理）"
        : "浏览器默认存储（添加到主屏幕或定期导出 ZIP 更稳妥）";

  const usageText = storage?.usageBytes !== null && storage?.usageBytes !== undefined
    ? `当前本机占用 ${formatStorageBytes(storage.usageBytes)}${storage.quotaBytes ? ` / 配额 ${formatStorageBytes(storage.quotaBytes)}` : ""}`
    : "";

  const handleInstall = async () => {
    setBusy(true);
    setFeedback("");
    try {
      const outcome = await promptWebPwaInstall();
      if (outcome === "accepted") setFeedback("已添加到主屏幕 / 桌面。");
      else if (outcome === "dismissed") setFeedback("已取消安装，随时可从这里再次添加。");
    } finally {
      setBusy(false);
    }
  };

  const handleRequestPersist = async () => {
    setBusy(true);
    setFeedback("");
    try {
      const granted = await requestWebPersistentStorage();
      const refreshed = await getWebStorageStatus();
      setStorage(refreshed);
      setFeedback(granted
        ? "已申请持久化存储保护。"
        : "浏览器暂未授予自动持久化（添加到主屏幕后通常会提升保留优先级；也建议定期导出 ZIP 备份）。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="settings-web-pwa" style={st.section}>
      <Text style={st.group}>WEB · 离线与本地存储</Text>
      <View style={st.panel}>
        <View style={[st.webRow, st.settingLine]}>
          <View style={st.settingIcon}>
            <Ionicons name={pwa.standalone ? "checkmark-circle-outline" : "phone-portrait-outline"} size={17} color={color.ink} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={st.consentTitle}>添加到主屏幕（PWA）</Text>
            <Text style={st.consentDetail}>{installLabel}</Text>
          </View>
          {pwa.canInstall && (
            <Pressable testID="settings-pwa-install" accessibilityRole="button" disabled={busy}
              onPress={() => { void handleInstall(); }}
              style={({ pressed }) => [st.webActionBtn, pressed && base.pressed]}>
              <Text style={st.webActionText}>安装</Text>
            </Pressable>
          )}
          {pwa.swState === "update-available" && (
            <Pressable testID="settings-pwa-update" accessibilityRole="button"
              onPress={() => applyWebPwaUpdate()}
              style={({ pressed }) => [st.webActionBtn, pressed && base.pressed]}>
              <Text style={st.webActionText}>更新</Text>
            </Pressable>
          )}
        </View>
        <View testID="settings-web-storage" style={st.webRow}>
          <View style={st.settingIcon}>
            <Ionicons name="server-outline" size={17} color={color.ink} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={st.consentTitle}>浏览器 IndexedDB 持久化</Text>
            <Text style={st.consentDetail}>{storageSummary}</Text>
            {Boolean(usageText) && <Text style={st.consentDetail}>{usageText}</Text>}
          </View>
          {storage?.canRequestPersist && storage.persisted !== true && (
            <Pressable testID="settings-request-persist" accessibilityRole="button" disabled={busy}
              onPress={() => { void handleRequestPersist(); }}
              style={({ pressed }) => [st.webActionBtn, pressed && base.pressed]}>
              <Text style={st.webActionText}>开启保护</Text>
            </Pressable>
          )}
        </View>
      </View>
      {Boolean(feedback) && <Text style={st.appearanceStatus}>{feedback}</Text>}
      <Text style={st.appearanceHint}>Web 版数据保存在当前浏览器本机 IndexedDB；换浏览器或清除站点数据前，建议导出下方完整 ZIP 备份（也可直接导入 Android / iOS 端）。</Text>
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
  hasDemo = false,
  onLoadDemo,
  onClearDemo,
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
  hasDemo?: boolean;
  onLoadDemo?: () => void;
  onClearDemo?: () => void;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const base = useBaseStyles();
  const { weightUnit, setWeightUnit, aiConsent, clearConsentHosts, setAskConsentEveryTime } = usePreferences();
  const total = data.meals.length + data.trainings.length + data.sleeps.length;
  return (
    <ScrollView contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false}>
      <Reveal index={0}>
        <Text style={st.cap}>SETTINGS · 本机</Text>
        <Text style={st.title}>设置</Text>
        <Text style={st.intro}>外观、AI 服务与数据管理。所有设置只保存在这台设备上。</Text>
      </Reveal>
      <Reveal index={1} style={st.section}>
        <Text style={st.group}>APPEARANCE · 外观</Text>
        <AppearanceSettings />
      </Reveal>
      <Reveal index={2} style={st.section}>
        <Text style={st.group}>AI · 服务</Text>
        <View style={st.panel}>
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
              style={[st.switchTrack, aiConsent.askEveryTime && st.switchTrackOn]}>
              <View style={[st.switchThumb, aiConsent.askEveryTime && st.switchThumbOn]} />
            </Pressable>
          </View>
          {aiConsent.consentedHosts.length > 0 && <Pressable testID="settings-clear-ai-consent" accessibilityRole="button"
            accessibilityLabel="清除已记住的 AI 授权" onPress={() => { void clearConsentHosts(); }}
            style={({ pressed }) => [st.consentClear, pressed && base.pressed]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.consentClearTitle}>清除已记住的 AI 授权</Text>
              <Text style={st.consentDetail}>{`已记住 ${aiConsent.consentedHosts.length} 个域名：${aiConsent.consentedHosts.join("、")}`}</Text>
            </View>
            <Ionicons name="trash-outline" size={17} color={color.inkSoft} />
          </Pressable>}
        </View>
        {Boolean(aiSettingsError) && onAiReconfigure && (
          <View>
            <SmallButton icon="create-outline" label="重新配置 AI 服务" disabled={!aiSettingsReady} onPress={onAiReconfigure} />
          </View>
        )}
      </Reveal>
      <Reveal index={3} style={st.section}>
        <Text style={st.group}>PREFERENCES · 单位偏好</Text>
        <View style={st.panel} accessibilityRole="radiogroup" accessibilityLabel="体重单位">
          {WEIGHT_DISPLAY_UNITS.map((unit, index) => {
            const selected = weightUnit === unit;
            return <Pressable key={unit} testID={`settings-weight-unit-${unit}`} accessibilityRole="radio"
              accessibilityLabel={weightUnitTitle(unit)} aria-checked={selected}
              accessibilityState={{ checked: selected }}
              onPress={() => { void setWeightUnit(unit); }}
              style={({ pressed }) => [st.preferenceOption, index < WEIGHT_DISPLAY_UNITS.length - 1 && st.settingLine,
                selected && st.preferenceSelected, pressed && base.pressed]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.preferenceTitle}>{weightUnitTitle(unit)}</Text>
                <Text style={st.preferenceDetail}>{unit === "kg" ? "按公斤显示" : unit === "jin" ? "1 斤 = 0.5 kg" : "1 lb ≈ 0.4536 kg"}</Text>
              </View>
              <View style={[st.radio, selected && st.radioSelected]}>{selected && <View style={st.radioDot} />}</View>
            </Pressable>;
          })}
        </View>
        <Text style={st.appearanceHint}>切换立即生效并保存在本机；已有记录不变。</Text>
      </Reveal>
      {Platform.OS === "web" && (
        <Reveal index={4}>
          <WebPwaSection />
        </Reveal>
      )}
      <Reveal index={5} style={st.section}>
        <Text style={st.group}>DATA · 本机共 {total} 条记录</Text>
        <View style={st.panel}>
          <Setting icon="download-outline" title="导出完整备份" detail="记录、媒体和每日摘要" onPress={onExport} />
          <Setting icon="document-text-outline" title="导出今日 Markdown" detail="本地摘要的可读文件" onPress={onMarkdown} />
          <Setting icon="cloud-upload-outline" title="恢复备份" detail="取消选择不会改变当前数据" onPress={onImport} last={!onLoadDemo && !(hasDemo && onClearDemo)} />
          {hasDemo && onClearDemo ? (
            <Setting icon="refresh-outline" title="清空示例数据" detail="移除示例并开始你自己的记录" onPress={onClearDemo} last />
          ) : onLoadDemo ? (
            <Setting icon="flask-outline" title="加载 7 天示例数据" detail="一键体验饮食、训练、睡眠与趋势" onPress={onLoadDemo} last />
          ) : null}
        </View>
        <View style={st.panel}>
          <Setting icon="trash-outline" title="删除本机数据" detail="App 外的备份不会被撤回" onPress={onDelete} danger last />
        </View>
      </Reveal>
      <View style={st.privacy}>
        <Ionicons name="lock-closed" size={14} color={color.inkFaint} />
        <Text style={st.privacyText}>核心记录在本机保存。首次使用或更换 AI 服务商时会询问同意，也可在上方开启每次询问。</Text>
      </View>
    </ScrollView>
  );
}

function createStyles({ color, type, shadow }: ThemeTokens) {
  return StyleSheet.create({
  screen: { gap: 14 },
  section: { gap: 10 },
  cap: { ...type.cap },
  title: { ...type.display, fontSize: 28, lineHeight: 34, marginTop: 6 },
  intro: { fontSize: 12.5, lineHeight: 19, color: color.inkSoft, marginTop: space.xs },
  group: { ...type.cap, marginTop: 8, paddingHorizontal: 2 },
  panel: { backgroundColor: color.surface, borderRadius: 20, paddingHorizontal: 14, borderWidth: 1, borderColor: color.line, ...shadow.card },
  setting: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 60 },
  settingLine: { borderBottomWidth: 1, borderColor: color.line },
  consentRow: { minHeight: 68, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  consentTitle: { ...type.label, fontSize: 12.5 },
  consentDetail: { ...type.small, marginTop: 2 },
  switchTrack: { width: 48, height: 28, padding: 3, borderRadius: radius.pill, backgroundColor: color.lineStrong, justifyContent: "center" },
  switchTrackOn: { backgroundColor: color.ink },
  switchThumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: color.paper, ...shadow.card },
  switchThumbOn: { alignSelf: "flex-end", backgroundColor: color.paper },
  consentClear: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  consentClearTitle: { ...type.label, color: color.ink, fontSize: 12.5 },
  webRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 68, paddingVertical: space.sm },
  webActionBtn: { paddingHorizontal: 12, minHeight: 34, borderRadius: radius.pill, backgroundColor: color.ink, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  webActionText: { fontSize: 11.5, fontWeight: "700", color: color.paper },
  preferenceOption: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 62, paddingVertical: space.sm, paddingHorizontal: 6, marginHorizontal: -6 },
  preferenceSelected: { backgroundColor: color.highlight, borderRadius: 10, borderColor: "transparent" },
  preferenceTitle: { ...type.label },
  preferenceDetail: { ...type.small },
  settingIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: color.sunken, alignItems: "center", justifyContent: "center" },
  appearanceOption: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 68, paddingVertical: space.sm, paddingHorizontal: 6, marginHorizontal: -6 },
  appearanceSelected: { backgroundColor: color.highlight, borderRadius: 10, borderColor: "transparent" },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: color.inkFaint, alignItems: "center", justifyContent: "center", marginLeft: space.xs },
  radioSelected: { borderColor: color.ink, backgroundColor: color.ink },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.paper },
  appearanceStatus: { ...type.small, fontSize: 11.5, marginTop: space.sm, paddingHorizontal: space.xs },
  appearanceHint: { ...type.small, fontSize: 11.5, color: color.inkFaint, marginTop: 2, paddingHorizontal: space.xs },
  appearanceError: { ...type.small, color: color.danger, marginTop: space.xs, paddingHorizontal: space.xs },
  privacy: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: space.sm, paddingHorizontal: space.xs },
  privacyText: { fontSize: 11, lineHeight: 16, color: color.inkFaint, textAlign: "center", flexShrink: 1 },
  });
}
