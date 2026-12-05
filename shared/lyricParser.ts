import type { MarkerRules, ParsedLyrics, ParsedSequenceItem } from './types.js';
import { stripEthiopicPunctuation } from './homophones.js';

const INVISIBLE_CHARS_REGEX = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;

function compileRegexList(patterns: string[]): RegExp[] {
  const compiled: RegExp[] = [];
  for (const p of patterns) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    try {
      compiled.push(new RegExp(trimmed, 'u'));
    } catch {
      // Ignore malformed user regexes gracefully
    }
  }
  return compiled;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type SimplePatternMode =
  | 'exact'
  | 'starts_with'
  | 'contains'
  | 'word_with_symbols';

export function compileSimplePattern(text: string, mode: SimplePatternMode): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const escaped = escapeRegExp(trimmed);
  switch (mode) {
    case 'exact':
      return `^${escaped}$`;
    case 'starts_with':
      return `^${escaped}`;
    case 'word_with_symbols':
      return `^${escaped}[=\\-_.*~\\s]*$`;
    case 'contains':
      return escaped;
  }
}

function unescapeSimpleText(escaped: string): string {
  return escaped.replace(/\\([.*+?^${}()|[\]\\])/g, '$1');
}

function hasUnescapedRegexMeta(patternFragment: string): boolean {
  const withoutEscaped = patternFragment.replace(/\\./g, '');
  return /[.*+?^${}()|[\]\\]/.test(withoutEscaped);
}

export function describePatternHuman(pattern: string): {
  label: string;
  isCustomRegex: boolean;
} {
  const p = pattern.trim();
  if (p === '^አዝ[=\\-_\\s]*$' || p === '^አዝ[=\\-_.*~\\s]*$') {
    return { label: 'አዝ (with optional === / ---)', isCustomRegex: false };
  }
  if (p === '^አዝ[=\\-_\\s]*(\\(.*\\))?$') {
    return { label: 'አዝ===== (with optional channel link)', isCustomRegex: false };
  }
  if (p === '^@[A-Za-z0-9_]+$') {
    return { label: 'Telegram @handles', isCustomRegex: false };
  }
  if (p === '^[=\\-_]{3,}$') {
    return { label: 'Divider lines (=== / ---)', isCustomRegex: false };
  }

  const wordSymMatch =
    p.match(/^\^(.+)\[=\\-_.*~\\s\]\*\$$/) || p.match(/^\^(.+)\[=\\-_\\s\]\*\$$/);
  if (wordSymMatch && !hasUnescapedRegexMeta(wordSymMatch[1])) {
    return {
      label: `Repeat word: "${unescapeSimpleText(wordSymMatch[1])}" (+ optional ===)`,
      isCustomRegex: false,
    };
  }

  const exactMatch = p.match(/^\^(.+)\$$/);
  if (exactMatch && !hasUnescapedRegexMeta(exactMatch[1])) {
    return {
      label: `Exact line: "${unescapeSimpleText(exactMatch[1])}"`,
      isCustomRegex: false,
    };
  }

  const startsMatch = p.match(/^\^(.+)$/);
  if (startsMatch && !hasUnescapedRegexMeta(startsMatch[1])) {
    return {
      label: `Starts with: "${unescapeSimpleText(startsMatch[1])}"`,
      isCustomRegex: false,
    };
  }

  if (!hasUnescapedRegexMeta(p)) {
    return {
      label: `Contains: "${unescapeSimpleText(p)}"`,
      isCustomRegex: false,
    };
  }

  return { label: p, isCustomRegex: true };
}

export function cleanLyricsWithRules(
  rawLyrics: string,
  rules: MarkerRules
): { cleaned: string; removedLines: string[] } {
  const stripRegexes = compileRegexList(rules.stripPatterns);
  const rawLines = rawLyrics.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const outLines: string[] = [];
  const removedLines: string[] = [];
  let prevBlank = true;

  for (const rawLine of rawLines) {
    const cleaned = cleanRawLine(rawLine, rules);
    if (!cleaned) {
      if (!prevBlank) {
        outLines.push('');
        prevBlank = true;
      }
      continue;
    }
    if (stripRegexes.some((rx) => rx.test(cleaned))) {
      removedLines.push(cleaned);
      continue;
    }
    outLines.push(cleaned);
    prevBlank = false;
  }

  while (outLines.length > 0 && outLines[outLines.length - 1] === '') {
    outLines.pop();
  }

  return {
    cleaned: outLines.join('\n'),
    removedLines,
  };
}

