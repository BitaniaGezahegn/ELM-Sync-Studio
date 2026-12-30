import { Cpu } from 'lucide-react';
import {
  ALL_ALIGNER_OPTIONS,
  GEMINI_ALIGNER_OPTIONS,
  OPENROUTER_ALIGNER_OPTIONS,
  formatAlignerModelLabel,
} from '../../../shared/aiModels.js';
import type { AlignerModel } from '../../../shared/types.js';

interface AiModelSelectProps {
  value: AlignerModel;
  onChange: (model: AlignerModel) => void;
  disabled?: boolean;
  compact?: boolean;
  hasOpenRouterKey?: boolean;
  className?: string;
}

export function AiModelSelect({
  value,
  onChange,
  disabled = false,
  compact = false,
  hasOpenRouterKey = true,
  className = '',
}: AiModelSelectProps) {
  const isKnownPreset = ALL_ALIGNER_OPTIONS.some((opt) => opt.id === value);

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950 text-xs text-slate-200 ${
        compact ? 'px-2 py-1' : 'px-2.5 py-2'
      } ${disabled ? 'opacity-50' : ''} ${className}`}
      title="Select primary AI model for alignment (auto-falls back on 503/429)"
    >
      <Cpu className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <select
        aria-label="Alignment AI Model"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value as AlignerModel)}
        className="bg-slate-950 text-slate-100 focus:outline-none cursor-pointer w-full min-w-0"
      >
        {!isKnownPreset && (
          <option value={value}>{formatAlignerModelLabel(value)} (Custom)</option>
        )}
        <optgroup label="Google Gemini">
          {GEMINI_ALIGNER_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </optgroup>
        <optgroup
          label={
            hasOpenRouterKey
              ? 'OpenRouter (Free)'
              : 'OpenRouter (Set OPENROUTER_API_KEY)'
          }
        >
          {OPENROUTER_ALIGNER_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </optgroup>
      </select>
    </div>
  );
}
