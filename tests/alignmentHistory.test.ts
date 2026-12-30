import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ALIGNMENT_HISTORY,
  computeLinesStats,
  createAlignmentSnapshot,
  formatHistoryContextForPrompt,
  prependAlignmentHistory,
} from '../shared/alignmentHistory.js';
import type { HymnItem, SyncedLine } from '../shared/types.js';

const mockEnsureAudioFileLocal = vi.fn(async (file: string) => `/tmp/${file}`);
const mockHasCachedAsrAny = vi.fn(async () => true);
const mockTranscribeAudioWithCache = vi.fn();
const mockAlignHymnLyrics = vi.fn();

vi.mock('../server/store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/store.js')>();
  return {
    ...actual,
    loadConfig: vi.fn(async () => ({
      ...actual.DEFAULT_CONFIG,
      rateLimitDelayMs: 0,
    })),
    saveConfig: vi.fn(async (cfg) => cfg),
    loadQueue: vi.fn(async () => ({ hymns: [] })),
    saveQueue: vi.fn(async () => {}),
    ensureAudioFileLocal: (...args: [string]) => mockEnsureAudioFileLocal(...args),
  };
});

vi.mock('../server/gemini/transcribe.js', () => ({
  hasCachedAsr: () => true,
  hasCachedAsrAny: (...args: [string]) => mockHasCachedAsrAny(...args),
  transcribeAudioWithCache: (...args: [unknown]) => mockTranscribeAudioWithCache(...args),
}));

vi.mock('../server/gemini/aligner.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/gemini/aligner.js')>();
  return {
    ...actual,
    alignHymnLyrics: (...args: [unknown]) => mockAlignHymnLyrics(...args),
  };
});

import { alignHymnLyrics } from '../server/gemini/aligner.js';
import { QueueManager } from '../server/queue/worker.js';
import { parseRawLyrics } from '../shared/lyricParser.js';
import { DEFAULT_CONFIG } from '../server/store.js';

function makeHymn(id: string, title: string): HymnItem {
  const now = new Date().toISOString();
  return {
    id,
    title,
    artist: '',
    includeMusicSymbols: true,
    audioFileName: `${title}.mp3`,
    audioStoredFile: `${id}.mp3`,
    audioMimeType: 'audio/mpeg',
    audioSha256: `sha-${id}`,
    audioDurationMs: 60000,
    rawLyrics: 'ሰላም ለአንተ ይሁን ጌታ ሆይ',
    status: 'queued',
    lines: [],
    globalOffsetMs: 0,
    asrCached: true,
    createdAt: now,
    updatedAt: now,
  };
}

