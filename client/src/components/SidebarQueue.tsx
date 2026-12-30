import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  AppVersionInfo,
  HymnItem,
  HymnStatus,
  QueueRuntimeStatus,
} from '../../../shared/types.js';

interface SidebarQueueProps {
  hymns: HymnItem[];
  selectedId: string | null;
  runtime: QueueRuntimeStatus;
  versionInfo: AppVersionInfo;
  onSelect: (id: string) => void;
  onOpenAdd: () => void;
  onOpenSettings: () => void;
  onCloseMobile?: () => void;
  onCancel: (id: string) => void;
  onDelete: (id: string) => void;
  onRetryErrors: () => void;
  onToggleReleased: (id: string, released: boolean) => void;
  onMarkAllReadyReleased: (ids: string[]) => void;
  onBulkExport: (scope: 'ready' | 'all_synced' | 'unreleased_ready') => void;
}

const STATUS_BADGE: Record<
  HymnStatus,
  {
    label: string;
    className: string;
    icon: 'spin' | 'clock' | 'warn' | 'ok' | 'cancelled' | 'err';
  }
> = {
  queued: {
    label: 'Queued',
    className: 'bg-slate-800 text-slate-300 border-slate-700',
    icon: 'clock',
  },
  transcribing: {
    label: 'Transcribing',
    className: 'bg-sky-950/80 text-sky-300 border-sky-700/60',
    icon: 'spin',
  },
  aligning: {
    label: 'Aligning',
    className: 'bg-indigo-950/80 text-indigo-300 border-indigo-700/60',
    icon: 'spin',
  },
  needs_review: {
    label: 'Needs Review',
    className: 'bg-amber-950/80 text-amber-300 border-amber-700/60',
    icon: 'warn',
  },
  ready: {
    label: 'Ready',
    className: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/60',
    icon: 'ok',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-slate-800/90 text-slate-300 border-slate-600/70',
    icon: 'cancelled',
  },
  error: {
    label: 'Error',
    className: 'bg-rose-950/80 text-rose-300 border-rose-700/60',
    icon: 'err',
  },
};

