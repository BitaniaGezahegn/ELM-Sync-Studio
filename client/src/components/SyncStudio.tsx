import {
  AlertTriangle,
  AudioLines,
  Ban,
  CheckCircle2,
  Clock,
  CopyPlus,
  Eye,
  FileEdit,
  Filter,
  History,
  ListPlus,
  Loader2,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  Repeat,
  Rocket,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatAlignerModelLabel } from '../../../shared/aiModels.js';
import {
  applyChorusAddLine,
  applyChorusDeleteLine,
  applyChorusSplitEdit,
  applyChorusTextEdit,
  extractChorusBlockTemplate,
  findMatchingChorusLineIndices,
  getContiguousChorusBlocks,
  insertChorusBlockAt,
  removeChorusBlockAt,
  syncChorusBlockToAllRepeats,
  type ChorusBlockRange,
} from '../../../shared/chorusSync.js';
import {
  computeEffectiveTimestampMs,
  formatElmLrc,
  formatHeaderLine,
  formatTimestampMs,
  invertEffectiveTimestampMs,
  solveEndDriftMs,
} from '../../../shared/lrcFormatter.js';
import type {
  AlignerModel,
  AppConfig,
  HymnItem,
  QueueRuntimeStatus,
  SyncedLine,
} from '../../../shared/types.js';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts.js';
import { AiModelSelect } from './AiModelSelect.js';
import { AiNoteComposer } from './AiNoteComposer.js';
import { AudioBar } from './AudioBar.js';
import { ChorusBlockModal } from './ChorusBlockModal.js';
import { ExportMenu } from './ExportMenu.js';
import { HistoryDrawer } from './HistoryDrawer.js';
import { LyricsEditorPanel } from './LyricsEditorPanel.js';

interface SyncStudioProps {
  hymn: HymnItem;
  runtime: QueueRuntimeStatus;
  config: AppConfig | null;
  hasOpenRouterKey?: boolean;
  maxWordsPerLine: number;
  onPatch: (
    id: string,
    patch: Partial<{
      title: string;
      artist: string;
      includeMusicSymbols: boolean;
      released: boolean;
      rawLyrics: string;
      aiNote: string;
      lines: SyncedLine[];
      globalOffsetMs: number;
      driftMs: number;
      status: HymnItem['status'];
    }>
  ) => Promise<void>;
  onSaveConfig: (nextConfig: AppConfig) => Promise<void>;
  onRealign: (
    id: string,
    mode: 'asr' | 'audio_direct',
    aiNote?: string,
    useHistoryContext?: boolean
  ) => Promise<void>;
  onRestoreHistory: (id: string, snapshotId: string) => Promise<void>;
  onDeleteHistory: (id: string, snapshotId: string) => Promise<void>;
  onClearHistory: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onNotify?: (message: string) => void;
}

