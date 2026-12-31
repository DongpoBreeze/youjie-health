import React, { useState } from "react";
import {
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { VideoView, useVideoPlayer } from "expo-video";
import type { CalorieTargetEvaluation } from "../calorie-status";
import type { DailySummary } from "../types";
import { lightTheme, radius, space, type ModuleKind, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { localDateTime } from "./format";
import { motion, PressScale, Reveal, useSpring, useTween } from "./motion";

export type IconName = keyof typeof Ionicons.glyphMap;

export function Banner({
  text,
  danger = false,
  onClose,
  action,
  onAction,
}: {
  text: React.ReactNode;
  danger?: boolean;
  onClose: () => void;
  action?: string;
  onAction?: () => void;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  const tone = danger ? color.danger : color.pine;
  return (
    <View style={[s.banner, danger && s.bannerDanger]}>
      <Ionicons
        name={danger ? "alert-circle" : "information-circle"}
        size={18}
        color={tone}
      />
      <Text style={[s.bannerText, danger && { color: color.danger }]}>{text}</Text>
      {action && onAction ? (
        <Pressable accessibilityRole="button" onPress={onAction} hitSlop={8}>
          <Text style={[s.bannerAction, { color: tone }]}>{action}</Text>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          accessibilityLabel="关闭提示"
          hitSlop={8}
        >
          <Ionicons name="close" size={18} color={tone} />
        </Pressable>
      )}
    </View>
  );
}

/** Full-height form sheet. `tone` identifies the record module. */
export function Sheet({
  title,
  tone,
  children,
  onClose,
  onSave,
  disabled = false,
  saving = false,
  closing = false,
}: {
  title: string;
  tone?: ModuleKind;
  children: React.ReactNode;
  onClose: () => void;
  onSave: () => void;
  disabled?: boolean;
  saving?: boolean;
  closing?: boolean;
}) {
  const { color, moduleTone } = useTheme();
  const s = useBaseStyles();
  const off = disabled || saving || closing;
  const sheetTone = tone && moduleTone[tone];
  const hue = sheetTone?.hue ?? color.primary;
  const onHue = sheetTone?.onHue ?? color.onPrimary;
  return (
    <KeyboardAvoidingView
      style={s.sheet}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={[s.sheetEdge, { backgroundColor: hue }]} />
      <View style={s.sheetHeader}>
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          disabled={saving || closing}
          accessibilityLabel="关闭"
          style={s.sheetIcon}
        >
          <Ionicons name="close" size={24} color={color.ink} />
        </Pressable>
        <View style={s.sheetHeading}>
          <View style={s.sheetCapRow}>
            <View style={[s.sheetChip, { backgroundColor: hue }]} />
            <Text style={s.sheetCap} numberOfLines={1}>{sheetTone ? sheetTone.name : "设置"}</Text>
          </View>
          <Text style={s.sheetTitle} numberOfLines={1}>{title}</Text>
        </View>
        <PressScale
          accessibilityRole="button"
          onPress={onSave}
          disabled={off}
          scaleTo={0.94}
          style={[s.saveButton, off ? s.saveButtonOff : { backgroundColor: hue }]}
        >
          <Text style={[s.saveText, off ? s.saveTextOff : { color: onHue }]}>
            {saving ? "保存中" : "保存"}
          </Text>
        </PressScale>
      </View>
      <ScrollView
        contentContainerStyle={s.form}
        keyboardShouldPersistTaps="handled"
      >
        <Reveal distance={18}>{children}</Reveal>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Card({ children, style, testID, padded = true }: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  padded?: boolean;
}) {
  const s = useBaseStyles();
  return <View testID={testID} style={[s.card, padded && s.cardPadded, style]}>{children}</View>;
}

export function SectionHeader({ title, subtitle, trailing, tone, info }: {
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  tone?: ModuleKind;
  info?: { label: string; testID?: string; content: React.ReactNode };
}) {
  const [expanded, setExpanded] = useState(false);
  const { color, moduleTone } = useTheme();
  const s = useBaseStyles();
  return (
    <View>
      <View style={s.sectionHeader}>
        <View style={s.sectionText}>
          <Text accessibilityRole="header" style={[s.sectionTitle, tone && { color: moduleTone[tone].text }]}>{title}</Text>
          {subtitle ? <Text style={s.sectionSubtitle}>{subtitle}</Text> : null}
        </View>
        <View style={s.sectionActions}>
          {info && <Pressable testID={info.testID} accessibilityRole="button" accessibilityLabel={info.label}
            accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => setExpanded((value) => !value)}
            style={s.sectionInfoButton}>
            <Ionicons name="information-circle-outline" size={21} color={color.inkSoft} />
          </Pressable>}
          {trailing}
        </View>
      </View>
      {info && expanded && <View>{info.content}</View>}
    </View>
  );
}

const segmentInset = 3;

function useSegmentSlide(count: number, selected: number) {
  const [trackWidth, setTrackWidth] = useState(0);
  const slide = useSpring(Math.max(0, selected));
  const width = count ? Math.max(0, trackWidth - 2 * segmentInset) / count : 0;
  return {
    width,
    translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, width] }),
    onLayout: (event: LayoutChangeEvent) => setTrackWidth(event.nativeEvent.layout.width),
  };
}

