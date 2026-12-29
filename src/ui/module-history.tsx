import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, AppState, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { localDate } from '../domain';
import type { AppData } from '../types';
import type { BackgroundMealJob, Kind } from './app-types';
import { HistoryMealCard, HistorySleepCard, HistoryTrainingCard } from './module-history-cards';
import {
  groupHistory, HISTORY_KINDS, HISTORY_PAGE_SIZE, historyMatchesSearch, historyMealNutrition, inHistoryRange,
  mealHistoryStats, sortHistory, trainingActionOptions, trainingMatchesAction,
  type HistoryRange, type HistoryRecord, type TrainingHistoryFilter,
} from './module-history-data';
import { MealHistoryHero, SleepHistoryHero, TrainingActionInsight, TrainingHistoryHero } from './module-history-heroes';
import { PressScale, Reveal, useSpring } from './motion';
import type { ThemeTokens } from './theme';
import { useTheme, useThemedStyles } from './theme-provider';

export type ModuleHistoryProps = {
  data: AppData;
  contentStyle: StyleProp<ViewStyle>;
  initialKind: Kind;
  backLabel: string;
  onBack: () => void;
  onOpen: (kind: Kind) => void;
  onEdit: (kind: Kind, id: string) => void;
  onDelete: (kind: Kind, id: string) => void;
  onAi: (id: string) => void;
  backgroundMeals?: Record<string, BackgroundMealJob>;
  onRetryBackgroundMeal?: (id: string) => void;
  onCancelBackgroundMeal?: (id: string) => void;
};

/** Stable public selectors for the integration owner's UI tests. */
export const moduleHistoryTestIds = {
  root: 'module-history', back: 'history-back', quickRecord: 'history-quick-record',
  modules: 'history-module-switch', search: 'history-search', clearSearch: 'history-search-clear',
  incomplete: 'history-meal-only-incomplete', loadMore: 'history-load-more', results: 'history-result-count',
  list: 'history-list', empty: 'history-empty', resetFilters: 'history-reset-filters',
  actionChips: 'history-training-actions', clearAction: 'history-training-action-all',
  module: (kind: Kind) => `history-module-${kind}`,
  range: (range: HistoryRange) => `history-range-${range}`,
  trainingFilter: (filter: TrainingHistoryFilter) => `history-training-filter-${filter}`,
  action: (key: string) => `history-training-action-${encodeURIComponent(key)}`,
  group: (date: string) => `history-group-${date}`,
  card: (kind: Kind, id: string) => `history-${kind}-card-${id}`,
  edit: (kind: Kind, id: string) => `history-${kind}-edit-${id}`,
  delete: (kind: Kind, id: string) => `history-${kind}-delete-${id}`,
  ai: (id: string) => `history-meal-ai-${id}`,
} as const;

const RANGE_OPTIONS = [7, 30, 'all'] as const;
const rangeLabel = (range: HistoryRange) => range === 'all' ? '全部' : `近 ${range} 天`;
const kindCopy = {
  meal: { cap: 'NUTRITION JOURNAL', title: '饮食记录', intro: '翻回每一餐，慢慢看见自己的饮食习惯。', search: '搜索餐食、菜品或备注', unit: '餐' },
  training: { cap: 'TRAINING LOG', title: '训练记录', intro: '留下每一次完成，让进步有迹可循。', search: '搜索训练、动作或备注', unit: '次' },
  sleep: { cap: 'SLEEP JOURNAL', title: '睡眠记录', intro: '记录夜晚的休息，留意身体自己的节律。', search: '搜索睡眠备注', unit: '条' },
};

