import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  formatWeight, formatWeightDelta, formatWeightNumber, formatWeightRange, isWeightDisplayUnit,
  kgToWeightUnit, parseWeightUnit, roundWeightInput, serializeWeightUnit, weightUnitBounds,
  weightUnitLabel, weightUnitToKg, weightUnitTitle, WEIGHT_DISPLAY_UNITS, WEIGHT_UNIT_KEY,
  type WeightDisplayUnit,
} from '../src/weight-unit';
import {
  AI_CONSENT_KEY, clearAiConsentHosts, DEFAULT_AI_CONSENT, needsAiConsent, normalizeConsentHost,
  parseAiConsent, rememberAiConsentHost, serializeAiConsent, setAiConsentAskEveryTime,
} from '../src/ai-consent';
import {
  AI_PROVIDER_PRESETS, DEFAULT_AI_URL_PLACEHOLDER, matchAiProviderPreset,
} from '../src/ai-presets';

test('last backup export time is a separate preference and malformed timestamps safely return null', async () => {
  const source = await readFile(new URL('../src/ui/preferences-provider.tsx', import.meta.url), 'utf8');
  assert.match(source, /LAST_EXPORTED_AT_KEY\s*=\s*"@health-compass\/last-exported-at-v1"/);
  assert.match(source, /export function parseLastExportedAt\(value: string \| null\): string \| null/);
  assert.match(source, /Number\.isFinite\(Date\.parse\(value\)\)/);
  assert.match(source, /day <= daysInMonth\[month - 1\]/);
  assert.match(source, /if \(parseLastExportedAt\(at\) === null\)/);
  assert.match(source, /readStored\(LAST_EXPORTED_AT_KEY\)/);
  assert.match(source, /setLastExportedAt: \(at: string\) => Promise<"saved" \| "session-only">/);
  assert.doesNotMatch(source, /LAST_EXPORTED_AT_KEY[^\n]*(?:backup|AppData)/i);
});

test('weight-unit preference validates versioned values and safely falls back to kilograms', () => {
  assert.equal(WEIGHT_UNIT_KEY, '@health-compass/weight-unit-v1');
  assert.deepEqual(WEIGHT_DISPLAY_UNITS, ['kg', 'jin', 'lb']);
  assert.equal(parseWeightUnit(null), 'kg');
  assert.equal(parseWeightUnit(JSON.stringify({ version: 1, unit: 'jin' })), 'jin');
  assert.equal(parseWeightUnit(JSON.stringify({ version: 1, unit: 'lb' })), 'lb');
  for (const raw of [
    '', '{broken', 'null', '[]', '"jin"',
    JSON.stringify({ version: 2, unit: 'jin' }),
    JSON.stringify({ version: 1, unit: 'stone' }),
    JSON.stringify({ version: 1, unit: null }),
  ]) assert.equal(parseWeightUnit(raw), 'kg', `unexpected parse result for ${raw}`);
  assert.equal(isWeightDisplayUnit('kg'), true);
  assert.equal(isWeightDisplayUnit('jin'), true);
  assert.equal(isWeightDisplayUnit('lb'), true);
  assert.equal(isWeightDisplayUnit('KG'), false);
  assert.equal(isWeightDisplayUnit(null), false);
});

test('weight-unit serialization, labels, conversion and display formatting round-trip', () => {
  for (const unit of WEIGHT_DISPLAY_UNITS) {
    assert.equal(parseWeightUnit(serializeWeightUnit(unit)), unit);
    assert.equal(typeof weightUnitLabel(unit), 'string');
  }
  assert.equal(serializeWeightUnit('lb'), '{"version":1,"unit":"lb"}');
  assert.throws(() => serializeWeightUnit('stone' as WeightDisplayUnit), /有效的体重单位/);
  assert.equal(weightUnitLabel('jin'), '斤');
  assert.equal(weightUnitTitle('kg'), '公斤 (kg)');
  assert.equal(weightUnitTitle('jin'), '斤 (0.5 kg)');
  assert.equal(weightUnitTitle('lb'), '磅 (lb)');
  assert.equal(kgToWeightUnit(60, 'jin'), 120);
  assert.equal(weightUnitToKg(120, 'jin'), 60);
  assert.equal(kgToWeightUnit(10, 'lb'), 22.0462262185);
  assert.equal(weightUnitToKg(22.0462262185, 'lb'), 10);
  assert.equal(kgToWeightUnit(60, 'kg'), 60);
  assert.equal(weightUnitToKg(60, 'kg'), 60);
  assert.equal(roundWeightInput(12.345), 12.35);
  assert.equal(formatWeightNumber(60, 'kg'), '60');
  assert.equal(formatWeightNumber(60, 'jin'), '120');
  assert.equal(formatWeightNumber(60, 'lb'), '132.3');
  assert.equal(formatWeightNumber(60, 'lb', 2), '132.28');
  assert.equal(formatWeight(60, 'jin'), '120 斤');
  assert.deepEqual(weightUnitBounds('kg'), { min: 20, max: 300 });
  assert.deepEqual(weightUnitBounds('jin'), { min: 40, max: 600 });
  assert.deepEqual(weightUnitBounds('lb'), { min: 44.1, max: 661.4 });
});

test('weight deltas and ranges are expressed in the selected display unit', () => {
  assert.equal(formatWeightDelta(0.5, 'jin'), '+1.0 斤');
  assert.equal(formatWeightDelta(-0.5, 'kg'), '-0.5 kg');
  assert.equal(formatWeightDelta(0, 'lb'), '0.0 lb');
  assert.equal(formatWeightDelta(0.001, 'kg'), '增加不足 0.01 kg');
  assert.equal(formatWeightDelta(-0.001, 'jin'), '减少不足 0.01 斤');
  assert.equal(formatWeightRange(50, 51, 'jin'), '100.0–102.0 斤');
});

