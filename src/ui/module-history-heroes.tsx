import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { evaluateCalorieTarget } from '../calorie-status';
import { sleepRegularityStats } from '../domain';
import type { SleepRecord, TrainingRecord } from '../types';
import { Card, InfoDisclosure, RangeCalorieBar, SectionHeader } from './components';
import { ModuleIconBadge } from './atmosphere';
import { nutritionRangeLabel } from './format';
import { adviceStatusLabels } from './module-history-cards';
import {
  basisLabel, exerciseHistoryInsight, exerciseSetSummary, historyNumber, historyTimeLabel,
  trainingHistoryStats, workSets, type mealHistoryStats,
} from './module-history-data';
import { radius, space, type PrimaryModuleKind, type ThemeTokens } from './theme';
import { useTheme, useThemedStyles } from './theme-provider';

function HeroHeading({ kind, title, subtitle }: { kind: PrimaryModuleKind; title: string; subtitle: string }) {
  const st = useThemedStyles(createStyles);
  return <View style={st.heroHeading}>
    <ModuleIconBadge kind={kind} size={32} iconSize={16} />
    <View style={st.heroHeadingText}>
      <SectionHeader tone={kind} title={title} subtitle={subtitle} />
    </View>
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

export function MealHistoryHero({ stats, calorieTarget }: { stats: ReturnType<typeof mealHistoryStats>; calorieTarget?: number }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const calories = stats.averages.calories;
  const excludesToday = stats.excludesToday.has('calories');
  const evaluation = evaluateCalorieTarget(calories.range, calorieTarget ?? null, stats.caloriesIncomplete, {
    unconfirmedOnly: stats.unconfirmedOnly, hasSuggestedOnly: stats.hasSuggestedOnly,
    confirmedMinCalories: stats.confirmedMinCalories,
  });
  const { midpoint: mean, target, remaining } = evaluation;
  const deltaLabel = !evaluation.incomplete && remaining !== null && mean !== target
    ? remaining === 0 ? '日均接近目标' : `日均低于目标 ${remaining} kcal`
    : evaluation.deltaLabel;
  const targetColor = evaluation.state === 'over' ? color.overTarget : color.mealText;
  const macros = [['protein', '蛋白质'], ['carbs', '碳水'], ['fat', '脂肪']] as const;
  return <Card testID="history-meal-hero" style={st.hero}>
    <HeroHeading kind="meal" title="营养概览" subtitle={`${stats.days} 天 · ${stats.meals} 餐`} />
    <View style={st.mainReading}>
      <View style={st.readingBody}>
        <Text style={st.readingLabel}>{excludesToday ? '已完结日均（不含今日）' : '日均已记录热量'}</Text>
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
        <Text style={st.countLabel}>计入热量日均</Text>
        <Text style={st.countDetail}>{stats.incompleteMeals} 餐待核对或补全</Text>
      </View>
    </View>
    <View style={st.targetSection}>
      <View style={st.targetLabels}>
        <Text style={st.metricLabel}>{target === null ? '每日热量目标未设置' : `每日目标 ${historyNumber(target, 0)} kcal`}</Text>
        {evaluation.state !== 'unknown' && target !== null && <Text testID="history-meal-target-comparison" style={[st.targetPercent, { color: targetColor }]}>
          约 {evaluation.percentLabel}
        </Text>}
      </View>
      <RangeCalorieBar evaluation={{ ...evaluation, deltaLabel }} testID="history-meal-target-bar" />
      {deltaLabel && <Text style={[st.metricLabel, { color: targetColor }]}>{deltaLabel}</Text>}
      {stats.hasSuggestedOnly && <Text style={st.metricLabel}>含按常规份量预填 · 待核对克数</Text>}
      {evaluation.state === 'unknown' && <Text style={st.metricLabel}>暂无可对比的热量数据</Text>}
    </View>
    <View style={st.metrics}>
      {macros.map(([key, label]) => {
        const average = stats.averages[key];
        return <Metric key={key} testID={`history-meal-average-${key}`} label={`日均${label}`}
          value={average.range ? nutritionRangeLabel(average.range, key) : '—'} unit="g"
          detail={`${average.days} 天有值${stats.excludesToday.has(key) ? ' · 不含今日' : ''}`} />;
      })}
    </View>
    <InfoDisclosure label="口径说明" testID="history-meal-method">
      <Text style={st.footnote}>各项日均只计算有值日期。近 7 天和近 30 天优先汇总已完结日期，仅今日有值时计入今日。缺项时统计已知小计。</Text>
      <Text style={st.footnote}>热量占比取日均区间中点。超标以区间下界高于目标 5% 以上为准，含未核对常规份量时暂缓判定。</Text>
    </InfoDisclosure>
  </Card>;
}

export function TrainingHistoryHero({ trainings }: { trainings: TrainingRecord[] }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const stats = trainingHistoryStats(trainings);
  const duration = stats.cardioSessions > 0 && stats.missingCardioDuration === stats.cardioSessions ? '—' : historyNumber(stats.cardioMinutes);
  return <Card testID="history-training-hero" style={st.hero}>
    <HeroHeading kind="training" title="训练累计" subtitle={`${trainings.length} 次训练`} />
    <View style={st.metrics}>
      <View style={[st.readingBody, st.readingSlot]}>
        <Text style={st.readingLabel}>力量工作组</Text>
        <Text testID="history-training-work-sets" style={[st.reading, { color: color.trainingText }]}>{stats.workSetCount}<Text style={st.readingUnit}> 组</Text></Text>
        <Text style={st.readingDetail}>{stats.strengthSessions} 次力量训练</Text>
      </View>
      <View style={[st.readingBody, st.readingSlot]}>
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
    <InfoDisclosure label="口径说明">
      <Text style={st.footnote}>训练量 = 工作组重量 × 次数，lb 换算为 kg，总重量、每只与未填口径分别累计。热身组保留在记录中。</Text>
    </InfoDisclosure>
  </Card>;
}

export function SleepHistoryHero({ sleeps }: { sleeps: SleepRecord[] }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const stats = sleepRegularityStats(sleeps);
  return <Card testID="history-sleep-hero" style={st.hero}>
    <HeroHeading kind="sleep" title="睡眠节律" subtitle={`${sleeps.length} 条 · ${stats.sampleCount} 条有效`} />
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
    <InfoDisclosure label="口径说明">
      <Text style={st.footnote}>入睡与起床均按记录时区做跨午夜平均。{stats.sampleCount < 2 ? '积累更多有效记录后，再观察时间波动。' : '波动越小，记录中的入睡时间越接近。'}</Text>
    </InfoDisclosure>
  </Card>;
}

export function TrainingActionInsight({ action, trainings, history }: { action: string; trainings: TrainingRecord[]; history: TrainingRecord[] }) {
  const { color } = useTheme();
  const st = useThemedStyles(createStyles);
  const insight = exerciseHistoryInsight(action, trainings, history);
  if (!insight) return null;
  const { latestRecord, latest, previous, previousTimezone, advice, prs, delta } = insight;
  return <Card testID="history-training-insight" style={st.hero}>
    <HeroHeading kind="training" title={latest.name.trim()} subtitle="动作档案" />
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
  </Card>;
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  hero: { gap: space.md, paddingVertical: space.md, backgroundColor: color.glassSurface },
  heroHeading: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  heroHeadingText: { flex: 1, minWidth: 0 },
  mainReading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  readingBody: { flex: 1, minWidth: 112 },
  readingSlot: { backgroundColor: color.softSurface, borderRadius: radius.inner, borderWidth: 1, borderColor: color.line, padding: space.sm },
  readingLabel: { ...type.small },
  reading: { ...type.hero },
  readingUnit: { ...type.small },
  readingDetail: { ...type.small, ...type.numeric },
  countBox: { borderRadius: radius.inner, borderWidth: 1, borderColor: color.line, padding: space.sm, minWidth: 107, gap: 2 },
  countNumber: { ...type.title, ...type.numeric },
  countUnit: { ...type.small, fontWeight: '500' },
  countLabel: { ...type.small },
  countDetail: { ...type.small, ...type.numeric },
  targetSection: { gap: space.xs, backgroundColor: color.softSurface, borderRadius: radius.inner, borderWidth: 1, borderColor: color.line, padding: space.sm },
  targetLabels: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  targetPercent: { ...type.label, ...type.numeric },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  metric: { flex: 1, minWidth: 72, gap: 2, backgroundColor: color.softSurface, borderRadius: radius.input, borderWidth: 1, borderColor: color.line, padding: space.xs },
  metricLabel: { ...type.small },
  metricValue: { ...type.heading, ...type.numeric },
  metricUnit: { ...type.small, fontWeight: '500' },
  metricDetail: { ...type.small, ...type.numeric },
  footnote: { ...type.bodySoft },
  volumes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  volumeBadge: { borderRadius: radius.input, borderWidth: 1, borderColor: color.line, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 3 },
  volumeLabel: { ...type.small },
  volumeValue: { ...type.label, ...type.numeric },
  prs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pr: { flex: 1, minWidth: 120, padding: space.md, borderRadius: radius.inner, borderWidth: 1, borderColor: color.line, gap: 3 },
  prLabel: { ...type.small },
  prValue: { ...type.title, ...type.numeric },
  prDetail: { ...type.small, ...type.numeric },
  insightSection: { gap: space.xs },
  latestSets: { ...type.label, ...type.numeric },
  delta: { ...type.label, color: color.inkSoft, ...type.numeric },
  progression: { padding: space.md, gap: 6, borderRadius: radius.inner, borderWidth: 1, borderColor: color.line },
  progressionHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  progressionTitle: { ...type.small, fontWeight: '700', flex: 1 },
  progressionText: { ...type.small },
});
