import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeAmharicForMatch, tokenSimilarity } from '../../shared/homophones.js';
import { formatElmLrc, parseLrc } from '../../shared/lrcFormatter.js';
import { parseRawLyrics } from '../../shared/lyricParser.js';
import { countWords } from '../../shared/postProcessor.js';
import type { SyncedLine } from '../../shared/types.js';
import { readAudioDurationMs } from '../audioInfo.js';
import { loadEnv } from '../env.js';
import { alignHymnLyrics } from '../gemini/aligner.js';
import { defaultSleep } from '../gemini/retry.js';
import { transcribeAudioWithCache } from '../gemini/transcribe.js';
import { DEFAULT_CONFIG, EXPORTS_DIR, ensureWorkspaceDirs } from '../store.js';

interface BenchmarkCase {
  id: string;
  title: string;
  artist: string;
  audioPath: string;
  rawLyricsPath: string;
  refLrcPath: string;
}

const CASES: BenchmarkCase[] = [
  {
    id: 'be_simih',
    title: 'በስምህ ታምኛለው',
    artist: 'ዘማሪት ጽጌረዳ ጥላሁን',
    audioPath: 'test_samples/በስምህ ታምኛለው.mp3',
    rawLyricsPath: 'test_samples/be simih tamigalew lyrics.txt',
    refLrcPath: 'test_samples/be simih tamgalew.lrc',
  },
  {
    id: 'fetena_wejib',
    title: 'ፈተና ወጀብ ቢበዛ',
    artist: 'ዘማሪት ፀዳለ ጎበዜ',
    audioPath: 'test_samples/ፈተና ወጀብ ቢበዛ.mp3',
    rawLyricsPath: 'test_samples/fetena_wejib_raw.txt',
    refLrcPath: 'test_samples/fetena_wejib_ref.lrc',
  },
];

