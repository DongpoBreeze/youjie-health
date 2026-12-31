import React, { useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { resolveStoredHouseholdMeasure } from "../../shared/nutrition.mjs";
import type { MealRecord, Profile } from "../types";
import { recordLocalDate } from "../domain";
import { BACKGROUND_MEAL_PENDING_SUFFIX, BACKGROUND_MEAL_PLACEHOLDER_SUFFIX, buildBackgroundMealPlaceholderName } from "../meal-background";
import { persistMedia } from "../storage";
import { getAiSettingsVersion, isAiConfigured } from "../ai";
import { applyEstimatedMealQuantities, buildMealReviewAnalysis, createEmptyMealReviewRow, createMealReviewRows, mealReviewConfirmationMessage, mergeReviewedQuantities, updateMealReviewRow, type MealReviewRow } from "../meal-review";
import { estimateMealPortion } from "../meal-portion-reference";
import { LOCAL_REVIEW_MODEL, keepEditedGrams, keepUserNutrition, nutritionRows, reviewRefreshOutcome, withPortionAssumption } from "../meal-review-refresh";
import { MAX_MEAL_PHOTOS, mealBeforePhotoUris } from "../meal-photos";
import { checkMealNutritionReusable, emptyMealNutritionFields, nutritionFieldsFromAnalysis, nutritionFieldsFromMeal, parseMealNutritionFields, type MealNutritionFields, type MealNutritionRanges } from "../meal-nutrition-fields";
import { createMealAnalysisDraft, photoAnalysisSnapshot, prepareMealAnalysisForSave, restoreMealFormDraft, type MealAnalysisDraft } from "../meal-analysis-draft";
import { type FormSession, useFormDraft, useFormSession } from "./useFormDraft";
import { Banner, Card, Choice, DraftStatus, Field, MediaPreview, Note, SectionHeader, Sheet, SmallButton, useBaseStyles } from "./components";
import { DateTimeField } from "./date-time-field";
import { MealAnalysisList, MealNutritionEstimateTiles } from "./meal-analysis";
import { MealReviewPage } from "./meal-review";
import { AnalysisWaitTime } from "./analysis-wait-time";
import { MEAL_ANALYSIS_STAGE_TIMEOUT_MS } from "../ai-provider";
import { confirmAction, errorText, localDateTime, notify, parseDateTime, today } from "./format";
import { defaultMealTypeForNow } from "../meal-time";
import { radius, space, type ThemeTokens } from "./theme";
import { useTheme, useThemedStyles } from "./theme-provider";
import type { DraftKey, MealDraft, PhotoAnalysisResult, PhotoAnalysisSnapshot, SaveNutritionCorrection } from "./app-types";

type MealState = {
  occurredAt: string;
  mealType: MealRecord["mealType"];
  foodName: string;
  foodNameSource?: 'analysis' | 'user';
  portion: string;
  note: string;
  imageUri?: string;
  beforeImageUris?: string[];
  afterImageUri?: string;
  remaining: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
  analysisDraft: MealAnalysisDraft;
};
const mealState = (initial?: MealRecord): MealState => ({
  occurredAt:
    localDateTime(initial?.occurredAt) ||
    localDateTime(new Date().toISOString()),
  mealType: initial?.mealType ?? defaultMealTypeForNow(),
  foodName: initial?.foodName ?? "",
  // Keep the saved title until an explicit review confirmation replaces it.
  foodNameSource: initial?.foodNameSource ?? (initial?.foodName.trim() ? 'user' : undefined),
  portion: initial?.portion ?? "",
  note: initial?.note ?? "",
  imageUri: mealBeforePhotoUris(initial ?? {})[0],
  beforeImageUris: mealBeforePhotoUris(initial ?? {}),
  afterImageUri: initial?.afterImageUri,
  remaining: initial?.remaining ?? "",
  ...nutritionFieldsFromMeal(initial),
  analysisDraft: createMealAnalysisDraft(initial),
});

function repeatableMeals(recentMeals: MealRecord[], currentMealType: MealRecord["mealType"]) {
  const names = new Set<string>();
  return [...recentMeals].sort((left, right) => {
    const leftMatches = left.mealType === currentMealType;
    const rightMatches = right.mealType === currentMealType;
    if (leftMatches !== rightMatches) return leftMatches ? -1 : 1;
    return Date.parse(right.occurredAt) - Date.parse(left.occurredAt);
  }).filter((meal) => {
    const name = meal.foodName.trim().toLowerCase();
    if (!name || names.has(name) || name === "未命名餐食" || name.endsWith(BACKGROUND_MEAL_PENDING_SUFFIX)
      || name.endsWith(BACKGROUND_MEAL_PLACEHOLDER_SUFFIX.toLowerCase())) return false;
    names.add(name);
    return true;
  }).slice(0, 5);
}

const repeatNutritionHints = {
  incomplete: "原记录有菜品未计入，仅复用菜名，请补充本次实际营养或拍照核对。",
  unconfirmed: "原记录克数尚未核对，仅复用菜名，请补充本次实际营养或拍照核对。",
  'unverified-ai': "原记录为旧版 AI 未核对估算，仅复用菜名，请补充本次实际营养或拍照核对。",
  empty: "原记录没有营养值，仅复用菜名，可补充本次实际营养或拍照核对。",
};

export function MealForm({
  initial,
  recentMeals,
  onOpenAiSettings,
  profile = {},
  aiSettingsIssue = "",
  draftKey,
  session,
  onClose,
  onSave,
  onSaveAndAnalyze,
  requestAiConsent,
  onAnalyzePhoto,
  analyzeOnOpen = false,
  completeOnOpen = false,
  onSaveCorrection,
}: {
  initial?: MealRecord;
  recentMeals?: MealRecord[];
  onOpenAiSettings?: (returnTarget: { draftKey: string; editId?: string }) => void;
  profile?: Profile;
  aiSettingsIssue?: string;
  draftKey: DraftKey;
  session: FormSession;
  onClose: () => void;
  onSave: (draft: MealDraft, photoAnalysis?: PhotoAnalysisResult) => Promise<void>;
  onSaveAndAnalyze?: (meal: MealDraft, result?: PhotoAnalysisResult) => Promise<void>;
  requestAiConsent?: (title: string, message: string, onConfirm: () => void) => void;
  onAnalyzePhoto: (meal: MealRecord, signal: AbortSignal) => Promise<PhotoAnalysisResult>;
  /** The saved-record entry point has already obtained consent to send. */
  analyzeOnOpen?: boolean;
  /** Open the local portion editor after draft hydration; never sends an AI request. */
  completeOnOpen?: boolean;
  onSaveCorrection: SaveNutritionCorrection;
}) {
  const { color } = useTheme();
  const base = useBaseStyles();
  const st = useThemedStyles(createStyles);
  const draft = useFormDraft(draftKey, mealState(initial), session, {
    restore: (value) => restoreMealFormDraft(value, initial) as Partial<MealState>,
  });
  const { form, setForm } = draft;
  const beforePhotos = mealBeforePhotoUris(form);
  const photoCount = beforePhotos.length + (form.afterImageUri ? 1 : 0);
  const latestAnalysis = initial?.analyses?.filter((version) => version.sourceVersion === (initial.revision ?? 1)).at(-1);
  const hasDishCorrections = latestAnalysis?.analysis.components?.some((component) => component.nutritionReferenceStale);
  const formRef = useRef(form);
  formRef.current = form;
  const [error, setError] = useState("");
  const [repeatHint, setRepeatHint] = useState("");
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [nutritionEditing, setNutritionEditing] = useState(completeOnOpen);
  const analysisDraft = form.analysisDraft;
  const photoAnalysis = analysisDraft.confirmed ?? undefined;
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewResult = analysisDraft.review?.result;
  const reviewRows = analysisDraft.review?.rows ?? [];
  // Restoring a saved meal must not recalculate its quantities from today's
  // profile. A fresh AI result or an explicit reference edit starts a new estimate.
  const reviewNote = analysisDraft.review?.note ?? "";
  // Track the main note at review entry so both unconfirmed review edits and
  // subsequent main-form edits survive switching between the two pages.
  const [reviewError, setReviewError] = useState("");
  const reviewStatus = analysisDraft.review?.status ?? "";
  const [photoStatus, setPhotoStatus] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoStartedAt, setPhotoStartedAt] = useState<number | null>(null);
  const photoController = useRef<AbortController | undefined>(undefined);
  const photoGeneration = useRef(0);
  const startedOnOpen = useRef(false);
  const completedOnOpen = useRef(false);
  const autoFilledRepeatNote = useRef<string | null>(null);
  const updateAnalysisDraft = (patch: Partial<MealAnalysisDraft>) => {
    const next = { ...formRef.current, analysisDraft: { ...formRef.current.analysisDraft, ...patch } };
    formRef.current = next;
    setForm(next);
  };
  const updateReviewDraft = (patch: Partial<NonNullable<MealAnalysisDraft['review']>>) => {
    const review = formRef.current.analysisDraft.review;
    if (review) updateAnalysisDraft({ review: { ...review, ...patch } });
  };
  const currentRows = () => formRef.current.analysisDraft.review?.rows ?? [];
  const setPreserveQuantities = (value: boolean) => updateAnalysisDraft({ preserveEstimatedQuantities: value });
  const setReviewNote = (note: string) => updateReviewDraft({ note, pending: true });
  const setReviewStatus = (status: string) => updateReviewDraft({ status });
  const setReviewResult = (result: PhotoAnalysisSnapshot) => {
    const previous = formRef.current.analysisDraft.review;
    updateAnalysisDraft({ review: { result: photoAnalysisSnapshot(result), rows: previous?.rows ?? [],
      note: previous?.note ?? formRef.current.note, mainNote: previous?.mainNote ?? formRef.current.note,
      status: previous?.status ?? '', pending: true } });
  };
  const cancelPhotoRequest = () => {
    photoGeneration.current += 1;
    photoController.current?.abort();
    photoController.current = undefined;
    setPhotoBusy(false);
    setPhotoStartedAt(null);
  };
  const lifecycle = useFormSession(session, {
    onClose,
    beforeClose: async () => {
      cancelPhotoRequest();
      await draft.persist();
    },
    onError: (e) => setError(errorText(e)),
  });
  useEffect(() => () => {
    photoGeneration.current += 1;
    photoController.current?.abort();
  }, []);
  const setRows = (rows: MealReviewRow[]) => {
    updateReviewDraft({ rows, pending: true });
  };
  const returnToMeal = () => {
    if (!lifecycle.isIdle()) return;
    if (photoController.current) {
      cancelPhotoRequest();
      setReviewStatus("复核已取消，修改内容已保留。");
    }
    setReviewOpen(false);
  };
  useEffect(() => {
    if (!reviewOpen) return;
    const previous = session.requestClose;
    session.requestClose = returnToMeal;
    return () => { if (session.requestClose === returnToMeal) session.requestClose = previous; };
  }, [reviewOpen, session]);
  const appendPhotoSnapshot = (result: PhotoAnalysisSnapshot) => {
    // Equal content can come from separate AI requests or an explicit user
    // confirmation. Preserve each event and its provenance independently.
    updateAnalysisDraft({ history: [...formRef.current.analysisDraft.history, photoAnalysisSnapshot(result)] });
  };
  const resetPhotoResult = () => {
    updateAnalysisDraft({ preserveEstimatedQuantities: false, confirmed: null, review: null });
    setReviewOpen(false);
  };
  const update = (patch: Partial<MealState>) => {
    if (lifecycle.isIdle()) {
      if ("foodName" in patch) setRepeatHint("");
      if ("note" in patch) autoFilledRepeatNote.current = null;
      if (Object.keys(patch).some((key) => ["imageUri", "beforeImageUris", "afterImageUri", "foodName", "portion", "remaining", "note", "mealType", "occurredAt"].includes(key))) {
        cancelPhotoRequest();
        if ("imageUri" in patch || "beforeImageUris" in patch || "afterImageUri" in patch) {
          resetPhotoResult();
          setPhotoStatus("");
        } else if (photoBusy) setPhotoStatus("表单已修改，已取消正在进行的识别。");
      }
      setForm((current) => {
        const next = { ...current, ...patch,
          ...("foodName" in patch ? { foodNameSource: 'user' as const } : {}) };
        formRef.current = next;
        return next;
      });
    }
  };
  const repeatMeal = (meal: MealRecord) => {
    if (!draft.loaded || draft.readFailed || !lifecycle.isIdle()) return;
    const reuse = checkMealNutritionReusable(meal);
    const reusedFrom = reuse.ok && reuse.origin !== 'none' ? { date: recordLocalDate(meal), origin: reuse.origin } : undefined;
    const current = formRef.current;
    const canReplaceNote = !current.note.trim() || current.note === autoFilledRepeatNote.current;
    const nextNote = canReplaceNote ? meal.note : current.note;
    update({
      foodName: meal.foodName.trim(),
      note: nextNote,
      portion: reusedFrom ? meal.portion : "",
      ...(reusedFrom ? nutritionFieldsFromMeal(meal) : emptyMealNutritionFields()),
      analysisDraft: { ...current.analysisDraft, confirmed: null, review: null, preserveEstimatedQuantities: false, reusedFrom },
    });
    autoFilledRepeatNote.current = canReplaceNote ? nextNote : null;
    setPhotoStatus("");
    setRepeatHint(reusedFrom
      ? reusedFrom.origin === 'ai-verified'
        ? `已复用 ${reusedFrom.date} 记录的营养值（参考来自 AI，克数已核对），可直接保存或按本次份量调整。`
        : ""
      : repeatNutritionHints[reuse.reason ?? 'empty']);
  };
  const updateNutritionField = (key: keyof MealNutritionFields, value: string) => {
    const current = formRef.current;
    if (lifecycle.isIdle() && current.analysisDraft.reusedFrom && current[key].trim() !== value.trim()) {
      update({ [key]: value, analysisDraft: { ...current.analysisDraft, reusedFrom: undefined } });
      setRepeatHint("");
    } else update({ [key]: value });
  };
  const estimatedRows = (analysis: ReturnType<typeof buildMealReviewAnalysis>, rows: MealReviewRow[],
    preserveExistingEstimates = formRef.current.analysisDraft.preserveEstimatedQuantities,
    mealType: MealRecord["mealType"] = formRef.current.mealType) => {
    const gramRows = rows.map((row): MealReviewRow => {
      if (row.quantityUnit === "g") return row;
      const measure = resolveStoredHouseholdMeasure(row.component);
      const grams = measure ? Number((Number(row.quantity) * measure.grams).toFixed(2)) : 0;
      return grams > 0 && grams <= 100_000
        ? { ...row, quantity: String(grams), quantityUnit: "g" }
        : { ...row, quantity: "", quantityUnit: "g", quantityOrigin: undefined, quantityEdited: true };
    });
    return applyEstimatedMealQuantities(profile, mealType, analysis, gramRows, { preserveExistingEstimates });
  };
  const changeReviewRow: React.ComponentProps<typeof MealReviewPage>["onChange"] = (id, patch) => {
    if (!reviewResult || photoBusy || !lifecycle.isIdle()) return;
    setReviewError("");
    const rows = currentRows();
    const nextRows = rows.map((row) => row.id === id ? updateMealReviewRow(row, patch) : row);
    if (patch.portionRole !== undefined) {
      const recalculated = applyEstimatedMealQuantities(profile, formRef.current.mealType, reviewResult.analysis, nextRows, { preserveExistingEstimates: true });
      setRows(nextRows.map((row, index) => row.id === id ? recalculated[index] : row));
    } else {
      setRows(patch.quantity !== undefined ? nextRows : estimatedRows(reviewResult.analysis, nextRows));
    }
  };
  const confirmAllReviewQuantities = () => {
    if (photoBusy || !lifecycle.isIdle()) return;
    setReviewError("");
    setRows(currentRows().map((row) => row.quantityOrigin === "estimated" && row.quantity.trim()
      ? updateMealReviewRow(row, { quantity: row.quantity })
      : row));
  };
  const confirmReviewedAnalysis = (analysis: ReturnType<typeof buildMealReviewAnalysis>, note: string, rows = currentRows(), keepReviewOpen = false) => {
    if (!formRef.current.analysisDraft.preserveEstimatedQuantities) {
      analysis = withPortionAssumption(analysis, profile, formRef.current.mealType);
    } else {
      const newlyEstimated = rows.flatMap((row, index) => {
        if (row.quantityOrigin !== 'estimated' || !row.quantity.trim()) return [];
        const previous = row.component.userQuantity;
        const oldMethod = row.component.cookingMethod ?? row.component.preparation ?? '';
        const changedIdentity = row.label.trim() !== row.component.label.trim()
          || row.cookingMethod.trim() !== oldMethod.trim();
        return !previous || changedIdentity || previous.unit !== 'g' || Number(row.quantity) !== previous.amount ? [index] : [];
      });
      if (newlyEstimated.length) analysis = withPortionAssumption(analysis, profile, formRef.current.mealType,
        { append: true, componentIndices: newlyEstimated });
    }
    const result: PhotoAnalysisResult = {
      model: LOCAL_REVIEW_MODEL, createdAt: new Date().toISOString(), analysis,
    };
    // Confirmation is the user's explicit instruction to apply the edited dishes,
    // including to older records whose previous title had no ownership marker.
    const next = { ...formRef.current, foodName: analysis.foodName, foodNameSource: 'analysis' as const,
      note, ...nutritionFieldsFromAnalysis(analysis), analysisDraft: {
        ...formRef.current.analysisDraft, confirmed: result, preserveEstimatedQuantities: true, reusedFrom: undefined,
        history: [...formRef.current.analysisDraft.history, photoAnalysisSnapshot(result)],
        review: { result, rows: createMealReviewRows(analysis), note, mainNote: note,
          status: mealReviewConfirmationMessage(analysis), pending: false },
      } };
    formRef.current = next;
    setForm(next);
    setRepeatHint("");
    setReviewError("");
    setPhotoStatus(mealReviewConfirmationMessage(analysis));
    if (!keepReviewOpen) setReviewOpen(false);
    return next;
  };
  const requestPhotoAnalysis = async (
    reviewedInput?: ReturnType<typeof buildMealReviewAnalysis>,
    confirmAfterReview = false,
    saveAfterConfirmation = false,
  ) => {
    if (!draft.loaded || draft.readFailed || !lifecycle.isIdle() || photoController.current) return;
    const snapshot = formRef.current;
    const photoUris = mealBeforePhotoUris(snapshot);
    if (!photoUris.length && !snapshot.afterImageUri && !initial) {
      if (reviewedInput) setReviewError("请填写修改后菜品的每 100 g 营养，或添加餐前照片后让 AI 更新营养参考。");
      return;
    }
    if (aiSettingsIssue) {
      if (reviewedInput) setReviewError(aiSettingsIssue);
      else setPhotoStatus(`${aiSettingsIssue}照片已保存。`);
      return;
    }
    if (!isAiConfigured()) {
      if (reviewedInput) setReviewError("请先连接 AI 服务以更新菜品营养，或自行填写每 100 g 四项营养后确认。");
      else setPhotoStatus("请先在“设置 → AI 服务设置”中连接 AI；照片已保存。");
      return;
    }
    const previousAnalysis = reviewedInput ?? snapshot.analysisDraft.confirmed?.analysis ?? latestAnalysis?.analysis;
    const previousRows = reviewedInput ? currentRows() : undefined;
    const preserveSavedQuantities = Boolean(previousAnalysis?.components?.length);
    const confirmedNote = reviewedInput ? (snapshot.analysisDraft.review?.note ?? snapshot.note).trim() : snapshot.note.trim();
    const generation = ++photoGeneration.current;
    const settingsVersion = getAiSettingsVersion();
    const controller = new AbortController();
    photoController.current = controller;
    setPhotoStartedAt(Date.now());
    setPhotoBusy(true);
    setReviewError("");
    if (reviewedInput) setReviewStatus(confirmAfterReview ? "正在更新修改后菜品的营养，完成后填入…" : "正在按修改内容复核菜品与营养…");
    else setPhotoStatus("正在让 AI 识别餐前照片…");
    const meal: MealRecord = {
      id: `draft-${session.id}`, type: "meal", createdAt: new Date().toISOString(),
      occurredAt: new Date().toISOString(), mealType: snapshot.mealType,
      foodName: reviewedInput?.foodName ?? snapshot.foodName.trim(), portion: snapshot.portion.trim(), note: reviewedInput ? reviewNote.trim() : snapshot.note.trim(),
      imageUri: photoUris[0], beforeImageUris: photoUris, afterImageUri: snapshot.afterImageUri, remaining: snapshot.remaining.trim() || undefined,
      source: "photo", estimateStatus: "unknown",
      ...(previousAnalysis ? { revision: 1, analyses: [{
        id: `review-${generation}`, sourceVersion: 1, createdAt: new Date().toISOString(), model: LOCAL_REVIEW_MODEL,
        analysis: reviewedInput ? { ...reviewedInput, components: reviewedInput.components?.map((component) => ({ ...component, nutritionReferenceStale: true })) } : previousAnalysis,
      }] } : {}),
    };
    try {
      const result = await onAnalyzePhoto(meal, controller.signal);
      if (!lifecycle.isIdle() || controller.signal.aborted || generation !== photoGeneration.current) return;
      if (settingsVersion !== getAiSettingsVersion()) throw new Error("AI 设置已变更，请重新发起识别。");
      appendPhotoSnapshot(result);
      const next = previousAnalysis ? { ...result, analysis: mergeReviewedQuantities(result.analysis, previousAnalysis) } : result;
      if (confirmAfterReview && reviewedInput) {
        next.analysis = keepUserNutrition(next.analysis, reviewedInput);
      }
      let freshRows = createMealReviewRows(next.analysis, previousRows);
      if (confirmAfterReview && previousRows) {
        freshRows = keepEditedGrams(freshRows, previousRows);
      }
      setPreserveQuantities(preserveSavedQuantities);
      const rows = estimatedRows(next.analysis, freshRows);
      setReviewResult(next);
      setRows(rows);
      if (!reviewedInput) {
        setReviewNote(snapshot.note);
        updateReviewDraft({ mainNote: snapshot.note });
      }
      if (confirmAfterReview && reviewedInput) {
        const analysis = buildMealReviewAnalysis(next.analysis, rows);
        const outcome = reviewRefreshOutcome(reviewedInput, next.analysis, analysis);
        if (outcome.kind === 'confirm') {
          const confirmed = confirmReviewedAnalysis(analysis, confirmedNote, rows, saveAfterConfirmation);
          if (saveAfterConfirmation) await submit(confirmed);
          return;
        }
        setReviewStatus(outcome.status);
        if (outcome.error) setReviewError(outcome.error);
      } else setReviewStatus(reviewedInput ? "AI 复核完成，请核对。" : "照片识别完成，请核对。");
      setPhotoStatus("识别结果待确认。");
      setReviewOpen(true);
    } catch (e) {
      if (lifecycle.isIdle() && !controller.signal.aborted && generation === photoGeneration.current) {
        if (reviewedInput) {
          setReviewStatus("AI 复核未完成，修改内容已保留。");
          setReviewError(errorText(e));
        } else setPhotoStatus(`照片识别失败：${errorText(e)}；照片和输入已保留。`);
      }
    } finally {
      if (photoController.current === controller) {
        photoController.current = undefined;
        if (lifecycle.isActive()) {
          setPhotoBusy(false);
          setPhotoStartedAt(null);
        }
      }
    }
  };
  const reviewWithAi = () => {
    if (!reviewResult || !lifecycle.isIdle() || photoController.current) return;
    try {
      const analysis = buildMealReviewAnalysis(reviewResult.analysis, currentRows());
      appendPhotoSnapshot({ model: LOCAL_REVIEW_MODEL, createdAt: new Date().toISOString(), analysis });
      void requestPhotoAnalysis(analysis);
    } catch (e) { setReviewError(errorText(e)); }
  };
  const acceptReview = (saveAfterConfirmation = false) => {
    const currentReview = formRef.current.analysisDraft.review;
    if (!currentReview || !lifecycle.isIdle() || photoController.current) return;
    try {
      const rows = estimatedRows(currentReview.result.analysis, currentReview.rows, true);
      const analysis = buildMealReviewAnalysis(currentReview.result.analysis, rows);
      if (analysis.components?.some((component) => component.nutritionReferenceStale && component.userNutritionPer100g == null)) {
        appendPhotoSnapshot({ model: LOCAL_REVIEW_MODEL, createdAt: new Date().toISOString(), analysis });
        void requestPhotoAnalysis(analysis, true, saveAfterConfirmation);
        return;
      }
      const confirmed = confirmReviewedAnalysis(analysis, currentReview.note.trim(), rows, saveAfterConfirmation);
      // Pass the exact confirmed snapshot to save; React need not render first.
      if (saveAfterConfirmation) void submit(confirmed);
    } catch (e) { setReviewError(errorText(e)); }
  };
  const editConfirmed = () => {
    const result = formRef.current.analysisDraft.confirmed ?? latestAnalysis;
    if (!result) return;
    setPreserveQuantities(true);
    setReviewResult(result);
    setRows(estimatedRows(result.analysis, createMealReviewRows(result.analysis)));
    setReviewNote(formRef.current.note);
    updateReviewDraft({ mainNote: formRef.current.note });
    setReviewError("");
    setReviewStatus("核对后确认填入，也可修改后让 AI 复核。");
    setReviewOpen(true);
  };
  const openReview = () => {
    if (reviewResult) {
      setRows(estimatedRows(reviewResult.analysis, currentRows(), true));
      if (formRef.current.note !== formRef.current.analysisDraft.review?.mainNote) setReviewNote(formRef.current.note);
      updateReviewDraft({ mainNote: formRef.current.note });
      setReviewError("");
      setReviewOpen(true);
    } else editConfirmed();
  };
  useEffect(() => {
    if (!completeOnOpen || completedOnOpen.current || !draft.loaded || draft.readFailed || !lifecycle.isIdle()) return;
    completedOnOpen.current = true;
    const current = formRef.current.analysisDraft;
    if (current.review?.pending || current.confirmed?.analysis.components?.length || latestAnalysis?.analysis.components?.length) {
      openReview();
    }
    // Without dish references, the main form leads with editable nutrition.
    // Do not create a review, change draft values, or request AI just by opening.
  }, [completeOnOpen, draft.loaded, draft.readFailed]);
  const saveCorrection: SaveNutritionCorrection = async (mealId, revision, baseAnalysisId, analysis) => {
    await onSaveCorrection(mealId, revision, baseAnalysisId, analysis);
    if (!lifecycle.isActive()) return;
    cancelPhotoRequest();
    resetPhotoResult();
    setPreserveQuantities(true);
    setPhotoStatus("");
    // Refresh only after the user explicitly saves a local correction.
    // Background AI versions must never overwrite the open form's inputs.
    setForm((current) => {
      const next = { ...current, ...nutritionFieldsFromAnalysis(analysis) };
      formRef.current = next;
      return next;
    });
    setError("");
  };
  const analyzeSavedMeal = () => {
    if (initial && lifecycle.isIdle()) confirmPhotoAnalysis();
  };
  const confirmPhotoAnalysis = () => {
    if (!draft.loaded || draft.readFailed || !lifecycle.isIdle() || photoController.current
      || (!initial && !mealBeforePhotoUris(formRef.current).length)) return;
    if (aiSettingsIssue || !isAiConfigured()) {
      void requestPhotoAnalysis();
      return;
    }
    const generation = photoGeneration.current;
    const settingsVersion = getAiSettingsVersion();
    const message = "本次照片和必要餐食信息将发送到你选择的 AI 服务，用于识别菜品、估算每 100 g 营养，以及在修改菜品后更新营养参考。已有食用量仅按相同菜品和做法保留，确认保存后才更新本餐。服务可能收费，数据按供应商政策处理。";
    const onConfirm = () => {
      if (generation === photoGeneration.current && settingsVersion === getAiSettingsVersion())
        void requestPhotoAnalysis();
    };
    if (requestAiConsent) requestAiConsent(
      mealBeforePhotoUris(formRef.current).length ? "分析餐前照片？" : "分析这餐？", message, onConfirm,
    );
    else confirmAction(
      mealBeforePhotoUris(formRef.current).length ? "分析餐前照片？" : "分析这餐？", message, "同意并分析", onConfirm,
    );
  };
  useEffect(() => {
    if (completeOnOpen || !analyzeOnOpen || !draft.loaded || draft.readFailed || startedOnOpen.current) return;
    startedOnOpen.current = true;
    void requestPhotoAnalysis();
  }, [analyzeOnOpen, completeOnOpen, draft.loaded, draft.readFailed]);
  const pick = async (camera: boolean) => {
    if (!draft.loaded) return;
    const available = MAX_MEAL_PHOTOS - mealBeforePhotoUris(formRef.current).length - (formRef.current.afterImageUri ? 1 : 0);
    if (available <= 0) {
      setError(`每餐最多保存 ${MAX_MEAL_PHOTOS} 张照片。`);
      return;
    }
    if (!lifecycle.beginMedia()) return;
    setError("");
    if (photoController.current) {
      cancelPhotoRequest();
      setPhotoStatus("照片分析已取消，已有照片和输入已保留。");
    }
    try {
      const permission = camera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!lifecycle.isActive()) return;
      if (!permission.granted)
        throw new Error(
          camera
            ? "没有相机权限，也可以从相册选择或手动记录。"
            : "没有照片权限，也可以跳过照片。",
        );
      const result = camera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 1,
            allowsEditing: false,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 1,
            allowsEditing: false,
            allowsMultipleSelection: available > 1,
            selectionLimit: available,
          });
      if (!lifecycle.isActive()) return;
      if (!result.canceled && result.assets[0]) {
        if (result.assets.length > available)
          throw new Error(`本餐还可添加 ${available} 张照片，请重新选择。`);
        const added: string[] = [];
        for (const asset of result.assets) {
          added.push(await persistMedia(asset.uri, "image"));
          if (!lifecycle.isActive()) return;
        }
        if (!lifecycle.isActive()) return;
        cancelPhotoRequest();
        resetPhotoResult();
        setPhotoStatus("");
        setForm((current) => {
          const photoUris = [...new Set([...mealBeforePhotoUris(current), ...added])];
          const next = { ...current, imageUri: photoUris[0], beforeImageUris: photoUris };
          formRef.current = next;
          return next;
        });
        await draft.persist();
      }
    } catch (e) {
      if (lifecycle.isActive()) setError(errorText(e));
    } finally {
      lifecycle.endOperation();
    }
  };
  const openAiSettings = async () => {
    if (!onOpenAiSettings || !draft.loaded || draft.readFailed || !lifecycle.isIdle()
      || photoController.current || !lifecycle.beginMedia()) return;
    setError("");
    try {
      const persisted = await draft.persist();
      if (persisted && lifecycle.isActive()) onOpenAiSettings({ draftKey, editId: initial?.id });
    } catch (e) {
      if (lifecycle.isActive()) setError(errorText(e));
    } finally {
      lifecycle.endOperation();
    }
  };
  const saveAndAnalyze = () => {
    if (!onSaveAndAnalyze || !isAiConfigured() || aiSettingsIssue || quickSubmitting
      || !draft.loaded || draft.readFailed || !lifecycle.isIdle() || photoController.current) return;
    const generation = photoGeneration.current;
    const settingsVersion = getAiSettingsVersion();
    const snapshot = formRef.current;
    let prepared: ReturnType<typeof prepareMealAnalysisForSave>;
    try {
      prepared = prepareMealAnalysisForSave(snapshot.analysisDraft, snapshot, initial);
    } catch (e) {
      setError(errorText(e));
      return;
    }
    const { estimate, result } = prepared;
    const hasFilledNutrition = Boolean(estimate || result?.analysis.calories || result?.analysis.protein || result?.analysis.carbs || result?.analysis.fat);
    const guidance = hasFilledNutrition ? "已填写的营养数据会保留，AI 识别结果将保存为参考。"
      : "不适用时会保留待识别状态，之后可自行核对或补录。";
    const message = `照片和必要餐食信息将发送到你选择的 AI 服务，用于识别菜品并按常规份量预填食用量与营养（识别后请核对实际克数）。${guidance}服务可能收费，数据按供应商政策处理。`;
    const confirmed = () => {
      if (generation !== photoGeneration.current || settingsVersion !== getAiSettingsVersion() || formRef.current !== snapshot) return;
      void (async () => {
        if (!lifecycle.beginSave()) return;
        setQuickSubmitting(true);
        setError("");
        try {
          const photoUris = mealBeforePhotoUris(snapshot);
          if (!photoUris.length) throw new Error("请先添加餐前照片。");
          const occurredAt = parseDateTime(snapshot.occurredAt);
          await draft.persist();
          if (!lifecycle.isActive()) return;
          await onSaveAndAnalyze({
            occurredAt,
            mealType: snapshot.mealType,
            foodName: snapshot.foodName.trim() || buildBackgroundMealPlaceholderName(snapshot.mealType),
            foodNameSource: snapshot.foodName.trim() ? (snapshot.foodNameSource === 'analysis' ? 'analysis' : 'user') : 'analysis',
            portion: snapshot.portion.trim(),
            note: snapshot.note.trim(),
            imageUri: photoUris[0],
            beforeImageUris: photoUris,
            afterImageUri: snapshot.afterImageUri,
            remaining: snapshot.remaining.trim() || undefined,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            source: "photo",
            estimate,
            estimateStatus: estimate ? "estimated" : "unknown",
          }, result);
          if (!lifecycle.isActive()) return;
          await draft.finish().catch((e) => {
            if (lifecycle.isActive()) notify("记录已保存", `草稿清理失败：${errorText(e)}`);
          });
          if (lifecycle.isActive()) onClose();
        } catch (e) {
          if (lifecycle.isActive()) setError(errorText(e));
        } finally {
          if (lifecycle.isActive()) setQuickSubmitting(false);
          lifecycle.endOperation();
        }
      })();
    };
    if (requestAiConsent) requestAiConsent("保存并后台识别？", message, confirmed);
    else confirmAction("保存并后台识别？", message, "同意并保存", confirmed);
  };
  const submit = async (confirmedSnapshot?: MealState) => {
    if (!draft.loaded || draft.readFailed || (!confirmedSnapshot && photoController.current) || !lifecycle.beginSave()) return;
    cancelPhotoRequest();
    setError("");
    if (confirmedSnapshot) setReviewError("");
    try {
      const snapshot = confirmedSnapshot ?? formRef.current;
      const photoUris = mealBeforePhotoUris(snapshot);
      if (!snapshot.foodName.trim() && !photoUris.length)
        throw new Error("请填写食物名称；没有照片也可以手动记录。");
      const occurredAt = parseDateTime(snapshot.occurredAt);
      // A saved current analysis is copied into the new input revision; old
      // analysis IDs must never be reused by the new snapshot.
      const { result: finalAnalysis, estimate } = prepareMealAnalysisForSave(snapshot.analysisDraft, snapshot, initial);
      await draft.persist();
      if (!lifecycle.isActive()) return;
      await onSave({
        occurredAt,
        mealType: snapshot.mealType,
        foodName: snapshot.foodName.trim() || "未命名餐食",
        foodNameSource: snapshot.foodNameSource === 'analysis' ? 'analysis' : 'user',
        portion: snapshot.portion.trim(),
        note: snapshot.note.trim(),
        imageUri: photoUris[0],
        beforeImageUris: photoUris,
        afterImageUri: snapshot.afterImageUri,
        remaining: snapshot.remaining.trim() || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        source: photoUris.length ? "photo" : "manual",
        estimate,
        estimateStatus: estimate ? "estimated" : "unknown",
      }, finalAnalysis);
      if (!lifecycle.isActive()) return;
      await draft
        .finish()
        .catch((e) => {
          if (lifecycle.isActive())
            notify("记录已保存", `草稿清理失败：${errorText(e)}`);
        });
      if (lifecycle.isActive()) onClose();
    } catch (e) {
      if (lifecycle.isActive()) {
        if (confirmedSnapshot) setReviewError(errorText(e));
        else setError(errorText(e));
      }
    } finally {
      lifecycle.endOperation();
    }
  };
  let reviewPreview = null;
  let reviewPreviewHint = "";
  if (reviewResult) {
    try { reviewPreview = buildMealReviewAnalysis(reviewResult.analysis, reviewRows); }
    catch (e) { reviewPreviewHint = `暂无法计算预览：${errorText(e)}`; }
  }
  const portionReference = estimateMealPortion(profile, form.mealType, reviewPreview);
  const reviewPreviewFields = reviewPreview ? nutritionFieldsFromAnalysis(reviewPreview) : null;
  const confirmedAnalysis = photoAnalysis?.analysis ?? latestAnalysis?.analysis;
  const completionNeedsNutrition = completeOnOpen && !confirmedAnalysis?.components?.length && !analysisDraft.review?.pending;
  const showNutritionSummary = Boolean(confirmedAnalysis?.components?.length) && !nutritionEditing;
  let nutritionRanges: MealNutritionRanges | null = null;
  let nutritionIncomplete = false;
  try { nutritionRanges = parseMealNutritionFields(form); }
  catch { nutritionIncomplete = true; }
  const recordDateText = form.occurredAt.slice(0, 10);
  const isTodayRecord = recordDateText === today();
  const visiblePhotoStatus = photoStatus || (analysisDraft.review?.pending ? "识别结果待确认。"
    : photoAnalysis ? mealReviewConfirmationMessage(photoAnalysis.analysis) : "");
  const autoEstimated = latestAnalysis?.model === LOCAL_REVIEW_MODEL
    && latestAnalysis.analysis.components?.some((component) => component.userQuantity?.origin === 'estimated');
  const hasPhotoRecognition = Boolean(reviewResult || photoAnalysis || latestAnalysis);
  const showQuickAiPanel = beforePhotos.length > 0 && !photoAnalysis && !analysisDraft.review?.pending
    && !photoBusy && (!initial || !latestAnalysis);
  const quickAiReady = Boolean(onSaveAndAnalyze && isAiConfigured() && !aiSettingsIssue);
  const canOpenAiSettings = draft.loaded && !draft.readFailed && lifecycle.isIdle() && !photoController.current;
  const repeatMeals = !initial && recentMeals ? repeatableMeals(recentMeals, form.mealType) : [];
  const noteField = <Field
    label="备注（可选）"
    value={form.note}
    onChangeText={(value) => update({ note: value })}
    placeholder={showQuickAiPanel ? "补充菜名、烹调方式或少油去皮等信息（选填）" : "补充你知道的信息"}
    multiline
  />;
  const quickAiPanel = showQuickAiPanel ? <View testID="meal-quick-ai-panel" style={st.section}>
    <Card style={st.warmCard}>
      <Text style={st.pendingTitle}>拍完就走 · 一句话描述（选填）</Text>
      <Text style={st.quickAiHint}>{quickAiReady ? "补充烹调方式或少油去皮等信息后，点下方按钮保存并后台识别菜品；默认先按常规份量预填，识别后请核对实际克数。" : "配置 AI 后支持拍照自动后台估算，目前可直接点击右上角保存。"}</Text>
      {noteField}
      <View style={st.quickAiActions}>
        {!quickAiReady && !aiSettingsIssue && onOpenAiSettings && <Pressable testID="meal-open-ai-settings"
          accessibilityRole="button" disabled={!canOpenAiSettings} accessibilityState={{ disabled: !canOpenAiSettings }}
          onPress={() => { void openAiSettings(); }}
          style={({ pressed }) => [st.quickAiSecondary, pressed && base.pressed, !canOpenAiSettings && base.dim]}>
          <Text style={st.quickAiSecondaryText}>去配置 AI</Text>
        </Pressable>}
        <Pressable testID="meal-save-and-analyze" accessibilityRole="button" accessibilityLabel="保存并后台识别"
          disabled={!quickAiReady || quickSubmitting || !draft.loaded || draft.readFailed || !lifecycle.isIdle()}
          accessibilityState={{ disabled: !quickAiReady || quickSubmitting || !draft.loaded || draft.readFailed || !lifecycle.isIdle() }}
          onPress={saveAndAnalyze} style={({ pressed }) => [st.quickAiPrimary, pressed && base.pressed,
            (!quickAiReady || quickSubmitting || !lifecycle.isIdle()) && base.dim]}>
          <Ionicons name="sparkles-outline" size={17} color={color.onMeal} />
          <Text style={st.quickAiPrimaryText}>{quickSubmitting ? "正在保存…" : "保存并后台识别"}</Text>
        </Pressable>
        <Pressable testID="meal-analyze-now" accessibilityRole="button" accessibilityLabel="原地识别并核对"
          disabled={photoBusy || !lifecycle.isIdle() || !draft.loaded || draft.readFailed}
          onPress={confirmPhotoAnalysis} style={({ pressed }) => [st.quickAiSecondary, pressed && base.pressed]}>
          <Text style={st.quickAiSecondaryText}>原地识别并核对</Text>
        </Pressable>
      </View>
    </Card>
  </View> : null;
  const nutritionSection = (
    <Card style={st.section}>
      <View testID="meal-nutrition-header" style={st.nutritionHeader}>
        <Text style={st.nutritionTitle}>营养值（可选）</Text>
        <View style={st.nutritionActions}>
          {Boolean(confirmedAnalysis?.components?.length) && <Pressable
            testID="meal-edit-portions" accessibilityRole="button" accessibilityLabel="修改本餐食用量"
            disabled={photoBusy || !lifecycle.isIdle()}
            accessibilityState={{ disabled: photoBusy || !lifecycle.isIdle() }}
            onPress={openReview}
            style={({ pressed }) => [st.nutritionAction, pressed && base.pressed, (photoBusy || !lifecycle.isIdle()) && base.dim]}
          >
            <Ionicons name="create-outline" size={16} color={color.mealText} />
            <Text style={st.nutritionActionText}>修改本餐食用量</Text>
          </Pressable>}
          {Boolean(confirmedAnalysis?.components?.length) && <Pressable
            testID="meal-edit-nutrients" accessibilityRole="button"
            accessibilityLabel={nutritionEditing ? '完成修改营养值' : '修改营养值'}
            onPress={() => setNutritionEditing((value) => !value)}
            style={({ pressed }) => [st.nutritionAction, pressed && base.pressed]}
          >
            <Ionicons name={nutritionEditing ? "checkmark-outline" : "create-outline"} size={16} color={color.mealText} />
            <Text style={st.nutritionActionText}>{nutritionEditing ? "完成" : "修改营养值"}</Text>
          </Pressable>}
        </View>
      </View>
      {showNutritionSummary
        ? renderNutritionSummary(st, nutritionRanges, nutritionIncomplete, Boolean(autoEstimated))
        : renderNutritionFields(st, form, updateNutritionField)}
    </Card>
  );
  if (reviewOpen && reviewResult) return <MealReviewPage
    rows={reviewRows} note={reviewNote} status={reviewStatus} error={reviewError} busy={photoBusy || lifecycle.saving || lifecycle.closing}
    saving={lifecycle.saving} startedAt={photoStartedAt} preview={reviewPreview} previewHint={reviewPreviewHint}
    portionReference={portionReference} preservePortions={analysisDraft.preserveEstimatedQuantities}
    onChange={changeReviewRow} onConfirmAllQuantities={confirmAllReviewQuantities}
    onNote={setReviewNote} onAdd={() => {
      setRows(estimatedRows(reviewResult.analysis, [...currentRows(), createEmptyMealReviewRow()]));
    }}
    onRemove={(id) => {
      setRows(estimatedRows(reviewResult.analysis, currentRows().filter((row) => row.id !== id)));
    }}
    onBack={returnToMeal} onReview={reviewWithAi} onConfirm={() => acceptReview()}
    onConfirmAndSave={() => acceptReview(true)}
    onCancel={() => { cancelPhotoRequest(); setReviewStatus("复核已取消，修改内容已保留。"); }}
    onClearError={() => setReviewError("")}
  />;
  return (
    <Sheet
      title={initial ? "编辑饮食" : "记录饮食"}
      tone="meal"
      onClose={lifecycle.requestClose}
      onSave={() => {
        void submit();
      }}
      saving={lifecycle.saving}
      closing={lifecycle.closing}
      disabled={photoBusy || lifecycle.busy || !draft.loaded || draft.readFailed}
    >
      <>
        <DraftStatus saved={draft.saved} error={draft.draftError} />
        {draft.readFailed && <SmallButton icon="refresh-outline" label="重试读取餐食草稿" onPress={draft.retryLoad} />}
        {Boolean(error) && (
          <Banner text={error} danger onClose={() => setError("")} />
        )}
        {completionNeedsNutrition && <View testID="meal-completion-nutrition">
          <SectionHeader title="补录本餐营养" tone="meal" />
          <Text style={st.nutritionHelp}>暂无可核对的菜品，直接填写已知的营养值即可保存；未知项可留空。</Text>
          {nutritionSection}
        </View>}
        {analysisDraft.review?.pending && reviewResult && !photoBusy && <Card testID="meal-pending-analysis" style={[st.section, st.warmCard]}>
          <View style={st.pendingHeader}>
            <Ionicons name="sparkles-outline" size={18} color={color.mealText} />
            <Text style={st.pendingTitle}>AI 结果待确认</Text>
          </View>
          <Text testID="meal-pending-names" style={st.pendingNames}>{reviewRows.map((row) => row.label.trim() || "待确认菜品").join("、") || reviewResult.analysis.foodName || "待确认菜品"}</Text>
          <Text style={st.nutritionHelp}>以下为当前食用量的预览，确认填入后才应用到本餐。</Text>
          <View testID="meal-pending-nutrition" style={st.pendingNutrition}>
            {nutritionRows.map(([key, label, unit]) => <View key={key} style={st.pendingNutrient}>
              <Text style={st.pendingNutrientLabel}>{label}</Text>
              <Text style={st.pendingNutrientValue}>{reviewPreviewFields?.[key] ? `${reviewPreviewFields[key]} ${unit}` : "—"}</Text>
            </View>)}
          </View>
          {reviewPreviewHint || !reviewPreview?.calories ? <Text style={st.pendingHint}>{reviewPreviewHint || "食用量或营养参考未补全，请去核对明细；未知项不计入。"}</Text> : null}
          {reviewPreview?.coverage?.missingQuantityLabels?.length ? <Text style={st.pendingHint}>未计入菜品：{reviewPreview.coverage.missingQuantityLabels.join("、")}</Text> : null}
          {reviewPreview?.coverage?.unknownNutritionLabels?.length ? <Text style={st.pendingHint}>营养值未知：{reviewPreview.coverage.unknownNutritionLabels.join("、")}</Text> : null}
          <View style={st.pendingActions}>
            <Pressable accessibilityRole="button" accessibilityLabel="直接填入本餐" disabled={!lifecycle.isIdle()}
              onPress={() => { openReview(); acceptReview(); }}
              style={({ pressed }) => [st.pendingPrimary, pressed && base.pressed]}>
              <Text style={st.pendingPrimaryText}>直接填入本餐</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="去核对明细" disabled={!lifecycle.isIdle()} onPress={openReview}
              style={({ pressed }) => [st.pendingSecondary, pressed && base.pressed]}>
              <Text style={st.pendingSecondaryText}>去核对明细</Text>
              <Ionicons name="arrow-forward" size={16} color={color.mealText} />
            </Pressable>
          </View>
        </Card>}
        {beforePhotos.length ? (
          renderBeforePhotos(st, color.ink, beforePhotos, (uri) => {
            const remaining = mealBeforePhotoUris(formRef.current).filter((photo) => photo !== uri);
            update({ imageUri: remaining[0], beforeImageUris: remaining });
          })
        ) : (
          <Card style={st.capture}>
            <View style={st.captureIcon}>
              <Ionicons name="camera-outline" size={28} color={color.mealText} />
            </View>
            <Text accessibilityRole="header" style={st.captureTitle}>先拍下这一餐</Text>
            <Text style={st.captureText}>照片只保存在本机，分析前会单独询问。没有照片也能直接填写。</Text>
            <View style={st.captureRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="拍照"
                disabled={!draft.loaded || !lifecycle.isIdle()}
                style={({ pressed }) => [st.captureMain, pressed && base.pressed]}
                onPress={() => {
                  void pick(true);
                }}
              >
                <Ionicons name="camera" size={18} color={color.onPrimary} />
                <Text style={st.captureMainText}>拍照</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="选择照片"
                disabled={!draft.loaded || !lifecycle.isIdle()}
                style={({ pressed }) => [st.captureAlt, pressed && base.pressed]}
                onPress={() => {
                  void pick(false);
                }}
              >
                <Ionicons name="images-outline" size={18} color={color.mealText} />
                <Text style={st.captureAltText}>选择照片</Text>
              </Pressable>
            </View>
          </Card>
        )}
        {quickAiPanel}
        {beforePhotos.length > 0 && (
          <View style={st.photoTools}>
            {hasPhotoRecognition && <SmallButton icon="sparkles-outline" label="重新识别照片" disabled={photoBusy || !lifecycle.isIdle()}
              onPress={confirmPhotoAnalysis} />}
            {reviewResult && <SmallButton icon="reader-outline" label="查看识别结果" disabled={photoBusy}
              onPress={openReview} />}
            <SmallButton
              icon="images-outline"
              label="添加餐前照片"
              disabled={!draft.loaded || !lifecycle.isIdle() || photoCount >= MAX_MEAL_PHOTOS}
              onPress={() => { void pick(false); }}
            />
          </View>
        )}
        {beforePhotos.length > 0 && <Text style={st.photoText}>
          {photoCount >= MAX_MEAL_PHOTOS
            ? `已达到每餐 ${MAX_MEAL_PHOTOS} 张照片上限`
            : `可从不同角度添加餐前照片，每餐最多 ${MAX_MEAL_PHOTOS} 张。`}
        </Text>}
        {Boolean(form.afterImageUri) && (
          <MediaPreview
            uri={form.afterImageUri!}
            label="餐后照片"
            onRemove={() => update({ afterImageUri: undefined })}
          />
        )}
        {(Boolean(visiblePhotoStatus) || photoBusy || photoAnalysis) && (
          <Card style={st.photoPanel}>
            {Boolean(visiblePhotoStatus) && (
              <View style={st.photoStatusRow}>
                {photoBusy && <View style={st.pulse} />}
                <Text accessibilityRole="alert" style={st.photoStatus}>{visiblePhotoStatus}</Text>
              </View>
            )}
            {photoBusy && photoStartedAt !== null && <Text style={st.photoText}><AnalysisWaitTime startedAt={photoStartedAt} timeoutMs={MEAL_ANALYSIS_STAGE_TIMEOUT_MS} limitLabel="单次请求上限" /></Text>}
            {photoBusy && <SmallButton icon="close-circle-outline" label="取消照片分析" onPress={() => {
              cancelPhotoRequest();
              setPhotoStatus("照片分析已取消，照片和输入已保留。");
            }} />}
          </Card>
        )}
        <Choice
          label="餐次"
          tone="meal"
          value={form.mealType}
          choices={(
            ["早餐", "午餐", "晚餐", "加餐"] as MealRecord["mealType"][]
          ).map((value) => [value, value])}
          onChange={(value) => {
            const current = formRef.current;
            const review = current.analysisDraft.review;
            if (value !== current.mealType && review && !current.analysisDraft.preserveEstimatedQuantities) {
              const rows = estimatedRows(review.result.analysis, review.rows, false, value);
              update({ mealType: value, analysisDraft: { ...current.analysisDraft, review: { ...review, rows } } });
            } else {
              update({ mealType: value });
            }
          }}
        />
        {repeatMeals.length > 0 && <View testID="meal-repeat-strip" style={st.repeatStrip}>
          <Text style={st.repeatLabel}>再吃一次</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={st.repeatChips}>
            {repeatMeals.map((meal) => {
              const name = meal.foodName.trim();
              return <Pressable key={meal.id} accessibilityRole="button" accessibilityLabel={`再吃一次：${name}`}
                disabled={!draft.loaded || draft.readFailed || !lifecycle.isIdle()} onPress={() => repeatMeal(meal)}
                style={({ pressed }) => [st.repeatChip, pressed && base.pressed]}>
                <Text numberOfLines={1} style={st.repeatChipText}>{name}</Text>
              </Pressable>;
            })}
          </ScrollView>
          {repeatHint ? <Text accessibilityLiveRegion="polite" style={st.repeatHint}>{repeatHint}</Text> : null}
        </View>}
        <Field
          label="食物名称"
          value={form.foodName}
          onChangeText={(value) => update({ foodName: value })}
          placeholder="例如：鸡胸肉和米饭"
        />
        <DateTimeField
          label="发生时间（YYYY-MM-DD HH:mm）"
          pickerLabel="选择发生时间"
          tone="meal"
          value={form.occurredAt}
          onChangeText={(value) => update({ occurredAt: value })}
          placeholder="2026-10-10 12:30"
        />
        {recordDateText.length === 10 && !isTodayRecord && <View testID="meal-date-scope-hint" style={st.dateHintRow}>
          <Text style={st.dateHintText}>记录日期为 {recordDateText}；保存后可在“我的 → 全部记录”查看，不计入今天（{today()}）的首页汇总。</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="把记录时间改为现在" onPress={() => update({ occurredAt: localDateTime(new Date().toISOString()) })}
            style={({ pressed }) => [st.dateHintAction, pressed && base.pressed]}>
            <Text style={st.dateHintActionText}>改为现在</Text>
          </Pressable>
        </View>}
        {!completionNeedsNutrition && nutritionSection}
        {!showQuickAiPanel && noteField}
        {initial && !photoAnalysis && <MealAnalysisList meal={initial} onSaveCorrection={saveCorrection} />}
        {!beforePhotos.length && reviewResult && <SmallButton icon="reader-outline" label="查看识别结果" disabled={photoBusy}
          onPress={openReview} />}
        {initial && latestAnalysis?.analysis.components?.length && !photoAnalysis
          ? <SmallButton icon="create-outline" label="修改识别结果" onPress={editConfirmed} /> : null}
        {initial && (
          <SmallButton
            icon="sparkles-outline"
            label={hasDishCorrections ? "重新分析已修正菜品" : "分析已保存的这餐"}
            onPress={analyzeSavedMeal}
          />
        )}
        {!initial && <Note icon="lock-closed-outline" text="无法估算时保留“未知”，不会补写数值。AI 结果与原始输入分开保存。" tone={color.inkSoft} tint={color.sunken} />}
      </>
    </Sheet>
  );
}

