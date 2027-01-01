import { normalizeAmharicForMatch, tokenSimilarity } from './homophones.js';
import type { LineConfidence, SyncedLine } from './types.js';

export const CHORUS_BLOCK_PLACEHOLDER = '[[CHORUS_BLOCK]]';

export interface ChorusBlockRange {
  startIdx: number;
  endIdx: number;
}

export interface ChorusTemplateLine {
  id: string;
  text: string;
  offsetMs: number;
  confidence?: LineConfidence;
}

export function isChorusBlockPlaceholder(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    trimmed === CHORUS_BLOCK_PLACEHOLDER ||
    trimmed === '[CHORUS_BLOCK]' ||
    trimmed === '[[CHORUS_REPEAT]]' ||
    trimmed === '[CHORUS_REPEAT]' ||
    /^\[{1,2}CHORUS_(BLOCK|REPEAT)[^\]]*\]{1,2}$/i.test(trimmed)
  );
}

export function findMatchingChorusLineIndices(
  lines: SyncedLine[],
  sourceIdx: number
): number[] {
  const source = lines[sourceIdx];
  if (!source || source.isInterludeTag) return source ? [sourceIdx] : [];

  const sourceNorm = normalizeAmharicForMatch(source.text);
  if (!sourceNorm) return [sourceIdx];

  const matched: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i === sourceIdx) {
      matched.push(i);
      continue;
    }
    const candidate = lines[i];
    if (candidate.isInterludeTag) continue;

    const candNorm = normalizeAmharicForMatch(candidate.text);
    if (!candNorm) continue;

    if (candNorm === sourceNorm) {
      matched.push(i);
      continue;
    }

    if (
      source.isChorus &&
      candidate.isChorus &&
      tokenSimilarity(candidate.text, source.text) >= 0.78
    ) {
      matched.push(i);
    }
  }

  return matched;
}

export function applyChorusTextEdit(
  lines: SyncedLine[],
  sourceIdx: number,
  newText: string,
  syncEverywhere: boolean
): { lines: SyncedLine[]; updatedCount: number } {
  const cleaned = newText.replace(/\s+/g, ' ').trim();
  if (!cleaned || !lines[sourceIdx]) {
    return { lines, updatedCount: 0 };
  }

  const targetIndices = syncEverywhere
    ? findMatchingChorusLineIndices(lines, sourceIdx)
    : [sourceIdx];
  const targetSet = new Set(targetIndices);
  const sourceIsChorus = Boolean(lines[sourceIdx].isChorus);

  const nextLines = lines.map((line, i) => {
    if (!targetSet.has(i)) return line;
    return {
      ...line,
      text: cleaned,
      isChorus: line.isChorus || sourceIsChorus || undefined,
      spellingRestored: false,
    };
  });

  return {
    lines: nextLines,
    updatedCount: targetSet.size,
  };
}