function groupHeading(date: string, today: string) {
  if (date === 'unknown') return '日期待核对';
  const value = new Date(`${date}T12:00:00`);
  if (!Number.isFinite(value.getTime())) return date;
  const yesterday = new Date(`${today}T12:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  const prefix = date === today ? '今天 · ' : date === localDate(yesterday) ? '昨天 · ' : '';
  return prefix + value.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
}

export function ModuleHistory({ data, contentStyle, initialKind, backLabel, onBack, onOpen, onEdit, onDelete, onAi, backgroundMeals, onRetryBackgroundMeal, onCancelBackgroundMeal }: ModuleHistoryProps) {
  const { color, moduleTone } = useTheme();
  const st = useThemedStyles(createStyles);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [range, setRange] = useState<HistoryRange>(7);
  const [query, setQuery] = useState('');
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [trainingFilter, setTrainingFilter] = useState<TrainingHistoryFilter>('all');
  const [selectedAction, setSelectedAction] = useState<string | null>(null);
  const [limit, setLimit] = useState(HISTORY_PAGE_SIZE);
  const [segmentWidth, setSegmentWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [today, setToday] = useState(localDate);
  const scroll = useRef<ScrollView>(null);
  const index = HISTORY_KINDS.indexOf(kind);
  const slide = useSpring(index);
  const segmentItemWidth = Math.max(0, (segmentWidth - 8) / 3);
  const tone = moduleTone[kind];
  const copy = kindCopy[kind];
  const wide = contentWidth >= 680;

  useEffect(() => {
    setKind(initialKind);
    setQuery(''); setOnlyIncomplete(false); setTrainingFilter('all'); setSelectedAction(null); setLimit(HISTORY_PAGE_SIZE);
  }, [initialKind]);

  useEffect(() => {
    const refresh = () => setToday(localDate());
    const timer = setInterval(refresh, 60000);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);

  const ranged = useMemo(() => ({
    meal: sortHistory(data.meals.filter((record) => inHistoryRange(record, range, today))),
    training: sortHistory(data.trainings.filter((record) => inHistoryRange(record, range, today))),
    sleep: sortHistory(data.sleeps.filter((record) => inHistoryRange(record, range, today))),
  }), [data.meals, data.trainings, data.sleeps, range, today]);
  const counts = { meal: data.meals.length, training: data.trainings.length, sleep: data.sleeps.length };
  const nutritionStats = useMemo(() => mealHistoryStats(ranged.meal), [ranged.meal]);
  const actions = useMemo(() => trainingActionOptions(ranged.training), [ranged.training]);

  // A removed action or a new date window must not strand the list behind an invisible chip.
  useEffect(() => {
    if (selectedAction && !actions.some((action) => action.key === selectedAction)) {
      setSelectedAction(null); setLimit(HISTORY_PAGE_SIZE);
    }
  }, [actions, selectedAction]);

  const filtered = useMemo<HistoryRecord[]>(() => {
    const records: HistoryRecord[] = ranged[kind];
    return records.filter((record) => {
      if (!historyMatchesSearch(record, query)) return false;
      if (record.type === 'meal') return !onlyIncomplete || historyMealNutrition(record).needsAttention;
      if (record.type === 'training') {
        const mode = record.mode === 'cardio' ? 'cardio' : 'strength';
        return (trainingFilter === 'all' || mode === trainingFilter) && trainingMatchesAction(record, selectedAction);
      }
      return true;
    });
  }, [ranged, kind, query, onlyIncomplete, trainingFilter, selectedAction]);
  const shown = filtered.slice(0, limit);
  const groups = groupHistory(shown);
  const hasFilters = Boolean(query.trim() || (kind === 'meal' && onlyIncomplete) || (kind === 'training' && (trainingFilter !== 'all' || selectedAction)));
  const resetFilters = () => {
    setQuery(''); setOnlyIncomplete(false); setTrainingFilter('all'); setSelectedAction(null); setLimit(HISTORY_PAGE_SIZE);
  };
  const chooseModule = (next: Kind) => {
    if (next === kind) return;
    setKind(next); resetFilters(); scroll.current?.scrollTo({ y: 0, animated: true });
  };
  const chooseRange = (next: HistoryRange) => { setRange(next); setLimit(HISTORY_PAGE_SIZE); };
  const chooseTrainingFilter = (next: TrainingHistoryFilter) => {
    setTrainingFilter(next); setLimit(HISTORY_PAGE_SIZE);
    if (next === 'cardio') setSelectedAction(null);
  };

  return <ScrollView
    ref={scroll} testID={moduleHistoryTestIds.root} style={st.root}
    contentContainerStyle={[contentStyle, st.screen]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
  >
    <View onLayout={(event) => setContentWidth(event.nativeEvent.layout.width)} style={st.body}>
      <Reveal index={0}>
        <View style={st.topRow}>
          <PressScale testID={moduleHistoryTestIds.back} accessibilityRole="button" accessibilityLabel={`返回${backLabel}`}
            onPress={onBack} style={st.back}>
            <Ionicons name="chevron-back" size={17} color={color.ink} /><Text style={st.backText} numberOfLines={1}>{backLabel}</Text>
          </PressScale>
          <PressScale testID={moduleHistoryTestIds.quickRecord} accessibilityRole="button" accessibilityLabel={`快速记录${tone.name}`}
            onPress={() => onOpen(kind)} style={[st.quickRecord, { backgroundColor: tone.tint }]}>
            <Ionicons name="add" size={17} color={tone.text} /><Text style={[st.quickText, { color: tone.text }]}>记{tone.name}</Text>
          </PressScale>
        </View>
        <View style={st.titleBlock}>
          <Text style={st.cap}>DAILY PROTOCOL / {copy.cap}</Text>
          <Text style={st.title}>{copy.title}<Text style={[st.titlePeriod, { color: tone.hue }]}>.</Text></Text>
          <Text style={st.intro}>{copy.intro}</Text>
        </View>
      </Reveal>

      <Reveal index={1}>
        <View testID={moduleHistoryTestIds.modules} accessibilityRole="tablist" style={st.moduleSwitch}
          onLayout={(event) => setSegmentWidth(event.nativeEvent.layout.width)}>
          {segmentItemWidth > 0 && <Animated.View pointerEvents="none" style={[st.indicator, {
            width: segmentItemWidth,
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, segmentItemWidth] }) }],
          }]} />}
          {HISTORY_KINDS.map((key) => <PressScale key={key} testID={moduleHistoryTestIds.module(key)} accessibilityRole="tab"
            accessibilityLabel={`${moduleTone[key].name}历史，${counts[key]}条记录`} accessibilityState={{ selected: key === kind }} aria-selected={key === kind}
            onPress={() => chooseModule(key)} style={st.moduleItem} scaleTo={0.98}>
            <View style={[st.moduleDot, { backgroundColor: moduleTone[key].hue }]} />
            <Text style={[st.moduleText, key === kind && st.moduleTextOn]}>{moduleTone[key].name}</Text>
            <Text style={[st.moduleCount, key === kind && st.moduleTextOn]}>{counts[key]}</Text>
          </PressScale>)}
        </View>
      </Reveal>

      <Reveal index={2}>
        <View style={st.rangeRow}>
          <Text style={st.rangeCaption}>记录区间</Text>
          <View accessibilityRole="tablist" style={st.ranges}>
            {RANGE_OPTIONS.map((option) => <PressScale key={option} testID={moduleHistoryTestIds.range(option)}
              accessibilityRole="tab" accessibilityLabel={rangeLabel(option)} accessibilityState={{ selected: range === option }} aria-selected={range === option}
              onPress={() => chooseRange(option)} style={[st.rangeOption, range === option && st.rangeOn]} scaleTo={0.97}>
              <Text style={[st.rangeText, range === option && st.rangeTextOn]}>{rangeLabel(option)}</Text>
            </PressScale>)}
          </View>
        </View>
      </Reveal>

      <Reveal key={`${kind}-hero`} index={2}>
        {kind === 'meal' ? <MealHistoryHero meals={ranged.meal} calorieTarget={data.profile.calorieTarget} />
          : kind === 'training' ? <TrainingHistoryHero trainings={ranged.training} />
            : <SleepHistoryHero sleeps={ranged.sleep} />}
      </Reveal>

      <Reveal index={3}>
        <View style={st.listTools}>
          <View style={st.listHeading}>
            <Text style={st.listTitle}>{rangeLabel(range)}的{tone.name}记录</Text>
            <Text style={st.listScope}>下方筛选仅影响记录列表</Text>
          </View>
          <View style={st.searchRow}>
            <Ionicons name="search-outline" size={17} color={color.inkFaint} />
            <TextInput testID={moduleHistoryTestIds.search} accessibilityLabel={copy.search} placeholder={copy.search}
              placeholderTextColor={color.placeholder} value={query} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
              onChangeText={(value) => { setQuery(value); setLimit(HISTORY_PAGE_SIZE); }} style={st.searchInput} />
            {query.length > 0 && <PressScale testID={moduleHistoryTestIds.clearSearch} accessibilityRole="button" accessibilityLabel="清空搜索"
              onPress={() => { setQuery(''); setLimit(HISTORY_PAGE_SIZE); }} style={st.clearSearch}>
              <Ionicons name="close-circle" size={17} color={color.inkFaint} />
            </PressScale>}
          </View>
          {kind === 'meal' && <PressScale testID={moduleHistoryTestIds.incomplete} accessibilityRole="checkbox"
            accessibilityLabel={`只看待补量或营养不完整，${nutritionStats.incompleteMeals}餐`} accessibilityState={{ checked: onlyIncomplete }} aria-checked={onlyIncomplete}
            onPress={() => { setOnlyIncomplete((value) => !value); setLimit(HISTORY_PAGE_SIZE); }}
            style={[st.incompleteToggle, onlyIncomplete && { borderColor: color.meal, backgroundColor: color.mealTint }]}>
            <Ionicons name={onlyIncomplete ? 'checkbox' : 'square-outline'} size={17} color={onlyIncomplete ? color.mealText : color.inkSoft} />
            <Text style={[st.toggleText, onlyIncomplete && { color: color.mealText }]}>只看待补量 / 营养不完整</Text>
            <Text style={st.toggleCount}>{nutritionStats.incompleteMeals}</Text>
          </PressScale>}
          {kind === 'training' && <>
            <View style={st.trainingFilters}>
              {(['all', 'strength', 'cardio'] as const).map((filter) => <PressScale key={filter} testID={moduleHistoryTestIds.trainingFilter(filter)}
                accessibilityRole="button" accessibilityLabel={filter === 'all' ? '全部训练' : filter === 'strength' ? '力量训练' : '有氧训练'}
                accessibilityState={{ selected: trainingFilter === filter }} onPress={() => chooseTrainingFilter(filter)}
                style={[st.trainingFilter, trainingFilter === filter && { backgroundColor: color.trainingTint, borderColor: color.training }]}>
                <Text style={[st.trainingFilterText, trainingFilter === filter && { color: color.trainingText }]}>{filter === 'all' ? '全部训练' : filter === 'strength' ? '力量' : '有氧'}</Text>
              </PressScale>)}
            </View>
            {trainingFilter !== 'cardio' && actions.length > 0 && <View style={st.actionPicker}>
              <Text style={st.actionCaption}>按动作查看 · 点选后展开历史表现</Text>
              <ScrollView testID={moduleHistoryTestIds.actionChips} horizontal showsHorizontalScrollIndicator={false}
                contentContainerStyle={st.actionChips} style={st.actionScroll}>
                <PressScale testID={moduleHistoryTestIds.clearAction} accessibilityRole="button" accessibilityLabel="全部动作"
                  accessibilityState={{ selected: !selectedAction }} onPress={() => { setSelectedAction(null); setLimit(HISTORY_PAGE_SIZE); }}
                  style={[st.actionChip, !selectedAction && st.actionChipOn]}>
                  <Text style={[st.actionChipText, !selectedAction && { color: color.onInk }]}>全部动作</Text>
                </PressScale>
                {actions.map((action) => <PressScale key={action.key} testID={moduleHistoryTestIds.action(action.key)} accessibilityRole="button"
                  accessibilityLabel={`查看动作：${action.name}，${action.sessions}次`} accessibilityState={{ selected: selectedAction === action.key }}
                  onPress={() => { setSelectedAction(action.key === selectedAction ? null : action.key); setLimit(HISTORY_PAGE_SIZE); }}
                  style={[st.actionChip, selectedAction === action.key && { borderColor: color.training, backgroundColor: color.trainingTint }]}>
                  <Text style={[st.actionChipText, selectedAction === action.key && { color: color.trainingText }]}>{action.name}</Text>
                  <Text style={st.actionChipCount}>{action.sessions}</Text>
                </PressScale>)}
              </ScrollView>
            </View>}
          </>}
        </View>
      </Reveal>

      {kind === 'training' && selectedAction && <Reveal key={`insight-${selectedAction}`} index={0}>
        <TrainingActionInsight action={selectedAction} trainings={ranged.training} history={data.trainings} />
      </Reveal>}

      <View style={st.resultsRow}>
        <Text testID={moduleHistoryTestIds.results} accessibilityLiveRegion="polite" style={st.resultsText}>
          {filtered.length} {copy.unit}{shown.length < filtered.length ? ` · 已显示 ${shown.length}` : ''}
        </Text>
        {hasFilters && <PressScale testID={moduleHistoryTestIds.resetFilters} accessibilityRole="button" accessibilityLabel="清除列表筛选" onPress={resetFilters} style={st.resetButton}>
          <Ionicons name="refresh-outline" size={12} color={color.inkSoft} /><Text style={st.resetText}>清除筛选</Text>
        </PressScale>}
      </View>

      <View testID={moduleHistoryTestIds.list} style={st.list}>
        {groups.length > 0 ? groups.map(([date, records], groupIndex) => <Reveal key={`${kind}-${date}`} index={Math.min(groupIndex, 3)}>
          <View testID={moduleHistoryTestIds.group(date)} style={st.group}>
            <View style={st.groupHeading}>
              <View style={[st.groupDot, { backgroundColor: tone.hue }]} />
              <Text style={st.groupTitle}>{groupHeading(date, today)}</Text>
              <View style={st.groupRule} />
              <Text style={st.groupCount}>{records.length} {copy.unit}</Text>
            </View>
            <View style={[st.cardGrid, wide && st.cardGridWide]}>
              {records.map((record) => <View key={`${record.type}-${record.id}`} style={[st.cardSlot, wide && st.cardSlotWide]}>
                {record.type === 'meal' ? <HistoryMealCard record={record} backgroundJob={backgroundMeals?.[record.id]} onRetryBackground={onRetryBackgroundMeal ? () => onRetryBackgroundMeal(record.id) : undefined} onCancelBackground={onCancelBackgroundMeal ? () => onCancelBackgroundMeal(record.id) : undefined} onEdit={() => onEdit('meal', record.id)} onDelete={() => onDelete('meal', record.id)} onAi={() => onAi(record.id)} />
                  : record.type === 'training' ? <HistoryTrainingCard record={record} history={data.trainings} selectedAction={selectedAction} onEdit={() => onEdit('training', record.id)} onDelete={() => onDelete('training', record.id)} />
                    : <HistorySleepCard record={record} onEdit={() => onEdit('sleep', record.id)} onDelete={() => onDelete('sleep', record.id)} />}
              </View>)}
            </View>
          </View>
        </Reveal>) : <Reveal key={`empty-${kind}`} index={0}>
          <View testID={moduleHistoryTestIds.empty} style={st.empty}>
            <View style={[st.emptyIcon, { backgroundColor: tone.tint }]}><Ionicons name={hasFilters ? 'search-outline' : tone.icon} size={25} color={tone.text} /></View>
            <Text style={st.emptyTitle}>{hasFilters ? '没有匹配的记录' : counts[kind] === 0 ? `还没有${tone.name}记录` : '这个区间还没有记录'}</Text>
            <Text style={st.emptyText}>{hasFilters ? '试试其他关键词，或清除筛选再看。' : counts[kind] > 0 ? '可以切换到更长的区间，回看之前的记录。' : `记下第一${kind === 'meal' ? '餐' : kind === 'training' ? '次训练' : '晚睡眠'}，开始积累自己的日常。`}</Text>
            <PressScale accessibilityRole="button" accessibilityLabel={hasFilters ? '清除筛选' : counts[kind] > 0 && range !== 'all' ? '查看全部记录' : `记录${tone.name}`}
              onPress={() => hasFilters ? resetFilters() : counts[kind] > 0 && range !== 'all' ? chooseRange('all') : onOpen(kind)}
              style={[st.emptyAction, { backgroundColor: tone.tint }]}>
              <Text style={[st.emptyActionText, { color: tone.text }]}>{hasFilters ? '清除筛选' : counts[kind] > 0 && range !== 'all' ? '查看全部记录' : `记${tone.name}`}</Text>
            </PressScale>
          </View>
        </Reveal>}
      </View>

      {shown.length < filtered.length && <PressScale testID={moduleHistoryTestIds.loadMore} accessibilityRole="button"
        accessibilityLabel={`加载更多记录，剩余 ${filtered.length - shown.length} 条`} onPress={() => setLimit((value) => value + HISTORY_PAGE_SIZE)} style={st.loadMore}>
        <Text style={st.loadMoreText}>再看 {Math.min(HISTORY_PAGE_SIZE, filtered.length - shown.length)} 条记录</Text>
        <Ionicons name="chevron-down" size={15} color={color.ink} />
      </PressScale>}
      {filtered.length > 0 && shown.length >= filtered.length && <Text style={st.endLabel}>已显示这个区间的全部{hasFilters ? '匹配' : ''}记录</Text>}
    </View>
  </ScrollView>;
}

const createStyles = ({ color, type }: ThemeTokens) => StyleSheet.create({
  root: { flex: 1, backgroundColor: color.paper },
  screen: { gap: 0 },
  body: { gap: 16, width: '100%', minWidth: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 42, maxWidth: '60%', paddingRight: 12, marginLeft: -4 },
  backText: { color: color.ink, fontSize: 12, lineHeight: 18, fontWeight: '600', flexShrink: 1 },
  quickRecord: { minHeight: 40, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 20 },
  quickText: { fontSize: 12, lineHeight: 18, fontWeight: '700' },
  titleBlock: { marginTop: 16, gap: 7 },
  cap: { ...type.cap, fontSize: 8.5, letterSpacing: 1.1 },
  title: { color: color.ink, fontSize: 31, lineHeight: 40, letterSpacing: -0.9, fontWeight: '800' },
  titlePeriod: { fontSize: 38 },
  intro: { color: color.inkSoft, fontSize: 12, lineHeight: 20 },
  moduleSwitch: { backgroundColor: color.sunken, padding: 4, borderRadius: 14, flexDirection: 'row', position: 'relative' },
  indicator: { position: 'absolute', left: 4, top: 4, bottom: 4, backgroundColor: color.ink, borderRadius: 11 },
  moduleItem: { flex: 1, minWidth: 0, minHeight: 43, gap: 6, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', borderRadius: 11 },
  moduleDot: { width: 6, height: 6, borderRadius: 2 },
  moduleText: { fontSize: 12, lineHeight: 18, fontWeight: '700', color: color.inkSoft },
  moduleTextOn: { color: color.onInk },
  moduleCount: { fontSize: 10, lineHeight: 17, color: color.inkFaint, ...type.numeric },
  rangeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rangeCaption: { color: color.inkFaint, fontSize: 10, fontWeight: '600' },
  ranges: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rangeOption: { minHeight: 36, paddingHorizontal: 11, justifyContent: 'center', borderRadius: 9, borderWidth: 1, borderColor: 'transparent' },
  rangeOn: { backgroundColor: color.surface, borderColor: color.lineStrong },
  rangeText: { fontSize: 11, color: color.inkSoft, lineHeight: 17 },
  rangeTextOn: { color: color.ink, fontWeight: '700' },
  listTools: { gap: 12, marginTop: 6 },
  listHeading: { gap: 4 },
  listTitle: { color: color.ink, fontSize: 16, lineHeight: 23, fontWeight: '700' },
  listScope: { color: color.inkFaint, fontSize: 10, lineHeight: 16 },
  searchRow: { borderRadius: 12, borderWidth: 1, borderColor: color.lineStrong, backgroundColor: color.surface, paddingLeft: 13, flexDirection: 'row', alignItems: 'center', minHeight: 46, gap: 9 },
  searchInput: { color: color.ink, fontSize: 13, lineHeight: 20, minHeight: 44, flex: 1, minWidth: 0, paddingVertical: 10, paddingRight: 12 },
  clearSearch: { width: 40, height: 44, justifyContent: 'center', alignItems: 'center' },
  incompleteToggle: { minHeight: 40, paddingVertical: 7, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', borderWidth: 1, borderColor: color.line, backgroundColor: color.surface, borderRadius: 10 },
  toggleText: { color: color.inkSoft, fontSize: 11, fontWeight: '600' },
  toggleCount: { color: color.inkSoft, fontSize: 10, marginLeft: 3, ...type.numeric },
  trainingFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  trainingFilter: { minHeight: 37, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 9, borderWidth: 1, borderColor: color.line, backgroundColor: color.surface },
  trainingFilterText: { color: color.inkSoft, fontSize: 11, fontWeight: '600' },
  actionPicker: { gap: 7 },
  actionCaption: { fontSize: 10, lineHeight: 16, color: color.inkFaint },
  actionScroll: { flexGrow: 0, width: '100%' },
  actionChips: { gap: 7, paddingBottom: 4, paddingRight: 12 },
  actionChip: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, borderWidth: 1, borderColor: color.line, borderRadius: 19, backgroundColor: color.surface },
  actionChipOn: { backgroundColor: color.ink, borderColor: color.ink },
  actionChipText: { fontSize: 11, lineHeight: 17, fontWeight: '600', color: color.inkSoft },
  actionChipCount: { fontSize: 9, color: color.inkSoft, ...type.numeric },
  resultsRow: { minHeight: 32, marginTop: -2, marginBottom: -6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  resultsText: { fontSize: 11, color: color.inkSoft, ...type.numeric },
  resetButton: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 4 },
  resetText: { color: color.inkSoft, fontSize: 10 },
  list: { gap: 21 },
  group: { gap: 10 },
  groupHeading: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 24 },
  groupDot: { width: 5, height: 5, borderRadius: 2 },
  groupTitle: { fontSize: 11, lineHeight: 17, fontWeight: '700', color: color.ink, flexShrink: 1 },
  groupRule: { flex: 1, height: 1, backgroundColor: color.line },
  groupCount: { fontSize: 9, color: color.inkFaint, ...type.numeric },
  cardGrid: { gap: 12 },
  cardGridWide: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 12, rowGap: 12 },
  cardSlot: { minWidth: 0 },
  cardSlotWide: { width: '48.9%', flexGrow: 1, flexBasis: '48%', maxWidth: '100%' },
  empty: { borderRadius: 18, borderWidth: 1, borderColor: color.line, backgroundColor: color.surface, paddingHorizontal: 22, paddingVertical: 30, alignItems: 'center', gap: 9 },
  emptyIcon: { width: 54, height: 54, borderRadius: 17, justifyContent: 'center', alignItems: 'center', marginBottom: 4 },
  emptyTitle: { fontSize: 16, lineHeight: 23, color: color.ink, fontWeight: '700', textAlign: 'center' },
  emptyText: { fontSize: 12, lineHeight: 20, textAlign: 'center', color: color.inkSoft, maxWidth: 320 },
  emptyAction: { minHeight: 40, paddingHorizontal: 18, borderRadius: 20, justifyContent: 'center', marginTop: 7 },
  emptyActionText: { fontSize: 12, fontWeight: '700' },
  loadMore: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: color.surface, borderRadius: 12, borderWidth: 1, borderColor: color.lineStrong },
  loadMoreText: { color: color.ink, fontSize: 12, fontWeight: '700' },
  endLabel: { color: color.inkFaint, fontSize: 10, lineHeight: 18, textAlign: 'center', paddingVertical: 7 },
});
