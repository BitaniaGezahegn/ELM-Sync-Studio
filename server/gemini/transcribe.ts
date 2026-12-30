import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import type { AsrWord, CachedAsrTranscript } from '../../shared/types.js';
import { CACHE_DIR, ensureWorkspaceDirs } from '../store.js';
import {
  computeFileSha256,
  inferAudioMimeType,
  normalizeAudioForAsr,
  readAudioDurationMs,
} from '../audioInfo.js';
import {
  isR2Enabled,
  r2GetText,
  r2ObjectExists,
  r2PutText,
} from '../storage/r2.js';
import { getGenAIClient } from './client.js';
import {
  defaultSleep,
  throwIfAborted,
  withRateLimitRetry,
  type RetryStatusUpdate,
} from './retry.js';

const MAX_WORD_TIMESTAMP_DURATION_MS = 30 * 60 * 1000;
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

export function getAsrCachePath(sha256: string): string {
  return path.join(CACHE_DIR, `${sha256}.asr.json`);
}

export function hasCachedAsr(sha256: string): boolean {
  return fsSync.existsSync(getAsrCachePath(sha256));
}

export async function hasCachedAsrAny(sha256: string): Promise<boolean> {
  if (hasCachedAsr(sha256)) return true;
  if (!isR2Enabled()) return false;
  try {
    return await r2ObjectExists(`cache/${sha256}.asr.json`);
  } catch {
    return false;
  }
}

export async function readCachedAsr(sha256: string): Promise<CachedAsrTranscript | null> {
  const cachePath = getAsrCachePath(sha256);
  if (fsSync.existsSync(cachePath)) {
    try {
      const raw = await fs.readFile(cachePath, 'utf8');
      return JSON.parse(raw) as CachedAsrTranscript;
    } catch {
      return null;
    }
  }

  if (!isR2Enabled()) return null;
  try {
    const remoteRaw = await r2GetText(`cache/${sha256}.asr.json`);
    if (!remoteRaw) return null;
    const parsed = JSON.parse(remoteRaw) as CachedAsrTranscript;
    await ensureWorkspaceDirs();
    await fs.writeFile(cachePath, remoteRaw, 'utf8').catch(() => {});
    return parsed;
  } catch {
    return null;
  }
}

export function parseDurationOffsetMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value * 1000));
  }
  if (typeof value !== 'string') return 0;
  const trimmed = value.trim();
  if (trimmed.endsWith('ms')) {
    const n = Number(trimmed.slice(0, -2));
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  }
  if (trimmed.endsWith('s')) {
    const n = Number(trimmed.slice(0, -1));
    return Number.isFinite(n) ? Math.max(0, Math.round(n * 1000)) : 0;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.max(0, Math.round(n * 1000)) : 0;
}

export function extractWordsFromInteraction(interaction: unknown): {
  fullText: string;
  words: AsrWord[];
} {
  const obj = interaction as Record<string, unknown> | null | undefined;
  if (!obj) return { fullText: '', words: [] };

  const textParts: string[] = [];
  const words: AsrWord[] = [];

  const inspectContentArray = (contentArr: unknown) => {
    if (!Array.isArray(contentArr)) return;
    for (const block of contentArr) {
      if (!block || typeof block !== 'object') continue;
      const b = block as Record<string, unknown>;
      if (typeof b.text === 'string' && b.text.trim()) {
        textParts.push(b.text);
      }
      if (Array.isArray(b.annotations)) {
        for (const ann of b.annotations) {
          if (!ann || typeof ann !== 'object') continue;
          const a = ann as Record<string, unknown>;
          if (a.type !== 'word_info' && !('start_offset' in a || 'start_time' in a)) continue;
          const wordText = String(a.text ?? a.word ?? '').trim();
          if (!wordText) continue;
          const startMs = parseDurationOffsetMs(a.start_offset ?? a.start_time ?? 0);
          const endMs = Math.max(
            startMs,
            parseDurationOffsetMs(a.end_offset ?? a.end_time ?? startMs / 1000)
          );
          words.push({ word: wordText, startMs, endMs });
        }
      }
    }
  };

  if (Array.isArray(obj.steps)) {
    for (const step of obj.steps) {
      if (!step || typeof step !== 'object') continue;
      const s = step as Record<string, unknown>;
      if (s.type === 'model_output' || Array.isArray(s.content)) {
        inspectContentArray(s.content);
      }
    }
  }

  if (Array.isArray(obj.outputs)) {
    inspectContentArray(obj.outputs);
  }

  const fullText =
    textParts.join(' ').trim() ||
    (typeof obj.output_text === 'string' ? obj.output_text.trim() : '') ||
    words.map((w) => w.word).join(' ');

  return { fullText, words };
}

