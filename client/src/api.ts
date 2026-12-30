import type {
  AppConfig,
  AppVersionInfo,
  HymnItem,
  MarkerRules,
  ParsedLyrics,
  QueueRuntimeStatus,
  SseEventPayload,
  SyncedLine,
} from '../../shared/types.js';

export interface HymnsListResponse {
  hymns: HymnItem[];
  runtime: QueueRuntimeStatus;
}

export async function fetchAppVersion(): Promise<AppVersionInfo> {
  const res = await fetch('/api/health', { cache: 'no-store' });
  if (!res.ok) throw new Error('Failed to load app version');
  const data = (await res.json()) as {
    version?: string;
    commit?: string;
    hasOpenRouterKey?: boolean;
  };
  return {
    version: data.version || __APP_VERSION__,
    commit: data.commit,
    hasOpenRouterKey: data.hasOpenRouterKey,
  };
}

export async function fetchHymns(): Promise<HymnsListResponse> {
  const res = await fetch('/api/hymns');
  if (!res.ok) throw new Error('Failed to load hymns');
  return res.json();
}

export async function fetchConfig(): Promise<AppConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error('Failed to load config');
  return res.json();
}

export async function saveAppConfig(config: AppConfig): Promise<AppConfig> {
  const res = await fetch('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error ? JSON.stringify(err.error) : 'Failed to save settings');
  }
  return res.json();
}

export async function testParseLyrics(
  rawLyrics: string,
  markerRules?: MarkerRules
): Promise<ParsedLyrics> {
  const res = await fetch('/api/config/test-parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawLyrics, markerRules }),
  });
  if (!res.ok) throw new Error('Failed to parse lyrics');
  return res.json();
}

export async function uploadHymn(params: {
  audioFile: File;
  title: string;
  artist: string;
  rawLyrics: string;
  aiNote?: string;
  includeMusicSymbols: boolean;
  released?: boolean;
}): Promise<HymnItem> {
  const form = new FormData();
  form.append('audio', params.audioFile);
  form.append('title', params.title);
  form.append('artist', params.artist);
  form.append('rawLyrics', params.rawLyrics);
  if (params.aiNote?.trim()) {
    form.append('aiNote', params.aiNote.trim());
  }
  form.append('includeMusicSymbols', String(params.includeMusicSymbols));
  if (params.released !== undefined) {
    form.append('released', String(params.released));
  }

  const res = await fetch('/api/hymns', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Upload failed');
  }
  return res.json();
}

export async function patchHymn(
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
): Promise<HymnItem> {
  const res = await fetch(`/api/hymns/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Failed to update hymn');
  return res.json();
}

export async function extractLyricsFromImagesApi(
  images: File[],
  signal?: AbortSignal
): Promise<{
  title?: string;
  artist?: string;
  lyrics: string;
  modelUsed?: string;
}> {
  const form = new FormData();
  for (const img of images) {
    form.append('images', img);
  }
  const res = await fetch('/api/hymns/ocr-lyrics', {
    method: 'POST',
    body: form,
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Image lyric extraction failed');
  }
  return res.json();
}

export async function retryAllErrorHymns(): Promise<HymnItem[]> {
  const res = await fetch('/api/hymns/retry-errors', { method: 'POST' });
  if (!res.ok) throw new Error('Failed to retry errored hymns');
  const data = (await res.json()) as { retried: HymnItem[] };
  return data.retried;
}

export async function bulkSetReleased(
  ids: string[],
  released: boolean
): Promise<HymnItem[]> {
  const res = await fetch('/api/hymns/bulk-release', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, released }),
  });
  if (!res.ok) throw new Error('Failed to update release status');
  const data = (await res.json()) as { updated: HymnItem[] };
  return data.updated;
}

export async function realignHymn(
  id: string,
  mode: 'asr' | 'audio_direct',
  aiNote?: string,
  useHistoryContext?: boolean
): Promise<HymnItem> {
  const payload: {
    mode: 'asr' | 'audio_direct';
    aiNote?: string;
    useHistoryContext?: boolean;
  } = { mode };
  if (aiNote !== undefined) {
    payload.aiNote = aiNote;
  }
  if (useHistoryContext !== undefined) {
    payload.useHistoryContext = useHistoryContext;
  }
  const res = await fetch(`/api/hymns/${id}/realign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to enqueue re-alignment');
  return res.json();
}

export async function restoreHistorySnapshotApi(
  id: string,
  snapshotId: string
): Promise<HymnItem> {
  const res = await fetch(`/api/hymns/${id}/history/${snapshotId}/restore`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to restore history snapshot');
  return res.json();
}

export async function deleteHistorySnapshotApi(
  id: string,
  snapshotId: string
): Promise<HymnItem> {
  const res = await fetch(`/api/hymns/${id}/history/${snapshotId}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete history snapshot');
  return res.json();
}

export async function clearHistoryApi(id: string): Promise<HymnItem> {
  const res = await fetch(`/api/hymns/${id}/history`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to clear history');
  return res.json();
}

export async function cancelHymn(id: string): Promise<HymnItem> {
  const res = await fetch(`/api/hymns/${id}/cancel`, {
    method: 'POST',
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || 'Failed to cancel process');
  }
  return res.json();
}

export async function deleteHymn(id: string): Promise<void> {
  const res = await fetch(`/api/hymns/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete hymn');
}

export async function bulkExportZip(
  scope: 'ready' | 'all_synced' | 'unreleased_ready'
): Promise<Blob> {
  const res = await fetch('/api/hymns/export-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Bulk export failed');
  }
  return res.blob();
}

export function subscribeQueueEvents(
  onEvent: (payload: SseEventPayload) => void
): () => void {
  const es = new EventSource('/api/events');
  es.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data) as SseEventPayload;
      onEvent(payload);
    } catch {
      // Ignore malformed SSE frames
    }
  };
  return () => es.close();
}
