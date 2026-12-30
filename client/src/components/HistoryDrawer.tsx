import {
  ChevronDown,
  ChevronUp,
  History,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { computeLinesStats } from '../../../shared/alignmentHistory.js';
import { computeEffectiveTimestampMs, formatTimestampMs } from '../../../shared/lrcFormatter.js';
import type { AlignmentSnapshot, HymnItem } from '../../../shared/types.js';

interface HistoryDrawerProps {
  open: boolean;
  hymn: HymnItem;
  busy?: boolean;
  onClose: () => void;
  onRestore: (snapshotId: string) => Promise<void>;
  onDelete: (snapshotId: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

function formatDateTime(iso?: string): string {
  if (!iso) return 'Unknown time';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDelta(current: number, prev: number, unit: string): string | null {
  const diff = Math.round((prev - current) * 10) / 10;
  if (diff === 0) return null;
  return `${diff > 0 ? '+' : ''}${diff} ${unit}`;
}

export function HistoryDrawer({
  open,
  hymn,
  busy = false,
  onClose,
  onRestore,
  onDelete,
  onClearAll,
}: HistoryDrawerProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  if (!open) return null;

  const history: AlignmentSnapshot[] = hymn.alignmentHistory ?? [];
  const currentStats = computeLinesStats(hymn.lines);

  const handleRestore = async (snapId: string) => {
    setWorkingId(snapId);
    try {
      await onRestore(snapId);
      onClose();
    } finally {
      setWorkingId(null);
    }
  };

  const handleDelete = async (snapId: string) => {
    setWorkingId(snapId);
    try {
      await onDelete(snapId);
      if (expandedId === snapId) setExpandedId(null);
    } finally {
      setWorkingId(null);
    }
  };

  const handleClear = async () => {
    if (!window.confirm('Clear all saved alignment history for this mezmur?')) return;
    setClearing(true);
    try {
      await onClearAll();
      setExpandedId(null);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-xl bg-slate-900 border-l border-slate-700 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <History className="w-4 h-4 text-amber-400 shrink-0" />
              Alignment History
            </h2>
            <p className="text-xs text-slate-400 truncate">{hymn.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          <div className="rounded-lg border border-sky-800/50 bg-sky-950/30 px-3 py-2.5 text-xs text-sky-200/90 flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
            <p>
              Each time you re-align, the previous output is saved here automatically and
              can be sent to the AI as context (up to the last 8 runs are kept). Restoring
              an older version backs up your current lines first.
            </p>
          </div>

          {/* Current live version */}
          <section className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-bold uppercase tracking-wide">
                  Current
                </span>
                <span className="text-xs font-medium text-slate-100">
                  {hymn.lastAlignmentMode === 'audio_direct' ? 'Audio-assisted' : 'ASR'}
                  {hymn.lastAlignerModel ? ` · ${hymn.lastAlignerModel}` : ''}
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                {formatDateTime(hymn.lastAlignedAt ?? hymn.updatedAt)}
              </span>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px] text-slate-200">
              <span className="px-2 py-0.5 rounded bg-slate-950/70 border border-slate-700/80">
                {currentStats.lineCount} lines
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-950/70 border border-slate-700/80">
                avg {currentStats.avgWordsPerLine} w/line
              </span>
              <span
                className={`px-2 py-0.5 rounded border ${
                  currentStats.flaggedCount > 0
                    ? 'bg-amber-950/70 border-amber-700/60 text-amber-200'
                    : 'bg-emerald-950/70 border-emerald-700/60 text-emerald-200'
                }`}
              >
                {currentStats.flaggedCount} flagged
              </span>
              {hymn.globalOffsetMs !== 0 && (
                <span className="px-2 py-0.5 rounded bg-slate-950/70 border border-slate-700/80 font-mono text-amber-300">
                  offset {hymn.globalOffsetMs > 0 ? '+' : ''}
                  {hymn.globalOffsetMs}ms
                </span>
              )}
              {(hymn.driftMs ?? 0) !== 0 && (
                <span className="px-2 py-0.5 rounded bg-slate-950/70 border border-slate-700/80 font-mono text-cyan-300">
                  drift {(hymn.driftMs ?? 0) > 0 ? '+' : ''}
                  {hymn.driftMs}ms
                </span>
              )}
            </div>

            {hymn.lastAlignmentAiNote && (
              <p className="text-[11px] text-amber-100/90 bg-slate-950/50 border border-amber-500/25 rounded px-2.5 py-1.5 whitespace-pre-wrap break-words">
                <span className="text-amber-300 font-medium">AI note: </span>
                {hymn.lastAlignmentAiNote}
              </p>
            )}
          </section>

          {/* Past snapshots */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Saved Snapshots ({history.length})
            </h3>

            {history.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 py-10 px-4 text-center text-xs text-slate-500">
                No past versions yet. Re-aligning this mezmur will automatically save
                the current version here so you can compare or restore anytime.
              </div>
            ) : (
              history.map((snap, idx) => {
                const isExpanded = expandedId === snap.id;
                const isWorking = workingId === snap.id;
                const lineDelta = formatDelta(
                  currentStats.lineCount,
                  snap.lineCount,
                  'lines'
                );
                const avgDelta = formatDelta(
                  currentStats.avgWordsPerLine,
                  snap.avgWordsPerLine,
                  'w/line'
                );
                const flagDelta = formatDelta(
                  currentStats.flaggedCount,
                  snap.flaggedCount,
                  'flagged'
                );

                return (
                  <div
                    key={snap.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="font-semibold text-slate-100">
                            Snapshot #{history.length - idx}
                          </span>
                          <span className="px-1.5 py-0.5 rounded border border-slate-700 bg-slate-900 text-[10px] text-slate-300">
                            {snap.mode === 'audio_direct' ? 'Audio' : 'ASR'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded border border-slate-700/80 bg-slate-900/60 text-[10px] text-slate-400">
                            {snap.reason === 'before_restore'
                              ? 'Before restore'
                              : snap.reason === 'manual'
                                ? 'Manual backup'
                                : 'Before re-align'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateTime(snap.createdAt)}
                          {snap.model ? ` · ${snap.model}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy || isWorking}
                          onClick={() => void handleRestore(snap.id)}
                          className="px-2.5 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-200 disabled:opacity-40 text-[11px] font-medium inline-flex items-center gap-1 transition"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {isWorking ? 'Working…' : 'Restore'}
                        </button>
                        <button
                          type="button"
                          disabled={isWorking}
                          onClick={() => void handleDelete(snap.id)}
                          title="Delete snapshot"
                          className="p-1.5 rounded-md border border-slate-800 hover:border-rose-700/70 hover:bg-rose-950/60 text-slate-500 hover:text-rose-300 disabled:opacity-40 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-300">
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                        {snap.lineCount} lines
                        {lineDelta && (
                          <span className="ml-1 text-slate-500">({lineDelta})</span>
                        )}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                        avg {snap.avgWordsPerLine} w/line
                        {avgDelta && (
                          <span className="ml-1 text-slate-500">({avgDelta})</span>
                        )}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                        {snap.flaggedCount} flagged
                        {flagDelta && (
                          <span className="ml-1 text-slate-500">({flagDelta})</span>
                        )}
                      </span>
                    </div>

                    {snap.aiNote && (
                      <p className="text-[11px] text-slate-300 bg-slate-900/90 border border-slate-800 rounded px-2.5 py-1.5 whitespace-pre-wrap break-words">
                        <span className="text-amber-300 font-medium">AI note: </span>
                        {snap.aiNote}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : snap.id)}
                      className="text-[11px] text-sky-300 hover:text-sky-200 inline-flex items-center gap-1"
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                      {isExpanded ? 'Hide lines preview' : 'Preview lines'}
                    </button>

                    {isExpanded && (
                      <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-800 bg-slate-900/90 p-2 space-y-1 font-mono text-[11px]">
                        {snap.lines.map((line) => (
                          <div
                            key={line.id}
                            className="flex items-start gap-2 text-slate-200"
                          >
                            <span className="text-amber-300/90 shrink-0">
                              {formatTimestampMs(
                                computeEffectiveTimestampMs(line.startMs, {
                                  globalOffsetMs: snap.globalOffsetMs,
                                  driftMs: snap.driftMs,
                                  durationMs: hymn.audioDurationMs,
                                })
                              )}
                            </span>
                            <span className="flex-1 break-words font-sans">
                              {line.text}
                            </span>
                            {line.confidence !== 'high' && (
                              <span
                                className={`shrink-0 px-1 rounded text-[10px] ${
                                  line.confidence === 'low'
                                    ? 'bg-rose-950 text-rose-300'
                                    : 'bg-amber-950 text-amber-300'
                                }`}
                              >
                                {line.confidence}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-between gap-2">
          {history.length > 0 ? (
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClear()}
              className="px-3 py-1.5 text-xs rounded-lg border border-rose-800/70 text-rose-300 hover:bg-rose-950/60 disabled:opacity-40"
            >
              {clearing ? 'Clearing…' : 'Clear History'}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
