import { formatTimestampMs } from './lrcFormatter.js';
import type {
  AlignerModel,
  AlignmentSnapshot,
  AlignmentSnapshotReason,
  HymnItem,
  SyncedLine,
} from './types.js';

export const MAX_ALIGNMENT_HISTORY = 8;
const MAX_PROMPT_LINES = 120;
const MAX_PROMPT_CHARS = 5500;
const MAX_OLDER_RUN_SUMMARIES = 3;

export interface AlignmentLineStats {
  lineCount: number;
  flaggedCount: number;
  avgWordsPerLine: number;
}

export function computeLinesStats(lines: SyncedLine[]): AlignmentLineStats {
  if (lines.length === 0) {
    return { lineCount: 0, flaggedCount: 0, avgWordsPerLine: 0 };
  }

  let flaggedCount = 0;
  let totalWords = 0;
  let lyricLines = 0;

  for (const line of lines) {
    if (line.confidence !== 'high' || line.spellingRestored) {
      flaggedCount += 1;
    }
    if (!line.isInterludeTag) {
      const words = line.text.trim() ? line.text.trim().split(/\s+/).length : 0;
      totalWords += words;
      lyricLines += 1;
    }
  }

  const avgWordsPerLine =
    lyricLines > 0 ? Math.round((totalWords / lyricLines) * 10) / 10 : 0;

  return {
    lineCount: lines.length,
    flaggedCount,
    avgWordsPerLine,
  };
}

export function createAlignmentSnapshot(params: {
  id: string;
  createdAt?: string;
  mode?: 'asr' | 'audio_direct';
  model?: AlignerModel;
  aiNote?: string;
  lines: SyncedLine[];
  globalOffsetMs: number;
  driftMs?: number;
  status: HymnItem['status'];
  reason: AlignmentSnapshotReason;
}): AlignmentSnapshot {
  const clonedLines = params.lines.map((line) => ({ ...line }));
  const stats = computeLinesStats(clonedLines);
  return {
    id: params.id,
    createdAt: params.createdAt ?? new Date().toISOString(),
    mode: params.mode ?? 'asr',
    model: params.model,
    aiNote: params.aiNote?.trim() || undefined,
    lines: clonedLines,
    globalOffsetMs: params.globalOffsetMs,
    driftMs: params.driftMs,
    status: params.status === 'ready' ? 'ready' : 'needs_review',
    lineCount: stats.lineCount,
    flaggedCount: stats.flaggedCount,
    avgWordsPerLine: stats.avgWordsPerLine,
    reason: params.reason,
  };
}

export function prependAlignmentHistory(
  existing: AlignmentSnapshot[] | undefined,
  snapshot: AlignmentSnapshot,
  maxItems = MAX_ALIGNMENT_HISTORY
): AlignmentSnapshot[] {
  return [snapshot, ...(existing ?? [])].slice(0, maxItems);
}

export interface AlignmentHistoryContext {
  previousLines: SyncedLine[];
  previousOffsetMs: number;
  previousMode?: 'asr' | 'audio_direct';
  previousModel?: AlignerModel;
  previousAiNote?: string;
  olderRuns: Array<{
    createdAt: string;
    mode: 'asr' | 'audio_direct';
    lineCount: number;
    avgWordsPerLine: number;
    flaggedCount: number;
    aiNote?: string;
  }>;
}

export function buildAlignmentHistoryContext(
  hymn: Pick<
    HymnItem,
    | 'lines'
    | 'globalOffsetMs'
    | 'lastAlignmentMode'
    | 'lastAlignerModel'
    | 'lastAlignmentAiNote'
    | 'alignmentHistory'
  >
): AlignmentHistoryContext | undefined {
  const hasLines = hymn.lines.length > 0;
  const olderRuns = (hymn.alignmentHistory ?? [])
    .slice(0, MAX_OLDER_RUN_SUMMARIES)
    .map((snap) => ({
      createdAt: snap.createdAt,
      mode: snap.mode,
      lineCount: snap.lineCount,
      avgWordsPerLine: snap.avgWordsPerLine,
      flaggedCount: snap.flaggedCount,
      aiNote: snap.aiNote,
    }));

  if (!hasLines && olderRuns.length === 0) {
    return undefined;
  }

  return {
    previousLines: hymn.lines,
    previousOffsetMs: hymn.globalOffsetMs,
    previousMode: hymn.lastAlignmentMode,
    previousModel: hymn.lastAlignerModel,
    previousAiNote: hymn.lastAlignmentAiNote,
    olderRuns,
  };
}