export function applyChorusSplitEdit(
  lines: SyncedLine[],
  sourceIdx: number,
  leftText: string,
  rightText: string,
  midMs: number,
  syncEverywhere: boolean,
  maxDurationMs?: number
): { lines: SyncedLine[]; splitCount: number } {
  const left = leftText.replace(/\s+/g, ' ').trim();
  const right = rightText.replace(/\s+/g, ' ').trim();
  const source = lines[sourceIdx];
  if (!left || !right || !source) {
    return { lines, splitCount: 0 };
  }

  const sourceNextStart = lines[sourceIdx + 1]?.startMs ?? source.startMs + 3000;
  const sourceSpan = Math.max(200, sourceNextStart - source.startMs);
  const ratio = Math.max(0.15, Math.min(0.85, (midMs - source.startMs) / sourceSpan));

  const targetIndices = syncEverywhere
    ? findMatchingChorusLineIndices(lines, sourceIdx)
    : [sourceIdx];
  const targetSet = new Set(targetIndices);

  const nextLines: SyncedLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!targetSet.has(i)) {
      nextLines.push(line);
      continue;
    }

    let splitMidMs = midMs;
    if (i !== sourceIdx) {
      const nextStart = lines[i + 1]?.startMs ?? line.startMs + 3000;
      const span = Math.max(200, nextStart - line.startMs);
      splitMidMs = Math.round(line.startMs + span * ratio);
    }
    if (maxDurationMs && maxDurationMs > 0) {
      splitMidMs = Math.min(maxDurationMs, splitMidMs);
    }
    splitMidMs = Math.max(line.startMs, splitMidMs);

    nextLines.push({ ...line, text: left });
    nextLines.push({
      id: `line-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      startMs: splitMidMs,
      text: right,
      confidence: 'medium',
      isChorus: line.isChorus,
      note: 'manual split',
    });
  }

  return {
    lines: nextLines,
    splitCount: targetSet.size,
  };
}

function chorusLinesMatch(a: string, b: string): boolean {
  const na = normalizeAmharicForMatch(a);
  const nb = normalizeAmharicForMatch(b);
  if (na && nb && na === nb) return true;
  return tokenSimilarity(a, b) >= 0.72;
}

/**
 * Given a raw contiguous run of `isChorus` line texts, detects whether it
 * contains back-to-back repeated cycles of a single chorus stanza (for example,
 * when a mezmur opens by singing the 4-line chorus twice in a row -> 8 lines)
 * and returns the cycle length `p` if detected, or `texts.length` otherwise.
 */
export function detectChorusRunCycleLength(
  texts: string[],
  preferredLengths: number[] = []
): number {
  const len = texts.length;
  if (len < 2) return len;

  const isPeriodicSplit = (p: number): boolean => {
    if (p < 1 || p >= len || len % p !== 0) return false;
    const cycles = len / p;
    if (cycles < 2) return false;
    const minLineMatches = Math.ceil(p * 0.7);
    for (let c = 1; c < cycles; c++) {
      const sliceStart = c * p;
      if (!chorusLinesMatch(texts[sliceStart], texts[0])) return false;
      let matches = 0;
      for (let k = 0; k < p; k++) {
        if (chorusLinesMatch(texts[sliceStart + k], texts[k])) {
          matches += 1;
        }
      }
      if (matches < minLineMatches) return false;
    }
    return true;
  };

  // First honor lengths of standalone (unmerged) chorus blocks elsewhere in the song
  for (const pref of preferredLengths) {
    if (pref >= 1 && pref < len && isPeriodicSplit(pref)) {
      return pref;
    }
  }

  // Otherwise check exact multi-line periods (smallest p >= 2 first)
  for (let p = 2; p <= Math.floor(len / 2); p++) {
    if (!preferredLengths.includes(len) && isPeriodicSplit(p)) {
      return p;
    }
    // Even if another block has length `len`, split only if all blocks are doubled
    if (preferredLengths.includes(len) && isPeriodicSplit(p) && preferredLengths.every((l) => l === len)) {
      return p;
    }
  }

  return len;
}

export function getContiguousChorusBlocks(
  lines: SyncedLine[]
): ChorusBlockRange[] {
  const rawRuns: ChorusBlockRange[] = [];
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const isCh = Boolean(lines[i].isChorus) && !lines[i].isInterludeTag;
    if (isCh && start === -1) {
      start = i;
    } else if (!isCh && start !== -1) {
      rawRuns.push({ startIdx: start, endIdx: i - 1 });
      start = -1;
    }
  }
  if (start !== -1) {
    rawRuns.push({ startIdx: start, endIdx: lines.length - 1 });
  }

  if (rawRuns.length === 0) return [];

  const runLengths = rawRuns.map((r) => r.endIdx - r.startIdx + 1);
  const minRunLen = Math.min(...runLengths);
  const preferredLengths = [...new Set(runLengths)].sort((a, b) => a - b);

  const blocks: ChorusBlockRange[] = [];
  for (const run of rawRuns) {
    const runTexts = lines
      .slice(run.startIdx, run.endIdx + 1)
      .map((l) => l.text);
    const len = runTexts.length;
    const cycleLen = detectChorusRunCycleLength(runTexts, preferredLengths);

    if (cycleLen < len) {
      for (let off = 0; off < len; off += cycleLen) {
        blocks.push({
          startIdx: run.startIdx + off,
          endIdx: Math.min(run.endIdx, run.startIdx + off + cycleLen - 1),
        });
      }
    } else if (
      len > minRunLen &&
      minRunLen >= 2 &&
      chorusLinesMatch(runTexts[0], runTexts[minRunLen])
    ) {
      // Partial back-to-back repeat (e.g. 4 lines + 3-line repeat when standalone blocks are 4L)
      blocks.push({ startIdx: run.startIdx, endIdx: run.startIdx + minRunLen - 1 });
      blocks.push({ startIdx: run.startIdx + minRunLen, endIdx: run.endIdx });
    } else {
      blocks.push(run);
    }
  }

  return blocks;
}

export function extractChorusBlockTemplate(
  lines: SyncedLine[],
  blockRange?: ChorusBlockRange
): ChorusTemplateLine[] {
  const block = blockRange ?? getContiguousChorusBlocks(lines)[0];
  if (!block || block.startIdx < 0 || block.endIdx >= lines.length) {
    return [];
  }
  const anchorMs = lines[block.startIdx]?.startMs ?? 0;
  const out: ChorusTemplateLine[] = [];
  for (let i = block.startIdx; i <= block.endIdx; i++) {
    const line = lines[i];
    out.push({
      id: line.id,
      text: line.text,
      offsetMs: Math.max(0, Math.round(line.startMs - anchorMs)),
      confidence: line.confidence,
    });
  }
  return out;
}

function clampMs(ms: number, maxDurationMs?: number): number {
  const nonNeg = Math.max(0, Math.round(ms));
  if (maxDurationMs && maxDurationMs > 0) {
    return Math.min(maxDurationMs, nonNeg);
  }
  return nonNeg;
}

export function applyChorusChunkTemplate(
  lines: SyncedLine[],
  params: {
    template: ChorusTemplateLine[];
    targetBlocks?: ChorusBlockRange[];
    applyRelativeTiming?: boolean;
    anchorOverridesMs?: Record<number, number>;
    maxDurationMs?: number;
  }
): { lines: SyncedLine[]; blocksUpdated: number } {
  const cleanedTemplate = params.template
    .map((item) => ({
      ...item,
      text: item.text.replace(/\s+/g, ' ').trim(),
      offsetMs: Math.max(0, Math.round(item.offsetMs)),
    }))
    .filter((item) => item.text.length > 0);

  if (cleanedTemplate.length === 0) {
    return { lines, blocksUpdated: 0 };
  }

  const allBlocks = params.targetBlocks ?? getContiguousChorusBlocks(lines);
  if (allBlocks.length === 0) {
    return { lines, blocksUpdated: 0 };
  }

  const applyTiming = params.applyRelativeTiming ?? true;
  const targetsByStart = new Map<number, { blockIdx: number; block: ChorusBlockRange }>();
  allBlocks.forEach((block, blockIdx) => {
    targetsByStart.set(block.startIdx, { blockIdx, block });
  });

  const nextLines: SyncedLine[] = [];
  let idx = 0;
  let blocksUpdated = 0;

  while (idx < lines.length) {
    const hit = targetsByStart.get(idx);
    if (!hit) {
      nextLines.push(lines[idx]);
      idx += 1;
      continue;
    }

    const { blockIdx, block } = hit;
    const oldBlock = lines.slice(block.startIdx, block.endIdx + 1);
    const defaultAnchorMs = oldBlock[0]?.startMs ?? 0;
    const anchorMs = clampMs(
      params.anchorOverridesMs?.[blockIdx] ?? defaultAnchorMs,
      params.maxDurationMs
    );

    const baseOffset = cleanedTemplate[0].offsetMs;
    for (let k = 0; k < cleanedTemplate.length; k++) {
      const tpl = cleanedTemplate[k];
      const existing = oldBlock[k];
      let startMs: number;
      if (applyTiming) {
        const rel = Math.max(0, tpl.offsetMs - baseOffset);
        startMs = clampMs(anchorMs + rel, params.maxDurationMs);
      } else if (existing) {
        startMs =
          k === 0 && params.anchorOverridesMs?.[blockIdx] !== undefined
            ? anchorMs
            : existing.startMs;
      } else {
        const prevTplOffset = cleanedTemplate[k - 1]?.offsetMs ?? 0;
        const step = Math.max(500, tpl.offsetMs - prevTplOffset);
        const prevOutMs = nextLines[nextLines.length - 1]?.startMs ?? anchorMs;
        startMs = clampMs(prevOutMs + step, params.maxDurationMs);
      }

      nextLines.push({
        id:
          existing?.id ??
          `line-${Date.now()}-${blockIdx}-${k}-${Math.random().toString(36).slice(2, 6)}`,
        startMs,
        text: tpl.text,
        confidence: existing?.confidence ?? tpl.confidence ?? 'high',
        isChorus: true,
        note: k === 0 && existing?.note ? existing.note : undefined,
        spellingRestored: false,
      });
    }

    blocksUpdated += 1;
    idx = block.endIdx + 1;
  }

  return { lines: nextLines, blocksUpdated };
}

export function applyChorusAddLine(
  lines: SyncedLine[],
  sourceIdx: number,
  options: {
    text?: string;
    gapMs?: number;
    syncEverywhere: boolean;
    maxDurationMs?: number;
  }
): { lines: SyncedLine[]; addedCount: number; insertedIdx: number } {
  const source = lines[sourceIdx];
  if (!source) {
    return { lines, addedCount: 0, insertedIdx: sourceIdx };
  }

  const nextInSong = lines[sourceIdx + 1];
  const defaultGap =
    nextInSong && nextInSong.startMs > source.startMs + 400
      ? Math.min(3000, Math.round((nextInSong.startMs - source.startMs) / 2))
      : 2000;
  const gapMs = Math.max(200, Math.round(options.gapMs ?? defaultGap));
  const text = (options.text ?? source.text).replace(/\s+/g, ' ').trim() || source.text;

  const blocks = getContiguousChorusBlocks(lines);
  const sourceBlock = blocks.find(
    (b) => sourceIdx >= b.startIdx && sourceIdx <= b.endIdx
  );

  if (!options.syncEverywhere || !sourceBlock) {
    const startMs = clampMs(source.startMs + gapMs, options.maxDurationMs);
    const inserted: SyncedLine = {
      id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startMs,
      text,
      confidence: 'medium',
      isChorus: source.isChorus,
      note: 'added line',
    };
    const nextLines = [
      ...lines.slice(0, sourceIdx + 1),
      inserted,
      ...lines.slice(sourceIdx + 1),
    ];
    return { lines: nextLines, addedCount: 1, insertedIdx: sourceIdx + 1 };
  }

  const blockLen = sourceBlock.endIdx - sourceBlock.startIdx + 1;
  const posInBlock = sourceIdx - sourceBlock.startIdx;
  const matchingBlocks = blocks.filter(
    (b) => b.endIdx - b.startIdx + 1 === blockLen
  );
  const targetIndices = new Set(matchingBlocks.map((b) => b.startIdx + posInBlock));

  const nextLines: SyncedLine[] = [];
  let addedCount = 0;
  let insertedIdx = sourceIdx + 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    nextLines.push(line);
    if (targetIndices.has(i)) {
      const nextBlockLine =
        posInBlock + 1 < blockLen ? lines[i + 1] : undefined;
      const localGap =
        nextBlockLine && nextBlockLine.startMs > line.startMs + 400
          ? Math.min(gapMs, Math.round((nextBlockLine.startMs - line.startMs) / 2))
          : gapMs;
      const inserted: SyncedLine = {
        id: `line-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        startMs: clampMs(line.startMs + localGap, options.maxDurationMs),
        text,
        confidence: 'medium',
        isChorus: true,
        note: 'added chorus line',
      };
      nextLines.push(inserted);
      if (i === sourceIdx) {
        insertedIdx = nextLines.length - 1;
      }
      addedCount += 1;
    }
  }

  return { lines: nextLines, addedCount, insertedIdx };
}

