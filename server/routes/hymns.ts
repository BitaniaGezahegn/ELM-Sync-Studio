import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { buildExportFileName, formatElmLrc } from '../../shared/lrcFormatter.js';
import type { HymnItem } from '../../shared/types.js';
import {
  computeFileSha256,
  inferAudioMimeType,
  parseTitleArtistFromFileName,
  readAudioDurationMs,
} from '../audioInfo.js';
import { hasCachedAsr } from '../gemini/transcribe.js';
import type { AlignmentRequestMode, QueueManager } from '../queue/worker.js';
import { AUDIO_DIR, EXPORTS_DIR, ensureWorkspaceDirs } from '../store.js';

const SyncedLineSchema = z.object({
  id: z.string(),
  startMs: z.number().min(0),
  endMs: z.number().min(0).optional(),
  text: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
  note: z.string().optional(),
  isChorus: z.boolean().optional(),
  isInterludeTag: z.boolean().optional(),
  spellingRestored: z.boolean().optional(),
});

const PatchHymnSchema = z.object({
  title: z.string().optional(),
  artist: z.string().optional(),
  includeMusicSymbols: z.boolean().optional(),
  rawLyrics: z.string().optional(),
  lines: z.array(SyncedLineSchema).optional(),
  globalOffsetMs: z.number().int().optional(),
  status: z
    .enum(['queued', 'transcribing', 'aligning', 'needs_review', 'ready', 'error'])
    .optional(),
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      void ensureWorkspaceDirs().then(
        () => cb(null, AUDIO_DIR),
        (err) => cb(err instanceof Error ? err : new Error(String(err)), AUDIO_DIR)
      );
    },
    filename: (_req, file, cb) => {
      const decodedName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const ext = path.extname(decodedName) || '.mp3';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB safety limit
  },
});

export function createHymnsRouter(queue: QueueManager): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ hymns: queue.getHymns(), runtime: queue.getRuntimeStatus() });
  });

  router.post('/', upload.single('audio'), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Audio file is required.' });
        return;
      }

      const rawLyrics = String(req.body.rawLyrics ?? '').trim();
      if (!rawLyrics) {
        await fs.rm(req.file.path, { force: true });
        res.status(400).json({ error: 'Raw lyrics text is required.' });
        return;
      }

      // Multer decodes originalname as latin1 on some platforms; restore UTF-8 Amharic names cleanly
      const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const inferred = parseTitleArtistFromFileName(originalName);
      const title = String(req.body.title ?? '').trim() || inferred.title;
      const artist =
        typeof req.body.artist === 'string' ? req.body.artist.trim() : inferred.artist;

      const config = queue.getConfig();
      const includeMusicSymbols =
        req.body.includeMusicSymbols !== undefined
          ? String(req.body.includeMusicSymbols) === 'true'
          : config.includeMusicSymbolsDefault;

      const [sha256, durationMs] = await Promise.all([
        computeFileSha256(req.file.path),
        readAudioDurationMs(req.file.path),
      ]);

      const now = new Date().toISOString();
      const hymn: HymnItem = {
        id: crypto.randomUUID(),
        title,
        artist,
        includeMusicSymbols,
        audioFileName: originalName,
        audioStoredFile: req.file.filename,
        audioMimeType: inferAudioMimeType(originalName, req.file.mimetype),
        audioSha256: sha256,
        audioDurationMs: durationMs,
        rawLyrics,
        status: 'queued',
        lines: [],
        globalOffsetMs: 0,
        asrCached: hasCachedAsr(sha256),
        createdAt: now,
        updatedAt: now,
      };

      await queue.addHymn(hymn);
      res.status(201).json(hymn);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create hymn job.',
      });
    }
  });

  router.patch('/:id', async (req, res) => {
    const parsed = PatchHymnSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const updated = await queue.updateHymn(req.params.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    res.json(updated);
  });

  router.post('/:id/realign', async (req, res) => {
    const mode: AlignmentRequestMode =
      req.body?.mode === 'audio_direct' ? 'audio_direct' : 'asr';
    const updated = await queue.enqueueRealign(req.params.id, mode);
    if (!updated) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    res.json(updated);
  });

  router.delete('/:id', async (req, res) => {
    const removed = await queue.deleteHymn(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    const audioPath = path.join(AUDIO_DIR, removed.audioStoredFile);
    await fs.rm(audioPath, { force: true }).catch(() => {});
    res.json({ ok: true, id: removed.id });
  });

  router.get('/:id/audio', async (req, res) => {
    const hymn = queue.getHymn(req.params.id);
    if (!hymn) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    const filePath = path.join(AUDIO_DIR, hymn.audioStoredFile);
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'Audio file missing on disk.' });
      return;
    }

    const stat = await fs.stat(filePath);
    const range = req.headers.range;
    res.setHeader('Content-Type', hymn.audioMimeType || 'audio/mpeg');
    res.setHeader('Accept-Ranges', 'bytes');

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : stat.size - 1;
      if (Number.isNaN(start) || start >= stat.size || end >= stat.size) {
        res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', end - start + 1);
      fsSync.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', stat.size);
      fsSync.createReadStream(filePath).pipe(res);
    }
  });

  router.get('/:id/export', async (req, res) => {
    const hymn = queue.getHymn(req.params.id);
    if (!hymn) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    const content = formatElmLrc({
      title: hymn.title,
      artist: hymn.artist,
      includeMusicSymbols: hymn.includeMusicSymbols,
      lines: hymn.lines,
      globalOffsetMs: hymn.globalOffsetMs,
    });
    const fileName = buildExportFileName(hymn.title, hymn.artist);
    await ensureWorkspaceDirs();
    await fs.writeFile(path.join(EXPORTS_DIR, fileName), content, 'utf8');

    const encodedName = encodeURIComponent(fileName);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mezmur.lrc"; filename*=UTF-8''${encodedName}`
    );
    res.send(content);
  });

  router.post('/export-all', async (req, res) => {
    const scope = req.body?.scope === 'all_synced' ? 'all_synced' : 'ready';
    const candidates = queue.getHymns().filter((h) => {
      if (h.lines.length === 0) return false;
      if (scope === 'all_synced') {
        return h.status === 'ready' || h.status === 'needs_review';
      }
      return h.status === 'ready';
    });

    if (candidates.length === 0) {
      res.status(400).json({ error: 'No matching synced hymns to export.' });
      return;
    }

    await ensureWorkspaceDirs();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="elm-mezmurs-lrc.zip"');

    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => {
      res.status(500).end(err.message);
    });
    archive.pipe(res);

    const usedNames = new Set<string>();
    for (const h of candidates) {
      let fileName = buildExportFileName(h.title, h.artist);
      if (usedNames.has(fileName)) {
        fileName = `${path.basename(fileName, '.lrc')}_${h.id.slice(0, 6)}.lrc`;
      }
      usedNames.add(fileName);

      const content = formatElmLrc({
        title: h.title,
        artist: h.artist,
        includeMusicSymbols: h.includeMusicSymbols,
        lines: h.lines,
        globalOffsetMs: h.globalOffsetMs,
      });

      await fs.writeFile(path.join(EXPORTS_DIR, fileName), content, 'utf8');
      archive.append(content, { name: fileName });
    }

    await archive.finalize();
  });

  return router;
}
