import { afterEach, describe, expect, it } from 'vitest';
import { getR2Config, isR2Enabled } from '../server/storage/r2.js';

describe('Cloudflare R2 storage configuration', () => {
  const envKeys = [
    'R2_ACCOUNT_ID',
    'R2_ENDPOINT',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET',
    'R2_PREFIX',
  ] as const;

  const snapshot: Record<string, string | undefined> = {};
  for (const k of envKeys) {
    snapshot[k] = process.env[k];
  }

  afterEach(() => {
    for (const k of envKeys) {
      if (snapshot[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = snapshot[k];
      }
    }
  });

  it('stays disabled when R2 credentials are absent', () => {
    for (const k of envKeys) delete process.env[k];
    expect(isR2Enabled()).toBe(false);
    expect(getR2Config()).toBeNull();
  });

  it('builds endpoint from R2_ACCOUNT_ID and normalizes R2_PREFIX', () => {
    process.env.R2_ACCOUNT_ID = 'acct123';
    process.env.R2_ACCESS_KEY_ID = 'key123';
    process.env.R2_SECRET_ACCESS_KEY = 'secret123';
    process.env.R2_BUCKET = 'elm-bucket';
    process.env.R2_PREFIX = '/prod/';

    expect(isR2Enabled()).toBe(true);
    expect(getR2Config()).toEqual({
      endpoint: 'https://acct123.r2.cloudflarestorage.com',
      accessKeyId: 'key123',
      secretAccessKey: 'secret123',
      bucket: 'elm-bucket',
      prefix: 'prod/',
    });
  });
});
