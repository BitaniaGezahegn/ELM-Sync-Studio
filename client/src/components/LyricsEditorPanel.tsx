import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import {
  cleanLyricsWithRules,
  collapseRepeatedChorusStanzas,
  compileSimplePattern,
  parseRawLyrics,
  toggleChorusMarkerAtPosition,
  type SimplePatternMode,
} from '../../../shared/lyricParser.js';
import type { AppConfig, MarkerRules } from '../../../shared/types.js';
import { extractLyricsFromImagesApi } from '../api.js';
import { ParsedStructureView } from './ParsedStructureView.js';

interface LyricsEditorPanelProps {
  rawLyrics: string;
  onChange: (nextLyrics: string) => void;
  markerRules: MarkerRules;
  config?: AppConfig | null;
  onSaveConfig?: (nextConfig: AppConfig) => Promise<void>;
  onExtractedMetadata?: (meta: { title?: string; artist?: string }) => void;
  rows?: number;
  showLoadTxt?: boolean;
}

interface AttachedImage {
  id: string;
  file: File;
  previewUrl: string;
}

const DEFAULT_QUICK_MARKERS = ['❴አዝ❵', '[አዝ]', '(አዝ)', 'አዝማች'];

export function LyricsEditorPanel({
  rawLyrics,
  onChange,
  markerRules,
  config,
  onSaveConfig,
  onExtractedMetadata,
  rows = 8,
  showLoadTxt = true,
}: LyricsEditorPanelProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lyricsRef = useRef(rawLyrics);
  lyricsRef.current = rawLyrics;

  const [showStructure, setShowStructure] = useState(false);
  const [showQuickRule, setShowQuickRule] = useState(false);
  const [quickRuleType, setQuickRuleType] = useState<
    'chorus_tag' | 'chorus_repeat' | 'strip_noise'
  >('chorus_repeat');
  const [quickRuleText, setQuickRuleText] = useState('');
  const [quickRuleMode, setQuickRuleMode] =
    useState<SimplePatternMode>('word_with_symbols');
  const [savingRule, setSavingRule] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [extractingOcr, setExtractingOcr] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [imageDragActive, setImageDragActive] = useState(false);
  const ocrAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      ocrAbortRef.current?.abort();
      for (const item of attachedImages) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const parsed = useMemo(
    () => (rawLyrics.trim() ? parseRawLyrics(rawLyrics, markerRules) : null),
    [rawLyrics, markerRules]
  );

  const notify = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const quickMarkers = useMemo(() => {
    const merged = [...markerRules.chorusDefinitionMarkers];
    for (const m of DEFAULT_QUICK_MARKERS) {
      if (!merged.includes(m)) merged.push(m);
    }
    return merged.slice(0, 6);
  }, [markerRules.chorusDefinitionMarkers]);

  const cancelOcrExtraction = () => {
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    setExtractingOcr(false);
    notify('Cancelled image lyric extraction');
  };

  const runOcrExtraction = async (files: File[], replaceExisting: boolean) => {
    if (files.length === 0) return;
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    setExtractingOcr(true);
    setOcrError(null);
    try {
      const result = await extractLyricsFromImagesApi(files, controller.signal);
      if (controller.signal.aborted) return;
      const current = lyricsRef.current.trim();
      if (replaceExisting || !current) {
        onChange(result.lyrics);
      } else {
        onChange(`${current}\n\n${result.lyrics}`);
      }
      if (result.title || result.artist) {
        onExtractedMetadata?.({ title: result.title, artist: result.artist });
      }
      notify(
        `Extracted lyrics from ${files.length} image${files.length > 1 ? 's' : ''}${result.modelUsed ? ` (${result.modelUsed})` : ''}`
      );
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      setOcrError(
        err instanceof Error ? err.message : 'Failed to extract lyrics from image'
      );
    } finally {
      if (ocrAbortRef.current === controller) {
        ocrAbortRef.current = null;
        setExtractingOcr(false);
      }
    }
  };

  const addImageFiles = (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return false;

    const newItems: AttachedImage[] = imageFiles.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));

    setAttachedImages((prev) => [...prev, ...newItems].slice(0, 6));
    // Extract just the newly added image(s) and append if lyrics already exist
    void runOcrExtraction(imageFiles, !lyricsRef.current.trim());
    return true;
  };

  const removeAttachedImage = (id: string) => {
    setAttachedImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== id);
    });
  };

  const clearAttachedImages = () => {
    for (const img of attachedImages) {
      URL.revokeObjectURL(img.previewUrl);
    }
    setAttachedImages([]);
    setOcrError(null);
  };

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedImages: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      addImageFiles(pastedImages);
    }
  };

  const handleImageDrop = (e: DragEvent<HTMLDivElement>) => {
    const files = Array.from(e.dataTransfer.files ?? []);
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setImageDragActive(false);
      addImageFiles(imageFiles);
      return;
    }
    setImageDragActive(false);
  };

  const insertAtCursor = (snippet: string, asOwnBlock: boolean) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? rawLyrics.length;
    const end = el?.selectionEnd ?? rawLyrics.length;
    const before = rawLyrics.slice(0, start);
    const after = rawLyrics.slice(end);

    let inserted = snippet;
    if (asOwnBlock) {
      const prefix =
        before.length === 0
          ? ''
          : before.endsWith('\n\n')
            ? ''
            : before.endsWith('\n')
              ? '\n'
              : '\n\n';
      const suffix =
        after.length === 0
          ? ''
          : after.startsWith('\n\n')
            ? ''
            : after.startsWith('\n')
              ? '\n'
              : '\n\n';
      inserted = `${prefix}${snippet}${suffix}`;
    } else if (before.length > 0 && !/[\s\n]$/.test(before)) {
      inserted = ` ${snippet}`;
    }

    const next = `${before}${inserted}${after}`;
    onChange(next);
    const nextCursor = before.length + inserted.length;
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(nextCursor, nextCursor);
    }, 0);
  };

  const handleToggleChorusOnStanza = () => {
    if (!rawLyrics.trim()) {
      insertAtCursor('❴አዝ❵', false);
      return;
    }
    const cursor = textareaRef.current?.selectionStart ?? 0;
    const result = toggleChorusMarkerAtPosition(
      rawLyrics,
      cursor,
      markerRules.chorusDefinitionMarkers[0] || '❴አዝ❵',
      markerRules.chorusDefinitionMarkers
    );
    onChange(result.text);
    notify(result.added ? 'Tagged stanza as Chorus (አዝ)' : 'Removed chorus marker from stanza');
  };

  const handleCleanText = () => {
    const { cleaned, removedLines } = cleanLyricsWithRules(rawLyrics, markerRules);
    onChange(cleaned);
    notify(
      removedLines.length > 0
        ? `Cleaned spaces & stripped ${removedLines.length} noise line(s)`
        : 'Cleaned spacing and invisible characters'
    );
  };

  const handleCollapseRepeats = () => {
    const { text, replacedCount } = collapseRepeatedChorusStanzas(
      rawLyrics,
      markerRules,
      'አዝ====='
    );
    if (replacedCount === 0) {
      notify('No duplicate chorus blocks found to collapse');
      return;
    }
    onChange(text);
    notify(`Replaced ${replacedCount} repeated chorus block(s) with አዝ=====`);
  };

  const handleLyricFile = async (file: File) => {
    const text = await file.text();
    onChange(text);
    notify(`Loaded ${file.name}`);
  };

  const handleSaveQuickRule = async () => {
    if (!config || !onSaveConfig) return;
    const trimmed = quickRuleText.trim();
    if (!trimmed) return;

    setSavingRule(true);
    try {
      const nextRules: MarkerRules = structuredClone(config.markerRules);
      if (quickRuleType === 'chorus_tag') {
        if (!nextRules.chorusDefinitionMarkers.includes(trimmed)) {
          nextRules.chorusDefinitionMarkers.push(trimmed);
        }
      } else if (quickRuleType === 'chorus_repeat') {
        const pattern = compileSimplePattern(trimmed, quickRuleMode);
        if (pattern && !nextRules.chorusRepeatPatterns.includes(pattern)) {
          nextRules.chorusRepeatPatterns.push(pattern);
        }
      } else {
        const pattern = compileSimplePattern(
          trimmed,
          quickRuleMode === 'word_with_symbols' ? 'contains' : quickRuleMode
        );
        if (pattern && !nextRules.stripPatterns.includes(pattern)) {
          nextRules.stripPatterns.push(pattern);
        }
      }

      await onSaveConfig({ ...config, markerRules: nextRules });
      if (quickRuleType === 'strip_noise') {
        const { cleaned } = cleanLyricsWithRules(rawLyrics, nextRules);
        onChange(cleaned);
      }
      setQuickRuleText('');
      setShowQuickRule(false);
      notify(`Saved rule for "${trimmed}" (no regex needed)`);
    } finally {
      setSavingRule(false);
    }
  };

  const chorusPreviewCount =
    parsed?.sequence.filter((s) => s.type === 'chorus_ref').length ?? 0;
  const verseCount =
    parsed?.sequence.filter((s) => s.type === 'verse').length ?? 0;

  return (
    <div
      className="space-y-2"
      onPaste={handlePaste}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
          setImageDragActive(true);
        }
      }}
      onDragLeave={() => setImageDragActive(false)}
      onDrop={handleImageDrop}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs text-slate-300 font-medium">
          Amharic / Ge&apos;ez Lyrics &amp; አዝ Markers{' '}
          <span className="text-slate-500 font-normal">(optional — or paste image)</span>
        </label>
        <div className="flex items-center gap-3">
          {feedback && (
            <span className="text-[11px] text-emerald-300 inline-flex items-center gap-1">
              <Check className="w-3 h-3" />
              {feedback}
            </span>
          )}
          <label className="inline-flex items-center gap-1 text-xs text-sky-300 hover:text-sky-200 cursor-pointer">
            <ImagePlus className="w-3.5 h-3.5" />
            Paste / Upload Image
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                addImageFiles(files);
                e.target.value = '';
              }}
            />
          </label>
          {showLoadTxt && (
            <label className="inline-flex items-center gap-1 text-xs text-amber-300 hover:text-amber-200 cursor-pointer">
              <FileText className="w-3.5 h-3.5" />
              Load .txt
              <input
                type="file"
                accept=".txt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleLyricFile(f);
                }}
              />
            </label>
          )}
        </div>
      </div>

      {/* Pasted / Uploaded Lyric Image Strip */}
      {(attachedImages.length > 0 || extractingOcr || ocrError) && (
        <div className="rounded-lg border border-sky-800/60 bg-sky-950/30 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-sky-200">
              {extractingOcr ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
                  <span>Reading Amharic/Ge&apos;ez lyrics from image…</span>
                </>
              ) : (
                <span>
                  {attachedImages.length} lyric image
                  {attachedImages.length === 1 ? '' : 's'} attached
                </span>
              )}
            </div>
            {(extractingOcr || attachedImages.length > 0) && (
              <div className="flex items-center gap-1.5">
                {extractingOcr && (
                  <button
                    type="button"
                    onClick={cancelOcrExtraction}
                    className="px-2 py-1 rounded border border-rose-700/70 bg-rose-950/70 hover:bg-rose-900/80 text-[11px] font-medium text-rose-200"
                  >
                    Cancel
                  </button>
                )}
                {attachedImages.length > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={extractingOcr}
                      onClick={() =>
                        void runOcrExtraction(
                          attachedImages.map((i) => i.file),
                          true
                        )
                      }
                      className="px-2 py-1 rounded bg-sky-600/80 hover:bg-sky-500 disabled:opacity-40 text-[11px] font-medium text-white"
                    >
                      Re-extract All
                    </button>
                    <button
                      type="button"
                      disabled={extractingOcr}
                      onClick={clearAttachedImages}
                      className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-slate-800"
                      title="Clear attached images"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {attachedImages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachedImages.map((img) => (
                <div
                  key={img.id}
                  className="relative group w-16 h-16 rounded-md overflow-hidden border border-slate-700 bg-slate-950"
                >
                  <img
                    src={img.previewUrl}
                    alt={img.file.name}
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removeAttachedImage(img.id)}
                    className="absolute top-0.5 right-0.5 p-0.5 rounded bg-black/75 text-slate-200 hover:text-rose-300 opacity-0 group-hover:opacity-100 transition"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {ocrError && (
            <div className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-800/80 rounded px-2 py-1">
              {ocrError}
            </div>
          )}
        </div>
      )}

      {/* 1-Click Marker & Cleaning Toolbar */}
      <div className="rounded-lg border border-slate-800 bg-slate-950/90 p-2 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleChorusOnStanza}
            title="Tag the stanza under your cursor as the Chorus (❴አዝ❵), or remove its chorus tag"
            className="px-2.5 py-1 rounded-md bg-emerald-950/80 hover:bg-emerald-900/80 border border-emerald-700/70 text-emerald-200 text-xs font-medium inline-flex items-center gap-1 transition"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            Mark Stanza ❴አዝ❵
          </button>

          <button
            type="button"
            onClick={() => insertAtCursor('አዝ=====', true)}
            title="Insert an አዝ===== chorus repeat block at the cursor"
            className="px-2.5 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/50 text-amber-200 text-xs font-medium inline-flex items-center gap-1 transition"
          >
            <Repeat className="w-3.5 h-3.5 text-amber-400" />
            + Insert አዝ=====
          </button>

          <button
            type="button"
            onClick={handleCleanText}
            disabled={!rawLyrics.trim()}
            title="Strip @channels, dividers, invisible chars, and collapse extra spaces"
            className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-xs inline-flex items-center gap-1 transition"
          >
            <Wand2 className="w-3 h-3 text-sky-400" />
            Clean Telegram
          </button>

          <button
            type="button"
            onClick={handleCollapseRepeats}
            disabled={!rawLyrics.trim()}
            title="Replace duplicate pasted chorus stanzas with አዝ====="
            className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-xs inline-flex items-center gap-1 transition"
          >
            <Layers className="w-3 h-3 text-indigo-300" />
            Collapse Repeats
          </button>

          {config && onSaveConfig && (
            <button
              type="button"
              onClick={() => setShowQuickRule((v) => !v)}
              className={`ml-auto px-2 py-1 rounded-md border text-[11px] inline-flex items-center gap-1 transition ${
                showQuickRule
                  ? 'bg-sky-500/20 border-sky-500 text-sky-200'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-amber-300'
              }`}
            >
              <Plus className="w-3 h-3" />
              Quick Rule
              {showQuickRule ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-slate-500 mr-1">Insert tag:</span>
          {quickMarkers.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => insertAtCursor(m, false)}
              className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/50 text-slate-300 hover:text-amber-200 transition"
            >
              {m}
            </button>
          ))}
        </div>

        {showQuickRule && config && onSaveConfig && (
          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  ['chorus_repeat', 'New አዝ Repeat Word'],
                  ['chorus_tag', 'New Chorus Tag'],
                  ['strip_noise', 'Strip Watermark / Link'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setQuickRuleType(key);
                    setQuickRuleMode(
                      key === 'chorus_repeat' ? 'word_with_symbols' : 'contains'
                    );
                  }}
                  className={`px-2 py-0.5 rounded border transition ${
                    quickRuleType === key
                      ? 'bg-amber-500/20 border-amber-500 text-amber-200 font-medium'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={quickRuleText}
                onChange={(e) => setQuickRuleText(e.target.value)}
                placeholder={
                  quickRuleType === 'chorus_tag'
                    ? 'Type tag e.g. [አዝማች] or Chorus:'
                    : quickRuleType === 'chorus_repeat'
                      ? 'Type word e.g. አዝማች or ድገም'
                      : 'Type text to strip e.g. t.me/ or Join us'
                }
                className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-amber-500"
              />
              {quickRuleType !== 'chorus_tag' && (
                <select
                  value={quickRuleMode}
                  onChange={(e) =>
                    setQuickRuleMode(e.target.value as SimplePatternMode)
                  }
                  className="px-2 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-200"
                >
                  {quickRuleType === 'chorus_repeat' && (
                    <option value="word_with_symbols">Word (+ optional ===)</option>
                  )}
                  <option value="exact">Exact line</option>
                  <option value="starts_with">Starts with</option>
                  <option value="contains">Contains</option>
                </select>
              )}
              <button
                type="button"
                disabled={savingRule || !quickRuleText.trim()}
                onClick={() => void handleSaveQuickRule()}
                className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs"
              >
                {savingRule ? 'Saving…' : 'Save Rule'}
              </button>
            </div>
          </div>
        )}
      </div>

      <textarea
        ref={textareaRef}
        rows={rows}
        value={rawLyrics}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Paste lyrics text, press Ctrl+V with a lyric image, drop an image here, or leave blank to auto-transcribe from audio…"
        className={`w-full px-3 py-2 text-sm rounded-lg bg-slate-950 border text-slate-100 focus:outline-none focus:border-amber-500 leading-relaxed transition ${
          imageDragActive ? 'border-sky-400 ring-2 ring-sky-500/30' : 'border-slate-700'
        }`}
      />

      {parsed && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex flex-wrap gap-3">
              <span>
                Chorus:{' '}
                <strong className="text-emerald-300">
                  {parsed.chorusStanza
                    ? `${parsed.chorusStanza.length} lines (${parsed.chorusInferred ? 'inferred stanza 1' : 'explicit'})`
                    : 'none'}
                </strong>
              </span>
              <span>
                Verses: <strong className="text-slate-200">{verseCount}</strong>
              </span>
              <span>
                አዝ repeats:{' '}
                <strong className="text-amber-300">{chorusPreviewCount}</strong>
              </span>
              {parsed.strippedLines.length > 0 && (
                <span>
                  Stripped:{' '}
                  <strong className="text-rose-300">
                    {parsed.strippedLines.length}
                  </strong>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowStructure((v) => !v)}
              className={`px-2 py-0.5 rounded border inline-flex items-center gap-1 transition ${
                showStructure
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-amber-300'
              }`}
            >
              <Eye className="w-3 h-3" />
              {showStructure ? 'Hide Structure' : 'Visual Structure'}
            </button>
          </div>

          {showStructure && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
              <ParsedStructureView
                parsed={parsed}
                onMakeChorusExplicit={
                  parsed.chorusInferred
                    ? () => {
                        const result = toggleChorusMarkerAtPosition(
                          rawLyrics,
                          0,
                          markerRules.chorusDefinitionMarkers[0] || '❴አዝ❵',
                          markerRules.chorusDefinitionMarkers
                        );
                        onChange(result.text);
                        notify('Tagged Stanza 1 explicitly with ❴አዝ❵');
                      }
                    : undefined
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
