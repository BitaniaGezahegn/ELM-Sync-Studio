import { Code2, FlaskConical, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  compileSimplePattern,
  describePatternHuman,
  parseRawLyrics,
  type SimplePatternMode,
} from '../../../shared/lyricParser.js';
import type {
  AlignerModel,
  AppConfig,
  AppVersionInfo,
  ParsedLyrics,
} from '../../../shared/types.js';
import { AiModelSelect } from './AiModelSelect.js';
import { ParsedStructureView } from './ParsedStructureView.js';

interface SettingsDrawerProps {
  open: boolean;
  config: AppConfig | null;
  versionInfo: AppVersionInfo;
  onClose: () => void;
  onSave: (config: AppConfig) => Promise<void>;
}

const SAMPLE_TEST_LYRICS = `ፈተናው ወጅብ ቢበዛ
አይተናል ህዝቡን ሲያበዛ
እግዚአብሔር መች ይተወናል  ❴አዝ❵

ፍቅር ነው የናርዶስ ሽቶ

    አዝ=====`;

const CHORUS_DEF_PRESETS = ['❴አዝ❵', '[አዝ]', '(አዝ)', 'አዝማች', '[አዝማች]', 'Chorus:'];

const CHORUS_REPEAT_PRESETS: Array<{ label: string; pattern: string }> = [
  { label: 'አዝ (with === / ---)', pattern: '^አዝ[=\\-_\\s]*$' },
  { label: 'አዝማች (with === / ---)', pattern: '^አዝማች[=\\-_.*~\\s]*$' },
  { label: '[አዝ] repeat line', pattern: '^\\[አዝ\\]$' },
  { label: '(አዝ) repeat line', pattern: '^\\(አዝ\\)$' },
  { label: 'ድገም (with ===)', pattern: '^ድገም[=\\-_.*~\\s]*$' },
];

const STRIP_NOISE_PRESETS: Array<{ label: string; pattern: string }> = [
  { label: 'Telegram @handles', pattern: '^@[A-Za-z0-9_]+$' },
  { label: 'Divider lines (=== / ---)', pattern: '^[=\\-_]{3,}$' },
  { label: 't.me/ links', pattern: 't\\.me/' },
  { label: 'https:// links', pattern: 'https://' },
  { label: 'http:// links', pattern: 'http://' },
];

