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
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (update: RetryStatusUpdate) => void;
  onRetryResume?: (nextAttempt: number, maxAttempts: number) => void;
}

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as Record<string, unknown>;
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
  return undefined;
}

export function isRetryableError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  if (status === 429 || status === 503 || status === 502 || status === 504) return true;
  if (error && typeof error === 'object') {
    const code = (error as Record<string, unknown>).code;
    if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'EAI_AGAIN') return true;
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

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isRetryableError(error)) {
        throw error;
      }
      const statusCode = extractErrorStatus(error);
      const exp = baseDelayMs * Math.pow(2, attempt - 1);
      const jitter = Math.round(Math.random() * 500);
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
              : 'Transient API error',
      });
      await sleep(waitMs);
      options.onRetryResume?.(attempt + 1, maxAttempts);
    }
  }
  throw lastError;
}
