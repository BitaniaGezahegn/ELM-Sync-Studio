import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { AppConfig, HymnItem, QueueState } from '../shared/types.js';
import {
  isR2Enabled,
  r2DeleteObject,
  r2DownloadToFile,
  r2GetText,
  r2PutFile,
  r2PutText,
} from './storage/r2.js';

export const WORKSPACE_DIR = path.resolve(process.cwd(), 'workspace');
export const AUDIO_DIR = path.join(WORKSPACE_DIR, 'audio');
export const CACHE_DIR = path.join(WORKSPACE_DIR, 'cache');
export const EXPORTS_DIR = path.join(WORKSPACE_DIR, 'exports');
export const CONFIG_PATH = path.join(WORKSPACE_DIR, 'config.json');
export const QUEUE_PATH = path.join(WORKSPACE_DIR, 'queue.json');

export const DEFAULT_CONFIG: AppConfig = {
  markerRules: {
    chorusDefinitionMarkers: ['❴አዝ❵', '[አዝ]', '(አዝ)', 'አዝማች'],
    chorusRepeatPatterns: ['^አዝ[=\\-_\\s]*$'],
    stripPatterns: ['^@[A-Za-z0-9_]+$', '^[=\\-_]{3,}$'],
    stripInvisibleChars: true,
    collapseMultiSpaces: true,
    stripEthiopicPunctuation: false,
  },
  alignerModel: 'gemini-3.8-flash',
  ocrModel: 'gemini-4-hydrogen',
  thinkingLevel: 'medium',
  maxWordsPerLine: 6,
  pauseSplitThresholdMs: 900,
  rateLimitDelayMs: 4000,
  includeMusicSymbolsDefault: true,
  interludeTag: '',
  interludeGapThresholdMs: 7000,
};

