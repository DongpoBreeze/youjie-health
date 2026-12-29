import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { removeAiSummary } from '../src/domain';
import { emptyData, type DailySummary, type TrainingRecord } from '../src/types';
import ts from 'typescript';

const at = '2026-12-29T12:00:00.000Z';

function loadBodyweightRecognizer(): (name: string) => boolean {
  const path = new URL('../src/ui/training-form.tsx', import.meta.url);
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
