import { Router } from 'express';
import { z } from 'zod';
import { GEMINI_ALIGNER_OPTIONS } from '../../shared/aiModels.js';
import { parseRawLyrics } from '../../shared/lyricParser.js';
import type { AlignerModel } from '../../shared/types.js';
import type { QueueManager } from '../queue/worker.js';

const GEMINI_ALIGNER_IDS = new Set(GEMINI_ALIGNER_OPTIONS.map((m) => m.id));
const OPENROUTER_MODEL_REGEX = /^openrouter:[A-Za-z0-9_.:/-]+$/;

const AlignerModelSchema = z
  .string()
  .refine(
    (val): val is AlignerModel =>
      GEMINI_ALIGNER_IDS.has(val) || OPENROUTER_MODEL_REGEX.test(val),
    { message: 'Unsupported alignment model' }
  );

const MarkerRulesSchema = z.object({
  chorusDefinitionMarkers: z.array(z.string()),
  chorusRepeatPatterns: z.array(z.string()),
  stripPatterns: z.array(z.string()),
  stripInvisibleChars: z.boolean(),
  collapseMultiSpaces: z.boolean(),
  stripEthiopicPunctuation: z.boolean(),
});

const ConfigSchema = z.object({
  markerRules: MarkerRulesSchema,
  alignerModel: AlignerModelSchema,
  ocrModel: z
    .enum(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite'])
    .optional()
    .default('gemini-4-hydrogen'),
  thinkingLevel: z.enum(['low', 'medium']),
  maxWordsPerLine: z.number().int().min(1).max(12),
  pauseSplitThresholdMs: z.number().int().min(200).max(5000),
  rateLimitDelayMs: z.number().int().min(0).max(60000),
  includeMusicSymbolsDefault: z.boolean(),
  interludeTag: z.string(),
  interludeGapThresholdMs: z.number().int().min(2000).max(60000),
});

export function createConfigRouter(queue: QueueManager): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json(queue.getConfig());
  });

  router.put('/', async (req, res) => {
    const parsed = ConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const saved = await queue.updateConfig(parsed.data);
    res.json(saved);
  });

  router.post('/test-parse', (req, res) => {
    const body = req.body as { rawLyrics?: string; markerRules?: unknown };
    const rawLyrics = typeof body?.rawLyrics === 'string' ? body.rawLyrics : '';
    const rulesParsed = body?.markerRules
      ? MarkerRulesSchema.safeParse(body.markerRules)
      : null;
    const rules =
      rulesParsed && rulesParsed.success
        ? rulesParsed.data
        : queue.getConfig().markerRules;
    res.json(parseRawLyrics(rawLyrics, rules));
  });

  return router;
}