export function applyChorusDeleteLine(
  lines: SyncedLine[],
  sourceIdx: number,
  syncEverywhere: boolean
): { lines: SyncedLine[]; deletedCount: number; nextSelectedIdx: number } {
  const source = lines[sourceIdx];
  if (!source) {
    return { lines, deletedCount: 0, nextSelectedIdx: sourceIdx };
  }

  const blocks = getContiguousChorusBlocks(lines);
  const sourceBlock = blocks.find(
    (b) => sourceIdx >= b.startIdx && sourceIdx <= b.endIdx
  );

  if (!syncEverywhere || !sourceBlock) {
    const nextLines = lines.filter((_, i) => i !== sourceIdx);
    return {
      lines: nextLines,
      deletedCount: 1,
      nextSelectedIdx: Math.max(0, Math.min(sourceIdx, nextLines.length - 1)),
    };
  }

  const blockLen = sourceBlock.endIdx - sourceBlock.startIdx + 1;
  const posInBlock = sourceIdx - sourceBlock.startIdx;
  const matchingBlocks = blocks.filter(
    (b) => b.endIdx - b.startIdx + 1 === blockLen
  );
  const deleteSet = new Set(matchingBlocks.map((b) => b.startIdx + posInBlock));

  let removedBeforeSource = 0;
  for (const idx of deleteSet) {
    if (idx < sourceIdx) removedBeforeSource += 1;
  }

  const nextLines = lines.filter((_, i) => !deleteSet.has(i));
  const nextSelectedIdx = Math.max(
    0,
    Math.min(sourceIdx - removedBeforeSource, nextLines.length - 1)
  );
  return {
    lines: nextLines,
    deletedCount: deleteSet.size,
    nextSelectedIdx,
  };
}

