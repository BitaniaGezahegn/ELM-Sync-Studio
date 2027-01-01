import { ThinkingLevel, Type, type GoogleGenAI, type Schema } from '@google/genai';
import { z } from 'zod';
import {
  formatHistoryContextForPrompt,
  type AlignmentHistoryContext,
} from '../../shared/alignmentHistory.js';
import {
  hasLongerLinesInstruction,
  resolveEffectiveMaxWords,
} from '../../shared/aiPresets.js';
import {
  isOpenRouterModel,
  stripOpenRouterPrefix,
} from '../../shared/aiModels.js';
import { formatParsedLyricsForPrompt } from '../../shared/lyricParser.js';
import { postProcessAlignedLines } from '../../shared/postProcessor.js';
import type {
  AlignerModel,
  AsrWord,
  CachedAsrTranscript,
  ParsedLyrics,
  SyncedLine,
  ThinkingLevel as AppThinkingLevel,
} from '../../shared/types.js';
import { inferAudioMimeType } from '../audioInfo.js';
import { hasOpenRouterApiKey } from '../env.js';
import {
  callOpenRouterAlignment,
  extractJsonObjectText,
} from '../providers/openrouter.js';
import { getGenAIClient } from './client.js';
import {
  extractErrorStatus,
  isRetryableError,
  throwIfAborted,
  withRateLimitRetry,
  type RetryStatusUpdate,
} from './retry.js';
import { uploadAudioAndWait } from './transcribe.js';

const ALIGNER_FALLBACK_ORDER: AlignerModel[] = [
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.7-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-3.5-flash-lite',
];

const OPENROUTER_FALLBACK_ORDER: AlignerModel[] = [
  'openrouter:google/gemma-4-31b-it:free',
  'openrouter:openrouter/free',
];

export function buildAlignerModelChain(
  primary: AlignerModel,
  autoFallback = true,
  opts?: { includeOpenRouter?: boolean; isDirectAudio?: boolean }
): AlignerModel[] {
  const isDirectAudio = opts?.isDirectAudio ?? false;
  const includeOpenRouter =
    !isDirectAudio && (opts?.includeOpenRouter ?? hasOpenRouterApiKey());

  if (!autoFallback) {
    if (isDirectAudio && isOpenRouterModel(primary)) {
      return ['gemini-3.8-flash'];
    }
    return [primary];
  }

  const rawChain: AlignerModel[] = isOpenRouterModel(primary)
    ? [
        primary,
        'openrouter:openrouter/free',
        ...OPENROUTER_FALLBACK_ORDER,
        ...ALIGNER_FALLBACK_ORDER,
      ]
    : [
        primary,
        ...ALIGNER_FALLBACK_ORDER,
        ...(includeOpenRouter ? OPENROUTER_FALLBACK_ORDER : []),
      ];

  const seen = new Set<AlignerModel>();
  const deduped: AlignerModel[] = [];
  for (const m of rawChain) {
    if (isDirectAudio && isOpenRouterModel(m)) continue;
    if (!seen.has(m)) {
      seen.add(m);
      deduped.push(m);
    }
  }
  return deduped;
}

const AlignmentOutputZod = z.object({
  lines: z.array(
    z.object({
      startSec: z.number().min(0),
      endSec: z.number().min(0).optional(),
      text: z.string().min(1),
      confidence: z.enum(['high', 'medium', 'low']),
      isChorus: z.boolean().optional(),
      note: z.string().optional(),
    })
  ),
});

function buildAlignmentResponseSchema(includeEndSec: boolean): Schema {
  const properties: Record<string, Schema> = {
    startSec: {
      type: Type.NUMBER,
      description: 'Line start timestamp in seconds from audio start (e.g. 10.89).',
    },
    ...(includeEndSec
      ? {
          endSec: {
            type: Type.NUMBER,
            description: 'Optional line end timestamp in seconds.',
          },
        }
      : {}),
    text: {
      type: Type.STRING,
      description:
        'Exact canonical Amharic/Geez words from the lyric sheet (1 to maxWordsPerLine words).',
    },
    confidence: {
      type: Type.STRING,
      enum: ['high', 'medium', 'low'],
      description: 'Alignment confidence.',
    },
    isChorus: {
      type: Type.BOOLEAN,
      description: 'True if this line belongs to the chorus (Azmach).',
    },
    note: {
      type: Type.STRING,
      description:
        'Short explanation when medium/low confidence, repeated line, or split phrase.',
    },
  };

  return {
    type: Type.OBJECT,
    properties: {
      lines: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties,
          required: ['startSec', 'text', 'confidence'],
        },
      },
    },
    required: ['lines'],
  };
}

