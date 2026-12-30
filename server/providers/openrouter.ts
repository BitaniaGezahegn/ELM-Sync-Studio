import { getOpenRouterApiKey } from '../env.js';

export interface OpenRouterCompletionOptions {
  model: string;
  prompt: string;
  apiKey?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function extractJsonObjectText(raw: string): string {
  let trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) {
    trimmed = fenceMatch[1].trim();
  }
  if (!trimmed.startsWith('{')) {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      trimmed = trimmed.slice(firstBrace, lastBrace + 1);
    }
  }
  return trimmed;
}

function buildRequestSignal(
  userSignal?: AbortSignal,
  timeoutMs = 180_000
): AbortSignal | undefined {
  const timeoutSignal =
    typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  if (userSignal && timeoutSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([userSignal, timeoutSignal]);
  }
  return userSignal ?? timeoutSignal;
}

async function postOpenRouterChat(params: {
  apiKey: string;
  model: string;
  prompt: string;
  useResponseFormat: boolean;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; status: number; text: string }> {
  const body: Record<string, unknown> = {
    model: params.model,
    temperature: 0.1,
    max_tokens: 16384,
    messages: [
      {
        role: 'system',
        content:
          'You are a precision lyric synchronization engine. Return ONLY a valid JSON object matching {"lines":[{"startSec":number,"endSec"?:number,"text":string,"confidence":"high"|"medium"|"low","isChorus"?:boolean,"note"?:string}]}. Do not include markdown fences or explanations.',
      },
      {
        role: 'user',
        content: params.prompt,
      },
    ],
  };

  if (params.useResponseFormat) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    signal: params.signal,
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://elm-mezmur-sync-studio.onrender.com',
      'X-Title': 'ELM Mezmur Sync Studio',
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

export async function callOpenRouterAlignment(
  options: OpenRouterCompletionOptions
): Promise<string> {
  const apiKey = options.apiKey?.trim() || getOpenRouterApiKey();
  if (!apiKey) {
    const err = new Error(
      'Missing OPENROUTER_API_KEY in environment (.env.local / Render Environment).'
    );
    (err as Error & { status?: number }).status = 401;
    throw err;
  }

  const signal = buildRequestSignal(options.signal, options.timeoutMs);
  let res = await postOpenRouterChat({
    apiKey,
    model: options.model,
    prompt: options.prompt,
    useResponseFormat: true,
    signal,
  });

  // Some free OpenRouter models reject response_format: json_object with 400
  if (!res.ok && res.status === 400) {
    res = await postOpenRouterChat({
      apiKey,
      model: options.model,
      prompt: options.prompt,
      useResponseFormat: false,
      signal,
    });
  }

  if (!res.ok) {
    let detail = res.text;
    try {
      const parsed = JSON.parse(res.text) as {
        error?: { message?: string; metadata?: { raw?: string } };
      };
      detail =
        parsed?.error?.metadata?.raw || parsed?.error?.message || res.text;
    } catch {
      // Keep raw response text
    }
    const err = new Error(
      `OpenRouter (${options.model}) error ${res.status}: ${detail}`
    );
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }

  const payload = JSON.parse(res.text) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = payload?.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error(`OpenRouter model ${options.model} returned an empty response.`);
  }

  return extractJsonObjectText(content);
}
