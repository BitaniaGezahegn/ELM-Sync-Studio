import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAlignerModelChain } from '../server/gemini/aligner.js';
import {
  callOpenRouterAlignment,
  extractJsonObjectText,
} from '../server/providers/openrouter.js';
import { formatAlignerModelLabel, isOpenRouterModel } from '../shared/aiModels.js';

describe('OpenRouter provider and model catalog', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts JSON objects cleanly from fenced or wrapped responses', () => {
    expect(
      extractJsonObjectText('```json\n{"lines":[{"startSec":1,"text":"hi","confidence":"high"}]}\n```')
    ).toBe('{"lines":[{"startSec":1,"text":"hi","confidence":"high"}]}');

    expect(
      extractJsonObjectText('Sure, here is the JSON:\n{"lines":[]}\nHope that helps!')
    ).toBe('{"lines":[]}');
  });

  it('builds cross-provider fallback chains and excludes OpenRouter on direct audio', () => {
    const asrChain = buildAlignerModelChain('gemini-3.8-flash', true, {
      includeOpenRouter: true,
      isDirectAudio: false,
    });
    expect(asrChain[0]).toBe('gemini-3.8-flash');
    expect(asrChain.indexOf('gemini-2.5-flash')).toBeLessThan(
      asrChain.indexOf('gemini-4-hydrogen')
    );
    expect(asrChain).toContain('openrouter:google/gemma-4-31b-it:free');
    expect(asrChain).toContain('openrouter:openrouter/free');

    const orChain = buildAlignerModelChain('openrouter:z-ai/glm-5.3:free', true, {
      includeOpenRouter: true,
      isDirectAudio: false,
    });
    expect(orChain[0]).toBe('openrouter:z-ai/glm-5.3:free');
    expect(orChain).toContain('openrouter:openrouter/free');
    expect(orChain).toContain('gemini-3.8-flash');

    const directAudioChain = buildAlignerModelChain(
      'openrouter:openrouter/free',
      true,
      { includeOpenRouter: true, isDirectAudio: true }
    );
    expect(directAudioChain.every((m) => !isOpenRouterModel(m))).toBe(true);
    expect(directAudioChain[0]).toBe('gemini-3.8-flash');

    expect(formatAlignerModelLabel('openrouter:openrouter/free')).toBe(
      'OpenRouter: Free Auto Router'
    );
    expect(formatAlignerModelLabel('openrouter:qwen/qwen3-32b:free')).toBe(
      'OR: qwen/qwen3-32b:free'
    );
  });

  it('retries without response_format if an OpenRouter model returns 400 and surfaces status on failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('{"error":{"message":"response_format not supported"}}', {
          status: 400,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n{"lines":[{"startSec":2.5,"text":"በስምህ ታምኛለሁ","confidence":"high"}]}\n```',
                },
              },
            ],
          }),
          { status: 200 }
        )
      );

    vi.stubGlobal('fetch', fetchMock);

    const jsonText = await callOpenRouterAlignment({
      model: 'google/gemma-4-31b-it:free',
      prompt: 'Align lyrics',
      apiKey: 'test-or-key',
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(jsonText)).toEqual({
      lines: [{ startSec: 2.5, text: 'በስምህ ታምኛለሁ', confidence: 'high' }],
    });
  });
});
