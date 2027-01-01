import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { computeEffectiveTimestampMs, formatTimestampMs } from '../../../shared/lrcFormatter.js';
import type { SyncedLine } from '../../../shared/types.js';

interface AudioTimelineControlsProps {
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackRate: number;
  lines: SyncedLine[];
  globalOffsetMs: number;
  driftMs?: number;
  onTogglePlay: () => void;
  onSeekMs: (ms: number) => void;
  onChangeRate: (rate: number) => void;
  compact?: boolean;
}

export function AudioTimelineControls({
  isPlaying,
  currentTimeMs,
  durationMs,
  playbackRate,
  lines,
  globalOffsetMs,
  driftMs = 0,
  onTogglePlay,
  onSeekMs,
  onChangeRate,
  compact = false,
}: AudioTimelineControlsProps) {
  const safeDuration = Math.max(durationMs, 1);
  const progressPct = Math.min(100, Math.max(0, (currentTimeMs / safeDuration) * 100));

  const handleScrubAtClientX = (el: HTMLDivElement, clientX: number) => {
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onSeekMs(Math.round(ratio * safeDuration));
  };

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {/* Clickable / touch-scrubbable timeline bar with lyric-timestamp tick marks */}
      <div
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          handleScrubAtClientX(e.currentTarget, e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0) {
            handleScrubAtClientX(e.currentTarget, e.clientX);
          }
        }}
        role="slider"
        aria-label="Audio timeline"
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={currentTimeMs}
        tabIndex={0}
        className={`relative ${
          compact ? 'h-7' : 'h-9 sm:h-7'
        } rounded-lg bg-slate-950 border border-slate-800 cursor-pointer overflow-hidden select-none touch-none`}
      >
        <div
          className="absolute inset-y-0 left-0 bg-amber-500/20 border-r-2 border-amber-400 transition-[width] duration-75"
          style={{ width: `${progressPct}%` }}
        />
        {lines.map((line) => {
          const posMs = computeEffectiveTimestampMs(line.startMs, {
            globalOffsetMs,
            driftMs,
            durationMs,
          });
          const leftPct = Math.min(100, Math.max(0, (posMs / safeDuration) * 100));
          const color = line.isChorus
            ? 'bg-indigo-400/80'
            : line.confidence === 'low'
              ? 'bg-rose-400/80'
              : line.confidence === 'medium'
                ? 'bg-amber-400/70'
                : 'bg-slate-500/50';
          return (
            <span
              key={line.id}
              title={`${formatTimestampMs(posMs)} ${line.text}`}
              className={`absolute bottom-0 w-[2px] h-2.5 ${color} pointer-events-none`}
              style={{ left: `${leftPct}%` }}
            />
          );
        })}
        <div className="relative z-10 h-full px-3 flex items-center justify-between text-[11px] font-mono text-slate-300 pointer-events-none">
          <span>{formatTimestampMs(currentTimeMs)}</span>
          <span className="text-slate-500">{formatTimestampMs(durationMs)}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSeekMs(Math.max(0, currentTimeMs - 5000))}
            title="Rewind 5s"
            className="p-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            title="Play / Pause (Space)"
            className="px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            onClick={() => onSeekMs(Math.min(safeDuration, currentTimeMs + 5000))}
            title="Forward 5s"
            className="p-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500 mr-1">Speed:</span>
          {[0.75, 1, 1.25].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onChangeRate(r)}
              className={`px-2 py-0.5 rounded border ${
                playbackRate === r
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
            >
              {r}x
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface AudioBarProps {
  audioUrl: string;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  isPlaying: boolean;
  currentTimeMs: number;
  durationMs: number;
  playbackRate: number;
  lines: SyncedLine[];
  globalOffsetMs: number;
  driftMs?: number;
  onTogglePlay: () => void;
  onSeekMs: (ms: number) => void;
  onChangeRate: (rate: number) => void;
  onTimeUpdate: (ms: number) => void;
  onLoadedDuration: (ms: number) => void;
  onPlayStateChange: (playing: boolean) => void;
}

export function AudioBar({
  audioUrl,
  audioRef,
  isPlaying,
  currentTimeMs,
  durationMs,
  playbackRate,
  lines,
  globalOffsetMs,
  driftMs = 0,
  onTogglePlay,
  onSeekMs,
  onChangeRate,
  onTimeUpdate,
  onLoadedDuration,
  onPlayStateChange,
}: AudioBarProps) {
  return (
    <div className="bg-slate-900/90 border-b border-slate-800 px-3 sm:px-5 py-2.5 sm:py-3">
      <audio
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onTimeUpdate={(e) =>
          onTimeUpdate(Math.round(e.currentTarget.currentTime * 1000))
        }
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            onLoadedDuration(Math.round(d * 1000));
          }
        }}
        onPlay={() => onPlayStateChange(true)}
        onPause={() => onPlayStateChange(false)}
        onEnded={() => onPlayStateChange(false)}
      />

      <AudioTimelineControls
        isPlaying={isPlaying}
        currentTimeMs={currentTimeMs}
        durationMs={durationMs}
        playbackRate={playbackRate}
        lines={lines}
        globalOffsetMs={globalOffsetMs}
        driftMs={driftMs}
        onTogglePlay={onTogglePlay}
        onSeekMs={onSeekMs}
        onChangeRate={onChangeRate}
      />
    </div>
  );
}
