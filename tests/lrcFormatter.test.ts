import { describe, expect, it } from 'vitest';
import {
  buildExportFileName,
  formatElmLrc,
  formatHeaderLine,
  formatTimestampMs,
  parseLrc,
} from '../shared/lrcFormatter.js';

describe('ELM .lrc formatter and parser', () => {
  it('formats timestamps cleanly without centisecond overflow', () => {
    expect(formatTimestampMs(0)).toBe('[00:00.00]');
    expect(formatTimestampMs(10890)).toBe('[00:10.89]');
    expect(formatTimestampMs(59999)).toBe('[01:00.00]');
  });

  it('formats header line with and without artist and music symbols', () => {
    expect(formatHeaderLine('ፈተና ወጀብ ቢበዛ', 'ዘማሪት ፀዳለ ጎበዜ', true)).toBe(
      '[00:00.00]♪ ፈተና ወጀብ ቢበዛ - ዘማሪት ፀዳለ ጎበዜ ♪'
    );
    expect(formatHeaderLine('በስምህ ታምኛለው', '', true)).toBe(
      '[00:00.00]♪ በስምህ ታምኛለው ♪'
    );
    expect(formatHeaderLine('Test', 'Artist', false)).toBe('[00:00.00]Test - Artist');
  });

  it('formats ELM .lrc with NO space between ] and lyric text', () => {
    const lrc = formatElmLrc({
      title: 'ፈተና ወጀብ ቢበዛ',
      artist: 'ዘማሪት ፀዳለ ጎበዜ',
      includeMusicSymbols: true,
      globalOffsetMs: 100,
      lines: [
        { id: '1', startMs: 10790, text: 'ፈተናው ወጅብ ቢበዛ', confidence: 'high' },
      ],
    });

    expect(lrc).toBe(
      '[00:00.00]♪ ፈተና ወጀብ ቢበዛ - ዘማሪት ፀዳለ ጎበዜ ♪\n[00:10.89]ፈተናው ወጅብ ቢበዛ\n'
    );

    const parsed = parseLrc(lrc);
    expect(parsed.headerLine).toBe('[00:00.00]♪ ፈተና ወጀብ ቢበዛ - ዘማሪት ፀዳለ ጎበዜ ♪');
    expect(parsed.lines).toEqual([
      { startMs: 10890, text: 'ፈተናው ወጅብ ቢበዛ', isWatermark: false },
    ]);
  });

  it('builds safe export filenames', () => {
    expect(buildExportFileName('በስምህ ታምኛለው', 'ጽጌረዳ')).toBe('በስምህ ታምኛለው - ጽጌረዳ.lrc');
    expect(buildExportFileName('በስምህ ታምኛለው', '')).toBe('በስምህ ታምኛለው.lrc');
  });
});
