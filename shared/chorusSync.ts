import { normalizeAmharicForMatch, tokenSimilarity } from './homophones.js';
import type { SyncedLine } from './types.js';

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

export function getContiguousChorusBlocks(
  lines: SyncedLine[]
): Array<{ startIdx: number; endIdx: number }> {
  const blocks: Array<{ startIdx: number; endIdx: number }> = [];
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const isCh = Boolean(lines[i].isChorus) && !lines[i].isInterludeTag;
    if (isCh && start === -1) {
      start = i;
    } else if (!isCh && start !== -1) {
      blocks.push({ startIdx: start, endIdx: i - 1 });
      start = -1;
    }
  }
  if (start !== -1) {
    blocks.push({ startIdx: start, endIdx: lines.length - 1 });
  }
  return blocks;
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
