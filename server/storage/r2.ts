import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from '../env.js';

export interface R2Config {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  prefix: string;
}

let cachedClient: S3Client | null = null;
let cachedConfigKey = '';
const inFlightDownloads = new Map<string, Promise<boolean>>();

export function getR2Config(): R2Config | null {
  loadEnv();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? '';
  const bucket = process.env.R2_BUCKET?.trim() ?? '';
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? '';
  const explicitEndpoint = process.env.R2_ENDPOINT?.trim() ?? '';
  const endpoint =
    explicitEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const rawPrefix = process.env.R2_PREFIX?.trim() ?? '';
  const prefix = rawPrefix ? rawPrefix.replace(/^\/+|\/+$/g, '') + '/' : '';

  if (!accessKeyId || !secretAccessKey || !bucket || !endpoint) {
    return null;
  }

  return { endpoint, accessKeyId, secretAccessKey, bucket, prefix };
}

export function isR2Enabled(): boolean {
  return getR2Config() !== null;
}

function getClientAndConfig(): { client: S3Client; config: R2Config } | null {
  const config = getR2Config();
  if (!config) return null;
  const key = `${config.endpoint}|${config.accessKeyId}|${config.bucket}`;
  if (!cachedClient || cachedConfigKey !== key) {
    cachedClient = new S3Client({
      region: 'auto',
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
    cachedConfigKey = key;
  }
  return { client: cachedClient, config };
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name : '';
  const meta = obj.$metadata as Record<string, unknown> | undefined;
  const status = typeof meta?.httpStatusCode === 'number' ? meta.httpStatusCode : 0;
  return name === 'NoSuchKey' || name === 'NotFound' || status === 404;
}

function objectKey(config: R2Config, key: string): string {
  return `${config.prefix}${key.replace(/^\/+/, '')}`;
}

export async function r2GetText(key: string): Promise<string | null> {
  const ctx = getClientAndConfig();
  if (!ctx) return null;
  try {
    const res = await ctx.client.send(
      new GetObjectCommand({
        Bucket: ctx.config.bucket,
        Key: objectKey(ctx.config, key),
      })
    );
    if (!res.Body) return null;
    return await res.Body.transformToString('utf8');
  } catch (err) {
    if (isNotFoundError(err)) return null;
    throw err;
  }
}

export async function r2PutText(
  key: string,
  text: string,
  contentType = 'application/json; charset=utf-8'
): Promise<void> {
  const ctx = getClientAndConfig();
  if (!ctx) return;
  await ctx.client.send(
    new PutObjectCommand({
      Bucket: ctx.config.bucket,
      Key: objectKey(ctx.config, key),
      Body: text,
      ContentType: contentType,
    })
  );
}

export async function r2PutFile(
  key: string,
  filePath: string,
  contentType = 'application/octet-stream'
): Promise<void> {
  const ctx = getClientAndConfig();
  if (!ctx) return;
  const buffer = await fs.readFile(filePath);
  await ctx.client.send(
    new PutObjectCommand({
      Bucket: ctx.config.bucket,
      Key: objectKey(ctx.config, key),
      Body: buffer,
      ContentType: contentType,
    })
  );
}

export async function r2DownloadToFile(
  key: string,
  destPath: string
): Promise<boolean> {
  const ctx = getClientAndConfig();
  if (!ctx) return false;

  const existing = inFlightDownloads.get(destPath);
  if (existing) return existing;

  const job = (async () => {
    try {
      const res = await ctx.client.send(
        new GetObjectCommand({
          Bucket: ctx.config.bucket,
          Key: objectKey(ctx.config, key),
        })
      );
      if (!res.Body) return false;
      const bytes = await res.Body.transformToByteArray();
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmpPath, bytes);
      await fs.rename(tmpPath, destPath);
      return true;
    } catch (err) {
      if (isNotFoundError(err)) return false;
      throw err;
    } finally {
      inFlightDownloads.delete(destPath);
    }
  })();

  inFlightDownloads.set(destPath, job);
  return job;
}

export async function r2ObjectExists(key: string): Promise<boolean> {
  const ctx = getClientAndConfig();
  if (!ctx) return false;
  try {
    await ctx.client.send(
      new HeadObjectCommand({
        Bucket: ctx.config.bucket,
        Key: objectKey(ctx.config, key),
      })
    );
    return true;
  } catch (err) {
    if (isNotFoundError(err)) return false;
    throw err;
  }
}

export async function r2DeleteObject(key: string): Promise<void> {
  const ctx = getClientAndConfig();
  if (!ctx) return;
  try {
    await ctx.client.send(
      new DeleteObjectCommand({
        Bucket: ctx.config.bucket,
        Key: objectKey(ctx.config, key),
      })
    );
  } catch (err) {
    if (isNotFoundError(err)) return;
    throw err;
  }
}
