import { describe, expect, it } from 'vitest';
import { parseTitleArtistFromFileName } from '../server/audioInfo.js';
import { DEFAULT_CONFIG } from '../server/store.js';

describe('Queue helpers and audio filename parsing', () => {
  it('auto-splits Title and Artist when " - " is present and leaves artist empty otherwise', () => {
    expect(parseTitleArtistFromFileName('በስምህ ታምኛለው - ዘማሪት ጽጌረዳ ጥላሁን.mp3')).toEqual({
      title: 'በስምህ ታምኛለው',
      artist: 'ዘማሪት ጽጌረዳ ጥላሁን',
    });
    expect(parseTitleArtistFromFileName('ፈተና ወጀብ ቢበዛ.mp3')).toEqual({
      title: 'ፈተና ወጀብ ቢበዛ',
      artist: '',
    });
  });

  it('uses quality-first default aligner settings and conservative free-tier cooldown', () => {
    expect(DEFAULT_CONFIG.rateLimitDelayMs).toBe(4000);
    expect(DEFAULT_CONFIG.maxWordsPerLine).toBe(6);
    expect(DEFAULT_CONFIG.alignerModel).toBe('gemini-3.8-flash');
    expect(DEFAULT_CONFIG.thinkingLevel).toBe('medium');
  });
});