async function waitForCondition(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Alignment history and AI context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnsureAudioFileLocal.mockImplementation(async (file: string) => `/tmp/${file}`);
    mockHasCachedAsrAny.mockResolvedValue(true);
    mockTranscribeAudioWithCache.mockResolvedValue({
      fromCache: true,
      transcript: {
        audioSha256: 'sha-h1',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 60000,
        fullText: 'ሰላም ለአንተ ይሁን',
        words: [{ word: 'ሰላም', startMs: 1000, endMs: 1500 }],
        createdAt: new Date().toISOString(),
      },
    });
  });

  it('computes line stats and caps history snapshots at MAX_ALIGNMENT_HISTORY', () => {
    const lines: SyncedLine[] = [
      { id: 'l1', startMs: 1000, text: 'ሰላም ለአንተ', confidence: 'high' },
      {
        id: 'l2',
        startMs: 3000,
        text: 'ይሁን ጌታ ሆይ',
        confidence: 'low',
        note: 'weak match',
      },
      {
        id: 'i1',
        startMs: 10000,
        text: '[ሙዚቃ]',
        confidence: 'medium',
        isInterludeTag: true,
      },
    ];

    expect(computeLinesStats(lines)).toEqual({
      lineCount: 3,
      flaggedCount: 2,
      avgWordsPerLine: 2.5,
    });

    let history = undefined;
    for (let i = 0; i < MAX_ALIGNMENT_HISTORY + 3; i++) {
      history = prependAlignmentHistory(
        history,
        createAlignmentSnapshot({
          id: `s-${i}`,
          mode: 'asr',
          lines,
          globalOffsetMs: 0,
          status: 'needs_review',
          reason: 'before_realign',
        })
      );
    }

    expect(history).toHaveLength(MAX_ALIGNMENT_HISTORY);
    expect(history?.[0].id).toBe(`s-${MAX_ALIGNMENT_HISTORY + 2}`);
  });

  it('formats compact history context and truncates very long tracks safely', () => {
    const manyLines: SyncedLine[] = Array.from({ length: 150 }, (_, i) => ({
      id: `l-${i}`,
      startMs: i * 2000,
      text: `መዝሙር ቃል ${i + 1}`,
      confidence: i === 75 ? 'low' : 'high',
      note: i === 75 ? 'unclear vocal' : undefined,
    }));

    const formatted = formatHistoryContextForPrompt({
      previousLines: manyLines,
      previousOffsetMs: 200,
      previousMode: 'asr',
      previousModel: 'gemini-3.8-flash',
      previousAiNote: 'Make lines longer than before',
      olderRuns: [
        {
          createdAt: '2026-12-28T10:00:00.000Z',
          mode: 'audio_direct',
          lineCount: 165,
          avgWordsPerLine: 2.4,
          flaggedCount: 5,
          aiNote: 'First try',
        },
      ],
    });

    expect(formatted).toContain('PREVIOUS ALIGNMENT CONTEXT');
    expect(formatted).toContain('150 lines');
    expect(formatted).toContain('Previous AI note used: "Make lines longer than before"');
    expect(formatted).toContain('[02:30.20] መዝሙር ቃል 76 [low: unclear vocal]');
    expect(formatted).toContain('lines omitted');
    expect(formatted).toContain('Earlier run history:');
    expect(formatted).toContain('165 lines');
  });

  it('injects PREVIOUS ALIGNMENT CONTEXT before USER INSTRUCTIONS in prompt', async () => {
    const actualMod = await vi.importActual<typeof import('../server/gemini/aligner.js')>(
      '../server/gemini/aligner.js'
    );
    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        lines: [
          { startSec: 1.0, text: 'ሰላም ለአንተ ይሁን', confidence: 'high' },
        ],
      }),
    });

    await actualMod.alignHymnLyrics({
      parsedLyrics: parseRawLyrics('ሰላም ለአንተ ይሁን', DEFAULT_CONFIG.markerRules),
      audioDurationMs: 20000,
      model: 'gemini-3.8-flash',
      thinkingLevel: 'low',
      maxWordsPerLine: 6,
      pauseSplitThresholdMs: 900,
      aiNote: 'Keep lines longer than last time',
      historyContext: {
        previousLines: [
          { id: 'l1', startMs: 1000, text: 'ሰላም', confidence: 'high' },
          { id: 'l2', startMs: 2000, text: 'ለአንተ ይሁን', confidence: 'high' },
        ],
        previousOffsetMs: 0,
        previousMode: 'asr',
        olderRuns: [],
      },
      transcript: {
        audioSha256: 'sha-ctx',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 20000,
        fullText: 'ሰላም ለአንተ ይሁን',
        words: [{ word: 'ሰላም', startMs: 1000, endMs: 1400 }],
        createdAt: new Date().toISOString(),
      },
      aiClient: { models: { generateContent: mockGenerateContent } } as never,
    });

    const prompt = (mockGenerateContent.mock.calls[0][0] as { contents: string })
      .contents;
    const historyPos = prompt.indexOf('PREVIOUS ALIGNMENT CONTEXT');
    const notePos = prompt.indexOf('USER INSTRUCTIONS FOR THIS ALIGNMENT');
    expect(historyPos).toBeGreaterThan(-1);
    expect(notePos).toBeGreaterThan(historyPos);
    expect(alignHymnLyrics).toBeDefined();
  });

  it('snapshots previous alignment on re-align, forwards/skips history context, and restores cleanly', async () => {
    const queue = new QueueManager();
    await queue.init();

    const v1Lines: SyncedLine[] = [
      { id: 'v1-1', startMs: 1000, text: 'ሰላም', confidence: 'high' },
      { id: 'v1-2', startMs: 2500, text: 'ለአንተ ይሁን', confidence: 'low' },
    ];
    const v2Lines: SyncedLine[] = [
      { id: 'v2-1', startMs: 1000, text: 'ሰላም ለአንተ ይሁን', confidence: 'high' },
    ];
    const v3Lines: SyncedLine[] = [
      { id: 'v3-1', startMs: 900, text: 'ሰላም ለአንተ ይሁን ጌታ ሆይ', confidence: 'high' },
    ];

    mockAlignHymnLyrics
      .mockResolvedValueOnce(v1Lines)
      .mockResolvedValueOnce(v2Lines)
      .mockResolvedValueOnce(v3Lines);

    // Run 1: initial alignment (no history context)
    await queue.addHymn({ ...makeHymn('h1', 'Test Hymn'), aiNote: 'First note' });
    await waitForCondition(() => queue.getHymn('h1')?.status === 'needs_review');
    expect(mockAlignHymnLyrics.mock.calls[0][0]).toMatchObject({
      historyContext: undefined,
      aiNote: 'First note',
    });
    expect(queue.getHymn('h1')?.alignmentHistory).toBeUndefined();

    // Run 2: re-align with history context enabled (default)
    await queue.enqueueRealign('h1', 'asr', 'Longer lines than last time', true);
    await waitForCondition(() => queue.getHymn('h1')?.status === 'ready');
    const secondCall = mockAlignHymnLyrics.mock.calls[1][0] as {
      aiNote?: string;
      historyContext?: { previousLines: SyncedLine[]; previousAiNote?: string };
    };
    expect(secondCall.aiNote).toBe('Longer lines than last time');
    expect(secondCall.historyContext?.previousLines).toHaveLength(2);
    expect(secondCall.historyContext?.previousAiNote).toBe('First note');

    const afterV2 = queue.getHymn('h1')!;
    expect(afterV2.alignmentHistory).toHaveLength(1);
    expect(afterV2.alignmentHistory![0].aiNote).toBe('First note');
    expect(afterV2.alignmentHistory![0].lineCount).toBe(2);

    // Run 3: re-align with useHistoryContext = false (fresh slate)
    await queue.enqueueRealign('h1', 'audio_direct', 'Start fresh', false);
    await waitForCondition(
      () => queue.getHymn('h1')?.lastAlignmentMode === 'audio_direct'
    );
    const thirdCall = mockAlignHymnLyrics.mock.calls[2][0] as {
      historyContext?: unknown;
    };
    expect(thirdCall.historyContext).toBeUndefined();
    expect(queue.getHymn('h1')?.alignmentHistory).toHaveLength(2);

    // Restore the oldest snapshot (v1); current v3 should be backed up automatically
    const v1SnapId = queue.getHymn('h1')!.alignmentHistory![1].id;
    const restored = await queue.restoreHistorySnapshot('h1', v1SnapId);
    expect(restored?.lines).toEqual(v1Lines);
    expect(restored?.status).toBe('needs_review');
    expect(restored?.lastAlignmentAiNote).toBe('First note');
    expect(restored?.alignmentHistory).toHaveLength(2);
    expect(restored?.alignmentHistory?.[0].reason).toBe('before_restore');
    expect(restored?.alignmentHistory?.[0].lines).toEqual(v3Lines);

    // Delete one snapshot, then clear all
    const snapToDelete = restored!.alignmentHistory![0].id;
    const afterDel = await queue.deleteHistorySnapshot('h1', snapToDelete);
    expect(afterDel?.alignmentHistory).toHaveLength(1);

    const afterClear = await queue.clearHistory('h1');
    expect(afterClear?.alignmentHistory).toBeUndefined();
  });
});
