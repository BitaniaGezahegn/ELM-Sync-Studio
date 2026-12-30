export type GeminiAlignerModel =
  | 'gemini-3.8-flash'
  | 'gemini-4-hydrogen'
  | 'gemini-3.7-flash'
  | 'gemini-3.5-flash'
  | 'gemini-2.5-flash'
  | 'gemini-3.5-flash-lite';
export type OpenRouterAlignerModel = `openrouter:${string}`;
export type AlignerModel = GeminiAlignerModel | OpenRouterAlignerModel;
export type OcrModel = 'gemini-4-hydrogen' | 'gemini-3.8-flash' | 'gemini-3.7-flash' | 'gemini-3.5-flash-lite';
export type ThinkingLevel = 'low' | 'medium';
export type LineConfidence = 'high' | 'medium' | 'low';
export type HymnStatus =
  | 'queued'
  | 'transcribing'
  | 'aligning'
  | 'needs_review'
  | 'ready'
  | 'cancelled'
  | 'error';

export interface MarkerRules {
  chorusDefinitionMarkers: string[];
  chorusRepeatPatterns: string[];
  stripPatterns: string[];
  stripInvisibleChars: boolean;
  collapseMultiSpaces: boolean;
  stripEthiopicPunctuation: boolean;
}

export interface AppConfig {
  markerRules: MarkerRules;
  alignerModel: AlignerModel;
  ocrModel?: OcrModel;
  thinkingLevel: ThinkingLevel;
  maxWordsPerLine: number;
  pauseSplitThresholdMs: number;
  rateLimitDelayMs: number;
  includeMusicSymbolsDefault: boolean;
  interludeTag: string;
  interludeGapThresholdMs: number;
}

export interface ParsedStanza {
  index: number;
  lines: string[];
  isChorusDefinition: boolean;
}

export type ParsedSequenceItem =
  | { type: 'chorus_ref'; rawMarker: string }
  | { type: 'verse'; verseNumber: number; lines: string[]; isChorusDefinition: boolean };

export interface ParsedLyrics {
  chorusStanza: string[] | null;
  chorusInferred: boolean;
  sequence: ParsedSequenceItem[];
  canonicalWords: string[];
  strippedLines: string[];
}

export interface AsrWord {
  word: string;
  startMs: number;
  endMs: number;
}

export interface CachedAsrTranscript {
  audioSha256: string;
  model: string;
  audioDurationMs: number;
  fullText: string;
  words: AsrWord[];
  createdAt: string;
}

export interface SyncedLine {
  id: string;
  startMs: number;
  endMs?: number;
  text: string;
  confidence: LineConfidence;
  note?: string;
  isChorus?: boolean;
  isInterludeTag?: boolean;
  spellingRestored?: boolean;
}

export type AlignmentSnapshotReason = 'before_realign' | 'before_restore' | 'manual';

export interface AlignmentSnapshot {
  id: string;
  createdAt: string;
  mode: 'asr' | 'audio_direct';
  model?: AlignerModel;
  aiNote?: string;
  lines: SyncedLine[];
  globalOffsetMs: number;
  driftMs?: number;
  status: 'needs_review' | 'ready';
  lineCount: number;
  flaggedCount: number;
  avgWordsPerLine: number;
  reason: AlignmentSnapshotReason;
}

export interface HymnItem {
  id: string;
  title: string;
  artist: string;
  includeMusicSymbols: boolean;
  released?: boolean;
  releasedAt?: string;
  audioFileName: string;
  audioStoredFile: string;
  audioMimeType: string;
  audioSha256: string;
  audioDurationMs: number;
  rawLyrics: string;
  aiNote?: string;
  status: HymnStatus;
  errorMessage?: string;
  lines: SyncedLine[];
  globalOffsetMs: number;
  driftMs?: number;
  asrCached: boolean;
  lastAlignmentMode?: 'asr' | 'audio_direct';
  lastAlignerModel?: AlignerModel;
  lastAlignmentAiNote?: string;
  lastAlignedAt?: string;
  alignmentHistory?: AlignmentSnapshot[];
  createdAt: string;
  updatedAt: string;
}

export interface QueueState {
  hymns: HymnItem[];
}

export interface QueueRuntimeStatus {
  activeHymnId: string | null;
  stage: 'idle' | 'cooldown' | 'retrying' | 'transcribing' | 'aligning';
  message: string;
  waitSecondsRemaining: number;
}

export type SseEventPayload =
  | { type: 'queue_snapshot'; hymns: HymnItem[]; runtime: QueueRuntimeStatus }
  | { type: 'hymn_updated'; hymn: HymnItem }
  | { type: 'hymn_deleted'; id: string }
  | { type: 'runtime_status'; runtime: QueueRuntimeStatus }
  | { type: 'config_updated'; config: AppConfig };

export interface AppVersionInfo {
  version: string;
  commit?: string;
  hasOpenRouterKey?: boolean;
}
