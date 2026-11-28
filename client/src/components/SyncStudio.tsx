import {
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  Clock,
  CopyPlus,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatElmLrc,
  formatHeaderLine,
  formatTimestampMs,
} from '../../../shared/lrcFormatter.js';
import type { HymnItem, SyncedLine } from '../../../shared/types.js';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts.js';
import { AudioBar } from './AudioBar.js';
import { ExportMenu } from './ExportMenu.js';

interface SyncStudioProps {
  hymn: HymnItem;
  maxWordsPerLine: number;
  onPatch: (
    id: string,
    patch: Partial<{
      title: string;
      artist: string;
      includeMusicSymbols: boolean;
      rawLyrics: string;
      lines: SyncedLine[];
      globalOffsetMs: number;
      status: HymnItem['status'];
    }>
  ) => Promise<void>;
  onRealign: (id: string, mode: 'asr' | 'audio_direct') => Promise<void>;
}

export function SyncStudio({
  hymn,
  maxWordsPerLine,
  onPatch,
  onRealign,
}: SyncStudioProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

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

  useEffect(() => {
    setTitleDraft(hymn.title);
    setArtistDraft(hymn.artist);
    setDurationMs(hymn.audioDurationMs);
    setCurrentTimeMs(0);
    setIsPlaying(false);
    setSelectedIdx(0);
    setEditingLineId(null);
    setCustomOffsetInput(String(hymn.globalOffsetMs));
  }, [hymn.id]);

  useEffect(() => {
    setCustomOffsetInput(String(hymn.globalOffsetMs));
  }, [hymn.globalOffsetMs]);

  const activeLineIdx = useMemo(() => {
    if (hymn.lines.length === 0) return -1;
    let active = -1;
    for (let i = 0; i < hymn.lines.length; i++) {
      const effectiveMs = Math.max(0, hymn.lines[i].startMs + hymn.globalOffsetMs);
      if (effectiveMs <= currentTimeMs + 80) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }, [hymn.lines, hymn.globalOffsetMs, currentTimeMs]);

  useEffect(() => {
    if (!isPlaying || activeLineIdx < 0) return;
    const line = hymn.lines[activeLineIdx];
    const el = line ? rowRefs.current[line.id] : null;
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeLineIdx, isPlaying, hymn.lines]);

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
    const stampedMs = Math.max(0, currentTimeMs - hymn.globalOffsetMs);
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
    const clone: SyncedLine = {
      ...target,
      id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startMs: Math.min(durationMs || target.startMs + 2000, target.startMs + 2000),
      confidence: 'medium',
      note: 'duplicated line',
    };
    const nextLines = [
      ...hymn.lines.slice(0, idx + 1),
      clone,
      ...hymn.lines.slice(idx + 1),
    ];
    commitLines(nextLines);
    setSelectedIdx(idx + 1);
  };

  const handleDeleteLine = (idx: number, skipConfirm: boolean) => {
    const target = hymn.lines[idx];
    if (!target) return;
    if (!skipConfirm && !window.confirm(`Delete line "${target.text}"?`)) {
      return;
    }
    const nextLines = hymn.lines.filter((_, i) => i !== idx);
    commitLines(nextLines);
    setSelectedIdx(Math.max(0, Math.min(idx, nextLines.length - 1)));
  };

  const startEditLine = (idx: number) => {
    const target = hymn.lines[idx];
    if (!target) return;
    setEditingLineId(target.id);
    setEditingText(target.text);
    setTimeout(() => editInputRef.current?.focus(), 0);
  };

  const saveEditLine = (idx: number) => {
    const cleaned = editingText.replace(/\s+/g, ' ').trim();
    setEditingLineId(null);
    if (!cleaned) return;
    const nextLines = hymn.lines.map((l, i) =>
      i === idx ? { ...l, text: cleaned } : l
    );
    commitLines(nextLines);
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

    const updatedFirst: SyncedLine = { ...target, text: left };
    const second: SyncedLine = {
      id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startMs: midMs,
      text: right,
      confidence: 'medium',
      note: 'manual split',
    };
    const nextLines = [
      ...hymn.lines.slice(0, idx),
      updatedFirst,
      second,
      ...hymn.lines.slice(idx + 1),
    ];
    setEditingLineId(null);
    commitLines(nextLines);
    setSelectedIdx(idx + 1);
  };

  useKeyboardShortcuts({
    enabled: true,
    isEditingText: editingLineId !== null,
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
      seekMs(Math.max(0, line.startMs + hymn.globalOffsetMs - 400));
    }
  };

  const applyOffsetToLines = () => {
    if (hymn.globalOffsetMs === 0) return;
    const baked = hymn.lines.map((l) => ({
      ...l,
      startMs: Math.max(0, Math.min(durationMs || 99999999, l.startMs + hymn.globalOffsetMs)),
    }));
    void onPatch(hymn.id, { lines: baked, globalOffsetMs: 0 });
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
      }),
    [titleDraft, artistDraft, hymn.includeMusicSymbols, hymn.lines, hymn.globalOffsetMs]
  );

  const isBusy = hymn.status === 'queued' || hymn.status === 'transcribing' || hymn.status === 'aligning';

  return (
    <main className="flex-1 flex flex-col min-w-0 h-full bg-slate-950">
      {/* Header & Metadata Controls */}
      <header className="px-5 py-3.5 border-b border-slate-800 bg-slate-900/50 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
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
              className="px-3 py-1.5 text-sm font-medium rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-amber-500 min-w-[180px]"
            />
            <span className="text-slate-500 font-mono text-sm">-</span>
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
              className="px-3 py-1.5 text-sm rounded-lg bg-slate-950 border border-slate-700 text-slate-200 focus:outline-none focus:border-amber-500 min-w-[180px]"
            />
            <button
              type="button"
              onClick={() =>
                void onPatch(hymn.id, {
                  includeMusicSymbols: !hymn.includeMusicSymbols,
                })
              }
              title="Toggle ♪ symbols in ELM header"
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                hymn.includeMusicSymbols
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              ♪
            </button>
          </div>

          <div className="flex items-center gap-2">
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
            <ExportMenu hymn={{ ...hymn, title: titleDraft, artist: artistDraft }} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <code className="text-amber-300/90 bg-slate-950 px-2.5 py-1 rounded border border-slate-800">
            {formatHeaderLine(titleDraft, artistDraft, hymn.includeMusicSymbols)}
          </code>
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
        onTogglePlay={togglePlay}
        onSeekMs={seekMs}
        onChangeRate={changeRate}
        onTimeUpdate={setCurrentTimeMs}
        onLoadedDuration={setDurationMs}
        onPlayStateChange={setIsPlaying}
      />

      {/* Quick Tools Bar */}
      <div className="px-5 py-2.5 border-b border-slate-800 bg-slate-900/30 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onRealign(hymn.id, 'asr')}
            title="Uses locally cached ASR transcript when available (0 transcription calls)"
            className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
            Re-run Alignment Only {hymn.asrCached ? '(Cached ASR)' : ''}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onRealign(hymn.id, 'audio_direct')}
            title="Fallback: send audio + lyrics directly to Gemini 3.8 Flash"
            className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 inline-flex items-center gap-1.5"
          >
            <AudioLines className="w-3.5 h-3.5 text-amber-400" />
            Audio-Assisted Re-align
          </button>

          {flaggedIndices.length > 0 && (
            <>
              <button
                type="button"
                onClick={jumpToNextFlagged}
                className="px-2.5 py-1.5 rounded-md border border-amber-700/60 bg-amber-950/60 hover:bg-amber-900/60 text-amber-200 inline-flex items-center gap-1"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Next Flagged ({flaggedIndices.length})
              </button>
              <button
                type="button"
                onClick={() => setFlaggedOnly((v) => !v)}
                className={`px-2.5 py-1.5 rounded-md border inline-flex items-center gap-1 ${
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

        <div className="flex flex-wrap items-center gap-2">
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
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
          {isBusy ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
              <p className="text-sm text-slate-200 capitalize">
                Status: {hymn.status.replace('_', ' ')}…
              </p>
              <p className="text-xs text-slate-500">
                You can review other completed hymns while this runs in the background.
              </p>
            </div>
          ) : hymn.status === 'error' ? (
            <div className="max-w-lg mx-auto mt-10 rounded-xl border border-rose-800 bg-rose-950/40 p-5 text-sm text-rose-200 space-y-3">
              <div className="font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                Processing Error
              </div>
              <p className="text-xs text-rose-300 font-mono whitespace-pre-wrap">
                {hymn.errorMessage}
              </p>
              <div className="flex gap-2">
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
              </div>
            </div>
          ) : hymn.lines.length === 0 ? (
            <div className="text-center py-12 text-sm text-slate-500">
              No synced lines generated yet.
            </div>
          ) : (
            visibleRows.map(({ line, idx }) => {
              const effectiveMs = Math.max(0, line.startMs + hymn.globalOffsetMs);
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
                  className={`group rounded-lg border px-3 py-2 flex items-center gap-3 transition ${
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
                      <div className="flex items-center gap-1.5">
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
                          className="flex-1 px-2.5 py-1 text-sm rounded bg-slate-950 border border-amber-500 text-slate-100 focus:outline-none"
                        />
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
                        {line.isChorus && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-950/80 border border-indigo-800 text-indigo-300">
                            አዝ
                          </span>
                        )}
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
                    <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1 transition">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStampLine(idx);
                        }}
                        title="Stamp current audio time (S)"
                        className="p-1 rounded hover:bg-slate-700 text-amber-300"
                      >
                        <Clock className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDuplicateLine(idx);
                        }}
                        title="Duplicate line below (D)"
                        className="p-1 rounded hover:bg-slate-700 text-sky-300"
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
                        className="p-1 rounded hover:bg-rose-950 text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {showLrcPreview && (
          <div className="w-96 border-l border-slate-800 bg-slate-900/50 p-4 flex flex-col">
            <div className="text-xs font-semibold text-slate-300 mb-2">
              ELM .lrc Output Preview
            </div>
            <pre className="flex-1 overflow-auto p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-emerald-200 whitespace-pre">
              {lrcPreviewText}
            </pre>
          </div>
        )}
      </div>

      {/* Keyboard Shortcuts Footer */}
      <footer className="px-5 py-2 border-t border-slate-800 bg-slate-900/70 text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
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
    </main>
  );
}