type MealFormStyles = ReturnType<typeof createStyles>;

function renderBeforePhotos(st: MealFormStyles, removeIconColor: string, photos: readonly string[], onRemove: (uri: string) => void) {
  return <View testID="meal-before-photos" style={st.photoGrid}>
    <Text testID="meal-before-photo-count" style={st.photoCount}>餐前照片 {photos.length}/{MAX_MEAL_PHOTOS}</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.photoThumbnails}>
      {photos.map((uri, index) => {
        const label = photos.length > 1 ? `餐前照片 ${index + 1}` : "餐前照片";
        return <View key={uri} style={st.photoThumbnail}>
          <Image source={{ uri }} style={st.photoImage} resizeMode="cover" accessibilityLabel={label} />
          <Pressable accessibilityRole="button" accessibilityLabel={`移除${label}`}
            onPress={() => onRemove(uri)} style={st.photoRemove}>
            <Ionicons name="close" size={18} color={removeIconColor} />
          </Pressable>
        </View>;
      })}
    </ScrollView>
  </View>;
}

function renderNutritionSummary(st: MealFormStyles, ranges: MealNutritionRanges | null, incomplete: boolean, autoEstimated: boolean) {
  return <>
    {autoEstimated && <Text testID="meal-auto-estimated-hint" style={st.nutritionHelp}>按身高、体重与目标常规份量预填，点「修改本餐食用量」核对实际克数。</Text>}
    <Text style={st.nutritionHelp}>按当前菜品营养参考和食用量估算；范围反映营养参考的不确定性。</Text>
    {incomplete && <Text style={st.nutritionIncomplete}>营养值格式无效，请点击“修改营养值”检查已填写的项目。</Text>}
    <View testID="meal-nutrition-summary">
      <MealNutritionEstimateTiles ranges={ranges} />
    </View>
  </>;
}

