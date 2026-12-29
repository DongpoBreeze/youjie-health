import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { sleepRegularityStats } from '../domain';
import type { MealRecord, SleepRecord, TrainingRecord } from '../types';
import type { Kind } from './app-types';
import { nutritionRangeLabel } from './format';
import { adviceStatusLabels } from './module-history-cards';
import {
  basisLabel, exerciseHistoryInsight, exerciseSetSummary, historyNumber, historyTimeLabel,
  mealHistoryStats, nutrientMidpoint, trainingHistoryStats, workSets,
} from './module-history-data';
import type { ThemeTokens } from './theme';
import { useTheme, useThemedStyles } from './theme-provider';

function HeroHead({ kind, label, detail }: { kind: Kind; label: string; detail: string }) {
  const { moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const tone = moduleTone[kind];
  return <View style={st.heroHead}>
    <View style={[st.heroIcon, { backgroundColor: tone.tint }]}><Ionicons name={tone.icon} size={15} color={tone.text} /></View>
    <Text style={st.heroLabel}>{label}</Text>
    <Text style={st.heroDetail}>{detail}</Text>
  </View>;
}

function Metric({ label, value, unit, detail, color, testID }: {
  label: string; value: string; unit?: string; detail?: string; color?: string; testID?: string;
}) {
  const st = useThemedStyles(createStyles);
  return <View testID={testID} style={st.metric}>
    <Text style={st.metricLabel}>{label}</Text>
    <Text style={[st.metricValue, color ? { color } : undefined]}>{value}<Text style={st.metricUnit}>{unit ? ` ${unit}` : ''}</Text></Text>
    {detail && <Text style={st.metricDetail}>{detail}</Text>}
  </View>;
}

export function MealHistoryHero({ meals, calorieTarget }: { meals: MealRecord[]; calorieTarget?: number }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const stats = mealHistoryStats(meals);
  const calories = stats.averages.calories;
  const mean = calories.range ? nutrientMidpoint(calories.range) : null;
  const target = calorieTarget !== undefined && Number.isFinite(calorieTarget) && calorieTarget > 0 ? calorieTarget : null;
  const targetRatio = mean !== null && target !== null ? mean / target : null;
  const macros = [['protein', '蛋白质'], ['carbs', '碳水'], ['fat', '脂肪']] as const;
  return <View testID="history-meal-hero" style={st.hero}>
    <HeroHead kind="meal" label="营养概览" detail={`${stats.days} 天 · ${stats.meals} 餐`} />
    <View style={st.mainReading}>
      <View style={st.readingBody}>
        <Text style={st.readingLabel}>日均已记录热量</Text>
        <Text testID="history-meal-average-calories" style={[st.reading, { color: color.mealText }]}>
          {mean === null ? '—' : historyNumber(mean, 0)}<Text style={st.readingUnit}> kcal</Text>
        </Text>
        <Text style={st.readingDetail}>
          {calories.range && calories.range.min !== calories.range.max
            ? `估算范围 ${nutritionRangeLabel(calories.range, 'calories', ' kcal/日')}`
            : calories.days > 0 ? `按 ${calories.days} 天的热量记录计算` : '有热量记录后显示日均'}
        </Text>
      </View>
      <View style={[st.countBox, { backgroundColor: color.mealTint }]}>
        <Text testID="history-meal-valid-days" style={[st.countNumber, { color: color.mealText }]}>{calories.days}<Text style={st.countUnit}> 天</Text></Text>
        <Text style={st.countLabel}>有有效热量</Text>
        <Text style={st.countDetail}>{stats.incompleteMeals} 餐营养待补全</Text>
      </View>
    </View>
    <View style={st.targetSection}>
      <View style={st.targetLabels}>
        <Text style={st.metricLabel}>{target === null ? '每日热量目标未设置' : `每日目标 ${historyNumber(target, 0)} kcal`}</Text>
        {targetRatio !== null && <Text testID="history-meal-target-comparison" style={[st.targetPercent, { color: color.mealText }]}>约 {Math.round(targetRatio * 100)}%</Text>}
      </View>
      <View style={st.targetTrack} accessibilityRole="progressbar" accessibilityLabel="日均已记录热量与每日目标比较"
        accessibilityValue={{ min: 0, max: 100, ...(targetRatio !== null ? { now: Math.min(100, targetRatio * 100), text: `约为目标的 ${Math.round(targetRatio * 100)}%` } : { text: '暂无可比较数据' }) }}>
        {targetRatio !== null && <View style={[st.targetFill, { width: `${Math.max(0, Math.min(100, targetRatio * 100))}%`, backgroundColor: color.meal }]} />}
      </View>
    </View>
    <View style={st.metrics}>
      {macros.map(([key, label]) => {
        const average = stats.averages[key];
        return <Metric key={key} testID={`history-meal-average-${key}`} label={`日均${label}`}
          value={average.range ? nutritionRangeLabel(average.range, key) : '—'} unit="g" detail={`${average.days} 天有值`} />;
      })}
    </View>
    <Text style={st.footnote}>日均按各项有有效数值的日期计算；当天只记录部分餐食时，显示已记录小计。</Text>
  </View>;
}

export function TrainingHistoryHero({ trainings }: { trainings: TrainingRecord[] }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const stats = trainingHistoryStats(trainings);
  const duration = stats.cardioSessions > 0 && stats.missingCardioDuration === stats.cardioSessions ? '—' : historyNumber(stats.cardioMinutes);
  return <View testID="history-training-hero" style={st.hero}>
    <HeroHead kind="training" label="训练累计" detail={`${trainings.length} 次训练`} />
    <View style={st.metrics}>
      <View style={st.readingBody}>
        <Text style={st.readingLabel}>力量工作组</Text>
        <Text testID="history-training-work-sets" style={[st.reading, { color: color.trainingText }]}>{stats.workSetCount}<Text style={st.readingUnit}> 组</Text></Text>
        <Text style={st.readingDetail}>{stats.strengthSessions} 次力量训练</Text>
      </View>
      <View style={st.readingBody}>
        <Text style={st.readingLabel}>有氧时长</Text>
        <Text testID="history-training-cardio-minutes" style={[st.reading, { color: color.trainingText }]}>{duration}<Text style={st.readingUnit}> 分钟</Text></Text>
        <Text style={st.readingDetail}>{stats.cardioSessions} 次有氧{stats.missingCardioDuration ? ` · ${stats.missingCardioDuration} 次未填时长` : ''}</Text>
      </View>
    </View>
    {(stats.volumes.length > 0 || stats.bodyweightReps > 0) && <View testID="history-training-volume" style={st.volumes}>
      {stats.volumes.map(({ basis, volumeKg }) => <View key={basis ?? 'unknown'} style={[st.volumeBadge, { backgroundColor: color.trainingTint }]}>
        <Text style={st.volumeLabel}>{basisLabel(basis)}</Text>
        <Text style={[st.volumeValue, { color: color.trainingText }]}>{historyNumber(volumeKg)} <Text style={st.volumeLabel}>kg·次</Text></Text>
      </View>)}
      {stats.bodyweightReps > 0 && <View style={[st.volumeBadge, { backgroundColor: color.trainingTint }]}>
        <Text style={st.volumeLabel}>自重工作组</Text><Text style={[st.volumeValue, { color: color.trainingText }]}>{stats.bodyweightReps} <Text style={st.volumeLabel}>次</Text></Text>
      </View>}
    </View>}
    <Text style={st.footnote}>训练量 = 工作组重量 × 次数，lb 已换算为 kg；总重量、每只与未填口径分别累计。热身组保留在记录中。</Text>
  </View>;
}

export function SleepHistoryHero({ sleeps }: { sleeps: SleepRecord[] }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const stats = sleepRegularityStats(sleeps);
  return <View testID="history-sleep-hero" style={st.hero}>
    <HeroHead kind="sleep" label="睡眠节律" detail={`${sleeps.length} 条 · ${stats.sampleCount} 条有效`} />
    <View style={st.mainReading}>
      <View style={st.readingBody}>
        <Text style={st.readingLabel}>平均估算睡眠</Text>
        <Text testID="history-sleep-average-hours" style={[st.reading, { color: color.sleepText }]}>
          {stats.averageSleepMinutes === null ? '—' : (stats.averageSleepMinutes / 60).toFixed(1)}<Text style={st.readingUnit}> 小时</Text>
        </Text>
        <Text style={st.readingDetail}>按有效时间区间减去已填清醒时长</Text>
      </View>
      <View style={[st.countBox, { backgroundColor: color.sleepTint }]}>
        <Text style={[st.countNumber, { color: color.sleepText }]}>{stats.averageQuality === null ? '—' : stats.averageQuality.toFixed(1)}<Text style={st.countUnit}> /5</Text></Text>
        <Text style={st.countLabel}>平均主观质量</Text>
        <Text style={st.countDetail}>{stats.qualitySampleCount} 条有评分</Text>
      </View>
    </View>
    <View style={st.metrics}>
      <Metric testID="history-sleep-average-bedtime" label="平均入睡" value={stats.averageBedtime ?? '—'} color={color.sleepText} />
      <Metric testID="history-sleep-average-wake" label="平均起床" value={stats.averageWakeTime ?? '—'} color={color.sleepText} />
      <Metric testID="history-sleep-variability" label="入睡时间波动" value={stats.bedtimeVariabilityMinutes === null ? '—' : `±${historyNumber(stats.bedtimeVariabilityMinutes, 0)}`} unit="分钟" detail="标准差" />
    </View>
    <Text style={st.footnote}>入睡与起床均按记录时区做跨午夜平均。{stats.sampleCount < 2 ? '积累更多有效记录后，再观察时间波动。' : '波动越小，记录中的入睡时间越接近。'}</Text>
  </View>;
}

export function TrainingActionInsight({ action, trainings, history }: { action: string; trainings: TrainingRecord[]; history: TrainingRecord[] }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const insight = exerciseHistoryInsight(action, trainings, history);
  if (!insight) return null;
  const { latestRecord, latest, previous, previousTimezone, advice, prs, delta } = insight;
  return <View testID="history-training-insight" style={[st.insight, { borderColor: color.training }]}>
    <View style={st.insightHeading}>
      <View style={st.readingBody}>
        <Text style={[st.insightCap, { color: color.trainingText }]}>EXERCISE FILE · 动作档案</Text>
        <Text style={st.insightTitle}>{latest.name.trim()}</Text>
      </View>
      <Ionicons name="trending-up-outline" size={22} color={color.trainingText} />
    </View>
    {prs.length > 0 && <View testID="history-exercise-pr" style={st.prs}>
      {prs.map(({ basis, set, weightKg }) => <View key={basis ?? 'unknown'} style={[st.pr, { backgroundColor: color.trainingTint }]}>
        <Text style={st.prLabel}>历史 PR · {basisLabel(basis)}</Text>
        <Text style={[st.prValue, { color: color.trainingText }]}>{basis === 'bodyweight' ? `${set.reps} 次` : `${historyNumber(weightKg)} kg`}</Text>
        <Text style={st.prDetail}>{basis === 'bodyweight' ? '单个工作组最多次数' : `${historyNumber(set.weight)} ${set.unit} × ${set.reps} 次`}</Text>
      </View>)}
    </View>}
    <View style={st.insightSection}>
      <Text style={st.metricLabel}>区间内最近一次 · {historyTimeLabel(latestRecord.occurredAt, latestRecord.timezone, true)}</Text>
      <Text style={st.latestSets}>{workSets(latest.sets).length ? exerciseSetSummary(workSets(latest.sets), latest.weightBasis).join(' / ') : '这次尚无工作组'}</Text>
      <Text style={st.metricDetail}>{basisLabel(latest.weightBasis)}</Text>
    </View>
    <View testID="history-exercise-delta" style={st.insightSection}>
      <Text style={st.metricLabel}>与更早的同动作工作组比较{previous ? ` · ${historyTimeLabel(previous.occurredAt, previousTimezone, true)}` : ''}</Text>
      <Text style={[st.delta, delta && { color: color.trainingText }]}>
        {delta ? `${delta.value > 0 ? '+' : delta.value < 0 ? '−' : ''}${historyNumber(Math.abs(delta.value))} ${delta.unit}${delta.percent === null ? '' : ` (${delta.percent > 0 ? '+' : ''}${historyNumber(delta.percent)}%)`}`
          : !previous ? '暂无更早的同动作工作组'
            : !latest.weightBasis || !previous.weightBasis ? '补充重量口径后可比较训练量'
              : latest.weightBasis !== previous.weightBasis ? '两次重量口径不同，暂不比较'
                : '有效工作组不足，暂不比较'}
      </Text>
      {previous && <Text style={st.metricDetail}>上次 · {exerciseSetSummary(previous.sets, previous.weightBasis).join(' / ')}</Text>}
    </View>
    <View testID="history-exercise-progression" style={[st.progression, { backgroundColor: advice.status === 'caution' ? color.dangerTint : color.trainingTint }]}>
      <View style={st.progressionHeading}>
        <Ionicons name={advice.status === 'caution' ? 'alert-circle-outline' : 'bulb-outline'} size={15} color={advice.status === 'caution' ? color.danger : color.trainingText} />
        <Text style={[st.progressionTitle, { color: advice.status === 'caution' ? color.danger : color.trainingText }]}>本地进阶参考 · {adviceStatusLabels[advice.status]}</Text>
      </View>
      <Text style={st.progressionText}>{[advice.message, advice.nextHint].filter(Boolean).join(' ')}</Text>
    </View>
  </View>;
}

const createStyles = ({ color, type, shadow }: ThemeTokens) => StyleSheet.create({
  hero: { borderRadius: 20, borderWidth: 1, borderColor: color.line, backgroundColor: color.surface, padding: 18, gap: 16, ...shadow.card },
  heroHead: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
  heroIcon: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  heroLabel: { color: color.ink, fontSize: 12, fontWeight: '700', flex: 1 },
  heroDetail: { color: color.inkSoft, fontSize: 10.5, lineHeight: 16, ...type.numeric },
  mainReading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
  readingBody: { flex: 1, minWidth: 112 },
  readingLabel: { color: color.inkSoft, fontSize: 11, lineHeight: 17 },
  reading: { color: color.ink, fontSize: 39, lineHeight: 51, letterSpacing: -1.3, fontWeight: '700', ...type.numeric },
  readingUnit: { fontSize: 12, fontWeight: '500', letterSpacing: 0, color: color.inkSoft },
  readingDetail: { color: color.inkSoft, fontSize: 10, lineHeight: 17, ...type.numeric },
  countBox: { borderRadius: 12, paddingVertical: 11, paddingHorizontal: 13, minWidth: 107, gap: 2 },
  countNumber: { fontSize: 24, lineHeight: 31, fontWeight: '700', ...type.numeric },
  countUnit: { fontSize: 11, fontWeight: '500', color: color.inkSoft },
  countLabel: { color: color.inkSoft, fontSize: 10, lineHeight: 16 },
  countDetail: { color: color.inkSoft, fontSize: 9.5, lineHeight: 15, ...type.numeric },
  targetSection: { gap: 7 },
  targetLabels: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  targetPercent: { fontSize: 11, fontWeight: '700', ...type.numeric },
  targetTrack: { height: 6, borderRadius: 3, backgroundColor: color.sunken, overflow: 'hidden' },
  targetFill: { height: '100%', borderRadius: 3 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 14 },
  metric: { flex: 1, minWidth: 72, gap: 4 },
  metricLabel: { color: color.inkSoft, fontSize: 10.5, lineHeight: 16 },
  metricValue: { fontSize: 18, lineHeight: 26, fontWeight: '700', color: color.ink, ...type.numeric },
  metricUnit: { fontSize: 10, fontWeight: '500', color: color.inkSoft },
  metricDetail: { color: color.inkSoft, fontSize: 10, lineHeight: 17, ...type.numeric },
  footnote: { color: color.inkFaint, fontSize: 10, lineHeight: 17, borderTopWidth: 1, borderTopColor: color.line, paddingTop: 11 },
  volumes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  volumeBadge: { borderRadius: 9, paddingHorizontal: 11, paddingVertical: 8, gap: 3 },
  volumeLabel: { fontSize: 10, lineHeight: 15, color: color.inkSoft },
  volumeValue: { fontSize: 15, lineHeight: 21, fontWeight: '700', ...type.numeric },
  insight: { padding: 16, borderRadius: 16, borderWidth: 1, gap: 14, backgroundColor: color.surface },
  insightHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  insightCap: { fontSize: 9, lineHeight: 15, fontWeight: '700', letterSpacing: 0.8 },
  insightTitle: { color: color.ink, fontSize: 19, lineHeight: 27, fontWeight: '700', marginTop: 2 },
  prs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pr: { flex: 1, minWidth: 120, padding: 11, borderRadius: 10, gap: 3 },
  prLabel: { fontSize: 10, lineHeight: 15, color: color.inkSoft },
  prValue: { fontSize: 23, lineHeight: 30, fontWeight: '700', ...type.numeric },
  prDetail: { fontSize: 10, lineHeight: 16, color: color.inkSoft, ...type.numeric },
  insightSection: { gap: 4 },
  latestSets: { fontSize: 13, lineHeight: 21, color: color.ink, fontWeight: '600', ...type.numeric },
  delta: { fontSize: 13, lineHeight: 20, color: color.inkSoft, fontWeight: '600', ...type.numeric },
  progression: { padding: 12, gap: 6, borderRadius: 10 },
  progressionHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  progressionTitle: { fontSize: 11, lineHeight: 18, fontWeight: '700', flex: 1 },
  progressionText: { color: color.inkSoft, fontSize: 11.5, lineHeight: 19 },
});