export async function uploadAudioAndWait(
  ai: GoogleGenAI,
  filePath: string,
  mimeType: string,
  signal?: AbortSignal
) {
  throwIfAborted(signal);
  // Pass a Blob instead of a path string so non-ASCII (Amharic) filenames
  // do not get placed raw into X-Goog-Upload-File-Name HTTP headers.
  const buffer = await fs.readFile(filePath);
  throwIfAborted(signal);
  const blob = new Blob([buffer], { type: mimeType });
  const uploaded = await ai.files.upload({
    file: blob,
    config: {
      mimeType,
      displayName: path.basename(filePath),
      abortSignal: signal,
    },
  });

  if (signal?.aborted) {
    if (uploaded.name) {
      void ai.files.delete({ name: uploaded.name }).catch(() => {});
    }
    throwIfAborted(signal);
  }

  if (!uploaded.name || !uploaded.uri) {
    throw new Error('Gemini Files API upload did not return file name/URI.');
  }

  let current = uploaded;
  let checks = 0;
  while (current.state === 'PROCESSING' && checks < 30) {
    const pollDelayMs = checks === 0 ? 500 : checks === 1 ? 900 : 1500;
    await defaultSleep(pollDelayMs, signal);
    current = await withRateLimitRetry(
      () => ai.files.get({ name: uploaded.name!, config: { abortSignal: signal } }),
      { maxAttempts: 3, baseDelayMs: 2000, signal }
    );
    checks += 1;
  }

  if (signal?.aborted) {
    if (uploaded.name) {
      void ai.files.delete({ name: uploaded.name }).catch(() => {});
    }
    throwIfAborted(signal);
  }

  if (current.state === 'FAILED') {
    throw new Error(`Gemini file processing failed for ${path.basename(filePath)}.`);
  }

  return current;
}

export interface TranscribeOptions {
  filePath: string;
  mimeType?: string;
  sha256?: string;
  durationMs?: number;
  forceRefresh?: boolean;
  aiClient?: GoogleGenAI;
  signal?: AbortSignal;
  onRetry?: (update: RetryStatusUpdate) => void;
  onRetryResume?: (nextAttempt: number, maxAttempts: number) => void;
}

export interface TranscribeResult {
  transcript: CachedAsrTranscript;
  fromCache: boolean;
}

export async function transcribeAudioWithCache(
  options: TranscribeOptions
): Promise<TranscribeResult> {
  const signal = options.signal;
  throwIfAborted(signal);
  await ensureWorkspaceDirs();
  const sha256 = options.sha256 ?? (await computeFileSha256(options.filePath));
  const durationMs =
    options.durationMs ?? (await readAudioDurationMs(options.filePath));
  throwIfAborted(signal);

  if (!options.forceRefresh) {
    const cached = await readCachedAsr(sha256);
    if (cached) {
      return { transcript: cached, fromCache: true };
    }
  }
  throwIfAborted(signal);

  if (durationMs > MAX_WORD_TIMESTAMP_DURATION_MS) {
    throw new Error(
      `Audio duration (${Math.round(durationMs / 60000)}m) exceeds the 30-minute cap required for word-level timestamps.`
    );
  }

  const ai = options.aiClient ?? getGenAIClient();
  const baseMimeType = options.mimeType ?? inferAudioMimeType(options.filePath);
  const prepared = await normalizeAudioForAsr(options.filePath, baseMimeType);

  try {
    const uploaded = await withRateLimitRetry(
      () => uploadAudioAndWait(ai, prepared.filePath, prepared.mimeType, signal),
      { onRetry: options.onRetry, onRetryResume: options.onRetryResume, signal }
    );

    try {
      throwIfAborted(signal);
      const interaction = await withRateLimitRetry(
        () =>
          ai.interactions.create(
            {
              model: TRANSCRIBE_MODEL,
              store: false,
              input: [
                {
                  type: 'audio',
                  uri: uploaded.uri!,
                  mime_type: (uploaded.mimeType ?? prepared.mimeType) as never,
                },
              ],
              generation_config: {
                transcription_config: {
                  language_codes: ['am-ET'],
                  mode: {
                    type: 'verbatim',
                    timestamp_granularities: ['word'],
                  },
                },
              },
            },
            signal ? { signal } : undefined
          ),
        { onRetry: options.onRetry, onRetryResume: options.onRetryResume, signal }
      );
      throwIfAborted(signal);

      const { fullText, words } = extractWordsFromInteraction(interaction);
      const transcript: CachedAsrTranscript = {
        audioSha256: sha256,
        model: TRANSCRIBE_MODEL,
        audioDurationMs: durationMs,
        fullText,
        words,
        createdAt: new Date().toISOString(),
      };

      const cachePath = getAsrCachePath(sha256);
      const serialized = JSON.stringify(transcript, null, 2);
      await fs.writeFile(cachePath, serialized, 'utf8');
      if (isR2Enabled()) {
        await r2PutText(`cache/${sha256}.asr.json`, serialized).catch(() => {
          // Best-effort remote cache upload
        });
      }
      return { transcript, fromCache: false };
    } finally {
      if (uploaded.name) {
        const cleanup = ai.files.delete({ name: uploaded.name }).catch(() => {
          // Best-effort remote cleanup
        });
        if (!signal?.aborted) {
          await cleanup;
        }
      }
    }
  } finally {
    await prepared.cleanup();
  }
}
