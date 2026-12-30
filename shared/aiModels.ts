export interface AlignerModelOption {
  id: string;
  label: string;
  provider: 'gemini' | 'openrouter';
  supportsDirectAudio: boolean;
}

export const GEMINI_ALIGNER_OPTIONS: AlignerModelOption[] = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (Fast & Stable)',
    provider: 'gemini',
    supportsDirectAudio: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite (Fastest)',
    provider: 'gemini',
    supportsDirectAudio: true,
  },
  {
    id: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    provider: 'gemini',
    supportsDirectAudio: true,
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash (Direct Audio / Slow)',
    provider: 'gemini',
    supportsDirectAudio: true,
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    provider: 'gemini',
    supportsDirectAudio: true,
  },
  {
    id: 'gemini-3.7-flash',
    label: 'Gemini 3.7 Flash',
    provider: 'gemini',
    supportsDirectAudio: true,
  },
];

export const OPENROUTER_ALIGNER_OPTIONS: AlignerModelOption[] = [
  {
    id: 'openrouter:openrouter/free',
    label: 'OpenRouter: Free Auto Router',
    provider: 'openrouter',
    supportsDirectAudio: false,
  },
  {
    id: 'openrouter:google/gemma-4-31b-it:free',
    label: 'OR: Gemma 4 31B (Free)',
    provider: 'openrouter',
    supportsDirectAudio: false,
  },
  {
    id: 'openrouter:google/gemma-4-26b-a4b-it:free',
    label: 'OR: Gemma 4 26B (Free)',
    provider: 'openrouter',
    supportsDirectAudio: false,
  },
  {
    id: 'openrouter:z-ai/glm-5.3:free',
    label: 'OR: GLM 5.3 (Free)',
    provider: 'openrouter',
    supportsDirectAudio: false,
  },
  {
    id: 'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
    label: 'OR: Nemotron 3 Ultra 550B (Free)',
    provider: 'openrouter',
    supportsDirectAudio: false,
  },
];

export const ALL_ALIGNER_OPTIONS: AlignerModelOption[] = [
  ...GEMINI_ALIGNER_OPTIONS,
  ...OPENROUTER_ALIGNER_OPTIONS,
];

export function isOpenRouterModel(model: string): boolean {
  return model.startsWith('openrouter:');
}

export function stripOpenRouterPrefix(model: string): string {
  return isOpenRouterModel(model) ? model.slice('openrouter:'.length) : model;
}

export function formatAlignerModelLabel(model: string): string {
  const found = ALL_ALIGNER_OPTIONS.find((opt) => opt.id === model);
  if (found) return found.label;
  if (isOpenRouterModel(model)) {
    return `OR: ${stripOpenRouterPrefix(model)}`;
  }
  return model;
}
