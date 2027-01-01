import { describe, expect, it } from 'vitest';
import {
  applyChorusAddLine,
  applyChorusChunkTemplate,
  applyChorusDeleteLine,
  applyChorusSplitEdit,
  applyChorusTextEdit,
  extractChorusBlockTemplate,
  getContiguousChorusBlocks,
  insertChorusBlockAt,
  removeChorusBlockAt,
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

  it('extracts and applies a chorus chunk template (add/delete/gap timing) across all chorus blocks', () => {
    const blocks = getContiguousChorusBlocks(sampleLines);
    const tpl = extractChorusBlockTemplate(sampleLines, blocks[0]);
    expect(tpl.map((t) => t.offsetMs)).toEqual([0, 3000]);

    // Add a 3rd chorus line (+5500ms after chorus start) and tweak 2nd line offset to +2500ms
    const modifiedTemplate = [
      tpl[0],
      { ...tpl[1], offsetMs: 2500 },
      { id: 'new-3', text: 'አዲስ ሦስተኛ መስመር', offsetMs: 5500 },
    ];

    const res = applyChorusChunkTemplate(sampleLines, {
      template: modifiedTemplate,
      applyRelativeTiming: true,
    });

    expect(res.blocksUpdated).toBe(2);
    // 3 chorus lines in block 1 + 1 verse + 3 chorus lines in block 2 = 7 lines
    expect(res.lines).toHaveLength(7);
    expect(res.lines[0].startMs).toBe(1000);
    expect(res.lines[1].startMs).toBe(3500);
    expect(res.lines[2].text).toBe('አዲስ ሦስተኛ መስመር');
    expect(res.lines[2].startMs).toBe(6500);

    // Verse untouched
    expect(res.lines[3]).toEqual(sampleLines[2]);

    // Second chorus block anchored at 45000 gets identical text + relative gaps
    expect(res.lines[4].startMs).toBe(45000);
    expect(res.lines[5].startMs).toBe(47500);
    expect(res.lines[6].text).toBe('አዲስ ሦስተኛ መስመር');
    expect(res.lines[6].startMs).toBe(50500);

    // Now delete the middle line from the template and apply again
    const reduced = applyChorusChunkTemplate(res.lines, {
      template: [modifiedTemplate[0], modifiedTemplate[2]],
      applyRelativeTiming: true,
    });
    expect(reduced.blocksUpdated).toBe(2);
    expect(reduced.lines).toHaveLength(5);
    expect(reduced.lines[1].startMs).toBe(6500);
    expect(reduced.lines[4].startMs).toBe(50500);
  });

  it('adds and deletes a chorus line across all matching occurrences when syncEverywhere=true', () => {
    const added = applyChorusAddLine(sampleLines, 1, {
      text: 'ተጨማሪ የአዝማች መስመር',
      gapMs: 2200,
      syncEverywhere: true,
      maxDurationMs: 120000,
    });
    expect(added.addedCount).toBe(2);
    expect(added.lines).toHaveLength(7);
    expect(added.lines[2].text).toBe('ተጨማሪ የአዝማች መስመር');
    expect(added.lines[2].startMs).toBe(6200);
    expect(added.lines[6].text).toBe('ተጨማሪ የአዝማች መስመር');
    expect(added.lines[6].startMs).toBe(50200);

    const deleted = applyChorusDeleteLine(added.lines, 2, true);
    expect(deleted.deletedCount).toBe(2);
    expect(deleted.lines).toHaveLength(5);
  });

  it('splits a doubled back-to-back opening chorus into separate single chorus blocks', () => {
    const doubledOpening: SyncedLine[] = [
      { id: '1', startMs: 1000, text: 'ድንግል በድንግልና ፀንሳ', confidence: 'high', isChorus: true },
      { id: '2', startMs: 4000, text: 'በድንግልና ትወልዳለች', confidence: 'high', isChorus: true },
      { id: '3', startMs: 8000, text: 'ድንግል በድንግልና ፀንሳ', confidence: 'high', isChorus: true },
      { id: '4', startMs: 11000, text: 'በድንግልና ትወልዳለች', confidence: 'high', isChorus: true },
      { id: '5', startMs: 20000, text: 'ገና ሳይፀነስ ዘመኑ ሳይነጋ', confidence: 'high', isChorus: false },
      { id: '6', startMs: 50000, text: 'ድንግል በድንግልና ፀንሳ', confidence: 'high', isChorus: true },
      { id: '7', startMs: 53000, text: 'በድንግልና ትወልዳለች', confidence: 'high', isChorus: true },
    ];

    const blocks = getContiguousChorusBlocks(doubledOpening);
    expect(blocks).toEqual([
      { startIdx: 0, endIdx: 1 },
      { startIdx: 2, endIdx: 3 },
      { startIdx: 5, endIdx: 6 },
    ]);

    const tpl = extractChorusBlockTemplate(doubledOpening, blocks[0]);
    expect(tpl).toHaveLength(2);
  });

  it('inserts and removes whole chorus blocks cleanly between verse lines', () => {
    const withInsert = insertChorusBlockAt(sampleLines, {
      anchorMs: 25000,
    });
    expect(withInsert.insertedCount).toBe(2);
    expect(withInsert.insertedStartIdx).toBe(3);
    expect(withInsert.lines).toHaveLength(7);
    expect(withInsert.lines[3]).toMatchObject({
      startMs: 25000,
      text: 'ድንግል በድንግልና ጸንሳ',
      isChorus: true,
    });
    expect(withInsert.lines[4]).toMatchObject({
      startMs: 28000,
      text: 'በድንግልና ትወልዳለች',
      isChorus: true,
    });

    const blocksAfterInsert = getContiguousChorusBlocks(withInsert.lines);
    expect(blocksAfterInsert).toHaveLength(3);

    const removedMiddle = removeChorusBlockAt(withInsert.lines, blocksAfterInsert[1]);
    expect(removedMiddle.removedCount).toBe(2);
    expect(removedMiddle.lines).toHaveLength(5);
    expect(getContiguousChorusBlocks(removedMiddle.lines)).toHaveLength(2);
  });
});