export function SettingsDrawer({
  open,
  config,
  versionInfo,
  onClose,
  onSave,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<AppConfig | null>(config);
  const [newDefMarker, setNewDefMarker] = useState('');

  const [newRepeatText, setNewRepeatText] = useState('');
  const [newRepeatMode, setNewRepeatMode] =
    useState<SimplePatternMode>('word_with_symbols');

  const [newStripText, setNewStripText] = useState('');
  const [newStripMode, setNewStripMode] =
    useState<SimplePatternMode>('contains');

  const [advancedRegexMode, setAdvancedRegexMode] = useState(false);
  const [customOpenRouterSlug, setCustomOpenRouterSlug] = useState('');
  const [showTestJson, setShowTestJson] = useState(false);
  const [sampleInput, setSampleInput] = useState(SAMPLE_TEST_LYRICS);
  const [testResult, setTestResult] = useState<ParsedLyrics | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (config && open) {
      setDraft(structuredClone(config));
      setTestResult(parseRawLyrics(sampleInput, config.markerRules));
    }
  }, [config, open]);

  if (!open || !draft) return null;

  const handleTest = () => {
    setTestResult(parseRawLyrics(sampleInput, draft.markerRules));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const addDefMarker = (marker: string) => {
    const trimmed = marker.trim();
    if (!trimmed) return;
    if (draft.markerRules.chorusDefinitionMarkers.includes(trimmed)) return;
    setDraft({
      ...draft,
      markerRules: {
        ...draft.markerRules,
        chorusDefinitionMarkers: [
          ...draft.markerRules.chorusDefinitionMarkers,
          trimmed,
        ],
      },
    });
  };

  const addRepeatPattern = (pattern: string) => {
    const trimmed = pattern.trim();
    if (!trimmed) return;
    if (draft.markerRules.chorusRepeatPatterns.includes(trimmed)) return;
    setDraft({
      ...draft,
      markerRules: {
        ...draft.markerRules,
        chorusRepeatPatterns: [...draft.markerRules.chorusRepeatPatterns, trimmed],
      },
    });
  };

  const addStripPattern = (pattern: string) => {
    const trimmed = pattern.trim();
    if (!trimmed) return;
    if (draft.markerRules.stripPatterns.includes(trimmed)) return;
    setDraft({
      ...draft,
      markerRules: {
        ...draft.markerRules,
        stripPatterns: [...draft.markerRules.stripPatterns, trimmed],
      },
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-xl bg-slate-900 border-l border-slate-700 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Studio Settings &amp; Marker Rules
            </h2>
            <p className="text-xs text-slate-400 flex items-center gap-2">
              <span>Saved locally in ./workspace/config.json</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300">
                v{versionInfo.version}
                {versionInfo.commit ? ` · ${versionInfo.commit}` : ''}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* AI & Rate-Limit Settings */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Gemini Models &amp; Queue Pacing
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Alignment Model
                </label>
                <AiModelSelect
                  value={draft.alignerModel}
                  hasOpenRouterKey={versionInfo?.hasOpenRouterKey ?? true}
                  onChange={(model: AlignerModel) =>
                    setDraft({
                      ...draft,
                      alignerModel: model,
                    })
                  }
                  className="w-full"
                />
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    type="text"
                    value={customOpenRouterSlug}
                    onChange={(e) => setCustomOpenRouterSlug(e.target.value)}
                    placeholder="Custom OpenRouter ID e.g. qwen/qwen3-32b:free"
                    className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded bg-slate-950 border border-slate-800 text-slate-200"
                  />
                  <button
                    type="button"
                    disabled={!customOpenRouterSlug.trim()}
                    onClick={() => {
                      const raw = customOpenRouterSlug.trim().replace(/^openrouter:/, '');
                      if (!raw) return;
                      setDraft({
                        ...draft,
                        alignerModel: `openrouter:${raw}`,
                      });
                      setCustomOpenRouterSlug('');
                    }}
                    className="px-2 py-1 text-[11px] rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-amber-300"
                  >
                    Use
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Image OCR Model
                </label>
                <select
                  value={draft.ocrModel ?? 'gemini-4-hydrogen'}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ocrModel: e.target.value as AppConfig['ocrModel'],
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                >
                  <option value="gemini-4-hydrogen">
                    gemini-4-hydrogen (Smartest OCR)
                  </option>
                  <option value="gemini-3.8-flash">
                    gemini-3.8-flash (Fast &amp; Smart)
                  </option>
                  <option value="gemini-3.7-flash">gemini-3.7-flash</option>
                  <option value="gemini-3.5-flash-lite">
                    gemini-3.5-flash-lite (Basic)
                  </option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Thinking Level
                </label>
                <select
                  value={draft.thinkingLevel}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      thinkingLevel: e.target.value as AppConfig['thinkingLevel'],
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                >
                  <option value="low">low (Fast — Recommended)</option>
                  <option value="medium">medium (Deep Thinking — Slower)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Max Words / Line
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={draft.maxWordsPerLine}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      maxWordsPerLine: Math.max(1, Number(e.target.value) || 6),
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Rate-Limit Cooldown (ms)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={draft.rateLimitDelayMs}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      rateLimitDelayMs: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Optional Interlude / Channel Tag
                </label>
                <input
                  type="text"
                  value={draft.interludeTag}
                  onChange={(e) => setDraft({ ...draft, interludeTag: e.target.value })}
                  placeholder="Blank = off (e.g. @EthioLyricsMedia)"
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Interlude Gap Threshold (ms)
                </label>
                <input
                  type="number"
                  min={2000}
                  step={500}
                  value={draft.interludeGapThresholdMs}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      interludeGapThresholdMs: Math.max(2000, Number(e.target.value) || 7000),
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={draft.includeMusicSymbolsDefault}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    includeMusicSymbolsDefault: e.target.checked,
                  })
                }
                className="accent-amber-500"
              />
              Wrap ELM header with ♪ symbols by default
            </label>
          </section>

          {/* Custom Marker Rules (No Regex Required!) */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Amharic Lyric Parser &amp; አዝ Marker Rules
              </h3>
              <button
                type="button"
                onClick={() => setAdvancedRegexMode((v) => !v)}
                className={`px-2 py-0.5 rounded border text-[11px] inline-flex items-center gap-1 transition ${
                  advancedRegexMode
                    ? 'bg-sky-500/20 border-sky-500 text-sky-200'
                    : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Code2 className="w-3 h-3" />
                {advancedRegexMode ? 'Regex Mode On' : 'Advanced Regex'}
              </button>
            </div>

            {/* Chorus Definition Markers */}
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300 font-medium">
                Chorus Definition Tags (marks which stanza is the Chorus)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {draft.markerRules.chorusDefinitionMarkers.map((m, idx) => (
                  <span
                    key={`${m}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-950/60 border border-emerald-700/60 text-xs text-emerald-200"
                  >
                    {m}
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          markerRules: {
                            ...draft.markerRules,
                            chorusDefinitionMarkers:
                              draft.markerRules.chorusDefinitionMarkers.filter(
                                (_, i) => i !== idx
                              ),
                          },
                        })
                      }
                      className="text-emerald-300/70 hover:text-rose-300"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-1 text-[11px]">
                <span className="text-slate-500 mr-1">Quick add:</span>
                {CHORUS_DEF_PRESETS.filter(
                  (p) => !draft.markerRules.chorusDefinitionMarkers.includes(p)
                ).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => addDefMarker(preset)}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDefMarker}
                  onChange={(e) => setNewDefMarker(e.target.value)}
                  placeholder="Type any chorus tag e.g. [አዝማች]"
                  className="flex-1 px-2.5 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    addDefMarker(newDefMarker);
                    setNewDefMarker('');
                  }}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-amber-300 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>

            {/* Chorus Repeat Placeholders (Simple Text Builder) */}
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300 font-medium">
                Chorus Repeat Placeholders (lines like አዝ===== that expand the Chorus)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {draft.markerRules.chorusRepeatPatterns.map((p, idx) => {
                  const desc = describePatternHuman(p);
                  return (
                    <span
                      key={`${p}-${idx}`}
                      title={p}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs text-sky-200 ${
                        advancedRegexMode || desc.isCustomRegex ? 'font-mono' : ''
                      }`}
                    >
                      {advancedRegexMode ? p : desc.label}
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            markerRules: {
                              ...draft.markerRules,
                              chorusRepeatPatterns:
                                draft.markerRules.chorusRepeatPatterns.filter(
                                  (_, i) => i !== idx
                                ),
                            },
                          })
                        }
                        className="text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-1 text-[11px]">
                <span className="text-slate-500 mr-1">Quick add:</span>
                {CHORUS_REPEAT_PRESETS.filter(
                  (p) => !draft.markerRules.chorusRepeatPatterns.includes(p.pattern)
                ).map((preset) => (
                  <button
                    key={preset.pattern}
                    type="button"
                    onClick={() => addRepeatPattern(preset.pattern)}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newRepeatText}
                  onChange={(e) => setNewRepeatText(e.target.value)}
                  placeholder={
                    advancedRegexMode
                      ? 'Regex e.g. ^አዝማች[=\\s]*$'
                      : 'Type repeat word e.g. አዝማች or ድገም'
                  }
                  className={`flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-slate-100 ${
                    advancedRegexMode ? 'font-mono' : ''
                  }`}
                />
                {!advancedRegexMode && (
                  <select
                    value={newRepeatMode}
                    onChange={(e) =>
                      setNewRepeatMode(e.target.value as SimplePatternMode)
                    }
                    className="px-2 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-slate-200"
                  >
                    <option value="word_with_symbols">Word (+ optional ===)</option>
                    <option value="exact">Exact line</option>
                    <option value="starts_with">Starts with</option>
                    <option value="contains">Contains</option>
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const pat = advancedRegexMode
                      ? newRepeatText.trim()
                      : compileSimplePattern(newRepeatText, newRepeatMode);
                    addRepeatPattern(pat);
                    setNewRepeatText('');
                  }}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-amber-300 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>

            {/* Strip Noise / Watermarks (Simple Text Builder) */}
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300 font-medium">
                Noise / Watermark Lines to Strip
              </label>
              <div className="flex flex-wrap gap-1.5">
                {draft.markerRules.stripPatterns.map((p, idx) => {
                  const desc = describePatternHuman(p);
                  return (
                    <span
                      key={`${p}-${idx}`}
                      title={p}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs text-slate-200 ${
                        advancedRegexMode || desc.isCustomRegex ? 'font-mono' : ''
                      }`}
                    >
                      {advancedRegexMode ? p : desc.label}
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            markerRules: {
                              ...draft.markerRules,
                              stripPatterns: draft.markerRules.stripPatterns.filter(
                                (_, i) => i !== idx
                              ),
                            },
                          })
                        }
                        className="text-slate-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-1 text-[11px]">
                <span className="text-slate-500 mr-1">Quick add:</span>
                {STRIP_NOISE_PRESETS.filter(
                  (p) => !draft.markerRules.stripPatterns.includes(p.pattern)
                ).map((preset) => (
                  <button
                    key={preset.pattern}
                    type="button"
                    onClick={() => addStripPattern(preset.pattern)}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-rose-200 border border-slate-700"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newStripText}
                  onChange={(e) => setNewStripText(e.target.value)}
                  placeholder={
                    advancedRegexMode
                      ? 'Regex e.g. ^t\\.me/'
                      : 'Type text/link to strip e.g. Join @channel'
                  }
                  className={`flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-slate-100 ${
                    advancedRegexMode ? 'font-mono' : ''
                  }`}
                />
                {!advancedRegexMode && (
                  <select
                    value={newStripMode}
                    onChange={(e) =>
                      setNewStripMode(e.target.value as SimplePatternMode)
                    }
                    className="px-2 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-slate-200"
                  >
                    <option value="contains">Contains</option>
                    <option value="starts_with">Starts with</option>
                    <option value="exact">Exact line</option>
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const pat = advancedRegexMode
                      ? newStripText.trim()
                      : compileSimplePattern(newStripText, newStripMode);
                    addStripPattern(pat);
                    setNewStripText('');
                  }}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-amber-300 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>

            <div className="space-y-2 text-xs text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.markerRules.stripInvisibleChars}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      markerRules: {
                        ...draft.markerRules,
                        stripInvisibleChars: e.target.checked,
                      },
                    })
                  }
                  className="accent-amber-500"
                />
                Strip invisible Unicode &amp; NBSP characters
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.markerRules.collapseMultiSpaces}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      markerRules: {
                        ...draft.markerRules,
                        collapseMultiSpaces: e.target.checked,
                      },
                    })
                  }
                  className="accent-amber-500"
                />
                Collapse accidental extra spaces to single space
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.markerRules.stripEthiopicPunctuation}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      markerRules: {
                        ...draft.markerRules,
                        stripEthiopicPunctuation: e.target.checked,
                      },
                    })
                  }
                  className="accent-amber-500"
                />
                Strip Ethiopic punctuation (። ፣ ፤)
              </label>
            </div>
          </section>

          {/* Live Marker Tester */}
          <section className="space-y-2 border-t border-slate-800 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">
                Test Parser Rules Live
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowTestJson((v) => !v)}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                >
                  {showTestJson ? 'Visual View' : 'JSON'}
                </button>
                <button
                  type="button"
                  onClick={handleTest}
                  className="px-2.5 py-1 rounded bg-sky-600/80 hover:bg-sky-500 text-xs text-white inline-flex items-center gap-1"
                >
                  <FlaskConical className="w-3.5 h-3.5" /> Run Test
                </button>
              </div>
            </div>
            <textarea
              rows={4}
              value={sampleInput}
              onChange={(e) => setSampleInput(e.target.value)}
              className="w-full p-2 text-xs rounded bg-slate-950 border border-slate-800 text-slate-200"
            />
            {testResult &&
              (showTestJson ? (
                <pre className="p-2.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-emerald-300 overflow-x-auto max-h-48">
                  {JSON.stringify(
                    {
                      chorusInferred: testResult.chorusInferred,
                      chorusStanza: testResult.chorusStanza,
                      sequence: testResult.sequence,
                      strippedLines: testResult.strippedLines,
                    },
                    null,
                    2
                  )}
                </pre>
              ) : (
                <ParsedStructureView parsed={testResult} />
              ))}
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950"
          >
            {saving ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
