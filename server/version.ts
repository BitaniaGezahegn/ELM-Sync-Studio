import { execSync } from 'node:child_process';
import fsSync from 'node:fs';
import path from 'node:path';
import type { AppVersionInfo } from '../shared/types.js';

let cachedVersionInfo: AppVersionInfo | null = null;

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const raw = fsSync.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback below
  }
  return '0.0.0';
}

function readShortCommit(): string | undefined {
  const envCommit =
    process.env.RENDER_GIT_COMMIT ||
    process.env.GIT_COMMIT ||
    process.env.SOURCE_COMMIT ||
    process.env.COMMIT_SHA;
  if (envCommit && envCommit.trim()) {
    return envCommit.trim().slice(0, 7);
  }
  try {
    const out = execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    })
      .toString('utf8')
      .trim();
    return out || undefined;
  } catch {
    return undefined;
  }
}

export function getAppVersionInfo(): AppVersionInfo {
  if (!cachedVersionInfo) {
    cachedVersionInfo = {
      version: readPackageVersion(),
      commit: readShortCommit(),
    };
  }
  return cachedVersionInfo;
}
