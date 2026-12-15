import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstLetter, followsChain, lastLetter, normalizeWord, validateWordFormat } from '../src/game/wordRules.js';

test('normalizes case and whitespace', () => {
  assert.equal(normalizeWord('  ŽÁBA '), 'žába');
});

test('treats ch as a single Czech letter', () => {
  assert.equal(lastLetter('prach', 'cs'), 'ch');
  assert.equal(firstLetter('chata', 'cs'), 'ch');
  assert.ok(followsChain('prach', 'chata', 'cs'));
  assert.ok(!followsChain('prach', 'hrad', 'cs'));
  assert.ok(!followsChain('prach', 'cesta', 'cs'));
  assert.ok(!followsChain('kolotoc', 'chata', 'cs'));
});

test('ch is not special in English', () => {
  assert.equal(lastLetter('much', 'en'), 'h');
  assert.ok(followsChain('much', 'house', 'en'));
});

test('ignores diacritics when chaining', () => {
  assert.equal(lastLetter('kůň', 'cs'), 'n');
  assert.ok(followsChain('kolotoč', 'cesta', 'cs'));
  assert.ok(followsChain('pes', 'šála', 'cs'));
});

test('validates word format', () => {
  assert.equal(validateWordFormat('pes', 'cs'), null);
  assert.ok(validateWordFormat('a', 'cs'));
  assert.ok(validateWordFormat('pes1', 'cs'));
  assert.ok(validateWordFormat('two words', 'en'));
  assert.ok(validateWordFormat('žába', 'en'));
  assert.equal(validateWordFormat('hello', 'en'), null);
});
