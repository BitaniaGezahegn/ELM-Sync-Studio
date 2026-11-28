import { FlaskConical, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppConfig, ParsedLyrics } from '../../../shared/types.js';
import { testParseLyrics } from '../api.js';

interface SettingsDrawerProps {
  open: boolean;
  config: AppConfig | null;
  onClose: () => void;
  onSave: (config: AppConfig) => Promise<void>;
}

const SAMPLE_TEST_LYRICS = `ፈተናው ወጅብ ቢበዛ
አይተናል ህዝቡን ሲያበዛ
እግዚአብሔር መች ይተወናል  ❴አዝ❵

ፍቅር ነው የናርዶስ ሽቶ

    አዝ=====`;

export function SettingsDrawer({
  open,
  config,
  onClose,
  onSave,
}: SettingsDrawerProps) {
  const [draft, setDraft] = useState<AppConfig | null>(config);
  const [newDefMarker, setNewDefMarker] = useState('');
  const [newRepeatPattern, setNewRepeatPattern] = useState('');
  const [newStripPattern, setNewStripPattern] = useState('');
  const [sampleInput, setSampleInput] = useState(SAMPLE_TEST_LYRICS);
  const [testResult, setTestResult] = useState<ParsedLyrics | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (config && open) {
      setDraft(structuredClone(config));
    }
  }, [config, open]);

  if (!open || !draft) return null;

  const handleTest = async () => {
    const res = await testParseLyrics(sampleInput, draft.markerRules);
    setTestResult(res);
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

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-xl bg-slate-900 border-l border-slate-700 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Studio Settings & Marker Rules
            </h2>
            <p className="text-xs text-slate-400">
              Saved locally in ./workspace/config.json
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

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* AI & Rate-Limit Settings */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Gemini Models & Queue Pacing
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Alignment Model
                </label>
                <select
                  value={draft.alignerModel}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      alignerModel: e.target.value as AppConfig['alignerModel'],
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-slate-950 border border-slate-700 text-slate-100"
                >
                  <option value="gemini-3.8-flash">gemini-3.8-flash (Best)</option>
                  <option value="gemini-3.5-flash-lite">
                    gemini-3.5-flash-lite (High Free Quota)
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
                  <option value="medium">medium (Recommended)</option>
                  <option value="low">low (Faster)</option>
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

            <div className="grid grid-cols-2 gap-3 pt-1">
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
          </section>

          {/* Custom Marker Rules */}
          <section className="space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Amharic Lyric Parser & Marker Rules
            </h3>

            {/* Chorus Definition Markers */}
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300 font-medium">
                Chorus Definition Markers
              </label>
              <div className="flex flex-wrap gap-1.5">
                {draft.markerRules.chorusDefinitionMarkers.map((m, idx) => (
                  <span
                    key={`${m}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs text-slate-200"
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
                      className="text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDefMarker}
                  onChange={(e) => setNewDefMarker(e.target.value)}
                  placeholder="Add marker e.g. [አዝማች]"
                  className="flex-1 px-2.5 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newDefMarker.trim()) return;
                    setDraft({
                      ...draft,
                      markerRules: {
                        ...draft.markerRules,
                        chorusDefinitionMarkers: [
                          ...draft.markerRules.chorusDefinitionMarkers,
                          newDefMarker.trim(),
                        ],
                      },
                    });
                    setNewDefMarker('');
                  }}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-amber-300 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>

            {/* Chorus Repeat Regex Patterns */}
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300 font-medium">
                Chorus Repeat Placeholder Regexes
              </label>
              <div className="flex flex-wrap gap-1.5">
                {draft.markerRules.chorusRepeatPatterns.map((p, idx) => (
                  <span
                    key={`${p}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs font-mono text-sky-200"
                  >
                    {p}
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
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newRepeatPattern}
                  onChange={(e) => setNewRepeatPattern(e.target.value)}
                  placeholder="Add regex e.g. ^አዝማች[=\s]*$"
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded bg-slate-950 border border-slate-700 text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newRepeatPattern.trim()) return;
                    setDraft({
                      ...draft,
                      markerRules: {
                        ...draft.markerRules,
                        chorusRepeatPatterns: [
                          ...draft.markerRules.chorusRepeatPatterns,
                          newRepeatPattern.trim(),
                        ],
                      },
                    });
                    setNewRepeatPattern('');
                  }}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-amber-300 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>

            {/* Strip Noise Regex Patterns */}
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-300 font-medium">
                Noise / Watermark Strip Regexes
              </label>
              <div className="flex flex-wrap gap-1.5">
                {draft.markerRules.stripPatterns.map((p, idx) => (
                  <span
                    key={`${p}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs font-mono text-slate-200"
                  >
                    {p}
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
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newStripPattern}
                  onChange={(e) => setNewStripPattern(e.target.value)}
                  placeholder="Add strip regex e.g. ^t\.me/"
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded bg-slate-950 border border-slate-700 text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newStripPattern.trim()) return;
                    setDraft({
                      ...draft,
                      markerRules: {
                        ...draft.markerRules,
                        stripPatterns: [
                          ...draft.markerRules.stripPatterns,
                          newStripPattern.trim(),
                        ],
                      },
                    });
                    setNewStripPattern('');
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
                Strip invisible Unicode & NBSP characters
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
              <button
                type="button"
                onClick={() => void handleTest()}
                className="px-2.5 py-1 rounded bg-sky-600/80 hover:bg-sky-500 text-xs text-white inline-flex items-center gap-1"
              >
                <FlaskConical className="w-3.5 h-3.5" /> Run Test
              </button>
            </div>
            <textarea
              rows={4}
              value={sampleInput}
              onChange={(e) => setSampleInput(e.target.value)}
              className="w-full p-2 text-xs rounded bg-slate-950 border border-slate-800 text-slate-200"
            />
            {testResult && (
              <pre className="p-2.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-emerald-300 overflow-x-auto max-h-40">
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
            )}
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
