import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import {
  buildAlignmentHistoryContext,
  createAlignmentSnapshot,
  prependAlignmentHistory,
} from '../../shared/alignmentHistory.js';
import { parseRawLyrics } from '../../shared/lyricParser.js';
import type {
  AppConfig,
  HymnItem,
  QueueRuntimeStatus,
  SseEventPayload,
} from '../../shared/types.js';
import { alignHymnLyrics } from '../gemini/aligner.js';
import {
  CancelledError,
  defaultSleep,
  formatErrorMessage,
  isAbortError,
  raceWithAbort,
  throwIfAborted,
  type RetryStatusUpdate,
} from '../gemini/retry.js';
import {
  hasCachedAsr,
  hasCachedAsrAny,
  transcribeAudioWithCache,
} from '../gemini/transcribe.js';
import {
  ensureAudioFileLocal,
  loadConfig,
  loadQueue,
  saveConfig,
  saveQueue,
} from '../store.js';

export type AlignmentRequestMode = 'asr' | 'audio_direct';

interface PendingAlignmentRequest {
  mode: AlignmentRequestMode;
  useHistoryContext: boolean;
}

export class QueueManager extends EventEmitter {
  private hymns: HymnItem[] = [];
  private config!: AppConfig;
  private processing = false;
  private pendingRequests = new Map<string, PendingAlignmentRequest>();
  private activeJob: { hymnId: string; jobId: number; controller: AbortController } | null =
    null;
  private prefetchJob: {
    hymnId: string;
    controller: AbortController;
    promise: Promise<void>;
  } | null = null;
  private nextJobId = 1;
  private lastModelCallAt = new Map<string, number>();
  private runtime: QueueRuntimeStatus = {
    activeHymnId: null,
    stage: 'idle',
    message: 'Idle',
    waitSecondsRemaining: 0,
  };

  async init(): Promise<void> {
    this.config = await loadConfig();
    const state = await loadQueue();
    this.hymns = await Promise.all(
      state.hymns.map(async (h) => ({
        ...h,
        status:
          h.status === 'transcribing' || h.status === 'aligning' ? 'queued' : h.status,
        asrCached: h.audioSha256
          ? await hasCachedAsrAny(h.audioSha256)
          : h.asrCached,
      }))
    );
    await this.persist();
    // Resume any queued or interrupted hymns on startup
    if (this.hymns.some((h) => h.status === 'queued')) {
      void this.triggerLoop();
    }
  }

  getHymns(): HymnItem[] {
    return this.hymns;
  }

  getHymn(id: string): HymnItem | undefined {
    return this.hymns.find((h) => h.id === id);
  }

  getConfig(): AppConfig {
    return this.config;
  }

  getRuntimeStatus(): QueueRuntimeStatus {
    return this.runtime;
  }

  async updateConfig(nextConfig: AppConfig): Promise<AppConfig> {
    this.config = await saveConfig(nextConfig);
    this.emitSse({ type: 'config_updated', config: this.config });
    return this.config;
  }

