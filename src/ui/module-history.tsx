import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { localDate } from '../domain';
import type { AppData } from '../types';
import type { BackgroundMealJob, Kind } from './app-types';
import { ModuleIconBadge } from './atmosphere';
import { Card, SectionHeader, SegmentedControl } from './components';
import { HistoryMealCard, HistorySleepCard, HistoryTrainingCard } from './module-history-cards';
import {
  groupHistory, HISTORY_KINDS, HISTORY_PAGE_SIZE, historyMatchesSearch, historyMealNutrition, inHistoryRange,
  mealHistoryStats, sortHistory, trainingActionOptions, trainingMatchesAction,
  type HistoryRange, type HistoryRecord, type TrainingHistoryFilter,
} from './module-history-data';
import { MealHistoryHero, SleepHistoryHero, TrainingActionInsight, TrainingHistoryHero } from './module-history-heroes';
import { PressScale, Reveal } from './motion';
import { radius, space, type ThemeTokens } from './theme';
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

const rangeLabel = (range: HistoryRange) => range === 'all' ? '全部' : `近 ${range} 天`;
const rangeOptions = ([7, 30, 'all'] as const).map((value) => ({
  value, label: rangeLabel(value), testID: moduleHistoryTestIds.range(value),
}));
const kindCopy = {
  meal: { title: '饮食记录', search: '搜索餐食、菜品或备注', unit: '餐' },
  training: { title: '训练记录', search: '搜索训练、动作或备注', unit: '次' },
  sleep: { title: '睡眠记录', search: '搜索睡眠备注', unit: '条' },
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [trainingFilter, setTrainingFilter] = useState<TrainingHistoryFilter>('all');
  const [selectedAction, setSelectedAction] = useState<string | null>(null);
  const [limit, setLimit] = useState(HISTORY_PAGE_SIZE);
  const [contentWidth, setContentWidth] = useState(0);
  const [today, setToday] = useState(localDate);
  const scroll = useRef<ScrollView>(null);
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
  const nutritionStats = useMemo(() => mealHistoryStats(ranged.meal, { excludeDate: range === 'all' ? undefined : today }), [ranged.meal, range, today]);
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
  const toggleSearch = () => {
    if (searchOpen) {
      setSearchOpen(false);
      setQuery('');
      setLimit(HISTORY_PAGE_SIZE);
    } else setSearchOpen(true);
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
            onPress={() => onOpen(kind)} style={st.quickRecord}>
            <Ionicons name="add" size={17} color={color.onPrimary} /><Text style={st.quickText}>记{tone.name}</Text>
          </PressScale>
        </View>
        <Text accessibilityRole="header" style={st.title}>{copy.title}</Text>
      </Reveal>

      <Reveal index={1}>
        <SegmentedControl role="tab" testID={moduleHistoryTestIds.modules} value={kind} onChange={chooseModule}
          options={HISTORY_KINDS.map((key) => ({
            value: key, label: `${moduleTone[key].name} ${counts[key]}`, testID: moduleHistoryTestIds.module(key),
            accessibilityLabel: `${moduleTone[key].name}历史，${counts[key]}条记录`,
          }))} />
      </Reveal>

      <Reveal index={2}>
        <View style={st.rangeControl}>
          <Text style={st.rangeCaption}>记录区间</Text>
          <SegmentedControl role="tab" value={range} options={rangeOptions} onChange={chooseRange} />
        </View>
      </Reveal>

      <Reveal key={`${kind}-hero`} index={2}>
        {kind === 'meal' ? <MealHistoryHero stats={nutritionStats} calorieTarget={data.profile.calorieTarget} />
          : kind === 'training' ? <TrainingHistoryHero trainings={ranged.training} />
            : <SleepHistoryHero sleeps={ranged.sleep} />}
      </Reveal>

      <Reveal index={3}>
        <View style={st.listTools}>
          <SectionHeader title={`${rangeLabel(range)}的${tone.name}记录`} subtitle="下方筛选仅影响记录列表"
            trailing={<PressScale testID="history-search-toggle" accessibilityRole="button"
              accessibilityLabel={searchOpen ? '收起搜索' : '搜索'}
              accessibilityState={{ expanded: searchOpen }} aria-expanded={searchOpen}
              onPress={toggleSearch} style={st.searchToggle}>
              <Ionicons name="search-outline" size={19} color={color.inkSoft} />
            </PressScale>} />
          {searchOpen && <View style={st.searchRow}>
            <Ionicons name="search-outline" size={17} color={color.inkSoft} />
            <TextInput testID={moduleHistoryTestIds.search} accessibilityLabel={copy.search} placeholder={copy.search}
              placeholderTextColor={color.inkSoft} selectionColor={color.selection} value={query} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
              onChangeText={(value) => { setQuery(value); setLimit(HISTORY_PAGE_SIZE); }} style={st.searchInput} />
            {query.length > 0 && <PressScale testID={moduleHistoryTestIds.clearSearch} accessibilityRole="button" accessibilityLabel="清空搜索"
              onPress={() => { setQuery(''); setLimit(HISTORY_PAGE_SIZE); }} style={st.clearSearch}>
              <Ionicons name="close-circle" size={17} color={color.inkFaint} />
            </PressScale>}
          </View>}
          {kind === 'meal' && <PressScale testID={moduleHistoryTestIds.incomplete} accessibilityRole="checkbox"
            accessibilityLabel={`只看待补量或营养不完整，${nutritionStats.incompleteMeals}餐`} accessibilityState={{ checked: onlyIncomplete }} aria-checked={onlyIncomplete}
            onPress={() => { setOnlyIncomplete((value) => !value); setLimit(HISTORY_PAGE_SIZE); }}
            style={[st.incompleteToggle, onlyIncomplete && { borderColor: color.mealBorder, backgroundColor: tone.tint }]}>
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
                  <Text style={[st.actionChipText, !selectedAction && { color: color.onPrimaryContainer }]}>全部动作</Text>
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
          <Card testID={moduleHistoryTestIds.empty} style={st.empty}>
            {hasFilters
              ? <View style={[st.emptyIcon, { backgroundColor: tone.tint }]}><Ionicons name="search-outline" size={22} color={tone.text} /></View>
              : <ModuleIconBadge kind={kind} size={48} iconSize={24} />}
            <Text style={st.emptyTitle}>{hasFilters ? '没有匹配的记录' : counts[kind] === 0 ? `还没有${tone.name}记录` : '这个区间还没有记录'}</Text>
            <Text style={st.emptyText}>{hasFilters ? '试试其他关键词，或清除筛选再看。' : counts[kind] > 0 ? '可以切换到更长的区间，回看之前的记录。' : `记下第一${kind === 'meal' ? '餐' : kind === 'training' ? '次训练' : '晚睡眠'}，开始积累自己的日常。`}</Text>
            <PressScale accessibilityRole="button" accessibilityLabel={hasFilters ? '清除筛选' : counts[kind] > 0 && range !== 'all' ? '查看全部记录' : `记录${tone.name}`}
              onPress={() => hasFilters ? resetFilters() : counts[kind] > 0 && range !== 'all' ? chooseRange('all') : onOpen(kind)}
              style={[st.emptyAction, { backgroundColor: tone.tint }]}>
              <Text style={[st.emptyActionText, { color: tone.text }]}>{hasFilters ? '清除筛选' : counts[kind] > 0 && range !== 'all' ? '查看全部记录' : `记${tone.name}`}</Text>
            </PressScale>
          </Card>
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
  root: { flex: 1 },
  screen: { gap: 0 },
  body: { gap: 16, width: '100%', minWidth: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  back: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44, maxWidth: '60%',
    paddingLeft: space.sm, paddingRight: space.md, borderRadius: radius.pill,
    backgroundColor: color.softSurface, borderWidth: 1, borderColor: color.line,
  },
  backText: { ...type.label, flexShrink: 1 },
  quickRecord: { minHeight: 44, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radius.pill, backgroundColor: color.primary },
  quickText: { ...type.label, color: color.onPrimary },
  title: { ...type.display, marginTop: 16 },
  rangeControl: { gap: 6, maxWidth: 350 },
  rangeCaption: { ...type.small },
  listTools: { gap: 12, marginTop: 6 },
  searchToggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.input, borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface },
  searchRow: { borderRadius: radius.input, borderWidth: 1, borderColor: color.inputBorder, backgroundColor: color.glassSurface, paddingLeft: space.md, flexDirection: 'row', alignItems: 'center', minHeight: 46, gap: space.sm },
  searchInput: { ...type.body, minHeight: 44, flex: 1, minWidth: 0, paddingVertical: 10, paddingRight: 12 },
  clearSearch: { width: 40, height: 44, justifyContent: 'center', alignItems: 'center' },
  incompleteToggle: { minHeight: 44, paddingVertical: space.sm, paddingHorizontal: space.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'flex-start', borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface, borderRadius: radius.input },
  toggleText: { ...type.small, fontWeight: '600' },
  toggleCount: { ...type.small, marginLeft: 3, ...type.numeric },
  trainingFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  trainingFilter: { minHeight: 44, paddingHorizontal: space.md, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: color.line, backgroundColor: color.softSurface },
  trainingFilterText: { ...type.small, fontWeight: '600' },
  actionPicker: { gap: 7 },
  actionCaption: { ...type.small, color: color.inkFaint },
  actionScroll: { flexGrow: 0, width: '100%' },
  actionChips: { gap: 7, paddingBottom: 4, paddingRight: 12 },
  actionChip: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, borderWidth: 1, borderColor: color.line, borderRadius: radius.pill, backgroundColor: color.softSurface },
  actionChipOn: { backgroundColor: color.primaryContainer, borderColor: color.lineStrong },
  actionChipText: { ...type.small, fontWeight: '600' },
  actionChipCount: { ...type.small, ...type.numeric },
  resultsRow: { minHeight: 32, marginTop: -2, marginBottom: -6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  resultsText: { ...type.small, ...type.numeric },
  resetButton: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 4 },
  resetText: { ...type.small },
  list: { gap: 21 },
  group: { gap: 10 },
  groupHeading: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 24 },
  groupDot: { width: 5, height: 5, borderRadius: 2 },
  groupTitle: { ...type.small, fontWeight: '700', color: color.ink, flexShrink: 1 },
  groupRule: { flex: 1, height: 1, backgroundColor: color.line },
  groupCount: { ...type.small, color: color.inkFaint, ...type.numeric },
  cardGrid: { gap: 12 },
  cardGridWide: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 12, rowGap: 12 },
  cardSlot: { minWidth: 0 },
  cardSlotWide: { width: '48.9%', flexGrow: 1, flexBasis: '48%', maxWidth: '100%' },
  empty: { paddingHorizontal: space.xl, paddingVertical: space.xxl, alignItems: 'center', gap: space.sm, backgroundColor: color.glassSurface },
  emptyIcon: { width: 48, height: 48, borderRadius: radius.badge, justifyContent: 'center', alignItems: 'center' },
  emptyTitle: { ...type.heading, textAlign: 'center' },
  emptyText: { ...type.bodySoft, textAlign: 'center', maxWidth: 320 },
  emptyAction: { minHeight: 44, paddingHorizontal: space.lg, borderRadius: radius.pill, borderWidth: 1, borderColor: color.line, justifyContent: 'center', marginTop: space.sm },
  emptyActionText: { ...type.small, fontWeight: '700' },
  loadMore: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, backgroundColor: color.softSurface, borderRadius: radius.input, borderWidth: 1, borderColor: color.lineStrong },
  loadMoreText: { ...type.small, color: color.ink, fontWeight: '700' },
  endLabel: { ...type.small, color: color.inkFaint, textAlign: 'center', paddingVertical: 7 },
});
