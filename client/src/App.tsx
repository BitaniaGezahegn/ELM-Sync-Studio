import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AppConfig,
  HymnItem,
  QueueRuntimeStatus,
  SyncedLine,
} from '../../shared/types.js';
import {
  bulkExportZip,
  bulkSetReleased,
  deleteHymn,
  fetchConfig,
  fetchHymns,
  patchHymn,
  realignHymn,
  saveAppConfig,
  subscribeQueueEvents,
  uploadHymn,
} from './api.js';
import { AddHymnModal } from './components/AddHymnModal.js';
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
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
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

    return subscribeQueueEvents((evt) => {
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

  const handleRealign = async (id: string, mode: 'asr' | 'audio_direct') => {
    await realignHymn(id, mode);
    setToast(
      mode === 'audio_direct'
        ? 'Queued Audio-Assisted Re-align…'
        : 'Queued Alignment Only…'
    );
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

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-950 text-slate-100">
      <SidebarQueue
        hymns={hymns}
        selectedId={selectedId}
        runtime={runtime}
        onSelect={setSelectedId}
        onOpenAdd={() => setAddOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onDelete={(id) => void handleDelete(id)}
        onToggleReleased={(id, released) => void handlePatch(id, { released })}
        onMarkAllReadyReleased={(ids) => void handleMarkAllReadyReleased(ids)}
        onBulkExport={(scope) => void handleBulkExport(scope)}
      />

      {selectedHymn ? (
        <SyncStudio
          hymn={selectedHymn}
          config={config}
          maxWordsPerLine={config?.maxWordsPerLine ?? 6}
          onPatch={handlePatch}
          onSaveConfig={handleSaveConfig}
          onRealign={handleRealign}
          onNotify={setToast}
        />
      ) : (
        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <img
            src="/brand/elm-icon.svg"
            alt="ELM Logo"
            className="w-16 h-16 rounded-2xl mb-4 object-contain shadow-lg"
          />
          <h2 className="text-xl font-semibold text-slate-100">
            ELM Mezmur Sync Studio
          </h2>
          <p className="text-sm text-slate-400 max-w-md mt-2">
            Drop an Ethiopian Orthodox mezmur audio file and paste its Telegram Amharic/Ge&apos;ez lyrics to generate accurate, pacing-aware ELM <code>.lrc</code> files on the free Gemini tier.
          </p>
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
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveConfig}
      />

      {toast && (
        <div className="fixed bottom-12 right-5 z-50 px-4 py-2 rounded-lg bg-slate-800 border border-amber-500/50 text-xs text-amber-200 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
