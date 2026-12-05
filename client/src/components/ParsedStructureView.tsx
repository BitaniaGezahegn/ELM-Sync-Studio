import { Repeat, Sparkles, Tag, Trash2 } from 'lucide-react';
import type { ParsedLyrics } from '../../../shared/types.js';

interface ParsedStructureViewProps {
  parsed: ParsedLyrics;
  onMakeChorusExplicit?: () => void;
}

export function ParsedStructureView({
  parsed,
  onMakeChorusExplicit,
}: ParsedStructureViewProps) {
  const chorusCount = parsed.chorusStanza?.length ?? 0;

  return (
    <div className="space-y-2 text-xs">
      {parsed.chorusStanza && parsed.chorusInferred && (
        <div className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-2.5 py-2 flex items-center justify-between gap-2 text-amber-200">
          <span>
            Stanza 1 auto-detected as Chorus ({chorusCount} lines).
          </span>
          {onMakeChorusExplicit && (
            <button
              type="button"
              onClick={onMakeChorusExplicit}
              className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-[11px] font-medium text-amber-200 shrink-0"
            >
              Tag with ❴አዝ❵
            </button>
          )}
        </div>
      )}

      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
        {parsed.sequence.length === 0 ? (
          <div className="text-slate-500 text-center py-4">
            Paste lyrics to preview chorus, verses, and አዝ repeats.
          </div>
        ) : (
          parsed.sequence.map((item, idx) => {
            if (item.type === 'chorus_ref') {
              return (
                <div
                  key={`ref-${idx}`}
                  className="rounded-md border border-amber-700/50 bg-amber-950/30 px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                    <Repeat className="w-3.5 h-3.5" />
                    አዝ Repeat ({item.rawMarker})
                  </span>
                  <span className="text-[11px] text-amber-200/75">
                    {chorusCount > 0
                      ? `Expands ${chorusCount} chorus lines`
                      : 'No chorus stanza yet'}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={`verse-${item.verseNumber}-${idx}`}
                className={`rounded-md border px-2.5 py-1.5 ${
                  item.isChorusDefinition
                    ? 'border-emerald-700/60 bg-emerald-950/25'
                    : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${
                      item.isChorusDefinition ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {item.isChorusDefinition ? (
                      <>
                        <Sparkles className="w-3 h-3" />
                        Chorus (አዝ)
                      </>
                    ) : (
                      <>
                        <Tag className="w-3 h-3" />
                        Verse {item.verseNumber}
                      </>
                    )}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {item.lines.length} lines
                  </span>
                </div>
                <div className="space-y-0.5 text-[11px] text-slate-200 leading-snug">
                  {item.lines.map((line, lineIdx) => (
                    <div key={lineIdx}>{line}</div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {parsed.strippedLines.length > 0 && (
        <div className="rounded-md border border-rose-900/60 bg-rose-950/30 px-2.5 py-1.5 text-[11px] text-rose-200">
          <div className="flex items-center gap-1 font-medium text-rose-300 mb-1">
            <Trash2 className="w-3 h-3" />
            Auto-stripped noise ({parsed.strippedLines.length}):
          </div>
          <div className="flex flex-wrap gap-1">
            {parsed.strippedLines.map((line, i) => (
              <span
                key={i}
                className="px-1.5 py-0.5 rounded bg-rose-950/80 border border-rose-800/70 font-mono text-[10px] truncate max-w-[220px]"
              >
                {line}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
