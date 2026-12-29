import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { sessionProgressionSummary, trainingExercises, type ExerciseAdviceResult } from '../domain';
import type { MealRecord, NutrientRange, SleepRecord, TrainingRecord } from '../types';
import type { BackgroundMealJob, Kind } from './app-types';
import { nutritionRangeLabel } from './format';
import {
  basisLabel, effectiveExercise, exerciseNameKey, exerciseSetSummary, exerciseVolume, historyMealNutrition,
  historyNumber, historyTimeLabel, mealDishNames, mealHistoryPhotoUris, sleepHistoryHours, sleepHistoryTimeline,
  trainingHistoryStats, workSets,
} from './module-history-data';
import { PressScale } from './motion';
import type { ThemeTokens } from './theme';
import { useTheme, useThemedStyles } from './theme-provider';

export const adviceStatusLabels: Record<ExerciseAdviceResult['status'], string> = {
  'increase-weight': '可尝试加重', 'increase-reps': '可尝试加次', hold: '保持负荷',
  caution: '暂停加量', baseline: '建立基线', 'needs-info': '待补信息',
};

function CardFrame({ kind, id, name, onEdit, onDelete, onAi, aiLabel = 'AI 分析', aiDanger = false, children }: {
  kind: Kind; id: string; name: string; onEdit: () => void; onDelete: () => void; onAi?: () => void; aiLabel?: string; aiDanger?: boolean; children: React.ReactNode;
}) {
  const { color, moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  return (
    <View testID={`history-${kind}-card-${id}`} style={st.card}>
      <PressScale
        testID={`history-${kind}-edit-${id}`} accessibilityRole="button"
        accessibilityLabel={`编辑${moduleTone[kind].name}记录：${name}`}
        accessibilityHint="打开完整记录，查看或修改内容。" onPress={onEdit} style={st.cardMain} scaleTo={0.992}
      >
        {children}
      </PressScale>
      <View style={st.cardFooter}>
        <View pointerEvents="none" style={st.editHint}>
          <Ionicons name="create-outline" size={13} color={color.inkFaint} />
          <Text style={st.hint}>点按卡片编辑</Text>
        </View>
        {onAi && <PressScale
          testID={`history-meal-ai-${id}`} accessibilityRole="button" accessibilityLabel={`${aiLabel}：${name}`}
          onPress={onAi} style={[st.shortcut, { backgroundColor: aiDanger ? color.dangerTint : color.mealTint }]}
        >
          <Ionicons name={aiDanger ? 'refresh-outline' : 'sparkles-outline'} size={14} color={aiDanger ? color.danger : color.mealText} />
          <Text style={[st.shortcutText, { color: aiDanger ? color.danger : color.mealText }]}>{aiLabel}</Text>
        </PressScale>}
        <PressScale
          testID={`history-${kind}-delete-${id}`} accessibilityRole="button" accessibilityLabel={`删除${moduleTone[kind].name}记录：${name}`}
          onPress={onDelete} style={st.deleteButton}
        >
          <Ionicons name="trash-outline" size={16} color={color.inkSoft} />
        </PressScale>
      </View>
    </View>
  );
}

function Nutrient({ label, value, nutrient }: { label: string; value: NutrientRange | null; nutrient: 'calories' | 'protein' | 'carbs' | 'fat' }) {
  const st = useThemedStyles(createStyles);
  return <View style={st.nutrient}>
    <Text style={st.nutrientLabel}>{label}</Text>
    <Text style={[st.nutrientValue, nutrient === 'calories' && st.calorieValue]}>
      {value ? nutritionRangeLabel(value, nutrient) : '—'}
      <Text style={st.nutrientUnit}> {nutrient === 'calories' ? 'kcal' : 'g'}</Text>
    </Text>
  </View>;
}

export function HistoryMealCard({ record, backgroundJob, onRetryBackground, onCancelBackground, onEdit, onDelete, onAi }: {
  record: MealRecord; backgroundJob?: BackgroundMealJob; onRetryBackground?: () => void; onCancelBackground?: () => void; onEdit: () => void; onDelete: () => void; onAi: () => void;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const nutrition = historyMealNutrition(record);
  const photos = mealHistoryPhotoUris(record);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = photos[0];
  const names = mealDishNames(record);
  const labels = { calories: '热量', protein: '蛋白质', carbs: '碳水', fat: '脂肪' };
  const analyzing = backgroundJob?.status === 'analyzing';
  const failed = backgroundJob?.status === 'error';
  const aiHandler = analyzing ? onCancelBackground : failed ? (onRetryBackground ?? onAi) : onAi;
  const aiLabel = analyzing ? '取消识别' : failed ? '重试识别' : 'AI 分析';
  return <CardFrame kind="meal" id={record.id} name={record.foodName || record.mealType} onEdit={onEdit} onDelete={onDelete} onAi={aiHandler} aiLabel={aiLabel} aiDanger={failed}>
    <View style={st.mealHeading}>
      <View style={st.photoFrame}>
        {uri && failedUri !== uri ? <Image
          source={{ uri }} style={st.photo} accessibilityLabel={`${record.foodName || record.mealType}的照片`}
          onError={() => setFailedUri(uri)}
        /> : <View style={st.photoPlaceholder}>
          <Ionicons name={uri ? 'image-outline' : 'restaurant-outline'} size={25} color={color.mealText} />
        </View>}
        {photos.length > 0 && <View testID={`history-meal-photos-${record.id}`} style={st.photoCount}>
          <Ionicons name="images-outline" size={10} color={color.onInk} />
          <Text style={st.photoCountText}>{photos.length} 张</Text>
        </View>}
      </View>
      <View style={st.headingText}>
        <View style={st.metaRow}>
          <Text style={st.mealType}>{record.mealType}</Text>
          <Text style={st.meta}>{historyTimeLabel(record.occurredAt, record.timezone)}</Text>
        </View>
        <Text style={st.cardTitle} numberOfLines={2}>{record.foodName.trim() || '未命名餐食'}</Text>
        {analyzing ? <View testID={`history-meal-analyzing-${record.id}`} style={st.badgeRow}>
          <View style={[st.badge, { backgroundColor: color.mealTint }]}>
            <Ionicons name="sparkles-outline" size={12} color={color.mealText} />
            <Text style={[st.badgeText, { color: color.mealText }]}>AI 识别中…</Text>
          </View>
        </View> : failed ? <View testID={`history-meal-failed-${record.id}`} style={st.badgeRow}>
          <View style={[st.badge, { backgroundColor: color.dangerTint }]}>
            <Ionicons name="alert-circle-outline" size={12} color={color.danger} />
            <Text style={[st.badgeText, { color: color.danger }]}>识别失败</Text>
          </View>
        </View> : nutrition.needsAttention && <View testID={`history-meal-incomplete-${record.id}`} style={st.badgeRow}>
          <View style={[st.badge, { backgroundColor: color.mealTint }]}>
            <Ionicons name="alert-circle-outline" size={12} color={color.mealText} />
            <Text style={[st.badgeText, { color: color.mealText }]}>
              {nutrition.isIncomplete && nutrition.hasAnyNutrient ? '部分计入' : nutrition.hasAnyNutrient ? '营养不完整' : '待补营养'}
            </Text>
          </View>
        </View>}
      </View>
      <Ionicons name="chevron-forward" size={16} color={color.inkFaint} style={st.editChevron} />
    </View>
    {names.length > 0 && names.join('、') !== record.foodName && <Text style={st.dishes} numberOfLines={2}>菜品 · {names.join('、')}</Text>}
    <View style={st.nutrients}>
      <Nutrient label="热量估算" nutrient="calories" value={nutrition.calories} />
      <Nutrient label="蛋白质" nutrient="protein" value={nutrition.protein} />
      <Nutrient label="碳水" nutrient="carbs" value={nutrition.carbs} />
      <Nutrient label="脂肪" nutrient="fat" value={nutrition.fat} />
    </View>
    {nutrition.missingLabels.length > 0
      ? <Text style={st.missing} numberOfLines={2}>未计入 · {nutrition.missingLabels.join('、')}</Text>
      : nutrition.missingNutrients.length > 0 && <Text style={st.missing}>待补 · {nutrition.missingNutrients.map((key) => labels[key]).join('、')}</Text>}
    {record.note.trim() !== '' && <Text style={st.note} numberOfLines={3}>{record.note}</Text>}
  </CardFrame>;
}

function VolumeLine({ record }: { record: TrainingRecord }) {
  const st = useThemedStyles(createStyles);
  const totals = trainingHistoryStats([record]);
  return <Text style={st.volumeLine}>
    {totals.workSetCount} 个工作组
    {totals.volumes.map(({ basis, volumeKg }) => ` · ${basisLabel(basis)} ${historyNumber(volumeKg)} kg·次`).join('')}
    {totals.bodyweightReps > 0 ? ` · 自重 ${totals.bodyweightReps} 次` : ''}
  </Text>;
}

export function HistoryTrainingCard({ record, history, selectedAction, onEdit, onDelete }: {
  record: TrainingRecord; history: TrainingRecord[]; selectedAction: string | null; onEdit: () => void; onDelete: () => void;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const cardio = record.mode === 'cardio';
  const exercises = trainingExercises(record);
  const advice = sessionProgressionSummary(record, history);
  const feedback = [
    record.pain !== 'unknown' ? `疼痛：${record.pain === 'yes' ? '有' : '无'}` : '',
    record.controlled !== 'unknown' ? `动作控制：${record.controlled === 'yes' ? '可控' : '待改善'}` : '',
    record.rir !== 'unknown' ? `余力 ${record.rir} 次` : '',
  ].filter(Boolean);
  return <CardFrame kind="training" id={record.id} name={record.exercise || '训练'} onEdit={onEdit} onDelete={onDelete}>
    <View style={st.trainingHeading}>
      <View style={[st.kindIcon, { backgroundColor: color.trainingTint }]}>
        <Ionicons name={cardio ? 'walk-outline' : 'barbell-outline'} size={20} color={color.trainingText} />
      </View>
      <View style={st.headingText}>
        <View style={st.metaRow}>
          <Text style={[st.mealType, { color: color.trainingText }]}>{cardio ? '有氧训练' : '力量训练'}</Text>
          <Text style={st.meta}>{historyTimeLabel(record.occurredAt, record.timezone)}</Text>
          {record.videoUri && <View testID={`history-training-video-${record.id}`} style={st.inlineIcon}>
            <Ionicons name="videocam-outline" size={13} color={color.trainingText} />
            <Text style={[st.meta, { color: color.trainingText }]}>视频</Text>
          </View>}
        </View>
        <Text style={st.cardTitle}>{record.exercise.trim() || '未命名训练'}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={color.inkFaint} />
    </View>
    {cardio ? <View style={st.cardioDuration}>
      <Text style={st.cardioValue}>{record.durationMinutes !== undefined && record.durationMinutes > 0 ? historyNumber(record.durationMinutes) : '—'}</Text>
      <Text style={st.durationUnit}>{record.durationMinutes !== undefined && record.durationMinutes > 0 ? '分钟' : '时长未填写'}</Text>
    </View> : <View style={st.actions}>
      {exercises.map((item, index) => {
        const exercise = effectiveExercise(record, item);
        const work = workSets(item.sets);
        const warmup = item.sets.filter((set) => set.isWarmup);
        const volume = exerciseVolume(exercise);
        const highlighted = selectedAction === exerciseNameKey(item.name);
        const itemAdvice = advice.items[index];
        const caution = itemAdvice?.status === 'caution';
        return <View key={`${index}-${item.name}`} testID={`history-training-action-${record.id}-${index}`}
          accessibilityState={{ selected: highlighted }} style={[st.exercise, highlighted && st.exerciseSelected]}>
          <View style={st.exerciseHeading}>
            <Text style={[st.exerciseName, highlighted && { color: color.trainingText }]}>{item.name.trim() || '未命名动作'}</Text>
            {itemAdvice && <View style={[st.badge, { backgroundColor: caution ? color.dangerTint : color.trainingTint }]}>
              <Text style={[st.badgeText, { color: caution ? color.danger : color.trainingText }]}>{adviceStatusLabels[itemAdvice.status]}</Text>
            </View>}
          </View>
          <Text style={st.sets}>{work.length ? exerciseSetSummary(work, exercise.weightBasis).join(' / ') : '暂无工作组'}</Text>
          {warmup.length > 0 && <Text style={st.warmup}>热身 · {exerciseSetSummary(warmup, exercise.weightBasis).join(' / ')}</Text>}
          <Text style={st.exerciseMeta}>
            {work.length} 工作组 · {basisLabel(exercise.weightBasis)}
            {volume.volumeKg !== null ? ` · ${historyNumber(volume.volumeKg)} kg·次` : volume.reps > 0 ? ` · ${volume.reps} 次` : ''}
          </Text>
        </View>;
      })}
      <VolumeLine record={record} />
    </View>}
    {feedback.length > 0 && <View testID={`history-training-feedback-${record.id}`} style={st.feedback}>
      <Ionicons name={record.pain === 'yes' ? 'alert-circle-outline' : 'chatbubble-ellipses-outline'} size={14} color={record.pain === 'yes' ? color.danger : color.inkSoft} />
      <Text style={[st.feedbackText, record.pain === 'yes' && { color: color.danger }]}>{feedback.join(' · ')}</Text>
    </View>}
    {record.note.trim() !== '' && <Text style={st.note} numberOfLines={3}>{record.note}</Text>}
    {!cardio && advice.items.length === 1 && <Text style={st.advice} numberOfLines={3}>本地进阶参考 · {[advice.items[0].message, advice.items[0].nextHint].filter(Boolean).join(' ')}</Text>}
  </CardFrame>;
}

export function HistorySleepCard({ record, onEdit, onDelete }: {
  record: SleepRecord; onEdit: () => void; onDelete: () => void;
}) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const hours = sleepHistoryHours(record);
  const timeline = sleepHistoryTimeline(record);
  return <CardFrame kind="sleep" id={record.id} name={`${historyTimeLabel(record.wokeAt, record.timezone, true)}的睡眠`} onEdit={onEdit} onDelete={onDelete}>
    <View style={st.sleepHeading}>
      <View style={st.headingText}>
        <View style={st.metaRow}>
          <Ionicons name="moon-outline" size={13} color={color.sleepText} />
          <Text style={[st.mealType, { color: color.sleepText }]}>估算睡眠</Text>
        </View>
        <Text style={st.sleepValue}>{hours === null ? '—' : hours.toFixed(1)}<Text style={st.sleepUnit}> 小时</Text></Text>
      </View>
      {record.quality !== undefined && <View style={st.quality}>
        <Text style={st.qualityLabel}>主观质量</Text>
        <View style={st.qualityStars}>
          {Array.from({ length: 5 }, (_, index) => <Ionicons key={index} name={index < record.quality! ? 'star' : 'star-outline'} size={12} color={color.sleepText} />)}
        </View>
        <Text style={st.qualityLabel}>{record.quality}/5</Text>
      </View>}
      <Ionicons name="chevron-forward" size={16} color={color.inkFaint} />
    </View>
    <View testID={`history-sleep-timeline-${record.id}`} style={st.sleepTimeline}
      accessible accessibilityLabel={`夜间刻度 21:00 至 09:00。${timeline?.description ?? (hours === null ? '睡眠时间待核对' : '')}`}>
      <View style={st.sleepTrack}>
        {[0, 25, 50, 75, 100].map((offset) => <View key={offset} style={[st.sleepTick, { left: `${offset}%` }]} />)}
        {timeline?.visible && <View testID={`history-sleep-range-${record.id}`} style={[st.sleepRange, {
          left: `${timeline.start * 100}%`, width: `${Math.max(0, timeline.end - timeline.start) * 100}%`,
          borderTopLeftRadius: timeline.clippedStart ? 0 : 6, borderBottomLeftRadius: timeline.clippedStart ? 0 : 6,
          borderTopRightRadius: timeline.clippedEnd ? 0 : 6, borderBottomRightRadius: timeline.clippedEnd ? 0 : 6,
        }]} />}
      </View>
      <View style={st.sleepTickLabels}>
        {['21:00', '00:00', '03:00', '06:00', '09:00'].map((clock) => <Text key={clock} style={st.sleepTickLabel}>{clock}</Text>)}
      </View>
    </View>
    {timeline?.description ? <Text style={st.timelineCaption}>{timeline.description}</Text> : null}
    {hours === null && <Text style={[st.timelineCaption, { color: color.danger }]}>时间区间待核对，暂不计入有效睡眠统计。</Text>}
    <View style={st.exactTimes}>
      <View style={st.exactTime}>
        <Text style={st.timeCaption}>入睡</Text>
        <Text style={st.exactTimeText}>{historyTimeLabel(record.fellAsleepAt, record.timezone, true)}</Text>
      </View>
      <View style={st.exactTime}>
        <Text style={st.timeCaption}>起床</Text>
        <Text style={st.exactTimeText}>{historyTimeLabel(record.wokeAt, record.timezone, true)}</Text>
      </View>
    </View>
    <View style={st.metaRow}>
      {record.awakeMinutes !== null && <Text style={st.sleepDetail}>期间清醒 {record.awakeMinutes} 分钟</Text>}
      {record.timezone && <Text style={st.timezone}>{record.timezone}</Text>}
    </View>
    {record.note.trim() !== '' && <Text style={st.note} numberOfLines={3}>{record.note}</Text>}
  </CardFrame>;
}

const createStyles = ({ color, type, shadow }: ThemeTokens) => StyleSheet.create({
  card: { borderWidth: 1, borderColor: color.line, borderRadius: 18, backgroundColor: color.surface, overflow: 'hidden', ...shadow.card },
  cardMain: { padding: 15, gap: 10 },
  cardFooter: { borderTopWidth: 1, borderTopColor: color.line, minHeight: 49, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 15, paddingRight: 7 },
  editHint: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  hint: { fontSize: 11, color: color.inkFaint, flexShrink: 1 },
  shortcut: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 11 },
  shortcutText: { fontSize: 12, fontWeight: '700' },
  deleteButton: { width: 42, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  mealHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  photoFrame: { width: 72, height: 76, borderRadius: 12, backgroundColor: color.mealTint, overflow: 'hidden' },
  photo: { width: '100%', height: '100%', resizeMode: 'cover' },
  photoPlaceholder: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  photoCount: { position: 'absolute', bottom: 0, right: 0, left: 0, backgroundColor: color.ink, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 3 },
  photoCountText: { fontSize: 9, lineHeight: 12, fontWeight: '700', color: color.onInk, ...type.numeric },
  headingText: { flex: 1, minWidth: 0 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 },
  mealType: { fontSize: 11, lineHeight: 16, fontWeight: '700', color: color.mealText },
  meta: { fontSize: 11, lineHeight: 16, color: color.inkSoft, ...type.numeric },
  cardTitle: { fontSize: 16, lineHeight: 23, fontWeight: '700', color: color.ink, marginTop: 3 },
  editChevron: { marginTop: 4, marginLeft: -4 },
  badgeRow: { flexDirection: 'row', marginTop: 5 },
  badge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 },
  badgeText: { fontSize: 10, lineHeight: 14, fontWeight: '700' },
  dishes: { fontSize: 11.5, lineHeight: 18, color: color.inkSoft },
  nutrients: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 10, backgroundColor: color.softSurface },
  nutrient: { flex: 1, minWidth: 59, gap: 3 },
  nutrientLabel: { fontSize: 10, lineHeight: 15, color: color.inkSoft },
  nutrientValue: { fontSize: 12, lineHeight: 18, fontWeight: '700', color: color.ink, ...type.numeric },
  calorieValue: { color: color.mealText },
  nutrientUnit: { fontSize: 9, fontWeight: '500', color: color.inkSoft },
  missing: { fontSize: 11, lineHeight: 17, color: color.mealText },
  note: { fontSize: 12, lineHeight: 19, color: color.inkSoft, paddingLeft: 9, borderLeftWidth: 2, borderLeftColor: color.lineStrong },
  trainingHeading: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  kindIcon: { width: 38, height: 38, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  inlineIcon: { flexDirection: 'row', gap: 3, alignItems: 'center' },
  actions: { gap: 8 },
  exercise: { gap: 5, borderWidth: 1, borderColor: color.line, padding: 10, borderRadius: 10, backgroundColor: color.softSurface },
  exerciseSelected: { borderColor: color.training, backgroundColor: color.trainingTint },
  exerciseHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 },
  exerciseName: { flex: 1, minWidth: 90, color: color.ink, fontWeight: '700', fontSize: 13, lineHeight: 19 },
  sets: { color: color.ink, fontSize: 12, lineHeight: 20, ...type.numeric },
  warmup: { color: color.inkFaint, fontSize: 10.5, lineHeight: 17, ...type.numeric },
  exerciseMeta: { color: color.trainingText, fontSize: 10, lineHeight: 16, ...type.numeric },
  volumeLine: { fontSize: 11, lineHeight: 18, color: color.inkSoft, ...type.numeric },
  feedback: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  feedbackText: { flex: 1, color: color.inkSoft, fontSize: 11, lineHeight: 17 },
  advice: { color: color.trainingText, fontSize: 11, lineHeight: 18 },
  cardioDuration: { flexDirection: 'row', alignItems: 'baseline', gap: 7, paddingLeft: 48 },
  cardioValue: { color: color.trainingText, fontSize: 30, lineHeight: 38, fontWeight: '700', ...type.numeric },
  durationUnit: { color: color.inkSoft, fontSize: 12 },
  sleepHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sleepValue: { color: color.sleepText, fontSize: 38, lineHeight: 48, fontWeight: '700', letterSpacing: -1.4, ...type.numeric },
  sleepUnit: { fontSize: 12, fontWeight: '500', letterSpacing: 0, color: color.inkSoft },
  quality: { gap: 4, alignItems: 'flex-end' },
  qualityLabel: { fontSize: 10, lineHeight: 14, color: color.inkSoft },
  qualityStars: { flexDirection: 'row', gap: 3 },
  sleepTimeline: { gap: 6, marginTop: 2 },
  sleepTrack: { height: 18, borderRadius: 5, backgroundColor: color.sleepTint, overflow: 'hidden', position: 'relative' },
  sleepTick: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: color.sleepBorder },
  sleepRange: { position: 'absolute', top: 3, bottom: 3, backgroundColor: color.sleep, borderRadius: 6 },
  sleepTickLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  sleepTickLabel: { fontSize: 9, lineHeight: 14, color: color.inkFaint, ...type.numeric },
  timelineCaption: { color: color.inkSoft, fontSize: 10, lineHeight: 16 },
  exactTimes: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 8 },
  exactTime: { flex: 1, minWidth: 137, gap: 2 },
  timeCaption: { color: color.inkFaint, fontSize: 10, lineHeight: 15 },
  exactTimeText: { color: color.ink, fontSize: 11.5, lineHeight: 18, ...type.numeric },
  sleepDetail: { color: color.sleepText, fontSize: 11, lineHeight: 17 },
  timezone: { color: color.inkFaint, fontSize: 10, lineHeight: 17 },
});
