import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IdentifierMatcher } from '../content/identifierMatcher.js';

describe('IdentifierMatcher', () => {
  it('matches Collection Item identifiers case-insensitively and preserves original text offsets', () => {
    const item1 = { id: 'item-1', title: 'API Spec 101', identifier: 'DOC-101' };
    const item2 = { id: 'item-2', title: 'RFC 202', identifier: '  rfc-202  ' };

    const matcher = new IdentifierMatcher([item1, item2]);
    const matches = matcher.findMatches('See doc-101 and RFC-202 in archive.');

    assert.deepStrictEqual(matches, [
      { start: 4, end: 11, text: 'doc-101', item: item1 },
      { start: 16, end: 23, text: 'RFC-202', item: item2 }
    ]);
  });

  it('enforces word boundaries for word-character edges and allows non-word edges', () => {
    const docItem = { id: '1', title: 'Doc 101', identifier: 'DOC-101' };
    const hashItem = { id: '2', title: 'Issue 42', identifier: '#42' };
    const cjkItem = { id: '3', title: 'Work 01', identifier: '作品-01' };

    const matcher = new IdentifierMatcher([docItem, hashItem, cjkItem]);

    // Blocked by adjacent word characters
    assert.deepStrictEqual(matcher.findMatches('XDOC-101 DOC-1010 DOC-101_a _DOC-101'), []);

    // Allowed at punctuation / whitespace / string edges
    assert.deepStrictEqual(
      matcher.findMatches('(DOC-101)/DOC-101.').map((m) => [m.start, m.end, m.item.id]),
      [
        [1, 8, '1'],
        [10, 17, '1']
      ]
    );

    // Non-word leading boundary (#42) still enforces trailing word boundary (42 vs 420)
    assert.deepStrictEqual(
      matcher.findMatches('ref#42 and ref#420').map((m) => [m.start, m.end, m.text, m.item.id]),
      [[3, 6, '#42', '2']]
    );

    // CJK prefix has no ASCII word leading boundary, trailing digit enforces word boundary
    assert.deepStrictEqual(
      matcher.findMatches('最新作品-01完 作品-012').map((m) => [m.start, m.end, m.text, m.item.id]),
      [[2, 7, '作品-01', '3']]
    );
  });

  it('resolves overlapping matches with leftmost-first and longest-match precedence', () => {
    const shortItem = { id: 'short', title: 'Short', identifier: 'DOC-10' };
    const longItem = { id: 'long', title: 'Long', identifier: 'DOC-10-REV' };
    const leftItem = { id: 'left', title: 'Left', identifier: 'ABC-DEF' };
    const rightItem = { id: 'right', title: 'Right', identifier: 'DEF-GHI' };
    const fooBar = { id: 'foobar', title: 'FooBar', identifier: 'FOO-BAR' };
    const barOnly = { id: 'bar', title: 'Bar', identifier: 'BAR' };

    const matcher = new IdentifierMatcher([shortItem, longItem, leftItem, rightItem, fooBar, barOnly]);

    // Longest match wins at the same start index
    assert.deepStrictEqual(
      matcher.findMatches('Version DOC-10-REV supersedes DOC-10.').map((m) => [m.text, m.item.id]),
      [
        ['DOC-10-REV', 'long'],
        ['DOC-10', 'short']
      ]
    );

    // Leftmost match wins over later overlapping match
    assert.deepStrictEqual(
      matcher.findMatches('Chain ABC-DEF-GHI ends.').map((m) => [m.text, m.item.id]),
      [['ABC-DEF', 'left']]
    );

    // When a longer match fails a word boundary, a shorter suffix match with valid boundaries succeeds
    assert.deepStrictEqual(
      matcher.findMatches('Prefix XFOO-BAR here.').map((m) => [m.text, m.item.id]),
      [['BAR', 'bar']]
    );
  });

  it('keeps first Collection Item on case-insensitive duplicate identifiers and supports rebuild via build()', () => {
    const first = { id: 'first', title: 'First', identifier: 'DUP-1' };
    const second = { id: 'second', title: 'Second', identifier: 'dup-1' };
    const invalidItems = [null, undefined, {}, { id: 'e', identifier: '   ' }, { id: 'n', identifier: 123 }];

    const matcher = new IdentifierMatcher([...invalidItems, first, second]);
    assert.deepStrictEqual(
      matcher.findMatches('dup-1').map((m) => m.item.id),
      ['first']
    );

    // Rebuild with empty list clears matcher
    matcher.build([]);
    assert.deepStrictEqual(matcher.findMatches('dup-1'), []);

    // Rebuild with non-array clears matcher safely
    matcher.build(null);
    assert.deepStrictEqual(matcher.findMatches('dup-1'), []);

    // Rebuild with new item replaces previous automaton
    const replacement = { id: 'rep', title: 'Replacement', identifier: 'NEW-9' };
    matcher.build([replacement]);
    assert.deepStrictEqual(
      matcher.findMatches('dup-1 and NEW-9').map((m) => m.item.id),
      ['rep']
    );
  });

  it('handles Unicode characters whose lowercasing changes UTF-16 length without corrupting offsets', () => {
    const item = { id: 'tr', title: 'Turkish Match', identifier: 'DOC-9' };
    const matcher = new IdentifierMatcher([item]);
    // '\u0130' (İ) lowercases to 'i\u0307' (2 code units) in JS
    const text = '\u0130stanbul DOC-9 end';
    const matches = matcher.findMatches(text);

    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0].text, 'DOC-9');
    assert.strictEqual(text.slice(matches[0].start, matches[0].end), 'DOC-9');
    assert.strictEqual(matches[0].item, item);
  });

  it('matches identifiers containing regex metacharacters literally', () => {
    const item = { id: 'meta', title: 'Regex Meta', identifier: 'A+B.(C)*[1]$' };
    const matcher = new IdentifierMatcher([item]);

    assert.deepStrictEqual(
      matcher.findMatches('Literal a+b.(c)*[1]$ token.').map((m) => [m.start, m.end, m.text, m.item.id]),
      [[8, 20, 'a+b.(c)*[1]$', 'meta']]
    );
    assert.deepStrictEqual(matcher.findMatches('Literal AABXC[1]$ token.'), []);
  });

  it('builds and scans 10,000 synthetic Collection Item identifiers across 1,000 text nodes in linear time', () => {
    const items = Array.from({ length: 10000 }, (_, i) => ({
      id: `item-${i}`,
      title: `Collection Item ${i}`,
      identifier: `CID-${String(i).padStart(5, '0')}`
    }));

    const startBuild = performance.now();
    const matcher = new IdentifierMatcher(items);
    const buildMs = performance.now() - startBuild;

    assert.strictEqual(matcher.size, 10000);

    const startScan = performance.now();
    let totalMatches = 0;
    for (let i = 0; i < 1000; i++) {
      const text = i % 10 === 0
        ? `Paragraph ${i} referencing cid-${String(i * 9).padStart(5, '0')} and CID-09999 in text.`
        : `Ordinary paragraph ${i} without any saved collection item identifier tokens present.`;
      const matches = matcher.findMatches(text);
      totalMatches += matches.length;
    }
    const scanMs = performance.now() - startScan;

    assert.strictEqual(totalMatches, 200);
    assert.ok(buildMs < 500, `Expected 10k build to finish quickly, took ${buildMs.toFixed(1)}ms`);
    assert.ok(scanMs < 500, `Expected 1k-node scan to finish quickly, took ${scanMs.toFixed(1)}ms`);
  });
});
