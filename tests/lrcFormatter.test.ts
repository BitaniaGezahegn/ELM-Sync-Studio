import { describe, expect, it } from 'vitest';
import {
  buildExportFileName,
  computeEffectiveTimestampMs,
  formatElmLrc,
  formatHeaderLine,
  formatTimestampMs,
  invertEffectiveTimestampMs,
  parseLrc,
  solveEndDriftMs,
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

  it('applies, solves, and inverts linear progressive drift cleanly', () => {
    const durationMs = 300_000; // 5 minutes
    // Line near start stays essentially anchored; midpoint shifts +1500ms; end shifts +3000ms
    expect(
      computeEffectiveTimestampMs(2000, { driftMs: 3000, durationMs })
    ).toBe(2020);
    expect(
      computeEffectiveTimestampMs(150_000, { driftMs: 3000, durationMs })
    ).toBe(151_500);
    expect(
      computeEffectiveTimestampMs(290_000, { driftMs: 3000, durationMs, globalOffsetMs: 100 })
    ).toBe(293_000);

    // Solving end drift from a late line sung 3s later than its timestamp
    const solved = solveEndDriftMs({
      lineStartMs: 280_000,
      actualAudioMs: 282_800,
      globalOffsetMs: 0,
      durationMs,
    });
    expect(solved).toBe(3000);
    expect(
      computeEffectiveTimestampMs(280_000, { driftMs: solved!, durationMs })
    ).toBe(282_800);

    // Rejects lines too close to 0:00 where division amplifies noise
    expect(
      solveEndDriftMs({
        lineStartMs: 2000,
        actualAudioMs: 2500,
        durationMs,
      })
    ).toBeNull();

    // Inverse mapping for manual stamping preserves effective playhead position
    const baseMs = invertEffectiveTimestampMs(151_500, {
      driftMs: 3000,
      durationMs,
    });
    expect(
      computeEffectiveTimestampMs(baseMs, { driftMs: 3000, durationMs })
    ).toBe(151_500);

    const driftedLrc = formatElmLrc({
      title: 'Test',
      artist: '',
      includeMusicSymbols: false,
      driftMs: 3000,
      durationMs,
      lines: [
        { id: '1', startMs: 150_000, text: 'First', confidence: 'high' },
        { id: '2', startMs: 300_000, text: 'Last', confidence: 'high' },
      ],
    });
    expect(driftedLrc).toContain('[02:31.50]First');
    expect(driftedLrc).toContain('[05:03.00]Last');
  });
});
