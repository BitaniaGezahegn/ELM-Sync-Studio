import {
  ArrowDown,
  ArrowUp,
  Clock,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  applyChorusChunkTemplate,
  extractChorusBlockTemplate,
  getContiguousChorusBlocks,
  insertChorusBlockAt,
  removeChorusBlockAt,
  type ChorusTemplateLine,
} from '../../../shared/chorusSync.js';
import {
  computeEffectiveTimestampMs,
  formatTimestampMs,
  invertEffectiveTimestampMs,
} from '../../../shared/lrcFormatter.js';
import type { SyncedLine } from '../../../shared/types.js';
import { AudioTimelineControls } from './AudioBar.js';

interface ChorusBlockModalProps {
  open: boolean;
  lines: SyncedLine[];
  initialBlockIdx?: number;
  globalOffsetMs: number;
  driftMs?: number;
  durationMs: number;
  currentTimeMs: number;
  playbackRate: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSeekMs: (ms: number) => void;
  onChangeRate: (rate: number) => void;
  onApply: (nextLines: SyncedLine[], blocksUpdated: number) => void;
  onClose: () => void;
}

export function ChorusBlockModal({
  open,
  lines,
  initialBlockIdx = 0,
  globalOffsetMs,
  driftMs,
  durationMs,
  currentTimeMs,
  playbackRate,
  isPlaying,
  onTogglePlay,
  onSeekMs,
  onChangeRate,
  onApply,
  onClose,
}: ChorusBlockModalProps) {
  const [localLines, setLocalLines] = useState<SyncedLine[]>(lines);
  const chorusBlocks = useMemo(
    () => getContiguousChorusBlocks(localLines),
    [localLines]
  );
  const [previewBlockIdx, setPreviewBlockIdx] = useState(initialBlockIdx);
  const [template, setTemplate] = useState<ChorusTemplateLine[]>([]);
  const [anchorOverrides, setAnchorOverrides] = useState<Record<number, number>>({});
  const [applyRelativeTiming, setApplyRelativeTiming] = useState(true);

  useEffect(() => {
    if (!open) return;
    setLocalLines(lines);
    const initialBlocks = getContiguousChorusBlocks(lines);
    const safeIdx = Math.max(0, Math.min(initialBlocks.length - 1, initialBlockIdx));
    setPreviewBlockIdx(safeIdx);
    setTemplate(extractChorusBlockTemplate(lines, initialBlocks[safeIdx]));
    setAnchorOverrides({});
    setApplyRelativeTiming(true);
  }, [open, initialBlockIdx, lines]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      onTogglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onTogglePlay]);

  if (!open) return null;

  const safePreviewIdx = Math.max(0, Math.min(chorusBlocks.length - 1, previewBlockIdx));
  const previewBlock = chorusBlocks[safePreviewIdx];
  const basePreviewAnchorMs = previewBlock
    ? localLines[previewBlock.startIdx]?.startMs ?? 0
    : 0;
  const previewAnchorMs = anchorOverrides[safePreviewIdx] ?? basePreviewAnchorMs;

  const formatEffective = (baseMs: number) =>
    computeEffectiveTimestampMs(baseMs, {
      globalOffsetMs,
      driftMs,
      durationMs,
    });

  const handleLoadFromOccurrence = (blockIdx: number) => {
    const block = chorusBlocks[blockIdx];
    if (!block) return;
    setPreviewBlockIdx(blockIdx);
    const extracted = extractChorusBlockTemplate(localLines, block);
    if (extracted.length > 0) {
      setTemplate(extracted);
    }
  };

  const handleInsertBlockAtPlayhead = () => {
    const nonEmpty = template.filter((t) => t.text.trim().length > 0);
    if (nonEmpty.length === 0) return;
    const playheadBaseMs = invertEffectiveTimestampMs(currentTimeMs, {
      globalOffsetMs,
      driftMs,
      durationMs,
    });
    const res = insertChorusBlockAt(localLines, {
      anchorMs: playheadBaseMs,
      template: nonEmpty,
      maxDurationMs: durationMs || undefined,
    });
    if (res.insertedCount === 0) return;
    const nextBlocks = getContiguousChorusBlocks(res.lines);
    const newBlockIdx = nextBlocks.findIndex(
      (b) => b.startIdx === res.insertedStartIdx
    );
    setLocalLines(res.lines);
    setAnchorOverrides({});
    if (newBlockIdx >= 0) {
      setPreviewBlockIdx(newBlockIdx);
    }
  };

  const handleRemoveBlockOccurrence = (blockIdx: number) => {
    if (chorusBlocks.length <= 1) return;
    const targetBlock = chorusBlocks[blockIdx];
    if (!targetBlock) return;
    const res = removeChorusBlockAt(localLines, targetBlock);
    setLocalLines(res.lines);
    setAnchorOverrides({});
    const nextBlocks = getContiguousChorusBlocks(res.lines);
    setPreviewBlockIdx((prev) =>
      Math.max(0, Math.min(nextBlocks.length - 1, prev > blockIdx ? prev - 1 : prev))
    );
  };

  const handleAdjustLineOffset = (idx: number, nextOffsetMs: number) => {
    setTemplate((prev) =>
      prev.map((item, i) =>
        i === idx ? { ...item, offsetMs: Math.max(0, Math.round(nextOffsetMs)) } : item
      )
    );
  };

  const handleStampLineOffset = (idx: number) => {
    const playheadBaseMs = invertEffectiveTimestampMs(currentTimeMs, {
      globalOffsetMs,
      driftMs,
      durationMs,
    });
    if (idx === 0) {
      setAnchorOverrides((prev) => ({
        ...prev,
        [safePreviewIdx]: playheadBaseMs,
      }));
      return;
    }
    const nextOffset = Math.max(0, Math.round(playheadBaseMs - previewAnchorMs));
    handleAdjustLineOffset(idx, nextOffset);
  };

  const handleAddLine = (afterIdx: number) => {
    setTemplate((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: `tpl-${Date.now()}`,
            text: '',
            offsetMs: 0,
            confidence: 'high',
          },
        ];
      }
      const curr = prev[afterIdx];
      const next = prev[afterIdx + 1];
      const newOffset =
        next && next.offsetMs > curr.offsetMs + 400
          ? Math.round((curr.offsetMs + next.offsetMs) / 2)
          : curr.offsetMs + 2200;
      const inserted: ChorusTemplateLine = {
        id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: '',
        offsetMs: newOffset,
        confidence: 'medium',
      };
      return [
        ...prev.slice(0, afterIdx + 1),
        inserted,
        ...prev.slice(afterIdx + 1),
      ];
    });
  };

  const handleMoveLine = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    setTemplate((prev) => {
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const aOffset = copy[idx].offsetMs;
      const bOffset = copy[targetIdx].offsetMs;
      const swappedA = { ...copy[targetIdx], offsetMs: aOffset };
      const swappedB = { ...copy[idx], offsetMs: bOffset };
      copy[idx] = swappedA;
      copy[targetIdx] = swappedB;
      return copy;
    });
  };

  const handleDeleteLine = (idx: number) => {
    setTemplate((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== idx);
      if (idx === 0 && next[0]) {
        const shift = next[0].offsetMs;
        return next.map((item) => ({
          ...item,
          offsetMs: Math.max(0, item.offsetMs - shift),
        }));
      }
      return next;
    });
  };

  const handleApply = () => {
    const nonEmpty = template.filter((t) => t.text.trim().length > 0);
    if (nonEmpty.length === 0) return;
    const { lines: nextLines, blocksUpdated } = applyChorusChunkTemplate(localLines, {
      template: nonEmpty,
      targetBlocks: chorusBlocks,
      applyRelativeTiming,
      anchorOverridesMs: anchorOverrides,
      maxDurationMs: durationMs || undefined,
    });
    onApply(nextLines, blocksUpdated);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-slate-900 border border-indigo-700/60 rounded-xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[95dvh] sm:max-h-[90vh]">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
              <Repeat className="w-4 h-4 text-indigo-400 shrink-0" />
              Chorus Chunk Editor ({chorusBlocks.length} occurrence
              {chorusBlocks.length === 1 ? '' : 's'})
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Edit, add, delete, or tune relative line gaps once — changes translate cleanly across every chorus block.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sticky Audio Play/Pause Scrub Timeline */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-800 bg-slate-900/95">
          <AudioTimelineControls
            compact
            isPlaying={isPlaying}
            currentTimeMs={currentTimeMs}
            durationMs={durationMs}
            playbackRate={playbackRate}
            lines={localLines}
            globalOffsetMs={globalOffsetMs}
            driftMs={driftMs}
            onTogglePlay={onTogglePlay}
            onSeekMs={onSeekMs}
            onChangeRate={onChangeRate}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1">
          {chorusBlocks.length === 0 ? (
            <div className="text-center py-8 text-sm text-slate-400">
              No lines are marked as Chorus (<span className="text-indigo-300">አዝ</span>) yet. Mark chorus lines with the <span className="text-indigo-300">+አዝ</span> button in the timeline first.
            </div>
          ) : (
            <>
              {/* Occurrence selector & anchor bar */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">
                    Occurrences (click to jump / × to remove block):
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {chorusBlocks.map((b, i) => {
                      const anchor =
                        anchorOverrides[i] ?? localLines[b.startIdx]?.startMs ?? 0;
                      const len = b.endIdx - b.startIdx + 1;
                      const active = i === safePreviewIdx;
                      return (
                        <div
                          key={`${b.startIdx}-${i}`}
                          className={`inline-flex items-center rounded border font-mono text-[11px] transition overflow-hidden ${
                            active
                              ? 'bg-indigo-600/30 border-indigo-500 text-indigo-100'
                              : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewBlockIdx(i);
                              onSeekMs(formatEffective(anchor));
                            }}
                            title={`Jump audio to Chorus #${i + 1} (${len} lines)`}
                            className="px-2 py-1 hover:bg-slate-800/60"
                          >
                            #{i + 1} @ {formatTimestampMs(formatEffective(anchor))}
                            {len !== template.length ? ` (${len}L)` : ''}
                          </button>
                          {chorusBlocks.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveBlockOccurrence(i)}
                              title={`Remove Chorus block #${i + 1}`}
                              className="px-1.5 py-1 border-l border-slate-700/70 text-slate-400 hover:text-rose-300 hover:bg-rose-950/60"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      onClick={handleInsertBlockAtPlayhead}
                      title="Insert another Chorus occurrence at the current audio playhead timestamp"
                      className="px-2 py-1 rounded border border-emerald-700/70 bg-emerald-950/50 hover:bg-emerald-900/70 text-emerald-200 text-[11px] inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      Insert Block @ {formatTimestampMs(currentTimeMs)}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] border-t border-slate-800/80 pt-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-slate-300">
                    <span className="text-slate-400">
                      Chorus #{safePreviewIdx + 1} start anchor:
                    </span>
                    <span className="font-mono text-amber-300">
                      {formatTimestampMs(formatEffective(previewAnchorMs))}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAnchorOverrides((prev) => ({
                          ...prev,
                          [safePreviewIdx]: Math.max(0, previewAnchorMs - 100),
                        }))
                      }
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      -100ms
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAnchorOverrides((prev) => ({
                          ...prev,
                          [safePreviewIdx]: previewAnchorMs + 100,
                        }))
                      }
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      +100ms
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStampLineOffset(0)}
                      className="px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-700/70 hover:bg-amber-900/70 text-amber-200"
                    >
                      Set anchor to playhead
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLoadFromOccurrence(safePreviewIdx)}
                    className="text-sky-300 hover:text-sky-200 underline"
                  >
                    Reload text &amp; gaps from #{safePreviewIdx + 1}
                  </button>
                </div>
              </div>

              {/* Template chunk lines */}
              <div className="space-y-2">
                {template.map((item, idx) => {
                  const previewLineMs = previewAnchorMs + item.offsetMs;
                  const effectiveLineMs = formatEffective(previewLineMs);
                  const nextEffectiveLineMs =
                    idx + 1 < template.length
                      ? formatEffective(previewAnchorMs + template[idx + 1].offsetMs)
                      : effectiveLineMs + 15000;
                  const isActivePreviewLine =
                    currentTimeMs + 80 >= effectiveLineMs &&
                    currentTimeMs + 80 < nextEffectiveLineMs;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border p-2.5 flex flex-wrap items-center gap-2 transition ${
                        isActivePreviewLine
                          ? 'bg-amber-500/15 border-amber-500/70'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <span className="text-[11px] font-mono text-slate-500 w-5 text-center shrink-0">
                        {idx + 1}
                      </span>

                      <button
                        type="button"
                        onClick={() => onSeekMs(formatEffective(previewLineMs))}
                        title="Seek audio to this line in the preview repeat"
                        className="font-mono text-xs px-2 py-1 rounded bg-slate-900 border border-slate-700 text-amber-300 hover:border-amber-500 shrink-0"
                      >
                        {formatTimestampMs(formatEffective(previewLineMs))}
                      </button>

                      <div className="inline-flex items-center gap-1 bg-slate-900 border border-slate-800 rounded px-1.5 py-0.5 text-[11px] shrink-0">
                        <span className="text-slate-400">+</span>
                        {idx === 0 ? (
                          <span className="font-mono text-indigo-300 px-1">0ms (anchor)</span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                handleAdjustLineOffset(idx, item.offsetMs - 100)
                              }
                              className="px-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                            >
                              -0.1s
                            </button>
                            <input
                              type="number"
                              step={100}
                              min={0}
                              value={item.offsetMs}
                              onChange={(e) =>
                                handleAdjustLineOffset(
                                  idx,
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              className="w-16 text-center bg-slate-950 border border-slate-800 rounded px-1 py-0.5 font-mono text-cyan-300"
                            />
                            <span className="text-slate-500">ms</span>
                            <button
                              type="button"
                              onClick={() =>
                                handleAdjustLineOffset(idx, item.offsetMs + 100)
                              }
                              className="px-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                            >
                              +0.1s
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStampLineOffset(idx)}
                          title={
                            idx === 0
                              ? 'Stamp chorus start anchor to current playhead'
                              : 'Set relative time-gap from current playhead'
                          }
                          className="ml-0.5 p-1 rounded hover:bg-slate-800 text-amber-300"
                        >
                          <Clock className="w-3 h-3" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={item.text}
                        placeholder="Enter Amharic chorus line…"
                        onChange={(e) => {
                          const val = e.target.value;
                          setTemplate((prev) =>
                            prev.map((row, rIdx) =>
                              rIdx === idx ? { ...row, text: val } : row
                            )
                          );
                        }}
                        className="flex-1 min-w-[180px] px-2.5 py-1.5 text-sm rounded bg-slate-900 border border-slate-700 focus:border-indigo-500 focus:outline-none text-slate-100"
                      />

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveLine(idx, -1)}
                          title="Move up"
                          className="p-1.5 rounded hover:bg-slate-800 disabled:opacity-30 text-slate-400"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === template.length - 1}
                          onClick={() => handleMoveLine(idx, 1)}
                          title="Move down"
                          className="p-1.5 rounded hover:bg-slate-800 disabled:opacity-30 text-slate-400"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddLine(idx)}
                          title="Add line below"
                          className="p-1.5 rounded hover:bg-slate-800 text-emerald-300"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={template.length <= 1}
                          onClick={() => handleDeleteLine(idx)}
                          title="Remove line from chorus chunk"
                          className="p-1.5 rounded hover:bg-rose-950 disabled:opacity-30 text-rose-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleAddLine(Math.max(0, template.length - 1))}
                  className="px-3 py-1.5 rounded-lg border border-emerald-700/60 bg-emerald-950/50 hover:bg-emerald-900/60 text-emerald-200 text-xs inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Line to Chorus
                </button>

                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyRelativeTiming}
                    onChange={(e) => setApplyRelativeTiming(e.target.checked)}
                    className="accent-indigo-400"
                  />
                  Apply relative line time-gaps (+ms from chorus start) to all repeats
                </label>
              </div>
            </>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-t border-slate-800 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              chorusBlocks.length === 0 ||
              template.every((t) => t.text.trim().length === 0)
            }
            onClick={handleApply}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white inline-flex items-center gap-1.5"
          >
            <Repeat className="w-3.5 h-3.5" />
            Apply to All {chorusBlocks.length} Chorus Block
            {chorusBlocks.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
