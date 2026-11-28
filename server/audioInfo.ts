import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseFile } from 'music-metadata';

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