export async function ensureWorkspaceDirs(): Promise<void> {
  await Promise.all([
    fs.mkdir(WORKSPACE_DIR, { recursive: true }),
    fs.mkdir(AUDIO_DIR, { recursive: true }),
    fs.mkdir(CACHE_DIR, { recursive: true }),
    fs.mkdir(EXPORTS_DIR, { recursive: true }),
  ]);
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function loadConfig(): Promise<AppConfig> {
  await ensureWorkspaceDirs();
  let raw: string | null = null;
  let loadedFromR2 = false;

  if (isR2Enabled()) {
    raw = await r2GetText('config.json');
    if (raw !== null) {
      loadedFromR2 = true;
      await writeJsonAtomic(CONFIG_PATH, JSON.parse(raw.replace(/^\uFEFF/, '')));
    }
  }

  if (raw === null) {
    if (!fsSync.existsSync(CONFIG_PATH)) {
      await writeJsonAtomic(CONFIG_PATH, DEFAULT_CONFIG);
      if (isR2Enabled()) {
        await r2PutText('config.json', JSON.stringify(DEFAULT_CONFIG, null, 2));
      }
      return structuredClone(DEFAULT_CONFIG);
    }
    raw = await fs.readFile(CONFIG_PATH, 'utf8');
  }

  const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as Partial<AppConfig>;
  const merged: AppConfig = {
    ...DEFAULT_CONFIG,
    ...parsed,
    markerRules: {
      ...DEFAULT_CONFIG.markerRules,
      ...(parsed.markerRules ?? {}),
    },
  };

  if (isR2Enabled() && !loadedFromR2) {
    await r2PutText('config.json', JSON.stringify(merged, null, 2));
  }

  return merged;
}

export async function saveConfig(config: AppConfig): Promise<AppConfig> {
  await ensureWorkspaceDirs();
  await writeJsonAtomic(CONFIG_PATH, config);
  if (isR2Enabled()) {
    await r2PutText('config.json', JSON.stringify(config, null, 2));
  }
  return config;
}

export async function loadQueue(): Promise<QueueState> {
  await ensureWorkspaceDirs();
  let raw: string | null = null;
  let loadedFromR2 = false;

  if (isR2Enabled()) {
    raw = await r2GetText('queue.json');
    if (raw !== null) {
      loadedFromR2 = true;
    }
  }

  if (raw === null) {
    if (!fsSync.existsSync(QUEUE_PATH)) {
      const empty: QueueState = { hymns: [] };
      await writeJsonAtomic(QUEUE_PATH, empty);
      if (isR2Enabled()) {
        await r2PutText('queue.json', JSON.stringify(empty, null, 2));
      }
      return empty;
    }
    raw = await fs.readFile(QUEUE_PATH, 'utf8');
  }

  const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as Partial<QueueState>;
  const hymns: HymnItem[] = Array.isArray(parsed.hymns) ? parsed.hymns : [];
  // Recover any interrupted in-flight jobs back to queued on startup
  let recovered = false;
  for (const h of hymns) {
    if (h.status === 'transcribing' || h.status === 'aligning') {
      h.status = 'queued';
      recovered = true;
    }
  }
  if (recovered || loadedFromR2 || (isR2Enabled() && !loadedFromR2)) {
    await writeJsonAtomic(QUEUE_PATH, { hymns });
    if (isR2Enabled() && (recovered || !loadedFromR2)) {
      await r2PutText('queue.json', JSON.stringify({ hymns }, null, 2));
    }
  }
  return { hymns };
}

let queueWriteChain: Promise<void> = Promise.resolve();
let latestRemoteQueueJson: string | null = null;
let remoteQueueSyncInFlight: Promise<void> | null = null;

function flushRemoteQueueSync(): Promise<void> {
  if (!isR2Enabled()) return Promise.resolve();
  if (remoteQueueSyncInFlight) return remoteQueueSyncInFlight;
  remoteQueueSyncInFlight = (async () => {
    while (latestRemoteQueueJson !== null) {
      const payload = latestRemoteQueueJson;
      latestRemoteQueueJson = null;
      await r2PutText('queue.json', payload);
    }
  })().finally(() => {
    remoteQueueSyncInFlight = null;
  });
  return remoteQueueSyncInFlight;
}

export function saveQueue(
  state: QueueState,
  options: { awaitRemote?: boolean } = {}
): Promise<void> {
  const awaitRemote = options.awaitRemote ?? true;
  queueWriteChain = queueWriteChain.then(async () => {
    await writeJsonAtomic(QUEUE_PATH, state);
    if (isR2Enabled()) {
      latestRemoteQueueJson = JSON.stringify(state, null, 2);
      const syncPromise = flushRemoteQueueSync();
      if (awaitRemote) {
        await syncPromise;
      } else {
        void syncPromise.catch(() => {
          // Best-effort background R2 sync for intermediate states
        });
      }
    }
  });
  return queueWriteChain;
}

export async function persistAudioFile(
  storedFile: string,
  mimeType?: string
): Promise<void> {
  if (!isR2Enabled()) return;
  const localPath = path.join(AUDIO_DIR, storedFile);
  await r2PutFile(`audio/${storedFile}`, localPath, mimeType || 'audio/mpeg');
}

export async function ensureAudioFileLocal(storedFile: string): Promise<string | null> {
  await ensureWorkspaceDirs();
  const localPath = path.join(AUDIO_DIR, storedFile);
  if (fsSync.existsSync(localPath)) {
    return localPath;
  }
  if (!isR2Enabled()) {
    return null;
  }
  const downloaded = await r2DownloadToFile(`audio/${storedFile}`, localPath);
  return downloaded && fsSync.existsSync(localPath) ? localPath : null;
}

export async function deleteAudioFile(storedFile: string): Promise<void> {
  const localPath = path.join(AUDIO_DIR, storedFile);
  await fs.rm(localPath, { force: true }).catch(() => {});
  if (isR2Enabled()) {
    await r2DeleteObject(`audio/${storedFile}`).catch(() => {});
  }
}

export async function saveExportFile(fileName: string, content: string): Promise<void> {
  await ensureWorkspaceDirs();
  await fs.writeFile(path.join(EXPORTS_DIR, fileName), content, 'utf8');
  if (isR2Enabled()) {
    await r2PutText(`exports/${fileName}`, content, 'text/plain; charset=utf-8').catch(
      () => {
        // Best-effort remote export backup
      }
    );
  }
}
