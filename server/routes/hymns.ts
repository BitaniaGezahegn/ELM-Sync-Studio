import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AI_NOTE_MAX_LENGTH } from '../../shared/aiPresets.js';
import { buildExportFileName, formatElmLrc } from '../../shared/lrcFormatter.js';
import type { HymnItem } from '../../shared/types.js';
import {
  computeFileSha256,
  detectAudioMimeType,
  parseTitleArtistFromFileName,
  readAudioDurationMs,
} from '../audioInfo.js';
import { extractLyricsFromImages } from '../gemini/ocrLyrics.js';
import { formatErrorMessage, isAbortError } from '../gemini/retry.js';
import { hasCachedAsrAny } from '../gemini/transcribe.js';
import type { AlignmentRequestMode, QueueManager } from '../queue/worker.js';
import {
  AUDIO_DIR,
  deleteAudioFile,
  ensureAudioFileLocal,
  ensureWorkspaceDirs,
  persistAudioFile,
  saveExportFile,
} from '../store.js';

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
  released: z.boolean().optional(),
  rawLyrics: z.string().optional(),
  aiNote: z.string().max(AI_NOTE_MAX_LENGTH).optional(),
  lines: z.array(SyncedLineSchema).optional(),
  globalOffsetMs: z.number().int().optional(),
  driftMs: z.number().int().min(-30000).max(30000).optional(),
  status: z
    .enum([
      'queued',
      'transcribing',
      'aligning',
      'needs_review',
      'ready',
      'cancelled',
      'error',
    ])
    .optional(),
});

const RealignSchema = z.object({
  mode: z.enum(['asr', 'audio_direct']).optional(),
  aiNote: z.string().max(AI_NOTE_MAX_LENGTH).optional(),
  useHistoryContext: z.boolean().optional(),
});

const BulkReleaseSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  released: z.boolean(),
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

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 6,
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
      const aiNoteRaw =
        typeof req.body.aiNote === 'string'
          ? req.body.aiNote.trim().slice(0, AI_NOTE_MAX_LENGTH)
          : '';
      const aiNote = aiNoteRaw || undefined;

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
      const released = String(req.body.released) === 'true';

      const [sha256, durationMs] = await Promise.all([
        computeFileSha256(req.file.path),
        readAudioDurationMs(req.file.path),
      ]);

      const audioMimeType = await detectAudioMimeType(req.file.path, req.file.mimetype);
      await persistAudioFile(req.file.filename, audioMimeType);
      const asrCached = await hasCachedAsrAny(sha256);

      const now = new Date().toISOString();
      const hymn: HymnItem = {
        id: crypto.randomUUID(),
        title,
        artist,
        includeMusicSymbols,
        released,
        releasedAt: released ? now : undefined,
        audioFileName: originalName,
        audioStoredFile: req.file.filename,
        audioMimeType,
        audioSha256: sha256,
        audioDurationMs: durationMs,
        rawLyrics,
        aiNote,
        status: 'queued',
        lines: [],
        globalOffsetMs: 0,
        asrCached,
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
    const parsed = RealignSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const mode: AlignmentRequestMode = parsed.data.mode ?? 'asr';
    const useHistoryContext = parsed.data.useHistoryContext ?? true;
    const updated = await queue.enqueueRealign(
      req.params.id,
      mode,
      parsed.data.aiNote,
      useHistoryContext
    );
    if (!updated) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    res.json(updated);
  });

  router.post('/:id/history/:snapshotId/restore', async (req, res) => {
    const updated = await queue.restoreHistorySnapshot(
      req.params.id,
      req.params.snapshotId
    );
    if (!updated) {
      res.status(404).json({ error: 'Hymn or history snapshot not found.' });
      return;
    }
    res.json(updated);
  });

  router.delete('/:id/history/:snapshotId', async (req, res) => {
    const updated = await queue.deleteHistorySnapshot(
      req.params.id,
      req.params.snapshotId
    );
    if (!updated) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    res.json(updated);
  });

  router.delete('/:id/history', async (req, res) => {
    const updated = await queue.clearHistory(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    res.json(updated);
  });

  router.post('/:id/cancel', async (req, res) => {
    const updated = await queue.cancelHymn(req.params.id);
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
    await deleteAudioFile(removed.audioStoredFile);
    res.json({ ok: true, id: removed.id });
  });

  router.get('/:id/audio', async (req, res) => {
    const hymn = queue.getHymn(req.params.id);
    if (!hymn) {
      res.status(404).json({ error: 'Hymn not found.' });
      return;
    }
    const filePath = await ensureAudioFileLocal(hymn.audioStoredFile);
    if (!filePath) {
      res.status(404).json({ error: 'Audio file missing from storage.' });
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
      driftMs: hymn.driftMs,
      durationMs: hymn.audioDurationMs,
    });
    const fileName = buildExportFileName(hymn.title, hymn.artist);
    await saveExportFile(fileName, content);

    const encodedName = encodeURIComponent(fileName);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mezmur.lrc"; filename*=UTF-8''${encodedName}`
    );
    res.send(content);
  });

  router.post('/ocr-lyrics', imageUpload.array('images', 6), async (req, res) => {
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onClose);
    try {
      const files = Array.isArray(req.files) ? req.files : [];
      if (files.length === 0) {
        res.status(400).json({ error: 'At least one image file is required.' });
        return;
      }
      const images = files.map((file) => ({
        buffer: file.buffer,
        mimeType: file.mimetype || 'image/png',
      }));
      const result = await extractLyricsFromImages({
        images,
        model: queue.getConfig().ocrModel ?? 'gemini-4-hydrogen',
        signal: abortController.signal,
      });
      if (!res.writableEnded) {
        res.json(result);
      }
    } catch (err) {
      if (abortController.signal.aborted || isAbortError(err)) {
        if (!res.headersSent && !res.writableEnded) {
          res.status(499).json({ error: 'Cancelled by user.' });
        }
        return;
      }
      if (!res.writableEnded) {
        res.status(500).json({
          error: formatErrorMessage(err),
        });
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/retry-errors', async (_req, res) => {
    const retried = await queue.retryAllErrors();
    res.json({ retried });
  });

  router.post('/bulk-release', async (req, res) => {
    const parsed = BulkReleaseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const updated = await queue.bulkSetReleased(parsed.data.ids, parsed.data.released);
    res.json({ updated });
  });

  router.post('/export-all', async (req, res) => {
    const scope =
      req.body?.scope === 'all_synced'
        ? 'all_synced'
        : req.body?.scope === 'unreleased_ready'
          ? 'unreleased_ready'
          : 'ready';
    const candidates = queue.getHymns().filter((h) => {
      if (h.lines.length === 0) return false;
      if (scope === 'all_synced') {
        return h.status === 'ready' || h.status === 'needs_review';
      }
      if (scope === 'unreleased_ready') {
        return h.status === 'ready' && !h.released;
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
        driftMs: h.driftMs,
        durationMs: h.audioDurationMs,
      });

      await saveExportFile(fileName, content);
      archive.append(content, { name: fileName });
    }

    await archive.finalize();
  });

  return router;
}