  async addHymn(hymn: HymnItem): Promise<HymnItem> {
    this.hymns.unshift(hymn);
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn });
    void this.triggerLoop();
    return hymn;
  }

  async updateHymn(
    id: string,
    patch: Partial<
      Pick<
        HymnItem,
        | 'title'
        | 'artist'
        | 'includeMusicSymbols'
        | 'released'
        | 'rawLyrics'
        | 'aiNote'
        | 'lines'
        | 'globalOffsetMs'
        | 'driftMs'
        | 'status'
      >
    >
  ): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    const prev = this.hymns[idx];
    const now = new Date().toISOString();
    const releasePatch: Partial<Pick<HymnItem, 'released' | 'releasedAt'>> =
      patch.released === undefined
        ? {}
        : patch.released
          ? { released: true, releasedAt: prev.releasedAt ?? now }
          : { released: false, releasedAt: undefined };
    const aiNotePatch: Partial<Pick<HymnItem, 'aiNote'>> =
      patch.aiNote === undefined
        ? {}
        : { aiNote: patch.aiNote.trim() || undefined };
    const updated: HymnItem = {
      ...prev,
      ...patch,
      ...releasePatch,
      ...aiNotePatch,
      updatedAt: now,
    };
    this.hymns[idx] = updated;
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn: updated });
    return updated;
  }

  async bulkSetReleased(ids: string[], released: boolean): Promise<HymnItem[]> {
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    const updatedItems: HymnItem[] = [];
    this.hymns = this.hymns.map((h) => {
      if (!idSet.has(h.id)) return h;
      const next: HymnItem = {
        ...h,
        released,
        releasedAt: released ? h.releasedAt ?? now : undefined,
        updatedAt: now,
      };
      updatedItems.push(next);
      return next;
    });
    if (updatedItems.length > 0) {
      await this.persist();
      for (const hymn of updatedItems) {
        this.emitSse({ type: 'hymn_updated', hymn });
      }
    }
    return updatedItems;
  }

  async enqueueRealign(
    id: string,
    mode: AlignmentRequestMode = 'asr',
    aiNote?: string,
    useHistoryContext = true
  ): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    if (this.activeJob?.hymnId === id) {
      this.clearRetryTimer();
      this.activeJob.controller.abort(new CancelledError('Restarted by user'));
    }
    this.pendingRequests.set(id, { mode, useHistoryContext });
    const nextAiNote =
      aiNote === undefined ? this.hymns[idx].aiNote : aiNote.trim() || undefined;
    const updated: HymnItem = {
      ...this.hymns[idx],
      aiNote: nextAiNote,
      status: 'queued',
      errorMessage: undefined,
      updatedAt: new Date().toISOString(),
    };
    this.hymns[idx] = updated;
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn: updated });
    void this.triggerLoop();
    return updated;
  }

  async retryAllErrors(): Promise<HymnItem[]> {
    const now = new Date().toISOString();
    const retried: HymnItem[] = [];
    this.hymns = this.hymns.map((h) => {
      if (h.status !== 'error') return h;
      const next: HymnItem = {
        ...h,
        status: 'queued',
        errorMessage: undefined,
        updatedAt: now,
      };
      retried.push(next);
      return next;
    });
    if (retried.length > 0) {
      await this.persist();
      for (const hymn of retried) {
        this.emitSse({ type: 'hymn_updated', hymn });
      }
      void this.triggerLoop();
    }
    return retried;
  }

  async restoreHistorySnapshot(
    id: string,
    snapshotId: string
  ): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    const current = this.hymns[idx];
    const history = current.alignmentHistory ?? [];
    const target = history.find((snap) => snap.id === snapshotId);
    if (!target) return null;

    let nextHistory = history.filter((snap) => snap.id !== snapshotId);
    if (current.lines.length > 0) {
      const backup = createAlignmentSnapshot({
        id: crypto.randomUUID(),
        createdAt: current.lastAlignedAt ?? current.updatedAt,
        mode: current.lastAlignmentMode ?? 'asr',
        model: current.lastAlignerModel,
        aiNote: current.lastAlignmentAiNote ?? current.aiNote,
        lines: current.lines,
        globalOffsetMs: current.globalOffsetMs,
        driftMs: current.driftMs,
        status: current.status,
        reason: 'before_restore',
      });
      nextHistory = prependAlignmentHistory(nextHistory, backup);
    }

    const updated: HymnItem = {
      ...current,
      lines: target.lines.map((line) => ({ ...line })),
      globalOffsetMs: target.globalOffsetMs,
      driftMs: target.driftMs,
      status: target.status,
      errorMessage: undefined,
      lastAlignmentMode: target.mode,
      lastAlignerModel: target.model,
      lastAlignmentAiNote: target.aiNote,
      lastAlignedAt: target.createdAt,
      alignmentHistory: nextHistory,
      updatedAt: new Date().toISOString(),
    };
    this.hymns[idx] = updated;
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn: updated });
    return updated;
  }

  async deleteHistorySnapshot(
    id: string,
    snapshotId: string
  ): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    const current = this.hymns[idx];
    const nextHistory = (current.alignmentHistory ?? []).filter(
      (snap) => snap.id !== snapshotId
    );
    const updated: HymnItem = {
      ...current,
      alignmentHistory: nextHistory.length > 0 ? nextHistory : undefined,
      updatedAt: new Date().toISOString(),
    };
    this.hymns[idx] = updated;
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn: updated });
    return updated;
  }

  async clearHistory(id: string): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    const current = this.hymns[idx];
    const updated: HymnItem = {
      ...current,
      alignmentHistory: undefined,
      updatedAt: new Date().toISOString(),
    };
    this.hymns[idx] = updated;
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn: updated });
    return updated;
  }

  async cancelHymn(id: string): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    this.pendingRequests.delete(id);

    const current = this.hymns[idx];
    const isActive = this.activeJob?.hymnId === id;
    const isCancellable =
      isActive ||
      current.status === 'queued' ||
      current.status === 'transcribing' ||
      current.status === 'aligning';

    if (!isCancellable) {
      return current;
    }

    if (isActive && this.activeJob) {
      this.clearRetryTimer();
      this.activeJob.controller.abort(new CancelledError('Cancelled by user'));
    }
    if (this.prefetchJob?.hymnId === id) {
      this.prefetchJob.controller.abort(new CancelledError('Cancelled by user'));
      this.prefetchJob = null;
    }

    const updated: HymnItem = {
      ...current,
      status: 'cancelled',
      errorMessage: 'Cancelled by user.',
      updatedAt: new Date().toISOString(),
    };
    this.hymns[idx] = updated;
    await this.persist();
    this.emitSse({ type: 'hymn_updated', hymn: updated });
    return updated;
  }

  async deleteHymn(id: string): Promise<HymnItem | null> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    const [removed] = this.hymns.splice(idx, 1);
    this.pendingRequests.delete(id);
    if (this.activeJob?.hymnId === id) {
      this.clearRetryTimer();
      this.activeJob.controller.abort(new CancelledError('Hymn deleted'));
    }
    if (this.prefetchJob?.hymnId === id) {
      this.prefetchJob.controller.abort(new CancelledError('Hymn deleted'));
      this.prefetchJob = null;
    }
    await this.persist();
    this.emitSse({ type: 'hymn_deleted', id });
    return removed;
  }

  private emitSse(payload: SseEventPayload): void {
    this.emit('sse', payload);
  }

  private setRuntime(status: QueueRuntimeStatus): void {
    this.runtime = status;
    this.emitSse({ type: 'runtime_status', runtime: status });
  }

  private async persist(awaitRemote = true): Promise<void> {
    await saveQueue({ hymns: this.hymns }, { awaitRemote });
  }

  private isJobActive(jobId: number, signal: AbortSignal): boolean {
    return !signal.aborted && this.activeJob?.jobId === jobId;
  }

  private async enforceCooldown(
    hymnId: string,
    jobId: number,
    signal: AbortSignal,
    modelKey: string = this.config.alignerModel
  ): Promise<void> {
    throwIfAborted(signal);
    const delayMs = this.config.rateLimitDelayMs;
    const lastAt = this.lastModelCallAt.get(modelKey) ?? 0;
    if (delayMs <= 0 || lastAt === 0) return;
    const elapsed = Date.now() - lastAt;
    const remaining = delayMs - elapsed;
    if (remaining <= 0) return;

    const totalSec = Math.ceil(remaining / 1000);
    for (let s = totalSec; s >= 1; s--) {
      throwIfAborted(signal);
      if (this.isJobActive(jobId, signal)) {
        this.setRuntime({
          activeHymnId: hymnId,
          stage: 'cooldown',
          message: `Rate-limit cooldown: ${s}s`,
          waitSecondsRemaining: s,
        });
      }
      await defaultSleep(Math.min(1000, remaining), signal);
    }
  }

  private retryTimer: ReturnType<typeof setInterval> | null = null;

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private countdownRetry(
    hymnId: string,
    jobId: number,
    signal: AbortSignal,
    update: RetryStatusUpdate
  ): void {
    if (!this.isJobActive(jobId, signal)) return;
    this.clearRetryTimer();
    let secs = Math.max(1, Math.ceil(update.waitMs / 1000));
    const emitCountdown = () => {
      if (!this.isJobActive(jobId, signal)) {
        this.clearRetryTimer();
        return;
      }
      this.setRuntime({
        activeHymnId: hymnId,
        stage: 'retrying',
        message: `${update.reason} — retrying in ${secs}s (${update.attempt}/${update.maxAttempts})`,
        waitSecondsRemaining: secs,
      });
    };
    emitCountdown();
    this.retryTimer = setInterval(() => {
      secs = Math.max(0, secs - 1);
      if (secs <= 0 || !this.isJobActive(jobId, signal)) {
        this.clearRetryTimer();
      } else {
        emitCountdown();
      }
    }, 1000);
  }

  private async triggerLoop(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      while (true) {
        const next = this.hymns.find((h) => h.status === 'queued');
        if (!next) break;

        const req = this.pendingRequests.get(next.id) ?? {
          mode: 'asr' as AlignmentRequestMode,
          useHistoryContext: true,
        };
        this.pendingRequests.delete(next.id);
        await this.processSingleHymn(next.id, req.mode, req.useHistoryContext);
      }
    } finally {
      this.processing = false;
      this.activeJob = null;
      this.clearRetryTimer();
      this.setRuntime({
        activeHymnId: null,
        stage: 'idle',
        message: 'Idle',
        waitSecondsRemaining: 0,
      });
    }
  }

  private startNextQueuedAsrPrefetch(currentHymnId: string): void {
    if (this.prefetchJob) return;
    const nextCandidate = [...this.hymns]
      .reverse()
      .find(
        (h) =>
          h.id !== currentHymnId &&
          h.status === 'queued' &&
          !h.asrCached &&
          this.pendingRequests.get(h.id)?.mode !== 'audio_direct'
      );
    if (!nextCandidate) return;

    const controller = new AbortController();
    const signal = controller.signal;
    const targetId = nextCandidate.id;

    const promise = (async () => {
      try {
        const cached = await raceWithAbort(
          hasCachedAsrAny(nextCandidate.audioSha256),
          signal
        );
        if (cached || signal.aborted) return;

        const audioPath = await raceWithAbort(
          ensureAudioFileLocal(nextCandidate.audioStoredFile),
          signal
        );
        if (!audioPath || signal.aborted) return;

        const res = await raceWithAbort(
          transcribeAudioWithCache({
            filePath: audioPath,
            mimeType: nextCandidate.audioMimeType,
            sha256: nextCandidate.audioSha256,
            durationMs: nextCandidate.audioDurationMs,
            signal,
          }),
          signal
        );
        if (!res.fromCache) {
          this.lastModelCallAt.set('gemini-3.5-transcribe', Date.now());
        }
        const live = this.hymns.find((h) => h.id === targetId);
        if (live && live.status === 'queued' && !live.asrCached) {
          await this.patchHymnInternal(targetId, { asrCached: true }, false);
        }
      } catch {
        // Best-effort prefetch; foreground worker handles any real errors/retries cleanly
      } finally {
        if (this.prefetchJob?.hymnId === targetId) {
          this.prefetchJob = null;
        }
      }
    })();

    this.prefetchJob = { hymnId: targetId, controller, promise };
  }

  private async processSingleHymn(
    hymnId: string,
    mode: AlignmentRequestMode,
    useHistoryContext = true
  ): Promise<void> {
    if (this.prefetchJob?.hymnId === hymnId) {
      await this.prefetchJob.promise.catch(() => {});
    }

    const getLive = () => this.hymns.find((h) => h.id === hymnId);
    const current = getLive();
    if (!current || current.status !== 'queued') return;

    const controller = new AbortController();
    const signal = controller.signal;
    const jobId = this.nextJobId++;
    this.activeJob = { hymnId, jobId, controller };

    const parsedLyrics = parseRawLyrics(current.rawLyrics, this.config.markerRules);
    const hasLyrics = parsedLyrics.sequence.length > 0;
    const historyContext = useHistoryContext
      ? buildAlignmentHistoryContext(current)
      : undefined;

    try {
      let audioPath: string | null = null;
      const requireAudioPath = async (): Promise<string> => {
        if (audioPath) return audioPath;
        const resolved = await raceWithAbort(
          ensureAudioFileLocal(current.audioStoredFile),
          signal
        );
        throwIfAborted(signal);
        if (!resolved) {
          throw new Error(
            `Audio file "${current.audioStoredFile}" was not found locally or in cloud storage.`
          );
        }
        audioPath = resolved;
        return resolved;
      };

      let transcript;
      if (mode === 'asr') {
        const cachedAlready = await raceWithAbort(
          hasCachedAsrAny(current.audioSha256),
          signal
        );
        throwIfAborted(signal);

        if (cachedAlready) {
          const cachedAttempt = await raceWithAbort(
            transcribeAudioWithCache({
              filePath: '',
              mimeType: current.audioMimeType,
              sha256: current.audioSha256,
              durationMs: current.audioDurationMs,
              signal,
            }),
            signal
          ).catch(() => null);
          if (cachedAttempt) {
            transcript = cachedAttempt.transcript;
          }
        }

        if (!transcript) {
          const ensuredAudio = await requireAudioPath();
          await this.enforceCooldown(hymnId, jobId, signal, 'gemini-3.5-transcribe');
          if (!this.isJobActive(jobId, signal)) return;
          await this.setHymnStatus(hymnId, 'transcribing');
          if (!this.isJobActive(jobId, signal)) return;
          this.setRuntime({
            activeHymnId: hymnId,
            stage: 'transcribing',
            message: `Transcribing "${current.title}" via Gemini 3.5 Transcribe…`,
            waitSecondsRemaining: 0,
          });

          const asrResult = await raceWithAbort(
            transcribeAudioWithCache({
              filePath: ensuredAudio,
              mimeType: current.audioMimeType,
              sha256: current.audioSha256,
              durationMs: current.audioDurationMs,
              signal,
              onRetry: (u) => this.countdownRetry(hymnId, jobId, signal, u),
              onRetryResume: (attempt, max) => {
                if (!this.isJobActive(jobId, signal)) return;
                this.clearRetryTimer();
                this.setRuntime({
                  activeHymnId: hymnId,
                  stage: 'transcribing',
                  message: `Transcribing "${current.title}" (attempt ${attempt}/${max})…`,
                  waitSecondsRemaining: 0,
                });
              },
            }),
            signal
          );
          throwIfAborted(signal);
          this.clearRetryTimer();
          transcript = asrResult.transcript;
          if (!asrResult.fromCache) {
            this.lastModelCallAt.set('gemini-3.5-transcribe', Date.now());
          }
        }

        if (!this.isJobActive(jobId, signal)) return;
        await this.patchHymnInternal(hymnId, { asrCached: true }, false);
      } else {
        await requireAudioPath();
      }

      await this.enforceCooldown(hymnId, jobId, signal, this.config.alignerModel);
      if (!this.isJobActive(jobId, signal)) return;
      await this.setHymnStatus(hymnId, 'aligning');
      if (!this.isJobActive(jobId, signal)) return;
      this.setRuntime({
        activeHymnId: hymnId,
        stage: 'aligning',
        message:
          mode === 'audio_direct'
            ? `Audio-assisted ${hasLyrics ? 'aligning' : 'transcribing'} "${current.title}" via ${this.config.alignerModel}…`
            : `${hasLyrics ? 'Aligning' : 'Formatting auto-transcript for'} "${current.title}" via ${this.config.alignerModel}…`,
        waitSecondsRemaining: 0,
      });

      this.startNextQueuedAsrPrefetch(hymnId);

      let activeAlignModel = this.config.alignerModel;
      const directAudioPath =
        mode === 'audio_direct' ? await requireAudioPath() : undefined;
      const lines = await raceWithAbort(
        alignHymnLyrics({
          parsedLyrics,
          audioDurationMs: current.audioDurationMs,
          model: this.config.alignerModel,
          thinkingLevel: this.config.thinkingLevel,
          maxWordsPerLine: this.config.maxWordsPerLine,
          pauseSplitThresholdMs: this.config.pauseSplitThresholdMs,
          interludeTag: this.config.interludeTag,
          interludeGapThresholdMs: this.config.interludeGapThresholdMs,
          transcript: mode === 'asr' ? transcript : undefined,
          audioFilePath: directAudioPath,
          audioMimeType: current.audioMimeType,
          aiNote: current.aiNote,
          historyContext,
          signal,
          onRetry: (u) => this.countdownRetry(hymnId, jobId, signal, u),
          onRetryResume: (attempt, max) => {
            if (!this.isJobActive(jobId, signal)) return;
            this.clearRetryTimer();
            this.setRuntime({
              activeHymnId: hymnId,
              stage: 'aligning',
              message: `Aligning "${current.title}" via ${activeAlignModel} (attempt ${attempt}/${max})…`,
              waitSecondsRemaining: 0,
            });
          },
          onModelFallback: (fromModel, toModel, reason) => {
            if (!this.isJobActive(jobId, signal)) return;
            this.clearRetryTimer();
            activeAlignModel = toModel;
            this.setRuntime({
              activeHymnId: hymnId,
              stage: 'aligning',
              message: `${fromModel} busy (${reason}) — switching "${current.title}" to ${toModel}…`,
              waitSecondsRemaining: 0,
            });
          },
          onModelUsed: (usedModel) => {
            activeAlignModel = usedModel;
          },
          onProgress: (statusText) => {
            if (!this.isJobActive(jobId, signal)) return;
            this.setRuntime({
              activeHymnId: hymnId,
              stage: 'aligning',
              message: `${current.title}: ${statusText}`,
              waitSecondsRemaining: 0,
            });
          },
        }),
        signal
      );
      throwIfAborted(signal);
      if (!this.isJobActive(jobId, signal)) return;
      this.clearRetryTimer();

      this.lastModelCallAt.set(activeAlignModel, Date.now());
      const live = getLive() ?? current;
      const now = new Date().toISOString();
      let nextHistory = live.alignmentHistory;
      if (live.lines.length > 0) {
        const prevSnapshot = createAlignmentSnapshot({
          id: crypto.randomUUID(),
          createdAt: live.lastAlignedAt ?? live.updatedAt,
          mode: live.lastAlignmentMode ?? 'asr',
          model: live.lastAlignerModel,
          aiNote: live.lastAlignmentAiNote,
          lines: live.lines,
          globalOffsetMs: live.globalOffsetMs,
          driftMs: live.driftMs,
          status: live.status,
          reason: 'before_realign',
        });
        nextHistory = prependAlignmentHistory(live.alignmentHistory, prevSnapshot);
      }

      const needsReview =
        !hasLyrics || lines.some((l) => l.confidence === 'low' || l.spellingRestored);
      await this.patchHymnInternal(hymnId, {
        lines,
        driftMs: 0,
        status: needsReview ? 'needs_review' : 'ready',
        errorMessage: undefined,
        lastAlignmentMode: mode,
        lastAlignerModel: activeAlignModel,
        lastAlignmentAiNote: live.aiNote?.trim() || undefined,
        lastAlignedAt: now,
        alignmentHistory: nextHistory,
      });
    } catch (error) {
      if (this.activeJob?.jobId === jobId) {
        this.clearRetryTimer();
      }
      if (signal.aborted || isAbortError(error) || this.activeJob?.jobId !== jobId) {
        console.log(`Cancelled processing hymn "${current.title}" (${hymnId})`);
        return;
      }
      const message = formatErrorMessage(error);
      console.error(`Failed processing hymn "${current.title}" (${hymnId}):`, error);
      await this.patchHymnInternal(hymnId, {
        status: 'error',
        errorMessage: message,
      });
    } finally {
      if (this.activeJob?.jobId === jobId) {
        this.activeJob = null;
      }
    }
  }

  private async setHymnStatus(
    id: string,
    status: HymnItem['status'],
    awaitRemote = status !== 'transcribing' && status !== 'aligning'
  ): Promise<void> {
    await this.patchHymnInternal(id, { status }, awaitRemote);
  }

  private async patchHymnInternal(
    id: string,
    patch: Partial<HymnItem>,
    awaitRemote = true
  ): Promise<void> {
    const idx = this.hymns.findIndex((h) => h.id === id);
    if (idx === -1) return;
    const updated: HymnItem = {
      ...this.hymns[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.hymns[idx] = updated;
    await this.persist(awaitRemote);
    this.emitSse({ type: 'hymn_updated', hymn: updated });
  }
}