export function SyncStudio({
  hymn,
  runtime,
  config,
  hasOpenRouterKey = true,
  maxWordsPerLine,
  onPatch,
  onSaveConfig,
  onRealign,
  onRestoreHistory,
  onDeleteHistory,
  onClearHistory,
  onCancel,
  onNotify,
}: SyncStudioProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const listScrollRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(hymn.audioDurationMs);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [titleDraft, setTitleDraft] = useState(hymn.title);
  const [artistDraft, setArtistDraft] = useState(hymn.artist);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [showLrcPreview, setShowLrcPreview] = useState(false);
  const [customOffsetInput, setCustomOffsetInput] = useState('0');
  const [customDriftInput, setCustomDriftInput] = useState('0');
  const [rawModalOpen, setRawModalOpen] = useState(false);
  const [rawLyricsDraft, setRawLyricsDraft] = useState(hymn.rawLyrics);
  const [savingRawLyrics, setSavingRawLyrics] = useState(false);
  const [aiNoteModalOpen, setAiNoteModalOpen] = useState(false);
  const [aiNoteDraft, setAiNoteDraft] = useState(hymn.aiNote ?? '');
  const [useHistoryContext, setUseHistoryContext] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chorusChunkOpen, setChorusChunkOpen] = useState(false);
  const [chorusChunkInitialIdx, setChorusChunkInitialIdx] = useState(0);
  const [savingAiNote, setSavingAiNote] = useState(false);
  const [syncChorusEdits, setSyncChorusEdits] = useState(true);
  const [editSyncThisTime, setEditSyncThisTime] = useState(true);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    setCancelling(false);
  }, [hymn.id, hymn.status]);

  useEffect(() => {
    setTitleDraft(hymn.title);
    setArtistDraft(hymn.artist);
    setDurationMs(hymn.audioDurationMs);
    setCurrentTimeMs(0);
    setIsPlaying(false);
    setSelectedIdx(0);
    setEditingLineId(null);
    setCustomOffsetInput(String(hymn.globalOffsetMs));
    setCustomDriftInput(String(hymn.driftMs ?? 0));
    setRawModalOpen(false);
    setRawLyricsDraft(hymn.rawLyrics);
    setAiNoteModalOpen(false);
    setAiNoteDraft(hymn.aiNote ?? '');
    setUseHistoryContext(true);
    setHistoryOpen(false);
  }, [hymn.id]);

  useEffect(() => {
    setCustomOffsetInput(String(hymn.globalOffsetMs));
  }, [hymn.globalOffsetMs]);

  useEffect(() => {
    setCustomDriftInput(String(hymn.driftMs ?? 0));
  }, [hymn.driftMs]);

  const timingDurationMs = durationMs || hymn.audioDurationMs;

  const activeLineIdx = useMemo(() => {
    if (hymn.lines.length === 0) return -1;
    let active = -1;
    for (let i = 0; i < hymn.lines.length; i++) {
      const effectiveMs = computeEffectiveTimestampMs(hymn.lines[i].startMs, {
        globalOffsetMs: hymn.globalOffsetMs,
        driftMs: hymn.driftMs,
        durationMs: timingDurationMs,
      });
      if (effectiveMs <= currentTimeMs + 80) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }, [hymn.lines, hymn.globalOffsetMs, hymn.driftMs, timingDurationMs, currentTimeMs]);

  useEffect(() => {
    if (!isPlaying || activeLineIdx < 0) return;
    const container = listScrollRef.current;
    const activeLine = hymn.lines[activeLineIdx];
    const activeEl = activeLine ? rowRefs.current[activeLine.id] : null;
    if (!container || !activeEl) return;

    // Include the next visible line (N+1) below the active line when scrolling
    let nextEl: HTMLDivElement | null = null;
    for (let i = activeLineIdx + 1; i < hymn.lines.length; i++) {
      const candidate = hymn.lines[i];
      if (
        flaggedOnly &&
        candidate.confidence === 'high' &&
        !candidate.spellingRestored
      ) {
        continue;
      }
      const el = rowRefs.current[candidate.id];
      if (el) {
        nextEl = el;
        break;
      }
    }

    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const activeTop = activeRect.top - containerRect.top + container.scrollTop;
    const bottomEl = nextEl ?? activeEl;
    const bottomRect = bottomEl.getBoundingClientRect();
    const targetBottom = bottomRect.bottom - containerRect.top + container.scrollTop;

    const topPad = 8;
    const bottomPad = 12;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;

    let nextScrollTop: number | null = null;
    if (activeTop < viewTop + topPad) {
      nextScrollTop = Math.max(0, activeTop - topPad);
    } else if (targetBottom + bottomPad > viewBottom) {
      const desired = targetBottom + bottomPad - container.clientHeight;
      // On very short viewports, never push the active line (N) off the top edge
      nextScrollTop = Math.max(0, Math.min(desired, activeTop - topPad));
    }

    if (nextScrollTop !== null && Math.abs(nextScrollTop - viewTop) > 1) {
      container.scrollTo({ top: nextScrollTop, behavior: 'smooth' });
    }
  }, [activeLineIdx, isPlaying, hymn.lines, flaggedOnly]);

  const flaggedIndices = useMemo(
    () =>
      hymn.lines
        .map((l, idx) =>
          l.confidence !== 'high' || l.spellingRestored ? idx : -1
        )
        .filter((idx) => idx >= 0),
    [hymn.lines]
  );

  const seekMs = (ms: number) => {
    const audio = audioRef.current;
    const clamped = Math.max(0, Math.min(durationMs || ms, ms));
    setCurrentTimeMs(clamped);
    if (audio) {
      audio.currentTime = clamped / 1000;
    }
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  };

  const changeRate = (rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };

  const commitLines = (nextLines: SyncedLine[]) => {
    void onPatch(hymn.id, { lines: nextLines });
  };

  const handleNudgeLine = (idx: number, deltaMs: number) => {
    const target = hymn.lines[idx];
    if (!target) return;
    const nextLines = hymn.lines.map((l, i) =>
      i === idx
        ? {
            ...l,
            startMs: Math.max(
              0,
              Math.min(durationMs || 99999999, l.startMs + deltaMs)
            ),
            confidence: 'high' as const,
            note: undefined,
          }
        : l
    );
    commitLines(nextLines);
  };

  const handleStampLine = (idx: number) => {
    const target = hymn.lines[idx];
    if (!target) return;
    const stampedMs = invertEffectiveTimestampMs(currentTimeMs, {
      globalOffsetMs: hymn.globalOffsetMs,
      driftMs: hymn.driftMs,
      durationMs: timingDurationMs,
    });
    const nextLines = hymn.lines.map((l, i) =>
      i === idx
        ? { ...l, startMs: stampedMs, confidence: 'high' as const, note: undefined }
        : l
    );
    commitLines(nextLines);
    if (idx + 1 < hymn.lines.length) {
      setSelectedIdx(idx + 1);
    }
  };

  const handleDuplicateLine = (idx: number) => {
    const target = hymn.lines[idx];
    if (!target) return;
    const { lines: nextLines, addedCount, insertedIdx } = applyChorusAddLine(
      hymn.lines,
      idx,
      {
        syncEverywhere: syncChorusEdits,
        maxDurationMs: durationMs || undefined,
      }
    );
    commitLines(nextLines);
    setSelectedIdx(insertedIdx);
    if (addedCount > 1) {
      onNotify?.(`Added line across all ${addedCount} chorus occurrences`);
    }
  };

  const handleDeleteLine = (idx: number, skipConfirm: boolean) => {
    const target = hymn.lines[idx];
    if (!target) return;
    const res = applyChorusDeleteLine(hymn.lines, idx, syncChorusEdits);
    if (!skipConfirm) {
      const msg =
        res.deletedCount > 1
          ? `Delete line "${target.text}" from all ${res.deletedCount} matching chorus occurrences?`
          : `Delete line "${target.text}"?`;
      if (!window.confirm(msg)) {
        return;
      }
    }
    commitLines(res.lines);
    setSelectedIdx(res.nextSelectedIdx);
    if (res.deletedCount > 1) {
      onNotify?.(`Deleted line from all ${res.deletedCount} chorus occurrences`);
    }
  };

  const startEditLine = (idx: number) => {
    const target = hymn.lines[idx];
    if (!target) return;
    setEditingLineId(target.id);
    setEditingText(target.text);
    setEditSyncThisTime(syncChorusEdits);
    setTimeout(() => editInputRef.current?.focus(), 0);
  };

  const saveEditLine = (idx: number) => {
    const cleaned = editingText.replace(/\s+/g, ' ').trim();
    setEditingLineId(null);
    if (!cleaned) return;
    const { lines: nextLines, updatedCount } = applyChorusTextEdit(
      hymn.lines,
      idx,
      cleaned,
      editSyncThisTime
    );
    commitLines(nextLines);
    if (updatedCount > 1) {
      onNotify?.(`Updated all ${updatedCount} chorus/matching occurrences`);
    }
  };

  const splitEditLineAtCursor = (idx: number) => {
    const input = editInputRef.current;
    const cursor = input?.selectionStart ?? Math.floor(editingText.length / 2);
    const left = editingText.slice(0, cursor).trim();
    const right = editingText.slice(cursor).trim();
    if (!left || !right) return;

    const target = hymn.lines[idx];
    const nextLineStart = hymn.lines[idx + 1]?.startMs ?? target.startMs + 3000;
    const midMs = Math.round((target.startMs + nextLineStart) / 2);

    const { lines: nextLines, splitCount } = applyChorusSplitEdit(
      hymn.lines,
      idx,
      left,
      right,
      midMs,
      editSyncThisTime,
      durationMs || undefined
    );
    setEditingLineId(null);
    commitLines(nextLines);
    setSelectedIdx(idx + 1);
    if (splitCount > 1) {
      onNotify?.(`Split line across all ${splitCount} matching occurrences`);
    }
  };

  const handleSyncSelectedChorusBlock = () => {
    const { lines: nextLines, blocksUpdated } = syncChorusBlockToAllRepeats(
      hymn.lines,
      selectedIdx
    );
    if (blocksUpdated === 0) {
      onNotify?.('No other chorus blocks of matching length found');
      return;
    }
    commitLines(nextLines);
    onNotify?.(`Synced chorus block text to ${blocksUpdated} repeat(s)`);
  };

  const chorusBlocks = useMemo(
    () => getContiguousChorusBlocks(hymn.lines),
    [hymn.lines]
  );

  const chorusBlockStartMap = useMemo(() => {
    const m = new Map<
      number,
      { blockIdx: number; len: number; range: ChorusBlockRange }
    >();
    chorusBlocks.forEach((b, blockIdx) => {
      m.set(b.startIdx, { blockIdx, len: b.endIdx - b.startIdx + 1, range: b });
    });
    return m;
  }, [chorusBlocks]);

  const canonicalChorusTemplate = useMemo(() => {
    if (chorusBlocks.length === 0) return [];
    const shortestBlock = chorusBlocks.reduce((best, b) =>
      b.endIdx - b.startIdx < best.endIdx - best.startIdx ? b : best
    );
    return extractChorusBlockTemplate(hymn.lines, shortestBlock);
  }, [chorusBlocks, hymn.lines]);

  const handleInsertChorusAfterLine = (afterIdx: number) => {
    if (canonicalChorusTemplate.length === 0) return;
    const prevLine = hymn.lines[afterIdx];
    const nextLine = hymn.lines[afterIdx + 1];
    const playheadBaseMs = invertEffectiveTimestampMs(currentTimeMs, {
      globalOffsetMs: hymn.globalOffsetMs,
      driftMs: hymn.driftMs,
      durationMs: timingDurationMs,
    });
    // Use current audio playhead if it naturally falls between prevLine and nextLine;
    // otherwise calculate a clean anchor right after prevLine
    const afterPrev = prevLine ? prevLine.startMs + 2500 : 0;
    const fitsPlayhead =
      playheadBaseMs > (prevLine?.startMs ?? -1) &&
      (!nextLine || playheadBaseMs < nextLine.startMs);
    const anchorMs = fitsPlayhead
      ? playheadBaseMs
      : nextLine && nextLine.startMs > (prevLine?.startMs ?? 0) + 1200
        ? Math.min(afterPrev, Math.round(((prevLine?.startMs ?? 0) + nextLine.startMs) / 2))
        : afterPrev;

    const res = insertChorusBlockAt(hymn.lines, {
      template: canonicalChorusTemplate,
      insertAfterIdx: afterIdx,
      anchorMs,
      maxDurationMs: durationMs || undefined,
    });
    if (res.insertedCount === 0) return;
    commitLines(res.lines);
    setSelectedIdx(res.insertedStartIdx);
    onNotify?.(`Inserted ${res.insertedCount}-line chorus block`);
  };

  const handleInsertChorusAtPlayhead = () => {
    if (canonicalChorusTemplate.length === 0) return;
    const playheadBaseMs = invertEffectiveTimestampMs(currentTimeMs, {
      globalOffsetMs: hymn.globalOffsetMs,
      driftMs: hymn.driftMs,
      durationMs: timingDurationMs,
    });
    const res = insertChorusBlockAt(hymn.lines, {
      template: canonicalChorusTemplate,
      anchorMs: playheadBaseMs,
      maxDurationMs: durationMs || undefined,
    });
    if (res.insertedCount === 0) return;
    commitLines(res.lines);
    setSelectedIdx(res.insertedStartIdx);
    onNotify?.(
      `Inserted ${res.insertedCount}-line chorus block at ${formatTimestampMs(currentTimeMs)}`
    );
  };

  const handleRemoveChorusBlock = (blockRange: ChorusBlockRange, blockIdx: number) => {
    const len = blockRange.endIdx - blockRange.startIdx + 1;
    if (
      !window.confirm(
        `Remove Chorus block #${blockIdx + 1} (${len} line${len === 1 ? '' : 's'})?`
      )
    ) {
      return;
    }
    const res = removeChorusBlockAt(hymn.lines, blockRange);
    commitLines(res.lines);
    setSelectedIdx(res.nextSelectedIdx);
    onNotify?.(`Removed Chorus block #${blockIdx + 1} (${res.removedCount} lines)`);
  };

  const selectedChorusBlockIdx = useMemo(
    () =>
      chorusBlocks.findIndex(
        (b) => selectedIdx >= b.startIdx && selectedIdx <= b.endIdx
      ),
    [chorusBlocks, selectedIdx]
  );

  const selectedChorusBlockRepeats = useMemo(() => {
    if (selectedChorusBlockIdx < 0) return 0;
    const currentBlock = chorusBlocks[selectedChorusBlockIdx];
    const len = currentBlock.endIdx - currentBlock.startIdx + 1;
    return chorusBlocks.filter(
      (b) => b.startIdx !== currentBlock.startIdx && b.endIdx - b.startIdx + 1 === len
    ).length;
  }, [chorusBlocks, selectedChorusBlockIdx]);

  useKeyboardShortcuts({
    enabled: !rawModalOpen && !aiNoteModalOpen && !historyOpen && !chorusChunkOpen,
    isEditingText:
      editingLineId !== null ||
      rawModalOpen ||
      aiNoteModalOpen ||
      historyOpen ||
      chorusChunkOpen,
    onTogglePlay: togglePlay,
    onMoveSelection: (delta) => {
      if (hymn.lines.length === 0) return;
      setSelectedIdx((prev) =>
        Math.max(0, Math.min(hymn.lines.length - 1, prev + delta))
      );
    },
    onNudgeTimestamp: (deltaMs) => handleNudgeLine(selectedIdx, deltaMs),
    onStampCurrentTime: () => handleStampLine(selectedIdx),
    onDuplicateLine: () => handleDuplicateLine(selectedIdx),
    onEnterEdit: () => startEditLine(selectedIdx),
    onDeleteLine: (skipConfirm) => handleDeleteLine(selectedIdx, skipConfirm),
  });

  const jumpToNextFlagged = () => {
    if (flaggedIndices.length === 0) return;
    const next = flaggedIndices.find((idx) => idx > selectedIdx) ?? flaggedIndices[0];
    setSelectedIdx(next);
    const line = hymn.lines[next];
    if (line) {
      rowRefs.current[line.id]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const effectiveMs = computeEffectiveTimestampMs(line.startMs, {
        globalOffsetMs: hymn.globalOffsetMs,
        driftMs: hymn.driftMs,
        durationMs: timingDurationMs,
      });
      seekMs(Math.max(0, effectiveMs - 400));
    }
  };

  const applyOffsetToLines = () => {
    if (hymn.globalOffsetMs === 0 && (hymn.driftMs ?? 0) === 0) return;
    const baked = hymn.lines.map((l) => {
      const effective = computeEffectiveTimestampMs(l.startMs, {
        globalOffsetMs: hymn.globalOffsetMs,
        driftMs: hymn.driftMs,
        durationMs: timingDurationMs,
      });
      return {
        ...l,
        startMs: Math.max(0, Math.min(durationMs || 99999999, effective)),
      };
    });
    void onPatch(hymn.id, { lines: baked, globalOffsetMs: 0, driftMs: 0 });
    onNotify?.('Baked offset & drift permanently into line timestamps');
  };

  const handlePinDriftToPlayhead = () => {
    const targetLine = hymn.lines[selectedIdx];
    if (!targetLine) {
      onNotify?.('Select a line near the end first, then click Pin Here at the playhead.');
      return;
    }
    if (targetLine.startMs < 5000) {
      onNotify?.('Pick a line after 00:05 (closer to the end gives the sharpest drift fix).');
      return;
    }
    const solved = solveEndDriftMs({
      lineStartMs: targetLine.startMs,
      actualAudioMs: currentTimeMs,
      globalOffsetMs: hymn.globalOffsetMs,
      durationMs: timingDurationMs,
    });
    if (solved === null) {
      onNotify?.('Audio duration unavailable for drift calibration.');
      return;
    }
    void onPatch(hymn.id, { driftMs: solved });
    onNotify?.(
      `Linear Drift calibrated to ${solved > 0 ? '+' : ''}${solved}ms at track end (0:00 stays anchored)`
    );
  };

  const visibleRows = hymn.lines
    .map((line, idx) => ({ line, idx }))
    .filter(({ line }) =>
      flaggedOnly ? line.confidence !== 'high' || Boolean(line.spellingRestored) : true
    );

  const lrcPreviewText = useMemo(
    () =>
      formatElmLrc({
        title: titleDraft,
        artist: artistDraft,
        includeMusicSymbols: hymn.includeMusicSymbols,
        lines: hymn.lines,
        globalOffsetMs: hymn.globalOffsetMs,
        driftMs: hymn.driftMs,
        durationMs: timingDurationMs,
      }),
    [
      titleDraft,
      artistDraft,
      hymn.includeMusicSymbols,
      hymn.lines,
      hymn.globalOffsetMs,
      hymn.driftMs,
      timingDurationMs,
    ]
  );

  const isBusy = hymn.status === 'queued' || hymn.status === 'transcribing' || hymn.status === 'aligning';

  return (
    <main className="flex-1 flex flex-col min-w-0 h-full bg-slate-950">
      {/* Header & Metadata Controls */}
      <header className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-slate-800 bg-slate-900/50 space-y-2.5 sm:space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 flex-1 min-w-0 sm:min-w-[280px]">
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                if (titleDraft !== hymn.title) {
                  void onPatch(hymn.id, { title: titleDraft });
                }
              }}
              placeholder="Mezmur Title"
              className="flex-1 px-2.5 sm:px-3 py-1.5 text-sm font-medium rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-amber-500 min-w-[130px] sm:min-w-[180px]"
            />
            <span className="hidden sm:inline text-slate-500 font-mono text-sm">-</span>
            <input
              type="text"
              value={artistDraft}
              onChange={(e) => setArtistDraft(e.target.value)}
              onBlur={() => {
                if (artistDraft !== hymn.artist) {
                  void onPatch(hymn.id, { artist: artistDraft });
                }
              }}
              placeholder="Artist / Zemari (optional)"
              className="flex-1 px-2.5 sm:px-3 py-1.5 text-sm rounded-lg bg-slate-950 border border-slate-700 text-slate-200 focus:outline-none focus:border-amber-500 min-w-[130px] sm:min-w-[180px]"
            />
            <button
              type="button"
              onClick={() =>
                void onPatch(hymn.id, {
                  includeMusicSymbols: !hymn.includeMusicSymbols,
                })
              }
              title="Toggle ♪ symbols in ELM header"
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition shrink-0 ${
                hymn.includeMusicSymbols
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              ♪
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {(hymn.status === 'needs_review' || hymn.status === 'ready') && (
              <button
                type="button"
                onClick={() =>
                  void onPatch(hymn.id, {
                    status: hymn.status === 'ready' ? 'needs_review' : 'ready',
                  })
                }
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition ${
                  hymn.status === 'ready'
                    ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300 hover:bg-emerald-900/70'
                    : 'bg-amber-950/70 border-amber-700 text-amber-300 hover:bg-amber-900/70'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {hymn.status === 'ready' ? 'Marked Ready' : 'Mark Ready'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void onPatch(hymn.id, { released: !hymn.released })}
              title={
                hymn.released && hymn.releasedAt
                  ? `Released on ${new Date(hymn.releasedAt).toLocaleString()} (click to unmark)`
                  : 'Toggle Released status'
              }
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition ${
                hymn.released
                  ? 'bg-teal-950/80 border-teal-600 text-teal-200 hover:bg-teal-900/80'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-teal-600/60 hover:text-teal-200'
              }`}
            >
              <Rocket className="w-3.5 h-3.5" />
              {hymn.released ? 'Released' : 'Mark Released'}
            </button>
            <ExportMenu hymn={{ ...hymn, title: titleDraft, artist: artistDraft }} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <code className="text-amber-300/90 bg-slate-950 px-2.5 py-1 rounded border border-slate-800 truncate max-w-full">
              {formatHeaderLine(titleDraft, artistDraft, hymn.includeMusicSymbols)}
            </code>
            {!hymn.rawLyrics.trim() && (
              <button
                type="button"
                onClick={() => {
                  setRawLyricsDraft(hymn.rawLyrics);
                  setRawModalOpen(true);
                }}
                title="No lyric sheet was provided—click to paste text or an image to lock canonical spelling"
                className="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-700/60 text-amber-200 hover:bg-amber-900/70 inline-flex items-center gap-1 text-[11px]"
              >
                <Sparkles className="w-3 h-3 text-amber-400" />
                Auto-transcribed (No lyric sheet)
              </button>
            )}
            {hymn.lastAlignerModel && (
              <span
                title={`Last aligned with ${hymn.lastAlignerModel}`}
                className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400 text-[11px]"
              >
                AI: {formatAlignerModelLabel(hymn.lastAlignerModel)}
              </span>
            )}
          </div>
          <span className="text-slate-500 truncate">{hymn.audioFileName}</span>
        </div>
      </header>

      {/* Lightweight Audio Player */}
      <AudioBar
        audioUrl={`/api/hymns/${hymn.id}/audio`}
        audioRef={audioRef}
        isPlaying={isPlaying}
        currentTimeMs={currentTimeMs}
        durationMs={durationMs}
        playbackRate={playbackRate}
        lines={hymn.lines}
        globalOffsetMs={hymn.globalOffsetMs}
        driftMs={hymn.driftMs}
        onTogglePlay={togglePlay}
        onSeekMs={seekMs}
        onChangeRate={changeRate}
        onTimeUpdate={setCurrentTimeMs}
        onLoadedDuration={setDurationMs}
        onPlayStateChange={setIsPlaying}
      />

      {/* Quick Tools Bar */}
      <div className="px-3 sm:px-5 py-2 border-b border-slate-800 bg-slate-900/30 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto sm:flex-wrap pb-1 sm:pb-0">
          {config && (
            <AiModelSelect
              compact
              value={config.alignerModel}
              hasOpenRouterKey={hasOpenRouterKey}
              onChange={(nextModel: AlignerModel) => {
                void onSaveConfig({ ...config, alignerModel: nextModel }).then(() => {
                  onNotify?.(`AI model set to ${formatAlignerModelLabel(nextModel)}`);
                });
              }}
              className="shrink-0 max-w-[210px]"
            />
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onRealign(hymn.id, 'asr')}
            title={
              hymn.aiNote
                ? 'Uses cached ASR transcript when available and includes your saved AI note'
                : 'Uses locally cached ASR transcript when available (0 transcription calls)'
            }
            className="shrink-0 px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
            Re-run Alignment {hymn.asrCached ? '(Cached)' : ''}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onRealign(hymn.id, 'audio_direct')}
            title={
              hymn.aiNote
                ? 'Fallback: send audio + lyrics + your saved AI note directly to Gemini 3.8 Flash'
                : 'Fallback: send audio + lyrics directly to Gemini 3.8 Flash'
            }
            className="shrink-0 px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 inline-flex items-center gap-1.5"
          >
            <AudioLines className="w-3.5 h-3.5 text-amber-400" />
            Audio Re-align
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setAiNoteDraft(hymn.aiNote ?? '');
              setAiNoteModalOpen(true);
            }}
            title={
              hymn.aiNote
                ? `Active AI note:\n${hymn.aiNote}`
                : 'Send custom instructions or quick commands (e.g. longer lines) to the AI'
            }
            className={`shrink-0 px-2.5 py-1.5 rounded-md border disabled:opacity-40 inline-flex items-center gap-1.5 transition ${
              hymn.aiNote
                ? 'bg-amber-500/15 border-amber-500/60 text-amber-200 hover:bg-amber-500/25'
                : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-amber-400" />
            AI Note{hymn.aiNote ? ' •' : ''}
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            title="View, compare, and restore previous alignment versions"
            className={`shrink-0 px-2.5 py-1.5 rounded-md border inline-flex items-center gap-1.5 transition ${
              (hymn.alignmentHistory?.length ?? 0) > 0
                ? 'border-sky-700/70 bg-sky-950/50 hover:bg-sky-900/60 text-sky-200'
                : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            <History className="w-3.5 h-3.5 text-sky-400" />
            History
            {(hymn.alignmentHistory?.length ?? 0) > 0
              ? ` (${hymn.alignmentHistory!.length})`
              : ''}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setRawLyricsDraft(hymn.rawLyrics);
              setAiNoteDraft(hymn.aiNote ?? '');
              setRawModalOpen(true);
            }}
            title="Edit raw lyrics, add ❴አዝ❵ / አዝ===== markers, or clean Telegram text"
            className="shrink-0 px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 inline-flex items-center gap-1.5"
          >
            <FileEdit className="w-3.5 h-3.5 text-emerald-400" />
            Edit Lyrics &amp; አዝ
          </button>

          <button
            type="button"
            onClick={() => setSyncChorusEdits((v) => !v)}
            title="When ON, editing or splitting a chorus / repeated line updates all matching occurrences everywhere"
            className={`shrink-0 px-2.5 py-1.5 rounded-md border inline-flex items-center gap-1.5 transition ${
              syncChorusEdits
                ? 'bg-indigo-950/80 border-indigo-600/80 text-indigo-200'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Repeat className="w-3.5 h-3.5 text-indigo-300" />
            Sync Chorus: {syncChorusEdits ? 'ON' : 'OFF'}
          </button>

          {chorusBlocks.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  const defaultIdx =
                    selectedChorusBlockIdx >= 0
                      ? selectedChorusBlockIdx
                      : chorusBlocks.reduce((bestIdx, b, idx) => {
                          const bestLen =
                            chorusBlocks[bestIdx].endIdx -
                            chorusBlocks[bestIdx].startIdx;
                          const currLen = b.endIdx - b.startIdx;
                          return currLen < bestLen ? idx : bestIdx;
                        }, 0);
                  setChorusChunkInitialIdx(defaultIdx);
                  setChorusChunkOpen(true);
                }}
                title="Edit the chorus as a single chunk (add, delete, or adjust line time gaps across every repeat)"
                className="shrink-0 px-2.5 py-1.5 rounded-md border border-indigo-600/80 bg-indigo-950/70 hover:bg-indigo-900/70 text-indigo-100 inline-flex items-center gap-1.5"
              >
                <Repeat className="w-3.5 h-3.5 text-indigo-300" />
                Edit Chorus Chunk ({chorusBlocks.length}x)
              </button>
              <button
                type="button"
                onClick={handleInsertChorusAtPlayhead}
                title={`Insert full ${canonicalChorusTemplate.length}-line chorus block chronologically at current playhead (${formatTimestampMs(currentTimeMs)})`}
                className="shrink-0 px-2.5 py-1.5 rounded-md border border-emerald-700/70 bg-emerald-950/50 hover:bg-emerald-900/70 text-emerald-200 inline-flex items-center gap-1.5"
              >
                <ListPlus className="w-3.5 h-3.5 text-emerald-300" />
                + Chorus @ Playhead
              </button>
            </>
          )}

          {selectedChorusBlockRepeats > 0 && (
            <button
              type="button"
              onClick={handleSyncSelectedChorusBlock}
              title="Copy the text of the selected chorus block to all other chorus repeats (keeps their timestamps)"
              className="shrink-0 px-2.5 py-1.5 rounded-md border border-indigo-700/70 bg-indigo-950/50 hover:bg-indigo-900/60 text-indigo-200 inline-flex items-center gap-1"
            >
              <Repeat className="w-3 h-3" />
              Sync Block ({selectedChorusBlockRepeats + 1}x)
            </button>
          )}

          {flaggedIndices.length > 0 && (
            <>
              <button
                type="button"
                onClick={jumpToNextFlagged}
                className="shrink-0 px-2.5 py-1.5 rounded-md border border-amber-700/60 bg-amber-950/60 hover:bg-amber-900/60 text-amber-200 inline-flex items-center gap-1"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Next Flagged ({flaggedIndices.length})
              </button>
              <button
                type="button"
                onClick={() => setFlaggedOnly((v) => !v)}
                className={`shrink-0 px-2.5 py-1.5 rounded-md border inline-flex items-center gap-1 ${
                  flaggedOnly
                    ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                <Filter className="w-3 h-3" />
                Flagged Only
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
          <div className="inline-flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-md px-2 py-1">
            <span className="text-slate-400">Offset:</span>
            <button
              type="button"
              onClick={() =>
                void onPatch(hymn.id, { globalOffsetMs: hymn.globalOffsetMs - 100 })
              }
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              -100ms
            </button>
            <input
              type="number"
              step={50}
              value={customOffsetInput}
              onChange={(e) => setCustomOffsetInput(e.target.value)}
              onBlur={() => {
                const n = Number(customOffsetInput);
                if (Number.isFinite(n) && n !== hymn.globalOffsetMs) {
                  void onPatch(hymn.id, { globalOffsetMs: Math.round(n) });
                }
              }}
              className="w-16 text-center bg-slate-950 border border-slate-800 rounded px-1 py-0.5 text-amber-300 font-mono"
            />
            <button
              type="button"
              onClick={() =>
                void onPatch(hymn.id, { globalOffsetMs: hymn.globalOffsetMs + 100 })
              }
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              +100ms
            </button>
            {hymn.globalOffsetMs !== 0 && (
              <button
                type="button"
                onClick={applyOffsetToLines}
                className="ml-1 text-emerald-300 hover:text-emerald-200 underline"
              >
                Bake
              </button>
            )}
          </div>

          <div
            title="Fixes progressive tempo/clock drift: leaves 0:00 unchanged and linearly shifts timestamps by Drift ms at track end"
            className="inline-flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-md px-2 py-1"
          >
            <span className="text-slate-400">Drift:</span>
            <button
              type="button"
              onClick={() =>
                void onPatch(hymn.id, {
                  driftMs: Math.max(-30000, (hymn.driftMs ?? 0) - 250),
                })
              }
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              -250ms
            </button>
            <input
              type="number"
              step={100}
              value={customDriftInput}
              onChange={(e) => setCustomDriftInput(e.target.value)}
              onBlur={() => {
                const n = Number(customDriftInput);
                if (Number.isFinite(n) && n !== (hymn.driftMs ?? 0)) {
                  void onPatch(hymn.id, {
                    driftMs: Math.max(-30000, Math.min(30000, Math.round(n))),
                  });
                }
              }}
              className="w-16 text-center bg-slate-950 border border-slate-800 rounded px-1 py-0.5 text-cyan-300 font-mono"
            />
            <button
              type="button"
              onClick={() =>
                void onPatch(hymn.id, {
                  driftMs: Math.min(30000, (hymn.driftMs ?? 0) + 250),
                })
              }
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              +250ms
            </button>
            <button
              type="button"
              onClick={handlePinDriftToPlayhead}
              disabled={hymn.lines.length === 0 || timingDurationMs <= 0}
              title="Select a late line, pause/play at the moment it starts singing, and click Pin Here to calibrate drift automatically"
              className="ml-0.5 px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-700/70 hover:bg-cyan-900/80 disabled:opacity-40 text-cyan-200"
            >
              Pin Here
            </button>
            {(hymn.driftMs ?? 0) !== 0 && (
              <button
                type="button"
                onClick={applyOffsetToLines}
                className="ml-1 text-emerald-300 hover:text-emerald-200 underline"
              >
                Bake
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowLrcPreview((v) => !v)}
            className={`px-2.5 py-1.5 rounded-md border inline-flex items-center gap-1 ${
              showLrcPreview
                ? 'bg-sky-500/20 border-sky-500 text-sky-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            .lrc Preview
          </button>
        </div>
      </div>

      {/* Main Editor & Optional LRC Preview Split */}
      <div className="flex-1 flex min-h-0 relative">
        <div
          ref={listScrollRef}
          className="flex-1 overflow-y-auto p-2.5 sm:p-4 space-y-1.5"
        >
          {isBusy ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 space-y-3 px-4 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
              <div className="space-y-1">
                <p className="text-sm text-slate-200 capitalize font-medium">
                  Status: {hymn.status.replace('_', ' ')}…
                </p>
                {runtime.activeHymnId === hymn.id && runtime.message && (
                  <p className="text-xs text-sky-300 font-mono max-w-md break-words">
                    {runtime.message}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={cancelling}
                onClick={async () => {
                  setCancelling(true);
                  try {
                    await onCancel(hymn.id);
                  } finally {
                    setCancelling(false);
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg border border-rose-700/80 bg-rose-950/70 hover:bg-rose-900/80 disabled:opacity-50 text-xs font-medium text-rose-200 inline-flex items-center gap-1.5 transition"
              >
                <Square className="w-3 h-3 fill-current" />
                {cancelling
                  ? 'Cancelling…'
                  : hymn.status === 'queued'
                    ? 'Cancel Queued Item'
                    : 'Cancel Process'}
              </button>
              <p className="text-xs text-slate-500 max-w-sm">
                {hymn.status === 'queued'
                  ? 'Waiting in queue. Cancelling removes it so it will not start.'
                  : 'Cancelling stops this job immediately so the next item in the queue can start.'}
              </p>
            </div>
          ) : hymn.status === 'cancelled' && hymn.lines.length === 0 ? (
            <div className="max-w-lg mx-auto mt-6 sm:mt-10 rounded-xl border border-slate-700 bg-slate-900/70 p-4 sm:p-5 text-sm text-slate-200 space-y-3">
              <div className="font-semibold flex items-center gap-2">
                <Ban className="w-4 h-4 text-slate-400" />
                Processing Cancelled
              </div>
              <p className="text-xs text-slate-400">
                {hymn.errorMessage || 'Cancelled by user.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void onRealign(hymn.id, 'asr')}
                  className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium text-xs"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => void onRealign(hymn.id, 'audio_direct')}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
                >
                  Audio-Assisted Re-align
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiNoteDraft(hymn.aiNote ?? '');
                    setAiNoteModalOpen(true);
                  }}
                  className="px-3 py-1.5 rounded border border-slate-600 bg-slate-900 hover:bg-slate-800 text-amber-200 text-xs inline-flex items-center gap-1"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  {hymn.aiNote ? 'Edit AI Note' : 'Add AI Note'}
                </button>
              </div>
            </div>
          ) : hymn.status === 'error' ? (
            <div className="max-w-lg mx-auto mt-6 sm:mt-10 rounded-xl border border-rose-800 bg-rose-950/40 p-4 sm:p-5 text-sm text-rose-200 space-y-3">
              <div className="font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                Processing Error
              </div>
              <p className="text-xs text-rose-300 font-mono whitespace-pre-wrap break-words">
                {hymn.errorMessage}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void onRealign(hymn.id, 'asr')}
                  className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => void onRealign(hymn.id, 'audio_direct')}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
                >
                  Try Audio-Assisted Re-align
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiNoteDraft(hymn.aiNote ?? '');
                    setAiNoteModalOpen(true);
                  }}
                  className="px-3 py-1.5 rounded border border-rose-700/70 bg-slate-900/80 hover:bg-slate-800 text-amber-200 text-xs inline-flex items-center gap-1"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  {hymn.aiNote ? 'Edit AI Note' : 'Add AI Note'}
                </button>
              </div>
            </div>
          ) : hymn.lines.length === 0 ? (
            <div className="text-center py-12 text-sm text-slate-500">
              No synced lines generated yet.
            </div>
          ) : (
            <>
              {hymn.status === 'cancelled' && (
                <div className="mb-2 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Ban className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      Last re-alignment was cancelled. Your previous synced lines are kept below.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onPatch(hymn.id, { status: 'needs_review' })}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Restore to Review
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRealign(hymn.id, 'asr')}
                      className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              )}
              {visibleRows.map(({ line, idx }) => {
              const effectiveMs = computeEffectiveTimestampMs(line.startMs, {
                globalOffsetMs: hymn.globalOffsetMs,
                driftMs: hymn.driftMs,
                durationMs: timingDurationMs,
              });
              const isActive = idx === activeLineIdx;
              const isSelected = idx === selectedIdx;
              const isEditing = editingLineId === line.id;
              const wordCount = line.text.trim() ? line.text.trim().split(/\s+/).length : 0;

              return (
                <div
                  key={line.id}
                  ref={(el) => {
                    rowRefs.current[line.id] = el;
                  }}
                  onClick={() => setSelectedIdx(idx)}
                  className={`group rounded-lg border px-2.5 sm:px-3 py-2 flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 transition ${
                    isActive
                      ? 'bg-amber-500/15 border-amber-500/70'
                      : isSelected
                        ? 'bg-slate-800/90 border-sky-500/60'
                        : 'bg-slate-900/50 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      seekMs(effectiveMs);
                    }}
                    title="Seek to timestamp"
                    className="font-mono text-xs px-2 py-1 rounded bg-slate-950 border border-slate-800 text-amber-300 hover:border-amber-500 shrink-0"
                  >
                    {formatTimestampMs(effectiveMs)}
                  </button>

                  <div className="flex-1 min-w-0">
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          ref={editInputRef}
                          type="text"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              splitEditLineAtCursor(idx);
                            } else if (e.key === 'Enter') {
                              e.preventDefault();
                              saveEditLine(idx);
                            } else if (e.key === 'Escape') {
                              setEditingLineId(null);
                            }
                          }}
                          className="flex-1 min-w-[180px] px-2.5 py-1 text-sm rounded bg-slate-950 border border-amber-500 text-slate-100 focus:outline-none"
                        />
                        {(() => {
                          const matchCount = findMatchingChorusLineIndices(
                            hymn.lines,
                            idx
                          ).length;
                          if (matchCount <= 1) return null;
                          return (
                            <label
                              title="Apply this edit/split to all matching chorus occurrences"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-950/70 border border-indigo-700/70 text-[11px] text-indigo-200 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={editSyncThisTime}
                                onChange={(e) => setEditSyncThisTime(e.target.checked)}
                                className="accent-indigo-400"
                              />
                              Apply to all {matchCount}x
                            </label>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => splitEditLineAtCursor(idx)}
                          title="Split line at cursor (Ctrl+Enter)"
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-sky-300 inline-flex items-center gap-1"
                        >
                          <Scissors className="w-3 h-3" /> Split
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEditLine(idx)}
                          className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-medium text-xs"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <div
                        onDoubleClick={() => startEditLine(idx)}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <span
                          className={`text-sm ${
                            isActive ? 'text-amber-100 font-semibold' : 'text-slate-100'
                          }`}
                        >
                          {line.text}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const nextLines = hymn.lines.map((l, i) =>
                              i === idx ? { ...l, isChorus: !l.isChorus } : l
                            );
                            commitLines(nextLines);
                          }}
                          title={
                            line.isChorus
                              ? 'Chorus line (click to unmark አዝ)'
                              : 'Mark line as Chorus (አዝ)'
                          }
                          className={`text-[10px] px-1.5 py-0.5 rounded border transition ${
                            line.isChorus
                              ? 'bg-indigo-950/80 border-indigo-800 text-indigo-300 hover:bg-indigo-900'
                              : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 bg-slate-900 border-slate-700 text-slate-400 hover:text-indigo-300'
                          }`}
                        >
                          {line.isChorus ? 'አዝ' : '+አዝ'}
                        </button>
                        {(() => {
                          const blockInfo = chorusBlockStartMap.get(idx);
                          if (!blockInfo) return null;
                          return (
                            <span className="inline-flex items-center rounded border border-indigo-700/70 bg-indigo-950/50 overflow-hidden">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setChorusChunkInitialIdx(blockInfo.blockIdx);
                                  setChorusChunkOpen(true);
                                }}
                                title="Edit this chorus block as a chunk (add/delete/time lines across all repeats)"
                                className="text-[10px] px-1.5 py-0.5 hover:bg-indigo-900/70 text-indigo-200 inline-flex items-center gap-1"
                              >
                                <Repeat className="w-2.5 h-2.5" />
                                Chunk #{blockInfo.blockIdx + 1} ({blockInfo.len}L)
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveChorusBlock(
                                    blockInfo.range,
                                    blockInfo.blockIdx
                                  );
                                }}
                                title={`Remove Chorus block #${blockInfo.blockIdx + 1} (${blockInfo.len} lines)`}
                                className="text-[10px] px-1.5 py-0.5 border-l border-indigo-700/60 text-indigo-300 hover:text-rose-200 hover:bg-rose-950/80"
                              >
                                ×
                              </button>
                            </span>
                          );
                        })()}
                        {line.spellingRestored && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-800 text-emerald-300 inline-flex items-center gap-0.5">
                            <Sparkles className="w-2.5 h-2.5" />
                            Spelling locked
                          </span>
                        )}
                        {line.note && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                            {line.note}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border font-mono ${
                        wordCount > maxWordsPerLine
                          ? 'bg-rose-950 border-rose-700 text-rose-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400'
                      }`}
                    >
                      {wordCount}w
                    </span>
                    <span
                      title={`Confidence: ${line.confidence}`}
                      className={`w-2 h-2 rounded-full ${
                        line.confidence === 'high'
                          ? 'bg-emerald-400'
                          : line.confidence === 'medium'
                            ? 'bg-amber-400'
                            : 'bg-rose-400'
                      }`}
                    />
                    <div className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 flex items-center gap-0.5 sm:gap-1 transition">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          startEditLine(idx);
                        }}
                        title="Edit / Split line (Enter)"
                        className="p-1.5 sm:p-1 rounded hover:bg-slate-700 text-slate-300"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStampLine(idx);
                        }}
                        title="Stamp current audio time (S)"
                        className="p-1.5 sm:p-1 rounded hover:bg-slate-700 text-amber-300"
                      >
                        <Clock className="w-3.5 h-3.5" />
                      </button>
                      {canonicalChorusTemplate.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleInsertChorusAfterLine(idx);
                          }}
                          title="Insert full chorus block right after this line"
                          className="p-1.5 sm:p-1 rounded hover:bg-indigo-950 text-indigo-300"
                        >
                          <ListPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDuplicateLine(idx);
                        }}
                        title="Duplicate line below (D)"
                        className="p-1.5 sm:p-1 rounded hover:bg-slate-700 text-sky-300"
                      >
                        <CopyPlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteLine(idx, false);
                        }}
                        title="Delete line (Delete / Ctrl+Backspace)"
                        className="p-1.5 sm:p-1 rounded hover:bg-rose-950 text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            </>
          )}
        </div>

        {showLrcPreview && (
          <div className="fixed inset-0 z-40 bg-slate-950/95 p-4 flex flex-col lg:static lg:z-auto lg:w-96 lg:border-l lg:border-slate-800 lg:bg-slate-900/50">
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-semibold text-slate-300">
                ELM .lrc Output Preview
              </div>
              <button
                type="button"
                onClick={() => setShowLrcPreview(false)}
                className="lg:hidden p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-emerald-200 whitespace-pre">
              {lrcPreviewText}
            </pre>
          </div>
        )}
      </div>

      {/* Keyboard Shortcuts Footer */}
      <footer className="hidden md:flex px-5 py-2 border-t border-slate-800 bg-slate-900/70 text-[11px] text-slate-400 flex-wrap gap-x-4 gap-y-1">
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">Space</kbd> Play/Pause
        </span>
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">↑/↓</kbd> Select line
        </span>
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">←/→</kbd> ±100ms (Shift ±500ms)
        </span>
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">S</kbd> Stamp time
        </span>
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">D</kbd> Duplicate
        </span>
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">Enter</kbd> Edit / Split
        </span>
        <span>
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200">Ctrl+Backspace</kbd> Delete
        </span>
      </footer>

      {rawModalOpen && config && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[95dvh] sm:max-h-[90vh]">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  Edit Raw Lyrics &amp; አዝ Markers
                </h3>
                <p className="text-xs text-slate-400 truncate">{hymn.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setRawModalOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <LyricsEditorPanel
                rawLyrics={rawLyricsDraft}
                onChange={setRawLyricsDraft}
                markerRules={config.markerRules}
                config={config}
                onSaveConfig={onSaveConfig}
                onExtractedMetadata={(meta) => {
                  const patch: Partial<{ title: string; artist: string }> = {};
                  if (meta.artist && !artistDraft.trim()) {
                    setArtistDraft(meta.artist);
                    patch.artist = meta.artist;
                  }
                  if (meta.title && !titleDraft.trim()) {
                    setTitleDraft(meta.title);
                    patch.title = meta.title;
                  }
                  if (Object.keys(patch).length > 0) {
                    void onPatch(hymn.id, patch);
                  }
                }}
                rows={10}
                showLoadTxt={false}
              />
              <AiNoteComposer value={aiNoteDraft} onChange={setAiNoteDraft} compact />
              {hymn.lines.length > 0 && (
                <label className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useHistoryContext}
                    onChange={(e) => setUseHistoryContext(e.target.checked)}
                    className="mt-0.5 accent-sky-400"
                  />
                  <span>
                    <span className="font-medium text-slate-200">
                      Include previous run as AI context
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      Sends your current {hymn.lines.length} aligned lines (and recent run
                      stats) so the AI can build on what worked or fix specific issues.
                    </span>
                  </span>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setRawModalOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingRawLyrics}
                onClick={async () => {
                  setSavingRawLyrics(true);
                  try {
                    await onPatch(hymn.id, {
                      rawLyrics: rawLyricsDraft,
                      aiNote: aiNoteDraft,
                    });
                    setRawModalOpen(false);
                  } finally {
                    setSavingRawLyrics(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-40"
              >
                Save Lyrics Only
              </button>
              <button
                type="button"
                disabled={savingRawLyrics}
                onClick={async () => {
                  setSavingRawLyrics(true);
                  try {
                    await onPatch(hymn.id, {
                      rawLyrics: rawLyricsDraft,
                      aiNote: aiNoteDraft,
                    });
                    await onRealign(hymn.id, 'asr', aiNoteDraft, useHistoryContext);
                    setRawModalOpen(false);
                  } finally {
                    setSavingRawLyrics(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40"
              >
                {rawLyricsDraft.trim()
                  ? `Save & Re-align ${hymn.asrCached ? '(Cached ASR)' : ''}`
                  : `Auto-Transcribe ${hymn.asrCached ? '(Cached ASR)' : ''}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {aiNoteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[95dvh] sm:max-h-[90vh]">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  AI Note &amp; Re-align
                </h3>
                <p className="text-xs text-slate-400 truncate">{hymn.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setAiNoteModalOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto">
              <AiNoteComposer value={aiNoteDraft} onChange={setAiNoteDraft} />
              {hymn.lines.length > 0 && (
                <label className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useHistoryContext}
                    onChange={(e) => setUseHistoryContext(e.target.checked)}
                    className="mt-0.5 accent-sky-400"
                  />
                  <span>
                    <span className="font-medium text-slate-200">
                      Include previous run as AI context
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      Sends your current {hymn.lines.length} aligned lines (and recent run
                      stats) to Gemini so requests like &ldquo;longer lines than last
                      time&rdquo; work accurately. Uncheck for a fresh start.
                    </span>
                  </span>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setAiNoteModalOpen(false)}
                className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingAiNote}
                onClick={async () => {
                  setSavingAiNote(true);
                  try {
                    await onPatch(hymn.id, { aiNote: aiNoteDraft });
                    onNotify?.(
                      aiNoteDraft.trim() ? 'AI note saved' : 'AI note cleared'
                    );
                    setAiNoteModalOpen(false);
                  } finally {
                    setSavingAiNote(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-40"
              >
                Save Note Only
              </button>
              <button
                type="button"
                disabled={savingAiNote}
                onClick={async () => {
                  setSavingAiNote(true);
                  try {
                    await onRealign(
                      hymn.id,
                      'audio_direct',
                      aiNoteDraft,
                      useHistoryContext
                    );
                    setAiNoteModalOpen(false);
                  } finally {
                    setSavingAiNote(false);
                  }
                }}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-amber-700/70 bg-amber-950/60 hover:bg-amber-900/70 text-amber-200 disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <AudioLines className="w-3.5 h-3.5" />
                Audio Re-align
              </button>
              <button
                type="button"
                disabled={savingAiNote}
                onClick={async () => {
                  setSavingAiNote(true);
                  try {
                    await onRealign(hymn.id, 'asr', aiNoteDraft, useHistoryContext);
                    setAiNoteModalOpen(false);
                  } finally {
                    setSavingAiNote(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {hymn.asrCached ? 'Re-align (Cached ASR)' : 'Transcribe & Align'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ChorusBlockModal
        open={chorusChunkOpen}
        lines={hymn.lines}
        initialBlockIdx={chorusChunkInitialIdx}
        globalOffsetMs={hymn.globalOffsetMs}
        driftMs={hymn.driftMs}
        durationMs={timingDurationMs}
        currentTimeMs={currentTimeMs}
        playbackRate={playbackRate}
        isPlaying={isPlaying}
        onTogglePlay={togglePlay}
        onSeekMs={seekMs}
        onChangeRate={changeRate}
        onApply={(nextLines, blocksUpdated) => {
          commitLines(nextLines);
          onNotify?.(
            `Updated chorus chunk across ${blocksUpdated} occurrence(s)`
          );
        }}
        onClose={() => setChorusChunkOpen(false)}
      />

      <HistoryDrawer
        open={historyOpen}
        hymn={hymn}
        busy={isBusy}
        onClose={() => setHistoryOpen(false)}
        onRestore={(snapshotId) => onRestoreHistory(hymn.id, snapshotId)}
        onDelete={(snapshotId) => onDeleteHistory(hymn.id, snapshotId)}
        onClearAll={() => onClearHistory(hymn.id)}
      />
    </main>
  );
}
