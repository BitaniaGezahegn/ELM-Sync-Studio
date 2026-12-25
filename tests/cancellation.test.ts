import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HymnItem } from '../shared/types.js';
import {
  CancelledError,
  defaultSleep,
  isAbortError,
  isRetryableError,
  raceWithAbort,
  withRateLimitRetry,
} from '../server/gemini/retry.js';
import { DEFAULT_CONFIG } from '../server/store.js';

const mockEnsureAudioFileLocal = vi.fn(async (file: string) => `/tmp/${file}`);
const mockHasCachedAsrAny = vi.fn(async () => false);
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
  hasCachedAsr: () => false,
  hasCachedAsrAny: (...args: [string]) => mockHasCachedAsrAny(...args),
  transcribeAudioWithCache: (...args: [unknown]) => mockTranscribeAudioWithCache(...args),
}));

vi.mock('../server/gemini/aligner.js', () => ({
  alignHymnLyrics: (...args: [unknown]) => mockAlignHymnLyrics(...args),
}));

import { QueueManager } from '../server/queue/worker.js';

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
    rawLyrics: 'ሰላም ለአንተ ይሁን',
    status: 'queued',
    lines: [],
    globalOffsetMs: 0,
    asrCached: false,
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

describe('Cancellation and queue unblocking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnsureAudioFileLocal.mockImplementation(async (file: string) => `/tmp/${file}`);
    mockHasCachedAsrAny.mockResolvedValue(false);
  });

  it('stops retrying immediately when aborted and treats AbortError as non-retryable', async () => {
    expect(isAbortError(new CancelledError())).toBe(true);
    expect(isRetryableError(new CancelledError())).toBe(false);

    const controller = new AbortController();
    let attempts = 0;

    const promise = withRateLimitRetry(
      async () => {
        attempts += 1;
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
      },
      {
        maxAttempts: 4,
        baseDelayMs: 60_000,
        signal: controller.signal,
        onRetry: () => {
          controller.abort(new CancelledError());
        },
      }
    );

    await expect(promise).rejects.toSatisfy((err: unknown) => isAbortError(err));
    expect(attempts).toBe(1);
  });

  it('rejects raceWithAbort and defaultSleep immediately when signal aborts on a stuck promise', async () => {
    const controller = new AbortController();
    const neverResolves = new Promise<string>(() => {});
    const start = Date.now();
    setTimeout(() => controller.abort(new CancelledError()), 20);

    await expect(raceWithAbort(neverResolves, controller.signal)).rejects.toSatisfy((err) =>
      isAbortError(err)
    );
    expect(Date.now() - start).toBeLessThan(500);

    const sleepController = new AbortController();
    setTimeout(() => sleepController.abort(new CancelledError()), 20);
    await expect(defaultSleep(60_000, sleepController.signal)).rejects.toSatisfy((err) =>
      isAbortError(err)
    );
  });

  it('unblocks the queue immediately when cancelling a stuck transcribing hymn', async () => {
    const queue = new QueueManager();
    await queue.init();

    let firstAborted = false;
    mockTranscribeAudioWithCache.mockImplementation(
      (opts: { sha256: string; signal?: AbortSignal }) => {
        if (opts.sha256 === 'sha-h1') {
          opts.signal?.addEventListener('abort', () => {
            firstAborted = true;
          });
          // Simulate a hung API request that never settles on its own
          return new Promise(() => {});
        }
        return Promise.resolve({
          fromCache: false,
          transcript: {
            audioSha256: opts.sha256,
            model: 'gemini-3.5-transcribe',
            audioDurationMs: 60000,
            fullText: 'ሰላም ለአንተ ይሁን',
            words: [{ word: 'ሰላም', startMs: 1000, endMs: 1500 }],
            createdAt: new Date().toISOString(),
          },
        });
      }
    );

    mockAlignHymnLyrics.mockResolvedValue([
      { id: 'l1', startMs: 1000, text: 'ሰላም ለአንተ ይሁን', confidence: 'high' },
    ]);

    await queue.addHymn(makeHymn('h1', 'Stuck Hymn'));
    await waitForCondition(() => queue.getHymn('h1')?.status === 'transcribing');

    await queue.addHymn(makeHymn('h2', 'Next Hymn'));
    // Add puts newest first; keep h2 clearly queued while h1 is active
    expect(queue.getHymn('h2')?.status).toBe('queued');

    const cancelled = await queue.cancelHymn('h1');
    expect(cancelled?.status).toBe('cancelled');
    expect(firstAborted).toBe(true);

    // Next queued hymn should immediately proceed and finish!
    await waitForCondition(() => queue.getHymn('h2')?.status === 'ready');
    expect(queue.getHymn('h1')?.status).toBe('cancelled');
    expect(queue.getHymn('h2')?.lines).toHaveLength(1);
    expect(queue.getRuntimeStatus().stage).toBe('idle');
  });

  it('cancels a queued hymn before it starts and skips it in the loop', async () => {
    const queue = new QueueManager();
    await queue.init();

    let resolveFirst!: (val: unknown) => void;
    mockTranscribeAudioWithCache.mockImplementation(
      (opts: { sha256: string }) => {
        if (opts.sha256 === 'sha-h1') {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({
          fromCache: false,
          transcript: {
            audioSha256: opts.sha256,
            model: 'gemini-3.5-transcribe',
            audioDurationMs: 60000,
            fullText: 'ሰላም',
            words: [],
            createdAt: new Date().toISOString(),
          },
        });
      }
    );
    mockAlignHymnLyrics.mockResolvedValue([
      { id: 'l1', startMs: 500, text: 'ሰላም', confidence: 'high' },
    ]);

    await queue.addHymn(makeHymn('h1', 'Active'));
    await waitForCondition(() => queue.getHymn('h1')?.status === 'transcribing');
    await queue.addHymn(makeHymn('h2', 'Skip Me'));

    await queue.cancelHymn('h2');
    expect(queue.getHymn('h2')?.status).toBe('cancelled');

    resolveFirst({
      fromCache: false,
      transcript: {
        audioSha256: 'sha-h1',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 60000,
        fullText: 'ሰላም',
        words: [],
        createdAt: new Date().toISOString(),
      },
    });

    await waitForCondition(() => queue.getHymn('h1')?.status === 'ready');
    expect(queue.getHymn('h2')?.status).toBe('cancelled');
    expect(mockTranscribeAudioWithCache).toHaveBeenCalledTimes(1);
    expect(DEFAULT_CONFIG.rateLimitDelayMs).toBe(4000);
  });

  it('aborts the active stuck hymn when deleted so the next queued hymn starts', async () => {
    const queue = new QueueManager();
    await queue.init();

    mockTranscribeAudioWithCache.mockImplementation(
      (opts: { sha256: string }) => {
        if (opts.sha256 === 'sha-h1') {
          return new Promise(() => {});
        }
        return Promise.resolve({
          fromCache: false,
          transcript: {
            audioSha256: opts.sha256,
            model: 'gemini-3.5-transcribe',
            audioDurationMs: 60000,
            fullText: 'ሰላም',
            words: [],
            createdAt: new Date().toISOString(),
          },
        });
      }
    );
    mockAlignHymnLyrics.mockResolvedValue([
      { id: 'l1', startMs: 1000, text: 'ሰላም', confidence: 'high' },
    ]);

    await queue.addHymn(makeHymn('h1', 'Delete While Stuck'));
    await waitForCondition(() => queue.getHymn('h1')?.status === 'transcribing');
    await queue.addHymn(makeHymn('h2', 'Next After Delete'));

    await queue.deleteHymn('h1');
    await waitForCondition(() => queue.getHymn('h2')?.status === 'ready');
    expect(queue.getHymn('h1')).toBeUndefined();
    expect(queue.getRuntimeStatus().stage).toBe('idle');
  });
});
