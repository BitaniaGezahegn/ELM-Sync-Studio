export interface RetryStatusUpdate {
  attempt: number;
  maxAttempts: number;
  waitMs: number;
  statusCode?: number;
  reason: string;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onRetry?: (update: RetryStatusUpdate) => void;
  onRetryResume?: (nextAttempt: number, maxAttempts: number) => void;
}

export class CancelledError extends Error {
  constructor(message = 'Cancelled by user') {
    super(message);
    this.name = 'AbortError';
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof CancelledError) return true;
  for (const item of getErrorChain(error)) {
    const err = item as Record<string, unknown>;
    if (err.name === 'AbortError') return true;
    if (err.code === 'ABORT_ERR') return true;
  }
  return false;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const reason: unknown = signal.reason;
  if (reason instanceof CancelledError) throw reason;
  if (reason instanceof Error && isAbortError(reason)) throw reason;
  throw new CancelledError();
}

export function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    try {
      throwIfAborted(signal);
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      try {
        throwIfAborted(signal);
      } catch (err) {
        reject(err);
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    try {
      throwIfAborted(signal);
    } catch (err) {
      return Promise.reject(err);
    }
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      try {
        throwIfAborted(signal);
      } catch (err) {
        reject(err);
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_ABORTED',
]);

function getErrorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    const obj = current as Record<string, unknown>;
    current = obj.cause ?? obj.error ?? obj.originalError;
  }
  return chain;
}

export function extractErrorCode(error: unknown): string | undefined {
  for (const item of getErrorChain(error)) {
    const code = (item as Record<string, unknown>).code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim();
    }
  }
  return undefined;
}

function unwrapApiJsonMessage(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return raw;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { code?: number; message?: string; status?: string };
    };
    const err = parsed?.error;
    if (!err || typeof err !== 'object') return raw;
    const code = typeof err.code === 'number' ? err.code : undefined;
    const status = typeof err.status === 'string' ? err.status : '';
    const msg = typeof err.message === 'string' ? err.message.trim() : '';
    if (code === 503 || status === 'UNAVAILABLE') {
      return `Gemini server busy (503 UNAVAILABLE): ${msg || 'Temporary high demand. Try again or use fallback.'}`;
    }
    if (code === 429 || status === 'RESOURCE_EXHAUSTED') {
      return `Gemini rate/quota limit (429): ${msg || 'Quota exceeded. Please wait and retry.'}`;
    }
    if (msg) {
      return code ? `Gemini error (${code}${status ? ` ${status}` : ''}): ${msg}` : msg;
    }
  } catch {
    // Not valid JSON; keep raw message
  }
  return raw;
}

export function formatErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return unwrapApiJsonMessage(String(error));
  }
  const chain = getErrorChain(error);
  const primary = unwrapApiJsonMessage(error.message || error.name || 'Unknown error');
  const causeParts: string[] = [];

  for (let i = 1; i < chain.length; i++) {
    const item = chain[i] as Record<string, unknown>;
    const code = typeof item.code === 'string' && item.code.trim() ? item.code.trim() : '';
    const rawMsg =
      typeof item.message === 'string' && item.message.trim() ? item.message.trim() : '';
    const msg = rawMsg ? unwrapApiJsonMessage(rawMsg) : '';
    const detail = [code, msg && msg !== primary ? msg : ''].filter(Boolean).join(': ');
    if (detail && !causeParts.includes(detail)) {
      causeParts.push(detail);
    }
  }

  return causeParts.length > 0 ? `${primary} (${causeParts.join(' -> ')})` : primary;
}

export function extractErrorStatus(error: unknown): number | undefined {
  for (const item of getErrorChain(error)) {
    const err = item as Record<string, unknown>;
    if (typeof err.status === 'number') return err.status;
    if (typeof err.statusCode === 'number') return err.statusCode;
    if (err.response && typeof err.response === 'object') {
      const resp = err.response as Record<string, unknown>;
      if (typeof resp.status === 'number') return resp.status;
    }
    const msg = typeof err.message === 'string' ? err.message : '';
    if (/\b429\b/.test(msg) || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) return 429;
    if (/\b503\b/.test(msg) || /UNAVAILABLE|overloaded/i.test(msg)) return 503;
    if (/\b500\b/.test(msg)) return 500;
  }
  return undefined;
}

export function isRetryableError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  const status = extractErrorStatus(error);
  if (status !== undefined && RETRYABLE_STATUS_CODES.has(status)) return true;

  for (const item of getErrorChain(error)) {
    const err = item as Record<string, unknown>;
    const code = typeof err.code === 'string' ? err.code : '';
    if (
      RETRYABLE_NETWORK_CODES.has(code) ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_')
    ) {
      return true;
    }
    if (err.name === 'TimeoutError') return true;
    const msg = typeof err.message === 'string' ? err.message : '';
    if (
      /fetch failed|failed to fetch|network\s?error|socket hang up|ECONNRESET|ETIMEDOUT|UND_ERR_/i.test(
        msg
      )
    ) {
      return true;
    }
  }
  return false;
}

export async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 5000;
  const maxDelayMs = options.maxDelayMs ?? 60000;
  const sleep = options.sleep ?? defaultSleep;
  const signal = options.signal;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    throwIfAborted(signal);
    try {
      return await raceWithAbort(fn(), signal);
    } catch (error) {
      lastError = error;
      if (signal?.aborted || isAbortError(error)) {
        throwIfAborted(signal);
        throw error;
      }
      if (attempt >= maxAttempts || !isRetryableError(error)) {
        throw error;
      }
      const statusCode = extractErrorStatus(error);
      const errorCode = extractErrorCode(error);
      const exp = baseDelayMs * Math.pow(2, attempt - 1);
      const maxJitter = Math.min(500, Math.floor(exp * 0.25));
      const jitter = Math.round(Math.random() * maxJitter);
      const waitMs = Math.min(maxDelayMs, exp + jitter);
      options.onRetry?.({
        attempt,
        maxAttempts,
        waitMs,
        statusCode,
        reason:
          statusCode === 429
            ? 'Rate limited (429)'
            : statusCode === 503
              ? 'Service unavailable (503)'
              : errorCode
                ? `Network error (${errorCode})`
                : /fetch failed/i.test(formatErrorMessage(error))
                  ? 'Network connection failed'
                  : 'Transient API error',
      });
      await raceWithAbort(sleep(waitMs, signal), signal);
      throwIfAborted(signal);
      options.onRetryResume?.(attempt + 1, maxAttempts);
    }
  }
  throw lastError;
}
