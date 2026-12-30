import { Check, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { formatElmLrc } from '../../../shared/lrcFormatter.js';
import type { HymnItem } from '../../../shared/types.js';

interface ExportMenuProps {
  hymn: HymnItem;
}

export function ExportMenu({ hymn }: ExportMenuProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const content = formatElmLrc({
      title: hymn.title,
      artist: hymn.artist,
      includeMusicSymbols: hymn.includeMusicSymbols,
      lines: hymn.lines,
      globalOffsetMs: hymn.globalOffsetMs,
      driftMs: hymn.driftMs,
      durationMs: hymn.audioDurationMs,
    });
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={handleCopy}
        disabled={hymn.lines.length === 0}
        className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 inline-flex items-center gap-1.5 transition"
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            Copied
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5" />
            Copy .lrc
          </>
        )}
      </button>
      <a
        href={`/api/hymns/${hymn.id}/export`}
        className={`px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs inline-flex items-center gap-1.5 transition ${
          hymn.lines.length === 0 ? 'opacity-40 pointer-events-none' : ''
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        Download .lrc
      </a>
    </div>
  );
}