export function syncChorusBlockToAllRepeats(
  lines: SyncedLine[],
  sourceIdx: number
): { lines: SyncedLine[]; blocksUpdated: number } {
  const blocks = getContiguousChorusBlocks(lines);
  const sourceBlock = blocks.find(
    (b) => sourceIdx >= b.startIdx && sourceIdx <= b.endIdx
  );
  if (!sourceBlock) {
    return { lines, blocksUpdated: 0 };
  }

  const blockLen = sourceBlock.endIdx - sourceBlock.startIdx + 1;
  const sourceLines = lines.slice(sourceBlock.startIdx, sourceBlock.endIdx + 1);
  const matchingBlocks = blocks.filter(
    (b) =>
      b.startIdx !== sourceBlock.startIdx && b.endIdx - b.startIdx + 1 === blockLen
  );

  if (matchingBlocks.length === 0) {
    return { lines, blocksUpdated: 0 };
  }

  const nextLines = [...lines];
  for (const targetBlock of matchingBlocks) {
    for (let offset = 0; offset < blockLen; offset++) {
      const targetIdx = targetBlock.startIdx + offset;
      nextLines[targetIdx] = {
        ...nextLines[targetIdx],
        text: sourceLines[offset].text,
        spellingRestored: false,
      };
    }
  }

  return {
    lines: nextLines,
    blocksUpdated: matchingBlocks.length,
  };
}

