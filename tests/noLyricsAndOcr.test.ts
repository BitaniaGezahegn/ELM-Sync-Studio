import { describe, expect, it, vi } from 'vitest';
import {
  alignHymnLyrics,
  buildAlignerModelChain,
} from '../server/gemini/aligner.js';
import { extractLyricsFromImages } from '../server/gemini/ocrLyrics.js';
import { DEFAULT_CONFIG } from '../server/store.js';
import { parseRawLyrics } from '../shared/lyricParser.js';

describe('No-Lyrics auto-transcribe and image OCR lyrics extraction', () => {
  it('runs alignHymnLyrics in auto-transcribe mode when parsedLyrics is empty', async () => {
    const emptyParsed = parseRawLyrics('', DEFAULT_CONFIG.markerRules);
    expect(emptyParsed.sequence).toHaveLength(0);

    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        lines: [
          {
            startSec: 1.5,
            endSec: 4.2,
            text: 'ድንግል በድንግልና ፀንሳ',
            confidence: 'medium',
            isChorus: true,
          },
          {
            startSec: 4.4,
            endSec: 7.0,
            text: 'በድንግልና ትወልዳለች',
            confidence: 'medium',
            isChorus: true,
          },
        ],
      }),
    });

    const mockAi = {
      models: { generateContent: mockGenerateContent },
    } as never;

    const lines = await alignHymnLyrics({
      parsedLyrics: emptyParsed,
      audioDurationMs: 60000,
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'low',
      maxWordsPerLine: 6,
      pauseSplitThresholdMs: 900,
      transcript: {
        audioSha256: 'abc123',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 60000,
        fullText: 'ድንግል በድንግልና ፀንሳ በድንግልና ትወልዳለች',
        words: [
          { word: 'ድንግል', startMs: 1500, endMs: 2100 },
          { word: 'በድንግልና', startMs: 2200, endMs: 3100 },
          { word: 'ፀንሳ', startMs: 3200, endMs: 4200 },
        ],
        createdAt: new Date().toISOString(),
      },
      aiClient: mockAi,
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateContent.mock.calls[0][0] as { contents: string };
    expect(callArg.contents).toContain('STRICT AUTO-TRANSCRIBE');
    expect(callArg.contents).not.toContain('CANONICAL LYRICS');

    expect(lines).toHaveLength(2);
    expect(lines[0].text).toBe('ድንግል በድንግልና ፀንሳ');
    expect(lines[0].confidence).toBe('medium');
    expect(lines[0].note).toBeUndefined();
    expect(lines[0].isChorus).toBe(true);
  });

  it('extracts title, artist, and lyrics from images via Gemini Vision', async () => {
    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        title: 'ድንግል በድንግልና',
        artist: 'ሊቀ መዘምራን ቴዎድሮስ ዮሴፍ',
        lyrics: 'ድንግል በድንግልና ፀንሳ\nበድንግልና ትወልዳለች\n\nአዝ\nሐር ወርቁን ስትፈትል',
      }),
    });

    const mockAi = {
      models: { generateContent: mockGenerateContent },
    } as never;

    const result = await extractLyricsFromImages({
      images: [{ buffer: Buffer.from('fake-img'), mimeType: 'image/jpeg' }],
      model: 'gemini-4-hydrogen',
      aiClient: mockAi,
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateContent.mock.calls[0][0] as {
      model: string;
      config: { mediaResolution: string; thinkingConfig: { thinkingLevel: string } };
    };
    expect(callArg.model).toBe('gemini-4-hydrogen');
    expect(callArg.config.mediaResolution).toBe('MEDIA_RESOLUTION_HIGH');
    expect(callArg.config.thinkingConfig.thinkingLevel).toBe('MEDIUM');
    expect(result.modelUsed).toBe('gemini-4-hydrogen');
    expect(result.title).toBe('ድንግል በድንግልና');
    expect(result.artist).toBe('ሊቀ መዘምራን ቴዎድሮስ ዮሴፍ');
    expect(result.lyrics).toContain('አዝ');

    await expect(extractLyricsFromImages({ images: [], aiClient: mockAi })).rejects.toThrow(
      'At least one image is required'
    );
  });

  it('falls back across Gemini models when primary alignment model returns 503', async () => {
    expect(buildAlignerModelChain('gemini-3.8-flash').slice(0, 3)).toEqual([
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-3.7-flash',
    ]);

    const parsed = parseRawLyrics('በስምህ ታምኛለሁ\n', DEFAULT_CONFIG.markerRules);
    const mockGenerateContent = vi.fn().mockImplementation(async (req: { model: string }) => {
      if (req.model === 'gemini-3.8-flash') {
        throw Object.assign(
          new Error(
            '{"error":{"code":503,"message":"High demand","status":"UNAVAILABLE"}}'
          ),
          { status: 503 }
        );
      }
      return {
        text: JSON.stringify({
          lines: [{ startSec: 1.0, text: 'በስምህ ታምኛለሁ', confidence: 'high' }],
        }),
      };
    });

    const fallbacks: Array<[string, string, string]> = [];
    let usedModel = '';

    const lines = await alignHymnLyrics({
      parsedLyrics: parsed,
      audioDurationMs: 20000,
      model: 'gemini-3.8-flash',
      thinkingLevel: 'medium',
      maxWordsPerLine: 6,
      pauseSplitThresholdMs: 900,
      retryBaseDelayMs: 1,
      transcript: {
        audioSha256: 'xyz',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 20000,
        fullText: 'በስምህ ታምኛለሁ',
        words: [{ word: 'በስምህ', startMs: 1000, endMs: 1500 }],
        createdAt: new Date().toISOString(),
      },
      aiClient: { models: { generateContent: mockGenerateContent } } as never,
      onModelFallback: (from, to, reason) => fallbacks.push([from, to, reason]),
      onModelUsed: (m) => {
        usedModel = m;
      },
    });

    expect(lines).toHaveLength(1);
    expect(usedModel).toBe('gemini-4-hydrogen');
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(fallbacks).toEqual([
      ['gemini-3.8-flash', 'gemini-4-hydrogen', '503 high demand'],
    ]);
  });

  it('streams chunks via generateContentStream and reports progress when supported', async () => {
    const parsed = parseRawLyrics('በስምህ ታምኛለሁ\n', DEFAULT_CONFIG.markerRules);
    const progressMessages: string[] = [];

    const mockGenerateContentStream = vi.fn().mockImplementation(async () => ({
      async *[Symbol.asyncIterator]() {
        yield { text: '{"lines":[{"startSec":1.0,' };
        yield { text: '"text":"በስምህ ታምኛለሁ","confidence":"high"}]}' };
      },
    }));

    const lines = await alignHymnLyrics({
      parsedLyrics: parsed,
      audioDurationMs: 20000,
      model: 'gemini-3.8-flash',
      thinkingLevel: 'medium',
      maxWordsPerLine: 6,
      pauseSplitThresholdMs: 900,
      transcript: {
        audioSha256: 'stream-test',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 20000,
        fullText: 'በስምህ ታምኛለሁ',
        words: [{ word: 'በስምህ', startMs: 1000, endMs: 1500 }],
        createdAt: new Date().toISOString(),
      },
      aiClient: { models: { generateContentStream: mockGenerateContentStream } } as never,
      onProgress: (msg) => progressMessages.push(msg),
    });

    expect(mockGenerateContentStream).toHaveBeenCalledTimes(1);
    expect(lines).toHaveLength(1);
    expect(lines[0].startMs).toBe(1000);
    expect(progressMessages.length).toBeGreaterThanOrEqual(1);
  });
});