function renderNutritionFields(st: MealFormStyles, fields: MealNutritionFields, onChange: (key: keyof MealNutritionFields, value: string) => void) {
  return <>
    <Text style={st.nutritionHelp}>各项可单独填写数值或区间（如 450～550）；未填项不计入汇总。</Text>
    <View style={st.two}>
      <Field label="热量 kcal" value={fields.calories} onChangeText={(value) => onChange("calories", value)} placeholder="例如 500 或 450～550" />
      <Field label="蛋白质 g" value={fields.protein} onChangeText={(value) => onChange("protein", value)} placeholder="例如 20 或 18～22" />
    </View>
    <View style={st.two}>
      <Field label="碳水 g" value={fields.carbs} onChangeText={(value) => onChange("carbs", value)} placeholder="例如 60 或 55～65" />
      <Field label="脂肪 g" value={fields.fat} onChangeText={(value) => onChange("fat", value)} placeholder="例如 15 或 12～18" />
    </View>
  </>;
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  capture: {
    backgroundColor: color.mealTint, padding: space.xl,
    alignItems: "center", marginBottom: space.xl,
  },
  captureIcon: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: color.surface,
    alignItems: "center", justifyContent: "center", marginBottom: space.md,
  },
  captureTitle: { ...type.heading },
  captureText: { ...type.bodySoft, textAlign: "center", marginTop: space.xs, maxWidth: 300 },
  captureRow: { flexDirection: "row", gap: space.sm, marginTop: space.lg, alignSelf: "stretch" },
  captureMain: {
    flex: 1.4, minHeight: 48, borderRadius: radius.pill, backgroundColor: color.primary,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
  },
  captureMainText: { ...type.label, color: color.onPrimary },
  captureAlt: {
    flex: 1, minHeight: 48, borderRadius: radius.pill, backgroundColor: color.surface,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
  },
  captureAltText: { ...type.label, color: color.mealText },
  photoGrid: { gap: space.xs, marginBottom: space.md },
  photoCount: { ...type.small, fontWeight: "600", color: color.mealText },
  photoThumbnails: { flexDirection: "row", gap: space.sm },
  photoThumbnail: { width: 96, height: 96, borderRadius: radius.inner, borderWidth: 1, borderColor: color.lineStrong, overflow: "hidden", backgroundColor: color.sunken },
  photoImage: { width: "100%", height: "100%" },
  photoRemove: { position: "absolute", top: 0, right: 0, width: 44, height: 44, alignItems: "center", justifyContent: "center",
    borderBottomLeftRadius: radius.inner, backgroundColor: color.surface },
  photoTools: { flexDirection: "row", flexWrap: "wrap", columnGap: space.sm },
  section: { marginBottom: space.lg },
  repeatStrip: { marginBottom: space.md, gap: space.xs },
  repeatLabel: { ...type.small, fontWeight: "700", color: color.mealText },
  repeatChips: { gap: space.xs },
  repeatChip: { minHeight: 40, maxWidth: 180, paddingHorizontal: space.md, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, backgroundColor: color.mealTint },
  repeatChipText: { ...type.label, color: color.mealText },
  repeatHint: { ...type.small },
  warmCard: { backgroundColor: color.mealTint },
  quickAiHint: { ...type.bodySoft, marginTop: space.xs },
  quickAiActions: { gap: space.sm, marginTop: space.md },
  quickAiPrimary: { minHeight: 48, borderRadius: radius.pill, backgroundColor: color.meal, flexDirection: "row",
    alignItems: "center", justifyContent: "center", gap: space.xs },
  quickAiPrimaryText: { ...type.label, color: color.onMeal },
  quickAiSecondary: { minHeight: 44, borderRadius: radius.pill, backgroundColor: color.surface,
    alignItems: "center", justifyContent: "center" },
  quickAiSecondaryText: { ...type.label, color: color.mealText },
  pendingHeader: { flexDirection: "row", alignItems: "center", gap: space.sm },
  pendingTitle: { ...type.heading, color: color.mealText },
  pendingNames: { ...type.heading, marginTop: space.sm, marginBottom: space.xs },
  pendingNutrition: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  pendingNutrient: { flexGrow: 1, flexBasis: "44%", minWidth: 0, paddingVertical: space.sm },
  pendingNutrientLabel: { ...type.small },
  pendingNutrientValue: { ...type.label, ...type.numeric, marginTop: 2 },
  pendingHint: { ...type.small, color: color.mealText, marginTop: space.sm },
  pendingActions: { flexDirection: "row", gap: space.sm, marginTop: space.lg },
  pendingPrimary: { flex: 1, minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.pill, backgroundColor: color.meal, alignItems: "center", justifyContent: "center" },
  pendingPrimaryText: { ...type.label, color: color.onMeal },
  pendingSecondary: { flex: 1, minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.pill, backgroundColor: color.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs },
  pendingSecondaryText: { ...type.label, color: color.mealText },
  photoPanel: {
    marginBottom: space.xl,
  },
  photoStatusRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginBottom: space.sm },
  pulse: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.meal },
  photoStatus: { ...type.label, flex: 1 },
  photoText: { ...type.bodySoft, marginBottom: 4 },
  two: { flexDirection: "row", gap: space.md },
  nutritionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, marginBottom: space.xs },
  nutritionActions: { flexDirection: "row", alignItems: "center", gap: space.xs, flexShrink: 0 },
  nutritionTitle: { ...type.heading, flexShrink: 1 },
  nutritionAction: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 44, flexShrink: 0 },
  nutritionActionText: { ...type.small, color: color.mealText, fontWeight: "700" },
  nutritionHelp: { ...type.small, marginBottom: space.lg },
  nutritionIncomplete: { ...type.small, color: color.danger, marginBottom: space.sm },
  dateHintRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.xs, marginBottom: space.sm },
  dateHintText: { ...type.small, color: color.mealText, flex: 1 },
  dateHintAction: { minHeight: 36, justifyContent: "center", paddingHorizontal: space.sm },
  dateHintActionText: { ...type.small, color: color.mealText, fontWeight: "700" },
});
