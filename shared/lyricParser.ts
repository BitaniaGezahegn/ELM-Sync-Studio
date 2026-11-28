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