test('AI consent preference normalizes, deduplicates and bounds remembered hosts', () => {
  assert.equal(AI_CONSENT_KEY, '@health-compass/ai-consent-v1');
  assert.deepEqual(DEFAULT_AI_CONSENT, { askEveryTime: false, consentedHosts: [] });
  const empty = parseAiConsent(null);
  assert.deepEqual(empty, DEFAULT_AI_CONSENT);
  assert.notEqual(empty.consentedHosts, DEFAULT_AI_CONSENT.consentedHosts);
  assert.equal(normalizeConsentHost('  Provider.Example  '), 'provider.example');

  const restored = parseAiConsent(JSON.stringify({
    version: 1,
    askEveryTime: true,
    consentedHosts: [' Example.COM ', 'example.com', '', null, 3, 'Other.Example'],
    unrelated: 'ignored',
  }));
  assert.deepEqual(restored, {
    askEveryTime: true,
    consentedHosts: ['example.com', 'other.example'],
  });
  for (const raw of ['', '{broken', 'null', '[]', JSON.stringify({ version: 2, askEveryTime: true })]) {
    assert.deepEqual(parseAiConsent(raw), DEFAULT_AI_CONSENT);
  }
  const manyHosts = Array.from({ length: 70 }, (_, index) => `host-${index}.example`);
  assert.equal(parseAiConsent(JSON.stringify({ version: 1, consentedHosts: manyHosts })).consentedHosts.length, 64);
});

test('AI consent decisions and immutable host updates use normalized provider hosts', () => {
  const initial = parseAiConsent(null);
  assert.equal(needsAiConsent(initial, 'Provider.Example'), true);
  const remembered = rememberAiConsentHost(initial, ' Provider.Example ');
  assert.deepEqual(remembered.consentedHosts, ['provider.example']);
  assert.equal(initial.consentedHosts.length, 0);
  assert.equal(needsAiConsent(remembered, 'PROVIDER.EXAMPLE'), false);
  assert.equal(rememberAiConsentHost(remembered, 'provider.example'), remembered);
  assert.equal(needsAiConsent(remembered, ' '), true);

  const alwaysAsk = setAiConsentAskEveryTime(remembered, true);
  assert.equal(needsAiConsent(alwaysAsk, 'provider.example'), true);
  assert.equal(remembered.askEveryTime, false);
  assert.deepEqual(clearAiConsentHosts(alwaysAsk), { askEveryTime: true, consentedHosts: [] });
  assert.deepEqual(parseAiConsent(serializeAiConsent({
    askEveryTime: false,
    consentedHosts: [' A.example ', 'a.example', 'B.example'],
  })), { askEveryTime: false, consentedHosts: ['a.example', 'b.example'] });
  const full = {
    askEveryTime: false,
    consentedHosts: Array.from({ length: 64 }, (_, index) => `seed-${index}.example`),
  };
  const capped = rememberAiConsentHost(full, 'last.example');
  assert.equal(capped.consentedHosts.length, 64);
  assert.equal(capped.consentedHosts.includes('seed-0.example'), false);
  assert.equal(capped.consentedHosts.at(-1), 'last.example');
});

test('AI provider presets contain expected built-in connection defaults', () => {
  assert.equal(DEFAULT_AI_URL_PLACEHOLDER, 'https://api.openai.com/v1');
  const openAi = AI_PROVIDER_PRESETS.find((preset) => preset.id === 'openai');
  const siliconflow = AI_PROVIDER_PRESETS.find((preset) => preset.id === 'siliconflow');
  assert.deepEqual(openAi && { baseUrl: openAi.baseUrl, protocol: openAi.protocol }, {
    baseUrl: 'https://api.openai.com/v1', protocol: 'responses',
  });
  assert.deepEqual(siliconflow && { baseUrl: siliconflow.baseUrl, protocol: siliconflow.protocol }, {
    baseUrl: 'https://api.siliconflow.cn/v1', protocol: 'chat_completions',
  });
  assert.equal(new Set(AI_PROVIDER_PRESETS.map((preset) => preset.id)).size, AI_PROVIDER_PRESETS.length);
  assert.ok(AI_PROVIDER_PRESETS.every((preset) => preset.label && preset.hint));
});

test('AI provider preset matching trims trailing slashes and prefers a matching protocol', () => {
  const openAi = AI_PROVIDER_PRESETS.find((preset) => preset.id === 'openai')!;
  const siliconflow = AI_PROVIDER_PRESETS.find((preset) => preset.id === 'siliconflow')!;
  assert.equal(matchAiProviderPreset(' HTTPS://API.OPENAI.COM/V1/// ', 'responses'), openAi);
  assert.equal(matchAiProviderPreset('https://api.siliconflow.cn/v1/', 'chat_completions'), siliconflow);
  assert.equal(matchAiProviderPreset(siliconflow.baseUrl, 'responses'), siliconflow);
  assert.equal(matchAiProviderPreset('', 'responses'), null);
  assert.equal(matchAiProviderPreset('https://custom.example/v1'), null);
});

test('only the Zhipu preset has a Web CORS restriction', () => {
  const limitedPresets = AI_PROVIDER_PRESETS.filter((preset) => preset.webCorsLimited);
  assert.deepEqual(limitedPresets.map((preset) => preset.id), ['zhipu']);
  assert.equal(AI_PROVIDER_PRESETS.length - limitedPresets.length, 5);
  assert.equal(limitedPresets[0]?.webCorsLimited, true);
  assert.match(limitedPresets[0]?.webNote ?? '', /支持跨域的代理地址/);
});
