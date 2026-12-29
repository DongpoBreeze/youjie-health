import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { removeAiSummary } from '../src/domain';
import { emptyData, type DailySummary, type TrainingRecord } from '../src/types';
import type { ToastProps } from '../src/ui/toast';
import ts from 'typescript';

const at = '2026-12-29T12:00:00.000Z';

function loadBodyweightRecognizer(): (name: string) => boolean {
  const path = new URL('../src/ui/training-form-state.ts', import.meta.url);
  const text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path.pathname, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = new Set(['exerciseKey', 'defaultBodyweightExercises', 'isDefaultBodyweightExercise']);
  const declarations = source.statements.filter((statement) => {
    if (ts.isFunctionDeclaration(statement)) return statement.name?.text === 'isDefaultBodyweightExercise';
    if (!ts.isVariableStatement(statement)) return false;
    return statement.declarationList.declarations.some((declaration) =>
      ts.isIdentifier(declaration.name) && names.has(declaration.name.text));
  }).map((statement) => text.slice(statement.getStart(source), statement.end));
  assert.equal(declarations.length, 3, 'load the production pure helper without evaluating React Native UI imports');
  const output = ts.transpileModule(`${declarations.join('\n')}\nexport { isDefaultBodyweightExercise };`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const loaded = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', output)(loaded, loaded.exports);
  return loaded.exports.isDefaultBodyweightExercise as (name: string) => boolean;
}

const isDefaultBodyweightExercise = loadBodyweightRecognizer();

function summary(id: string, source: 'ai' | 'local', date = '2026-12-29'): DailySummary {
  return {
    id,
    date,
    source,
    markdown: `${source} summary ${id}`,
    sourceVersion: 3,
    status: 'current',
    createdAt: at,
  };
}

function training(): TrainingRecord {
  return {
    id: 'training-to-keep',
    type: 'training',
    createdAt: at,
    occurredAt: at,
    timezone: 'Asia/Shanghai',
    mode: 'strength',
    exercise: '卧推',
    sets: [{ reps: 8, weight: 40, unit: 'kg' }],
    note: '原始训练记录',
    pain: 'unknown',
    controlled: 'unknown',
    rir: 'unknown',
  };
}

test('removeAiSummary deletes only the requested AI version and leaves local summaries and records intact', () => {
  const local = summary('local-1', 'local');
  const remove = summary('ai-remove', 'ai');
  const keep = summary('ai-keep', 'ai', '2026-12-28');
  const record = training();
  const data = { ...emptyData(), sourceVersion: 3, trainings: [record], summaries: [local, remove, keep] };

  const result = removeAiSummary(data, remove.id);

  assert.deepEqual(result.summaries, [local, keep]);
  assert.deepEqual(data.summaries, [local, remove, keep], 'the source snapshot is not mutated');
  assert.strictEqual(result.trainings, data.trainings);
  assert.strictEqual(result.trainings[0], record);
  assert.equal(result.sourceVersion, data.sourceVersion);
});

test('removeAiSummary is idempotent for a missing id', () => {
  const data = { ...emptyData(), summaries: [summary('local-1', 'local'), summary('ai-1', 'ai')] };
  assert.strictEqual(removeAiSummary(data, 'missing-summary'), data);
});

test('default bodyweight exercise recognition is specific and whitespace-tolerant', () => {
  for (const name of ['引体向上', '俯卧撑', '卷腹', '双杠臂屈伸', '仰卧起坐', '波比跳', '深蹲跳']) {
    assert.equal(isDefaultBodyweightExercise(name), true, `${name} should default to bodyweight`);
  }
  assert.equal(isDefaultBodyweightExercise(' 俯卧撑 '), true);
  for (const name of ['', '   ', '深蹲', '卧推', '负重引体向上', '平板支撑']) {
    assert.equal(isDefaultBodyweightExercise(name), false, `${JSON.stringify(name)} should remain a regular load choice`);
  }
});

type ToastElement = {
  props: Record<string, unknown>;
  children: ToastElement[];
};

function mountToast(reduceMotion: boolean) {
  const path = new URL('../src/ui/toast.tsx', import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, esModuleInterop: true,
    },
    fileName: path.pathname,
  });
  const effects: Array<() => void | (() => void)> = [];
  const animations = { started: 0, stopped: 0 };
  const color = { success: '#2E7D4A', successTint: '#E2F3E8', trainingText: '#347567', trainingTint: '#E3F1EE' };
  const theme = { color, shadow: { card: {} } };
  const modules = new Map<string, unknown>([
    ['react', {
      createElement: (_type: unknown, props: ToastElement['props'], ...children: ToastElement[]) => ({ props, children }),
      useEffect: (effect: typeof effects[number]) => effects.push(effect),
      useRef: (current: unknown) => ({ current }),
      useState: (initial: () => unknown) => [initial()],
    }],
    ['react-native', {
      Animated: {
        View: 'animated-view',
        Value: class {
          setValue() {}
          interpolate() { return 'animated-translation'; }
        },
        spring: () => ({
          start: () => { animations.started++; },
          stop: () => { animations.stopped++; },
        }),
      },
      Platform: { OS: 'web' },
      Pressable: 'pressable', View: 'view', Text: 'text',
      StyleSheet: { create: (styles: unknown) => styles },
    }],
    ['@expo/vector-icons', { Ionicons: 'icon' }],
    ['react-native-safe-area-context', { useSafeAreaInsets: () => ({ top: 0 }) }],
    ['./theme', { radius: { card: 24, inner: 16, pill: 999 }, space: {} }],
    ['./theme-provider', { useTheme: () => theme, useThemedStyles: (factory: (tokens: typeof theme) => unknown) => factory(theme) }],
    ['./motion', { useReducedMotion: () => reduceMotion }],
  ]);
  const exports = {} as { Toast: (props: ToastProps) => ToastElement };
  new Function('exports', 'require', outputText)(exports, (name: string) => {
    assert.ok(modules.has(name), `missing test double for ${name}`);
    return modules.get(name);
  });
  const tree = exports.Toast({ message: '已保存', tone: 'success', onDismiss() {}, testID: 'app-toast' });
  const cleanups = effects.map((effect) => effect());
  return { alert: tree.children[0], animations, color, unmount: () => cleanups.forEach((cleanup) => cleanup?.()) };
}

test('success Toast uses the success palette and its final position with reduced motion', () => {
  const { alert, animations, color } = mountToast(true);
  assert.equal(alert.props.accessibilityRole, 'alert');
  const [cardStyle, entranceStyle] = alert.props.style as [Record<string, unknown>, unknown];
  assert.equal(cardStyle.borderRadius, 24);
  assert.equal(cardStyle.borderWidth, undefined);
  assert.equal(entranceStyle, false);
  assert.equal(animations.started, 0);
  const tone = alert.children[0];
  const [iconStyle, iconTint] = tone.props.style as [Record<string, unknown>, Record<string, unknown>];
  assert.equal(iconStyle.borderRadius, 16);
  assert.equal(iconTint.backgroundColor, color.successTint);
  assert.equal(tone.children[0].props.color, color.success);
});

test('Toast starts a spring with standard motion and stops it on unmount', () => {
  const { alert, animations, unmount } = mountToast(false);
  const [, animatedStyle] = alert.props.style as [unknown, Record<string, unknown>];
  assert.deepEqual(animatedStyle.transform, [{ translateY: 'animated-translation' }]);
  assert.equal(animations.started, 1);
  unmount();
  assert.equal(animations.stopped, 1);
});
