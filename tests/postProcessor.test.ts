import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../server/store.js';
import { parseRawLyrics } from '../shared/lyricParser.js';
import { postProcessAlignedLines } from '../shared/postProcessor.js';

describe('Post-alignment validator and canonical spelling lock', () => {
  const parsedLyrics = parseRawLyrics(
    'ፀጥታዬ ነህ ጌታ\nበስምህ ታምኛለሁ\n',
    DEFAULT_CONFIG.markerRules
  );

  it('enforces monotonic timestamps and clamps to audio duration', () => {
    const out = postProcessAlignedLines(
      [
        { startMs: -200, text: 'ፀጥታዬ ነህ ጌታ', confidence: 'high' },
        { startMs: 5000, text: 'በስምህ ታምኛለሁ', confidence: 'high' },
        { startMs: 4200, text: 'ፀጥታዬ ነህ ጌታ', confidence: 'high' },
        { startMs: 999999, text: 'በስምህ ታምኛለሁ', confidence: 'high' },
      ],
      {
        parsedLyrics,
        audioDurationMs: 60000,
        maxWordsPerLine: 6,
      }
    );

    expect(out[0].startMs).toBe(0);
    expect(out[1].startMs).toBe(5000);
    expect(out[2].startMs).toBe(5010);
    expect(out[2].confidence).toBe('low');
    expect(out[2].note).toContain('monotonic');
    expect(out[3].startMs).toBe(60000);
  });

  it('restores canonical Amharic Fidel spelling when LLM drifts homophones', () => {
    const out = postProcessAlignedLines(
      [{ startMs: 1200, text: 'ጸጥታዬ ነህ ጌታ', confidence: 'high' }],
      {
        parsedLyrics,
        audioDurationMs: 30000,
        maxWordsPerLine: 6,
      }
    );

    expect(out[0].text).toBe('ፀጥታዬ ነህ ጌታ');
    expect(out[0].spellingRestored).toBe(true);
    expect(out[0].confidence).toBe('medium');
  });

  it('flags lines exceeding maxWordsPerLine and unsheeted vocal phrases', () => {
    const out = postProcessAlignedLines(
      [
        {
          startMs: 1000,
          text: 'ፀጥታዬ ነህ ጌታ በስምህ ታምኛለሁ ፀጥታዬ ነህ',
          confidence: 'high',
        },
        {
          startMs: 4000,
          text: 'ሃሌሉያ አሜን',
          confidence: 'medium',
        },
      ],
      {
        parsedLyrics,
        audioDurationMs: 30000,
        maxWordsPerLine: 6,
      }
    );

    expect(out[0].confidence).toBe('low');
    expect(out[0].note).toContain('exceeds 6 words');
    expect(out[1].confidence).toBe('low');
    expect(out[1].note).toContain('unsheeted vocal phrase');
  });

  it('expands [[CHORUS_BLOCK]] anchors using first chorus relative line gaps', () => {
    const chorusLyrics = parseRawLyrics(
      'ፀጥታዬ ነህ ጌታ ❴አዝ❵\nበስምህ ታምኛለሁ\n\nገና ሳይፀነስ\n\nአዝ=====\n',
      DEFAULT_CONFIG.markerRules
    );

    const out = postProcessAlignedLines(
      [
        { startMs: 10000, text: 'ፀጥታዬ ነህ ጌታ', confidence: 'high', isChorus: true },
        { startMs: 13200, text: 'በስምህ ታምኛለሁ', confidence: 'high', isChorus: true },
        { startMs: 22000, text: 'ገና ሳይፀነስ', confidence: 'high', isChorus: false },
        { startMs: 65000, text: '[[CHORUS_BLOCK]]', confidence: 'high', isChorus: true },
      ],
      {
        parsedLyrics: chorusLyrics,
        audioDurationMs: 120000,
        maxWordsPerLine: 6,
      }
    );

    expect(out).toHaveLength(5);
    expect(out[3]).toMatchObject({
      startMs: 65000,
      text: 'ፀጥታዬ ነህ ጌታ',
      isChorus: true,
    });
    expect(out[4]).toMatchObject({
      startMs: 68200,
      text: 'በስምህ ታምኛለሁ',
      isChorus: true,
    });
  });

  it('expands [[CHORUS_BLOCK]] to a single cycle even when opening chorus was sung twice', () => {
    const chorusLyrics = parseRawLyrics(
      'ፀጥታዬ ነህ ጌታ ❴አዝ❵\nበስምህ ታምኛለሁ\n\nገና ሳይፀነስ\n\nአዝ=====\n',
      DEFAULT_CONFIG.markerRules
    );

    const out = postProcessAlignedLines(
      [
        { startMs: 10000, text: 'ፀጥታዬ ነህ ጌታ', confidence: 'high', isChorus: true },
        { startMs: 13000, text: 'በስምህ ታምኛለሁ', confidence: 'high', isChorus: true },
        { startMs: 17000, text: 'ፀጥታዬ ነህ ጌታ', confidence: 'high', isChorus: true },
        { startMs: 20000, text: 'በስምህ ታምኛለሁ', confidence: 'high', isChorus: true },
        { startMs: 30000, text: 'ገና ሳይፀነስ', confidence: 'high', isChorus: false },
        { startMs: 70000, text: '[[CHORUS_BLOCK]]', confidence: 'high', isChorus: true },
      ],
      {
        parsedLyrics: chorusLyrics,
        audioDurationMs: 120000,
        maxWordsPerLine: 6,
      }
    );

    // 4 opening lines (2x chorus) + 1 verse + 2 lines (1x expanded chorus, NOT 4!) = 7
    expect(out).toHaveLength(7);
    expect(out[5]).toMatchObject({
      startMs: 70000,
      text: 'ፀጥታዬ ነህ ጌታ',
      isChorus: true,
    });
    expect(out[6]).toMatchObject({
      startMs: 73000,
      text: 'በስምህ ታምኛለሁ',
      isChorus: true,
    });
  });
});
