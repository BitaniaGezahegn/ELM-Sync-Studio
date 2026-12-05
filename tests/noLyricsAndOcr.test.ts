import { describe, expect, it, vi } from 'vitest';
import { alignHymnLyrics } from '../server/gemini/aligner.js';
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
});