function formatCompactNoteSnippet(note?: string): string {
  const clean = note?.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > 140 ? `${clean.slice(0, 137)}…` : clean;
}

export function formatHistoryContextForPrompt(
  ctx: AlignmentHistoryContext | undefined
): string {
  if (!ctx) return '';
  const hasLines = ctx.previousLines.length > 0;
  if (!hasLines && ctx.olderRuns.length === 0) return '';

  const out: string[] = [
    'PREVIOUS ALIGNMENT CONTEXT (reference from earlier run(s) — keep what worked well and apply the user\'s new instructions/fixes):',
  ];

  if (hasLines) {
    const stats = computeLinesStats(ctx.previousLines);
    const metaParts = [
      `${stats.lineCount} lines`,
      `avg ${stats.avgWordsPerLine} words/line`,
      `${stats.flaggedCount} flagged`,
    ];
    if (ctx.previousMode) metaParts.push(`mode=${ctx.previousMode}`);
    if (ctx.previousModel) metaParts.push(`model=${ctx.previousModel}`);
    out.push(`- Most recent previous run: ${metaParts.join(', ')}`);

    const prevNote = formatCompactNoteSnippet(ctx.previousAiNote);
    if (prevNote) {
      out.push(`- Previous AI note used: "${prevNote}"`);
    }

    const formattedLines: string[] = [];
    const total = ctx.previousLines.length;
    const indicesToShow: number[] = [];

    if (total <= MAX_PROMPT_LINES) {
      for (let i = 0; i < total; i++) indicesToShow.push(i);
    } else {
      const selected = new Set<number>();
      for (let i = 0; i < 60; i++) selected.add(i);
      for (let i = Math.max(0, total - 35); i < total; i++) selected.add(i);
      for (let i = 0; i < total && selected.size < MAX_PROMPT_LINES; i++) {
        const l = ctx.previousLines[i];
        if (l.confidence !== 'high' || l.spellingRestored) selected.add(i);
      }
      indicesToShow.push(...Array.from(selected).sort((a, b) => a - b));
    }

    let charCount = 0;
    let prevIdx = -1;
    let truncated = false;
    for (const idx of indicesToShow) {
      if (prevIdx >= 0 && idx > prevIdx + 1) {
        formattedLines.push(`... (${idx - prevIdx - 1} lines omitted) ...`);
      }
      const line = ctx.previousLines[idx];
      const effectiveMs = Math.max(0, line.startMs + (ctx.previousOffsetMs || 0));
      const tag =
        line.confidence !== 'high'
          ? ` [${line.confidence}${line.note ? `: ${line.note}` : ''}]`
          : line.isChorus
            ? ' [chorus]'
            : '';
      const entry = `${formatTimestampMs(effectiveMs)} ${line.text}${tag}`;
      if (charCount + entry.length > MAX_PROMPT_CHARS) {
        truncated = true;
        break;
      }
      formattedLines.push(entry);
      charCount += entry.length + 1;
      prevIdx = idx;
    }
    if (truncated) {
      formattedLines.push('... (truncated for length) ...');
    }

    out.push('- Previous timestamped output:');
    out.push(...formattedLines);
  }

  if (ctx.olderRuns.length > 0) {
    out.push('- Earlier run history:');
    ctx.olderRuns.forEach((run, i) => {
      const dateStr = run.createdAt.slice(0, 10);
      const noteSnippet = formatCompactNoteSnippet(run.aiNote);
      out.push(
        `  * ${i + 2} runs ago (${run.mode}, ${dateStr}): ${run.lineCount} lines, avg ${run.avgWordsPerLine} words/line, ${run.flaggedCount} flagged${noteSnippet ? ` — note: "${noteSnippet}"` : ''}`
      );
    });
  }

  return `\n${out.join('\n')}\n`;
}
