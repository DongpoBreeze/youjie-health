import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { legacyMealPromptCatalog } from '../server/legacy-nutrition/dataset.mjs';
import { mealRecognitionInstructions } from '../shared/nutrition.mjs';

const { foods, categoryIds } = legacyMealPromptCatalog();

test('latency control prompt is byte-identical to the frozen original A/B experiment', () => {
  const text = mealRecognitionInstructions('whole', foods, categoryIds, 'current');
  assert.equal(createHash('sha256').update(text).digest('hex'), 'b441849fae9f4d77c14ba45873a4f16debed46f5f4e128e7a97dd0444b7cf9ae');
  assert.equal(mealRecognitionInstructions('whole', foods, categoryIds),
    mealRecognitionInstructions('whole', [], [], 'frontend'));
});

test('concise requests retain the same schema, catalogue and stage task for a controlled experiment', () => {
  for (const stage of ['whole', 'crop_review', 'final_merge'] as const) {
    const original = mealRecognitionInstructions(stage, foods, categoryIds, 'current');
    const concise = mealRecognitionInstructions(stage, foods, categoryIds, 'concise');
    const schema = (text: string) => text.match(/只返回严格 JSON ([\s\S]+?)。/)?.[1];
    assert.equal(schema(concise), schema(original));
    assert.equal(concise.slice(0, concise.indexOf('只返回严格')), original.slice(0, original.indexOf('只返回严格')));
    const directory = JSON.stringify(foods.map(({ id, label, aliases, preparation }) => [id, label, aliases ?? [], preparation]));
    assert.ok(concise.includes(directory));
    assert.ok(concise.includes(JSON.stringify(categoryIds)));
    assert.ok(concise.length < original.length);
  }
  assert.throws(() => mealRecognitionInstructions('whole', [], [], 'invalid' as 'current'), /Invalid meal prompt profile/);
});
