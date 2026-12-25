import { FileAudio, Rocket, Sparkles, Upload, X } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import type { AppConfig, MarkerRules } from '../../../shared/types.js';
import { AiNoteComposer } from './AiNoteComposer.js';
import { LyricsEditorPanel } from './LyricsEditorPanel.js';

interface AddHymnModalProps {
  open: boolean;
  defaultIncludeMusicSymbols: boolean;
  markerRules: MarkerRules;
  config: AppConfig;
  onSaveConfig: (nextConfig: AppConfig) => Promise<void>;
  onClose: () => void;
  onSubmit: (payload: {
    audioFile: File;
    title: string;
    artist: string;
    rawLyrics: string;
    aiNote?: string;
    includeMusicSymbols: boolean;
    released: boolean;
  }) => Promise<void>;
}

function splitTitleArtist(fileName: string): { title: string; artist: string } {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '').trim();
  const sep = withoutExt.indexOf(' - ');
  if (sep !== -1) {
    return {
      title: withoutExt.slice(0, sep).trim() || withoutExt,
      artist: withoutExt.slice(sep + 3).trim(),
    };
  }
  return { title: withoutExt, artist: '' };
}

export function AddHymnModal({
  open,
  defaultIncludeMusicSymbols,
  markerRules,
  config,
  onSaveConfig,
  onClose,
  onSubmit,
}: AddHymnModalProps) {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [rawLyrics, setRawLyrics] = useState('');
  const [aiNote, setAiNote] = useState('');
  const [includeMusicSymbols, setIncludeMusicSymbols] = useState(
    defaultIncludeMusicSymbols
  );
  const [released, setReleased] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [ocrTitleSuggestion, setOcrTitleSuggestion] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setIncludeMusicSymbols(defaultIncludeMusicSymbols);
  }, [open, defaultIncludeMusicSymbols]);

  if (!open) return null;

  const handleSelectAudio = (file: File) => {
    setAudioFile(file);
    const parsed = splitTitleArtist(file.name);
    if (!title.trim()) setTitle(parsed.title);
    if (!artist.trim()) setArtist(parsed.artist);
    setError(null);
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleSelectAudio(file);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!audioFile) {
      setError('Please select an audio file.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        audioFile,
        title: title.trim() || splitTitleArtist(audioFile.name).title,
        artist: artist.trim(),
        rawLyrics,
        aiNote: aiNote.trim() || undefined,
        includeMusicSymbols,
        released,
      });
      setAudioFile(null);
      setTitle('');
      setArtist('');
      setRawLyrics('');
      setAiNote('');
      setReleased(false);
      setOcrTitleSuggestion(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col max-h-[95dvh] sm:max-h-[92vh]">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">
            Add Mezmur to Sync Queue
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-3.5 sm:p-5 space-y-4 overflow-y-auto">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`block border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition ${
              dragActive
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-700 hover:border-slate-500 bg-slate-950/60'
            }`}
          >
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleSelectAudio(file);
              }}
            />
            {audioFile ? (
              <div className="flex items-center justify-center gap-2 text-sm text-emerald-300">
                <FileAudio className="w-5 h-5" />
                <span className="font-medium">{audioFile.name}</span>
                <span className="text-xs text-slate-400">
                  ({(audioFile.size / (1024 * 1024)).toFixed(2)} MB)
                </span>
              </div>
            ) : (
              <div className="space-y-1 text-slate-400">
                <Upload className="w-6 h-6 mx-auto text-amber-400" />
                <p className="text-sm text-slate-200">
                  Drop mezmur audio here or click to browse
                </p>
                <p className="text-xs text-slate-500">
                  MP3, M4A, WAV, FLAC, OGG — auto-parses &quot;Title - Artist&quot;
                </p>
              </div>
            )}
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Mezmur Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. በስምህ ታምኛለው"
                className="w-full px-3 py-2 text-sm rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Artist / Zemari (optional)
              </label>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="e.g. ዘማሪት ጽጌረዳ ጥላሁን"
                className="w-full px-3 py-2 text-sm rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeMusicSymbols}
                  onChange={(e) => setIncludeMusicSymbols(e.target.checked)}
                  className="rounded border-slate-600 accent-amber-500"
                />
                Wrap ELM header with ♪ symbols
              </label>

              <button
                type="button"
                onClick={() => setReleased((v) => !v)}
                className={`px-2.5 py-1 rounded-md border inline-flex items-center gap-1.5 transition ${
                  released
                    ? 'bg-teal-950/70 border-teal-600/80 text-teal-200'
                    : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Rocket className="w-3.5 h-3.5" />
                {released ? 'Marked Released' : 'Not Released'}
              </button>
            </div>

            <code className="text-amber-300/90 bg-slate-950 px-2 py-1 rounded border border-slate-800 truncate max-w-full sm:max-w-xs">
              [00:00.00]
              {includeMusicSymbols ? '♪ ' : ''}
              {title.trim() || 'Title'}
              {artist.trim() ? ` - ${artist.trim()}` : ''}
              {includeMusicSymbols ? ' ♪' : ''}
            </code>
          </div>

          <LyricsEditorPanel
            rawLyrics={rawLyrics}
            onChange={setRawLyrics}
            markerRules={markerRules}
            config={config}
            onSaveConfig={onSaveConfig}
            onExtractedMetadata={(meta) => {
              if (meta.artist && !artist.trim()) {
                setArtist(meta.artist);
              }
              if (meta.title) {
                if (!title.trim()) {
                  setTitle(meta.title);
                } else if (meta.title !== title.trim()) {
                  setOcrTitleSuggestion(meta.title);
                }
              }
            }}
            rows={8}
          />

          {ocrTitleSuggestion && ocrTitleSuggestion !== title.trim() && (
            <div className="flex items-center justify-between gap-2 text-xs rounded-lg border border-sky-800/70 bg-sky-950/30 px-3 py-1.5 text-sky-200">
              <span>
                Image title detected: <strong>{ocrTitleSuggestion}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setTitle(ocrTitleSuggestion);
                  setOcrTitleSuggestion(null);
                }}
                className="px-2 py-0.5 rounded bg-sky-600/80 hover:bg-sky-500 text-white text-[11px] font-medium"
              >
                Use Title
              </button>
            </div>
          )}

          {!rawLyrics.trim() && (
            <div className="flex items-center gap-2 text-xs rounded-lg border border-amber-700/50 bg-amber-950/30 px-3 py-2 text-amber-200/90">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>No-Lyrics Mode:</strong> You can queue without text—Gemini will
                auto-transcribe and segment lines directly from the audio.
              </span>
            </div>
          )}

          <AiNoteComposer value={aiNote} onChange={setAiNote} compact />

          {error && (
            <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-800 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-50"
            >
              {submitting
                ? 'Uploading…'
                : rawLyrics.trim()
                  ? 'Queue for Sync'
                  : 'Queue Auto-Transcribe'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