function mapThinkingLevel(level: AppThinkingLevel): ThinkingLevel {
  return level === 'low' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM;
}

export function formatCompactAsrTimeline(
  words: AsrWord[],
  pauseSplitThresholdMs: number
): string {
  if (words.length === 0) {
    return '(No word-level ASR timestamps returned.)';
  }
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (i > 0) {
      const prev = words[i - 1];
      const gapMs = w.startMs - prev.endMs;
      if (gapMs >= pauseSplitThresholdMs) {
        chunks.push(`[GAP ${(gapMs / 1000).toFixed(2)}s]`);
      }
    }
    const wordDurMs = w.endMs - w.startMs;
    chunks.push(`[${(w.startMs / 1000).toFixed(2)}] ${w.word}`);
    if (wordDurMs >= 1600) {
      chunks.push(`[HOLD ${(wordDurMs / 1000).toFixed(1)}s]`);
    }
  }
  return chunks.join(' ');
}

function buildAlignmentPrompt(params: {
  parsedLyrics: ParsedLyrics;
  audioDurationMs: number;
  maxWordsPerLine: number;
  pauseSplitThresholdMs: number;
  compactAsr?: string;
  aiNote?: string;
  historyContext?: AlignmentHistoryContext;
}): string {
  const durationSec = (params.audioDurationMs / 1000).toFixed(2);
  const hasCanonicalLyrics = params.parsedLyrics.sequence.length > 0;
  const trimmedNote = params.aiNote?.trim();
  const allowLongerLines = hasLongerLinesInstruction(trimmedNote);
  const effectiveMaxWords = resolveEffectiveMaxWords(
    params.maxWordsPerLine,
    trimmedNote
  );

  const historySection = formatHistoryContextForPrompt(params.historyContext);
  const noteSection = trimmedNote
    ? `\nUSER INSTRUCTIONS FOR THIS ALIGNMENT (HIGHEST PRIORITY — follow these carefully alongside spelling and timestamp accuracy):\n${trimmedNote}\n`
    : '';

  const sourceSection = params.compactAsr
    ? `COMPACT ASR WORD TIMELINE ([sec] word, [HOLD Xs] = sustained note/breath, [GAP Xs] = silence):\n${params.compactAsr}`
    : `AUDIO FILE ATTACHED DIRECTLY. Listen carefully across the entire ${durationSec}s track to locate every sung occurrence and exact startSec.`;

  if (!hasCanonicalLyrics) {
    const pacingBlock = allowLongerLines
      ? `2. PACING-AWARE LINE LENGTH (up to ${effectiveMaxWords} words per line, fuller phrases preferred):
   - Every output line MUST contain 1 to ${effectiveMaxWords} words. Never break a single word in half.
   - Prefer fuller poetic phrases rather than splitting aggressively into short 1–3 word chunks; only split when a phrase clearly ends or there is a major musical pause.`
      : `2. PACING-AWARE LINE SPLITTING (1 to ${effectiveMaxWords} words per line, ~2–4s rhythm):
   - Every output line MUST contain 1 to ${effectiveMaxWords} words. Never break a single word in half.
   - Split at [HOLD ...], [GAP ...], and natural poetic phrase boundaries into balanced 1–4 word lines (~2–4 seconds each).`;

    return `You are transcribing and synchronizing an Ethiopian Orthodox Tewahedo mezmur for an ELM lyrics player.
No written lyric sheet was provided, so you must produce clean, accurate Amharic/Ge'ez lines from the ${params.compactAsr ? 'ASR timeline' : 'audio'}.

TOTAL AUDIO DURATION: ${durationSec} seconds.

${sourceSection}

STRICT AUTO-TRANSCRIBE & PACING RULES:
1. FULL COVERAGE & NATURAL AMHARIC/GE'EZ TEXT:
   - Cover the ENTIRE audio recording from start to finish (do not stop early before ${durationSec}s).
   - Emit a SEPARATE timestamped line for EVERY sung phrase or repetition actually heard.
   - Clean up obvious ASR spacing splits or garbled punctuation into natural, readable Amharic/Ge'ez words.
   - If you recognize a recurring chorus/refrain sung multiple times:
     * On its FIRST full occurrence, emit every sub-line accurately with isChorus=true (this establishes the line splits and relative time-gaps).
     * On subsequent full repeats of that exact same chorus, you may emit ONE lightweight anchor line {"startSec": <exact start of the chorus's first word>, "text": "[[CHORUS_BLOCK]]", "confidence": "high", "isChorus": true} — our system will expand all lines and relative time-gaps automatically!
${pacingBlock}
3. TIMESTAMPS & CONFIDENCE:
   - startSec must match the exact moment the first word of that line begins to be sung, strictly monotonic across lines and within [0, ${durationSec}].
   - Use confidence="medium" for standard ASR-derived lines (no canonical sheet), "high" only when completely clear, and "low" when indistinct.
   - Omit optional endSec and note on standard clear lines (only include them when held, split, or uncertain) to maximize speed.
${historySection}${noteSection}
Return strict JSON matching the schema.`;
  }

  const structuredLyrics = formatParsedLyricsForPrompt(params.parsedLyrics);
  const canonicalPacingBlock = allowLongerLines
    ? `3. PACING-AWARE LINE LENGTH (up to ${effectiveMaxWords} words per line, fuller phrases preferred):
   - Every output line MUST contain 1 to ${effectiveMaxWords} words. Never break a single word in half.
   - Respect the user's preference for longer/fuller lines below: keep natural poetic input lines intact (do NOT aggressively split 4–${effectiveMaxWords} word lines into tiny 1–3 word chunks) unless a phrase exceeds ${effectiveMaxWords} words or has a very long musical break.`
    : `3. PACING-AWARE LINE SPLITTING (1 to ${effectiveMaxWords} words per line, ~2–4s rhythm):
   - Every output line MUST contain 1 to ${effectiveMaxWords} words. Never break a single word in half.
   - CRITICAL PACING RULE: Do NOT leave a 4–6 word input line unsplit just because it has <= ${effectiveMaxWords} words!
     * If a poetic input line spans >= 4.5 seconds total OR has a [HOLD ...] or [GAP ...] cue mid-line (after 1–3 words), SPLIT it cleanly into two balanced 1–3 word sub-lines at the [HOLD]/[GAP] or natural Amharic half-line boundary, giving each sub-line its own exact startSec (e.g. "በስምህ ታምኛለሁ" + "እንዳትተወኝ", "ፀጥታዬ ነህ ጌታ" + "ሰላም ዕረፍቴ").
     * Conversely, if a 2–4 word input line is sung crisply in < 4.2 seconds (e.g. "ፈተናው ወጅብ ቢበዛ"), keep it together as ONE line rather than over-splitting.`;

  return `You are synchronizing an Ethiopian Orthodox Tewahedo mezmur for an ELM lyrics player.

TOTAL AUDIO DURATION: ${durationSec} seconds.

CANONICAL LYRICS (MUST preserve exact Amharic/Ge'ez Fidel spelling from this sheet):
${structuredLyrics}

${sourceSection}

STRICT ALIGNMENT & PACING RULES:
1. FULL COVERAGE & SMART CHORUS REPEAT ANCHORS:
   - Align the ENTIRE audio recording from start to finish (do not stop early before ${durationSec}s).
   - FIRST CHORUS OCCURRENCE (SINGLE PASS): The FIRST time [CHORUS_STANZA] is sung, align ONE complete single pass line-by-line with accurate startSec and isChorus=true. This sets the canonical line splits and relative time-gaps between chorus lines.
   - SUBSEQUENT CHORUS REPEATS (INCLUDING DOUBLE OPENING): If the opening chorus is immediately sung a second time back-to-back, OR whenever [CHORUS_STANZA] is sung again later (for each [CHORUS_REPEAT_MARKER] or closing chorus reprise), you ONLY need to find when that repeat's FIRST word begins and emit ONE anchor object:
     {"startSec": <exact start of that repeat's first word>, "text": "[[CHORUS_BLOCK]]", "confidence": "high", "isChorus": true}
     Our engine automatically fills in the single chorus stanza from that anchor using the first chorus's relative time-gaps! (Do NOT put two back-to-back repeats into one double-length block; emit a [[CHORUS_BLOCK]] anchor for the 2nd pass too.)
   - Singers/choirs frequently repeat the final line of a stanza twice or add an unwritten closing chorus reprise — emit timestamps (or [[CHORUS_BLOCK]] anchors) for every sung occurrence heard.
2. SPELLING LOCK & AD-LIBS:
   - Every line MUST use the EXACT canonical Amharic/Ge'ez Fidel spelling from the canonical lyrics above (never invent alternate homophone spellings like ሀ/ሐ/ኀ, ሰ/ሠ, አ/ዐ, ጸ/ፀ; use ASR strictly as phonetic timing evidence).
   - If the singer/choir sings an intro, outro, or ad-lib phrase that does not appear anywhere on the canonical lyric sheet, include it with confidence="low" and note="unsheeted vocal phrase".
${canonicalPacingBlock}
4. TIMESTAMPS & CONFIDENCE:
   - startSec must match the exact moment the first word of that line begins to be sung, strictly monotonic across lines and within [0, ${durationSec}].
   - Use confidence="high" for crisp matches, "medium" for noisy/inferred splits or repeats, "low" for weak ASR matches or unsheeted vocal phrases.
   - Omit optional endSec and note on crisp "high" confidence lines (only set note when medium/low confidence, split, or unsheeted) to keep output concise and fast.
${historySection}${noteSection}
Return strict JSON matching the schema.`;
}

