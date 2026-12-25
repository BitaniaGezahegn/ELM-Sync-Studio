import { describe, expect, it, vi } from 'vitest';
import {
  AI_NOTE_PRESETS,
  hasLongerLinesInstruction,
  hasPresetInNote,
  resolveEffectiveMaxWords,
  togglePresetInNote,
} from '../shared/aiPresets.js';
import { parseRawLyrics } from '../shared/lyricParser.js';
import { alignHymnLyrics } from '../server/gemini/aligner.js';
import { DEFAULT_CONFIG } from '../server/store.js';

describe('AI note presets and alignment instructions', () => {
  it('toggles presets and resolves conflicting longer/shorter line commands', () => {
    const longer = AI_NOTE_PRESETS.find((p) => p.id === 'longer_lines')!;
    const shorter = AI_NOTE_PRESETS.find((p) => p.id === 'shorter_lines')!;
    const repeats = AI_NOTE_PRESETS.find((p) => p.id === 'catch_repeats')!;

    let note = togglePresetInNote('Ignore spoken prayer at start', longer);
    expect(hasPresetInNote(note, longer)).toBe(true);
    expect(note).toContain('Ignore spoken prayer at start');

    note = togglePresetInNote(note, repeats);
    expect(hasPresetInNote(note, longer)).toBe(true);
    expect(hasPresetInNote(note, repeats)).toBe(true);

    // Toggling shorter removes longer while keeping other notes intact
    note = togglePresetInNote(note, shorter);
    expect(hasPresetInNote(note, shorter)).toBe(true);
    expect(hasPresetInNote(note, longer)).toBe(false);
    expect(hasPresetInNote(note, repeats)).toBe(true);
    expect(note).toContain('Ignore spoken prayer at start');

    // Toggling again removes it
    note = togglePresetInNote(note, shorter);
    expect(hasPresetInNote(note, shorter)).toBe(false);
  });

  it('relaxes maxWordsPerLine for longer-line presets and free-text instructions', () => {
    const longer = AI_NOTE_PRESETS.find((p) => p.id === 'longer_lines')!;
    const matchSheet = AI_NOTE_PRESETS.find((p) => p.id === 'keep_sheet_lines')!;

    expect(resolveEffectiveMaxWords(6, undefined)).toBe(6);
    expect(resolveEffectiveMaxWords(6, 'Catch all repeats')).toBe(6);
    expect(resolveEffectiveMaxWords(6, longer.instruction)).toBe(10);
    expect(resolveEffectiveMaxWords(6, matchSheet.instruction)).toBe(12);
    expect(resolveEffectiveMaxWords(6, 'Please make the lyrics lines longer')).toBe(10);
    expect(hasLongerLinesInstruction('Please keep lines together')).toBe(true);
    expect(hasLongerLinesInstruction('Use shorter splits')).toBe(false);
  });

  it('injects AI notes into alignment prompts and avoids flagging longer lines as low confidence', async () => {
    const longer = AI_NOTE_PRESETS.find((p) => p.id === 'longer_lines')!;
    const parsed = parseRawLyrics(
      'በስምህ ታምኛለሁ እንዳትተወኝ ጌታ ሆይ ሰላም ዕረፍቴ',
      DEFAULT_CONFIG.markerRules
    );

    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        lines: [
          {
            startSec: 1.0,
            endSec: 6.2,
            text: 'በስምህ ታምኛለሁ እንዳትተወኝ ጌታ ሆይ ሰላም ዕረፍቴ',
            confidence: 'high',
          },
        ],
      }),
    });

    const lines = await alignHymnLyrics({
      parsedLyrics: parsed,
      audioDurationMs: 30000,
      model: 'gemini-3.8-flash',
      thinkingLevel: 'low',
      maxWordsPerLine: 6,
      pauseSplitThresholdMs: 900,
      aiNote: `${longer.instruction}\nKeep the intro choir repeat.`,
      transcript: {
        audioSha256: 'sha-test',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 30000,
        fullText: 'በስምህ ታምኛለሁ እንዳትተወኝ ጌታ ሆይ ሰላም ዕረፍቴ',
        words: [{ word: 'በስምህ', startMs: 1000, endMs: 1500 }],
        createdAt: new Date().toISOString(),
      },
      aiClient: { models: { generateContent: mockGenerateContent } } as never,
    });

    const promptArg = mockGenerateContent.mock.calls[0][0] as { contents: string };
    expect(promptArg.contents).toContain('USER INSTRUCTIONS FOR THIS ALIGNMENT');
    expect(promptArg.contents).toContain('Keep the intro choir repeat.');
    expect(promptArg.contents).toContain('fuller phrases preferred');
    expect(promptArg.contents).not.toContain('Do NOT leave a 4–6 word input line unsplit');

    // 7-word line should stay high confidence because longer lines relaxed maxWordsPerLine to 10
    expect(lines).toHaveLength(1);
    expect(lines[0].confidence).toBe('high');
    expect(lines[0].note).toBeUndefined();
  });

  it('includes AI notes in auto-transcribe prompts when no lyric sheet is provided', async () => {
    const emptyParsed = parseRawLyrics('', DEFAULT_CONFIG.markerRules);
    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        lines: [
          {
            startSec: 2.0,
            text: 'ሰላም ለአንተ ይሁን',
            confidence: 'medium',
          },
        ],
      }),
    });

    await alignHymnLyrics({
      parsedLyrics: emptyParsed,
      audioDurationMs: 20000,
      model: 'gemini-3.8-flash',
      thinkingLevel: 'low',
      maxWordsPerLine: 6,
      pauseSplitThresholdMs: 900,
      aiNote: 'Ignore the spoken intro before 0:05.',
      transcript: {
        audioSha256: 'sha-empty',
        model: 'gemini-3.5-transcribe',
        audioDurationMs: 20000,
        fullText: 'ሰላም ለአንተ ይሁን',
        words: [{ word: 'ሰላም', startMs: 2000, endMs: 2500 }],
        createdAt: new Date().toISOString(),
      },
      aiClient: { models: { generateContent: mockGenerateContent } } as never,
    });

    const promptArg = mockGenerateContent.mock.calls[0][0] as { contents: string };
    expect(promptArg.contents).toContain('STRICT AUTO-TRANSCRIBE');
    expect(promptArg.contents).toContain('USER INSTRUCTIONS FOR THIS ALIGNMENT');
    expect(promptArg.contents).toContain('Ignore the spoken intro before 0:05.');
  });
});
