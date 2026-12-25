import {
  MediaResolution,
  ThinkingLevel,
  Type,
  type GoogleGenAI,
  type Schema,
} from '@google/genai';
import { z } from 'zod';
import type { OcrModel } from '../../shared/types.js';
import { getGenAIClient } from './client.js';
import {
  extractErrorStatus,
  isAbortError,
  throwIfAborted,
  withRateLimitRetry,
} from './retry.js';

export interface OcrImageInput {
  buffer: Buffer;
  mimeType: string;
}

export interface ExtractedLyricsResult {
  title?: string;
  artist?: string;
  lyrics: string;
  modelUsed: string;
}

const DEFAULT_OCR_MODEL: OcrModel = 'gemini-4-hydrogen';

const OcrResponseZod = z.object({
  title: z.string().optional(),
  artist: z.string().optional(),
  lyrics: z.string(),
});

const OCR_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Optional mezmur title if shown as a header/banner on the image.',
    },
    artist: {
      type: Type.STRING,
      description: 'Optional zemari/artist credit if shown at the bottom or top of the image.',
    },
    lyrics: {
      type: Type.STRING,
      description:
        'Extracted Amharic/Geez lyrics in reading order, with blank lines between stanzas and አዝ / chorus markers preserved.',
    },
  },
  required: ['lyrics'],
};

function buildOcrPrompt(imageCount: number): string {
  const multiPageNote =
    imageCount > 1
      ? `There are ${imageCount} images in page order. Concatenate their lyrics seamlessly in order.`
      : 'Extract the lyrics from this image.';

  return `You are an expert Ethiopian Orthodox Tewahedo Amharic and Ge'ez philologist transcribing a mezmur lyric graphic or screenshot into clean, exact text.
${multiPageNote}

STRICT EXTRACTION & VERIFICATION RULES:
1. READING ORDER & MULTI-COLUMN LAYOUTS:
   - Many mezmur cards have TWO columns (plus a title banner at the top and a zemari credit at the bottom).
   - Read the LEFT column completely from top to bottom FIRST, then read the RIGHT column from top to bottom.
   - Put the main title banner in "title" (if clearly a title header) and any zemari/singer credit (e.g. "ሊቀ መዘምራን ...", "ዘማሪ ...") in "artist" (do NOT include the title banner or bottom singer credit inside "lyrics").
2. FIDEL PRECISION & LINGUISTIC SENSE CHECK:
   - Carefully inspect every small Amharic/Ge'ez Fidel vowel stroke (orders 1–7) before committing each character.
   - Verify that EVERY word is a real, grammatically meaningful Amharic or Ge'ez word that fits the poetic and spiritual context of an Orthodox mezmur—never output garbled characters, gibberish, or non-Ethiopic scripts.
   - Preserve the exact printed homophone choice (ሀ/ሐ/ኀ, ሰ/ሠ, አ/ዐ, ጸ/ፀ) visible in the image.
3. STROPHIC STRUCTURE & CHORUS MARKERS:
   - Preserve line breaks within each stanza and put ONE blank line between stanzas.
   - Preserve chorus markers such as "አዝ", "❴አዝ❵", "[አዝ]", "(አዝ)", "አዝማች", or "አዝ=====" on their own line or inline exactly where they appear.
4. IGNORE DECORATION & WATERMARKS:
   - Ignore decorative crosses, angels, borders, page numbers, Telegram channel handles (@...), and t.me/... links.

Return strict JSON matching the schema.`;
}

async function runSingleOcrModel(
  ai: GoogleGenAI,
  model: OcrModel,
  images: OcrImageInput[],
  signal?: AbortSignal
): Promise<ExtractedLyricsResult> {
  const parts = [
    ...images.map((img) => ({
      inlineData: {
        data: img.buffer.toString('base64'),
        mimeType: img.mimeType || 'image/png',
      },
    })),
    { text: buildOcrPrompt(images.length) },
  ];

  const response = await withRateLimitRetry(
    () =>
      ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }] as never,
        config: {
          abortSignal: signal,
          mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MEDIUM,
          },
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          responseSchema: OCR_RESPONSE_SCHEMA,
        },
      }),
    { maxAttempts: 3, baseDelayMs: 2500, signal }
  );

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error(`Model ${model} returned an empty response while extracting lyrics.`);
  }

  const parsed = OcrResponseZod.parse(JSON.parse(rawText));
  return {
    title: parsed.title?.trim() || undefined,
    artist: parsed.artist?.trim() || undefined,
    lyrics: parsed.lyrics.replace(/\r\n/g, '\n').trim(),
    modelUsed: model,
  };
}

export async function extractLyricsFromImages(params: {
  images: OcrImageInput[];
  model?: OcrModel;
  aiClient?: GoogleGenAI;
  signal?: AbortSignal;
}): Promise<ExtractedLyricsResult> {
  if (params.images.length === 0) {
    throw new Error('At least one image is required for OCR extraction.');
  }
  throwIfAborted(params.signal);

  const ai = params.aiClient ?? getGenAIClient();
  const primaryModel = params.model ?? DEFAULT_OCR_MODEL;
  const fallbackOrder: OcrModel[] = [
    primaryModel,
    ...(primaryModel !== 'gemini-3.8-flash' ? (['gemini-3.8-flash'] as const) : []),
    ...(primaryModel !== 'gemini-3.7-flash' ? (['gemini-3.7-flash'] as const) : []),
    ...(primaryModel !== 'gemini-3.5-flash-lite'
      ? (['gemini-3.5-flash-lite'] as const)
      : []),
  ];

  let lastError: unknown;
  for (let i = 0; i < fallbackOrder.length; i++) {
    throwIfAborted(params.signal);
    const model = fallbackOrder[i];
    try {
      return await runSingleOcrModel(ai, model, params.images, params.signal);
    } catch (err) {
      lastError = err;
      if (params.signal?.aborted || isAbortError(err)) {
        throw err;
      }
      const status = extractErrorStatus(err);
      const isQuotaOrModelMissing = status === 429 || status === 404 || status === 503;
      if (!isQuotaOrModelMissing || i === fallbackOrder.length - 1) {
        throw err;
      }
    }
  }

  throw lastError;
}
