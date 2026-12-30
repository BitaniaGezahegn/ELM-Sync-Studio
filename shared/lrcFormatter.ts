import type { SyncedLine } from './types.js';

export function formatTimestampMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalCentis = Math.round(clamped / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const xx = String(centis).padStart(2, '0');
  return `[${mm}:${ss}.${xx}]`;
}

export function parseTimestampToMs(tag: string): number | null {
  const match = /^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/.exec(tag.trim());
  if (!match) return null;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const frac = match[3] ?? '0';
  const ms =
    frac.length === 1
      ? Number(frac) * 100
      : frac.length === 2
        ? Number(frac) * 10
        : Number(frac.slice(0, 3));
  return (minutes * 60 + seconds) * 1000 + ms;
}

export function formatHeaderLine(
  title: string,
  artist: string,
  includeMusicSymbols: boolean
): string {
  const cleanTitle = title.trim() || 'Untitled Mezmur';
  const cleanArtist = artist.trim();
  const inner = cleanArtist ? `${cleanTitle} - ${cleanArtist}` : cleanTitle;
  return includeMusicSymbols ? `[00:00.00]♪ ${inner} ♪` : `[00:00.00]${inner}`;
}

export function buildExportFileName(title: string, artist: string): string {
  const cleanTitle = (title.trim() || 'Untitled Mezmur').replace(/[\\/:*?"<>|]/g, '_');
  const cleanArtist = artist.trim().replace(/[\\/:*?"<>|]/g, '_');
  return cleanArtist ? `${cleanTitle} - ${cleanArtist}.lrc` : `${cleanTitle}.lrc`;
}

export function computeEffectiveTimestampMs(
  startMs: number,
  options: {
    globalOffsetMs?: number;
    driftMs?: number;
    durationMs?: number;
  } = {}
): number {
  const driftMs = options.driftMs ?? 0;
  const durationMs = options.durationMs ?? 0;
  const linearShift =
    driftMs !== 0 && durationMs > 0 ? (startMs / durationMs) * driftMs : 0;
  return Math.max(
    0,
    Math.round(startMs + linearShift + (options.globalOffsetMs ?? 0))
  );
}

export function invertEffectiveTimestampMs(
  effectiveMs: number,
  options: {
    globalOffsetMs?: number;
    driftMs?: number;
    durationMs?: number;
  } = {}
): number {
  const driftMs = options.driftMs ?? 0;
  const durationMs = options.durationMs ?? 0;
  const scale = driftMs !== 0 && durationMs > 0 ? 1 + driftMs / durationMs : 1;
  const base = (effectiveMs - (options.globalOffsetMs ?? 0)) / Math.max(0.5, scale);
  return Math.max(0, Math.round(base));
}

export function solveEndDriftMs(params: {
  lineStartMs: number;
  actualAudioMs: number;
  globalOffsetMs?: number;
  durationMs: number;
}): number | null {
  const { lineStartMs, actualAudioMs, durationMs } = params;
  if (lineStartMs < 5000 || durationMs <= 0) {
    return null;
  }
  const targetWithoutOffset = actualAudioMs - (params.globalOffsetMs ?? 0);
  const drift = Math.round(((targetWithoutOffset - lineStartMs) * durationMs) / lineStartMs);
  return Math.max(-30000, Math.min(30000, drift));
}

export function formatElmLrc(params: {
  title: string;
  artist: string;
  includeMusicSymbols: boolean;
  lines: SyncedLine[];
  globalOffsetMs?: number;
  driftMs?: number;
  durationMs?: number;
}): string {
  const header = formatHeaderLine(
    params.title,
    params.artist,
    params.includeMusicSymbols
  );

  const bodyLines = params.lines.map((line) => {
    const adjustedMs = computeEffectiveTimestampMs(line.startMs, {
      globalOffsetMs: params.globalOffsetMs,
      driftMs: params.driftMs,
      durationMs: params.durationMs,
    });
    return `${formatTimestampMs(adjustedMs)}${line.text}`;
  });

  return [header, ...bodyLines].join('\n') + '\n';
}

export interface ParsedLrcDocument {
  headerLine: string | null;
  lines: Array<{ startMs: number; text: string; isWatermark: boolean }>;
}

export function parseLrc(content: string): ParsedLrcDocument {
  const rawLines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let headerLine: string | null = null;
  const lines: Array<{ startMs: number; text: string; isWatermark: boolean }> = [];

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i].trim();
    if (!raw) continue;
    const match = /^(\[\d{1,3}:\d{2}(?:\.\d{1,3})?\])(.*)$/.exec(raw);
    if (!match) continue;
    const startMs = parseTimestampToMs(match[1]) ?? 0;
    const text = match[2];
    if (i === 0 && startMs === 0 && (text.includes('♪') || text.includes(' - '))) {
      headerLine = raw;
      continue;
    }
    const isWatermark = /^@[A-Za-z0-9_]+$/.test(text.trim());
    lines.push({ startMs, text, isWatermark });
  }

  return { headerLine, lines };
}
