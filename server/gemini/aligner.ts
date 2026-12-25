import { ThinkingLevel, Type, type GoogleGenAI, type Schema } from '@google/genai';
import { z } from 'zod';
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
import { getGenAIClient } from './client.js';
import {
  throwIfAborted,
  withRateLimitRetry,
  type RetryStatusUpdate,
} from './retry.js';
import { uploadAudioAndWait } from './transcribe.js';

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

const ALIGNMENT_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    lines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          startSec: {
            type: Type.NUMBER,
            description: 'Line start timestamp in seconds from audio start (e.g. 10.89).',
          },
          endSec: {
            type: Type.NUMBER,
            description: 'Optional line end timestamp in seconds.',
          },
          text: {
            type: Type.STRING,
            description: 'Exact canonical Amharic/Geez words from the lyric sheet (1 to maxWordsPerLine words).',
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
            description: 'Short explanation when medium/low confidence, repeated line, or split phrase.',
          },
        },
        required: ['startSec', 'text', 'confidence'],
      },
    },
  },
  required: ['lines'],
};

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
}): string {
  const durationSec = (params.audioDurationMs / 1000).toFixed(2);
  const hasCanonicalLyrics = params.parsedLyrics.sequence.length > 0;

  const sourceSection = params.compactAsr
    ? `COMPACT ASR WORD TIMELINE ([sec] word, [HOLD Xs] = sustained note/breath, [GAP Xs] = silence):\n${params.compactAsr}`
    : `AUDIO FILE ATTACHED DIRECTLY. Listen carefully across the entire ${durationSec}s track to locate every sung occurrence and exact startSec.`;

  if (!hasCanonicalLyrics) {
    return `You are transcribing and synchronizing an Ethiopian Orthodox Tewahedo mezmur for an ELM lyrics player.
No written lyric sheet was provided, so you must produce clean, accurate Amharic/Ge'ez lines from the ${params.compactAsr ? 'ASR timeline' : 'audio'}.

TOTAL AUDIO DURATION: ${durationSec} seconds.

${sourceSection}

STRICT AUTO-TRANSCRIBE & PACING RULES:
1. FULL COVERAGE & NATURAL AMHARIC/GE'EZ TEXT:
   - Cover the ENTIRE audio recording from start to finish (do not stop early before ${durationSec}s).
   - Emit a SEPARATE timestamped line for EVERY sung phrase or repetition actually heard.
   - Clean up obvious ASR spacing splits or garbled punctuation into natural, readable Amharic/Ge'ez words.
   - If you recognize a recurring chorus/refrain sung multiple times, set isChorus=true on those chorus lines.
2. PACING-AWARE LINE SPLITTING (1 to ${params.maxWordsPerLine} words per line, ~2–4s rhythm):
   - Every output line MUST contain 1 to ${params.maxWordsPerLine} words. Never break a single word in half.
   - Split at [HOLD ...], [GAP ...], and natural poetic phrase boundaries into balanced 1–4 word lines (~2–4 seconds each).
3. TIMESTAMPS & CONFIDENCE:
   - startSec must match the exact moment the first word of that line begins to be sung, strictly monotonic across lines and within [0, ${durationSec}].
   - Use confidence="medium" for standard ASR-derived lines (no canonical sheet), "high" only when completely clear, and "low" when indistinct.

Return strict JSON matching the schema.`;
  }

  const structuredLyrics = formatParsedLyricsForPrompt(params.parsedLyrics);

  return `You are synchronizing an Ethiopian Orthodox Tewahedo mezmur for an ELM lyrics player.

TOTAL AUDIO DURATION: ${durationSec} seconds.

CANONICAL LYRICS (MUST preserve exact Amharic/Ge'ez Fidel spelling from this sheet):
${structuredLyrics}

${sourceSection}

STRICT ALIGNMENT & PACING RULES:
1. FULL COVERAGE & REPETITIONS:
   - Align the ENTIRE audio recording from start to finish (do not stop early before ${durationSec}s).
   - Expand EVERY [CHORUS_REPEAT_MARKER] using [CHORUS_STANZA].
   - Singers/choirs frequently sing the opening chorus TWICE, repeat the final line of each stanza TWICE, repeat an earlier verse near the end, or sing an unwritten closing chorus reprise at the end of the track. Emit a SEPARATE timestamped line for EVERY sung occurrence actually heard in the audio/ASR timeline.
2. SPELLING LOCK & AD-LIBS:
   - Every line MUST use the EXACT canonical Amharic/Ge'ez Fidel spelling from the canonical lyrics above (never invent alternate homophone spellings like ሀ/ሐ/ኀ, ሰ/ሠ, አ/ዐ, ጸ/ፀ; use ASR strictly as phonetic timing evidence).
   - If the singer/choir sings an intro, outro, or ad-lib phrase that does not appear anywhere on the canonical lyric sheet, include it with confidence="low" and note="unsheeted vocal phrase".
3. PACING-AWARE LINE SPLITTING (1 to ${params.maxWordsPerLine} words per line, ~2–4s rhythm):
   - Every output line MUST contain 1 to ${params.maxWordsPerLine} words. Never break a single word in half.
   - CRITICAL PACING RULE: Do NOT leave a 4–6 word input line unsplit just because it has <= ${params.maxWordsPerLine} words!
     * If a poetic input line spans >= 4.5 seconds total OR has a [HOLD ...] or [GAP ...] cue mid-line (after 1–3 words), SPLIT it cleanly into two balanced 1–3 word sub-lines at the [HOLD]/[GAP] or natural Amharic half-line boundary, giving each sub-line its own exact startSec (e.g. "በስምህ ታምኛለሁ" + "እንዳትተወኝ", "ፀጥታዬ ነህ ጌታ" + "ሰላም ዕረፍቴ").
     * Conversely, if a 2–4 word input line is sung crisply in < 4.2 seconds (e.g. "ፈተናው ወጅብ ቢበዛ"), keep it together as ONE line rather than over-splitting.
4. TIMESTAMPS & CONFIDENCE:
   - startSec must match the exact moment the first word of that line begins to be sung, strictly monotonic across lines and within [0, ${durationSec}].
   - Use confidence="high" for crisp matches, "medium" for noisy/inferred splits or repeats, "low" for weak ASR matches or unsheeted vocal phrases.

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
  aiClient?: GoogleGenAI;
  signal?: AbortSignal;
  onRetry?: (update: RetryStatusUpdate) => void;
  onRetryResume?: (nextAttempt: number, maxAttempts: number) => void;
}

export async function alignHymnLyrics(options: AlignHymnOptions): Promise<SyncedLine[]> {
  const signal = options.signal;
  throwIfAborted(signal);
  const ai = options.aiClient ?? getGenAIClient();
  const isDirectAudio = !options.transcript;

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

    throwIfAborted(signal);
    const response = await withRateLimitRetry(
      () =>
        ai.models.generateContent({
          model: options.model,
          contents: contents as never,
          config: {
            abortSignal: signal,
            thinkingConfig: {
              thinkingLevel: mapThinkingLevel(options.thinkingLevel),
            },
            maxOutputTokens: 16384,
            responseMimeType: 'application/json',
            responseSchema: ALIGNMENT_RESPONSE_SCHEMA,
          },
        }),
      { onRetry: options.onRetry, onRetryResume: options.onRetryResume, signal }
    );
    throwIfAborted(signal);

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error(`Model ${options.model} returned an empty alignment response.`);
    }

    const parsedJson = AlignmentOutputZod.parse(JSON.parse(rawText));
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
      maxWordsPerLine: options.maxWordsPerLine,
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