export function toggleChorusMarkerAtPosition(
  rawLyrics: string,
  cursorPos: number,
  marker: string,
  allChorusMarkers: string[]
): { text: string; added: boolean } {
  const normalized = rawLyrics.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const safeCursor = Math.max(0, Math.min(normalized.length, cursorPos));
  const lines = normalized.split('\n');

  // Locate line index containing cursorPos
  let offset = 0;
  let targetLineIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = offset + lines[i].length;
    if (safeCursor <= lineEnd || i === lines.length - 1) {
      targetLineIdx = i;
      break;
    }
    offset = lineEnd + 1;
  }

  // Find stanza bounds around targetLineIdx
  let stanzaStart = targetLineIdx;
  while (stanzaStart > 0 && lines[stanzaStart - 1].trim() !== '') {
    stanzaStart -= 1;
  }
  let stanzaEnd = targetLineIdx;
  while (stanzaEnd < lines.length - 1 && lines[stanzaEnd + 1].trim() !== '') {
    stanzaEnd += 1;
  }

  // Check if any line in this stanza already has a chorus definition marker
  let hasMarker = false;
  for (let i = stanzaStart; i <= stanzaEnd; i++) {
    for (const m of allChorusMarkers) {
      const tm = m.trim();
      if (tm && lines[i].includes(tm)) {
        hasMarker = true;
        lines[i] = lines[i]
          .replace(new RegExp(escapeRegExp(tm), 'gu'), '')
          .replace(/\s+/g, ' ')
          .trim();
      }
    }
  }

  if (hasMarker) {
    return { text: lines.join('\n'), added: false };
  }

  // Tag the last non-empty line (or current line if non-empty) of the stanza
  const lineToTag = lines[stanzaEnd].trim() ? stanzaEnd : targetLineIdx;
  const current = lines[lineToTag].trimEnd();
  lines[lineToTag] = current ? `${current} ${marker}` : marker;
  return { text: lines.join('\n'), added: true };
}

export function collapseRepeatedChorusStanzas(
  rawLyrics: string,
  rules: MarkerRules,
  repeatPlaceholder = 'አዝ====='
): { text: string; replacedCount: number } {
  const normalized = rawLyrics.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parsed = parseRawLyrics(normalized, rules);
  const blocks = normalized
    .split(/\n\s*\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length < 2) {
    return { text: normalized, replacedCount: 0 };
  }

  const normalizeBlock = (block: string) => {
    const cleanedLines: string[] = [];
    for (const rawLine of block.split('\n')) {
      let line = cleanRawLine(rawLine, rules);
      for (const marker of rules.chorusDefinitionMarkers) {
        const tm = marker.trim();
        if (tm && line.includes(tm)) {
          line = line.replace(new RegExp(escapeRegExp(tm), 'gu'), '');
        }
      }
      line = line.replace(/\s+/g, ' ').trim();
      if (line) cleanedLines.push(line);
    }
    return cleanedLines.join('\n');
  };

  const chorusNormalized = parsed.chorusStanza
    ? parsed.chorusStanza.join('\n')
    : normalizeBlock(blocks[0]);

  if (!chorusNormalized) {
    return { text: normalized, replacedCount: 0 };
  }

  let seenFirstChorus = false;
  let replacedCount = 0;
  const nextBlocks = blocks.map((block) => {
    const norm = normalizeBlock(block);
    if (norm === chorusNormalized) {
      if (!seenFirstChorus) {
        seenFirstChorus = true;
        return block;
      }
      replacedCount += 1;
      return repeatPlaceholder;
    }
    return block;
  });

  return {
    text: nextBlocks.join('\n\n'),
    replacedCount,
  };
}

export function cleanRawLine(line: string, rules: MarkerRules): string {
  let out = line;
  if (rules.stripInvisibleChars) {
    out = out.replace(/\u00A0/g, ' ').replace(INVISIBLE_CHARS_REGEX, '');
  }
  if (rules.stripEthiopicPunctuation) {
    out = stripEthiopicPunctuation(out);
  }
  if (rules.collapseMultiSpaces) {
    out = out.replace(/\s+/g, ' ').trim();
  } else {
    out = out.trim();
  }
  return out;
}