export function findInsertAfterIdxForTimestamp(
  lines: SyncedLine[],
  anchorMs: number
): number {
  let insertAfter = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startMs <= anchorMs) {
      insertAfter = i;
    } else {
      break;
    }
  }
  return insertAfter;
}

export function insertChorusBlockAt(
  lines: SyncedLine[],
  params: {
    anchorMs: number;
    template?: ChorusTemplateLine[];
    insertAfterIdx?: number;
    maxDurationMs?: number;
  }
): { lines: SyncedLine[]; insertedStartIdx: number; insertedCount: number } {
  const sourceTemplate =
    params.template && params.template.length > 0
      ? params.template
      : extractChorusBlockTemplate(lines);
  const cleanedTemplate = sourceTemplate
    .map((item) => ({
      ...item,
      text: item.text.replace(/\s+/g, ' ').trim(),
      offsetMs: Math.max(0, Math.round(item.offsetMs)),
    }))
    .filter((item) => item.text.length > 0);

  if (cleanedTemplate.length === 0) {
    return { lines, insertedStartIdx: 0, insertedCount: 0 };
  }

  const safeAnchorMs = clampMs(params.anchorMs, params.maxDurationMs);
  const baseOffset = cleanedTemplate[0].offsetMs;
  const insertAfter =
    params.insertAfterIdx !== undefined
      ? Math.max(-1, Math.min(lines.length - 1, params.insertAfterIdx))
      : findInsertAfterIdxForTimestamp(lines, safeAnchorMs);

  const insertedLines: SyncedLine[] = cleanedTemplate.map((tpl, k) => ({
    id: `line-${Date.now()}-${k}-${Math.random().toString(36).slice(2, 6)}`,
    startMs: clampMs(
      safeAnchorMs + Math.max(0, tpl.offsetMs - baseOffset),
      params.maxDurationMs
    ),
    text: tpl.text,
    confidence: tpl.confidence ?? 'medium',
    isChorus: true,
    note: k === 0 ? 'inserted chorus block' : undefined,
    spellingRestored: false,
  }));

  const insertPos = insertAfter + 1;
  const nextLines = [
    ...lines.slice(0, insertPos),
    ...insertedLines,
    ...lines.slice(insertPos),
  ];

  return {
    lines: nextLines,
    insertedStartIdx: insertPos,
    insertedCount: insertedLines.length,
  };
}

export function removeChorusBlockAt(
  lines: SyncedLine[],
  blockRange: ChorusBlockRange
): { lines: SyncedLine[]; removedCount: number; nextSelectedIdx: number } {
  const start = Math.max(0, blockRange.startIdx);
  const end = Math.min(lines.length - 1, blockRange.endIdx);
  if (start > end) {
    return { lines, removedCount: 0, nextSelectedIdx: 0 };
  }
  const removedCount = end - start + 1;
  const nextLines = [
    ...lines.slice(0, start),
    ...lines.slice(end + 1),
  ];
  const nextSelectedIdx = Math.max(
    0,
    Math.min(start, nextLines.length - 1)
  );
  return {
    lines: nextLines,
    removedCount,
    nextSelectedIdx,
  };
}