export interface AlignHymnOptions {
  parsedLyrics: ParsedLyrics;
  audioDurationMs: number;
  model: AlignerModel;
  thinkingLevel: AppThinkingLevel;
  maxWordsPerLine: number;
  pauseSplitThresholdMs: number;
  interludeTag?: string;
  interludeGapThresholdMs?: number;
  transcript?: CachedAsrTranscript;
  audioFilePath?: string;
  audioMimeType?: string;
  aiNote?: string;
  historyContext?: AlignmentHistoryContext;
  aiClient?: GoogleGenAI;
  signal?: AbortSignal;
  autoFallback?: boolean;
  retryBaseDelayMs?: number;
  onRetry?: (update: RetryStatusUpdate) => void;
  onRetryResume?: (nextAttempt: number, maxAttempts: number) => void;
  onModelFallback?: (
    fromModel: AlignerModel,
    toModel: AlignerModel,
    reason: string
  ) => void;
  onModelUsed?: (model: AlignerModel) => void;
  onProgress?: (statusText: string) => void;
}

export async function alignHymnLyrics(options: AlignHymnOptions): Promise<SyncedLine[]> {
  const signal = options.signal;
  throwIfAborted(signal);
  const ai = options.aiClient ?? getGenAIClient();
  const isDirectAudio = !options.transcript;
  const effectiveMaxWords = resolveEffectiveMaxWords(
    options.maxWordsPerLine,
    options.aiNote
  );

  if (isDirectAudio && !options.audioFilePath) {
    throw new Error('Either transcript or audioFilePath must be provided for alignment.');
  }

  let uploadedName: string | undefined;
  try {
    let contents: unknown;
    if (options.transcript) {
      const compactAsr = formatCompactAsrTimeline(
        options.transcript.words,
        options.pauseSplitThresholdMs
      );
      contents = buildAlignmentPrompt({
        parsedLyrics: options.parsedLyrics,
        audioDurationMs: options.audioDurationMs || options.transcript.audioDurationMs,
        maxWordsPerLine: options.maxWordsPerLine,
        pauseSplitThresholdMs: options.pauseSplitThresholdMs,
        compactAsr,
        aiNote: options.aiNote,
        historyContext: options.historyContext,
      });
    } else {
      const mimeType =
        options.audioMimeType ?? inferAudioMimeType(options.audioFilePath!);
      const uploaded = await withRateLimitRetry(
        () => uploadAudioAndWait(ai, options.audioFilePath!, mimeType, signal),
        { onRetry: options.onRetry, onRetryResume: options.onRetryResume, signal }
      );
      uploadedName = uploaded.name;

      const prompt = buildAlignmentPrompt({
        parsedLyrics: options.parsedLyrics,
        audioDurationMs: options.audioDurationMs,
        maxWordsPerLine: options.maxWordsPerLine,
        pauseSplitThresholdMs: options.pauseSplitThresholdMs,
        aiNote: options.aiNote,
        historyContext: options.historyContext,
      });

      contents = [
        {
          role: 'user',
          parts: [
            {
              fileData: {
                fileUri: uploaded.uri!,
                mimeType: uploaded.mimeType ?? mimeType,
              },
            },
            { text: prompt },
          ],
        },
      ];
    }

    const modelChain = buildAlignerModelChain(
      options.model,
      options.autoFallback ?? true,
      { isDirectAudio }
    );
    let rawText: string | undefined;
    let modelUsed: AlignerModel = options.model;
    let lastError: unknown;

    for (let i = 0; i < modelChain.length; i++) {
      throwIfAborted(signal);
      const candidateModel = modelChain[i];
      const isLastModel = i === modelChain.length - 1;
      try {
        if (isOpenRouterModel(candidateModel) && typeof contents === 'string') {
          const promptText = contents;
          rawText = await withRateLimitRetry(
            () =>
              callOpenRouterAlignment({
                model: stripOpenRouterPrefix(candidateModel),
                prompt: promptText,
                signal,
              }),
            {
              maxAttempts: isLastModel ? 3 : 1,
              baseDelayMs:
                options.retryBaseDelayMs ?? (isLastModel ? 3000 : 800),
              signal,
              onRetry: options.onRetry,
              onRetryResume: options.onRetryResume,
            }
          );
        } else {
          const responseSchema = buildAlignmentResponseSchema(
            Boolean(options.interludeTag?.trim())
          );
          rawText = await withRateLimitRetry(
            async () => {
              const config = {
                abortSignal: signal,
                thinkingConfig: {
                  thinkingLevel: mapThinkingLevel(options.thinkingLevel),
                },
                maxOutputTokens: 16384,
                responseMimeType: 'application/json',
                responseSchema,
              };
              if (typeof ai.models.generateContentStream === 'function') {
                const stream = await ai.models.generateContentStream({
                  model: candidateModel,
                  contents: contents as never,
                  config,
                });
                let collected = '';
                let streamedStarted = false;
                let lastReportedAt = 0;
                for await (const chunk of stream) {
                  throwIfAborted(signal);
                  if (chunk.text) {
                    collected += chunk.text;
                    const lineEstimate = (collected.match(/"startSec"/g) ?? []).length;
                    const now = Date.now();
                    if (!streamedStarted || now - lastReportedAt >= 2000) {
                      streamedStarted = true;
                      lastReportedAt = now;
                      options.onProgress?.(
                        lineEstimate > 0
                          ? `Receiving ${lineEstimate} aligned line(s) from ${candidateModel}…`
                          : `Receiving response from ${candidateModel}…`
                      );
                    }
                  }
                }
                return collected.trim();
              }
              const response = await ai.models.generateContent({
                model: candidateModel,
                contents: contents as never,
                config,
              });
              return response.text?.trim() ?? '';
            },
            {
              maxAttempts: isLastModel ? 3 : 1,
              baseDelayMs:
                options.retryBaseDelayMs ?? (isLastModel ? 3000 : 800),
              signal,
              onRetry: options.onRetry,
              onRetryResume: options.onRetryResume,
            }
          );
        }
        throwIfAborted(signal);
        modelUsed = candidateModel;
        break;
      } catch (err) {
        if (signal?.aborted) {
          throw err;
        }
        lastError = err;
        const status = extractErrorStatus(err);
        const canFallback =
          !isLastModel &&
          (status === 503 ||
            status === 429 ||
            status === 404 ||
            status === 502 ||
            status === 504 ||
            isRetryableError(err));
        if (!canFallback) {
          throw err;
        }
        const nextModel = modelChain[i + 1];
        const reason =
          status === 503
            ? '503 high demand'
            : status === 429
              ? '429 rate/quota limit'
              : status
                ? `HTTP ${status}`
                : 'transient error';
        options.onModelFallback?.(candidateModel, nextModel, reason);
      }
    }

    if (!rawText) {
      if (lastError) throw lastError;
      throw new Error(`Model ${modelUsed} returned an empty alignment response.`);
    }

    options.onModelUsed?.(modelUsed);

    const parsedJson = AlignmentOutputZod.parse(
      JSON.parse(extractJsonObjectText(rawText))
    );
    const rawLines = parsedJson.lines.map((line) => ({
      startMs: Math.round(line.startSec * 1000),
      endMs: typeof line.endSec === 'number' ? Math.round(line.endSec * 1000) : undefined,
      text: line.text,
      confidence: line.confidence,
      isChorus: line.isChorus,
      note: line.note,
    }));

    return postProcessAlignedLines(rawLines, {
      parsedLyrics: options.parsedLyrics,
      audioDurationMs: options.audioDurationMs || options.transcript?.audioDurationMs || 0,
      maxWordsPerLine: effectiveMaxWords,
      interludeTag: options.interludeTag,
      interludeGapThresholdMs: options.interludeGapThresholdMs,
    });
  } finally {
    if (uploadedName) {
      const cleanup = ai.files.delete({ name: uploadedName }).catch(() => {
        // Best-effort cleanup
      });
      if (!signal?.aborted) {
        await cleanup;
      }
    }
  }
}
