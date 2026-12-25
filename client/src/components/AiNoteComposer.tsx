import { MessageSquarePlus, Sparkles, X } from 'lucide-react';
import {
  AI_NOTE_MAX_LENGTH,
  AI_NOTE_PRESETS,
  hasPresetInNote,
  togglePresetInNote,
} from '../../../shared/aiPresets.js';

interface AiNoteComposerProps {
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
  label?: string;
}

export function AiNoteComposer({
  value,
  onChange,
  compact = false,
  label = 'AI Note & Quick Commands (optional)',
}: AiNoteComposerProps) {
  const activeCount = AI_NOTE_PRESETS.filter((p) => hasPresetInNote(value, p)).length;
  const hasContent = value.trim().length > 0;

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-2.5 sm:p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
          <MessageSquarePlus className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{label}</span>
          {activeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-[10px] text-amber-300">
              {activeCount} active
            </span>
          )}
        </div>
        {hasContent && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="text-[11px] text-slate-400 hover:text-rose-300 inline-flex items-center gap-0.5 transition"
          >
            <X className="w-3 h-3" />
            Clear
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {AI_NOTE_PRESETS.map((preset) => {
          const active = hasPresetInNote(value, preset);
          return (
            <button
              key={preset.id}
              type="button"
              title={preset.description}
              onClick={() => onChange(togglePresetInNote(value, preset))}
              className={`px-2 py-1 rounded-md border text-[11px] inline-flex items-center gap-1 transition ${
                active
                  ? 'bg-amber-500/20 border-amber-500/70 text-amber-200 font-medium'
                  : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:border-slate-500 hover:text-slate-100'
              }`}
            >
              {active && <Sparkles className="w-2.5 h-2.5 text-amber-300" />}
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="space-y-1">
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value.slice(0, AI_NOTE_MAX_LENGTH))}
          rows={compact ? 2 : 4}
          placeholder="Add custom note for the AI (e.g. &quot;keep lines longer&quot;, &quot;the choir repeats the intro twice&quot;, &quot;ignore the spoken prayer at 0:00–0:18&quot;)…"
          className="w-full px-2.5 py-2 text-xs rounded-md bg-slate-900/90 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500 resize-y"
        />
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
          <span>
            Saved with this mezmur and sent automatically on alignment, re-align, and retry.
          </span>
          <span className={value.length > AI_NOTE_MAX_LENGTH - 150 ? 'text-amber-400' : ''}>
            {value.length}/{AI_NOTE_MAX_LENGTH}
          </span>
        </div>
      </div>
    </div>
  );
}
