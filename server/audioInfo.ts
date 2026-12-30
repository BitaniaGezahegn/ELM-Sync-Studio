import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseFile } from 'music-metadata';

const execFileAsync = promisify(execFile);

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
};

export function inferAudioMimeType(fileName: string, fallback?: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return MIME_BY_EXT[ext] ?? fallback ?? 'audio/mpeg';
}

export async function detectAudioMimeType(
  filePath: string,
  fallback?: string
): Promise<string> {
  try {
    const metadata = await parseFile(filePath, { duration: false });
    const container = (metadata.format.container ?? '').toUpperCase();
    const codec = (metadata.format.codec ?? '').toUpperCase();
    if (container.includes('M4A') || container.includes('MP4') || codec.includes('AAC')) {
      return 'audio/mp4';
    }
    if (container.includes('FLAC') || codec.includes('FLAC')) {
      return 'audio/flac';
    }
    if (container.includes('OGG')) {
      return codec.includes('OPUS') ? 'audio/opus' : 'audio/ogg';
    }
    if (container.includes('WAVE') || container.includes('WAV')) {
      return 'audio/wav';
    }
    if (container.includes('WEBM')) {
      return 'audio/webm';
    }
    if (container.includes('MPEG') || codec.includes('MP3')) {
      return 'audio/mpeg';
    }
  } catch {
    // Fall through to extension-based inference
  }
  return inferAudioMimeType(filePath, fallback);
}

export interface NormalizedAudioResult {
  filePath: string;
  mimeType: string;
  normalized: boolean;
  cleanup: () => Promise<void>;
}

/**
 * When ffmpeg is installed on PATH (e.g. inside the Docker production image),
 * decodes and normalizes compressed MP3/M4A audio into 16kHz mono FLAC so
 * Gemini Transcribe reads exact sample-aligned frames with zero VBR/container
 * clock drift over 3-7 minute tracks. Falls back cleanly to the original file
 * when ffmpeg is unavailable.
 */
export async function normalizeAudioForAsr(
  filePath: string,
  fallbackMimeType?: string
): Promise<NormalizedAudioResult> {
  const detectedMime = await detectAudioMimeType(filePath, fallbackMimeType);
  const tmpOut = path.join(
    os.tmpdir(),
    `elm-asr-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.flac`
  );

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        filePath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'flac',
        tmpOut,
      ],
      { timeout: 45_000, windowsHide: true }
    );
    const stat = await fsPromises.stat(tmpOut);
    if (stat.size > 0) {
      return {
        filePath: tmpOut,
        mimeType: 'audio/flac',
        normalized: true,
        cleanup: async () => {
          await fsPromises.rm(tmpOut, { force: true }).catch(() => {});
        },
      };
    }
  } catch {
    await fsPromises.rm(tmpOut, { force: true }).catch(() => {});
  }

  return {
    filePath,
    mimeType: detectedMime,
    normalized: false,
    cleanup: async () => {},
  };
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function readAudioDurationMs(filePath: string): Promise<number> {
  try {
    const metadata = await parseFile(filePath, { duration: true });
    const seconds = metadata.format.duration ?? 0;
    return Math.max(0, Math.round(seconds * 1000));
  } catch {
    return 0;
  }
}

export function parseTitleArtistFromFileName(fileName: string): {
  title: string;
  artist: string;
} {
  const base = path.basename(fileName, path.extname(fileName)).trim();
  const sepIndex = base.indexOf(' - ');
  if (sepIndex !== -1) {
    const title = base.slice(0, sepIndex).trim();
    const artist = base.slice(sepIndex + 3).trim();
    return { title: title || base, artist };
  }
  return { title: base, artist: '' };
}