export type SegmentedControlOption<T extends string | number> = {
  value: T;
  label: string;
  detail?: string;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

export function SegmentedControl<T extends string | number>({ value, options, onChange, testID, role = "button", disabled = false, accessibilityLabel }: {
  value: T;
  options: readonly SegmentedControlOption<T>[];
  onChange: (value: T) => void;
  testID?: string;
  role?: "button" | "tab" | "radio";
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const s = useBaseStyles();
  const selected = options.findIndex((option) => option.value === value);
  const segment = useSegmentSlide(options.length, selected);
  const groupRole = role === "tab" ? "tablist" : role === "radio" ? "radiogroup" : undefined;
  return (
    <View testID={testID} accessibilityRole={groupRole} accessibilityLabel={accessibilityLabel} style={[s.track, s.segmentedTrack]} onLayout={segment.onLayout}>
      {selected >= 0 && segment.width > 0 && (
        <Animated.View pointerEvents="none" style={[s.trackThumb, s.segmentedThumb, s.segmentedSelection, {
          width: segment.width, transform: [{ translateX: segment.translateX }],
        }]} />
      )}
      {options.map((option, index) => {
        const active = index === selected;
        return (
          <Pressable
            key={option.value}
            testID={option.testID ?? (testID && `${testID}-${option.value}`)}
            accessibilityRole={role}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            accessibilityHint={option.accessibilityHint}
            accessibilityState={role === "radio" ? { checked: active, disabled } : { selected: active, disabled }}
            aria-disabled={disabled}
            aria-checked={role === "radio" ? active : undefined}
            aria-selected={role === "tab" ? active : undefined}
            {...(role === "button" && { "aria-pressed": active })}
            disabled={disabled}
            onPress={() => { if (!disabled) onChange(option.value); }}
            style={({ pressed }) => [
              s.trackItem, s.segmentedItem,
              active && segment.width === 0 && s.segmentedSelection,
              pressed && !active && s.segmentedItemPressed,
            ]}
          >
            <Text style={[s.segmentedText, active && s.segmentedTextOn]}>
              {option.label}{option.detail !== undefined && <Text style={[s.segmentedDetail, active && s.segmentedTextOn]}> {option.detail}</Text>}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function InfoDisclosure({ label, children, testID }: {
  label: string;
  children: React.ReactNode;
  testID?: string;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  const [expanded, setExpanded] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const height = useTween(expanded ? contentHeight : 0, { duration: motion.fast });
  const foreground = expanded ? color.onPrimaryContainer : color.primary;
  return (
    <View>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => [s.disclosureButton, pressed && s.disclosureButtonPressed, expanded && s.disclosureButtonOn]}
      >
        <Ionicons name="information-circle-outline" size={18} color={foreground} />
        <Text style={[s.disclosureLabel, { color: foreground }]}>{label}</Text>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={foreground} />
      </Pressable>
      <Animated.View
        style={[s.disclosureClip, { height }]}
        {...(Platform.OS === "web" && { inert: !expanded })}
        aria-hidden={!expanded}
        accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
        pointerEvents={expanded ? "auto" : "none"}
      >
        <View style={s.disclosureBody} onLayout={(event) => setContentHeight(event.nativeEvent.layout.height)}>
          {children}
        </View>
      </Animated.View>
    </View>
  );
}

export function RangeCalorieBar({ evaluation, testID }: {
  evaluation: CalorieTargetEvaluation;
  testID: string;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  const { state, incomplete, range, target, percent, percentLabel, deltaLabel, barMinRatio, barMaxRatio, barTargetPosition } = evaluation;
  const fill = state === "over" ? color.overTargetGraphic : color.mealGraphic;
  const maxPercent = 100 / barTargetPosition;
  const now = percent === null ? undefined : Math.min(percent, maxPercent);
  const valueText = state === "no-target" ? "未设置热量目标" : state === "unknown" || !range
    ? "暂无可对比的热量数据"
    : `${range.min === range.max ? Math.round(range.min) : `${Math.floor(range.min)}～${Math.ceil(range.max)}`} kcal，目标 ${target} kcal，占目标 ${percentLabel}，${deltaLabel}`;
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={incomplete ? "已知热量小计中点占目标" : "热量估算中点占目标"}
      accessibilityValue={now === undefined ? { text: valueText } : { min: 0, max: maxPercent, now, text: valueText }}
      aria-valuemin={now === undefined ? undefined : 0}
      aria-valuemax={now === undefined ? undefined : maxPercent}
      aria-valuenow={now}
      aria-valuetext={valueText}
      style={s.rangeBar}
    >
      <View style={s.rangeTrack}>
        {barMaxRatio !== null && (
          <View style={[s.rangeFill, { backgroundColor: fill, width: `${barMaxRatio * 100}%`, opacity: 0.38 }]} />
        )}
        <View
          testID={`${testID}-fill`}
          style={[s.rangeFill, { backgroundColor: fill, width: `${(barMinRatio ?? 0) * 100}%` }]}
        />
      </View>
      {target !== null && (
        <View
          testID={`${testID}-marker`}
          pointerEvents="none"
          style={[s.rangeMarker, { left: `${barTargetPosition * 100}%`, backgroundColor: state === "over" ? color.surface : color.ink }]}
        />
      )}
    </View>
  );
}

export function Field({
  label,
  labelAccessory,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
  multiline = false,
  disabled = false,
  style,
}: {
  label: string;
  labelAccessory?: React.ReactNode;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "numeric";
  multiline?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { color, scheme } = useTheme();
  const s = useBaseStyles();
  const [focused, setFocused] = useState(false);
  // UIKit uses selectionColor for the caret tint and applies its own selection opacity.
  const selectionColor = Platform.OS === "ios" ? color.ink : color.selection;
  return (
    <View style={[s.field, style]}>
      {labelAccessory ? <View style={s.fieldLabelRow}>
        <Text style={[s.fieldLabel, s.fieldLabelWithAccessory]}>{label}</Text>
        {labelAccessory}
      </View> : <Text style={s.fieldLabel}>{label}</Text>}
      <TextInput
        style={[s.input, multiline && s.multiline, focused && s.inputFocused, disabled && s.inputDisabled]}
        value={value}
        accessibilityLabel={label}
        onChangeText={onChangeText}
        editable={!disabled}
        placeholder={placeholder}
        placeholderTextColor={color.inkFaint}
        keyboardType={keyboardType}
        keyboardAppearance={scheme}
        selectionColor={selectionColor}
        cursorColor={Platform.OS === "android" ? color.ink : undefined}
        multiline={multiline}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
    </View>
  );
}
/** Segmented choice. Joined track when options fit, wrapping chips otherwise. */
export function Choice<T extends string>({
  label,
  value,
  choices,
  onChange,
  tone,
}: {
  label: string;
  value: T;
  choices: Array<[T, string]>;
  onChange: (value: T) => void;
  tone?: ModuleKind;
}) {
  const { color, moduleTone } = useTheme();
  const s = useBaseStyles();
  const active = tone ? moduleTone[tone].hue : color.pine;
  const activeText = tone ? moduleTone[tone].text : color.pine;
  const foreground = tone ? moduleTone[tone].onHue : color.onInk;
  const joined = choices.length <= 4;
  const selected = choices.findIndex(([key]) => key === value);
  const segment = useSegmentSlide(choices.length, selected);
  return (
    <View style={s.choice}>
      <Text style={s.fieldLabel}>{label}</Text>
      <View style={joined ? s.track : s.chips} onLayout={joined ? segment.onLayout : undefined}>
        {joined && selected >= 0 && segment.width > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[s.trackThumb, {
              width: segment.width,
              transform: [{ translateX: segment.translateX }],
            }]}
          />
        )}
        {choices.map(([key, text]) => {
          const on = value === key;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              key={key}
              onPress={() => onChange(key)}
              style={[
                joined ? s.trackItem : s.chip,
                on && !joined && { backgroundColor: active, borderColor: active },
                on && joined && segment.width === 0 && s.trackItemOn,
              ]}
            >
              <Text
                style={[
                  s.chipText,
                  on && { color: joined ? activeText : foreground, fontWeight: "700" },
                ]}
                numberOfLines={1}
              >
                {text}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function SmallButton({
  icon,
  label,
  onPress,
  disabled = false,
  danger = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  const foreground = disabled ? color.inkFaint : danger ? color.danger : color.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [s.smallButton, pressed && s.smallButtonPressed, disabled && s.buttonDisabled]}
      onPress={onPress}
      disabled={disabled}
    >
      <Ionicons name={icon} size={17} color={foreground} />
      <Text style={[s.smallButtonText, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

export function PrimaryButton({
  icon,
  label,
  onPress,
  tone,
  disabled = false,
}: {
  icon?: IconName;
  label: string;
  onPress: () => void;
  tone?: string;
  disabled?: boolean;
}) {
  const { color, moduleTone } = useTheme();
  const s = useBaseStyles();
  const onTone = Object.values(moduleTone).find((item) => item.hue === tone)?.onHue ?? color.onPrimary;
  const foreground = disabled ? color.inkFaint : onTone;
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      style={[s.primary, disabled ? s.buttonDisabled : { backgroundColor: tone ?? color.primary }]}
    >
      {icon && <Ionicons name={icon} size={19} color={foreground} />}
      <Text style={[s.primaryText, { color: foreground }]}>{label}</Text>
    </PressScale>
  );
}

export function CheckRow({ checked, label, onPress, disabled = false }: {
  checked: boolean;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }}
      accessibilityLabel={label} style={s.checkRow} onPress={onPress} disabled={disabled}>
      <View style={[s.checkBox, checked && s.checkBoxOn]}>
        {checked && <Ionicons name="checkmark" size={16} color={color.onInk} />}
      </View>
      <Text style={s.checkText}>{label}</Text>
    </Pressable>
  );
}

/** Group heading inside forms; optional hint sits beneath. */
export function Legend({ text, hint }: { text: string; hint?: string }) {
  const s = useBaseStyles();
  return (
    <View style={s.legendBox}>
      <View style={s.legendRow}>
        <View style={s.legendMark} />
        <Text style={s.legend}>{text}</Text>
      </View>
      {hint ? <Text style={s.helper}>{hint}</Text> : null}
    </View>
  );
}

export function Note({ icon = "information-circle-outline", text, tone, tint }: {
  icon?: IconName;
  text: string;
  tone?: string;
  tint?: string;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  const foreground = tone ?? color.pine;
  return (
    <View style={[s.note, { backgroundColor: tint ?? color.pineTint }]}>
      <Ionicons name={icon} size={18} color={foreground} />
      <Text style={[s.noteText, { color: foreground }]}>{text}</Text>
    </View>
  );
}
export function MediaPreview({
  uri,
  label,
  onRemove,
}: {
  uri: string;
  label: string;
  onRemove: () => void;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  return (
    <View style={s.media}>
      <Image
        source={{ uri }}
        style={s.preview}
        resizeMode="cover"
        accessibilityLabel={label}
      />
      <View style={s.mediaCaption}>
        <View style={{ flex: 1 }}>
          <Text style={s.mediaTitle}>{label}</Text>
          <Text style={s.mediaDetail}>原始照片已复制到本机</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={onRemove}
          accessibilityLabel={`移除${label}`}
          style={s.mediaRemove}
        >
          <Ionicons name="close" size={18} color={color.ink} />
        </Pressable>
      </View>
    </View>
  );
}

export function DraftStatus({ saved, error }: { saved: boolean; error: string }) {
  const { color } = useTheme();
  const s = useBaseStyles();
  return (
    <View style={s.draft}>
      <View style={[s.draftDot, { backgroundColor: error ? color.danger : saved ? color.pine : color.meal }]} />
      <Text style={[s.draftText, Boolean(error) && { color: color.danger }]}>
        {error || (saved ? "草稿已保存" : "草稿保存中")}
      </Text>
    </View>
  );
}

export function VideoAttachment({ uri }: { uri: string }) {
  const s = useBaseStyles();
  const player = useVideoPlayer(uri);
  return (
    <VideoView
      player={player}
      style={s.video}
      nativeControls
      contentFit="contain"
      fullscreenOptions={{ enable: true }}
    />
  );
}

export function MarkdownText({ value }: { value: string }) {
  const s = useBaseStyles();
  return (
    <View style={s.markdown}>
      {value
        .split("\n")
        .filter((line) => line.trim())
        .map((line, index) => (
          <Text
            key={index}
            selectable
            style={line.startsWith("#") ? s.markdownHeading : s.markdownLine}
          >
            {line.replace(/^#{1,6}\s*/, "").replace(/^[-*]\s+/, "· ")}
          </Text>
        ))}
    </View>
  );
}

export function SummaryVersions({
  summaries,
  onDelete,
}: {
  summaries: DailySummary[];
  onDelete?: (summaryId: string) => void;
}) {
  const { color } = useTheme();
  const s = useBaseStyles();
  const [selected, setSelected] = useState<string>();
  return (
    <View>
      {summaries
        .slice()
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map((item) => {
          const stale = item.status === "stale";
          const expanded = selected === item.id;
          return (
            <View key={item.id} style={s.version}>
              <View style={s.versionHead}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.source === "ai" ? "AI 总结" : "本地摘要"} ${item.date}`}
                  accessibilityState={{ expanded }}
                  style={s.versionToggle}
                  onPress={() => setSelected(expanded ? undefined : item.id)}
                >
                  <View style={[s.versionMark, { backgroundColor: stale ? color.lineStrong : item.source === "ai" ? color.pine : color.inkFaint }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.versionTitle}>
                      {item.source === "ai" ? "AI 总结" : "本地摘要"} · {item.date} ·{" "}
                      {stale ? "待更新" : "已保存"}
                    </Text>
                    <Text style={s.versionDetail}>
                      {localDateTime(item.createdAt)}
                      {item.source === "ai"
                        ? ` · ${item.sourceRecordIds?.length ?? 0} 条来源记录`
                        : ""}
                    </Text>
                  </View>
                  <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={color.inkFaint} />
                </Pressable>
                {item.source === "ai" && onDelete ? (
                  <Pressable
                    testID={`delete-ai-summary-${item.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="删除 AI 总结"
                    accessibilityHint={`删除 ${item.date} 的这条 AI 总结`}
                    hitSlop={6}
                    style={({ pressed }) => [s.summaryDelete, pressed && s.pressed]}
                    onPress={() => onDelete(item.id)}
                  >
                    <Ionicons name="trash-outline" size={17} color={color.danger} />
                  </Pressable>
                ) : null}
              </View>
              {expanded && (
                <View style={s.versionBody}>
                  <Text style={s.helper}>
                    {item.source === "ai"
                      ? `分析来源：${item.model ?? "未标注"}${stale ? "；记录或资料已修改，此版本仅供历史回看。" : ""}`
                      : "来源：本地记录与规则"}
                  </Text>
                  <MarkdownText value={item.markdown} />
                </View>
              )}
            </View>
          );
        })}
    </View>
  );
}
function createBaseStyles({ color, type, shadow }: ThemeTokens) {
  return StyleSheet.create({
  pressed: { opacity: 0.72 },
  dim: { opacity: 0.45 },
  buttonDisabled: { backgroundColor: color.sunken, borderColor: color.cardBorder },
  card: { backgroundColor: color.surface, borderRadius: radius.card, borderWidth: 1, borderColor: color.cardBorder, ...shadow.card },
  cardPadded: { padding: space.lg },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  sectionText: { flex: 1, minWidth: 0 },
  sectionActions: { flexDirection: "row", alignItems: "center", gap: space.xs },
  sectionInfoButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  sectionTitle: { ...type.title },
  sectionSubtitle: { ...type.small, marginTop: space.xs },
  segmentedTrack: { borderRadius: radius.pill, backgroundColor: color.softSurface },
  segmentedItem: { borderRadius: radius.pill, minHeight: 44 },
  segmentedSelection: { backgroundColor: color.primaryContainer },
  segmentedItemPressed: { backgroundColor: color.pressed },
  segmentedThumb: { borderRadius: radius.pill },
  segmentedText: { ...type.label, color: color.inkSoft, textAlign: "center" },
  segmentedDetail: { ...type.small, ...type.numeric },
  segmentedTextOn: { color: color.onPrimaryContainer },
  disclosureButton: {
    alignSelf: "flex-start", minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill,
    flexDirection: "row", gap: space.sm, alignItems: "center",
  },
  disclosureButtonPressed: { backgroundColor: color.pressed },
  disclosureButtonOn: { backgroundColor: color.primaryContainer },
  disclosureLabel: { ...type.label, flexShrink: 1 },
  disclosureClip: { overflow: "hidden" },
  disclosureBody: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: space.sm },
  rangeBar: { paddingVertical: 2, justifyContent: "center" },
  rangeTrack: { height: 12, borderRadius: radius.pill, backgroundColor: color.sunken, overflow: "hidden" },
  rangeFill: { position: "absolute", top: 0, bottom: 0, left: 0 },
  rangeMarker: {
    position: "absolute", top: 0, bottom: 0, width: 2, marginLeft: -1, borderRadius: 1,
  },
  banner: {
    marginHorizontal: space.lg, marginTop: space.sm, paddingVertical: 10, paddingHorizontal: space.md,
    flexDirection: "row", alignItems: "center", gap: space.sm,
    backgroundColor: color.surface, borderRadius: radius.input, borderWidth: 1, borderColor: color.line, ...shadow.card,
  },
  bannerDanger: { backgroundColor: color.dangerTint, borderColor: color.dangerTint },
  bannerText: { flex: 1, color: color.pine, fontSize: 13, lineHeight: 19 },
  bannerAction: { fontSize: 13, fontWeight: "700" },
  sheet: {
    flex: 1, backgroundColor: color.paper, overflow: "hidden",
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
  },
  sheetEdge: { height: space.xs },
  sheetHeader: {
    minHeight: 64, paddingHorizontal: space.sm, flexDirection: "row", alignItems: "center", gap: space.xs,
    borderBottomWidth: 1, borderColor: color.cardBorder, backgroundColor: color.surface,
  },
  sheetIcon: { width: 44, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  sheetHeading: { flex: 1, minWidth: 0 },
  sheetCapRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  sheetChip: { width: 7, height: 7, borderRadius: 2 },
  sheetCap: { ...type.small, flexShrink: 1 },
  sheetTitle: { fontSize: 20, lineHeight: 26, fontWeight: "600", color: color.ink, letterSpacing: -0.3, marginTop: 1 },
  saveButton: {
    minHeight: 40, paddingHorizontal: space.lg, marginRight: space.sm, borderRadius: radius.pill,
    backgroundColor: color.primary, alignItems: "center", justifyContent: "center",
  },
  saveButtonOff: { backgroundColor: color.sunken },
  saveText: { ...type.label },
  saveTextOff: { color: color.inkFaint },
  form: {
    width: "100%", maxWidth: 680, alignSelf: "center",
    paddingHorizontal: space.lg + 4, paddingTop: space.lg + 4, paddingBottom: space.xxxl,
  },
  field: { flex: 1, minWidth: 0, marginBottom: space.lg },
  fieldLabel: { fontSize: 13, lineHeight: 18, fontWeight: "700", color: color.inkSoft, marginBottom: space.sm },
  fieldLabelRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.sm },
  fieldLabelWithAccessory: { flex: 1, minWidth: 0, marginBottom: 0 },
  input: {
    minHeight: 48, paddingHorizontal: 14, paddingVertical: 12,
    backgroundColor: color.surface, borderWidth: 1, borderColor: color.inputBorder, borderRadius: radius.input,
    fontSize: 16, color: color.ink, minWidth: 0,
  },
  inputFocused: { borderColor: color.primary, borderWidth: 1.5 },
  inputDisabled: { color: color.inkFaint },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  choice: { marginBottom: space.lg },
  track: {
    flexDirection: "row", backgroundColor: color.sunken, borderRadius: radius.input, padding: segmentInset,
  },
  trackItem: {
    flex: 1, minWidth: 0, minHeight: 40, borderRadius: radius.input - 3, alignItems: "center", justifyContent: "center", paddingHorizontal: 6,
  },
  trackItemOn: {
    backgroundColor: color.raised,
    ...shadow.card,
  },
  trackThumb: {
    position: "absolute", left: segmentInset, top: segmentInset, bottom: segmentInset, borderRadius: radius.input - segmentInset,
    backgroundColor: color.raised, ...shadow.card,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: 38, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: "center",
    backgroundColor: color.sunken, borderWidth: 1, borderColor: color.sunken,
  },
  chipText: { color: color.inkSoft, fontSize: 14, fontWeight: "600" },
  smallButton: {
    minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill,
    backgroundColor: color.surface, borderWidth: 1, borderColor: color.cardBorder,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginBottom: space.md,
  },
  smallButtonPressed: { backgroundColor: color.pressed },
  smallButtonText: { ...type.label, flexShrink: 1 },
  primary: {
    minHeight: 50, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, paddingHorizontal: space.lg,
  },
  primaryText: { ...type.label, fontSize: 15 },
  checkRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, gap: space.md, minHeight: 44 },
  checkBox: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: color.lineStrong,
    alignItems: "center", justifyContent: "center", backgroundColor: color.surface,
  },
  checkBoxOn: { backgroundColor: color.pine, borderColor: color.pine },
  checkText: { flex: 1, ...type.body },
  legendBox: { marginTop: space.md + 4, marginBottom: space.md },
  legendRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  legendMark: { width: 3, height: 14, borderRadius: 2, backgroundColor: color.ink },
  legend: { ...type.heading, fontSize: 15, flexShrink: 1 },
  helper: { ...type.small, marginTop: 2, marginBottom: space.sm },
  note: { flexDirection: "row", gap: space.sm, padding: space.md, borderRadius: radius.input, marginBottom: space.lg },
  noteText: { flex: 1, fontSize: 13, lineHeight: 19 },
  media: { marginBottom: space.md, borderRadius: radius.block, overflow: "hidden", backgroundColor: color.surface, borderWidth: 1, borderColor: color.line },
  preview: { width: "100%", aspectRatio: 4 / 3, maxHeight: 360 },
  mediaCaption: {
    flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingVertical: 10,
  },
  mediaTitle: { color: color.ink, fontSize: 14, fontWeight: "700" },
  mediaDetail: { color: color.inkSoft, fontSize: 12, marginTop: 2 },
  mediaRemove: {
    width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: color.sunken,
  },
  draft: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: space.md },
  draftDot: { width: 6, height: 6, borderRadius: 3 },
  draftText: { color: color.inkFaint, fontSize: 12 },
  video: { width: "100%", aspectRatio: 16 / 9, marginTop: space.md, borderRadius: radius.block, backgroundColor: color.video },
  markdown: { paddingVertical: space.sm },
  markdownHeading: { ...type.heading, fontSize: 15, marginTop: space.md, marginBottom: 6 },
  markdownLine: { ...type.bodySoft, marginBottom: 4 },
  version: { borderTopWidth: 1, borderColor: color.line },
  versionHead: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm, minHeight: 52 },
  versionToggle: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 },
  summaryDelete: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: color.dangerTint },
  versionMark: { width: 4, alignSelf: "stretch", borderRadius: 2 },
  versionTitle: { ...type.label },
  versionDetail: { ...type.small, marginTop: 2 },
  versionBody: { paddingLeft: space.lg, paddingBottom: space.md },
  });
}

export function useBaseStyles() {
  return useThemedStyles(createBaseStyles);
}

/** Compatibility only; mounted components should call useBaseStyles. */
export const s = createBaseStyles(lightTheme);