function formatDurationShort(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SidebarQueue({
  hymns,
  selectedId,
  runtime,
  versionInfo,
  onSelect,
  onOpenAdd,
  onOpenSettings,
  onCloseMobile,
  onCancel,
  onDelete,
  onRetryErrors,
  onToggleReleased,
  onMarkAllReadyReleased,
  onBulkExport,
}: SidebarQueueProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'needs_review' | 'ready' | 'active'>('all');
  const [releaseFilter, setReleaseFilter] = useState<'all' | 'unreleased' | 'released'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hymns.filter((h) => {
      if (filter === 'needs_review' && h.status !== 'needs_review') return false;
      if (filter === 'ready' && h.status !== 'ready') return false;
      if (
        filter === 'active' &&
        h.status !== 'queued' &&
        h.status !== 'transcribing' &&
        h.status !== 'aligning'
      ) {
        return false;
      }
      if (releaseFilter === 'released' && !h.released) return false;
      if (releaseFilter === 'unreleased' && h.released) return false;
      if (!q) return true;
      return (
        h.title.toLowerCase().includes(q) ||
        h.artist.toLowerCase().includes(q) ||
        h.audioFileName.toLowerCase().includes(q)
      );
    });
  }, [hymns, search, filter, releaseFilter]);

  const readyHymns = hymns.filter((h) => h.status === 'ready');
  const errorCount = hymns.filter((h) => h.status === 'error').length;
  const readyCount = readyHymns.length;
  const releasedCount = hymns.filter((h) => Boolean(h.released)).length;
  const unreleasedCount = hymns.length - releasedCount;
  const unreleasedReadyIds = readyHymns.filter((h) => !h.released).map((h) => h.id);
  const syncedCount = hymns.filter(
    (h) => (h.status === 'ready' || h.status === 'needs_review') && h.lines.length > 0
  ).length;
  const versionLabel = `v${versionInfo.version}${versionInfo.commit ? ` · ${versionInfo.commit}` : ''}`;

  return (
    <aside className="w-full lg:w-80 shrink-0 border-r border-slate-800 bg-slate-900/95 lg:bg-slate-900/70 flex flex-col h-full">
      <div className="p-4 border-b border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/brand/elm-icon.svg"
              alt="ELM Logo"
              className="w-8 h-8 rounded-lg shrink-0 object-contain"
            />
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-slate-100 truncate">
                ELM Sync Studio
              </h1>
              <p
                className="text-[11px] text-slate-400 truncate font-mono"
                title={`App version ${versionLabel}`}
              >
                {versionLabel}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenSettings}
              title="Settings & Marker Rules"
              className="p-2 rounded-lg border border-slate-700/80 bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-amber-300 transition"
            >
              <Settings className="w-4 h-4" />
            </button>
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                title="Close queue"
                className="lg:hidden p-2 rounded-lg border border-slate-700/80 bg-slate-800/60 hover:bg-slate-800 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAdd}
          className="w-full py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-1.5 transition shadow-sm"
        >
          <Plus className="w-4 h-4" />
          Add Hymn to Queue
        </button>

        {runtime.stage !== 'idle' && (
          <div className="rounded-lg border border-sky-800/70 bg-sky-950/60 px-2.5 py-2 text-xs text-sky-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-sky-300" />
              <span className="truncate" title={runtime.message}>
                {runtime.message}
              </span>
            </div>
            {runtime.activeHymnId && (
              <button
                type="button"
                onClick={() => onCancel(runtime.activeHymnId!)}
                title="Cancel active process and move to next item in queue"
                className="shrink-0 px-2 py-0.5 rounded border border-rose-700/70 bg-rose-950/70 hover:bg-rose-900/80 text-[11px] font-medium text-rose-200 inline-flex items-center gap-1 transition"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                Stop
              </button>
            )}
          </div>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, zemari…"
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md bg-slate-950/80 border border-slate-800 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex gap-1 text-[11px]">
            {(
              [
                ['all', `All (${hymns.length})`],
                ['needs_review', 'Review'],
                ['ready', 'Ready'],
                ['active', 'Queue'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`flex-1 py-1 rounded border transition ${
                  filter === key
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-300 font-medium'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex gap-1 text-[11px]">
            {(
              [
                ['all', 'All Releases'],
                ['unreleased', `Unreleased (${unreleasedCount})`],
                ['released', `Released (${releasedCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setReleaseFilter(key)}
                className={`flex-1 py-1 rounded border transition ${
                  releaseFilter === key
                    ? key === 'released'
                      ? 'bg-teal-500/15 border-teal-500/60 text-teal-300 font-medium'
                      : 'bg-sky-500/15 border-sky-500/50 text-sky-200 font-medium'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="text-center py-10 px-4 text-xs text-slate-500">
            No matching hymns.
          </div>
        ) : (
          filtered.map((h) => {
            const badge = STATUS_BADGE[h.status];
            const isSelected = h.id === selectedId;
            return (
              <div
                key={h.id}
                onClick={() => onSelect(h.id)}
                className={`group rounded-lg border p-2.5 cursor-pointer transition ${
                  isSelected
                    ? 'bg-slate-800/90 border-amber-500/60 shadow-sm'
                    : 'bg-slate-900/40 border-slate-800/80 hover:bg-slate-800/50 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">
                      {h.title}
                    </div>
                    <div className="text-xs text-slate-400 truncate">
                      {h.artist || <span className="italic text-slate-500">No Zemari</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {(h.status === 'queued' ||
                      h.status === 'transcribing' ||
                      h.status === 'aligning') && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCancel(h.id);
                        }}
                        title={
                          h.status === 'queued'
                            ? 'Cancel queued item'
                            : 'Cancel active process'
                        }
                        className="p-1 rounded text-rose-300 bg-rose-950/50 hover:bg-rose-900/70 transition"
                      >
                        <Square className="w-3 h-3 fill-current" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleReleased(h.id, !h.released);
                      }}
                      title={
                        h.released
                          ? 'Marked Released — click to unmark'
                          : 'Mark as Released'
                      }
                      className={`p-1 rounded transition ${
                        h.released
                          ? 'text-teal-300 bg-teal-950/70 hover:bg-teal-900/70'
                          : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 text-slate-500 hover:text-teal-300 hover:bg-slate-800'
                      }`}
                    >
                      <Rocket className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm(`Delete "${h.title}" from workspace?`)) {
                          onDelete(h.id);
                        }
                      }}
                      title="Delete hymn"
                      className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 p-1 rounded hover:bg-rose-950/70 text-slate-500 hover:text-rose-300 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border ${badge.className}`}
                    >
                      {badge.icon === 'spin' && <Loader2 className="w-3 h-3 animate-spin" />}
                      {badge.icon === 'clock' && <Clock className="w-3 h-3" />}
                      {badge.icon === 'warn' && <AlertCircle className="w-3 h-3" />}
                      {badge.icon === 'ok' && <CheckCircle2 className="w-3 h-3" />}
                      {badge.icon === 'cancelled' && <Ban className="w-3 h-3" />}
                      {badge.icon === 'err' && <AlertCircle className="w-3 h-3" />}
                      {badge.label}
                    </span>
                    {h.released && (
                      <span
                        title={
                          h.releasedAt
                            ? `Released on ${new Date(h.releasedAt).toLocaleString()}`
                            : 'Released'
                        }
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border bg-teal-950/80 text-teal-300 border-teal-700/70"
                      >
                        <Rocket className="w-2.5 h-2.5" />
                        Released
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-400 shrink-0">
                    {h.asrCached && (
                      <span
                        title="ASR transcript cached locally (0 transcription API calls on re-align)"
                        className="inline-flex items-center gap-0.5 text-emerald-400"
                      >
                        <Sparkles className="w-3 h-3" />
                        ASR
                      </span>
                    )}
                    <span>{formatDurationShort(h.audioDurationMs)}</span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-slate-800 bg-slate-900/90 space-y-1.5">
        {errorCount > 0 && (
          <button
            type="button"
            onClick={onRetryErrors}
            className="w-full py-1.5 px-2.5 rounded-md border border-rose-700/70 bg-rose-950/60 hover:bg-rose-900/60 text-xs text-rose-200 flex items-center justify-center gap-1.5 transition"
          >
            <RefreshCw className="w-3.5 h-3.5 text-rose-300" />
            Retry Errors ({errorCount})
          </button>
        )}
        {unreleasedReadyIds.length > 0 && unreleasedReadyIds.length < readyCount && (
          <button
            type="button"
            onClick={() => onBulkExport('unreleased_ready')}
            className="w-full py-1.5 px-2.5 rounded-md border border-teal-700/70 bg-teal-950/50 hover:bg-teal-900/60 text-xs text-teal-200 flex items-center justify-center gap-1.5 transition"
          >
            <Download className="w-3.5 h-3.5 text-teal-300" />
            Export Unreleased Ready ({unreleasedReadyIds.length})
          </button>
        )}
        <button
          type="button"
          disabled={readyCount === 0}
          onClick={() => onBulkExport('ready')}
          className="w-full py-1.5 px-2.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none text-xs text-slate-200 flex items-center justify-center gap-1.5 transition"
        >
          <Download className="w-3.5 h-3.5 text-emerald-400" />
          Export Ready ZIP ({readyCount})
        </button>
        {unreleasedReadyIds.length > 0 && (
          <button
            type="button"
            onClick={() => onMarkAllReadyReleased(unreleasedReadyIds)}
            className="w-full py-1 px-2 rounded text-[11px] text-teal-300/90 hover:text-teal-200 hover:bg-teal-950/40 inline-flex items-center justify-center gap-1 transition"
          >
            <Rocket className="w-3 h-3" />
            Mark {unreleasedReadyIds.length} Ready as Released
          </button>
        )}
        {syncedCount > readyCount && (
          <button
            type="button"
            onClick={() => onBulkExport('all_synced')}
            className="w-full py-1 px-2 rounded text-[11px] text-slate-400 hover:text-amber-300 transition"
          >
            Export all synced ({syncedCount}) as ZIP
          </button>
        )}
      </div>
    </aside>
  );
}
