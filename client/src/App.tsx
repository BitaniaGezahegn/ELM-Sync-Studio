import { Menu, Plus, RefreshCw, Settings } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatAlignerModelLabel } from '../../shared/aiModels.js';
import type {
  AlignerModel,
  AppConfig,
  AppVersionInfo,
  HymnItem,
  QueueRuntimeStatus,
  SyncedLine,
} from '../../shared/types.js';
import {
  bulkExportZip,
  bulkSetReleased,
  cancelHymn,
  clearHistoryApi,
  deleteHistorySnapshotApi,
  deleteHymn,
  fetchAppVersion,
  fetchConfig,
  fetchHymns,
  patchHymn,
  realignHymn,
  restoreHistorySnapshotApi,
  retryAllErrorHymns,
  saveAppConfig,
  subscribeQueueEvents,
  uploadHymn,
} from './api.js';
import { AddHymnModal } from './components/AddHymnModal.js';
import { AiModelSelect } from './components/AiModelSelect.js';
import { SettingsDrawer } from './components/SettingsDrawer.js';
import { SidebarQueue } from './components/SidebarQueue.js';
import { SyncStudio } from './components/SyncStudio.js';

export default function App() {
  const [hymns, setHymns] = useState<HymnItem[]>([]);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<QueueRuntimeStatus>({
    activeHymnId: null,
    stage: 'idle',
    message: 'Idle',
    waitSecondsRemaining: 0,
  });
  const [versionInfo, setVersionInfo] = useState<AppVersionInfo>({
    version: __APP_VERSION__,
  });
  const [updateAvailable, setUpdateAvailable] = useState<AppVersionInfo | null>(null);
  const initialCommitRef = useRef<string | undefined>(undefined);
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileQueueOpen, setMobileQueueOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const checkVersion = () => {
      void fetchAppVersion()
        .then((latest) => {
          if (!initialCommitRef.current && latest.commit) {
            initialCommitRef.current = latest.commit;
          }
          const versionChanged = latest.version !== __APP_VERSION__;
          const commitChanged = Boolean(
            initialCommitRef.current &&
              latest.commit &&
              latest.commit !== initialCommitRef.current
          );
          if (versionChanged || commitChanged) {
            setUpdateAvailable(latest);
          } else {
            setVersionInfo(latest);
          }
        })
        .catch(() => {
          // Ignore transient health check failures
        });
    };

    void Promise.all([fetchHymns(), fetchConfig()])
      .then(([hymnsRes, cfg]) => {
        setHymns(hymnsRes.hymns);
        setRuntime(hymnsRes.runtime);
        setConfig(cfg);
        if (hymnsRes.hymns.length > 0) {
          setSelectedId((prev) => prev ?? hymnsRes.hymns[0].id);
        }
      })
      .catch((err) => {
        setToast(err instanceof Error ? err.message : 'Failed to load workspace');
      });

    checkVersion();

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        checkVersion();
      }
    };
    window.addEventListener('focus', checkVersion);
    document.addEventListener('visibilitychange', onVisible);

    const unsubscribe = subscribeQueueEvents((evt) => {
      if (evt.type === 'queue_snapshot') {
        setHymns(evt.hymns);
        setRuntime(evt.runtime);
        setSelectedId((prev) => prev ?? evt.hymns[0]?.id ?? null);
      } else if (evt.type === 'hymn_updated') {
        setHymns((prev) => {
          const exists = prev.some((h) => h.id === evt.hymn.id);
          return exists
            ? prev.map((h) => (h.id === evt.hymn.id ? evt.hymn : h))
            : [evt.hymn, ...prev];
        });
      } else if (evt.type === 'hymn_deleted') {
        setHymns((prev) => prev.filter((h) => h.id !== evt.id));
      } else if (evt.type === 'runtime_status') {
        setRuntime(evt.runtime);
      } else if (evt.type === 'config_updated') {
        setConfig(evt.config);
      }
    });

    return () => {
      window.removeEventListener('focus', checkVersion);
      document.removeEventListener('visibilitychange', onVisible);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Keep stateless hosts (like Render Free) awake while a hymn job is actively running
  useEffect(() => {
    if (runtime.stage === 'idle') return;
    const id = setInterval(() => {
      void fetch('/api/health').catch(() => {});
    }, 4 * 60 * 1000);
    return () => clearInterval(id);
  }, [runtime.stage]);

  const selectedHymn = hymns.find((h) => h.id === selectedId) ?? null;

  const handleAddSubmit = async (payload: {
    audioFile: File;
    title: string;
    artist: string;
    rawLyrics: string;
    aiNote?: string;
    includeMusicSymbols: boolean;
    released: boolean;
  }) => {
    const created = await uploadHymn(payload);
    setSelectedId(created.id);
    setToast(`Queued "${created.title}"`);
  };

  const handlePatch = async (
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
      status: HymnItem['status'];
    }>
  ) => {
    const updated = await patchHymn(id, patch);
    setHymns((prev) => prev.map((h) => (h.id === id ? updated : h)));
  };

  const handleSaveConfig = async (nextCfg: AppConfig) => {
    const saved = await saveAppConfig(nextCfg);
    setConfig(saved);
    setToast('Settings saved');
  };

  const handleMarkAllReadyReleased = async (ids: string[]) => {
    const updated = await bulkSetReleased(ids, true);
    const byId = new Map(updated.map((h) => [h.id, h]));
    setHymns((prev) => prev.map((h) => byId.get(h.id) ?? h));
    setToast(`Marked ${updated.length} mezmur(s) as Released`);
  };

  const handleRetryErrors = async () => {
    const retried = await retryAllErrorHymns();
    if (retried.length > 0) {
      const byId = new Map(retried.map((h) => [h.id, h]));
      setHymns((prev) => prev.map((h) => byId.get(h.id) ?? h));
      setToast(`Re-queued ${retried.length} errored hymn(s)`);
    }
  };

  const handleRealign = async (
    id: string,
    mode: 'asr' | 'audio_direct',
    aiNote?: string,
    useHistoryContext?: boolean
  ) => {
    const updated = await realignHymn(id, mode, aiNote, useHistoryContext);
    setHymns((prev) => prev.map((h) => (h.id === id ? updated : h)));
    setToast(
      mode === 'audio_direct'
        ? 'Queued Audio-Assisted Re-align…'
        : 'Queued Alignment Only…'
    );
  };

  const handleRestoreHistory = async (id: string, snapshotId: string) => {
    try {
      const updated = await restoreHistorySnapshotApi(id, snapshotId);
      setHymns((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setToast('Restored previous alignment snapshot (current run backed up)');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to restore snapshot');
    }
  };

  const handleDeleteHistory = async (id: string, snapshotId: string) => {
    try {
      const updated = await deleteHistorySnapshotApi(id, snapshotId);
      setHymns((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setToast('Deleted snapshot from history');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to delete snapshot');
    }
  };

  const handleClearHistory = async (id: string) => {
    try {
      const updated = await clearHistoryApi(id);
      setHymns((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setToast('Cleared alignment history');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to clear history');
    }
  };

  const handleCancel = async (id: string) => {
    try {
      const updated = await cancelHymn(id);
      setHymns((prev) => prev.map((h) => (h.id === id ? updated : h)));
      setToast(`Cancelled "${updated.title}"`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to cancel process');
    }
  };

  const handleDelete = async (id: string) => {
    await deleteHymn(id);
    setHymns((prev) => {
      const next = prev.filter((h) => h.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleBulkExport = async (
    scope: 'ready' | 'all_synced' | 'unreleased_ready'
  ) => {
    try {
      const blob = await bulkExportZip(scope);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'elm-mezmurs-lrc.zip';
      a.click();
      URL.revokeObjectURL(url);
      setToast('Exported ZIP and saved .lrc files to ./workspace/exports/');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Bulk export failed');
    }
  };

  const activeQueueCount = hymns.filter(
    (h) => h.status === 'queued' || h.status === 'transcribing' || h.status === 'aligning'
  ).length;

  return (
    <div className="h-[100dvh] w-full overflow-hidden flex flex-col lg:flex-row bg-slate-950 text-slate-100">
      {/* Mobile / Tablet Top Navigation Bar */}
      <div className="lg:hidden shrink-0 px-3 py-2.5 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileQueueOpen(true)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5 shrink-0"
          >
            <Menu className="w-4 h-4 text-amber-400" />
            <span>Queue ({hymns.length})</span>
            {activeQueueCount > 0 && (
              <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
            )}
          </button>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100 truncate">
              {selectedHymn ? selectedHymn.title : 'ELM Sync Studio'}
            </div>
            {runtime.stage !== 'idle' ? (
              <div className="text-[10px] text-sky-300 truncate">{runtime.message}</div>
            ) : (
              <div className="text-[10px] text-slate-500 font-mono truncate">
                v{versionInfo.version}
                {versionInfo.commit ? ` · ${versionInfo.commit}` : ''}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Settings & Marker Rules"
            className="p-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:text-amber-300"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Desktop Sidebar */}
      <div className="hidden lg:flex h-full shrink-0">
        <SidebarQueue
          hymns={hymns}
          selectedId={selectedId}
          runtime={runtime}
          versionInfo={versionInfo}
          onSelect={setSelectedId}
          onOpenAdd={() => setAddOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onCancel={(id) => void handleCancel(id)}
          onDelete={(id) => void handleDelete(id)}
          onRetryErrors={() => void handleRetryErrors()}
          onToggleReleased={(id, released) => void handlePatch(id, { released })}
          onMarkAllReadyReleased={(ids) => void handleMarkAllReadyReleased(ids)}
          onBulkExport={(scope) => void handleBulkExport(scope)}
        />
      </div>

      {/* Mobile Queue Drawer */}
      {mobileQueueOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileQueueOpen(false)}
          />
          <div className="relative z-10 h-full w-[85vw] max-w-xs shadow-2xl">
            <SidebarQueue
              hymns={hymns}
              selectedId={selectedId}
              runtime={runtime}
              versionInfo={versionInfo}
              onSelect={(id) => {
                setSelectedId(id);
                setMobileQueueOpen(false);
              }}
              onOpenAdd={() => {
                setMobileQueueOpen(false);
                setAddOpen(true);
              }}
              onOpenSettings={() => {
                setMobileQueueOpen(false);
                setSettingsOpen(true);
              }}
              onCloseMobile={() => setMobileQueueOpen(false)}
              onCancel={(id) => void handleCancel(id)}
              onDelete={(id) => void handleDelete(id)}
              onRetryErrors={() => void handleRetryErrors()}
              onToggleReleased={(id, released) => void handlePatch(id, { released })}
              onMarkAllReadyReleased={(ids) => void handleMarkAllReadyReleased(ids)}
              onBulkExport={(scope) => void handleBulkExport(scope)}
            />
          </div>
        </div>
      )}

      {selectedHymn ? (
        <SyncStudio
          hymn={selectedHymn}
          runtime={runtime}
          config={config}
          hasOpenRouterKey={versionInfo.hasOpenRouterKey ?? true}
          maxWordsPerLine={config?.maxWordsPerLine ?? 6}
          onPatch={handlePatch}
          onSaveConfig={handleSaveConfig}
          onRealign={handleRealign}
          onRestoreHistory={handleRestoreHistory}
          onDeleteHistory={handleDeleteHistory}
          onClearHistory={handleClearHistory}
          onCancel={handleCancel}
          onNotify={setToast}
        />
      ) : (
        <main className="flex-1 flex flex-col items-center justify-center p-6 sm:p-8 text-center">
          <img
            src="/brand/elm-icon.svg"
            alt="ELM Logo"
            className="w-16 h-16 rounded-2xl mb-4 object-contain shadow-lg"
          />
          <h2 className="text-xl font-semibold text-slate-100">
            ELM Mezmur Sync Studio
          </h2>
          <p className="text-sm text-slate-400 max-w-md mt-2">
            Drop an Ethiopian Orthodox mezmur audio file and paste its Telegram Amharic/Ge&apos;ez lyrics to generate accurate, pacing-aware ELM <code>.lrc</code> files on the free Gemini &amp; OpenRouter tiers.
          </p>
          {config && (
            <div className="mt-4 flex flex-col items-center gap-1.5">
              <span className="text-[11px] text-slate-400">Active Alignment AI</span>
              <AiModelSelect
                value={config.alignerModel}
                hasOpenRouterKey={versionInfo.hasOpenRouterKey ?? true}
                onChange={(nextModel: AlignerModel) => {
                  void handleSaveConfig({ ...config, alignerModel: nextModel }).then(() => {
                    setToast(`AI model set to ${formatAlignerModelLabel(nextModel)}`);
                  });
                }}
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="mt-5 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Add First Mezmur
          </button>
        </main>
      )}

      {config && (
        <AddHymnModal
          open={addOpen}
          defaultIncludeMusicSymbols={config.includeMusicSymbolsDefault}
          markerRules={config.markerRules}
          config={config}
          onSaveConfig={handleSaveConfig}
          onClose={() => setAddOpen(false)}
          onSubmit={handleAddSubmit}
        />
      )}

      <SettingsDrawer
        open={settingsOpen}
        config={config}
        versionInfo={versionInfo}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveConfig}
      />

      {updateAvailable && (
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="fixed bottom-12 left-4 z-50 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs shadow-lg inline-flex items-center gap-1.5 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          New version v{updateAvailable.version}
          {updateAvailable.commit ? ` · ${updateAvailable.commit}` : ''} — Refresh
        </button>
      )}

      {toast && (
        <div className="fixed bottom-12 right-5 z-50 px-4 py-2 rounded-lg bg-slate-800 border border-amber-500/50 text-xs text-amber-200 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