export function parseRawLyrics(rawLyrics: string, rules: MarkerRules): ParsedLyrics {
  const stripRegexes = compileRegexList(rules.stripPatterns);
  const repeatRegexes = compileRegexList(rules.chorusRepeatPatterns);

  const rawLines = rawLyrics.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const strippedLines: string[] = [];

  // Split into raw stanzas separated by blank lines (after cleaning whitespace/strip rules)
  const rawStanzas: string[][] = [];
  let currentStanza: string[] = [];

  for (const rawLine of rawLines) {
    const cleaned = cleanRawLine(rawLine, rules);
    if (!cleaned) {
      if (currentStanza.length > 0) {
        rawStanzas.push(currentStanza);
        currentStanza = [];
      }
      continue;
    }

    if (stripRegexes.some((rx) => rx.test(cleaned))) {
      strippedLines.push(cleaned);
      continue;
    }

    // If a chorus repeat placeholder appears directly inside a stanza block, isolate it
    if (repeatRegexes.some((rx) => rx.test(cleaned))) {
      if (currentStanza.length > 0) {
        rawStanzas.push(currentStanza);
        currentStanza = [];
      }
      rawStanzas.push([cleaned]);
      continue;
    }

    currentStanza.push(cleaned);
  }
  if (currentStanza.length > 0) {
    rawStanzas.push(currentStanza);
  }

  let chorusStanza: string[] | null = null;
  let chorusInferred = false;
  const sequence: ParsedSequenceItem[] = [];
  let verseNumber = 0;

  for (const stanzaLines of rawStanzas) {
    if (stanzaLines.length === 1 && repeatRegexes.some((rx) => rx.test(stanzaLines[0]))) {
      sequence.push({
        type: 'chorus_ref',
        rawMarker: stanzaLines[0],
      });
      continue;
    }

    let isChorusDefinition = false;
    const processedLines: string[] = [];

    for (let line of stanzaLines) {
      for (const marker of rules.chorusDefinitionMarkers) {
        const trimmedMarker = marker.trim();
        if (!trimmedMarker) continue;
        if (line.includes(trimmedMarker)) {
          isChorusDefinition = true;
          line = line.replace(new RegExp(escapeRegExp(trimmedMarker), 'gu'), '');
        }
      }
      line = rules.collapseMultiSpaces ? line.replace(/\s+/g, ' ').trim() : line.trim();
      if (line) {
        processedLines.push(line);
      }
    }

    if (processedLines.length === 0) continue;

    if (isChorusDefinition && !chorusStanza) {
      chorusStanza = processedLines;
    }

    verseNumber += 1;
    sequence.push({
      type: 'verse',
      verseNumber,
      lines: processedLines,
      isChorusDefinition,
    });
  }

  // Fallback: if no explicit chorus definition marker was found, but chorus repeat placeholders exist,
  // treat the first verse stanza as the chorus (observed in Telegram sheets like be simih tamigalew lyrics.txt).
  const hasChorusRef = sequence.some((item) => item.type === 'chorus_ref');
  if (!chorusStanza && hasChorusRef) {
    const firstVerse = sequence.find(
      (item): item is Extract<ParsedSequenceItem, { type: 'verse' }> => item.type === 'verse'
    );
    if (firstVerse) {
      firstVerse.isChorusDefinition = true;
      chorusStanza = [...firstVerse.lines];
      chorusInferred = true;
    }
  }

  const canonicalWords: string[] = [];
  const seen = new Set<string>();
  const addWords = (lines: string[]) => {
    for (const line of lines) {
      for (const token of line.split(/\s+/)) {
        const w = token.trim();
        if (w && !seen.has(w)) {
          seen.add(w);
          canonicalWords.push(w);
        }
      }
    }
  };

  if (chorusStanza) addWords(chorusStanza);
  for (const item of sequence) {
    if (item.type === 'verse') {
      addWords(item.lines);
    }
  }

  return {
    chorusStanza,
    chorusInferred,
    sequence,
    canonicalWords,
    strippedLines,
  };
}

export function formatParsedLyricsForPrompt(parsed: ParsedLyrics): string {
  const blocks: string[] = [];

  if (parsed.chorusStanza) {
    blocks.push(
      `[CHORUS_STANZA${parsed.chorusInferred ? ' (inferred as Stanza 1)' : ''}]\n` +
        parsed.chorusStanza.join('\n')
    );
  }

  for (const item of parsed.sequence) {
    if (item.type === 'chorus_ref') {
      blocks.push(`[CHORUS_REPEAT_MARKER: ${item.rawMarker}]`);
    } else {
      const label = item.isChorusDefinition
        ? `[VERSE_${item.verseNumber} (CHORUS)]`
        : `[VERSE_${item.verseNumber}]`;
      blocks.push(`${label}\n${item.lines.join('\n')}`);
    }
  }

  return blocks.join('\n\n');
}
