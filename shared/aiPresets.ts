export interface AiNotePreset {
  id: string;
  label: string;
  description: string;
  instruction: string;
  conflictsWith?: string[];
  minMaxWords?: number;
}

export const AI_NOTE_MAX_LENGTH = 2000;

export const AI_NOTE_PRESETS: AiNotePreset[] = [
  {
    id: 'longer_lines',
    label: 'Longer lines',
    description: 'Keep fuller poetic phrases together instead of short 1–3 word chunks.',
    instruction:
      'Longer lines: Keep fuller poetic phrases together (roughly 5–10 words / ~4.5–7s per line) instead of splitting into short 1–3 word chunks.',
    conflictsWith: ['shorter_lines'],
    minMaxWords: 10,
  },
  {
    id: 'shorter_lines',
    label: 'Shorter lines',
    description: 'Split into tighter, quick-reading 1–3 word lines.',
    instruction:
      'Shorter lines: Split phrases into tight, quick-reading 1–3 word lines (~1.5–3s each) at breaths and pauses.',
    conflictsWith: ['longer_lines', 'keep_sheet_lines'],
  },
  {
    id: 'keep_sheet_lines',
    label: 'Match sheet lines',
    description: 'Keep each written line from the lyric sheet intact.',
    instruction:
      'Match lyric sheet lines: Preserve each input line from the lyric sheet as one synced line whenever possible instead of splitting mid-line.',
    conflictsWith: ['shorter_lines'],
    minMaxWords: 12,
  },
  {
    id: 'catch_repeats',
    label: 'Catch all repeats',
    description: 'Include doubled lines, chorus repeats, and ending reprises.',
    instruction:
      'Catch all repeats: Listen carefully for doubled lines, repeated opening choruses, and closing chorus reprises; emit a timestamped line for every sung occurrence.',
  },
  {
    id: 'gentle_splits',
    label: 'Gentle splits',
    description: 'Keep held/sustained notes attached unless there is a clear pause.',
    instruction:
      'Gentle splits: Do not over-split sustained chant notes or brief breaths; keep held syllables attached to their line unless there is a clear musical pause.',
  },
  {
    id: 'skip_intros_adlibs',
    label: 'Skip intros / ad-libs',
    description: 'Ignore spoken intros, chatter, or brief off-sheet vocal fills.',
    instruction:
      'Skip intros and ad-libs: Omit spoken intros, crowd chatter, or brief vocal ad-libs that are not part of the main sung mezmur.',
  },
  {
    id: 'strict_spelling',
    label: 'Strict Fidel spelling',
    description: 'Copy exact sheet characters with no homophone substitution.',
    instruction:
      'Strict Fidel spelling: Copy every Amharic/Ge\'ez word character-for-character from the lyric sheet without substituting homophones (ሀ/ሐ/ኀ, ሰ/ሠ, አ/ዐ, ጸ/ፀ).',
  },
  {
    id: 'check_chorus',
    label: 'Check Azmach',
    description: 'Keep chorus (Azmach) boundaries and isChorus flags consistent.',
    instruction:
      'Check Azmach (chorus): Pay extra attention to chorus boundaries and mark isChorus=true consistently on every chorus occurrence.',
  },
];

export function hasPresetInNote(note: string, preset: AiNotePreset): boolean {
  if (!note.trim()) return false;
  return note.includes(preset.instruction);
}

export function togglePresetInNote(note: string, preset: AiNotePreset): string {
  const lines = note
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.includes(preset.instruction)) {
    return lines.filter((line) => line !== preset.instruction).join('\n');
  }

  const conflictingInstructions = new Set(
    (preset.conflictsWith ?? [])
      .map((id) => AI_NOTE_PRESETS.find((p) => p.id === id)?.instruction)
      .filter((v): v is string => Boolean(v))
  );

  const kept = lines.filter((line) => !conflictingInstructions.has(line));
  kept.push(preset.instruction);
  return kept.join('\n').slice(0, AI_NOTE_MAX_LENGTH);
}

const LONGER_LINES_REGEX =
  /\b(longer lines?|lines?\s+longer|fewer splits?|less splitting|don'?t split|do not split|no splitting|(?:keep|make|leave).*lines?\s+(?:longer|whole|together|intact)|match (?:lyric )?sheet lines?|preserve each (?:input )?line)\b/i;

export function hasLongerLinesInstruction(aiNote?: string): boolean {
  const trimmed = aiNote?.trim();
  if (!trimmed) return false;
  if (
    AI_NOTE_PRESETS.some(
      (p) => p.minMaxWords !== undefined && hasPresetInNote(trimmed, p)
    )
  ) {
    return true;
  }
  return LONGER_LINES_REGEX.test(trimmed);
}

export function resolveEffectiveMaxWords(
  baseMaxWords: number,
  aiNote?: string
): number {
  const trimmed = aiNote?.trim();
  if (!trimmed) return baseMaxWords;

  let effective = baseMaxWords;
  for (const preset of AI_NOTE_PRESETS) {
    if (preset.minMaxWords && hasPresetInNote(trimmed, preset)) {
      effective = Math.max(effective, preset.minMaxWords);
    }
  }

  if (effective === baseMaxWords && LONGER_LINES_REGEX.test(trimmed)) {
    effective = Math.max(effective, 10);
  }

  return effective;
}
