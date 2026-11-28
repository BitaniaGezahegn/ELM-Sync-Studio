import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { AppConfig, HymnItem, QueueState } from '../shared/types.js';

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
  thinkingLevel: 'medium',
  maxWordsPerLine: 6,
  pauseSplitThresholdMs: 900,
  rateLimitDelayMs: 4000,
  includeMusicSymbolsDefault: false,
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
  if (!fsSync.existsSync(CONFIG_PATH)) {
    await writeJsonAtomic(CONFIG_PATH, DEFAULT_CONFIG);
    return structuredClone(DEFAULT_CONFIG);
  }
  const raw = (await fs.readFile(CONFIG_PATH, 'utf8')).replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw) as Partial<AppConfig>;
  return {
    ...DEFAULT_CONFIG,
    ...parsed,
    markerRules: {
      ...DEFAULT_CONFIG.markerRules,
      ...(parsed.markerRules ?? {}),
    },
  };
}

export async function saveConfig(config: AppConfig): Promise<AppConfig> {
  await ensureWorkspaceDirs();
  await writeJsonAtomic(CONFIG_PATH, config);
  return config;
}

export async function loadQueue(): Promise<QueueState> {
  await ensureWorkspaceDirs();
  if (!fsSync.existsSync(QUEUE_PATH)) {
    const empty: QueueState = { hymns: [] };
    await writeJsonAtomic(QUEUE_PATH, empty);
    return empty;
  }
  const raw = (await fs.readFile(QUEUE_PATH, 'utf8')).replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw) as Partial<QueueState>;
  const hymns: HymnItem[] = Array.isArray(parsed.hymns) ? parsed.hymns : [];
  // Recover any interrupted in-flight jobs back to queued on startup
  let recovered = false;
  for (const h of hymns) {
    if (h.status === 'transcribing' || h.status === 'aligning') {
      h.status = 'queued';
      recovered = true;
    }
  }
  if (recovered) {
    await writeJsonAtomic(QUEUE_PATH, { hymns });
  }
  return { hymns };
}

let queueWriteChain: Promise<void> = Promise.resolve();

export function saveQueue(state: QueueState): Promise<void> {
  queueWriteChain = queueWriteChain.then(() => writeJsonAtomic(QUEUE_PATH, state));
  return queueWriteChain;
}
