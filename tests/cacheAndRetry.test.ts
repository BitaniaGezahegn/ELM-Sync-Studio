import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { withRateLimitRetry } from '../server/gemini/retry.js';
import { getAsrCachePath, transcribeAudioWithCache } from '../server/gemini/transcribe.js';

describe('ASR disk caching and rate-limit retry', () => {
  it('returns cached transcript on second run with 0 transcription API calls', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'elm-asr-test-'));
    const audioPath = path.join(tmpDir, 'sample.mp3');
    await fs.writeFile(audioPath, Buffer.from(`fake-mp3-data-${Date.now()}`));

    const mockUpload = vi.fn().mockResolvedValue({
      name: 'files/mock-1',
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/mock-1',
      mimeType: 'audio/mpeg',
      state: 'ACTIVE',
    });
    const mockDelete = vi.fn().mockResolvedValue({});
    const mockCreate = vi.fn().mockResolvedValue({
      steps: [
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: 'በስምህ ታምኛለሁ',
              annotations: [
                {
                  type: 'word_info',
                  text: 'በስምህ',
                  start_offset: '0.37s',
                  end_offset: '1.10s',
                },
                {
                  type: 'word_info',
                  text: 'ታምኛለሁ',
                  start_offset: '1.15s',
                  end_offset: '2.40s',
                },
              ],
            },
          ],
        },
      ],
    });

    const mockAi = {
      files: { upload: mockUpload, delete: mockDelete, get: vi.fn() },
      interactions: { create: mockCreate },
    } as never;

    let shaUsed = '';
    try {
      const first = await transcribeAudioWithCache({
        filePath: audioPath,
        durationMs: 10000,
        aiClient: mockAi,
      });
      shaUsed = first.transcript.audioSha256;

      expect(first.fromCache).toBe(false);
      expect(first.transcript.words).toHaveLength(2);
      expect(first.transcript.words[0]).toEqual({
        word: 'በስምህ',
        startMs: 370,
        endMs: 1100,
      });
      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockDelete).toHaveBeenCalledTimes(1);

      const second = await transcribeAudioWithCache({
        filePath: audioPath,
        durationMs: 10000,
        aiClient: mockAi,
      });
      expect(second.fromCache).toBe(true);
      expect(second.transcript.words).toEqual(first.transcript.words);
      expect(mockCreate).toHaveBeenCalledTimes(1);
      expect(mockUpload).toHaveBeenCalledTimes(1);
    } finally {
      if (shaUsed) {
        await fs.rm(getAsrCachePath(shaUsed), { force: true });
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('retries on 429/503 with exponential backoff and invokes onRetryResume', async () => {
    const sleepCalls: number[] = [];
    const resumedAttempts: number[] = [];
    let attempts = 0;
    const result = await withRateLimitRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
        }
        if (attempts === 2) {
          throw Object.assign(new Error('503 Service Unavailable'), { status: 503 });
        }
        return 'ok';
      },
      {
        baseDelayMs: 100,
        maxAttempts: 4,
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
        onRetryResume: (nextAttempt) => {
          resumedAttempts.push(nextAttempt);
        },
      }
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
    expect(sleepCalls).toHaveLength(2);
    expect(sleepCalls[1]).toBeGreaterThan(sleepCalls[0]);
    expect(resumedAttempts).toEqual([2, 3]);
  });
});
