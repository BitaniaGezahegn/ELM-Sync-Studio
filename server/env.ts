import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

let loaded = false;

export function loadEnv(): void {
  if (loaded) return;
  const envLocalPath = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(envLocalPath)) {
    dotenv.config({ path: envLocalPath, quiet: true });
  }
  loaded = true;
}

export function getGoogleApiKey(): string {
  loadEnv();
  const key = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (!key || !key.trim()) {
    throw new Error(
      'Missing API key in .env.local (expected GOOGLE_API_KEY or GEMINI_API_KEY).'
    );
  }
  return key.trim();
}

export function getOpenRouterApiKey(): string | null {
  loadEnv();
  const key = process.env.OPENROUTER_API_KEY;
  if (!key || !key.trim()) return null;
  return key.trim();
}

export function hasOpenRouterApiKey(): boolean {
  return getOpenRouterApiKey() !== null;
}
