// Maps interchangeable Amharic/Ge'ez Fidel homophones strictly for matching/verification.
// Never mutates canonical user-provided output spelling.

const HOMOPHONE_CHAR_MAP: Record<string, string> = {
  // ሐ -> ሀ
  ሐ: 'ሀ', ሑ: 'ሁ', ሒ: 'ሂ', ሓ: 'ሃ', ሔ: 'ሄ', ሕ: 'ህ', ሖ: 'ሆ', ሗ: 'ኋ',
  // ኀ -> ሀ
  ኀ: 'ሀ', ኁ: 'ሁ', ኂ: 'ሂ', ኃ: 'ሃ', ኄ: 'ሄ', ኅ: 'ህ', ኾ: 'ሆ', ኋ: 'ኋ',
  ኈ: 'ሆ', ኊ: 'ሂ', ኌ: 'ሄ', ኍ: 'ህ',
  // ሠ -> ሰ
  ሠ: 'ሰ', ሡ: 'ሱ', ሢ: 'ሲ', ሣ: 'ሳ', ሤ: 'ሴ', ሥ: 'ስ', ሦ: 'ሶ', ሧ: 'ሷ',
  // ዐ -> አ
  ዐ: 'አ', ዑ: 'ኡ', ዒ: 'ኢ', ዓ: 'ኣ', ዔ: 'ኤ', ዕ: 'እ', ዖ: 'ኦ',
  // ፀ -> ጸ
  ፀ: 'ጸ', ፁ: 'ጹ', ፂ: 'ጺ', ፃ: 'ጻ', ፄ: 'ጼ', ፅ: 'ጽ', ፆ: 'ጾ', ፇ: 'ጿ',
};

const ETHIOPIC_PUNCTUATION_REGEX = /[፡።፣፤፥፦፧፨]/g;
const STRIP_PUNCT_REGEX = /[፡።፣፤፥፦፧፨.,!?;:'"()[\]{}❴❵\-_=]/g;

export function stripEthiopicPunctuation(text: string): string {
  return text.replace(ETHIOPIC_PUNCTUATION_REGEX, ' ');
}

export function normalizeHomophones(text: string): string {
  let out = '';
  for (const ch of text) {
    out += HOMOPHONE_CHAR_MAP[ch] ?? ch;
  }
  return out;
}

export function normalizeAmharicForMatch(text: string): string {
  return normalizeHomophones(text)
    .replace(STRIP_PUNCT_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function tokenSimilarity(a: string, b: string): number {
  const na = normalizeAmharicForMatch(a);
  const nb = normalizeAmharicForMatch(b);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const maxLen = Math.max(na.length, nb.length);
  return 1 - levenshteinDistance(na, nb) / maxLen;
}