function matchSequences(
  pred: SyncedLine[],
  ref: Array<{ startMs: number; text: string }>
): Array<{ predIdx: number; refIdx: number; sim: number }> {
  const n = pred.length;
  const m = ref.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = tokenSimilarity(pred[i - 1].text, ref[j - 1].text);
      const matchScore = sim >= 0.65 ? sim : -0.5;
      dp[i][j] = Math.max(
        dp[i - 1][j] - 0.1,
        dp[i][j - 1] - 0.1,
        dp[i - 1][j - 1] + matchScore
      );
    }
  }

  const pairs: Array<{ predIdx: number; refIdx: number; sim: number }> = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const sim = tokenSimilarity(pred[i - 1].text, ref[j - 1].text);
    const matchScore = sim >= 0.65 ? sim : -0.5;
    if (
      sim >= 0.65 &&
      Math.abs(dp[i][j] - (dp[i - 1][j - 1] + matchScore)) < 1e-6
    ) {
      pairs.push({ predIdx: i - 1, refIdx: j - 1, sim });
      i -= 1;
      j -= 1;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return pairs.reverse();
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

async function runCase(c: BenchmarkCase, directAudio: boolean) {
  const rawLyrics = await fs.readFile(path.resolve(c.rawLyricsPath), 'utf8');
  const refRaw = await fs.readFile(path.resolve(c.refLrcPath), 'utf8');
  const refDoc = parseLrc(refRaw);
  const refLines = refDoc.lines.filter((l) => !l.isWatermark);

  const parsedLyrics = parseRawLyrics(rawLyrics, DEFAULT_CONFIG.markerRules);
  const audioDurationMs = await readAudioDurationMs(path.resolve(c.audioPath));

  console.log(`\n=== Benchmarking: ${c.id} (${(audioDurationMs / 1000).toFixed(1)}s) ===`);

  let predicted: SyncedLine[];
  if (directAudio) {
    console.log('Mode: Direct Audio-Assisted Alignment (gemini-3.8-flash)');
    predicted = await alignHymnLyrics({
      parsedLyrics,
      audioDurationMs,
      model: DEFAULT_CONFIG.alignerModel,
      thinkingLevel: DEFAULT_CONFIG.thinkingLevel,
      maxWordsPerLine: DEFAULT_CONFIG.maxWordsPerLine,
      pauseSplitThresholdMs: DEFAULT_CONFIG.pauseSplitThresholdMs,
      audioFilePath: path.resolve(c.audioPath),
      onRetry: (r) =>
        console.log(`  [retry] ${r.reason}, waiting ${r.waitMs}ms (attempt ${r.attempt}/${r.maxAttempts})`),
    });
  } else {
    const asr = await transcribeAudioWithCache({
      filePath: path.resolve(c.audioPath),
      durationMs: audioDurationMs,
      onRetry: (r) =>
        console.log(`  [ASR retry] ${r.reason}, waiting ${r.waitMs}ms`),
    });
    console.log(
      `ASR: ${asr.fromCache ? 'CACHE HIT' : 'LIVE API'} | words=${asr.transcript.words.length}`
    );

    if (!asr.fromCache) {
      await defaultSleep(DEFAULT_CONFIG.rateLimitDelayMs);
    }

    predicted = await alignHymnLyrics({
      parsedLyrics,
      audioDurationMs,
      model: DEFAULT_CONFIG.alignerModel,
      thinkingLevel: DEFAULT_CONFIG.thinkingLevel,
      maxWordsPerLine: DEFAULT_CONFIG.maxWordsPerLine,
      pauseSplitThresholdMs: DEFAULT_CONFIG.pauseSplitThresholdMs,
      transcript: asr.transcript,
      onRetry: (r) =>
        console.log(`  [Align retry] ${r.reason}, waiting ${r.waitMs}ms`),
    });
  }

  const pairs = matchSequences(predicted, refLines);
  const errorsMs = pairs
    .map((p) => Math.abs(predicted[p.predIdx].startMs - refLines[p.refIdx].startMs))
    .sort((a, b) => a - b);

  // Canonical spelling fidelity across predicted tokens
  const canonicalSet = new Set(parsedLyrics.canonicalWords);
  let totalTokens = 0;
  let exactCanonicalTokens = 0;
  let max6WordOk = 0;

  for (const line of predicted) {
    const wc = countWords(line.text);
    if (wc >= 1 && wc <= 6) max6WordOk += 1;
    for (const tok of line.text.split(/\s+/)) {
      if (!tok) continue;
      totalTokens += 1;
      if (canonicalSet.has(tok)) exactCanonicalTokens += 1;
    }
  }

  const recallPct = refLines.length ? (pairs.length / refLines.length) * 100 : 0;
  const spellingPct = totalTokens ? (exactCanonicalTokens / totalTokens) * 100 : 0;
  const wordRulePct = predicted.length ? (max6WordOk / predicted.length) * 100 : 0;
  const medianErr = percentile(errorsMs, 0.5);
  const p90Err = percentile(errorsMs, 0.9);
  const within500 = errorsMs.filter((e) => e <= 500).length;
  const within1000 = errorsMs.filter((e) => e <= 1000).length;

  console.log(`Lines: pred=${predicted.length} vs ref=${refLines.length}`);
  console.log(`Repetition/Line Recall: ${pairs.length}/${refLines.length} (${recallPct.toFixed(1)}%)`);
  console.log(`Canonical Spelling Fidelity: ${exactCanonicalTokens}/${totalTokens} (${spellingPct.toFixed(1)}%)`);
  console.log(`1-6 Word Compliance: ${max6WordOk}/${predicted.length} (${wordRulePct.toFixed(1)}%)`);
  console.log(
    `Timing Error: median=${medianErr}ms | p90=${p90Err}ms | <=500ms: ${within500}/${errorsMs.length} (${errorsMs.length ? ((within500 / errorsMs.length) * 100).toFixed(1) : '0.0'}%) | <=1000ms: ${within1000}/${errorsMs.length} (${errorsMs.length ? ((within1000 / errorsMs.length) * 100).toFixed(1) : '0.0'}%)`
  );

  // Show up to 5 largest timing gaps or unmatched ref lines for diagnostics
  const matchedRefIndices = new Set(pairs.map((p) => p.refIdx));
  const missedRef = refLines
    .map((l, idx) => ({ idx, ...l }))
    .filter((l) => !matchedRefIndices.has(l.idx));
  if (missedRef.length > 0) {
    console.log(`Missed ref lines (${missedRef.length}):`);
    for (const m of missedRef.slice(0, 5)) {
      console.log(`  ref[${m.idx}] @ ${(m.startMs / 1000).toFixed(2)}s: ${m.text}`);
    }
  }

  const outPath = path.join(
    EXPORTS_DIR,
    `benchmark_${c.id}${directAudio ? '_direct' : ''}.lrc`
  );
  const lrcContent = formatElmLrc({
    title: c.title,
    artist: c.artist,
    includeMusicSymbols: true,
    lines: predicted,
  });
  await fs.writeFile(outPath, lrcContent, 'utf8');
  console.log(`Saved generated LRC -> ${outPath}`);

  // Also print normalized comparison sample
  if (pairs.length > 0) {
    console.log('Sample matched lines (first 5):');
    for (const p of pairs.slice(0, 5)) {
      const pr = predicted[p.predIdx];
      const rf = refLines[p.refIdx];
      const diff = pr.startMs - rf.startMs;
      console.log(
        `  pred=${(pr.startMs / 1000).toFixed(2)}s ref=${(rf.startMs / 1000).toFixed(2)}s (diff=${diff >= 0 ? '+' : ''}${diff}ms) | ${normalizeAmharicForMatch(pr.text)}`
      );
    }
  }
}

async function main() {
  loadEnv();
  await ensureWorkspaceDirs();
  const directAudio = process.argv.includes('--direct-audio');
  const onlyId = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1];
  const selected = onlyId ? CASES.filter((c) => c.id === onlyId) : CASES;

  for (let i = 0; i < selected.length; i++) {
    await runCase(selected[i], directAudio);
    if (i < selected.length - 1) {
      await defaultSleep(DEFAULT_CONFIG.rateLimitDelayMs);
    }
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
