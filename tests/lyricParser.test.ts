import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../server/store.js';
import {
  cleanLyricsWithRules,
  collapseRepeatedChorusStanzas,
  compileSimplePattern,
  describePatternHuman,
  parseRawLyrics,
  toggleChorusMarkerAtPosition,
} from '../shared/lyricParser.js';

describe('Deterministic Amharic lyric pre-parser', () => {
  it('parses explicit ❴አዝ❵ chorus definition and አዝ===== placeholders', () => {
    const raw = fs.readFileSync(
      path.resolve('test_samples/fetena_wejib_raw.txt'),
      'utf8'
    );
    const parsed = parseRawLyrics(raw, DEFAULT_CONFIG.markerRules);

    expect(parsed.chorusInferred).toBe(false);
    expect(parsed.chorusStanza).toEqual([
      'ፈተናው ወጅብ ቢበዛ',
      'አይተናል ህዝቡን ሲያበዛ',
      'በህይወት አንዴ ጠርቶናል',
      'እግዚአብሔር መች ይተወናል',
    ]);
    const chorusRefs = parsed.sequence.filter((s) => s.type === 'chorus_ref');
    expect(chorusRefs).toHaveLength(3);
    // Triple space cleaned to single space when collapseMultiSpaces=true
    expect(parsed.canonicalWords).toContain('ጣፋጭ');
    expect(parsed.canonicalWords).toContain('ነህ');
  });

  it('infers Stanza 1 as chorus when no explicit marker exists but አዝ===== is used', () => {
    const raw = fs.readFileSync(
      path.resolve('test_samples/be simih tamigalew lyrics.txt'),
      'utf8'
    );
    const parsed = parseRawLyrics(raw, DEFAULT_CONFIG.markerRules);

    expect(parsed.chorusInferred).toBe(true);
    expect(parsed.chorusStanza).toEqual([
      'በስምህ ታምኛለሁ እንዳትተወኝ',
      'ለሚያሳድደኝ ጠላት ለሞት አትስጠኝ',
      'ፀጥታዬ ነህ ጌታ ሰላም ዕረፍቴ',
      'ጉዞዬን አንተ አቅናልኝ ቅደም ከፊቴ',
    ]);
    const chorusRefs = parsed.sequence.filter((s) => s.type === 'chorus_ref');
    expect(chorusRefs).toHaveLength(2);
    // Ensure canonical spelling preserved (ፀጥታዬ not mutated to ጸጥታዬ)
    expect(parsed.canonicalWords).toContain('ፀጥታዬ');
  });

  it('supports custom added markers, noise stripping, and optional Ethiopic punctuation stripping', () => {
    const raw = `@MyMezmurChannel
=====
ሰላም ነው። [CHORUS]
ፍቅር ነው፣

መዝሙር አንድ

**REPEAT**`;

    const parsed = parseRawLyrics(raw, {
      ...DEFAULT_CONFIG.markerRules,
      chorusDefinitionMarkers: [...DEFAULT_CONFIG.markerRules.chorusDefinitionMarkers, '[CHORUS]'],
      chorusRepeatPatterns: [...DEFAULT_CONFIG.markerRules.chorusRepeatPatterns, '^\\*\\*REPEAT\\*\\*$'],
      stripEthiopicPunctuation: true,
    });

    expect(parsed.strippedLines).toEqual(['@MyMezmurChannel', '=====']);
    expect(parsed.chorusStanza).toEqual(['ሰላም ነው', 'ፍቅር ነው']);
    expect(parsed.sequence.some((item) => item.type === 'chorus_ref')).toBe(true);
  });

  it('compiles simple plain-text rules without regex and supports 1-click chorus helpers', () => {
    const repeatPat = compileSimplePattern('ድገም', 'word_with_symbols');
    const stripPat = compileSimplePattern('t.me/promo', 'contains');
    expect(describePatternHuman(repeatPat)).toEqual({
      label: 'Repeat word: "ድገም" (+ optional ===)',
      isCustomRegex: false,
    });
    expect(describePatternHuman(stripPat)).toEqual({
      label: 'Contains: "t.me/promo"',
      isCustomRegex: false,
    });

    const rules = {
      ...DEFAULT_CONFIG.markerRules,
      chorusRepeatPatterns: [...DEFAULT_CONFIG.markerRules.chorusRepeatPatterns, repeatPat],
      stripPatterns: [...DEFAULT_CONFIG.markerRules.stripPatterns, stripPat],
    };

    const noisy = `@ChannelName\nt.me/promo/123\nመዝሙር   አንድ\nመዝሙር ሁለት\n\n\nስንኝ አንድ\n\nመዝሙር አንድ\nመዝሙር ሁለት`;
    const cleaned = cleanLyricsWithRules(noisy, rules);
    expect(cleaned.removedLines).toEqual(['@ChannelName', 't.me/promo/123']);
    expect(cleaned.cleaned).toBe('መዝሙር አንድ\nመዝሙር ሁለት\n\nስንኝ አንድ\n\nመዝሙር አንድ\nመዝሙር ሁለት');

    const tagged = toggleChorusMarkerAtPosition(
      cleaned.cleaned,
      0,
      '❴አዝ❵',
      rules.chorusDefinitionMarkers
    );
    expect(tagged.added).toBe(true);
    expect(tagged.text).toContain('መዝሙር ሁለት ❴አዝ❵');

    const collapsed = collapseRepeatedChorusStanzas(tagged.text, rules, 'አዝ=====');
    expect(collapsed.replacedCount).toBe(1);
    expect(collapsed.text).toContain('አዝ=====');
  });
});
