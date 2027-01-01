import {
  detectChorusRunCycleLength,
  isChorusBlockPlaceholder,
} from './chorusSync.js';
import { normalizeAmharicForMatch, tokenSimilarity } from './homophones.js';
import type { LineConfidence, ParsedLyrics, SyncedLine } from './types.js';

export interface RawAlignedLineInput {
  startMs: number;
  endMs?: number;
  text: string;
  confidence?: LineConfidence;
  note?: string;
  isChorus?: boolean;
}

export interface PostProcessOptions {
  parsedLyrics: ParsedLyrics;
  audioDurationMs: number;
  maxWordsPerLine: number;
  interludeTag?: string;
  interludeGapThresholdMs?: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function buildCanonicalLookup(canonicalWords: string[]) {
  const exactSet = new Set<string>(canonicalWords);
  const homophoneBuckets = new Map<string, string[]>();

  for (const word of canonicalWords) {
    const norm = normalizeAmharicForMatch(word);
    if (!norm) continue;
    const bucket = homophoneBuckets.get(norm);
    if (bucket) {
      if (!bucket.includes(word)) bucket.push(word);
    } else {
      homophoneBuckets.set(norm, [word]);
    }
  }

  return { exactSet, homophoneBuckets, canonicalWords };
}

function restoreCanonicalToken(
  token: string,
  lookup: ReturnType<typeof buildCanonicalLookup>
): { word: string; restored: boolean; matchedSheet: boolean } {
  if (lookup.exactSet.has(token)) {
    return { word: token, restored: false, matchedSheet: true };
  }

  const norm = normalizeAmharicForMatch(token);
  if (!norm) {
    return { word: token, restored: false, matchedSheet: false };
  }

  const exactHomophones = lookup.homophoneBuckets.get(norm);
  if (exactHomophones && exactHomophones.length > 0) {
    return { word: exactHomophones[0], restored: true, matchedSheet: true };
  }

  // Fuzzy similarity restore (>= 0.80 normalized similarity)
  let bestWord: string | null = null;
  let bestSim = 0;
  for (const candidate of lookup.canonicalWords) {
    const sim = tokenSimilarity(token, candidate);
    if (sim > bestSim) {
      bestSim = sim;
      bestWord = candidate;
    }
  }

  if (bestWord && bestSim >= 0.8) {
    return { word: bestWord, restored: true, matchedSheet: true };
  }

  return { word: token, restored: false, matchedSheet: false };
}

function appendNote(existing: string | undefined, addition: string): string {
  if (!existing || !existing.trim()) return addition;
  if (existing.includes(addition)) return existing;
  return `${existing}; ${addition}`;
}

function expandChorusBlockPlaceholders(
  rawLines: RawAlignedLineInput[],
  parsedLyrics: ParsedLyrics
): RawAlignedLineInput[] {
  const hasPlaceholders = rawLines.some((item) =>
    isChorusBlockPlaceholder(item.text)
  );
  if (!hasPlaceholders) return rawLines;

  // Extract relative timing template from the first single pass of a concrete chorus block
  const rawTemplate: Array<{ text: string; offsetMs: number }> = [];
  let blockStartMs = -1;
  let collecting = false;
  for (const item of rawLines) {
    const cleaned = item.text.replace(/\s+/g, ' ').trim();
    if (!cleaned || isChorusBlockPlaceholder(cleaned)) {
      if (collecting && rawTemplate.length > 0) break;
      continue;
    }
    if (item.isChorus) {
      if (!collecting) {
        collecting = true;
        blockStartMs = Math.max(0, Math.round(item.startMs));
      }
      rawTemplate.push({
        text: cleaned,
        offsetMs: Math.max(0, Math.round(item.startMs) - blockStartMs),
      });
    } else if (collecting && rawTemplate.length > 0) {
      break;
    }
  }

  // Guard against a doubled opening chorus (e.g. sung twice back-to-back):
  // take only the first single cycle so [[CHORUS_BLOCK]] anchors don't expand 2x!
  const sheetHint = parsedLyrics.chorusStanza?.length
    ? [parsedLyrics.chorusStanza.length]
    : [];
  const singleCycleLen =
    rawTemplate.length >= 2
      ? detectChorusRunCycleLength(
          rawTemplate.map((t) => t.text),
          sheetHint
        )
      : rawTemplate.length;
  const template = rawTemplate.slice(0, singleCycleLen);

  // Fallback to canonical chorus lines with default 2.8s cadence if no full block was emitted
  const fallbackFromSheet =
    template.length === 0 && parsedLyrics.chorusStanza?.length
      ? parsedLyrics.chorusStanza.map((text, idx) => ({
          text,
          offsetMs: idx * 2800,
        }))
      : null;

  const activeTemplate = template.length > 0 ? template : fallbackFromSheet;
  if (!activeTemplate || activeTemplate.length === 0) {
    return rawLines.filter((item) => !isChorusBlockPlaceholder(item.text));
  }

  const expanded: RawAlignedLineInput[] = [];
  for (const item of rawLines) {
    if (!isChorusBlockPlaceholder(item.text)) {
      expanded.push(item);
      continue;
    }
    const anchorMs = Math.max(0, Math.round(Number.isFinite(item.startMs) ? item.startMs : 0));
    const baseConf: LineConfidence =
      template.length > 0 ? (item.confidence ?? 'high') : 'low';
    for (let k = 0; k < activeTemplate.length; k++) {
      const tpl = activeTemplate[k];
      expanded.push({
        startMs: anchorMs + tpl.offsetMs,
        text: tpl.text,
        confidence: baseConf,
        isChorus: true,
        note:
          template.length === 0
            ? 'inferred chorus pacing'
            : k === 0
              ? item.note
              : undefined,
      });
    }
  }
  return expanded;
}

export function postProcessAlignedLines(
  rawLines: RawAlignedLineInput[],
  options: PostProcessOptions
): SyncedLine[] {
  const {
    parsedLyrics,
    audioDurationMs,
    maxWordsPerLine,
    interludeTag = '',
    interludeGapThresholdMs = 7000,
  } = options;

  const expandedRawLines = expandChorusBlockPlaceholders(rawLines, parsedLyrics);
  const lookup = buildCanonicalLookup(parsedLyrics.canonicalWords);
  const maxDuration = Math.max(0, Math.round(audioDurationMs || 0));

  const processed: SyncedLine[] = [];
  let prevStartMs = -1;

  for (let i = 0; i < expandedRawLines.length; i++) {
    const item = expandedRawLines[i];
    const cleanedText = item.text.replace(/\s+/g, ' ').trim();
    if (!cleanedText) continue;

    let startMs = Math.round(Number.isFinite(item.startMs) ? item.startMs : 0);
    if (startMs < 0) startMs = 0;
    if (maxDuration > 0 && startMs > maxDuration) startMs = maxDuration;

    let confidence: LineConfidence = item.confidence ?? 'high';
    let note = item.note?.trim() || undefined;

    if (prevStartMs >= 0 && startMs < prevStartMs) {
      startMs = maxDuration > 0 ? Math.min(maxDuration, prevStartMs + 10) : prevStartMs + 10;
      confidence = 'low';
      note = appendNote(note, 'timestamp clamped monotonic');
    }
    prevStartMs = startMs;

    let endMs: number | undefined;
    if (typeof item.endMs === 'number' && Number.isFinite(item.endMs)) {
      endMs = Math.round(item.endMs);
      if (endMs < startMs) endMs = startMs;
      if (maxDuration > 0 && endMs > maxDuration) endMs = maxDuration;
    }

    // Canonical spelling lock & unsheeted vocal check
    const rawTokens = cleanedText.split(/\s+/);
    let anyRestored = false;
    let unmatchedCount = 0;
    const lockedTokens = rawTokens.map((tok) => {
      const res = restoreCanonicalToken(tok, lookup);
      if (res.restored) anyRestored = true;
      if (!res.matchedSheet) unmatchedCount += 1;
      return res.word;
    });

    const lockedText = lockedTokens.join(' ');
    const wordCount = lockedTokens.length;

    if (wordCount > maxWordsPerLine) {
      confidence = 'low';
      note = appendNote(note, `exceeds ${maxWordsPerLine} words (${wordCount})`);
    }

    if (rawTokens.length > 0 && unmatchedCount === rawTokens.length && lookup.canonicalWords.length > 0) {
      confidence = 'low';
      note = appendNote(note, 'unsheeted vocal phrase');
    } else if (anyRestored && confidence === 'high') {
      confidence = 'medium';
      note = appendNote(note, 'canonical spelling restored');
    }

    processed.push({
      id: `line-${i + 1}`,
      startMs,
      endMs,
      text: lockedText,
      confidence,
      note,
      isChorus: item.isChorus,
      spellingRestored: anyRestored,
    });
  }

  // Optional interlude/channel tag insertion on large instrumental gaps
  const trimmedTag = interludeTag.trim();
  if (!trimmedTag || processed.length === 0) {
    return processed;
  }

  const withInterludes: SyncedLine[] = [];
  for (let i = 0; i < processed.length; i++) {
    const curr = processed[i];
    withInterludes.push(curr);
    const next = processed[i + 1];
    if (next) {
      const anchorMs = curr.endMs ?? curr.startMs;
      const gap = next.startMs - anchorMs;
      if (gap >= interludeGapThresholdMs) {
        withInterludes.push({
          id: `interlude-${i + 1}`,
          startMs: Math.min(next.startMs - 500, anchorMs + 2000),
          text: trimmedTag,
          confidence: 'medium',
          note: 'instrumental interlude tag',
          isInterludeTag: true,
        });
      }
    }
  }

  return withInterludes;
}
