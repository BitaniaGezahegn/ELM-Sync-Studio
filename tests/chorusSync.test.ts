import { describe, expect, it } from 'vitest';
import {
  applyChorusSplitEdit,
  applyChorusTextEdit,
  syncChorusBlockToAllRepeats,
} from '../shared/chorusSync.js';
import type { SyncedLine } from '../shared/types.js';

describe('Chorus edit synchronization across occurrences', () => {
  const sampleLines: SyncedLine[] = [
    { id: '1', startMs: 1000, text: 'ድንግል በድንግልና ጸንሳ', confidence: 'medium', isChorus: true },
    { id: '2', startMs: 4000, text: 'በድንግልና ትወልዳለች', confidence: 'high', isChorus: true },
    { id: '3', startMs: 8000, text: 'ገና ሳይፀነስ ዘመኑ ሳይነጋ', confidence: 'high', isChorus: false },
    { id: '4', startMs: 45000, text: 'ድንግል በድንግልና ፀንሳ', confidence: 'high', isChorus: true },
    { id: '5', startMs: 48000, text: 'በድንግልና ትወልዳለች', confidence: 'high', isChorus: true },
  ];

  it('propagates chorus line text edits to matching and homophone-variant occurrences', () => {
    const res = applyChorusTextEdit(sampleLines, 0, 'ድንግል በድንግልና ፀንሳ', true);

    expect(res.updatedCount).toBe(2);
    expect(res.lines[0].text).toBe('ድንግል በድንግልና ፀንሳ');
    expect(res.lines[3].text).toBe('ድንግል በድንግልና ፀንሳ');
    expect(res.lines[3].startMs).toBe(45000);
    expect(res.lines[2].text).toBe('ገና ሳይፀነስ ዘመኑ ሳይነጋ');
  });

  it('respects syncEverywhere=false for one-off edits', () => {
    const res = applyChorusTextEdit(sampleLines, 0, 'ድንግል ብቻ', false);

    expect(res.updatedCount).toBe(1);
    expect(res.lines[0].text).toBe('ድንግል ብቻ');
    expect(res.lines[3].text).toBe('ድንግል በድንግልና ፀንሳ');
  });

  it('splits a chorus line across all occurrences with proportional timestamps', () => {
    const res = applyChorusSplitEdit(
      sampleLines,
      0,
      'ድንግል በድንግልና',
      'ፀንሳ',
      2500,
      true,
      60000
    );

    expect(res.splitCount).toBe(2);
    expect(res.lines).toHaveLength(7);
    expect(res.lines[0].text).toBe('ድንግል በድንግልና');
    expect(res.lines[1].text).toBe('ፀንሳ');
    expect(res.lines[1].startMs).toBe(2500);
    expect(res.lines[4].text).toBe('ድንግል በድንግልና');
    expect(res.lines[4].startMs).toBe(45000);
    expect(res.lines[5].text).toBe('ፀንሳ');
    expect(res.lines[5].startMs).toBe(46500);
    expect(res.lines[5].isChorus).toBe(true);
  });

  it('syncs a full chorus block to all repeating chorus blocks keeping timestamps', () => {
    const editedFirstBlock: SyncedLine[] = [
      { id: '1', startMs: 1000, text: 'አዲስ የመጀመሪያ መስመር', confidence: 'high', isChorus: true },
      { id: '2', startMs: 4000, text: 'አዲስ ሁለተኛ መስመር', confidence: 'high', isChorus: true },
      { id: '3', startMs: 8000, text: 'ስንኝ አንድ', confidence: 'high', isChorus: false },
      { id: '4', startMs: 45000, text: 'የተበላሸ ኤኤስአር ቃል', confidence: 'low', isChorus: true },
      { id: '5', startMs: 48000, text: 'የተበላሸ ሁለተኛ', confidence: 'low', isChorus: true },
    ];

    const res = syncChorusBlockToAllRepeats(editedFirstBlock, 0);
    expect(res.blocksUpdated).toBe(1);
    expect(res.lines[3].text).toBe('አዲስ የመጀመሪያ መስመር');
    expect(res.lines[3].startMs).toBe(45000);
    expect(res.lines[4].text).toBe('አዲስ ሁለተኛ መስመር');
    expect(res.lines[4].startMs).toBe(48000);
    expect(res.lines[2].text).toBe('ስንኝ አንድ');
  });
});
