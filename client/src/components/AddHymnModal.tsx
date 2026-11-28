import { FileAudio, FileText, Upload, X } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import type { MarkerRules, ParsedLyrics } from '../../../shared/types.js';
import { testParseLyrics } from '../api.js';

interface AddHymnModalProps {
  open: boolean;
  defaultIncludeMusicSymbols: boolean;
  markerRules: MarkerRules;
  onClose: () => void;
  onSubmit: (payload: {
    audioFile: File;
    title: string;
    artist: string;
    rawLyrics: string;
    includeMusicSymbols: boolean;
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
  onClose,
  onSubmit,
}: AddHymnModalProps) {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [rawLyrics, setRawLyrics] = useState('');
  const [includeMusicSymbols, setIncludeMusicSymbols] = useState(
    defaultIncludeMusicSymbols
  );
  const [parsedPreview, setParsedPreview] = useState<ParsedLyrics | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (!open) return;
    setIncludeMusicSymbols(defaultIncludeMusicSymbols);
  }, [open, defaultIncludeMusicSymbols]);

  useEffect(() => {
    if (!rawLyrics.trim()) {
      setParsedPreview(null);
      return;
    }
    const timer = setTimeout(() => {
      void testParseLyrics(rawLyrics, markerRules)
        .then(setParsedPreview)
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [rawLyrics, markerRules]);

  if (!open) return null;

  const handleSelectAudio = (file: File) => {
    setAudioFile(file);
    const parsed = splitTitleArtist(file.name);
    setTitle(parsed.title);
    setArtist(parsed.artist);
    setError(null);
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleSelectAudio(file);
  };

  const handleLyricFile = async (file: File) => {
    const text = await file.text();
    setRawLyrics(text);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!audioFile) {
      setError('Please select an audio file.');
      return;
    }
    if (!rawLyrics.trim()) {
      setError('Please paste or upload the Amharic/Ge\'ez lyric sheet.');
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
        includeMusicSymbols,
      });
      setAudioFile(null);
      setTitle('');
      setArtist('');
      setRawLyrics('');
      setParsedPreview(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setSubmitting(false);
    }
  };

  const chorusPreviewCount =
    parsedPreview?.sequence.filter((s) => s.type === 'chorus_ref').length ?? 0;
  const verseCount =
    parsedPreview?.sequence.filter((s) => s.type === 'verse').length ?? 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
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

        <form onSubmit={handleFormSubmit} className="p-5 space-y-4 overflow-y-auto">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`block border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition ${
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

          <div className="flex items-center justify-between text-xs">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeMusicSymbols}
                onChange={(e) => setIncludeMusicSymbols(e.target.checked)}
                className="rounded border-slate-600 accent-amber-500"
              />
              Wrap ELM header with ♪ symbols
            </label>
            <code className="text-amber-300/90 bg-slate-950 px-2 py-1 rounded border border-slate-800 truncate max-w-xs">
              [00:00.00]
              {includeMusicSymbols ? '♪ ' : ''}
              {title.trim() || 'Title'}
              {artist.trim() ? ` - ${artist.trim()}` : ''}
              {includeMusicSymbols ? ' ♪' : ''}
            </code>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-slate-400">
                Raw Telegram Amharic / Ge&apos;ez Lyrics
              </label>
              <label className="inline-flex items-center gap-1 text-xs text-amber-300 hover:text-amber-200 cursor-pointer">
                <FileText className="w-3.5 h-3.5" />
                Load .txt file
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
            </div>
            <textarea
              rows={8}
              value={rawLyrics}
              onChange={(e) => setRawLyrics(e.target.value)}
              placeholder="Paste raw Telegram lyrics here (including ❴አዝ❵, አዝ=====, etc.)…"
              className="w-full px-3 py-2 text-sm rounded-lg bg-slate-950 border border-slate-700 text-slate-100 focus:outline-none focus:border-amber-500 leading-relaxed"
            />
            {parsedPreview && (
              <div className="mt-1.5 text-[11px] text-slate-400 flex flex-wrap gap-3">
                <span>
                  Chorus:{' '}
                  <strong className="text-emerald-300">
                    {parsedPreview.chorusStanza
                      ? `${parsedPreview.chorusStanza.length} lines (${parsedPreview.chorusInferred ? 'inferred stanza 1' : 'explicit marker'})`
                      : 'none'}
                  </strong>
                </span>
                <span>
                  Stanzas: <strong className="text-slate-200">{verseCount}</strong>
                </span>
                <span>
                  አዝ placeholders: <strong className="text-amber-300">{chorusPreviewCount}</strong>
                </span>
              </div>
            )}
          </div>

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
              {submitting ? 'Uploading…' : 'Queue for Sync'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
