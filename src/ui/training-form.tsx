import React, { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import type { ExerciseTemplate, TrainingRecord, WorkoutTemplate } from "../types";
import { persistMedia } from "../storage";
import { sessionProgressionSummary } from "../domain";
import { type FormSession, useFormDraft, useFormSession } from "./useFormDraft";
import { Banner, Card, Choice, DraftStatus, Field, Note, Sheet, VideoAttachment, useBaseStyles } from "./components";
import { errorText, notify, parseDateTime } from "./format";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import { animateLayout } from "./motion";
import { DateTimeField } from "./date-time-field";
import type { DraftKey, TrainingDraft } from "./app-types";
import { TrainingExerciseCard } from "./training-exercise-card";
import {
  blockPlan, buildTrainingDraft, buildWorkoutTemplate, builtInExerciseNames, changeBlockPlan, emptyBlock,
  MAX_EXERCISES, MAX_SETS, previewTrainingExercise, resolvedBlockPlan, restoreTrainingDraft,
  selectExercise, sessionTotals, trainingState,
  type BlockPlan, type BlockState, type SetState, type TrainingState,
} from "./training-form-state";

export { isDefaultBodyweightExercise, restoreTrainingDraft } from "./training-form-state";

let rowSeq = 0;
const rowId = () => `row-${++rowSeq}`;

export function TrainingForm({
  initial,
  draftKey,
  session,
  history,
  workoutTemplates,
  exerciseTemplates,
  onClose,
  onSave,
  onSaveTemplate,
}: {
  initial?: TrainingRecord;
  draftKey: DraftKey;
  session: FormSession;
  history: TrainingRecord[];
  workoutTemplates: WorkoutTemplate[];
  /** Legacy single-exercise templates; their names stay available as quick picks. */
  exerciseTemplates: ExerciseTemplate[];
  onClose: () => void;
  onSave: (draft: TrainingDraft) => Promise<void>;
  onSaveTemplate: (template: Omit<WorkoutTemplate, "id">) => Promise<void>;
}) {
  const { color, type, scheme } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const initialState = trainingState(initial, new Date().toISOString());
  const formDraft = useFormDraft(draftKey, initialState, session, {
    restore: (value) => restoreTrainingDraft(value, initialState),
  });
  const { form, setForm } = formDraft;
  const [error, setError] = useState("");
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [templateMessage, setTemplateMessage] = useState("");
  const [pickerOpen, setPickerOpen] = useState<number | null>(null);
  const [detailOpen, setDetailOpen] = useState<number | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const lifecycle = useFormSession(session, {
    onClose,
    beforeClose: formDraft.persist,
    onError: (e) => setError(errorText(e)),
  });
  const locked = lifecycle.busy || lifecycle.saving || lifecycle.closing;
  const update = (patch: Partial<TrainingState>) => {
    if (lifecycle.isIdle()) setForm((current) => ({ ...current, ...patch }));
  };
  const updateBlock = (index: number, change: (block: BlockState) => BlockState) => {
    if (!lifecycle.isIdle()) return;
    setForm((current) => ({
      ...current,
      blocks: current.blocks.map((block, item) => item === index ? change(block) : block),
    }));
  };
  const updateSet = (index: number, setIndex: number, patch: Partial<SetState>) =>
    updateBlock(index, (block) => ({ ...block, sets: block.sets.map((set, item) => item === setIndex ? { ...set, ...patch } : set) }));
  const updatePlan = (index: number, patch: Partial<BlockPlan>) => {
    if (!lifecycle.isIdle()) return;
    setForm((current) => changeBlockPlan(current, index, patch));
  };
  const setSetCount = (index: number, count: number) => {
    const block = form.blocks[index];
    const next = Math.max(1, Math.min(MAX_SETS, count));
    if (!block || next === block.sets.length) return;
    animateLayout();
    const last = block.sets.at(-1) ?? { reps: "", weight: "", unit: "kg" as const };
    updateBlock(index, (current) => ({
      ...current,
      sets: next < current.sets.length
        ? current.sets.slice(0, next)
        : [...current.sets, ...Array.from({ length: next - current.sets.length }, () => ({ ...last, id: rowId(), warmup: false }))],
    }));
  };
  const addBlock = () => {
    if (form.blocks.length >= MAX_EXERCISES) return;
    animateLayout();
    const unit = form.blocks.at(-1)?.sets[0]?.unit ?? "kg";
    update({
      blocks: [...form.blocks.map((block) => ({ ...block, plan: resolvedBlockPlan(form, block) })), emptyBlock(rowId(), unit)],
      basis: "total", targetSets: "", targetMin: "", targetMax: "", increment: "",
    });
    setPickerOpen(form.blocks.length);
    setDetailOpen(null);
  };
  const removeBlock = (index: number) => {
    if (form.blocks.length <= 1) return;
    animateLayout();
    update({
      blocks: form.blocks.filter((_, item) => item !== index).map((block) => ({ ...block, plan: resolvedBlockPlan(form, block) })),
      basis: "total", targetSets: "", targetMin: "", targetMax: "", increment: "",
    });
    setPickerOpen(null);
    setDetailOpen(null);
  };
  const exerciseNames = [...new Set([
    ...workoutTemplates.flatMap((template) => template.exercises.map((item) => item.name)),
    ...exerciseTemplates.map((item) => item.name),
    ...builtInExerciseNames,
  ])];
  let before = "";
  try { before = parseDateTime(form.occurredAt); } catch { /* Don't compare against an invalid date. */ }
  const title = form.exercise.trim();
  const isSavedTemplate = workoutTemplates.some((template) => template.name.trim() === title);
  const totals = sessionTotals(form);
  const namedCount = form.blocks.filter((block) => block.name.trim()).length;
  const totalText = totals.reps
    ? `${form.blocks.length} 个动作 · ${totals.sets} 组 · ${totals.reps} 次${totals.volumeText ? ` · ${totals.volumeText}` : ""}`
    : `${form.blocks.length} 个动作 · ${totals.sets} 组 · 待填写`;
  const applyTemplate = (template: WorkoutTemplate) => {
    animateLayout();
    update({
      exercise: template.name,
      blocks: template.exercises.map((item) => ({ ...emptyBlock(rowId(), item.weightUnit, item.name, item.setCount),
        plan: blockPlan(item.name, item.weightUnit, { ...item, targetSets: item.setCount }) })),
      basis: template.exercises.length === 1 ? template.exercises[0].weightBasis : "total",
      targetSets: "", targetMin: "", targetMax: "", increment: "",
    });
    setTemplateMenuOpen(false);
    setPickerOpen(null);
    setDetailOpen(null);
    setTemplateMessage(`已带出“${template.name}”的 ${template.exercises.length} 个动作`);
  };
  const startBlank = () => {
    animateLayout();
    update({ exercise: "", blocks: [emptyBlock(rowId(), form.blocks[0]?.sets[0]?.unit ?? "kg")], basis: "total", targetSets: "", targetMin: "", targetMax: "", increment: "" });
    setTemplateMenuOpen(false);
    setPickerOpen(0);
    setDetailOpen(null);
    setTemplateMessage("");
  };
  const saveTemplate = async () => {
    setError("");
    setTemplateMessage("");
    if (!title) { setError("请先填写训练名称，再保存为模板。"); return; }
    const missing = form.blocks.findIndex((block) => !block.name.trim());
    if (missing >= 0) { setError(`请先填写第 ${missing + 1} 个动作的名称。`); return; }
    if (!lifecycle.beginMedia()) return;
    try {
      await onSaveTemplate(buildWorkoutTemplate(form, title));
      if (lifecycle.isActive()) setTemplateMessage(`已保存“${title}”模板 · ${form.blocks.length} 个动作`);
    } catch (e) {
      if (lifecycle.isActive()) setError(errorText(e));
    } finally {
      lifecycle.endOperation();
    }
  };
  const chooseVideo = async () => {
    if (!lifecycle.beginMedia()) return;
    setError("");
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!lifecycle.isActive()) return;
      if (!permission.granted)
        throw new Error("没有媒体库权限，也可以跳过视频附件。");
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Videos,
        allowsEditing: false,
      });
      if (!lifecycle.isActive()) return;
      if (!result.canceled && result.assets[0]) {
        const uri = await persistMedia(result.assets[0].uri, "video");
        if (!lifecycle.isActive()) return;
        setForm((current) => ({ ...current, videoUri: uri }));
        await formDraft.persist();
      }
    } catch (e) {
      if (lifecycle.isActive()) setError(errorText(e));
    } finally {
      lifecycle.endOperation();
    }
  };
  const submit = async () => {
    if (!formDraft.loaded || !lifecycle.beginSave()) return;
    setError("");
    try {
      const draft = buildTrainingDraft(form, initial, Intl.DateTimeFormat().resolvedOptions().timeZone);
      await formDraft.persist();
      if (!lifecycle.isActive()) return;
      await onSave(draft);
      if (!lifecycle.isActive()) return;
      await formDraft
        .finish()
        .catch((e) => {
          if (lifecycle.isActive())
            notify("记录已保存", `草稿清理失败：${errorText(e)}`);
        });
      if (lifecycle.isActive()) onClose();
    } catch (e) {
      if (lifecycle.isActive()) setError(errorText(e));
    } finally {
      lifecycle.endOperation();
    }
  };
  const previews = form.blocks.map((block) => previewTrainingExercise(form, block, before, initial?.id, history));
  const previewExercises = previews.filter((item) => item.ready).map((item) => item.exercise);
  const summary = form.mode === "strength" && previewExercises.length ? sessionProgressionSummary({
    id: initial?.id ?? "", type: "training", createdAt: initial?.createdAt ?? before, occurredAt: before,
    mode: "strength", exercise: title || previewExercises.map((item) => item.name).join("、"),
    exercises: previewExercises, sets: previewExercises.flatMap((item) => item.sets), note: form.note,
    pain: form.pain, controlled: form.controlled, rir: form.rir,
  }, history) : undefined;
  return (
    <Sheet
      title={initial ? "编辑训练" : "记录训练"}
      tone="training"
      onClose={lifecycle.requestClose}
      onSave={() => {
        void submit();
      }}
      saving={lifecycle.saving}
      closing={lifecycle.closing}
      disabled={lifecycle.busy || !formDraft.loaded}
    >
      <>
        <DraftStatus saved={formDraft.saved} error={formDraft.draftError} />
        {Boolean(error) && (
          <Banner text={error} danger onClose={() => setError("")} />
        )}
        <Choice
          label="运动类型"
          tone="training"
          value={form.mode}
          choices={[
            ["strength", "力量"],
            ["cardio", "有氧 / 其他"],
          ]}
          onChange={(value) => update({ mode: value })}
        />
        {form.mode === "cardio" && (
          <Field
            label="运动名称"
            value={form.exercise}
            onChangeText={(value) => update({ exercise: value })}
            placeholder="例如：快走"
          />
        )}
        <DateTimeField
          label="训练时间"
          pickerLabel="选择训练时间"
          tone="training"
          value={form.occurredAt}
          onChangeText={(value) => update({ occurredAt: value })}
          placeholder="2026-10-10 18:30"
        />
        {form.mode === "cardio" ? (
          <>
            <Field
              label="时长（分钟）"
              value={form.duration}
              onChangeText={(value) => update({ duration: value })}
              keyboardType="numeric"
            />
            <Field
              label="备注（可选）"
              value={form.note}
              onChangeText={(value) => update({ note: value })}
              placeholder="例如：轻松强度"
              multiline
            />
          </>
        ) : (
          <>
            <Card style={st.ledger}>
              <View style={st.ledgerHead}>
                <Text style={st.ledgerCap}>本次训练</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="选择训练模板"
                  accessibilityState={{ expanded: templateMenuOpen }}
                  disabled={locked}
                  onPress={() => { animateLayout(); setTemplateMenuOpen((open) => !open); }}
                  style={({ pressed }) => [st.templateButton, pressed && base.pressed]}
                >
                  <Ionicons name="albums-outline" size={14} color={color.trainingText} />
                  <Text style={st.templateButtonText}>
                    {workoutTemplates.length ? `模板 · ${workoutTemplates.length}` : "模板"}
                  </Text>
                  <Ionicons name={templateMenuOpen ? "chevron-up" : "chevron-down"} size={14} color={color.trainingText} />
                </Pressable>
              </View>
              {templateMenuOpen && (
                <View style={st.templateMenu}>
                  {workoutTemplates.length ? workoutTemplates.map((template) => {
                    const on = template.name.trim() === title;
                    return (
                      <Pressable
                        key={template.id}
                        accessibilityRole="button"
                        accessibilityLabel={`使用模板 ${template.name}`}
                        accessibilityState={{ selected: on }}
                        onPress={() => applyTemplate(template)}
                        style={({ pressed }) => [st.templateRow, on && st.templateRowOn, pressed && base.pressed]}
                      >
                        <View style={st.templateCount}>
                          <Text style={st.templateCountValue}>{template.exercises.length}</Text>
                          <Text style={st.templateCountUnit}>动作</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={st.templateName} numberOfLines={1}>{template.name}</Text>
                          <Text style={st.templateExercises} numberOfLines={1}>
                            {template.exercises.map((item) => `${item.name} ${item.setCount}组`).join(" · ")}
                          </Text>
                        </View>
                        <Ionicons name={on ? "checkmark-circle" : "arrow-forward"} size={18} color={color.trainingText} />
                      </Pressable>
                    );
                  }) : (
                    <Text style={st.templateEmpty}>还没有训练模板。填好训练名称和动作后点“存为模板”，下次一键带出全部动作。</Text>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="空白训练"
                    onPress={startBlank}
                    style={({ pressed }) => [st.templateBlank, pressed && base.pressed]}
                  >
                    <Ionicons name="add" size={14} color={color.inkSoft} />
                    <Text style={st.templateBlankText}>空白训练</Text>
                  </Pressable>
                </View>
              )}
              <View style={st.titleRow}>
                <View style={st.titleField}>
                  <Text style={st.titleLabel}>训练名称</Text>
                  <TextInput
                    style={st.titleInput}
                    value={form.exercise}
                    accessibilityLabel="训练名称"
                    onChangeText={(value) => { update({ exercise: value }); setTemplateMessage(""); }}
                    placeholder={namedCount ? form.blocks.map((block) => block.name.trim()).filter(Boolean).join("、") : "例如：推日 / 下肢日"}
                    placeholderTextColor={color.inkFaint}
                    keyboardAppearance={scheme}
                  />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="保存为模板"
                  disabled={locked}
                  onPress={() => { void saveTemplate(); }}
                  style={({ pressed }) => [st.saveTemplate, (!title || !namedCount) && st.saveTemplateDim, pressed && base.pressed]}
                >
                  <Ionicons name={isSavedTemplate ? "bookmark" : "bookmark-outline"} size={17} color={color.trainingText} />
                  <Text style={st.saveTemplateText}>{isSavedTemplate ? "更新模板" : "存为模板"}</Text>
                </Pressable>
              </View>
              {Boolean(templateMessage) && <Text style={st.templateMessage}>{templateMessage}</Text>}
              <View style={st.blocks}>
                {form.blocks.map((block, index) => (
                  <TrainingExerciseCard
                    key={block.id}
                    block={block}
                    number={index + 1}
                    preview={previews[index]}
                    exerciseNames={exerciseNames}
                    picking={pickerOpen === index}
                    detail={detailOpen === index}
                    locked={locked}
                    onRemove={form.blocks.length > 1 ? () => removeBlock(index) : undefined}
                    onTogglePicker={() => { animateLayout(); setPickerOpen(pickerOpen === index ? null : index); }}
                    onClosePicker={() => setPickerOpen(null)}
                    onToggleDetail={() => { animateLayout(); setDetailOpen(detailOpen === index ? null : index); }}
                    onSelectExercise={(name) => {
                      animateLayout();
                      updateBlock(index, (current) => selectExercise(form, current, name));
                      setPickerOpen(null);
                    }}
                    onChangeBlock={(change) => updateBlock(index, change)}
                    onChangeSet={(setIndex, patch) => updateSet(index, setIndex, patch)}
                    onChangePlan={(patch) => updatePlan(index, patch)}
                    onSetCount={(count) => setSetCount(index, count)}
                  />
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="添加动作"
                disabled={locked || form.blocks.length >= MAX_EXERCISES}
                onPress={addBlock}
                style={({ pressed }) => [st.addBlock, form.blocks.length >= MAX_EXERCISES && st.off, pressed && base.pressed]}
              >
                <Ionicons name="add-circle-outline" size={18} color={color.trainingText} />
                <Text style={st.addBlockText}>添加动作</Text>
              </Pressable>
              <View style={st.totalRow}>
                <Text style={st.totalLabel}>合计</Text>
                <Text style={st.totalValue} numberOfLines={1}>{totalText}</Text>
              </View>
            </Card>
            <Field
              label="备注（可选）"
              value={form.note}
              onChangeText={(value) => update({ note: value })}
              placeholder="记录实际感受"
              multiline
            />
            <Card padded={false} style={st.feedback}>
              <Pressable
                testID="training-feedback-toggle"
                accessibilityRole="button"
                accessibilityLabel="训练反馈与加重评估（选填）"
                accessibilityState={{ expanded: feedbackOpen }}
                aria-expanded={feedbackOpen}
                disabled={locked}
                onPress={() => { animateLayout(); setFeedbackOpen((open) => !open); }}
                style={({ pressed }) => [st.feedbackToggle, pressed && base.pressed]}
              >
                <Ionicons name="options-outline" size={18} color={color.trainingText} />
                <Text style={st.feedbackTitle}>训练反馈与加重评估（选填）</Text>
                <Ionicons name={feedbackOpen ? "chevron-up" : "chevron-down"} size={16} color={color.trainingText} />
              </Pressable>
              {feedbackOpen && (
                <View style={st.feedbackBody}>
                  <Text style={st.feedbackHint}>按本次整体感受填写；再次点选可取消，未填写也能保存。</Text>
                  <Choice
                    label="身体与关节状态"
                    tone="training"
                    value={form.pain}
                    choices={[["no", "无不适"], ["yes", "有不适"]]}
                    onChange={(value) => update({ pain: form.pain === value ? "unknown" : value })}
                  />
                  <Choice
                    label="动作稳定性"
                    tone="training"
                    value={form.controlled}
                    choices={[["yes", "稳定可控"], ["no", "控制不足"]]}
                    onChange={(value) => update({ controlled: form.controlled === value ? "unknown" : value })}
                  />
                  <Choice
                    label="组间余力 (RIR)"
                    tone="training"
                    value={form.rir}
                    choices={[["0", "0"], ["1", "1"], ["2", "2"], ["3", "3"], ["4+", "4+"]]}
                    onChange={(value) => update({ rir: form.rir === value ? "unknown" : value })}
                  />
                </View>
              )}
            </Card>
            {summary && (
              <Card testID="training-session-progression-summary" style={st.summary}>
                <Text style={st.summaryTitle}>本次训练小结</Text>
                <Note
                  icon="trending-up-outline"
                  text={[
                    summary.headline,
                    ...summary.items.map((item) => summary.items.length > 1
                      ? `${item.exerciseName}：${[item.message, item.nextHint].filter(Boolean).join(" ")}` : item.nextHint),
                  ].filter(Boolean).join("\n")}
                  tone={color.trainingText}
                  tint={color.trainingTint}
                />
              </Card>
            )}
          </>
        )}
        <Card style={st.attachment}>
          <View style={st.attachIcon}>
            <Ionicons name="videocam-outline" size={19} color={color.trainingText} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={type.label}>
              {form.videoUri ? "已添加训练视频" : "训练视频（可选）"}
            </Text>
            <Text style={type.small}>
              {form.videoUri ? "视频保存在本机" : "不会上传进行动作分析"}
            </Text>
          </View>
          {form.videoUri ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="移除训练视频"
              onPress={() => update({ videoUri: "" })}
              style={st.removeVideo}
            >
              <Ionicons name="close-circle-outline" size={22} color={color.danger} />
            </Pressable>
          ) : (
            <Pressable accessibilityRole="button" onPress={chooseVideo} style={st.attachAdd}>
              <Text style={st.attachAddText}>添加</Text>
            </Pressable>
          )}
        </Card>
        {Boolean(form.videoUri) && <VideoAttachment uri={form.videoUri} />}
      </>
    </Sheet>
  );
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  ledger: { backgroundColor: color.sunken, marginBottom: space.lg },
  ledgerHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginBottom: space.md },
  ledgerCap: { ...type.heading },
  off: { opacity: 0.35 },
  templateButton: {
    flexDirection: "row", alignItems: "center", gap: 5, minHeight: 32, paddingHorizontal: 12,
    borderRadius: radius.pill, backgroundColor: color.trainingTint,
  },
  templateButtonText: { ...type.small, ...type.numeric, fontWeight: "700", color: color.trainingText },
  templateMenu: { marginBottom: space.md, padding: 6, gap: space.xs, borderRadius: radius.inner, backgroundColor: color.paper },
  templateRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 58, paddingHorizontal: 10, borderRadius: radius.input, backgroundColor: color.surface },
  templateRowOn: { backgroundColor: color.trainingTint },
  templateCount: { width: 40, height: 40, borderRadius: 12, backgroundColor: color.training, alignItems: "center", justifyContent: "center" },
  templateCountValue: { ...type.heading, ...type.numeric, color: color.onTraining },
  templateCountUnit: { ...type.axis, color: color.onTraining },
  templateName: { ...type.label },
  templateExercises: { ...type.small, ...type.numeric },
  templateEmpty: { ...type.small, padding: space.md },
  templateBlank: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 40,
    borderRadius: radius.input, backgroundColor: color.sunken,
  },
  templateBlankText: { ...type.label, color: color.inkSoft },
  titleRow: { flexDirection: "row", alignItems: "stretch", gap: space.sm },
  titleField: { flex: 1, minWidth: 0, minHeight: 58, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 6, borderRadius: radius.input, borderWidth: 1, borderColor: color.inputBorder, backgroundColor: color.surface },
  titleLabel: { ...type.small, fontWeight: "700", color: color.trainingText },
  titleInput: { ...type.heading, minHeight: 28, padding: 0 },
  saveTemplate: {
    width: 76, alignItems: "center", justifyContent: "center", gap: 3, borderRadius: radius.input,
    backgroundColor: color.trainingTint,
  },
  saveTemplateDim: { opacity: 0.5 },
  saveTemplateText: { ...type.small, fontWeight: "700", color: color.trainingText },
  templateMessage: { ...type.small, ...type.numeric, color: color.trainingText, marginTop: 6, paddingHorizontal: 2 },
  blocks: { gap: space.md, marginTop: space.md },
  removeVideo: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  addBlock: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 48, marginTop: space.sm,
    borderRadius: radius.input, backgroundColor: color.trainingTint,
  },
  addBlockText: { ...type.label, color: color.trainingText },
  totalRow: {
    flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.md, paddingTop: space.md,
  },
  totalLabel: { ...type.label, color: color.trainingText },
  totalValue: { ...type.label, ...type.numeric, flex: 1, minWidth: 0, textAlign: "right" },
  feedback: { marginBottom: space.lg },
  feedbackToggle: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52, padding: space.lg },
  feedbackTitle: { ...type.label, flex: 1, minWidth: 0, color: color.trainingText },
  feedbackBody: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  feedbackHint: { ...type.small, marginBottom: space.md },
  summary: { marginBottom: space.sm },
  summaryTitle: { ...type.label, color: color.trainingText, marginBottom: space.sm },
  attachment: {
    flexDirection: "row", alignItems: "center", gap: space.md, marginTop: space.sm,
  },
  attachIcon: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: color.trainingTint, alignItems: "center", justifyContent: "center",
  },
  attachAdd: { minHeight: 36, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: color.training, justifyContent: "center" },
  attachAddText: { ...type.label, color: color.onTraining },
});
