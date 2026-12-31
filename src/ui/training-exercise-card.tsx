import React from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, useBaseStyles } from "./components";
import { animateLayout } from "./motion";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { MAX_SETS, type BlockPlan, type BlockState, type SetState, type previewTrainingExercise } from "./training-form-state";

export function TrainingChoice<T extends string>({ label, value, choices, onChange }: {
  label: string;
  value: T;
  choices: Array<[T, string]>;
  onChange: (value: T) => void;
}) {
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  return (
    <View style={st.choice}>
      <Text style={base.fieldLabel}>{label}</Text>
      <View style={st.choiceOptions}>
        {choices.map(([key, text]) => {
          const selected = value === key;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={key}
              onPress={() => onChange(key)}
              style={({ pressed }) => [st.choiceOption, selected && st.choiceOptionSelected, pressed && base.pressed]}
            >
              <Text style={[st.choiceOptionText, selected && st.choiceOptionTextSelected]} numberOfLines={1}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function TrainingExerciseCard({
  block, number, preview, exerciseNames, picking, detail, locked, onRemove,
  onTogglePicker, onClosePicker, onToggleDetail, onSelectExercise,
  onChangeBlock, onChangeSet, onChangePlan, onSetCount,
}: {
  block: BlockState;
  number: number;
  preview: ReturnType<typeof previewTrainingExercise>;
  exerciseNames: string[];
  picking: boolean;
  detail: boolean;
  locked: boolean;
  onRemove?: () => void;
  onTogglePicker: () => void;
  onClosePicker: () => void;
  onToggleDetail: () => void;
  onSelectExercise: (name: string) => void;
  onChangeBlock: (change: (block: BlockState) => BlockState) => void;
  onChangeSet: (index: number, patch: Partial<SetState>) => void;
  onChangePlan: (patch: Partial<BlockPlan>) => void;
  onSetCount: (count: number) => void;
}) {
  const { color, scheme } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const tag = `动作${number}`;
  const unit = block.sets[0]?.unit ?? "kg";
  const bodyweight = preview.plan.weightBasis === "bodyweight";
  const uniform = block.sets.every((set) => set.reps === block.sets[0]?.reps && (bodyweight || set.weight === block.sets[0]?.weight));
  const work = block.sets.filter((set) => !set.warmup);
  const reps = work.reduce((sum, set) => sum + (Number(set.reps) || 0), 0);
  const setAll = (patch: Partial<SetState>) =>
    onChangeBlock((current) => ({ ...current, sets: current.sets.map((set) => ({ ...set, ...patch })) }));
  return (
    <Card style={st.block}>
      <View style={st.blockHead}>
        <Text style={st.blockIndex}>{number}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`选择${tag}`}
          accessibilityState={{ expanded: picking }}
          disabled={locked}
          onPress={onTogglePicker}
          style={({ pressed }) => [st.blockName, pressed && base.pressed]}
        >
          <Text style={[st.blockNameText, !block.name && st.blockNameEmpty]} numberOfLines={1}>
            {block.name || "选择动作"}
          </Text>
          <Ionicons name={picking ? "chevron-up" : "chevron-down"} size={16} color={color.trainingText} />
        </Pressable>
        <Text style={st.blockSummary} numberOfLines={1}>
          {reps && uniform ? `${work.length}×${block.sets[0]?.reps}` : `${block.sets.length} 组`}
        </Text>
        {onRemove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`删除${tag}`}
            disabled={locked}
            onPress={onRemove}
            hitSlop={6}
            style={({ pressed }) => [st.blockRemove, pressed && base.pressed]}
          >
            <Ionicons name="trash-outline" size={16} color={color.inkFaint} />
          </Pressable>
        ) : null}
      </View>
      {picking && (
        <View style={st.picker}>
          <View style={st.chips}>
            {exerciseNames.map((name) => {
              const on = block.name === name;
              return (
                <Pressable
                  key={name}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  accessibilityState={{ selected: on }}
                  onPress={() => onSelectExercise(name)}
                  style={[st.chip, on && st.chipOn]}
                >
                  <Text style={[st.chipText, on && st.chipTextOn]} numberOfLines={1}>{name}</Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            style={st.customInput}
            value={block.name}
            accessibilityLabel={`${tag} 名称`}
            onChangeText={(value) => onChangeBlock((current) => ({ ...current, name: value }))}
            placeholder="或输入自定义动作名称"
            placeholderTextColor={color.inkFaint}
            keyboardAppearance={scheme}
            onSubmitEditing={onClosePicker}
          />
        </View>
      )}
      <View style={st.quickRow}>
        <View style={[st.quickCell, st.quickCellSets]}>
          <View style={st.quickLabelRow}><Text style={st.quickLabel}>组数</Text></View>
          <View style={st.stepper}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${tag} 减少一组`}
              disabled={block.sets.length <= 1}
              onPress={() => onSetCount(block.sets.length - 1)}
              hitSlop={6}
              style={({ pressed }) => [st.stepButton, block.sets.length <= 1 && st.off, pressed && base.pressed]}
            >
              <Ionicons name="remove" size={16} color={color.trainingText} />
            </Pressable>
            <Text style={st.stepValue} accessibilityLabel={`${tag} 共 ${block.sets.length} 组`}>{block.sets.length}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${tag} 增加一组`}
              disabled={block.sets.length >= MAX_SETS}
              onPress={() => onSetCount(block.sets.length + 1)}
              hitSlop={6}
              style={({ pressed }) => [st.stepButton, block.sets.length >= MAX_SETS && st.off, pressed && base.pressed]}
            >
              <Ionicons name="add" size={16} color={color.trainingText} />
            </Pressable>
          </View>
        </View>
        <View style={st.quickCell}>
          <View style={st.quickLabelRow}><Text style={st.quickLabel}>每组次数</Text></View>
          <TextInput
            style={[st.quickInput, !uniform && st.quickInputMixed]}
            value={uniform ? block.sets[0]?.reps ?? "" : ""}
            accessibilityLabel={`${tag} 每组次数`}
            onChangeText={(value) => setAll({ reps: value })}
            placeholder={uniform ? "10" : "各组不同"}
            placeholderTextColor={color.inkFaint}
            keyboardAppearance={scheme}
            keyboardType="numeric"
          />
        </View>
        <View style={st.quickCell}>
          <View style={st.quickLabelRow}>
            <Text style={st.quickLabel}>重量</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${tag} 重量单位：${unit === "kg" ? "公斤" : "磅"}，点按切换`}
              disabled={locked}
              onPress={() => setAll({ unit: unit === "kg" ? "lb" : "kg" })}
              hitSlop={8}
              style={st.unitToggle}
            >
              <Text style={st.unitToggleText}>{unit}</Text>
              <Ionicons name="swap-horizontal" size={10} color={color.trainingText} />
            </Pressable>
          </View>
          <TextInput
            style={[st.quickInput, !uniform && st.quickInputMixed, bodyweight && st.quickInputBodyweight]}
            value={bodyweight ? "自重" : uniform ? block.sets[0]?.weight ?? "" : ""}
            accessibilityLabel={`${tag} 每组重量`}
            editable={!locked && !bodyweight}
            onChangeText={(value) => setAll({ weight: value })}
            placeholder={uniform ? "20" : "各组不同"}
            placeholderTextColor={color.inkFaint}
            keyboardAppearance={scheme}
            keyboardType="numeric"
          />
        </View>
      </View>
      <View style={st.loadModeRow}>
        <Text style={st.loadModeHint}>{bodyweight ? "只记录次数，不填写外加负重" : "记录器械或额外负重"}</Text>
        <Pressable
          testID={`training-bodyweight-toggle-${number}`}
          accessibilityRole="button"
          accessibilityLabel={`${tag} 自重模式`}
          accessibilityState={{ selected: bodyweight }}
          aria-pressed={bodyweight}
          disabled={locked}
          onPress={() => onChangePlan({ weightBasis: bodyweight ? "total" : "bodyweight" })}
          style={({ pressed }) => [st.bodyweightToggle, bodyweight && st.bodyweightToggleOn, pressed && base.pressed]}
        >
          <Ionicons name="fitness-outline" size={15} color={bodyweight ? color.trainingText : color.inkSoft} />
          <Text style={[st.bodyweightToggleText, bodyweight && st.bodyweightToggleTextOn]}>{bodyweight ? "改填重量" : "自重"}</Text>
        </Pressable>
      </View>
      {preview.showAdvice && (
        <View testID={`training-exercise-advice-${number}`} style={st.blockAdvice}>
          <Text testID={`training-previous-performance-${number}`} style={st.previousText}>
            {preview.hint || "暂无同动作的历史工作组"}
          </Text>
          {preview.advice && (
            <Text style={st.adviceText}>{[preview.advice.message, preview.advice.nextHint].filter(Boolean).join(" ")}</Text>
          )}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${tag} 各组详情`}
        accessibilityState={{ expanded: detail }}
        onPress={onToggleDetail}
        style={({ pressed }) => [st.detailToggle, pressed && base.pressed]}
      >
        <Text style={st.detailHint} numberOfLines={1}>
          {uniform ? "每组相同 · 目标选填" : `已分别填写 ${block.sets.length} 组`}
        </Text>
        <Text style={st.detailTitle}>{detail ? "收起" : "各组详情"}</Text>
        <Ionicons name={detail ? "chevron-up" : "chevron-forward"} size={14} color={color.inkFaint} />
      </Pressable>
      {detail && (
        <View style={st.detailList}>
          {block.sets.map((set, setIndex) => (
            <View key={set.id} style={st.setRow}>
              <Text style={st.setNumber}>{setIndex + 1}</Text>
              <TextInput
                style={st.setInput}
                value={set.reps}
                accessibilityLabel={`${tag} 第${setIndex + 1}组次数`}
                onChangeText={(value) => onChangeSet(setIndex, { reps: value })}
                placeholder="次数"
                placeholderTextColor={color.inkFaint}
                keyboardAppearance={scheme}
                keyboardType="numeric"
              />
              <Text style={st.times}>×</Text>
              <TextInput
                style={[st.setInput, bodyweight && st.setInputBodyweight]}
                value={bodyweight ? "自重" : set.weight}
                accessibilityLabel={`${tag} 第${setIndex + 1}组重量`}
                editable={!locked && !bodyweight}
                onChangeText={(value) => onChangeSet(setIndex, { weight: value })}
                placeholder={`重量 ${set.unit}`}
                placeholderTextColor={color.inkFaint}
                keyboardAppearance={scheme}
                keyboardType="numeric"
              />
              <Text style={st.setUnit}>{set.unit}</Text>
              {block.sets.length > 1 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${tag} 删除第${setIndex + 1}组`}
                  style={st.removeSet}
                  onPress={() => {
                    animateLayout();
                    onChangeBlock((current) => ({ ...current, sets: current.sets.filter((_, item) => item !== setIndex) }));
                  }}
                >
                  <Ionicons name="close" size={16} color={color.inkFaint} />
                </Pressable>
              ) : <View style={st.removeSet} />}
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${tag} 添加一组`}
            style={({ pressed }) => [st.addSet, block.sets.length >= MAX_SETS && st.off, pressed && base.pressed]}
            disabled={block.sets.length >= MAX_SETS}
            onPress={() => onSetCount(block.sets.length + 1)}
          >
            <Ionicons name="add" size={16} color={color.trainingText} />
            <Text style={st.addSetText}>添加一组</Text>
          </Pressable>
          <View style={st.plan}>
            <Text style={st.planTitle}>进阶目标（选填）</Text>
            <View style={st.planRow}>
              {([['targetMin', '目标次数下限', '如 8'], ['targetMax', '目标次数上限', '如 12']] as const).map(([key, label, placeholder]) => (
                <View key={key} style={st.quickCell}>
                  <Text style={st.planLabel}>{label}</Text>
                  <TextInput
                    style={st.planInput}
                    value={preview.plan[key]}
                    accessibilityLabel={`${tag} ${label}`}
                    editable={!locked}
                    onChangeText={(value) => onChangePlan({ [key]: value })}
                    placeholder={placeholder}
                    placeholderTextColor={color.inkFaint}
                    keyboardAppearance={scheme}
                    keyboardType="numeric"
                  />
                </View>
              ))}
            </View>
            <Text style={st.planLabel}>最小加重（{unit}）</Text>
            <TextInput
              style={st.planInput}
              value={preview.plan.increment}
              accessibilityLabel={`${tag} 最小加重`}
              editable={!locked}
              onChangeText={(value) => onChangePlan({ increment: value })}
              placeholder="例如：2.5"
              placeholderTextColor={color.inkFaint}
              keyboardAppearance={scheme}
              keyboardType="numeric"
            />
            <TrainingChoice
              label="重量口径"
              value={preview.plan.weightBasis || "total"}
              choices={[["total", "总重"], ["per-hand", "单手"], ["bodyweight", "自重"]]}
              onChange={(value) => onChangePlan({ weightBasis: value })}
            />
            {Boolean(preview.planError) && <Text style={st.planError}>{preview.planError}</Text>}
          </View>
        </View>
      )}
    </Card>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => {
  const input = {
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.inputBorder,
    borderRadius: radius.input,
  };
  return StyleSheet.create({
    off: { opacity: 0.35 },
    choice: { marginBottom: space.lg },
    choiceOptions: {
      flexDirection: "row", flexWrap: "wrap", gap: space.xs,
      padding: 4, borderRadius: radius.input, backgroundColor: color.sunken,
    },
    choiceOption: {
      flexGrow: 1, flexBasis: 44, minWidth: 44, minHeight: 44, paddingHorizontal: space.sm,
      borderRadius: radius.input - 3, alignItems: "center", justifyContent: "center",
    },
    choiceOptionSelected: { backgroundColor: color.training },
    choiceOptionText: { ...type.small, color: color.inkSoft, textAlign: "center" },
    choiceOptionTextSelected: { color: color.onTraining, fontWeight: "700" },
    block: { padding: space.md },
    blockHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    blockIndex: {
      ...type.small, ...type.numeric, width: 24, height: 24, borderRadius: 12,
      backgroundColor: color.trainingTint, color: color.trainingText,
      textAlign: "center", lineHeight: 24, fontWeight: "700", overflow: "hidden",
    },
    blockName: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 },
    blockNameText: { ...type.heading, flexShrink: 1 },
    blockNameEmpty: { color: color.inkFaint, fontWeight: "700" },
    blockSummary: { ...type.small, ...type.numeric, fontWeight: "700" },
    blockRemove: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: color.sunken },
    picker: { marginTop: space.sm, gap: space.sm },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: {
      maxWidth: "100%", minWidth: 44, minHeight: 44, justifyContent: "center", paddingHorizontal: 12,
      borderRadius: radius.pill, backgroundColor: color.sunken,
    },
    chipOn: { backgroundColor: color.training },
    chipText: { ...type.label, color: color.inkSoft },
    chipTextOn: { color: color.onTraining, fontWeight: "700" },
    customInput: {
      ...input, ...type.body, minHeight: 44, paddingHorizontal: space.md,
    },
    quickRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: space.sm, marginTop: space.md },
    quickCell: { flexGrow: 1, flexBasis: 80, minWidth: 80 },
    quickCellSets: { flexBasis: 112, minWidth: 112 },
    quickLabelRow: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4, marginBottom: 5 },
    quickLabel: { ...type.small, fontWeight: "700" },
    quickInput: {
      ...input, ...type.title, ...type.numeric, minHeight: 46, minWidth: 0,
      paddingHorizontal: space.xs, textAlign: "center",
    },
    quickInputMixed: { ...type.small, fontWeight: "700" },
    stepper: {
      minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between",
      borderRadius: radius.input, backgroundColor: color.sunken, paddingHorizontal: 2,
    },
    stepButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: color.surface },
    stepValue: { ...type.heading, ...type.numeric },
    unitToggle: {
      flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2, minWidth: 44, minHeight: 44, paddingHorizontal: space.xs,
      borderRadius: radius.pill, backgroundColor: color.trainingTint,
    },
    unitToggleText: { ...type.axis, fontWeight: "700", color: color.trainingText },
    quickInputBodyweight: { ...type.label, color: color.inkSoft, backgroundColor: color.sunken },
    loadModeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginTop: space.sm },
    loadModeHint: { ...type.small, flex: 1, minWidth: 0 },
    bodyweightToggle: {
      flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 44,
      paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: color.sunken,
    },
    bodyweightToggleOn: { backgroundColor: color.trainingTint },
    bodyweightToggleText: { ...type.small, fontWeight: "700" },
    bodyweightToggleTextOn: { color: color.trainingText },
    detailToggle: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, marginTop: space.sm },
    detailHint: { ...type.small, ...type.numeric, flex: 1, minWidth: 0 },
    detailTitle: { ...type.label, color: color.inkSoft },
    detailList: { marginTop: 4, gap: 6 },
    blockAdvice: { marginTop: space.sm, gap: 4, paddingHorizontal: 2 },
    previousText: { ...type.small, ...type.numeric },
    adviceText: { ...type.small, ...type.numeric, color: color.trainingText },
    plan: { marginTop: space.sm, padding: space.md, borderRadius: radius.inner, backgroundColor: color.sunken, gap: 6 },
    planTitle: { ...type.label, color: color.trainingText, marginBottom: 2 },
    planRow: { flexDirection: "row", gap: space.sm, marginBottom: 4 },
    planLabel: { ...type.small, fontWeight: "700", marginBottom: space.xs },
    planInput: {
      ...input, ...type.heading, ...type.numeric, minHeight: 44, minWidth: 0, paddingHorizontal: space.md,
    },
    planError: { ...type.small, color: color.danger },
    setRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    setNumber: {
      ...type.axis, width: 24, height: 24, borderRadius: 12, backgroundColor: color.trainingTint, color: color.trainingText,
      textAlign: "center", lineHeight: 24, fontWeight: "700", overflow: "hidden",
    },
    setInput: {
      ...input, ...type.heading, ...type.numeric, flex: 1, minWidth: 0, minHeight: 44,
      paddingHorizontal: space.sm, textAlign: "center",
    },
    setInputBodyweight: { ...type.label, color: color.inkSoft, backgroundColor: color.sunken },
    times: { ...type.body, color: color.inkFaint },
    setUnit: { ...type.axis, width: 20 },
    removeSet: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    addSet: {
      flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 44, marginTop: 2,
      borderRadius: radius.input, backgroundColor: color.trainingTint,
    },
    addSetText: { ...type.label, color: color.trainingText },
  });
};
